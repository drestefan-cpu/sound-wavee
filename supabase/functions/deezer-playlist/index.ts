import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2"
import { requireCaller, jsonResponse, corsHeaders } from "../_shared/auth.ts"
import { resolveTrackLinks } from "../_shared/links.ts"

// Deezer listeners: Deezer stopped giving new apps sign-in access (2025), so instead of connecting
// their account, a Deezer listener syncs a PUBLIC Deezer playlist (their Favourite tracks, or any
// playlist) as their PLAI collection. Read through Deezer's open API, which needs no key.
//
// Body: { action: "preview" | "connect" | "sync" | "disconnect", url?: string }
// The background job (sync-all) calls it as a trusted server call with just { user_id } → sync.

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void }

const MAX_TRACKS = 500
const chunk = <T,>(xs: T[], n: number) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n))
const shortId = () => Math.random().toString(36).slice(2, 8)

type PlaylistTrack = { id: string; title: string; artist: string; album: string | null; art: string | null; isrc: string | null; addedAt: string | null }
type Playlist = { id: string; name: string; owner: string | null; image: string | null; total: number; tracks: PlaylistTrack[] }

const SHARE_HOSTS = ["link.deezer.com", "deezer.page.link"]

/** Playlist id from a Deezer link (deezer.com/…/playlist/123, or the app's short share links) or a bare id */
async function playlistIdFrom(input: string): Promise<string | null> {
  const s = String(input || "").trim()
  if (/^\d{3,15}$/.test(s)) return s
  let url: URL
  try {
    url = new URL(s.startsWith("http") ? s : `https://${s}`)
  } catch {
    return null
  }
  const host = url.hostname.replace(/^www\./, "")
  if (host === "deezer.com") return url.pathname.match(/\/playlist\/(\d+)/)?.[1] || null
  if (SHARE_HOSTS.includes(host)) {
    // Short share links redirect to the full deezer.com link
    try {
      const res = await fetch(url.toString(), { redirect: "follow" })
      const final = new URL(res.url)
      if (final.hostname.replace(/^www\./, "") !== "deezer.com") return null
      return final.pathname.match(/\/playlist\/(\d+)/)?.[1] || null
    } catch {
      return null
    }
  }
  return null
}

async function deezer(path: string): Promise<any | null> {
  const res = await fetch(`https://api.deezer.com${path}`)
  if (!res.ok) return null
  const data = await res.json()
  return data?.error ? null : data
}

async function readPlaylist(id: string): Promise<Playlist | null> {
  const meta = await deezer(`/playlist/${id}`)
  if (!meta?.id) return null // private playlists answer with an error
  const tracks: PlaylistTrack[] = []
  for (let index = 0, pages = 0; pages < 20; pages++, index += 100) {
    const page = await deezer(`/playlist/${id}/tracks?limit=100&index=${index}`)
    const items: any[] = page?.data || []
    for (const t of items) {
      if (!t?.id || t.type !== "track" || !t.title) continue
      tracks.push({
        id: String(t.id),
        title: t.title,
        artist: t.artist?.name || "Unknown",
        album: t.album?.title || null,
        art: t.album?.cover_xl || t.album?.cover_big || null,
        isrc: t.isrc || null,
        addedAt: t.time_add ? new Date(t.time_add * 1000).toISOString() : null,
      })
    }
    if (!page?.next || items.length === 0) break
  }
  return {
    id: String(meta.id),
    name: meta.title || "Deezer playlist",
    owner: meta.creator?.name || null,
    image: meta.picture_xl || meta.picture_big || null,
    total: meta.nb_tracks ?? tracks.length,
    tracks,
  }
}

