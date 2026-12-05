import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2"
import { requireCaller, jsonResponse, corsHeaders } from "../_shared/auth.ts"
import { generateAppleDeveloperToken, resolveTrackLinks } from "../_shared/links.ts"

// "Also save to my music app": a song saved in PLAI is added to the person's own music app.
//   Spotify     → Liked Songs (PUT /me/library, needs the user-library-modify permission: people who
//                 connected before it was asked for reconnect once)
//   Apple Music → added to the library and loved (works with the existing Apple permission)
//   Tidal       → favourite tracks (works with the existing w_usr permission)
// The app is their preferred one if it's connected, otherwise the first connected of the three.
// Body: { track_id, force?: boolean }. Runs only when profiles.save_to_app is true, unless force.

type App = "spotify" | "apple" | "tidal"
const LABEL: Record<App, string> = { spotify: "Spotify", apple: "Apple Music", tidal: "Tidal" }
const isPlaceholder = (id: string | null) => !id || /^(tidal_|apple:|yt:|share:|deezer:)/.test(id)

type Profile = {
  preferred_platform: string | null
  save_to_app: boolean | null
  spotify_access_token: string | null
  spotify_refresh_token: string | null
  apple_music_user_token: string | null
  tidal_access_token: string | null
  tidal_refresh_token: string | null
}
type Track = {
  id: string
  isrc: string | null
  spotify_track_id: string | null
  spotify_link_id: string | null
  apple_music_id: string | null
  tidal_track_id: string | null
}

function pickApp(p: Profile): App | null {
  const connected: Record<App, boolean> = {
    spotify: !!p.spotify_refresh_token,
    apple: !!p.apple_music_user_token,
    tidal: !!p.tidal_refresh_token,
  }
  const preferred = ({ spotify: "spotify", apple_music: "apple", tidal: "tidal" } as Record<string, App>)[p.preferred_platform || ""]
  if (preferred && connected[preferred]) return preferred
  return (["spotify", "apple", "tidal"] as App[]).find((a) => connected[a]) || null
}

const idFor = (app: App, t: Track) =>
  app === "spotify"
    ? (!isPlaceholder(t.spotify_track_id) ? t.spotify_track_id : t.spotify_link_id)
    : app === "apple"
      ? t.apple_music_id || (t.spotify_track_id?.startsWith("apple:") ? t.spotify_track_id.slice(6) : null)
      : t.tidal_track_id || (t.spotify_track_id?.startsWith("tidal_") ? t.spotify_track_id.slice(6) : null)

async function refreshSpotify(admin: SupabaseClient, userId: string, refresh: string): Promise<string | null> {
  const res = await fetch("https://accounts.spotify.com/api/token", {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Authorization: `Basic ${btoa(`${Deno.env.get("SPOTIFY_CLIENT_ID")}:${Deno.env.get("SPOTIFY_CLIENT_SECRET")}`)}`,
    },
    body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: refresh }),
  })
  const d = await res.json().catch(() => ({}))
  if (!d.access_token) return null
  await admin.from("profiles").update({
    spotify_access_token: d.access_token,
    ...(d.refresh_token ? { spotify_refresh_token: d.refresh_token } : {}),
  }).eq("id", userId)
  return d.access_token
}

async function refreshTidal(admin: SupabaseClient, userId: string, refresh: string): Promise<string | null> {
  const clientId = Deno.env.get("TIDAL_CLIENT_ID")!
  const res = await fetch("https://auth.tidal.com/v1/oauth2/token", {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Authorization: `Basic ${btoa(`${clientId}:${Deno.env.get("TIDAL_CLIENT_SECRET")}`)}`,
    },
    body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: refresh, client_id: clientId }),
  })
  const d = await res.json().catch(() => ({}))
  if (!d.access_token) return null
  await admin.from("profiles").update({
    tidal_access_token: d.access_token,
    ...(d.refresh_token ? { tidal_refresh_token: d.refresh_token } : {}),
  }).eq("id", userId)
  return d.access_token
}

type Result = { ok: true } | { ok: false; reason: "reconnect" | "not_found" | "failed"; detail?: string }

async function saveSpotify(admin: SupabaseClient, userId: string, p: Profile, id: string): Promise<Result> {
  const put = (token: string) =>
    fetch(`https://api.spotify.com/v1/me/library?uris=${encodeURIComponent(`spotify:track:${id}`)}`, {
      method: "PUT",
      headers: { Authorization: `Bearer ${token}` },
    })
  let token = p.spotify_access_token || (await refreshSpotify(admin, userId, p.spotify_refresh_token!))
  if (!token) return { ok: false, reason: "reconnect" }
  let res = await put(token)
  if (res.status === 401) {
    token = await refreshSpotify(admin, userId, p.spotify_refresh_token!)
    if (!token) return { ok: false, reason: "reconnect" }
    res = await put(token)
  }
  if (res.ok) return { ok: true }
  const detail = (await res.text().catch(() => "")).slice(0, 200)
  // 403 = this sign-in didn't include permission to save (connected before PLAI asked for it)
  return { ok: false, reason: res.status === 401 || res.status === 403 ? "reconnect" : "failed", detail: `${res.status} ${detail}` }
}

