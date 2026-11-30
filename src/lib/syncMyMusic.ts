import { supabase } from "@/integrations/supabase/client";

/** Sync every music app the signed-in person has connected (the feed's Live button, pull to refresh) */
export async function syncMyMusic(userId: string): Promise<void> {
  const { data: profile } = await ((supabase.rpc as any)("get_my_profile") as any).single();
  if (!profile) return;
  const jobs: string[] = [];
  if (profile.spotify_refresh_token && profile.sync_spotify !== false) jobs.push("sync-spotify-likes");
  if (profile.spotify_playlist_id) jobs.push("spotify-playlist");
  if (profile.apple_music_user_token && profile.sync_apple_music !== false) jobs.push("sync-apple-music-likes");
  if (profile.tidal_access_token && profile.sync_tidal !== false) jobs.push("sync-tidal-likes");
  if (profile.youtube_access_token && profile.sync_youtube !== false) jobs.push("sync-youtube-likes");
  await Promise.all(
    jobs.map((fn) =>
      supabase.functions
        .invoke(fn, { body: fn === "spotify-playlist" ? { action: "sync" } : { user_id: userId } })
        .catch(() => null),
    ),
  );
}
