// "Open in Deezer" for songs PLAI hasn't matched on Deezer yet.
//
//   /api/deezer?id=<PLAI track id>
//
// Looks the song up on Deezer by its recording code (ISRC), or by title + artist, using Deezer's
// open API (no key), then forwards to the song on Deezer. Falls back to a Deezer search.

const SUPABASE_URL = "https://sylwprldxdgbsncwyhfk.supabase.co";
// Public anon key — the same one the PLAI web app ships with. Read-only access to public tables.
const SUPABASE_ANON_KEY =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InN5bHdwcmxkeGRnYnNuY3d5aGZrIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzUzMzEzOTgsImV4cCI6MjA5MDkwNzM5OH0.bnb0MzVpArZnu4Hte3cDhsJzkxAAYyyGOBL7pFapDnE";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function getJson(url, headers) {
  try {
    const res = await fetch(url, { headers });
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}

async function findOnDeezer(track) {
  if (track.deezer_track_id) return track.deezer_track_id;
  if (track.spotify_track_id?.startsWith("deezer:")) return track.spotify_track_id.slice(7);
  if (track.isrc) {
    const hit = await getJson(`https://api.deezer.com/track/isrc:${encodeURIComponent(track.isrc)}`);
    if (hit?.id) return String(hit.id);
  }
  const artist = (track.artist || "").split(/,|&| feat\.? /i)[0].trim();
  const q = `artist:"${artist}" track:"${track.title}"`;
  const search = await getJson(`https://api.deezer.com/search?limit=1&q=${encodeURIComponent(q)}`);
  const first = search?.data?.[0];
  return first?.id ? String(first.id) : null;
}

export default async function handler(req, res) {
  const id = String(req.query.id || "");
  let target = "https://www.deezer.com/";
  if (UUID_RE.test(id)) {
    const rows = await getJson(
      `${SUPABASE_URL}/rest/v1/tracks?select=title,artist,isrc,deezer_track_id,spotify_track_id&id=eq.${id}&limit=1`,
      { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}` },
    );
    const track = rows?.[0];
    if (track) {
      const deezerId = await findOnDeezer(track);
      target = deezerId
        ? `https://www.deezer.com/track/${deezerId}`
        : `https://www.deezer.com/search/${encodeURIComponent(`${track.title} ${track.artist}`)}`;
    }
  }
  res.setHeader("Cache-Control", "public, max-age=3600");
  res.redirect(302, target);
}
