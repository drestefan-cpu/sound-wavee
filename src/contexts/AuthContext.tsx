import { createContext, useContext, useEffect, useState, useRef, ReactNode } from "react";
import { Session, User } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { disablePush, refreshPushSubscription } from "@/lib/push";
import { markSpotifyAttempt, openSpotifyAccess, SPOTIFY_MEMBER_KEY } from "@/lib/oauthReturn";

interface AuthContextType {
  session: Session | null;
  user: User | null;
  loading: boolean;
  /** force: skip the "Spotify spots are full" check (reconnecting an account that's already approved) */
  signInWithSpotify: (opts?: { force?: boolean }) => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

const AUTO_SYNC_INTERVAL = 7 * 60 * 1000; // 7 minutes

/** Google OAuth access tokens start with "ya29." — Spotify tokens never do */
const isGoogleToken = (token: string) => token.startsWith("ya29.");
const isLocalDev =
  typeof window !== "undefined" &&
  (window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1");

const localDevUser = isLocalDev
  ? ({
      id: "local-dev-user",
      app_metadata: {},
      user_metadata: {
        full_name: "Local Dev",
        name: "Local Dev",
      },
      aud: "authenticated",
      created_at: new Date(0).toISOString(),
    } as User)
  : null;

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const syncIntervalRef = useRef<ReturnType<typeof setInterval>>();

  const storeTokensAndSync = async (
    userId: string,
    providerToken: string,
    providerRefreshToken: string | null,
    metadata: any,
  ) => {
    // Check existing profile first — never overwrite display_name or avatar_url
    const { data: existingProfile } = await supabase
      .from("profiles")
      .select("display_name, avatar_url")
      .eq("id", userId)
      .single();

    // The profile row is created automatically at sign-up, so a plain update is enough.
    // (Private token columns can be written but not read by the app, which rules out upsert.)
    const { error: upsertError } = await supabase
      .from("profiles")
      .update({
        spotify_access_token: providerToken,
        ...(providerRefreshToken ? { spotify_refresh_token: providerRefreshToken } : {}),
        display_name: existingProfile?.display_name || metadata?.full_name || metadata?.name,
        avatar_url: existingProfile?.avatar_url || metadata?.avatar_url || metadata?.picture,
      } as any)
      .eq("id", userId);

    if (!upsertError) {
      try {
        localStorage.setItem(SPOTIFY_MEMBER_KEY, "1");
      } catch {}
    }
    if (upsertError) console.error("Profile upsert failed:", upsertError.message, upsertError);
    // Fresh Spotify sign-in → any "connection expired" notice is out of date
    else (supabase as any).rpc("clear_connection_issue", { p_platform: "spotify" }).then(() => {}, () => {});

    const { data, error } = await supabase.functions.invoke("sync-spotify-likes", {
      body: { user_id: userId },
    });
    if (error) console.error("Sync failed:", error.message, error);
  };

  const triggerAutoSync = async (userId: string) => {
    // "last opened PLAI" for the activity overview (the database keeps one update per 10 minutes)
    (supabase as any).rpc("touch_last_seen").then(() => {}, () => {});
    try {
      // Don't sync for anonymous users
      const { data: { user: currentUser } } = await supabase.auth.getUser();
      if (!currentUser || currentUser.is_anonymous) return;

      const { data: profile } = await (supabase.rpc("get_my_profile") as any).single();
      const lastSynced = profile?.last_synced_at ? new Date(profile.last_synced_at).getTime() : 0;
      const now = Date.now();
      const timeSinceSync = now - lastSynced;
      if (!lastSynced || (timeSinceSync > AUTO_SYNC_INTERVAL && timeSinceSync > 60000)) {
        if (profile?.sync_spotify !== false) {
          await supabase.functions.invoke("sync-spotify-likes", {
            body: { user_id: userId },
          });
        }
        if (profile?.tidal_access_token && profile?.sync_tidal !== false) {
          await supabase.functions.invoke("sync-tidal-likes", {
            body: { user_id: userId },
          });
        }
        if (profile?.youtube_access_token && profile?.sync_youtube !== false) {
          await supabase.functions.invoke("sync-youtube-likes", {
            body: { user_id: userId },
          });
        }
        if (profile?.apple_music_user_token && profile?.sync_apple_music !== false) {
          const { error: appleError } = await supabase.functions.invoke("sync-apple-music-likes", {
            body: { user_id: userId },
          });
          // 401 here means Apple rejected the saved token — the function has cleared it
          if ((appleError as any)?.context?.status === 401) {
            toast("your Apple Music connection expired — reconnect it in settings", { duration: 6000 });
          }
        }
      }
    } catch (e) {
      console.error("Auto-sync error:", e);
    }
  };

  // Handle OAuth redirect — FIRST useEffect
  useEffect(() => {
    if (isLocalDev) {
      setLoading(false);
      return;
    }

    const handleOAuthRedirect = async () => {
      const hash = window.location.hash;
      if (!hash || !hash.includes("provider_token")) return;

      const params = new URLSearchParams(hash.substring(1));
      const providerToken = params.get("provider_token");
      const providerRefreshToken = params.get("provider_refresh_token");
      // Google sign-in tokens are YouTube tokens — GoogleCallback stores those
      if (!providerToken || isGoogleToken(providerToken)) return;

      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (!session?.user) return;


      // Check existing profile first — never overwrite display_name or avatar_url
      const { data: existingProfile } = await supabase
        .from("profiles")
        .select("display_name, avatar_url")
        .eq("id", session.user.id)
        .single();

      const { error: upsertError } = await supabase
        .from("profiles")
        .update({
          spotify_access_token: providerToken,
          ...(providerRefreshToken ? { spotify_refresh_token: providerRefreshToken } : {}),
          display_name:
            existingProfile?.display_name ||
            session.user.user_metadata?.full_name ||
            session.user.user_metadata?.name ||
            session.user.email?.split("@")[0],
          avatar_url:
            existingProfile?.avatar_url ||
            session.user.user_metadata?.avatar_url ||
            session.user.user_metadata?.picture,
        } as any)
        .eq("id", session.user.id);

      if (upsertError) {
        console.error("Profile upsert failed:", upsertError);
        return;
      }


      const { data, error } = await supabase.functions.invoke("sync-spotify-likes", {
        body: { user_id: session.user.id },
      });

      window.history.replaceState(null, "", window.location.pathname);
    };

    handleOAuthRedirect();
  }, []);

  useEffect(() => {
    if (isLocalDev) {
      setLoading(false);
      return;
    }

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      setSession(session);
      setLoading(false);

      if (event === "SIGNED_IN" && session?.provider_token && !isGoogleToken(session.provider_token)) {
        storeTokensAndSync(
          session.user.id,
          session.provider_token,
          session.provider_refresh_token ?? null,
          session.user.user_metadata,
        );
      }

      if (event === "SIGNED_IN" && session?.user) {
        setTimeout(() => triggerAutoSync(session.user.id), 3000);
        // This device's notifications follow whoever is signed in
        refreshPushSubscription().catch(() => {});
      }
    });

    supabase.auth.getSession().then(({ data: { session } }) => {
      setSession(session);
      setLoading(false);
      if (session?.user) {
        setTimeout(() => triggerAutoSync(session.user.id), 3000);
      }
    });

    return () => subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (isLocalDev) return;

    if (session?.user) {
      syncIntervalRef.current = setInterval(() => {
        triggerAutoSync(session.user.id);
      }, AUTO_SYNC_INTERVAL);
    }
    return () => {
      if (syncIntervalRef.current) clearInterval(syncIntervalRef.current);
    };
  }, [session?.user?.id]);

  const signInWithSpotify = async (opts?: { force?: boolean }) => {
    if (isLocalDev) {
      setLoading(false);
      return;
    }

    // Spotify only lets 5 people connect while PLAI is new. When they're taken, offer the playlist
    // route instead (unless this device already signed in with Spotify, or it's a reconnect).
    let member = false;
    try {
      member = localStorage.getItem(SPOTIFY_MEMBER_KEY) === "1";
    } catch {}
    if (!opts?.force && !member) {
      const { data } = await (supabase as any).rpc("spotify_status").then((r: any) => r, () => ({ data: null }));
      if (data?.full) {
        openSpotifyAccess("full");
        return;
      }
    }

    markSpotifyAttempt();
    await supabase.auth.signInWithOAuth({
      provider: "spotify",
      options: {
        redirectTo: `${window.location.origin}/feed`,
        scopes:
          "user-library-read user-library-modify user-read-email user-read-private streaming user-read-playback-state user-modify-playback-state user-read-recently-played playlist-modify-private",
      },
    });
  };

  const signOut = async () => {
    if (isLocalDev) {
      setSession(null);
      setLoading(false);
      window.location.href = "/";
      return;
    }

    // Stop this device getting the old account's notifications
    await disablePush().catch(() => {});
    await supabase.auth.signOut();
    // Only clear app-specific keys — supabase.auth.signOut() handles its own cleanup.
    // Calling localStorage.clear() wipes Supabase's session reconciliation state and
    // prevents it from re-linking the existing Spotify/YouTube identity on next login.
    localStorage.removeItem("tidal_code_verifier");
    localStorage.removeItem("tidal_user_id");
    window.location.href = "/";
  };

  return (
    <AuthContext.Provider
      value={{
        session,
        user: session?.user ?? localDevUser ?? null,
        loading,
        signInWithSpotify,
        signOut,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used within AuthProvider");
  return context;
}
