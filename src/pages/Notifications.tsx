import { useEffect, useState } from "react";
import { Navigate, Link } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import PageHeader from "@/components/PageHeader";
import BottomNav from "@/components/BottomNav";
import { Bell, UserPlus, Heart, Disc, Send, Music, CalendarHeart, MessageCircle, X } from "lucide-react";
import SwipeToDismiss from "@/components/SwipeToDismiss";
import { RecapSheet, loadLatestRecap, type Recap } from "@/components/WeeklyRecapCard";
import { NOTIFICATIONS_CHANGED } from "@/hooks/useUnreadNotifications";

interface Notification {
  id: string;
  type: string;
  actor_id: string | null;
  track_id: string | null;
  read: boolean;
  data: any;
  created_at: string;
}

const ICONS: Record<string, any> = {
  follow: UserPlus,
  reaction: Heart,
  save: Disc,
  recommendation: Send,
  rec_reaction: Send,
  new_music: Music,
  weekly_recap: CalendarHeart,
  invite_joined: UserPlus,
  spotify_request: Music,
  pick_reminder: Music,
  spotify_approved: Music,
  rec_reply: MessageCircle,
};

const typeLabel = (type: string, data: any) => {
  switch (type) {
    case "follow":
      return "followed you";
    case "reaction":
      return `reacted ${data?.emoji || ""} to your song`;
    case "save":
      return data?.context === "recommendation" ? "saved the song you sent" : "saved your song";
    case "rec_reaction":
      return `reacted ${data?.emoji || ""} to the song you sent`;
    case "recommendation":
      return "recommended you a song";
    case "weekly_recap":
      return "is ready";
    case "pick_reminder":
      return "— what's on repeat? open any song and tap “make this my song of the week”";
    case "spotify_request":
      return `asked to connect Spotify${data?.email ? ` (${data.email})` : ""}: add them in Spotify, then mark them added`;
    case "spotify_approved":
      return "is ready for you: tap to connect it";
    case "invite_joined":
      return "joined PLAI from your invite — you follow each other now";
    case "rec_reply":
      return data?.sent_by_me ? "replied to the song you sent" : "replied about the song they sent you";
    case "new_music": {
      const count = Number(data?.count) || 1;
      return count === 1 ? "added a new song" : `added ${count} new songs`;
    }
    default:
      return "did something";
  }
};

