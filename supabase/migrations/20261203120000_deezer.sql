-- Deezer: Deezer no longer gives new apps sign-in access, so Deezer listeners join with a
-- username + PIN and sync a PUBLIC Deezer playlist (read through Deezer's open API).
--   • tracks.deezer_track_id: the song on Deezer (filled by ISRC lookup, playlist sync and shared links)
--   • profiles.deezer_playlist_*: private like the Spotify playlist columns — read through
--     get_my_profile, written only by the deezer-playlist function.
ALTER TABLE public.tracks ADD COLUMN IF NOT EXISTS deezer_track_id text;
CREATE INDEX IF NOT EXISTS tracks_deezer_track_id_idx ON public.tracks (deezer_track_id) WHERE deezer_track_id IS NOT NULL;

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS deezer_playlist_id text,
  ADD COLUMN IF NOT EXISTS deezer_playlist_name text,
  ADD COLUMN IF NOT EXISTS deezer_playlist_synced_at timestamptz;
