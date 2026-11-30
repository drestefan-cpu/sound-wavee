import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import { Share, X } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { useSheetDrag } from "@/hooks/useSheetDrag";
import { makeRecapImage } from "@/lib/recapImage";

/**
 * "your week on PLAI": the Friday recap.
 *  - WeeklyRecapCard: at the top of the friends feed for 3 days; tap to open, share icon, ×
 *  - RecapSheet: the full recap (also opened from its notification), with a share picture
 */

export type Recap = {
  id: string;
  week_start: string;
  created_at: string;
  data: {
    liked?: number;
    top_artist?: string;
    top_artist_count?: number;
    reactions?: number;
    top_emoji?: string;
    saves?: number;
    received?: number;
    friend_songs?: number;
    top_friend?: { username: string; name: string; count: number };
    shared?: { title: string; artist: string; friends: string[] };
    picks?: { username: string; name: string; title: string; artist: string }[];
  };
};

const fmt = (d: Date) => d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
export const recapRange = (r: Recap) => {
  const end = new Date(r.created_at);
  return `${fmt(new Date(end.getTime() - 6 * 86400_000))} – ${fmt(end)}`;
};
const recapStats = (d: Recap["data"]) =>
  [
    { n: d.liked || 0, label: d.liked === 1 ? "song liked" : "songs liked" },
    { n: d.reactions || 0, label: d.reactions === 1 ? "reaction" : "reactions", extra: d.top_emoji },
    { n: d.saves || 0, label: "saved from you" },
    { n: d.received || 0, label: "sent to you" },
  ].filter((s) => s.n > 0);

/** The signed-in person's latest recap */
export async function loadLatestRecap(userId: string, onlyFresh = false): Promise<Recap | null> {
  let q = supabase
    .from("weekly_recaps" as any)
    .select("id, week_start, created_at, data")
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(1);
  if (onlyFresh) q = q.eq("dismissed", false).gte("created_at", new Date(Date.now() - 3 * 86400_000).toISOString());
  const { data } = await q;
  return ((data as unknown as Recap[]) || [])[0] || null;
}

