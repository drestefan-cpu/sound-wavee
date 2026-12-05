import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";

/**
 * "Also save to my music app": after a song is saved in PLAI, add it to the person's own music app
 * (Spotify Liked Songs, Apple Music library + love, Tidal favourites) via the save-to-app function.
 * The first save asks once ("always" / "not now"); Settings can change it later.
 */

export type SaveApp = "spotify" | "apple" | "tidal";
export const SAVE_APP_LABEL: Record<SaveApp, string> = { spotify: "Spotify", apple: "Apple Music", tidal: "Tidal" };
const PLACE: Record<SaveApp, string> = { spotify: "Spotify liked songs", apple: "Apple Music library", tidal: "Tidal favourites" };

export type SavePref = { on: boolean | null; app: SaveApp | null };

/** which app saves go to: the preferred one if connected, else the first connected (same rule as the server) */
export function pickSaveApp(p: Record<string, unknown>): SaveApp | null {
  const connected: Record<SaveApp, boolean> = {
    spotify: !!p.spotify_refresh_token,
    apple: !!p.apple_music_user_token,
    tidal: !!p.tidal_refresh_token,
  };
  const preferred = ({ spotify: "spotify", apple_music: "apple", tidal: "tidal" } as Record<string, SaveApp>)[String(p.preferred_platform || "")];
  if (preferred && connected[preferred]) return preferred;
  return (["spotify", "apple", "tidal"] as SaveApp[]).find((a) => connected[a]) || null;
}

let cached: Promise<SavePref> | null = null;
export function loadSavePref(refresh = false): Promise<SavePref> {
  if (!cached || refresh) {
    cached = (async () => {
      const { data } = await (supabase.rpc("get_my_profile") as any).maybeSingle();
      const p = (data || {}) as Record<string, unknown>;
      return { on: (p.save_to_app as boolean | null) ?? null, app: pickSaveApp(p) };
    })().catch(() => ({ on: null, app: null }));
  }
  return cached;
}

export async function setSavePref(userId: string, on: boolean) {
  const prev = await loadSavePref();
  cached = Promise.resolve({ ...prev, on });
  await supabase.from("profiles").update({ save_to_app: on } as any).eq("id", userId);
}

async function send(trackId: string) {
  const { data, error } = await supabase.functions.invoke("save-to-app", { body: { track_id: trackId } });
  const r = (data || {}) as { ok?: boolean; app?: SaveApp; reason?: string };
  if (error || !r.app) return;
  if (r.ok) {
    toast(`also saved to your ${PLACE[r.app]}`, { duration: 2200 });
  } else if (r.reason === "reconnect") {
    toast(`reconnect ${SAVE_APP_LABEL[r.app]} so PLAI can save there`, {
      duration: 7000,
      action: { label: "settings", onClick: () => (window.location.href = "/settings#save-to-app") },
    });
  } else if (r.reason === "not_found") {
    toast(`couldn't find this song on ${SAVE_APP_LABEL[r.app]}`, { duration: 3000 });
  }
}

/** call after a song is saved in PLAI */
export async function afterSave(userId: string, trackId: string) {
  const pref = await loadSavePref();
  if (!pref.app) return; // no Spotify / Apple Music / Tidal connected
  if (pref.on === true) return send(trackId);
  if (pref.on === false) return;
  // not asked yet: ask once (this session), with this song as the first one
  try {
    if (sessionStorage.getItem("plai-save-to-app-asked")) return;
    sessionStorage.setItem("plai-save-to-app-asked", "1");
  } catch {}
  toast(`also add songs you save to your ${PLACE[pref.app]}?`, {
    duration: 12000,
    action: {
      label: "always",
      onClick: () => {
        setSavePref(userId, true).then(() => send(trackId));
      },
    },
    cancel: { label: "not now", onClick: () => setSavePref(userId, false) },
  });
}