async function syncPlaylist(admin: SupabaseClient, userId: string, playlist: Playlist) {
  // Newest additions first, capped
  const tracks = [...new Map(playlist.tracks.map((t) => [t.id, t])).values()]
    .sort((a, b) => (b.addedAt || "").localeCompare(a.addedAt || ""))
    .slice(0, MAX_TRACKS)

  // ── Match songs PLAI already has: by Deezer ID, then by ISRC (so nothing is duplicated) ──
  const trackIdByDeezerId = new Map<string, string>()
  for (const ids of chunk(tracks.map((t) => t.id), 100)) {
    const { data } = await admin.from("tracks").select("id, deezer_track_id").in("deezer_track_id", ids)
    for (const row of data || []) trackIdByDeezerId.set(row.deezer_track_id, row.id)
  }
  const needIsrc = tracks.filter((t) => !trackIdByDeezerId.has(t.id) && t.isrc)
  for (const isrcs of chunk([...new Set(needIsrc.map((t) => t.isrc!))], 100)) {
    const { data } = await admin.from("tracks").select("id, isrc, deezer_track_id").in("isrc", isrcs)
    const byIsrc = new Map<string, { id: string; deezer_track_id: string | null }>()
    for (const row of data || []) if (!byIsrc.has(row.isrc) || !row.deezer_track_id) byIsrc.set(row.isrc, row)
    for (const t of needIsrc) {
      const row = t.isrc ? byIsrc.get(t.isrc) : undefined
      if (!row || trackIdByDeezerId.has(t.id)) continue
      trackIdByDeezerId.set(t.id, row.id)
      if (!row.deezer_track_id) {
        await admin.from("tracks").update({ deezer_track_id: t.id }).eq("id", row.id).is("deezer_track_id", null)
        row.deezer_track_id = t.id
      }
    }
  }

  // ── New songs ──
  const toInsert = tracks
    .filter((t) => !trackIdByDeezerId.has(t.id))
    .map((t) => ({
      spotify_track_id: `deezer:${t.id}`, // NOT NULL UNIQUE: placeholder until the Spotify match is found
      deezer_track_id: t.id,
      title: t.title,
      artist: t.artist,
      album: t.album,
      album_art_url: t.art,
      isrc: t.isrc,
      short_id: shortId(),
      track_source: "deezer",
    }))
  for (const rows of chunk(toInsert, 100)) {
    const { data, error } = await admin.from("tracks").upsert(rows, { onConflict: "spotify_track_id" }).select("id, deezer_track_id")
    if (!error) {
      for (const row of data || []) trackIdByDeezerId.set(row.deezer_track_id, row.id)
      continue
    }
    // one bad row fails the batch: retry one by one so the rest still go in
    console.error("deezer track batch failed, retrying one by one:", error.message)
    for (const row of rows) {
      const { data: one } = await admin.from("tracks").upsert(row, { onConflict: "spotify_track_id" }).select("id, deezer_track_id").single()
      if (one) trackIdByDeezerId.set(one.deezer_track_id, one.id)
    }
  }

  // ── Likes: songs the person removed from their collection stay removed; existing likes keep their date ──
  const { data: excluded } = await admin.from("collection_exclusions").select("track_id").eq("user_id", userId)
  const excludedIds = new Set(((excluded || []) as { track_id: string }[]).map((r) => r.track_id))
  const now = new Date().toISOString()
  const seen = new Set<string>()
  const rows: { user_id: string; track_id: string; liked_at: string }[] = []
  for (const t of tracks) {
    const trackId = trackIdByDeezerId.get(t.id)
    if (!trackId || excludedIds.has(trackId) || seen.has(trackId)) continue
    seen.add(trackId)
    rows.push({ user_id: userId, track_id: trackId, liked_at: t.addedAt || now })
  }
  for (const group of chunk(rows, 200)) {
    const { error } = await admin.from("likes").upsert(group, { onConflict: "user_id,track_id", ignoreDuplicates: true })
    if (error) throw error
  }

  await admin
    .from("profiles")
    .update({ deezer_playlist_name: playlist.name, deezer_playlist_synced_at: now, last_synced_at: now })
    .eq("id", userId)

  // Spotify / Apple Music / Tidal links in the background
  EdgeRuntime.waitUntil(resolveTrackLinks(admin, rows.map((r) => r.track_id)).catch(() => {}))
  return rows.length
}

const summary = (p: Playlist) => ({ id: p.id, name: p.name, owner: p.owner, image: p.image, songs: p.tracks.length, total: p.total })

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders })
  try {
    const body = await req.json().catch(() => ({}))
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!)
    const caller = await requireCaller(req, admin, body.user_id)
    if (!caller.ok) return caller.response
    const userId = caller.userId
    const action: string = body.action || "sync"

    if (action === "disconnect") {
      await admin.from("profiles").update({ deezer_playlist_id: null, deezer_playlist_name: null, deezer_playlist_synced_at: null }).eq("id", userId)
      return jsonResponse({ success: true })
    }

    let playlistId: string | null
    if (action === "preview" || action === "connect") {
      playlistId = await playlistIdFrom(body.url)
      if (!playlistId) return jsonResponse({ error: "that isn't a Deezer playlist link — in Deezer, open the playlist, tap ⋯ → Share → Copy link" }, 400)
    } else {
      const { data: profile } = await admin.from("profiles").select("deezer_playlist_id").eq("id", userId).single()
      playlistId = profile?.deezer_playlist_id || null
      if (!playlistId) return jsonResponse({ skipped: true, reason: "no playlist set" })
    }

    const playlist = await readPlaylist(playlistId)
    if (!playlist) {
      return jsonResponse({ error: "couldn't read that playlist — make sure it's public (in Deezer: open the playlist → ⋯ → Edit → Public)" }, 404)
    }
    if (playlist.tracks.length === 0) return jsonResponse({ error: "that playlist has no songs PLAI can read" }, 422)

    if (action === "preview") return jsonResponse({ playlist: summary(playlist) })

    if (action === "connect") {
      await admin.from("profiles").update({ deezer_playlist_id: playlist.id, deezer_playlist_name: playlist.name }).eq("id", userId)
    }
    const count = await syncPlaylist(admin, userId, playlist)
    return jsonResponse({ success: true, count, playlist: summary(playlist) })
  } catch (err) {
    console.error("deezer-playlist failed", err)
    return jsonResponse({ error: "playlist sync failed — try again" }, 500)
  }
})
