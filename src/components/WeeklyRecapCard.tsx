import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import { Share, X } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { useSheetDrag } from "@/hooks/useSheetDrag";
import { makeRecapImage, MULTI_PHOTO_TEMPLATES, RECAP_TEMPLATES, type RecapImageInput, type RecapTemplate } from "@/lib/recapImage";
import ImageViewer from "@/components/ImageViewer";

/**
 * "your week in PLAI": the Friday recap.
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

type RecapExtras = {
  top_genre?: string;
  new_artists?: number;
  new_artist_names?: string[];
  /** the week's artists, most songs first */
  artists?: { name: string; n: number }[];
  artist_count?: number;
  songs?: { title: string; artist: string; art: string | null }[];
  song_count?: number;
};

/** small name pills, with "+N more" past `max` */
const Pills = ({ names, total, max = 6 }: { names: string[]; total: number; max?: number }) => (
  <span className="mt-1.5 flex flex-wrap gap-1.5">
    {names.slice(0, max).map((n) => (
      <span key={n} className="max-w-[12rem] truncate rounded-full border border-border bg-secondary/60 px-2.5 py-0.5 text-[12px] text-foreground">
        {n}
      </span>
    ))}
    {total > Math.min(max, names.length) && (
      <span className="rounded-full border border-border px-2.5 py-0.5 text-[12px] text-muted-foreground">
        +{total - Math.min(max, names.length)} more
      </span>
    )}
  </span>
);
const shortTitle = (t: string) => t.replace(/\s*[([](feat\.?|ft\.?|with)\s[^)\]]*[)\]]/gi, "").trim() || t;

