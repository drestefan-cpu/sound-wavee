import PageTip from "@/components/PageTip";
import { LIBRARY_TIPS } from "@/lib/tips";
import { APP_URL } from "@/lib/shareLinks";
import { useEffect, useState, useRef, useCallback, useMemo } from "react";
import { useParams, Link, Navigate, useNavigate } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";
import { useSavedTracks } from "@/contexts/SavedTracksContext";
import { supabase } from "@/integrations/supabase/client";
import { PUBLIC_PROFILE_COLUMNS } from "@/lib/profileColumns";
import { getTrackPlatform } from "@/lib/trackLinks";
import { RefreshCw, QrCode, X, Copy, Bell, Heart, Send, Sparkle, Library, Users, Radar, UserPlus } from "lucide-react";
import { usePullToRefresh } from "@/hooks/usePullToRefresh";
import PullToRefreshIndicator from "@/components/PullToRefreshIndicator";
import BottomNav from "@/components/BottomNav";
import FollowButton from "@/components/FollowButton";
import NotifyBell from "@/components/NotifyBell";
import RecommendModal from "@/components/RecommendModal";
import PageHeader from "@/components/PageHeader";
import FlappyBird from "@/components/FlappyBird";
import UnifiedTrackCard from "@/components/UnifiedTrackCard";
import ForYouTab from "@/components/profile/ForYouTab";
import { inviteLink, shareInvite } from "@/lib/invite";
import SongOfWeek from "@/components/SongOfWeek";
import TasteMatchSheet, { type TasteMatch } from "@/components/TasteMatchSheet";
import ShareStats from "@/components/profile/ShareStats";
import FollowersModal from "@/components/FollowersModal";
import { Skeleton } from "@/components/ui/skeleton";
import { QRCodeSVG } from "qrcode.react";
import { toast } from "sonner";
import { getMoodBySlug } from "@/lib/moods";

function seededRandom(seed: string) {
  let h = 0;
  for (let i = 0; i < seed.length; i++) {
    h = ((h << 5) - h + seed.charCodeAt(i)) | 0;
  }
  return Math.abs(h % 1000) / 1000;
}

type TabType = "finds" | "collection" | "activity" | "foryou" | "friends";

/** Songs loaded per page in the collection tab ("show more" loads the next page) */
const COLLECTION_PAGE_SIZE = 100;
const COLLECTION_SELECT =
  "id, liked_at, user_id, track_id, tracks(id, title, artist, album, album_art_url, spotify_track_id, apple_music_id, spotify_link_id, tidal_track_id, amazon_music_id, short_id, preview_url)";
type ActivityFilterType = "all" | "follows" | "reactions" | "saves" | "recommendations";

type ProfileSnapshot = {
  profile: any;
  likes: any[];
  savedTracks: any[];
  followerCount: number;
  followingCount: number;
  likesCount: number;
  findsCount: number;
  collectionExclusionIds: string[];
  hiddenTracks: any[];
  hiddenLoaded: boolean;
};

const profileSnapshots = new Map<string, ProfileSnapshot>();

const getProfileCacheKey = (username?: string) => username || "__self__";

const getTimelineMonthLabel = (value: string) =>
  new Date(value).toLocaleDateString("en-US", {
    month: "long",
    year: "numeric",
  }).toUpperCase();

const logProfileView = async (viewerId: string, profileId: string, tabViewed: string) => {
  if (viewerId === profileId) return;
  try {
    await (supabase.from("profile_views" as any).insert({
      viewer_id: viewerId,
      profile_id: profileId,
      tab_viewed: tabViewed,
    }) as any);
  } catch {}
};

/** saved · for you · sent — the three kinds of finds in your library */
const FindsSwitch = ({
  value,
  onChange,
  dot,
}: {
  value: "saved" | "received" | "sent";
  onChange: (v: "saved" | "received" | "sent") => void;
  dot: boolean;
}) => (
  <div className="mb-3 inline-flex rounded-full border border-border bg-card p-0.5" role="tablist">
    {([
      ["saved", "saved"],
      ["received", "for you"],
      ["sent", "sent"],
    ] as const).map(([key, label]) => (
      <button
        key={key}
        role="tab"
        aria-selected={value === key}
        onClick={() => onChange(key)}
        className={`relative rounded-full px-4 py-1 text-[11px] font-medium transition-colors ${
          value === key ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"
        }`}
      >
        {label}
        {key === "received" && dot && value !== key && (
          <span className="absolute right-1.5 top-1 h-1.5 w-1.5 rounded-full bg-primary" aria-label="new" />
        )}
      </button>
    ))}
  </div>
);