async function saveApple(p: Profile, id: string): Promise<Result> {
  const dev = await generateAppleDeveloperToken()
  if (!dev) return { ok: false, reason: "failed", detail: "no developer token" }
  const h = { Authorization: `Bearer ${dev}`, "Music-User-Token": p.apple_music_user_token! }
  const add = await fetch(`https://api.music.apple.com/v1/me/library?ids[songs]=${encodeURIComponent(id)}`, { method: "POST", headers: h })
  if (add.status === 401 || add.status === 403) return { ok: false, reason: "reconnect" }
  if (!add.ok) return { ok: false, reason: "failed", detail: `${add.status}` }
  // and love it (Apple Music's "favourite")
  await fetch(`https://api.music.apple.com/v1/me/ratings/songs/${encodeURIComponent(id)}`, {
    method: "PUT",
    headers: { ...h, "Content-Type": "application/json" },
    body: JSON.stringify({ type: "rating", attributes: { value: 1 } }),
  }).catch(() => null)
  return { ok: true }
}

async function saveTidal(admin: SupabaseClient, userId: string, p: Profile, id: string): Promise<Result> {
  const post = (token: string) =>
    fetch("https://openapi.tidal.com/v2/userCollectionTracks/me/relationships/items?countryCode=US", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/vnd.api+json", Accept: "application/vnd.api+json" },
      body: JSON.stringify({ data: [{ id, type: "tracks" }] }),
    })
  let token = p.tidal_access_token || (await refreshTidal(admin, userId, p.tidal_refresh_token!))
  if (!token) return { ok: false, reason: "reconnect" }
  let res = await post(token)
  if (res.status === 401) {
    token = await refreshTidal(admin, userId, p.tidal_refresh_token!)
    if (!token) return { ok: false, reason: "reconnect" }
    res = await post(token)
  }
  if (res.ok) return { ok: true }
  const detail = (await res.text().catch(() => "")).slice(0, 200)
  return { ok: false, reason: res.status === 403 ? "reconnect" : "failed", detail: `${res.status} ${detail}` }
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders })
  try {
    const body = await req.json().catch(() => ({}))
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!)
    const caller = await requireCaller(req, admin, body.user_id)
    if (!caller.ok) return caller.response
    const userId = caller.userId
    if (!body.track_id || !/^[0-9a-f-]{36}$/i.test(body.track_id)) return jsonResponse({ error: "track_id required" }, 400)

    const { data: profile } = await admin
      .from("profiles")
      .select("preferred_platform, save_to_app, spotify_access_token, spotify_refresh_token, apple_music_user_token, tidal_access_token, tidal_refresh_token")
      .eq("id", userId)
      .single()
    const p = profile as Profile | null
    if (!p) return jsonResponse({ error: "profile not found" }, 404)
    if (p.save_to_app !== true && !body.force) return jsonResponse({ skipped: "off" })
    const app = pickApp(p)
    if (!app) return jsonResponse({ skipped: "no_app" })

    const cols = "id, isrc, spotify_track_id, spotify_link_id, apple_music_id, tidal_track_id"
    let { data: track } = await admin.from("tracks").select(cols).eq("id", body.track_id).maybeSingle()
    if (!track) return jsonResponse({ error: "song not found" }, 404)
    // not matched on their app yet: look it up now by its recording code (ISRC)
    if (!idFor(app, track as Track) && (track as Track).isrc) {
      await admin.from("tracks").update({ links_checked_at: null }).eq("id", body.track_id)
      await resolveTrackLinks(admin, [body.track_id], { spotifyLimit: 1 }).catch(() => null)
      track = (await admin.from("tracks").select(cols).eq("id", body.track_id).maybeSingle()).data
    }
    const id = track ? idFor(app, track as Track) : null
    if (!id) return jsonResponse({ ok: false, app, label: LABEL[app], reason: "not_found" })

    const r =
      app === "spotify" ? await saveSpotify(admin, userId, p, id) : app === "apple" ? await saveApple(p, id) : await saveTidal(admin, userId, p, id)
    if (!r.ok) console.error("save-to-app", app, r.reason, r.detail || "")
    return jsonResponse({ ...r, app, label: LABEL[app] })
  } catch (err) {
    console.error("save-to-app failed", err)
    return jsonResponse({ ok: false, reason: "failed" }, 500)
  }
})