// ── the full recap ───────────────────────────────────────────────────────────
export const RecapSheet = ({ recap, onClose }: { recap: Recap; onClose: () => void }) => {
  const { user } = useAuth();
  const navigate = useNavigate();
  const { panelRef, handlers, sheetStyle, backdropStyle, close } = useSheetDrag(onClose);
  const [sharing, setSharing] = useState(false);
  const [preview, setPreview] = useState<string | null>(null);
  const d = recap.data;
  const stats = recapStats(d);

  const go = (path: string) => {
    close();
    setTimeout(() => navigate(path), 230);
  };

  const share = async () => {
    if (!user) return;
    setSharing(true);
    try {
      const { data: me } = await supabase
        .from("profiles")
        .select("username, avatar_url, pick_track_id, pick_set_at")
        .eq("id", user.id)
        .maybeSingle();
      const m = me as unknown as { username: string; avatar_url: string | null; pick_track_id: string | null; pick_set_at: string | null } | null;
      let pick: { title: string; artist: string; artUrl: string | null } | null = null;
      if (m?.pick_track_id && m.pick_set_at && Date.now() - new Date(m.pick_set_at).getTime() < 7 * 86400_000) {
        const { data: t } = await supabase.from("tracks").select("title, artist, album_art_url").eq("id", m.pick_track_id).maybeSingle();
        if (t) pick = { title: t.title, artist: t.artist, artUrl: t.album_art_url };
      }
      const username = m?.username || "me";
      const blob = await makeRecapImage({
        username,
        avatarUrl: m?.avatar_url,
        range: recapRange(recap),
        // (the picture is seen by other people: "saved from you" → "saved from me")
        stats: stats.map((s) => ({ ...s, label: s.label.replace(/\byou\b/, "me") })),
        topArtist: d.top_artist ? { name: d.top_artist, count: d.top_artist_count } : null,
        pick,
      });
      const text = `my week on PLAI 🎧 https://plai.delaneyprojects.xyz/profile/${username}`;
      const file = new File([blob], "my-week-on-plai.png", { type: "image/png" });
      if (navigator.canShare?.({ files: [file] })) {
        try {
          await navigator.share({ files: [file], text });
        } catch (err) {
          if ((err as Error)?.name !== "AbortError") throw err;
        }
      } else {
        setPreview(URL.createObjectURL(blob));
        navigator.clipboard?.writeText(text).catch(() => {});
      }
    } catch {
      toast.error("couldn't make the picture — try again");
    } finally {
      setSharing(false);
    }
  };

  const rows: { label: string; value: React.ReactNode; onClick?: () => void }[] = [];
  if (d.top_artist) {
    rows.push({
      label: "your top artist",
      value: (
        <>
          {d.top_artist}
          {d.top_artist_count ? <span className="text-muted-foreground"> · {d.top_artist_count} songs liked</span> : null}
        </>
      ),
      onClick: () => go(`/artist/${encodeURIComponent(d.top_artist!)}`),
    });
  }
  if (d.shared) {
    const names = d.shared.friends || [];
    rows.push({
      label: `you & ${names.length > 1 ? `${names[0]} +${names.length - 1}` : names[0]} both love`,
      value: (
        <>
          {d.shared.title}
          <span className="text-muted-foreground"> · {d.shared.artist}</span>
        </>
      ),
    });
  }
  if (d.top_friend) {
    rows.push({
      label: "most active friend",
      value: (
        <>
          {d.top_friend.name}
          <span className="text-muted-foreground"> · added {d.top_friend.count} {d.top_friend.count === 1 ? "song" : "songs"}</span>
        </>
      ),
      onClick: () => go(`/profile/${d.top_friend!.username}`),
    });
  }
  for (const p of d.picks || []) {
    rows.push({
      label: `${p.name}'s song of the week`,
      value: (
        <>
          {p.title}
          <span className="text-muted-foreground"> · {p.artist}</span>
        </>
      ),
      onClick: () => go(`/profile/${p.username}`),
    });
  }

  return createPortal(
    <div
      className="fixed inset-0 z-[70] flex items-end justify-center backdrop-blur-sm sm:items-center"
      style={backdropStyle}
      onClick={close}
      role="dialog"
      aria-modal="true"
      aria-label="your week on PLAI"
    >
      <div
        ref={panelRef}
        {...handlers}
        className="relative max-h-[86dvh] w-full overflow-y-auto overscroll-contain rounded-t-3xl border border-border bg-card px-5 motion-safe:animate-sheet-up sm:mx-4 sm:max-w-sm sm:rounded-2xl"
        style={{ ...sheetStyle, paddingBottom: "calc(env(safe-area-inset-bottom, 0px) + 1.5rem)" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sticky top-0 z-10 -mx-5 flex h-11 items-center justify-center bg-card px-5">
          <span className="h-1 w-10 rounded-full bg-border sm:hidden" aria-hidden="true" />
          <button
            onClick={close}
            aria-label="close"
            className="absolute right-3 top-1.5 flex h-8 w-8 items-center justify-center rounded-full text-muted-foreground hover:text-foreground"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="text-center">
          <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-primary">your week on PLAI</p>
          <p className="mt-1 text-xs text-muted-foreground">{recapRange(recap)}</p>
        </div>

        {stats.length > 0 ? (
          <div className={`mt-6 grid gap-x-4 gap-y-6 ${stats.length === 1 ? "grid-cols-1" : "grid-cols-2"}`}>
            {stats.map((s) => (
              <div key={s.label} className="text-center">
                <p className="flex items-baseline justify-center gap-1 text-4xl font-semibold leading-none tabular-nums text-foreground">
                  {s.n}
                  {s.extra && <span className="text-xl leading-none">{s.extra}</span>}
                </p>
                <p className="mt-1.5 text-xs text-muted-foreground">{s.label}</p>
              </div>
            ))}
          </div>
        ) : (
          <p className="mt-6 text-center text-sm text-muted-foreground">A quiet week for you, but your friends were busy.</p>
        )}

        {rows.length > 0 && (
          <ul className="mt-6 divide-y divide-border border-t border-border">
            {rows.map((r) => (
              <li key={r.label}>
                <button
                  onClick={r.onClick}
                  disabled={!r.onClick}
                  className="flex w-full items-center gap-3 py-3 text-left disabled:cursor-default"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block text-[10px] uppercase tracking-wider text-primary">{r.label}</span>
                    <span className="block truncate text-sm text-foreground">{r.value}</span>
                  </span>
                  {r.onClick && <span className="text-muted-foreground">›</span>}
                </button>
              </li>
            ))}
          </ul>
        )}

        <button
          onClick={share}
          disabled={sharing}
          className="mt-6 flex h-12 w-full items-center justify-center gap-2 rounded-full bg-primary text-sm font-medium text-primary-foreground disabled:opacity-60"
        >
          {sharing ? (
            <span className="h-4 w-4 animate-spin rounded-full border-2 border-primary-foreground border-t-transparent" />
          ) : (
            <Share className="h-4 w-4" />
          )}
          share my week
        </button>
        <p className="mt-2 text-center text-[10px] text-muted-foreground">the picture shows only your own week, not your friends</p>
      </div>

      {preview && (
        <div
          className="fixed inset-0 z-[80] flex flex-col items-center justify-center gap-3 bg-background/95 p-6"
          onClick={() => {
            URL.revokeObjectURL(preview);
            setPreview(null);
          }}
        >
          <img src={preview} alt="your week on PLAI picture" className="max-h-[70dvh] w-auto rounded-2xl border border-border" />
          <p className="max-w-xs text-center text-xs leading-relaxed text-muted-foreground">
            Press and hold the picture to save or share it. The caption is copied, ready to paste.
          </p>
          <button className="text-xs font-medium text-primary">done</button>
        </div>
      )}
    </div>,
    document.body,
  );
};

// ── the card at the top of the feed ──────────────────────────────────────────
const WeeklyRecapCard = () => {
  const { user } = useAuth();
  const [recap, setRecap] = useState<Recap | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!user) return;
    const forced = new URLSearchParams(window.location.search).get("recap") === "1";
    loadLatestRecap(user.id, !forced).then((r) => {
      setRecap(r);
      if (forced && r) setOpen(true); // opened from the notification / push
    });
  }, [user]);

  if (!recap) return null;
  const stats = recapStats(recap.data);

  const dismiss = () => {
    setRecap(null);
    supabase.from("weekly_recaps" as any).update({ dismissed: true } as any).eq("id", recap.id).then(() => {});
  };

  return (
    <>
      <section
        aria-label="your week on PLAI"
        className="mb-4 cursor-pointer rounded-2xl border border-primary/30 bg-card px-5 py-4 transition-colors hover:border-primary/60"
        onClick={() => setOpen(true)}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-foreground">your week on PLAI</h2>
            <p className="text-[11px] text-muted-foreground">{recapRange(recap)}</p>
          </div>
          <div className="flex items-center gap-3">
            <button
              onClick={(e) => {
                e.stopPropagation();
                setOpen(true);
              }}
              aria-label="share your week"
              className="text-muted-foreground hover:text-primary"
            >
              <Share className="h-4 w-4" />
            </button>
            <button
              onClick={(e) => {
                e.stopPropagation();
                dismiss();
              }}
              aria-label="hide recap"
              className="text-muted-foreground hover:text-foreground"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {stats.length > 0 && (
          <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4">
            {stats.map((s) => (
              <div key={s.label}>
                <p className="flex h-6 items-baseline gap-1 text-2xl font-semibold leading-none tabular-nums text-foreground">
                  {s.n}
                  {s.extra && <span className="text-sm leading-none">{s.extra}</span>}
                </p>
                <p className="mt-1 text-[11px] text-muted-foreground">{s.label}</p>
              </div>
            ))}
          </div>
        )}
        {recap.data.top_artist && (
          <p className="mt-3 truncate text-xs text-muted-foreground">
            top artist <span className="text-foreground">{recap.data.top_artist}</span>
          </p>
        )}
        <p className="mt-2 text-[11px] font-medium text-primary">see your week →</p>
      </section>
      {open && <RecapSheet recap={recap} onClose={() => setOpen(false)} />}
    </>
  );
};

export default WeeklyRecapCard;