const Profile = () => {
  const { username } = useParams();
  const { user, loading } = useAuth();
  const { isSaved, toggleSave } = useSavedTracks();
  const cacheKey = getProfileCacheKey(username);
  const cachedSnapshot = profileSnapshots.get(cacheKey);
  const [profile, setProfile] = useState<any>(cachedSnapshot?.profile ?? null);
  const [likes, setLikes] = useState<any[]>(cachedSnapshot?.likes ?? []);
  const [savedTracks, setSavedTracks] = useState<any[]>(cachedSnapshot?.savedTracks ?? []);
  const [followerCount, setFollowerCount] = useState(cachedSnapshot?.followerCount ?? 0);
  const [followingCount, setFollowingCount] = useState(cachedSnapshot?.followingCount ?? 0);
  const [likesExhausted, setLikesExhausted] = useState(false);
  const [likesCount, setLikesCount] = useState(cachedSnapshot?.likesCount ?? 0);
  const [loadingMoreLikes, setLoadingMoreLikes] = useState(false);
  // Envelope button on cards → recommend / share screen
  const [recommendTrack, setRecommendTrack] = useState<{ id: string; title?: string; artist?: string; shortId?: string | null } | null>(null);
  // Signed-in user's username (shared links say "<username> shared this")
  const [myUsername, setMyUsername] = useState<string | null>(null);
  useEffect(() => {
    if (!user) return;
    supabase
      .from("profiles")
      .select("username")
      .eq("id", user.id)
      .maybeSingle()
      .then(({ data }) => setMyUsername(data?.username ?? null));
  }, [user]);
  const [findsCount, setFindsCount] = useState(cachedSnapshot?.findsCount ?? 0);
  const [syncing, setSyncing] = useState(false);
  const [syncResult, setSyncResult] = useState<string | null>(null);
  // ?tab=foryou etc. opens a specific tab (e.g. from "added to your for you" on a shared song)
  const [tab, setTab] = useState<TabType>(() => {
    const t = new URLSearchParams(window.location.search).get("tab");
    if (t === "foryou" || t === "sent") return "finds"; // "for you" / "sent" are views inside finds
    if ((["finds", "collection", "friends", "activity"] as string[]).includes(t || "")) return t as TabType;
    // Profiles open on the collection (the music they listen to); finds come second.
    return "collection";
  });
  // Inside finds (own library): songs you saved · songs sent to you · songs you sent
  const [findsView, setFindsView] = useState<"saved" | "received" | "sent">(() =>
  {
    const t = new URLSearchParams(window.location.search).get("tab");
    return t === "foryou" ? "received" : t === "sent" ? "sent" : "saved";
  },
  );
  const [collectionFilter, setCollectionFilter] = useState<"timeline" | "hidden">("timeline");
  const [collectionPlatformFilter, setCollectionPlatformFilter] = useState<"all" | "spotify" | "youtube" | "apple" | "tidal">("all");
  const [showFlappy, setShowFlappy] = useState(false);
  const [showQR, setShowQR] = useState(false);
  const [usernameEdit, setUsernameEdit] = useState(false);
  const [newUsername, setNewUsername] = useState("");
  const [dataLoaded, setDataLoaded] = useState(!!cachedSnapshot);
  const [profileFailed, setProfileFailed] = useState(false);
  const [followModal, setFollowModal] = useState<"followers" | "following" | null>(null);
  const [activity, setActivity] = useState<any[]>([]);
  const [activityLoaded, setActivityLoaded] = useState(false);
  const [activityFilter, setActivityFilter] = useState<ActivityFilterType>("all");
  const [friends, setFriends] = useState<any[]>([]);
  const [friendsLoaded, setFriendsLoaded] = useState(false);
  const [recommendations, setRecommendations] = useState<any[]>([]);
  const [recsLoaded, setRecsLoaded] = useState(false);
  const [tasteMatch, setTasteMatch] = useState<number | null>(null);
  const [tasteDetails, setTasteDetails] = useState<TasteMatch | null>(null);
  const [showTasteMatch, setShowTasteMatch] = useState(false);
  const [friendMatches, setFriendMatches] = useState<Map<string, number | null>>(new Map());
  const [followers, setFollowers] = useState<any[]>([]);
  const [moonsFaded, setMoonsFaded] = useState(false);
  const [activeMoonId, setActiveMoonId] = useState<string | null>(null);
  const [unseenRecCount, setUnseenRecCount] = useState(0);
  const [hiddenTracks, setHiddenTracks] = useState<any[]>(cachedSnapshot?.hiddenTracks ?? []);
  const [hiddenLoaded, setHiddenLoaded] = useState(cachedSnapshot?.hiddenLoaded ?? false);
  const [collectionExclusionIds, setCollectionExclusionIds] = useState<Set<string>>(
    () => new Set(cachedSnapshot?.collectionExclusionIds ?? []),
  );
  const [pendingRemoveTrack, setPendingRemoveTrack] = useState<{ hiddenId: string; trackId: string; title?: string } | null>(null);
  const tapCountRef = useRef(0);
  const tapTimerRef = useRef<ReturnType<typeof setTimeout>>();
  const moonRevealTimerRef = useRef<ReturnType<typeof setTimeout>>();
  const profileViewLoggedRef = useRef(false);
  const [profileOwnerHiddenIds, setProfileOwnerHiddenIds] = useState<Set<string>>(new Set());

  const isOwnProfile = profile?.id === user?.id;
  const navigate = useNavigate();
  const [hasRadarAccess, setHasRadarAccess] = useState(false);

  useEffect(() => {
    if (!isOwnProfile || !user) return;
    supabase
      .from("radar_access" as any)
      .select("id")
      .eq("user_id", user.id)
      .maybeSingle()
      .then(({ data }) => setHasRadarAccess(!!data));
  }, [isOwnProfile, user]);

  useEffect(() => {
    const snapshot = profileSnapshots.get(cacheKey);
    profileViewLoggedRef.current = false;
    setProfile(snapshot?.profile ?? null);
    setLikes(snapshot?.likes ?? []);
    setSavedTracks(snapshot?.savedTracks ?? []);
    setFollowerCount(snapshot?.followerCount ?? 0);
    setFollowingCount(snapshot?.followingCount ?? 0);
    setLikesCount(snapshot?.likesCount ?? 0);
    setFindsCount(snapshot?.findsCount ?? 0);
    setDataLoaded(!!snapshot);
    setProfileFailed(false);
    setCollectionExclusionIds(new Set(snapshot?.collectionExclusionIds ?? []));
    setHiddenTracks(snapshot?.hiddenTracks ?? []);
    setHiddenLoaded(snapshot?.hiddenLoaded ?? false);
  }, [cacheKey]);

  useEffect(() => {
    if (!profile || !user || profileViewLoggedRef.current) return;
    profileViewLoggedRef.current = true;
    logProfileView(user.id, profile.id, tab);
  }, [profile, user]);

  useEffect(() => {
    if (!profile || !dataLoaded) return;
    profileSnapshots.set(cacheKey, {
      profile,
      likes,
      savedTracks,
      followerCount,
      followingCount,
      likesCount,
      findsCount,
      collectionExclusionIds: Array.from(collectionExclusionIds),
      hiddenTracks,
      hiddenLoaded,
    });
  }, [
    cacheKey,
    profile,
    likes,
    savedTracks,
    followerCount,
    followingCount,
    likesCount,
    findsCount,
    collectionExclusionIds,
    hiddenTracks,
    hiddenLoaded,
    dataLoaded,
  ]);

  useEffect(() => {
    if (!profile || !user || isOwnProfile) return;
    logProfileView(user.id, profile.id, tab);
  }, [tab]);

  useEffect(() => {
    let cancelled = false;
    const timeout = setTimeout(() => {
      if (!cancelled && !profile) setProfileFailed(true);
    }, 5000);
    const load = async () => {
      try {
        if (username) {
          const { data: byUsername } = await supabase
            .from("profiles")
            .select(PUBLIC_PROFILE_COLUMNS)
            .eq("username", username)
            .maybeSingle();
          if (!cancelled) {
            if (byUsername) {
              setProfile(byUsername);
              return;
            }
            const { data: byId } = await supabase.from("profiles").select(PUBLIC_PROFILE_COLUMNS).eq("id", username).maybeSingle();
            setProfile(byId);
            if (!byId) setProfileFailed(true);
          }
        } else if (user) {
          const { data } = await supabase.from("profiles").select(PUBLIC_PROFILE_COLUMNS).eq("id", user.id).single();
          if (!cancelled) {
            setProfile(data);
            if (!data) setProfileFailed(true);
          }
        }
      } catch {
        if (!cancelled) setProfileFailed(true);
      }
    };
    load();
    return () => {
      cancelled = true;
      clearTimeout(timeout);
    };
  }, [username, user]);

  const loadCollection = useCallback(async () => {
    if (!profile) return;
    const [likesRes, countRes, exclusionsRes] = await Promise.all([
      supabase
        .from("likes")
        .select(
          "id, liked_at, user_id, track_id, tracks(id, title, artist, album, album_art_url, spotify_track_id, apple_music_id, spotify_link_id, tidal_track_id, amazon_music_id, short_id, preview_url)",
        )
        .eq("user_id", profile.id)
        .order("liked_at", { ascending: false })
        .order("id", { ascending: true })
        .limit(COLLECTION_PAGE_SIZE),
      supabase
        .from("likes")
        .select("*", { count: "exact", head: true })
        .eq("user_id", profile.id),
      supabase.from("collection_exclusions" as any).select("track_id").eq("user_id", profile.id),
    ]);
    setLikes(likesRes.data || []);
    setLikesCount(countRes.count || 0);
    setCollectionExclusionIds(new Set(((exclusionsRes.data || []) as any[]).map((row) => row.track_id)));
  }, [profile]);

  useEffect(() => {
    if (!profile) return;
    let cancelled = false;
    const timeout = setTimeout(() => {
      if (!cancelled) setDataLoaded(true);
    }, 5000);
    const loadData = async () => {
      try {
        const [likesRes, savedRes, fcRes, fgcRes, lcRes, scRes, exclusionsRes] = await Promise.all([
          supabase
            .from("likes")
            .select(
              "id, liked_at, user_id, track_id, tracks(id, title, artist, album, album_art_url, spotify_track_id, apple_music_id, spotify_link_id, tidal_track_id, amazon_music_id, short_id, preview_url)",
            )
            .eq("user_id", profile.id)
            .order("liked_at", { ascending: false })
            .order("id", { ascending: true })
            .limit(COLLECTION_PAGE_SIZE),
          supabase
            .from("saved_tracks")
            .select("*, tracks(*), profiles!saved_tracks_source_user_id_fkey(username, display_name, avatar_url)")
            .eq("user_id", profile.id)
            .order("saved_at", { ascending: false })
            .limit(50),
          supabase.from("follows").select("*", { count: "exact", head: true }).eq("following_id", profile.id),
          supabase.from("follows").select("*", { count: "exact", head: true }).eq("follower_id", profile.id),
          supabase.from("likes").select("*", { count: "exact", head: true }).eq("user_id", profile.id),
          supabase.from("saved_tracks").select("*", { count: "exact", head: true }).eq("user_id", profile.id),
          supabase.from("collection_exclusions" as any).select("track_id").eq("user_id", profile.id),
        ]);
        if (!cancelled) {
          setLikes(likesRes.data || []);
          setSavedTracks((savedRes as any).data || []);
          setFollowerCount(fcRes.count || 0);
          setFollowingCount(fgcRes.count || 0);
          setLikesCount(lcRes.count || 0);
          setFindsCount(scRes.count || 0);
          setCollectionExclusionIds(new Set((((exclusionsRes as any).data) || []).map((row: any) => row.track_id)));
          setDataLoaded(true);
        }
      } catch {
        if (!cancelled) setDataLoaded(true);
      }
    };
    loadData();
    return () => {
      cancelled = true;
      clearTimeout(timeout);
    };
  }, [profile]);

  // Load own hidden tracks on mount
  useEffect(() => {
    if (!isOwnProfile || !user) return;
    const load = async () => {
      const { data } = await supabase
        .from("hidden_tracks" as any)
        .select("*, tracks(*)")
        .eq("user_id", user.id)
        .order("created_at", { ascending: false });
      setHiddenTracks(data || []);
      setHiddenLoaded(true);
    };
    load();
  }, [isOwnProfile, user]);

  useEffect(() => {
    if (!isOwnProfile || !profile) return;
    let fadeTimeout: ReturnType<typeof setTimeout> | undefined;
    const loadFollowers = async () => {
      const { data } = await supabase
        .from("follows")
        .select("follower_id, profiles!follows_follower_id_fkey(id, username, profile_color, current_mood)")
        .eq("following_id", profile.id)
        .limit(50);
      setFollowers((data || []).map((f: any) => f.profiles).filter(Boolean));
      setMoonsFaded(false);
      fadeTimeout = setTimeout(() => setMoonsFaded(true), 2500);
    };
    loadFollowers();
    return () => {
      if (fadeTimeout) clearTimeout(fadeTimeout);
    };
  }, [isOwnProfile, profile]);

  useEffect(() => {
    return () => {
      if (moonRevealTimerRef.current) clearTimeout(moonRevealTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (isOwnProfile || !user || !profile) return;
    // Live taste match (artists + songs in common, on any app) — tap the chip for the breakdown
    const loadMatch = async () => {
      const { data } = await (supabase as any).rpc("my_taste_match", { p_other: profile.id });
      if (!data) return;
      setTasteDetails(data as TasteMatch);
      setTasteMatch((data as TasteMatch).score);
    };
    loadMatch();
  }, [isOwnProfile, user, profile]);

  useEffect(() => {
    if (isOwnProfile || !profile) return;
    const load = async () => {
      const { data } = await supabase
        .from("hidden_tracks" as any)
        .select("track_id")
        .eq("user_id", profile.id);
      setProfileOwnerHiddenIds(new Set((data || []).map((r: any) => r.track_id)));
    };
    load();
  }, [isOwnProfile, profile]);

  useEffect(() => {
    if (!isOwnProfile || !user) return;
    const loadUnseenCount = async () => {
      const { count } = await supabase
        .from("recommendations" as any)
        .select("*", { count: "exact", head: true })
        .eq("to_user_id", user.id)
        .eq("seen", false);
      setUnseenRecCount(count || 0);
    };
    loadUnseenCount();
  }, [isOwnProfile, user]);

  useEffect(() => {
    if (!isOwnProfile || !user || tab !== "activity") return;
    const loadActivity = async () => {
      const [saveRes, reactionRes, recRes] = await Promise.all([
        supabase
          .from("saved_tracks")
          .select(
            "saved_at, source_context, profiles!saved_tracks_user_id_fkey(username, display_name, avatar_url), tracks(title, artist, spotify_track_id, album_art_url)",
          )
          .eq("source_user_id", user.id)
          .order("saved_at", { ascending: false })
          .limit(50),
        supabase
          .from("reactions")
          .select(
            "emoji, created_at, profiles!reactions_user_id_fkey(username, display_name, avatar_url), likes!reactions_like_id_fkey!inner(user_id, tracks(title, artist))",
          )
          .eq("likes.user_id", user.id) // only reactions on this user's songs
          .order("created_at", { ascending: false })
          .limit(50),
        supabase
          .from("recommendations" as any)
          .select(
            "created_at, message, tracks(title, artist, album_art_url), profiles:from_user_id(username, display_name, avatar_url)",
          )
          .eq("to_user_id", user.id)
          .order("created_at", { ascending: false })
          .limit(50),
      ]);
      const saves = (saveRes.data || []).map((s: any) => ({
        type: "save" as const,
        timestamp: s.saved_at,
        username: s.profiles?.username,
        displayName: s.profiles?.display_name,
        avatarUrl: s.profiles?.avatar_url,
        trackTitle: s.tracks?.title,
        trackArtist: s.tracks?.artist,
      }));
      const reactions = ((reactionRes.data || []) as any[])
        .filter((r: any) => r.likes?.user_id === user.id)
        .map((r: any) => ({
          type: "reaction" as const,
          timestamp: r.created_at,
          username: r.profiles?.username,
          displayName: r.profiles?.display_name,
          avatarUrl: r.profiles?.avatar_url,
          emoji: r.emoji,
          trackTitle: r.likes?.tracks?.title,
        }));
      const recs = ((recRes.data || []) as any[]).map((r: any) => ({
        type: "recommendation" as const,
        timestamp: r.created_at,
        username: r.profiles?.username,
        displayName: r.profiles?.display_name,
        avatarUrl: r.profiles?.avatar_url,
        trackTitle: r.tracks?.title,
        albumArtUrl: r.tracks?.album_art_url,
      }));
      setActivity(
        [...saves, ...reactions, ...recs].sort(
          (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime(),
        ),
      );
      setActivityLoaded(true);
    };
    loadActivity();
  }, [isOwnProfile, user, tab]);

  useEffect(() => {
    if (!isOwnProfile || !user || tab !== "finds" || findsView !== "received") return;
    const loadRecs = async () => {
      const { data } = await supabase
        .from("recommendations" as any)
        .select("*, tracks(*), profiles:from_user_id(display_name, username, avatar_url)")
        .eq("to_user_id", user.id)
        .order("created_at", { ascending: false })
        .limit(50);
      setRecommendations(data || []);
      setRecsLoaded(true);
      // Opening "for you" marks new recommendations as seen (clears the dot)
      await supabase
        .from("recommendations" as any)
        .update({ seen: true } as any)
        .eq("to_user_id", user.id)
        .eq("seen", false);
      setUnseenRecCount(0);
    };
    loadRecs();
  }, [isOwnProfile, user, tab, findsView]);

  // A different profile starts with "show more" available again
  useEffect(() => setLikesExhausted(false), [profile?.id]);

  // Your taste match with each friend (own library's friends tab)
  useEffect(() => {
    if (!isOwnProfile || tab !== "friends" || friendMatches.size > 0) return;
    (supabase as any).rpc("my_friend_matches").then(({ data }: { data: { user_id: string; score: number | null }[] | null }) => {
      setFriendMatches(new Map((data || []).map((m) => [m.user_id, m.score])));
    });
  }, [isOwnProfile, tab, friendMatches.size]);

  useEffect(() => {
    if (!profile || tab !== "friends") return;
    const loadFriends = async () => {
      const { data } = await supabase
        .from("follows")
        .select("following_id, profiles!follows_following_id_fkey(id, display_name, username, avatar_url)")
        .eq("follower_id", profile.id);
      setFriends(data || []);
      setFriendsLoaded(true);
    };
    loadFriends();
  }, [profile, tab]);

  const handleSync = async () => {
    if (!user?.id) return;
    setSyncing(true);
    setSyncResult("syncing...");
    try {
      const {
        data: { session: currentSession },
      } = await supabase.auth.getSession();
      const { data, error } = await supabase.functions.invoke("sync-spotify-likes", {
        body: { user_id: user.id },
        headers: { Authorization: `Bearer ${currentSession?.access_token}` },
      });
      const { data: prof } = await (supabase.rpc("get_my_profile") as any).single();
      if (prof?.tidal_access_token && prof?.sync_tidal !== false) {
        await supabase.functions.invoke("sync-tidal-likes", {
          body: { user_id: user.id },
          headers: { Authorization: `Bearer ${currentSession?.access_token}` },
        });
      }
      if (prof?.youtube_access_token && prof?.sync_youtube !== false) {
        await supabase.functions.invoke("sync-youtube-likes", {
          body: { user_id: user.id },
          headers: { Authorization: `Bearer ${currentSession?.access_token}` },
        });
      }
      if (prof?.apple_music_user_token && prof?.sync_apple_music !== false) {
        await supabase.functions.invoke("sync-apple-music-likes", {
          body: { user_id: user.id },
          headers: { Authorization: `Bearer ${currentSession?.access_token}` },
        });
      }
      if (error) {
        setSyncResult("could not sync — try signing out and back in");
        setTimeout(() => setSyncResult(null), 4000);
      } else {
        const { data: refreshedProfile } = await supabase.from("profiles").select(PUBLIC_PROFILE_COLUMNS).eq("id", user.id).single();
        if (refreshedProfile) {
          setProfile((prev: any) => ({ ...prev, ...refreshedProfile }));
        }
        setSyncResult("✓ done");
        setTimeout(() => loadCollection(), 1000);
        setTimeout(() => setSyncResult(null), 3500);
      }
    } catch {
      setSyncResult("could not sync");
      setTimeout(() => setSyncResult(null), 4000);
    } finally {
      setSyncing(false);
    }
  };

  const handleEasterEggTap = () => {
    tapCountRef.current++;
    if (tapTimerRef.current) clearTimeout(tapTimerRef.current);
    if (tapCountRef.current >= 7) {
      tapCountRef.current = 0;
      setShowFlappy(true);
      return;
    }
    tapTimerRef.current = setTimeout(() => {
      tapCountRef.current = 0;
    }, 1500);
  };

  const handleSaveUsername = async () => {
    if (!user) return;
    const slug = newUsername.toLowerCase().replace(/[^a-z0-9._-]/g, "");
    await supabase.from("profiles").update({ username: slug }).eq("id", user.id);
    setProfile((p: any) => ({ ...p, username: slug }));
    setUsernameEdit(false);
  };

  const copyProfileLink = () => {
    const link = `${APP_URL}/profile/${profile?.username || profile?.id}`;
    navigator.clipboard.writeText(link);
    toast.success("Profile link copied");
  };

  const moons = useMemo(() => {
    return followers.slice(0, 5).map((f, idx, arr) => ({
      id: f.id,
      username: f.username,
      color: f.profile_color || "hsl(var(--primary))",
      mood: getMoodBySlug(f.current_mood)?.emoji ?? null,
      size: 8 + seededRandom(f.id + "s") * 8,
      orbitDelay: -((idx / arr.length) * 160),
      orbitDuration: 120 + seededRandom(f.id + "t") * 80,
      orbitTopOffset: 28 + seededRandom(f.id + "ot") * 16,
      orbitLeftOffset: (seededRandom(f.id + "ol") - 0.5) * 30,
    }));
  }, [followers]);
  const activeMoodEmoji = profile?.current_mood ? getMoodBySlug(profile.current_mood)?.emoji : null;

  const handleMoonTap = (moonId: string) => {
    setActiveMoonId(moonId);
    if (moonRevealTimerRef.current) clearTimeout(moonRevealTimerRef.current);
    moonRevealTimerRef.current = setTimeout(() => {
      setActiveMoonId(null);
    }, 5000);
  };

  const handlePullRefresh = useCallback(async () => {
    if (!profile) return;

    const [profileRes, likesRes, savedRes, fcRes, fgcRes, lcRes, scRes, exclusionsRes, hiddenRes, followerDataRes, ownerHiddenRes, tasteMatchRes, unseenRecsRes, recsRes, saveActivityRes, reactionActivityRes, recActivityRes] = await Promise.all([
      supabase.from("profiles").select(PUBLIC_PROFILE_COLUMNS).eq("id", profile.id).single(),
      supabase
        .from("likes")
        .select("id, liked_at, user_id, track_id, tracks(id, title, artist, album, album_art_url, spotify_track_id, apple_music_id, spotify_link_id, tidal_track_id, amazon_music_id, short_id, preview_url)")
        .eq("user_id", profile.id)
        .order("liked_at", { ascending: false })
        .order("id", { ascending: true })
        .limit(COLLECTION_PAGE_SIZE),
      supabase
        .from("saved_tracks")
        .select("*, tracks(*), profiles!saved_tracks_source_user_id_fkey(username, display_name, avatar_url)")
        .eq("user_id", profile.id)
        .order("saved_at", { ascending: false })
        .limit(50),
      supabase.from("follows").select("*", { count: "exact", head: true }).eq("following_id", profile.id),
      supabase.from("follows").select("*", { count: "exact", head: true }).eq("follower_id", profile.id),
      supabase.from("likes").select("*", { count: "exact", head: true }).eq("user_id", profile.id),
      supabase.from("saved_tracks").select("*", { count: "exact", head: true }).eq("user_id", profile.id),
      supabase.from("collection_exclusions" as any).select("track_id").eq("user_id", profile.id),
      isOwnProfile && user
        ? supabase
            .from("hidden_tracks" as any)
            .select("*, tracks(*)")
            .eq("user_id", user.id)
            .order("created_at", { ascending: false })
        : Promise.resolve({ data: null } as any),
      isOwnProfile
        ? supabase
            .from("follows")
            .select("follower_id, profiles!follows_follower_id_fkey(id, username, profile_color, current_mood)")
            .eq("following_id", profile.id)
            .limit(50)
        : Promise.resolve({ data: null } as any),
      !isOwnProfile
        ? supabase.from("hidden_tracks" as any).select("track_id").eq("user_id", profile.id)
        : Promise.resolve({ data: null } as any),
      !isOwnProfile && user
        ? supabase
            .from("taste_compatibility" as any)
            .select("score")
            .or(`and(user_a.eq.${user.id},user_b.eq.${profile.id}),and(user_a.eq.${profile.id},user_b.eq.${user.id})`)
            .maybeSingle()
        : Promise.resolve({ data: null } as any),
      isOwnProfile && user
        ? supabase
            .from("recommendations" as any)
            .select("*", { count: "exact", head: true })
            .eq("to_user_id", user.id)
            .eq("seen", false)
        : Promise.resolve({ count: null } as any),
      isOwnProfile && user
        ? supabase
            .from("recommendations" as any)
            .select("*, tracks(*), profiles:from_user_id(display_name, username, avatar_url)")
            .eq("to_user_id", user.id)
            .order("created_at", { ascending: false })
            .limit(50)
        : Promise.resolve({ data: null } as any),
      isOwnProfile && user
        ? supabase
            .from("saved_tracks")
            .select(
              "saved_at, source_context, profiles!saved_tracks_user_id_fkey(username, display_name, avatar_url), tracks(title, artist, spotify_track_id, album_art_url)",
            )
            .eq("source_user_id", user.id)
            .order("saved_at", { ascending: false })
            .limit(50)
        : Promise.resolve({ data: null } as any),
      isOwnProfile && user
        ? supabase
            .from("reactions")
            .select(
              "emoji, created_at, profiles!reactions_user_id_fkey(username, display_name, avatar_url), likes!reactions_like_id_fkey!inner(user_id, tracks(title, artist))",
            )
            .eq("likes.user_id", user.id) // only reactions on this user's songs
            .order("created_at", { ascending: false })
            .limit(50)
        : Promise.resolve({ data: null } as any),
      isOwnProfile && user
        ? supabase
            .from("recommendations" as any)
            .select(
              "created_at, message, tracks(title, artist, album_art_url), profiles:from_user_id(username, display_name, avatar_url)",
            )
            .eq("to_user_id", user.id)
            .order("created_at", { ascending: false })
            .limit(50)
        : Promise.resolve({ data: null } as any),
    ]);

    if (profileRes.data) setProfile(profileRes.data);

    setLikes(likesRes.data || []);
    setSavedTracks((savedRes as any).data || []);
    setFollowerCount(fcRes.count || 0);
    setFollowingCount(fgcRes.count || 0);
    setLikesCount(lcRes.count || 0);
    setFindsCount(scRes.count || 0);
    setCollectionExclusionIds(new Set((((exclusionsRes as any).data) || []).map((row: any) => row.track_id)));
    if (isOwnProfile) {
      setHiddenTracks(((hiddenRes as any).data) || []);
      setHiddenLoaded(true);
      setFollowers((((followerDataRes as any).data) || []).map((f: any) => f.profiles).filter(Boolean));
      setUnseenRecCount(unseenRecsRes.count || 0);
      setRecommendations((recsRes as any).data || []);
      setRecsLoaded(true);

      const saves = (((saveActivityRes as any).data) || []).map((s: any) => ({
        type: "save" as const,
        timestamp: s.saved_at,
        username: s.profiles?.username,
        displayName: s.profiles?.display_name,
        avatarUrl: s.profiles?.avatar_url,
        trackTitle: s.tracks?.title,
        trackArtist: s.tracks?.artist,
      }));
      const reactions = ((((reactionActivityRes as any).data) || []) as any[])
        .filter((r: any) => r.likes?.user_id === user?.id)
        .map((r: any) => ({
          type: "reaction" as const,
          timestamp: r.created_at,
          username: r.profiles?.username,
          displayName: r.profiles?.display_name,
          avatarUrl: r.profiles?.avatar_url,
          emoji: r.emoji,
          trackTitle: r.likes?.tracks?.title,
        }));
      const recs = ((((recActivityRes as any).data) || []) as any[]).map((r: any) => ({
        type: "recommendation" as const,
        timestamp: r.created_at,
        username: r.profiles?.username,
        displayName: r.profiles?.display_name,
        avatarUrl: r.profiles?.avatar_url,
        trackTitle: r.tracks?.title,
        albumArtUrl: r.tracks?.album_art_url,
      }));
      setActivity(
        [...saves, ...reactions, ...recs].sort(
          (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime(),
        ),
      );
      setActivityLoaded(true);
    } else {
      setProfileOwnerHiddenIds(new Set(((ownerHiddenRes as any).data || []).map((r: any) => r.track_id)));
      // (the live score comes from my_taste_match — see loadMatch; stored score only as a first guess)
      if (tasteMatchRes.data) setTasteMatch((prev) => prev ?? (tasteMatchRes.data as any).score);
    }
  }, [profile, isOwnProfile, user]);

  const pullToRefresh = usePullToRefresh({ onRefresh: handlePullRefresh });

  if (loading) return null;
  if (!user && !username) return <Navigate to="/" replace />;

  if (!profile && !profileFailed) {
    return (
      <div className="min-h-screen bg-background pb-20">
        <PageHeader title="Profile" />
        <main className="mx-auto max-w-feed px-4 py-4">
          <div className="flex flex-col items-center gap-3">
            <Skeleton className="h-16 w-16 rounded-full" />
            <Skeleton className="h-4 w-28" />
            <Skeleton className="h-3 w-20" />
          </div>
        </main>
        <BottomNav />
      </div>
    );
  }

  if (profileFailed && !profile) {
    return (
      <div className="min-h-screen bg-background pb-20">
        <PageHeader title="Profile" />
        <main className="mx-auto max-w-feed px-4 py-4 text-center">
          <p className="text-sm text-muted-foreground mb-3">couldn't load profile</p>
          <button
            onClick={() => {
              setProfileFailed(false);
              window.location.reload();
            }}
            className="rounded-full bg-primary px-4 py-2 text-sm text-primary-foreground"
          >
            retry
          </button>
        </main>
        <BottomNav />
      </div>
    );
  }

  const displayName =
    profile.display_name || user?.user_metadata?.full_name || user?.email?.split("@")[0] || "musician";
  const ownHiddenIds = new Set(hiddenTracks.map((h: any) => h.track_id));

  const handleUnhideTrack = async (hiddenId: string) => {
    const { error } = await (supabase
      .from("hidden_tracks" as any)
      .delete()
      .eq("id", hiddenId) as any);
    if (error) {
      toast.error("couldn't unhide — try again");
      return;
    }
    setHiddenTracks((prev) => prev.filter((t) => t.id !== hiddenId));
    toast.success("song back in your collection");
  };

  const handleRemoveHiddenTrack = async (hiddenId: string, trackId: string) => {
    if (!user) return;

    await Promise.all([
      supabase
        .from("collection_exclusions" as any)
        .upsert({ user_id: user.id, track_id: trackId } as any, { onConflict: "user_id,track_id" }),
      supabase
        .from("hidden_tracks" as any)
        .delete()
        .eq("id", hiddenId) as any,
      supabase.from("likes").delete().eq("user_id", user.id).eq("track_id", trackId),
      supabase.from("saved_tracks").delete().eq("user_id", user.id).eq("track_id", trackId),
    ]);

    setHiddenTracks((prev) => prev.filter((t) => t.id !== hiddenId));
    setLikes((prev) => prev.filter((like) => like.track_id !== trackId));
    setSavedTracks((prev) => prev.filter((saved) => saved.track_id !== trackId));
    setCollectionExclusionIds((prev) => new Set(prev).add(trackId));
    setLikesCount((prev) => Math.max(0, prev - 1));
    setPendingRemoveTrack(null);
    toast.success("song removed from your collection");
  };

  const filteredLikes = (() => {
    let result = likes;
    result = result.filter((l: any) => !collectionExclusionIds.has(l.track_id));
    if (isOwnProfile) result = result.filter((l: any) => !ownHiddenIds.has(l.track_id));
    else result = result.filter((l: any) => !profileOwnerHiddenIds.has(l.track_id));
    return result;
  })();
  const filteredHiddenTracks = hiddenTracks.filter((h: any) => !collectionExclusionIds.has(h.track_id));

  const getPlatformFromTrack = getTrackPlatform;
  const availablePlatforms = new Set(filteredLikes.map((l: any) => getPlatformFromTrack(l.tracks?.spotify_track_id)));
  const PLATFORM_ORDER = ["spotify", "youtube", "apple", "tidal"] as const;
  const sortedPlatforms = PLATFORM_ORDER.filter((p) => availablePlatforms.has(p));
  const platformFilteredLikes = collectionPlatformFilter === "all"
    ? filteredLikes
    : filteredLikes.filter((l: any) => getPlatformFromTrack(l.tracks?.spotify_track_id) === collectionPlatformFilter);

  const collectionTimelineGroups = platformFilteredLikes.reduce(
    (groups: Array<{ label: string; items: any[] }>, like: any) => {
      const label = getTimelineMonthLabel(like.liked_at);
      const lastGroup = groups[groups.length - 1];
      if (lastGroup?.label === label) {
        lastGroup.items.push(like);
      } else {
        groups.push({ label, items: [like] });
      }
      return groups;
    },
    [],
  );
  // Real total (all likes minus hidden songs), not just the songs loaded so far
  const hiddenCount = isOwnProfile ? ownHiddenIds.size : profileOwnerHiddenIds.size;
  const visibleCollectionCount = Math.max(filteredLikes.length, likesCount - hiddenCount);
  const hasMoreLikes = !likesExhausted && likes.length < likesCount;

  // New songs can arrive at the top while you browse (background sync), which pushes older songs
  // down: a page can then start with songs already shown. Skip past those, and stop when the
  // server has nothing older.
  const loadMoreLikes = async () => {
    if (!profile || loadingMoreLikes) return;
    setLoadingMoreLikes(true);
    const seen = new Set(likes.map((l: any) => l.id));
    const fresh: any[] = [];
    let from = likes.length;
    let reachedEnd = false;
    for (let tries = 0; tries < 5 && fresh.length === 0 && !reachedEnd; tries++) {
      const { data } = await supabase
        .from("likes")
        .select(COLLECTION_SELECT)
        .eq("user_id", profile.id)
        .order("liked_at", { ascending: false })
        .order("id", { ascending: true })
        .range(from, from + COLLECTION_PAGE_SIZE - 1);
      const rows = (data || []) as any[];
      for (const row of rows) if (!seen.has(row.id)) (fresh.push(row), seen.add(row.id));
      if (rows.length < COLLECTION_PAGE_SIZE) reachedEnd = true;
      from += rows.length;
    }
    if (fresh.length > 0) setLikes((prev) => [...prev, ...fresh]);
    if (reachedEnd) setLikesExhausted(true);
    setLoadingMoreLikes(false);
  };

  const filteredActivity = activity.filter((item) => {
    if (activityFilter === "all") return true;
    if (activityFilter === "follows") return item.type === "follow";
    if (activityFilter === "reactions") return item.type === "reaction";
    if (activityFilter === "saves") return item.type === "save";
    if (activityFilter === "recommendations") return item.type === "recommendation";
    return true;
  });

  const findsLabel = "finds";
  const collectionLabel = "collection";

  // Your library: your music, songs you saved from friends, and songs sent to you.
  // (Friends live behind the following / followers counts; activity is in the notifications bell.)
  const ownTabs = [
    { key: "collection" as TabType, label: collectionLabel, icon: <Library className="h-3 w-3" /> },
    { key: "finds" as TabType, label: findsLabel, icon: <Heart className="h-3 w-3" />, badge: unseenRecCount > 0 },
    { key: "friends" as TabType, label: "friends", icon: <Users className="h-3 w-3" /> },
    { key: "activity" as TabType, label: "activity", icon: <Bell className="h-3 w-3" /> },
  ];
  const otherTabs = [
    { key: "collection" as TabType, label: collectionLabel, icon: <Library className="h-3 w-3" /> },
    { key: "finds" as TabType, label: findsLabel, icon: <Heart className="h-3 w-3" /> },
    { key: "friends" as TabType, label: "friends", icon: <Users className="h-3 w-3" /> },
  ];
  const tabList = isOwnProfile ? ownTabs : otherTabs;

  return (
    <div
      className="min-h-screen pb-20"
      style={{ background: `linear-gradient(180deg, hsl(var(--background) / 0.25) 0%, hsl(var(--background)) 300px)` }}
    >
      <PullToRefreshIndicator {...pullToRefresh} />
      <PageHeader
        title={`@${profile.username || "user"}`}
        rightContent={
          isOwnProfile ? (
            <div className="flex items-center gap-2">
              {hasRadarAccess && (
                <button
                  onClick={() => navigate("/radar")}
                  className="text-muted-foreground hover:text-foreground transition-colors duration-150"
                >
                  <Radar className="h-5 w-5" />
                </button>
              )}
              <button
                onClick={() => setShowQR(true)}
                className="text-muted-foreground hover:text-foreground transition-colors duration-150"
              >
                <QrCode className="h-5 w-5" />
              </button>
            </div>
          ) : (
            <button
              onClick={() => setShowQR(true)}
              className="text-muted-foreground hover:text-foreground transition-colors duration-150"
            >
              <QrCode className="h-5 w-5" />
            </button>
          )
        }
      />

      <main className="mx-auto max-w-feed px-4 py-4 relative">
        {isOwnProfile && moons.length > 0 && (
          <div
            className="absolute inset-x-0 top-0 h-40 overflow-visible flex justify-center z-20 pointer-events-none"
            style={{
              WebkitMaskImage: "linear-gradient(to bottom, transparent 0%, black 40%, black 70%, transparent 100%)",
              maskImage: "linear-gradient(to bottom, transparent 0%, black 40%, black 70%, transparent 100%)",
            }}
          >
            <style>{`
              @keyframes moon-orbit {
                0%   { transform: translate(160px, 0px); }
                12%  { transform: translate(114px, -40px); }
                25%  { transform: translate(0px, -50px); }
                37%  { transform: translate(-114px, -40px); }
                50%  { transform: translate(-160px, 0px); }
                62%  { transform: translate(-114px, 55px); }
                75%  { transform: translate(0px, 70px); }
                87%  { transform: translate(114px, 55px); }
                100% { transform: translate(160px, 0px); }
              }
              @keyframes moon-glow {
                0%, 100% { box-shadow: 0 0 6px 2px var(--moon-color), 0 0 12px 4px var(--moon-color-dim); }
                50% { box-shadow: 0 0 12px 4px var(--moon-color), 0 0 24px 8px var(--moon-color-dim); }
              }
              @media (prefers-reduced-motion: reduce) {
                .moon-el { animation: none !important; }
                .moon-dot { animation: none !important; }
              }
            `}</style>
            <div style={{ position: "absolute", top: 16, width: 0, height: 0 }}>
              {moons.map((m) => (
                <div
                  key={m.id}
                  className="moon-el flex flex-col items-center"
                  style={
                    {
                      position: "absolute",
                      top: m.orbitTopOffset,
                      left: m.orbitLeftOffset,
                      animation: `moon-orbit ${m.orbitDuration}s linear infinite`,
                      animationDelay: `${m.orbitDelay}s`,
                    } as React.CSSProperties
                  }
                >
                  <button
                    type="button"
                    onClick={() => handleMoonTap(m.id)}
                    className="pointer-events-auto appearance-none border-0 bg-transparent p-0 flex items-center justify-center"
                    style={
                      {
                        position: "relative",
                        width: 32,
                        height: 32,
                        WebkitTapHighlightColor: "transparent",
                      } as React.CSSProperties
                    }
                  >
                    <span
                      className="rounded-full moon-dot"
                      style={
                        {
                          width: m.size,
                          height: m.size,
                          backgroundColor: m.color,
                          opacity: 0.75,
                          "--moon-color": m.color,
                          "--moon-color-dim": `${m.color}66`,
                          animation: `moon-glow 2.5s ease-in-out infinite`,
                        } as React.CSSProperties
                      }
                    />
                  </button>
                  {activeMoonId === m.id && (
                    <div
                      className="pointer-events-none absolute inset-0"
                    >
                      {m.mood && (
                        <span
                          aria-hidden="true"
                          className="absolute -top-4 left-1/2 -translate-x-1/2 text-[12px] transition-opacity duration-300"
                          style={{ opacity: 1 }}
                        >
                          {m.mood}
                        </span>
                      )}
                      <span
                        className="absolute top-full mt-0.5 left-1/2 -translate-x-1/2 text-[8px] transition-opacity duration-300 whitespace-nowrap"
                        style={{ color: "hsl(var(--foreground))", opacity: 1 }}
                      >
                        @{m.username || "·"}
                      </span>
                    </div>
                  )}
                  {activeMoonId !== m.id && (
                    <span
                      className="pointer-events-none absolute top-full mt-0.5 left-1/2 -translate-x-1/2 text-[8px] transition-opacity duration-300 whitespace-nowrap"
                      style={{ color: "hsl(var(--foreground))", opacity: !moonsFaded ? 1 : 0 }}
                    >
                      @{m.username || "·"}
                    </span>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* ── who this is · one line of numbers · actions · song of the week ── */}
        <div className="relative z-10 flex flex-col items-center text-center">
          {isOwnProfile && (
            <button
              onClick={handleSync}
              disabled={syncing}
              aria-label="sync your music now"
              className="absolute right-0 top-0 flex flex-col items-center gap-0.5 text-muted-foreground transition-colors hover:text-foreground"
            >
              <RefreshCw className={`h-4 w-4 ${syncing ? "animate-spin" : ""}`} />
              <span className="text-[9px] tabular-nums">
                {syncing
                  ? "syncing"
                  : syncResult
                    ? syncResult
                    : profile.last_synced_at
                      ? (() => {
                          const mins = Math.round((Date.now() - new Date(profile.last_synced_at).getTime()) / 60000);
                          if (mins < 1) return "just now";
                          if (mins < 60) return `${mins}m ago`;
                          const hrs = Math.round(mins / 60);
                          if (hrs < 24) return `${hrs}h ago`;
                          return `${Math.round(hrs / 24)}d ago`;
                        })()
                      : "sync"}
              </span>
            </button>
          )}

          <div className="h-20 w-20 overflow-hidden rounded-full bg-primary/20">
            {profile.avatar_url ? (
              <img src={profile.avatar_url} alt="" className="h-full w-full object-cover" />
            ) : (
              <div className="flex h-full w-full items-center justify-center bg-primary font-display text-2xl text-primary-foreground">
                {displayName[0].toUpperCase()}
              </div>
            )}
          </div>

          <h2 className="mt-3 text-lg font-medium leading-tight text-foreground">{displayName}</h2>
          {/* @username only when it says something the name doesn't */}
          {profile.username && profile.username.toLowerCase() === displayName.toLowerCase() ? null : (
            <div className="mt-0.5">
              {profile.username ? (
                <p className="text-xs text-muted-foreground">@{profile.username}</p>
              ) : isOwnProfile ? (
                usernameEdit ? (
                  <div className="flex flex-col items-center gap-1 mt-1">
                    <div className="flex items-center gap-2">
                      <input
                        value={newUsername}
                        onChange={(e) => setNewUsername(e.target.value.toLowerCase().replace(/[^a-z0-9._-]/g, ""))}
                        className="rounded-full bg-card border border-border px-3 py-1 text-sm text-foreground w-32"
                        placeholder="username"
                      />
                      <button onClick={handleSaveUsername} className="text-xs text-primary">
                        save
                      </button>
                    </div>
                    <span className="text-[10px] text-muted-foreground">letters, numbers, . _ - only</span>
                  </div>
                ) : (
                  <button onClick={() => setUsernameEdit(true)} className="text-sm text-primary hover:underline mt-1">
                    add username →
                  </button>
                )
              ) : (
                <p className="text-xs text-muted-foreground">@user</p>
              )}
            </div>
          )}
          {profile?.status && (
            <p className="mt-1.5 max-w-xs text-xs leading-snug text-muted-foreground">{profile.status}</p>
          )}

          {/* numbers: one quiet line */}
          <p className="mt-2.5 flex flex-wrap items-center justify-center gap-x-1.5 text-xs tabular-nums text-muted-foreground">
            <span>
              <span className="font-medium text-foreground">{visibleCollectionCount}</span> songs
            </span>
            {isOwnProfile ? (
              <>
                <span aria-hidden="true">·</span>
                <button onClick={() => setFollowModal("followers")} className="transition-colors hover:text-foreground">
                  <span className="font-medium text-foreground">{followerCount}</span> followers
                </button>
                <span aria-hidden="true">·</span>
                <button onClick={() => setFollowModal("following")} className="transition-colors hover:text-foreground">
                  <span className="font-medium text-foreground">{followingCount}</span> following
                </button>
              </>
            ) : (
              <>
                <span aria-hidden="true">·</span>
                <span>
                  <span className="font-medium text-foreground">{findsCount}</span> finds
                </span>
              </>
            )}
          </p>

          {/* someone else's profile: follow, bell, taste match on one row */}
          {!isOwnProfile && (
            <div className="mt-4 flex items-center gap-2">
              <FollowButton targetUserId={profile.id} />
              <NotifyBell targetUserId={profile.id} targetUsername={profile.username} />
              {tasteDetails && (
                <button
                  onClick={() => setShowTasteMatch(true)}
                  className={`flex h-9 items-center gap-1 rounded-full border px-3.5 text-xs font-medium transition-colors ${
                    tasteDetails.enough && tasteMatch !== null
                      ? "border-primary/60 text-primary hover:bg-primary/10"
                      : "border-border text-muted-foreground"
                  }`}
                  aria-label="see your taste match"
                >
                  {tasteDetails.enough && tasteMatch !== null ? (
                    <>
                      <span className="tabular-nums">{tasteMatch}%</span> match
                    </>
                  ) : (
                    "match: soon"
                  )}
                  <span aria-hidden="true">›</span>
                </button>
              )}
            </div>
          )}
          {showTasteMatch && tasteDetails && (
            <TasteMatchSheet
              match={tasteDetails}
              otherName={`@${profile?.username || "them"}`}
              myUsername={myUsername ?? undefined}
              otherUsername={profile?.username || undefined}
              otherAvatar={(profile as { avatar_url?: string | null } | null)?.avatar_url}
              onClose={() => setShowTasteMatch(false)}
            />
          )}

          <div className="mt-4 w-full max-w-sm">
            <SongOfWeek
              trackId={(profile as any).pick_track_id}
              setAt={(profile as any).pick_set_at}
              note={(profile as any).pick_note}
              isOwn={isOwnProfile}
              ownerId={(profile as any).id}
              sharerUsername={myUsername ?? undefined}
            />
          </div>
        </div>

        <div className="mt-5 mb-3 overflow-x-auto no-scrollbar">
          <div className="mx-auto flex w-max gap-1.5">
          {tabList.map((t) => (
            <button
              key={t.key}
              onClick={() => {
                if (tab === "collection" && t.key !== "collection") setCollectionPlatformFilter("all");
                setTab(t.key);
              }}
              className={`rounded-full px-3 py-1 text-[11px] font-medium transition-all duration-150 whitespace-nowrap flex items-center gap-1 relative flex-shrink-0 ${tab === t.key ? "bg-primary text-primary-foreground" : "bg-card border border-border text-muted-foreground"}`}
            >
              {"icon" in t && (t as any).icon}
              {t.label}
              {"badge" in t && (t as any).badge && (
                <span className="absolute -top-0.5 -right-0.5 h-2 w-2 rounded-full bg-primary" />
              )}
            </button>
          ))}
          </div>
        </div>

        {isOwnProfile && <PageTip id="library" steps={LIBRARY_TIPS} className="mb-3" />}

        {!dataLoaded ? (
          <div className="grid grid-cols-3 gap-2">
            {Array.from({ length: 6 }).map((_, i) => (
              <Skeleton key={i} className="aspect-square rounded-lg" />
            ))}
          </div>
        ) : tab === "finds" && isOwnProfile && findsView !== "saved" ? (
          <div>
            <FindsSwitch value={findsView} onChange={setFindsView} dot={unseenRecCount > 0} />
            <ForYouTab
              view={findsView === "sent" ? "sent" : "received"}
              received={recommendations}
              loaded={recsLoaded}
              onReceivedChange={setRecommendations}
              myUsername={myUsername ?? undefined}
            />
          </div>
        ) : tab === "finds" ? (
          <div>
          {isOwnProfile ? (
            <FindsSwitch value={findsView} onChange={setFindsView} dot={unseenRecCount > 0} />
          ) : (
            // what "finds" means, in one line
            <p className="mb-3 text-center text-[11px] text-muted-foreground">
              songs {profile.display_name || `@${profile.username}`} saved from friends on PLAI
            </p>
          )}
          {savedTracks.length > 0 ? (
            <div className="space-y-2">
              {savedTracks.map((s: any) => (
                <UnifiedTrackCard
                  key={s.id}
                  compact
                  hideReactions
                  track={{
                    id: s.id,
                    title: s.tracks?.title || "Unknown",
                    artist: s.tracks?.artist || "Unknown",
                    albumArtUrl: s.tracks?.album_art_url,
                    spotifyTrackId: s.tracks?.spotify_track_id,
                    appleMusicId: s.tracks?.apple_music_id,
                    spotifyLinkId: s.tracks?.spotify_link_id,
                    tidalTrackId: s.tracks?.tidal_track_id,
                    amazonMusicId: s.tracks?.amazon_music_id,
                    shortId: s.tracks?.short_id,
                    trackDbId: s.track_id,
                  }}
                  isSaved={isSaved(s.track_id)}
                  onToggleSave={() => toggleSave(s.track_id, s.source_user_id, "finds")}
                  onShare={() => setRecommendTrack({ id: s.track_id, title: s.tracks?.title, artist: s.tracks?.artist, shortId: s.tracks?.short_id })}
                  subtitle={
                    <p className="text-[10px] text-muted-foreground">
                      {s.source_context === "trending"
                        ? "from trending"
                        : s.profiles?.username
                          ? `from @${s.profiles.username}`
                          : s.profiles?.display_name
                            ? `from ${s.profiles.display_name}`
                            : "from feed"}
                    </p>
                  }
                />
              ))}
            </div>
          ) : (
            <p className="py-6 text-center text-sm text-muted-foreground">
              {isOwnProfile ? "songs you save from friends with the heart live here" : "no finds yet"}
            </p>
          )}
          </div>
        ) : tab === "activity" ? (
          <div className="space-y-1.5">
            <ShareStats />
            {activityLoaded && activity.length > 0 && (
              <div className="flex gap-1.5 overflow-x-auto no-scrollbar pb-1">
                {(["all", "saves", "reactions", "recommendations"] as ActivityFilterType[]).map((f) => (
                  <button
                    key={f}
                    onClick={() => setActivityFilter(f)}
                    className={`rounded-full px-3 py-1 text-[11px] font-medium transition-all duration-150 whitespace-nowrap ${
                      activityFilter === f
                        ? "bg-primary text-primary-foreground"
                        : "bg-card border border-border text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {f}
                  </button>
                ))}
              </div>
            )}
            {activityLoaded && activity.length === 0 ? (
              <div className="space-y-2">
                <p className="py-3 text-center text-sm text-muted-foreground">
                  when people save or react to your songs, you'll see it here.
                </p>
                <div className="rounded-xl border border-border bg-card p-2.5 opacity-50 relative border-l-4 border-l-primary">
                  <span className="absolute top-2 right-2 rounded-full bg-border px-2 py-0.5 text-[10px] text-muted-foreground">
                    example
                  </span>
                  <p className="text-sm text-foreground">
                    @musicfan saved <span className="text-primary">Beautiful Things</span>
                  </p>
                </div>
                <div className="rounded-xl border border-border bg-card p-2.5 opacity-50 relative">
                  <span className="absolute top-2 right-2 rounded-full bg-border px-2 py-0.5 text-[10px] text-muted-foreground">
                    example
                  </span>
                  <p className="text-sm text-foreground">
                    @friend reacted 🔥 to <span className="text-primary">Swim</span>
                  </p>
                </div>
              </div>
            ) : !activityLoaded ? (
              <div className="flex justify-center py-6">
                <div className="h-6 w-6 animate-spin rounded-full border-2 border-primary border-t-transparent" />
              </div>
            ) : filteredActivity.length === 0 ? (
              <p className="py-4 text-center text-sm text-muted-foreground">nothing here yet</p>
            ) : (
              filteredActivity.map((item, i) => (
                <div
                  key={i}
                  className={`rounded-xl border border-border bg-card p-2.5 ${item.type === "save" ? "border-l-4 border-l-primary" : ""}`}
                >
                  <div className="flex items-center gap-2">
                    {item.type === "recommendation" ? (
                      <Send className="h-4 w-4 text-primary flex-shrink-0" />
                    ) : item.avatarUrl ? (
                      <div className="h-5 w-5 overflow-hidden rounded-full bg-primary/20 flex-shrink-0">
                        <img src={item.avatarUrl} alt="" className="h-full w-full object-cover" />
                      </div>
                    ) : null}
                    <p className="text-xs text-foreground flex-1 min-w-0">
                      {item.type === "save" ? (
                        <>
                          <Link to={`/profile/${item.username}`} className="text-primary hover:underline">
                            @{item.username || item.displayName}
                          </Link>
                          {" saved "}
                          <span className="text-primary">{item.trackTitle}</span>
                        </>
                      ) : item.type === "reaction" ? (
                        <>
                          <Link to={`/profile/${item.username}`} className="text-primary hover:underline">
                            @{item.username || item.displayName}
                          </Link>
                          {" reacted "}
                          {item.emoji}
                          {" to "}
                          <span className="text-primary">{item.trackTitle}</span>
                        </>
                      ) : (
                        <>
                          <Link to={`/profile/${item.username}`} className="text-primary hover:underline">
                            @{item.username || item.displayName}
                          </Link>
                          {" recommended "}
                          <span className="text-primary">{item.trackTitle}</span>
                          {" for you"}
                        </>
                      )}
                    </p>
                    {item.type === "recommendation" && item.albumArtUrl && (
                      <div className="h-8 w-8 rounded overflow-hidden flex-shrink-0">
                        <img src={item.albumArtUrl} alt="" className="h-full w-full object-cover" />
                      </div>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        ) : tab === "friends" ? (
          <div className="space-y-2">
            {isOwnProfile && profile?.username && (
              <button
                onClick={() => shareInvite(profile.username!)}
                className="flex w-full items-center gap-3 rounded-xl border border-dashed border-primary/40 p-3 text-left transition-colors hover:bg-primary/5"
                style={{ touchAction: "manipulation" }}
              >
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary">
                  <UserPlus className="h-4 w-4" />
                </span>
                <span className="min-w-0">
                  <span className="block text-sm font-medium text-foreground">invite a friend</span>
                  <span className="block text-xs text-muted-foreground">they join, you follow each other automatically</span>
                </span>
              </button>
            )}
            {!friendsLoaded ? (
              <div className="flex justify-center py-6">
                <div className="h-6 w-6 animate-spin rounded-full border-2 border-primary border-t-transparent" />
              </div>
            ) : friends.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">
                {isOwnProfile ? "you're not following anyone yet" : "not following anyone yet"}
              </p>
            ) : (
              friends.map((f) => {
                const p = f.profiles;
                if (!p) return null;
                return (
                  <Link
                    key={p.id}
                    to={`/profile/${p.username || p.id}`}
                    className="flex items-center gap-3 rounded-xl bg-card border border-border p-3 hover:bg-secondary/50 transition-colors"
                  >
                    <div
                      className="h-10 w-10 rounded-full overflow-hidden flex-shrink-0"
                      style={{ backgroundColor: "hsl(var(--primary))" }}
                    >
                      {p.avatar_url ? (
                        <img src={p.avatar_url} alt="" className="h-full w-full object-cover" />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center text-sm font-bold text-white">
                          {(p.display_name || "U")[0].toUpperCase()}
                        </div>
                      )}
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium text-foreground truncate">{p.display_name || "User"}</p>
                      <p className="text-xs text-muted-foreground">@{p.username || "user"}</p>
                    </div>
                    {isOwnProfile && typeof friendMatches.get(p.id) === "number" && (
                      <span
                        className="shrink-0 rounded-full bg-primary/15 px-2 py-0.5 text-[11px] font-medium tabular-nums text-primary"
                        aria-label={`${friendMatches.get(p.id)}% taste match`}
                        title="taste match"
                      >
                        {friendMatches.get(p.id)}% match
                      </span>
                    )}
                  </Link>
                );
              })
            )}
          </div>
        ) : (
          <>
            {sortedPlatforms.length > 1 && collectionFilter !== "hidden" && (
              <div className="flex gap-1.5 overflow-x-auto no-scrollbar mb-3">
                {(["all", ...sortedPlatforms] as const).map((p) => {
                  const label = p === "all" ? "all" : p === "youtube" ? "youtube" : p === "apple" ? "apple music" : p;
                  return (
                    <button
                      key={p}
                      onClick={() => setCollectionPlatformFilter(p)}
                      className={`rounded-full px-3 py-1 text-[11px] font-medium transition-all duration-150 whitespace-nowrap ${
                        collectionPlatformFilter === p
                          ? "bg-primary text-primary-foreground"
                          : "bg-card border border-border text-muted-foreground"
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            )}
            {isOwnProfile && (
              <div className="mb-4 flex justify-center">
                <button
                  onClick={() => setCollectionFilter((prev) => (prev === "hidden" ? "timeline" : "hidden"))}
                  className={`rounded-full px-3 py-1 text-[10px] font-medium transition-all duration-150 ${
                    collectionFilter === "hidden"
                      ? "bg-primary/20 text-primary"
                      : "bg-card border border-border text-muted-foreground"
                  }`}
                >
                  hidden ({filteredHiddenTracks.length})
                </button>
              </div>
            )}

            {collectionFilter === "hidden" ? (
              !hiddenLoaded ? (
                <div className="flex justify-center py-6">
                  <div className="h-6 w-6 animate-spin rounded-full border-2 border-primary border-t-transparent" />
                </div>
              ) : filteredHiddenTracks.length === 0 ? (
                <p className="py-6 text-center text-sm text-muted-foreground">no hidden songs</p>
              ) : (
                <div className="space-y-2">
                  {filteredHiddenTracks.map((h: any) => (
                    <div key={h.id}>
                      <UnifiedTrackCard
                        compact
                        hideReactions
                        track={{
                          id: h.id,
                          title: h.tracks?.title || "Unknown",
                          artist: h.tracks?.artist || "Unknown",
                          albumArtUrl: h.tracks?.album_art_url,
                          spotifyTrackId: h.tracks?.spotify_track_id,
                          appleMusicId: h.tracks?.apple_music_id,
                          spotifyLinkId: h.tracks?.spotify_link_id,
                          tidalTrackId: h.tracks?.tidal_track_id,
                          amazonMusicId: h.tracks?.amazon_music_id,
                          shortId: h.tracks?.short_id,
                          trackDbId: h.track_id,
                        }}
                        isSaved={isSaved(h.track_id)}
                        onToggleSave={() => toggleSave(h.track_id)}
                      />
                      <div className="flex gap-4 px-3 pt-1 pb-1">
                        <button
                          onClick={() => handleUnhideTrack(h.id)}
                          className="text-xs text-muted-foreground hover:text-foreground transition-colors"
                        >
                          unhide
                        </button>
                        <button
                          onClick={() =>
                            setPendingRemoveTrack({
                              hiddenId: h.id,
                              trackId: h.track_id,
                              title: h.tracks?.title,
                            })
                          }
                          className="text-xs text-muted-foreground hover:text-foreground transition-colors"
                        >
                          remove
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )
            ) : collectionTimelineGroups.length > 0 ? (
              <div className="space-y-6">
                {collectionTimelineGroups.map((group) => (
                  <section key={group.label} className="space-y-2">
                    <p className="px-1 text-[10px] font-medium tracking-[0.18em] text-muted-foreground/70">
                      {group.label}
                    </p>
                    <div className="space-y-2">
                      {group.items.map((like: any) => (
                        <UnifiedTrackCard
                          key={like.id}
                          compact
                          hideReactions
                          track={{
                            id: like.id,
                            title: like.tracks?.title || "Unknown",
                            artist: like.tracks?.artist || "Unknown",
                            album: like.tracks?.album,
                            albumArtUrl: like.tracks?.album_art_url,
                            spotifyTrackId: like.tracks?.spotify_track_id,
                            appleMusicId: like.tracks?.apple_music_id,
                            spotifyLinkId: like.tracks?.spotify_link_id,
                            tidalTrackId: like.tracks?.tidal_track_id,
                            amazonMusicId: like.tracks?.amazon_music_id,
                            shortId: like.tracks?.short_id,
                            likeId: like.id,
                            trackDbId: like.track_id,
                          }}
                          isSaved={isSaved(like.track_id)}
                          onToggleSave={() => toggleSave(like.track_id, profile.id, "collection")}
                          sourceUserId={profile.id}
                          sourceContext={!isOwnProfile ? "finds" : undefined}
                          onHide={isOwnProfile ? () => {
                            setLikes(prev => prev.filter(l => l.id !== like.id));
                            setCollectionExclusionIds(prev => new Set(prev).add(like.track_id));
                          } : undefined}
                          onShare={() => setRecommendTrack({ id: like.track_id, title: like.tracks?.title, artist: like.tracks?.artist, shortId: like.tracks?.short_id })}
                        />
                      ))}
                    </div>
                  </section>
                ))}
                {hasMoreLikes && (
                  <div className="flex justify-center pt-2">
                    <button
                      onClick={loadMoreLikes}
                      disabled={loadingMoreLikes}
                      className="rounded-full border border-border bg-card px-5 py-2 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground disabled:opacity-60"
                      style={{ touchAction: "manipulation" }}
                    >
                      {loadingMoreLikes
                        ? "loading…"
                        : "show more"}
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <p className="py-6 text-center text-sm text-muted-foreground">
                {isOwnProfile ? "your likes will appear here — tap sync to import" : "no tracks yet"}
              </p>
            )}
          </>
        )}

        <div className="mt-12 flex justify-center">
          <button onClick={handleEasterEggTap} className="text-[10px] text-muted-foreground select-none">
            PLAI
          </button>
        </div>
      </main>

      {recommendTrack && (
        <RecommendModal
          trackId={recommendTrack.id}
          trackTitle={recommendTrack.title || "this song"}
          trackArtist={recommendTrack.artist}
          shortId={recommendTrack.shortId}
          sharerUsername={myUsername ?? undefined}
          onClose={() => setRecommendTrack(null)}
        />
      )}

      {showQR && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm"
          onClick={() => setShowQR(false)}
        >
          <div
            className="relative mx-4 w-full max-w-xs rounded-3xl border border-border bg-card p-6 text-center"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              onClick={() => setShowQR(false)}
              aria-label="close"
              className="absolute right-3 top-3 text-muted-foreground hover:text-foreground"
            >
              <X className="h-5 w-5" />
            </button>
            <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-primary">
              {isOwnProfile ? "scan to join me on PLAI" : `@${profile?.username || "user"} on PLAI`}
            </p>
            {/* dark on white: phone cameras read it far more reliably than light-on-dark */}
            <div className="mx-auto mt-4 w-fit rounded-2xl bg-white p-4 shadow-lg">
              <QRCodeSVG
                value={
                  isOwnProfile && profile?.username
                    ? inviteLink(profile.username)
                    : `${APP_URL}/profile/${profile?.username || profile?.id}`
                }
                size={216}
                level="H"
                bgColor="#ffffff"
                fgColor="#080B12"
                imageSettings={{ src: "/icon-192.png", height: 48, width: 48, excavate: true }}
              />
            </div>
            <p className="mt-4 text-sm font-medium text-foreground">@{profile?.username || "user"}</p>
            {isOwnProfile && (
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                They point their camera here, sign up, and you follow each other automatically.
              </p>
            )}
            <div className="mt-4 flex justify-center gap-2">
              {isOwnProfile && profile?.username ? (
                <>
                  <button
                    onClick={() => shareInvite(profile.username!)}
                    className="rounded-full bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/80"
                  >
                    share invite
                  </button>
                  <button
                    onClick={() =>
                      navigator.clipboard
                        .writeText(inviteLink(profile.username!))
                        .then(() => toast.success("invite link copied"), () => toast(inviteLink(profile.username!)))
                    }
                    className="flex items-center gap-1.5 rounded-full border border-border px-4 py-2 text-sm text-foreground hover:border-primary/50"
                  >
                    <Copy className="h-3.5 w-3.5" /> copy
                  </button>
                </>
              ) : (
                <button
                  onClick={copyProfileLink}
                  className="flex items-center gap-2 rounded-full bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/80"
                >
                  <Copy className="h-4 w-4" /> copy profile link
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {followModal && profile && (
        <FollowersModal profileId={profile.id} mode={followModal} onClose={() => setFollowModal(null)} showMatches={isOwnProfile} />
      )}
      {pendingRemoveTrack && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm"
          onClick={() => setPendingRemoveTrack(null)}
        >
          <div
            className="bg-card border border-border rounded-2xl p-6 max-w-xs w-full mx-4 text-center relative"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              onClick={() => setPendingRemoveTrack(null)}
              className="absolute top-3 right-3 text-muted-foreground hover:text-foreground"
            >
              <X className="h-5 w-5" />
            </button>
            <p className="text-lg font-medium text-foreground">remove from collection?</p>
            <p className="mt-2 text-sm text-muted-foreground">
              {pendingRemoveTrack.title ? `"${pendingRemoveTrack.title}" will be removed from your PLAI collection.` : "This song will be removed from your PLAI collection."}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">you can still like it again later if you change your mind.</p>
            <div className="mt-5 flex gap-2">
              <button
                onClick={() => setPendingRemoveTrack(null)}
                className="flex-1 rounded-full border border-border bg-card px-4 py-2 text-sm font-medium text-muted-foreground transition-all duration-150 hover:text-foreground"
              >
                cancel
              </button>
              <button
                onClick={() => handleRemoveHiddenTrack(pendingRemoveTrack.hiddenId, pendingRemoveTrack.trackId)}
                className="flex-1 rounded-full bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-all duration-150 hover:bg-primary/80"
              >
                remove
              </button>
            </div>
          </div>
        </div>
      )}
      {showFlappy && <FlappyBird onClose={() => setShowFlappy(false)} />}
      <BottomNav />
    </div>
  );
};

export default Profile;
