/** Returns true when the stored spotify_track_id is a YouTube sentinel (e.g. "yt:abc123") */
export function isYouTubeSentinel(spotifyTrackId?: string): boolean {
  return !!spotifyTrackId && spotifyTrackId.startsWith("yt:");
}

/** Extracts the YouTube video ID from a sentinel value, or null if not applicable */
export function extractYouTubeVideoId(spotifyTrackId?: string): string | null {
  if (!isYouTubeSentinel(spotifyTrackId)) return null;
  return spotifyTrackId!.slice(3) || null;
}

export type TrackPlatform = "spotify" | "apple" | "youtube" | "tidal" | "deezer";

export const PLATFORM_LABELS: Record<TrackPlatform, string> = {
  spotify: "Spotify",
  apple: "Apple Music",
  youtube: "YouTube Music",
  tidal: "Tidal",
  deezer: "Deezer",
};

/** Which platform a track was synced from, based on the spotify_track_id prefix */
export function getTrackPlatform(spotifyTrackId?: string | null): TrackPlatform {
  if (spotifyTrackId?.startsWith("yt:")) return "youtube";
  if (spotifyTrackId?.startsWith("apple:")) return "apple";
  if (spotifyTrackId?.startsWith("tidal_")) return "tidal";
  if (spotifyTrackId?.startsWith("deezer:")) return "deezer";
  return "spotify";
}

/**
 * The real Spotify track ID for a song: the stored ID if it's a Spotify one, otherwise the ID found
 * by ISRC lookup for songs from other platforms (spotify_link_id). Never returns a placeholder
 * like "tidal_…" — opening those in Spotify fails.
 */
export function getRealSpotifyId(spotifyTrackId?: string, spotifyLinkId?: string | null): string | undefined {
  if (spotifyTrackId && !/^(yt:|apple:|tidal_|share:|deezer:)/.test(spotifyTrackId)) return spotifyTrackId;
  return spotifyLinkId || undefined;
}

/** Opens the track in the Tidal app when installed (universal link), otherwise tidal.com */
export function tidalTrackUrl(tidalTrackId: string): string {
  return `https://tidal.com/browse/track/${tidalTrackId}`;
}

/** Amazon Music: the exact track when its ID (ASIN) is known, otherwise an Amazon Music search */
export function amazonMusicUrl(amazonMusicId: string | null | undefined, encodedQuery: string): string {
  return amazonMusicId ? `https://music.amazon.com/tracks/${amazonMusicId}` : `https://music.amazon.com/search/${encodedQuery}`;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Deezer: the exact song when its Deezer ID is known. Otherwise PLAI's /api/deezer finds it by the
 * song's recording code (ISRC) on the spot and forwards there; a Deezer search is the last resort.
 */
export function deezerUrl(
  deezerTrackId: string | null | undefined,
  encodedQuery: string,
  spotifyTrackId?: string,
  plaiTrackId?: string,
): string {
  const id = deezerTrackId || (spotifyTrackId?.startsWith("deezer:") ? spotifyTrackId.slice(7) : null);
  if (id) return `https://www.deezer.com/track/${id}`;
  if (plaiTrackId && UUID_RE.test(plaiTrackId)) return `/api/deezer?id=${plaiTrackId}`;
  return `https://www.deezer.com/search/${encodedQuery}`;
}

/** Apple Music catalog ID from the apple_music_id column, or from an "apple:" sentinel */
export function getAppleMusicId(spotifyTrackId?: string, appleMusicId?: string | null): string | null {
  if (appleMusicId) return appleMusicId;
  if (spotifyTrackId?.startsWith("apple:")) return spotifyTrackId.slice(6) || null;
  return null;
}

export function getTrackUrl(
  platform: string,
  spotifyTrackId?: string,
  title?: string,
  artist?: string,
  appleMusicId?: string | null,
  spotifyLinkId?: string | null,
  tidalTrackId?: string | null,
  amazonMusicId?: string | null,
  /** for Deezer: the song's Deezer ID if known, and PLAI's own id for the on-the-spot lookup */
  deezerTrackId?: string | null,
  plaiTrackId?: string,
): string {
  const query = encodeURIComponent(`${title || ""} ${artist || ""}`.trim());
  const realSpotifyId = getRealSpotifyId(spotifyTrackId, spotifyLinkId);
  const ytVideoId = extractYouTubeVideoId(spotifyTrackId);
  const appleId = getAppleMusicId(spotifyTrackId, appleMusicId);

  switch (platform) {
    case "spotify":
      return realSpotifyId
        ? `https://open.spotify.com/track/${realSpotifyId}`
        : `https://open.spotify.com/search/${query}`;
    case "apple_music":
      return appleId
        ? `https://music.apple.com/us/song/${appleId}`
        : `https://music.apple.com/search?term=${query}`;
    case "youtube_music":
      // Direct watch URL for YouTube-sourced tracks; search otherwise
      return ytVideoId
        ? `https://music.youtube.com/watch?v=${ytVideoId}`
        : `https://music.youtube.com/search?q=${query}`;
    case "tidal":
      return tidalTrackId ? tidalTrackUrl(tidalTrackId) : `https://tidal.com/search?q=${query}`;
    case "amazon_music":
      return amazonMusicUrl(amazonMusicId, query);
    case "deezer":
      return deezerUrl(deezerTrackId, query, spotifyTrackId, plaiTrackId);
    default:
      return realSpotifyId
        ? `https://open.spotify.com/track/${realSpotifyId}`
        : `https://open.spotify.com/search/${query}`;
  }
}