// ── the full recap ───────────────────────────────────────────────────────────
export const RecapSheet = ({ recap, onClose }: { recap: Recap; onClose: () => void }) => {
  const { user } = useAuth();
  const navigate = useNavigate();
  const { panelRef, handlers, sheetStyle, backdropStyle, close } = useSheetDrag(onClose);
  // the share picture: one per style, built when first chosen
  // everything for the picture except the featured artist, which you can choose
  const [base, setBase] = useState<Omit<RecapImageInput, "topArtist"> | null>(null);
  const [featured, setFeatured] = useState<string | null>(null);
  const [photos, setPhotos] = useState<Record<string, string | null>>({});
  const [template, setTemplate] = useState<RecapTemplate>(() => {
    try {
      const saved = localStorage.getItem("plai-recap-style");
      return RECAP_TEMPLATES.some((t) => t.key === saved) ? (saved as RecapTemplate) : "artist";
    } catch {
      return "artist";
    }
  });
  // pictures by style + featured artist, built when first chosen
  const [pictures, setPictures] = useState<Record<string, { blob: Blob; url: string }>>({});
  const pictureKey = `${template}|${featured || ""}`;
  const picture = pictures[pictureKey] ? { ...pictures[pictureKey], username: base?.username || "me" } : null;
  const [pictureFailed, setPictureFailed] = useState(false);
  const [zoom, setZoom] = useState(false);
  const [preview, setPreview] = useState<string | null>(null);
  const [extras, setExtras] = useState<RecapExtras>({});
  const artistPhoto = featured ? photos[featured] ?? null : null;
  const weekArtists = extras.artists || [];
  const topArtist = weekArtists[0]?.n >= 2 ? weekArtists[0] : null; // most-liked, needs 2+ songs
  const featuredInfo = weekArtists.find((a) => a.name === featured);
  const d = recap.data;
  const stats = recapStats(d);

  const go = (path: string) => {
    close();
    setTimeout(() => navigate(path), 230);
  };

  // Gather the extras (genre, new artists, artist photo, your song) for the recap and the pictures
  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    (async () => {
      try {
        const ex: RecapExtras = await (supabase as any)
          .rpc("my_recap_extras", { p_end: recap.created_at })
          .then((r: any) => r.data || {}, () => ({}));
        // featured artist: the one you chose for this recap, else your most-liked (or latest) artist
        let chosen: string | null = null;
        try {
          chosen = localStorage.getItem(`plai-recap-artist-${recap.id}`);
        } catch {}
        const names = (ex.artists || []).map((a) => a.name);
        setFeatured(chosen && names.includes(chosen) ? chosen : names[0] || d.top_artist || null);
        const me = await supabase.from("profiles").select("username, avatar_url, pick_track_id, pick_set_at").eq("id", user.id).maybeSingle();
        if (cancelled) return;
        setExtras(ex);
        const m = me.data as unknown as { username: string; avatar_url: string | null; pick_track_id: string | null; pick_set_at: string | null } | null;
        // the song: your song of the week, otherwise the last song you liked that week
        let song: RecapImageInput["song"] = null;
        if (m?.pick_track_id && m.pick_set_at && Date.now() - new Date(m.pick_set_at).getTime() < 7 * 86400_000) {
          const { data: t } = await supabase.from("tracks").select("title, artist, album_art_url").eq("id", m.pick_track_id).maybeSingle();
          if (t) song = { title: t.title, artist: t.artist, artUrl: t.album_art_url, isPick: true };
        }
        if (!song) {
          const end = new Date(recap.created_at);
          const { data: l } = await supabase
            .from("likes")
            .select("tracks(title, artist, album_art_url)")
            .eq("user_id", user.id)
            .lte("liked_at", end.toISOString())
            .gte("liked_at", new Date(end.getTime() - 7 * 86400_000).toISOString())
            .order("liked_at", { ascending: false })
            .limit(1)
            .maybeSingle();
          const t = (l as unknown as { tracks: { title: string; artist: string; album_art_url: string | null } | null } | null)?.tracks;
          if (t) song = { title: t.title, artist: t.artist, artUrl: t.album_art_url, isPick: false };
        }
        if (cancelled) return;
        setBase({
          username: m?.username || "me",
          avatarUrl: m?.avatar_url,
          range: recapRange(recap),
          // (the picture is seen by other people: "saved from you" → "saved from me")
          stats: stats.map((st) => ({ ...st, label: st.label.replace(/\byou\b/, "me") })),
          topGenre: ex.top_genre || null,
          artists: ex.artists || [],
          artistCount: ex.artist_count || 0,
          songs: (ex.songs || []).map((t) => ({ title: t.title, artist: t.artist, art: t.art })),
          songCount: ex.song_count || 0,
          song,
        });
      } catch {
        if (!cancelled) setPictureFailed(true);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, recap.id]);

  // artist photos (once per artist): the featured one, plus the week's first six for the
  // collage / cutout / tee styles
  const multi = MULTI_PHOTO_TEMPLATES.includes(template);
  const wanted = useMemo(
    () => [...new Set([featured, ...(multi ? weekArtists.slice(0, 6).map((a) => a.name) : [])].filter(Boolean) as string[])],
    [featured, multi, weekArtists],
  );
  const [asked, setAsked] = useState<Set<string>>(new Set());
  useEffect(() => {
    const todo = wanted.filter((n) => !asked.has(n));
    if (!todo.length) return;
    setAsked((a) => new Set([...a, ...todo]));
    for (const name of todo) {
      supabase.functions
        .invoke("artist-details", { body: { artist: name } })
        .then(
          (r) => (r.data as { photos?: { url: string }[] } | null)?.photos?.[0]?.url || null,
          () => null,
        )
        .then((url) => setPhotos((p) => ({ ...p, [name]: url })));
    }
  }, [wanted, asked]);
  const photosReady = wanted.every((n) => n in photos);

  const input = useMemo<RecapImageInput | null>(() => {
    if (!base) return null;
    if (!featured) return { ...base, topArtist: null };
    const n = weekArtists.find((a) => a.name === featured)?.n;
    const kind = topArtist?.name === featured ? "top" : featured === weekArtists[0]?.name ? "week" : "picked";
    const artistPhotos = weekArtists
      .slice(0, 6)
      .map((a) => ({ name: a.name, url: photos[a.name] || "" }))
      .filter((a) => a.url);
    return { ...base, artistPhotos, topArtist: { name: featured, photoUrl: photos[featured] ?? null, kind, count: n } };
  }, [base, featured, photos, weekArtists, topArtist]);

  // build the chosen style's picture (once per style + artist), after the artist's photo is in
  useEffect(() => {
    if (!input || pictures[pictureKey]) return;
    if (!photosReady) return;
    let cancelled = false;
    makeRecapImage(input, template)
      .then((blob) => {
        if (cancelled) return;
        setPictures((p) => ({ ...p, [pictureKey]: { blob, url: URL.createObjectURL(blob) } }));
      })
      .catch(() => !cancelled && setPictureFailed(true));
    return () => {
      cancelled = true;
    };
  }, [input, template, pictures, pictureKey, photosReady]);
  const chooseArtist = (name: string) => {
    setFeatured(name);
    try {
      localStorage.setItem(`plai-recap-artist-${recap.id}`, name);
    } catch {}
  };
  useEffect(() => () => Object.values(pictures).forEach((p) => p && URL.revokeObjectURL(p.url)), []); // eslint-disable-line react-hooks/exhaustive-deps
  const chooseTemplate = (t: RecapTemplate) => {
    setTemplate(t);
    try {
      localStorage.setItem("plai-recap-style", t);
    } catch {}
  };

  const share = async () => {
    if (!picture) return;
    const text = `my week in PLAI 🎧 https://plai.delaneyprojects.xyz/profile/${picture.username}`;
    const file = new File([picture.blob], "my-week-in-plai.png", { type: "image/png" });
    try {
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], text });
      } else {
        setPreview(picture.url);
        navigator.clipboard?.writeText(text).catch(() => {});
      }
    } catch (err) {
      if ((err as Error)?.name !== "AbortError") toast.error("couldn't share — press and hold the picture to save it");
    }
  };

  const rows: { label: string; value: React.ReactNode; onClick?: () => void; image?: string | null }[] = [];
  if (topArtist) {
    rows.push({
      label: "your top artist",
      value: (
        <>
          {topArtist.name}
          <span className="text-muted-foreground"> · {topArtist.n} songs liked</span>
        </>
      ),
      image: featured === topArtist.name ? artistPhoto : photos[topArtist.name] ?? null,
      onClick: () => go(`/artist/${encodeURIComponent(topArtist.name)}`),
    });
  }
  if (extras.top_genre) {
    rows.push({ label: "your top genre", value: extras.top_genre });
  }
  if (weekArtists.length > (topArtist ? 1 : 0)) {
    const list = weekArtists.filter((a) => a.name !== topArtist?.name).map((a) => a.name);
    const total = Math.max(list.length, (extras.artist_count || 0) - (topArtist ? 1 : 0));
    rows.push({
      label: topArtist ? "also this week" : "artists this week",
      value: (
        <>
          {total} {total === 1 ? "artist" : "artists"}
          <Pills names={list} total={total} />
        </>
      ),
    });
  }
  if (extras.songs?.length) {
    rows.push({
      label: "songs you liked",
      value: (
        <>
          {extras.song_count || extras.songs.length} {(extras.song_count || extras.songs.length) === 1 ? "song" : "songs"}
          <Pills names={extras.songs.map((t) => shortTitle(t.title))} total={extras.song_count || extras.songs.length} />
        </>
      ),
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
      aria-label="your week in PLAI"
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
          <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-primary">your week in PLAI</p>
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
                  {r.image && (
                    <img src={r.image} alt="" className="h-10 w-10 shrink-0 rounded-full object-cover" />
                  )}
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

        {/* the share picture, shown here first */}
        <section className="mt-6 border-t border-border pt-5" aria-label="your share picture">
          <p className="mb-3 text-center text-[10px] font-medium uppercase tracking-[0.14em] text-muted-foreground">your share picture</p>
          <button
            onClick={() => picture && setZoom(true)}
            disabled={!picture}
            aria-label="view the picture larger"
            className="mx-auto block aspect-[9/16] w-[58%] max-w-[230px] overflow-hidden rounded-2xl border border-border bg-secondary shadow-xl"
          >
            {picture ? (
              <img src={picture.url} alt="your week in PLAI, as a picture" className="h-full w-full object-cover" />
            ) : pictureFailed ? (
              <span className="flex h-full items-center justify-center px-4 text-center text-[11px] text-muted-foreground">
                couldn't make the picture
              </span>
            ) : (
              <span className="block h-full w-full animate-pulse" />
            )}
          </button>
          <div className="-mx-5 mt-4 overflow-x-auto px-5 no-scrollbar">
          <div className="mx-auto flex w-max gap-1.5" role="radiogroup" aria-label="picture style">
            {RECAP_TEMPLATES.map((t) => (
              <button
                key={t.key}
                role="radio"
                aria-checked={template === t.key}
                onClick={() => chooseTemplate(t.key)}
                className={`whitespace-nowrap rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors ${
                  template === t.key ? "bg-foreground text-background" : "border border-border text-muted-foreground hover:text-foreground"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
          </div>
          {weekArtists.length > 1 && template !== "minimal" && template !== "grid" && (
            <div className="mt-4">
              <p className="mb-2 text-center text-[10px] font-medium uppercase tracking-[0.14em] text-muted-foreground">
                featured artist
              </p>
              <div className="-mx-5 overflow-x-auto px-5 no-scrollbar">
                <div className="mx-auto flex w-max gap-1.5" role="radiogroup" aria-label="featured artist">
                  {weekArtists.slice(0, 12).map((a) => (
                    <button
                      key={a.name}
                      role="radio"
                      aria-checked={featured === a.name}
                      onClick={() => chooseArtist(a.name)}
                      className={`flex items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-1.5 text-xs font-medium transition-colors ${
                        featured === a.name ? "bg-primary text-primary-foreground" : "border border-border text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {a.name}
                      {a.n > 1 && <span className={featured === a.name ? "opacity-80" : "text-muted-foreground/70"}>{a.n}</span>}
                    </button>
                  ))}
                </div>
              </div>
              <p className="mt-2 text-center text-[10px] text-muted-foreground">
                {featuredInfo && topArtist?.name === featured
                  ? `your most-liked artist this week · ${featuredInfo.n} songs`
                  : topArtist
                    ? `your most-liked is ${topArtist.name} (${topArtist.n} songs)`
                    : "no one artist stood out this week, so pick who leads your picture"}
              </p>
            </div>
          )}
          <button
            onClick={share}
            disabled={!picture}
            className="mt-4 flex h-12 w-full items-center justify-center gap-2 rounded-full bg-primary text-sm font-medium text-primary-foreground disabled:opacity-60"
          >
            <Share className="h-4 w-4" />
            share my week
          </button>
          <p className="mt-2 text-center text-[10px] text-muted-foreground">only your own week is in the picture, not your friends</p>
        </section>
      </div>

      {zoom && picture && <ImageViewer images={[{ url: picture.url }]} start={0} onClose={() => setZoom(false)} />}
      {preview && (
        <div
          className="fixed inset-0 z-[80] flex flex-col items-center justify-center gap-3 bg-background/95 p-6"
          onClick={() => setPreview(null)}
        >
          <img src={preview} alt="your week in PLAI picture" className="max-h-[70dvh] w-auto rounded-2xl border border-border" />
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
        aria-label="your week in PLAI"
        className="mb-4 cursor-pointer rounded-2xl border border-primary/30 bg-card px-5 py-4 transition-colors hover:border-primary/60"
        onClick={() => setOpen(true)}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-foreground">your week in PLAI</h2>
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