const timeAgo = (ts: string) => {
  const mins = Math.round((Date.now() - new Date(ts).getTime()) / 60000);
  if (mins < 1) return "now";
  if (mins < 60) return `${mins}m`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs}h`;
  return `${Math.round(hrs / 24)}d`;
};

const Notifications = () => {
  const { user, loading: authLoading } = useAuth();
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [recap, setRecap] = useState<Recap | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);

  const changed = () => window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED));
  // Notifications stay until you swipe them away (or clear them all)
  const remove = (id: string) => {
    setNotifications((list) => list.filter((n) => n.id !== id));
    (supabase.from("notifications" as any).delete().eq("id", id) as any).then(changed);
  };
  const clearAll = async () => {
    if (!user) return;
    if (!confirmClear) {
      setConfirmClear(true);
      setTimeout(() => setConfirmClear(false), 3000);
      return;
    }
    setNotifications([]);
    setConfirmClear(false);
    await (supabase.from("notifications" as any).delete().eq("user_id", user.id) as any);
    changed();
  };
  const openRecap = async () => {
    if (!user) return;
    const r = await loadLatestRecap(user.id);
    if (r) setRecap(r);
  };

  useEffect(() => {
    if (!user) return;
    const load = async () => {
      const { data } = await (supabase
        .from("notifications" as any)
        .select("*")
        .eq("user_id", user.id)
        .order("created_at", { ascending: false })
        .limit(50) as any);
      setNotifications(data || []);
      setLoaded(true);

      // Mark unread as read
      const unreadIds = (data || []).filter((n: any) => !n.read).map((n: any) => n.id);
      if (unreadIds.length > 0) {
        await (supabase
          .from("notifications" as any)
          .update({ read: true } as any)
          .in("id", unreadIds) as any);
        changed(); // the bell's dot goes away now (they stay listed, still highlighted, until removed)
      }
    };
    load();
  }, [user]);

  if (authLoading) return null;
  if (!user) return <Navigate to="/" replace />;

  return (
    <div className="min-h-screen bg-background pb-20">
      <PageHeader title="Notifications" />
      <main className="mx-auto max-w-feed px-4 py-4">
        {loaded && notifications.length > 0 && (
          <div className="mb-2 flex items-center justify-between px-1 text-[11px] text-muted-foreground">
            <span>swipe left to remove</span>
            <button onClick={clearAll} className={confirmClear ? "font-medium text-destructive" : "hover:text-foreground"}>
              {confirmClear ? "tap again to clear all" : "clear all"}
            </button>
          </div>
        )}
        {!loaded ? (
          <div className="space-y-3">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-14 rounded-xl bg-card animate-pulse" />
            ))}
          </div>
        ) : notifications.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 text-center">
            <div className="flex h-14 w-14 items-center justify-center rounded-full bg-card border border-border mb-4">
              <Bell className="h-6 w-6 text-muted-foreground" />
            </div>
            <p className="text-sm text-muted-foreground">no notifications yet</p>
            <p className="text-xs text-muted-foreground/60 mt-1">
              when someone follows, reacts, saves, or recommends — it'll show up here
            </p>
          </div>
        ) : (
          <div className="space-y-1">
            {notifications.map((n) => {
              const Icon = ICONS[n.type] || Bell;
              const actorName = n.type === "weekly_recap"
                ? "your week on PLAI"
                : n.type === "pick_reminder"
                  ? "pick your song of the week"
                  : n.type === "spotify_request"
                  ? n.data?.name || n.data?.email || "someone"
                  : n.type === "spotify_approved"
                    ? "Spotify"
                    : n.data?.actor_username ? `@${n.data.actor_username}` : "someone";
              const trackInfo = n.data?.track_title ? ` · ${n.data.track_title}` : "";
              return (
                <SwipeToDismiss key={n.id} onDismiss={() => remove(n.id)}>
                <div
                  className={`group flex items-start gap-3 rounded-xl px-3 py-3 transition-colors duration-150 ${
                    !n.read ? "bg-primary/5" : ""
                  } ${n.type === "weekly_recap" ? "cursor-pointer" : ""}`}
                  onClick={n.type === "weekly_recap" ? openRecap : undefined}
                >
                  <div className="flex-shrink-0 mt-0.5">
                    {n.data?.actor_avatar ? (
                      <img
                        src={n.data.actor_avatar}
                        alt=""
                        className="h-8 w-8 rounded-full object-cover"
                      />
                    ) : (
                      <div className="flex h-8 w-8 items-center justify-center rounded-full bg-card border border-border">
                        <Icon className="h-3.5 w-3.5 text-muted-foreground" />
                      </div>
                    )}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm text-foreground leading-snug">
                      {n.data?.actor_username ? (
                        <Link to={`/profile/${n.data.actor_username}`} className="font-medium hover:underline">
                          {actorName}
                        </Link>
                      ) : n.type === "weekly_recap" ? (
                        <button onClick={openRecap} className="font-medium hover:underline">
                          {actorName}
                        </button>
                      ) : n.type === "pick_reminder" ? (
                        <Link to="/profile" className="font-medium hover:underline">
                          {actorName}
                        </Link>
                      ) : n.type === "spotify_request" || n.type === "spotify_approved" ? (
                        <Link
                          to={n.type === "spotify_request" ? "/admin" : "/settings#connected-platforms"}
                          className="font-medium hover:underline"
                        >
                          {actorName}
                        </Link>
                      ) : (
                        <span className="font-medium">{actorName}</span>
                      )}{" "}
                      <span className="text-muted-foreground">{typeLabel(n.type, n.data)}</span>
                    </p>
                    {trackInfo && (
                      <p className="text-xs text-muted-foreground/70 truncate mt-0.5">
                        {n.type === "new_music" && Number(n.data?.count) > 1 ? "latest: " : ""}
                        {n.data.track_title} — {n.data.track_artist}
                      </p>
                    )}
                    {n.type === "weekly_recap" && (
                      <p className="text-xs text-muted-foreground/70 mt-0.5">
                        {n.data?.summary}
                        <span className="ml-1 font-medium text-primary">open →</span>
                      </p>
                    )}
                    {(n.type === "recommendation" || n.type === "rec_reply") && n.data?.message && (
                      <p className="text-xs text-foreground/80 mt-1 italic truncate">“{n.data.message}”</p>
                    )}
                  </div>
                  <span className="text-[10px] text-muted-foreground/50 flex-shrink-0 mt-1">
                    {timeAgo(n.created_at)}
                  </span>
                  {!n.read && (
                    <span className="h-2 w-2 rounded-full bg-primary flex-shrink-0 mt-2" />
                  )}
                  {/* (on a computer: hover to remove) */}
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      remove(n.id);
                    }}
                    aria-label="remove notification"
                    className="mt-0.5 hidden h-5 w-5 shrink-0 items-center justify-center rounded-full text-muted-foreground opacity-0 transition-opacity hover:text-foreground focus:opacity-100 group-hover:opacity-100 sm:flex"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
                </SwipeToDismiss>
              );
            })}
          </div>
        )}
      </main>
      {recap && <RecapSheet recap={recap} onClose={() => setRecap(null)} />}
      <BottomNav />
    </div>
  );
};

export default Notifications;
