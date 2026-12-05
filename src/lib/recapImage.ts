import { C, DISPLAY, H, SANS, W, avatar, clip, drawLogo, loadImage, stars } from "@/lib/tasteMatchImage";

/**
 * Shareable "my week in PLAI" pictures (1080×1920, story-sized), in four styles:
 *  artist  — the top artist's photo as a poster, their name in display type
 *  song    — the song of the week's cover, large, with its title as the headline
 *  you     — the person's own photo in a glowing ring, their name as the headline
 *  minimal — no photos: a light, typographic page
 * Only the person's own week (friends aren't named, since this gets posted publicly).
 */

export type RecapTemplate = "artist" | "song" | "you" | "minimal";
export const RECAP_TEMPLATES: { key: RecapTemplate; label: string }[] = [
  { key: "artist", label: "artist" },
  { key: "song", label: "song" },
  { key: "you", label: "you" },
  { key: "minimal", label: "minimal" },
];

export interface RecapImageInput {
  username: string;
  avatarUrl?: string | null;
  range: string; // "Nov 21 – Nov 27"
  stats: { n: number; label: string; extra?: string }[];
  /**
   * the featured artist: "top" = their most-liked artist (2+ songs); "picked" = the one they chose to
   * feature; "week" = one of the week's artists (no artist stood out). `count` = songs liked this week.
   */
  topArtist?: { name: string; photoUrl?: string | null; kind?: "top" | "picked" | "week"; count?: number } | null;
  topGenre?: string | null;
  newArtists?: number | null;
  /** the week's artists (main artist of each song), most songs first, and how many in all */
  artists?: { name: string; n: number }[];
  artistCount?: number;
  /** the songs they liked this week, newest first, and how many in all */
  songs?: { title: string; artist: string }[];
  songCount?: number;
  /** the song: their song of the week (labelled so), or a song from their week */
  song?: { title: string; artist: string; artUrl?: string | null; isPick: boolean } | null;
}

const PAD = 84;
// the light palette for "minimal" (PLAI's dawn theme)
const L = { bg: "#F4EFE7", card: "#FBF8F3", text: "#141B2A", muted: "#4F6782", accent: "#C8135A", rule: "#DED5C6" };

type Imgs = { photo: HTMLImageElement | null; art: HTMLImageElement | null; me: HTMLImageElement | null };

// ── drawing helpers ─────────────────────────────────────────────────────────
function cover(ctx: CanvasRenderingContext2D, img: HTMLImageElement, x: number, y: number, w: number, h: number, focusY = 0.3) {
  const scale = Math.max(w / img.naturalWidth, h / img.naturalHeight);
  const sw = w / scale;
  const sh = h / scale;
  const sx = (img.naturalWidth - sw) / 2;
  const sy = Math.max(0, Math.min(img.naturalHeight - sh, (img.naturalHeight - sh) * focusY));
  ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h);
}

function fitFont(ctx: CanvasRenderingContext2D, text: string, font: (s: number) => string, max: number, width: number, min = 40) {
  let s = max;
  for (; s > min; s -= 4) {
    ctx.font = font(s);
    if (ctx.measureText(text).width <= width) break;
  }
  ctx.font = font(s);
  return s;
}

function label(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, color: string, align: CanvasTextAlign = "left") {
  ctx.textAlign = align;
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = color;
  ctx.font = `500 24px ${SANS}`;
  ctx.letterSpacing = "6px";
  ctx.fillText(text.toUpperCase(), x + (align === "center" ? 3 : 0), y);
  ctx.letterSpacing = "0px";
}

function pill(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, strong: boolean) {
  ctx.font = `500 30px ${SANS}`;
  const w = ctx.measureText(text).width + 52;
  const h = 62;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, h / 2);
  if (strong) {
    ctx.fillStyle = "rgba(255,45,120,0.22)";
    ctx.fill();
    ctx.fillStyle = C.pink;
  } else {
    ctx.strokeStyle = "rgba(240,235,227,0.32)";
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = C.cream;
  }
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText(text, x + 26, y + h / 2 + 1);
  return w;
}

/** genre + new-artists tags; centred or from the left. Returns the y below them. */
function tags(ctx: CanvasRenderingContext2D, r: RecapImageInput, y: number, center = false) {
  const items: [string, boolean][] = [];
  if (r.topGenre) items.push([r.topGenre.toLowerCase(), true]);
  if (!items.length) return y;
  ctx.font = `500 30px ${SANS}`;
  const widths = items.map(([t]) => ctx.measureText(t).width + 52);
  const total = widths.reduce((a, b) => a + b, 0) + 14 * (items.length - 1);
  let x = center ? (W - total) / 2 : PAD;
  items.forEach(([t, strong], i) => {
    pill(ctx, t, x, y, strong);
    x += widths[i] + 14;
  });
  return y + 62;
}

/** "Ya Hit (feat. Drake…)" → "Ya Hit": shorter song names for pills */
const shortTitle = (t: string) => t.replace(/\s*[([](feat\.?|ft\.?|with)\s[^)\]]*[)\]]/gi, "").trim() || t;

/**
 * A small heading and a wrapping row of name pills; past `maxRows` the rest become "+N more".
 * Returns the y below it (or `y` unchanged when there's nothing to show).
 */
function pillGroup(
  ctx: CanvasRenderingContext2D,
  heading: string,
  names: string[],
  total: number,
  y: number,
  opts: { center?: boolean; maxRows?: number; light?: boolean } = {},
) {
  if (!names.length) return y;
  const maxRows = opts.maxRows ?? 2;
  const width = W - PAD * 2;
  const H_ = 56;
  const GAP = 12;
  ctx.font = `500 28px ${SANS}`;
  const pad = 44;
  const maxText = 420;
  const measure = (t: string) => Math.min(ctx.measureText(t).width, maxText) + pad;
  // lay out rows, keeping room for a "+N more" pill on the last row
  const rows: string[][] = [[]];
  let rowW = 0;
  let shown = 0;
  for (let i = 0; i < names.length; i++) {
    const w = measure(names[i]);
    const left = total - (i + 1);
    const moreW = left > 0 && rows.length === maxRows ? measure(`+${left} more`) + GAP : 0;
    if (rowW + (rowW ? GAP : 0) + w + moreW > width) {
      if (rows.length === maxRows) break;
      rows.push([]);
      rowW = 0;
    }
    rows[rows.length - 1].push(names[i]);
    rowW += (rowW ? GAP : 0) + w;
    shown++;
  }
  if (total > shown) rows[rows.length - 1].push(`+${total - shown} more`);

  label(ctx, heading, opts.center ? W / 2 : PAD, y + 24, opts.light ? L.accent : C.pink, opts.center ? "center" : "left");
  let yy = y + 50;
  for (const row of rows) {
    ctx.font = `500 28px ${SANS}`;
    const widths = row.map(measure);
    const rw = widths.reduce((a, b) => a + b, 0) + GAP * (row.length - 1);
    let x = opts.center ? (W - rw) / 2 : PAD;
    row.forEach((t, i) => {
      const more = /^\+\d+ more$/.test(t) && i === row.length - 1 && total > shown;
      ctx.beginPath();
      ctx.roundRect(x, yy, widths[i], H_, H_ / 2);
      if (opts.light) {
        ctx.fillStyle = more ? "transparent" : L.card;
        ctx.fill();
        ctx.strokeStyle = L.rule;
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.fillStyle = more ? L.muted : L.text;
      } else {
        ctx.fillStyle = more ? "rgba(255,255,255,0)" : "rgba(255,255,255,0.07)";
        ctx.fill();
        ctx.strokeStyle = more ? "rgba(240,235,227,0.22)" : "rgba(240,235,227,0.16)";
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.fillStyle = more ? C.muted : C.cream;
      }
      ctx.font = `500 28px ${SANS}`;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(clip(ctx, t, maxText), x + pad / 2, yy + H_ / 2 + 1);
      x += widths[i] + GAP;
    });
    yy += H_ + GAP;
  }
  return yy - GAP;
}

/** has the week's names (artists / songs) to show as pills */
const hasNames = (r: RecapImageInput) => !!(r.artists?.length || r.songs?.length);

/** the artists and songs pill groups (the featured artist is left out). Returns the y below them. */
function namePills(ctx: CanvasRenderingContext2D, r: RecapImageInput, y: number, opts: { center?: boolean; songs?: boolean; rows?: number; light?: boolean; count?: boolean } = {}) {
  const featured = r.topArtist?.name.toLowerCase();
  const others = (r.artists || []).filter((a) => a.name.toLowerCase() !== featured).map((a) => a.name);
  const otherTotal = Math.max(others.length, (r.artistCount || 0) - (featured ? 1 : 0));
  const g = { center: opts.center, maxRows: opts.rows, light: opts.light };
  if (others.length) {
    y = pillGroup(ctx, featured ? "also this week" : "artists this week", others, otherTotal, y, g) + 36;
  }
  const songs = (r.songs || []).map((t) => shortTitle(t.title));
  if (opts.songs !== false && songs.length) {
    const n = r.songCount || songs.length;
    y = pillGroup(ctx, opts.count === false ? "songs i liked" : `${n} ${n === 1 ? "song" : "songs"} i liked`, songs, n, y, g) + 36;
  }
  return y;
}

/** the other numbers (reactions, saves, sent to me) as one quiet line; the songs count is in its heading. */
function statLine(ctx: CanvasRenderingContext2D, r: RecapImageInput, y: number, center = false, color: string = C.muted) {
  const rest = r.stats.filter((st) => st.n > 0 && !/songs? liked/.test(st.label));
  if (!rest.length) return y;
  const text = rest.map((st) => `${st.n}${st.extra ? ` ${st.extra}` : ""} ${st.label}`).join("   ·   ");
  ctx.font = `400 30px ${SANS}`;
  ctx.fillStyle = color;
  ctx.textAlign = center ? "center" : "left";
  ctx.textBaseline = "alphabetic";
  ctx.fillText(clip(ctx, text, W - PAD * 2), center ? W / 2 : PAD, y + 30);
  return y + 50;
}

/** a quiet line under the featured artist's name: why they're featured */
function artistNote(ctx: CanvasRenderingContext2D, a: NonNullable<RecapImageInput["topArtist"]>, y: number, center = false) {
  if (!a.count) return y;
  ctx.font = `400 32px ${SANS}`;
  ctx.fillStyle = C.muted;
  ctx.textAlign = center ? "center" : "left";
  ctx.textBaseline = "alphabetic";
  ctx.fillText(`${a.count} ${a.count === 1 ? "song" : "songs"} liked this week`, center ? W / 2 : PAD, y + 34);
  return y + 50;
}

const artistLabel = (a: RecapImageInput["topArtist"]) =>
  !a ? "my week in PLAI" : a.kind === "top" ? "my top artist this week" : "artist of my week";
const songLabel = (r: RecapImageInput) => (r.song?.isPick ? "my song of the week" : "my latest like");

function panel(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 40);
  ctx.fillStyle = "rgba(255,255,255,0.045)";
  ctx.fill();
  ctx.strokeStyle = "rgba(255,255,255,0.09)";
  ctx.lineWidth = 2;
  ctx.stroke();
}

/** the week's numbers on a frosted panel (2×2). Returns the y below it. */
function statsPanel(ctx: CanvasRenderingContext2D, all: RecapImageInput["stats"], y: number, row = 168) {
  const stats = all.filter((s) => s.n > 0).slice(0, 4);
  if (!stats.length) return y;
  const cols = Math.min(stats.length, 2);
  const rows = Math.ceil(stats.length / 2);
  const ph = rows * row + 40;
  panel(ctx, PAD, y, W - PAD * 2, ph);
  const cellW = (W - PAD * 2) / cols;
  stats.forEach((s, i) => {
    const cx = PAD + (i % cols) * cellW + 52;
    const top = y + 30 + Math.floor(i / cols) * row;
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    ctx.fillStyle = C.cream;
    ctx.font = `500 92px ${SANS}`;
    ctx.fillText(String(s.n), cx, top + 90);
    if (s.extra) {
      const w = ctx.measureText(String(s.n)).width;
      ctx.font = `400 46px ${SANS}`;
      ctx.fillText(s.extra, cx + w + 14, top + 82);
    }
    ctx.fillStyle = C.muted;
    ctx.font = `400 29px ${SANS}`;
    ctx.fillText(s.label, cx, top + 132);
  });
  ctx.strokeStyle = "rgba(255,255,255,0.08)";
  ctx.lineWidth = 2;
  if (cols === 2) {
    ctx.beginPath();
    ctx.moveTo(W / 2, y + 36);
    ctx.lineTo(W / 2, y + ph - 36);
    ctx.stroke();
  }
  if (rows === 2) {
    ctx.beginPath();
    ctx.moveTo(PAD + 40, y + 20 + row);
    ctx.lineTo(W - PAD - 40, y + 20 + row);
    ctx.stroke();
  }
  return y + ph;
}

/** a card: square image, small pink label, title, subtitle. Returns the y below it. */
function card(ctx: CanvasRenderingContext2D, y: number, h: number, img: HTMLImageElement | null, round: boolean, lab: string, title: string, sub?: string) {
  panel(ctx, PAD, y, W - PAD * 2, h);
  const a = h - 60;
  const ax = PAD + 30;
  const ay = y + 30;
  ctx.save();
  ctx.beginPath();
  if (round) ctx.arc(ax + a / 2, ay + a / 2, a / 2, 0, Math.PI * 2);
  else ctx.roundRect(ax, ay, a, a, 18);
  ctx.clip();
  if (img) cover(ctx, img, ax, ay, a, a, 0.25);
  else {
    ctx.fillStyle = C.card;
    ctx.fillRect(ax, ay, a, a);
  }
  ctx.restore();
  const tx = ax + a + 34;
  const tw = W - PAD - 36 - tx;
  label(ctx, lab, tx, y + h / 2 - (sub ? 26 : 8), C.pink);
  ctx.textAlign = "left";
  ctx.fillStyle = C.cream;
  ctx.font = `500 38px ${SANS}`;
  ctx.fillText(clip(ctx, title, tw), tx, y + h / 2 + (sub ? 20 : 34));
  if (sub) {
    ctx.fillStyle = C.muted;
    ctx.font = `400 28px ${SANS}`;
    ctx.fillText(clip(ctx, sub, tw), tx, y + h / 2 + 58);
  }
  return y + h;
}

function logo(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, cream: string, align: "left" | "center" = "left") {
  const dark = cream === C.cream;
  drawLogo(ctx, x, y, size, { letters: cream, accent: dark ? C.pink : L.accent, glow: dark, align });
}

function topBar(ctx: CanvasRenderingContext2D, range: string) {
  logo(ctx, PAD, 148, 54, C.cream);
  ctx.textAlign = "right";
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = "rgba(240,235,227,0.85)";
  ctx.font = `500 28px ${SANS}`;
  ctx.fillText(range, W - PAD, 142);
}

/** footer: you (photo + @username) on the left, PLAI's address on the right; "address" = address only, centred */
async function footer(ctx: CanvasRenderingContext2D, r: RecapImageInput, mode: "full" | "address" = "full") {
  if (mode === "address") {
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = C.muted;
    ctx.font = `400 26px ${SANS}`;
    ctx.fillText("plai.delaneyprojects.xyz", W / 2, 1814);
    return;
  }
  await avatar(ctx, { username: r.username, avatarUrl: r.avatarUrl }, PAD + 34, 1812, 34);
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillStyle = C.cream;
  ctx.font = `500 32px ${SANS}`;
  ctx.fillText(`@${r.username}`, PAD + 84, 1814);
  ctx.textAlign = "right";
  ctx.fillStyle = C.muted;
  ctx.font = `400 26px ${SANS}`;
  ctx.fillText("plai.delaneyprojects.xyz", W - PAD, 1814);
}

function nightSky(ctx: CanvasRenderingContext2D, glowY: number) {
  ctx.fillStyle = C.bg;
  ctx.fillRect(0, 0, W, H);
  stars(ctx);
  const g = ctx.createRadialGradient(W / 2, glowY, 40, W / 2, glowY, 720);
  g.addColorStop(0, "rgba(255,45,120,0.26)");
  g.addColorStop(1, "rgba(255,45,120,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
}

function photoHero(ctx: CanvasRenderingContext2D, img: HTMLImageElement, heroH: number, darken = 0) {
  cover(ctx, img, 0, 0, W, heroH);
  if (darken) {
    ctx.fillStyle = `rgba(8,11,18,${darken})`;
    ctx.fillRect(0, 0, W, heroH);
  }
  const fade = ctx.createLinearGradient(0, heroH * 0.3, 0, heroH);
  fade.addColorStop(0, "rgba(8,11,18,0)");
  fade.addColorStop(0.55, "rgba(8,11,18,0.72)");
  fade.addColorStop(1, C.bg);
  ctx.fillStyle = fade;
  ctx.fillRect(0, 0, W, heroH);
  const top = ctx.createLinearGradient(0, 0, 0, 300);
  top.addColorStop(0, "rgba(8,11,18,0.6)");
  top.addColorStop(1, "rgba(8,11,18,0)");
  ctx.fillStyle = top;
  ctx.fillRect(0, 0, W, 300);
}

function headline(ctx: CanvasRenderingContext2D, text: string, y: number, max: number, center = false) {
  const t = text.toUpperCase();
  const size = fitFont(ctx, t, (s) => `900 ${s}px ${DISPLAY}`, max, W - PAD * 2, 52);
  ctx.fillStyle = C.cream;
  ctx.textAlign = center ? "center" : "left";
  ctx.textBaseline = "alphabetic";
  ctx.fillText(t, center ? W / 2 : PAD - 4, y + size);
  return y + size;
}

// ── the four styles ─────────────────────────────────────────────────────────
async function drawArtist(ctx: CanvasRenderingContext2D, r: RecapImageInput, i: Imgs) {
  if (i.photo) {
    ctx.fillStyle = C.bg;
    ctx.fillRect(0, 0, W, H);
    photoHero(ctx, i.photo, 1100);
  } else nightSky(ctx, 520);
  topBar(ctx, r.range);
  const names = hasNames(r);
  let y = names ? 690 : 790;
  label(ctx, artistLabel(r.topArtist), PAD, y, C.pink);
  y = headline(ctx, r.topArtist?.name || `@${r.username}`, y + 24, 132) + 8;
  if (r.topArtist) y = artistNote(ctx, r.topArtist, y);
  y += 34;
  const t = tags(ctx, r, y);
  y = t === y ? y : t + 40;
  if (names) {
    y = namePills(ctx, r, y, { rows: 2 });
    y = statLine(ctx, r, y);
    if (r.song && y < 1540) card(ctx, y + 8, 160, i.art, false, songLabel(r), r.song.title, r.song.artist);
  } else {
    y = statsPanel(ctx, r.stats, y) + 28;
    if (r.song && y < 1560) card(ctx, y, 188, i.art, false, songLabel(r), r.song.title, r.song.artist);
  }
  await footer(ctx, r);
}

async function drawSong(ctx: CanvasRenderingContext2D, r: RecapImageInput, i: Imgs) {
  ctx.fillStyle = C.bg;
  ctx.fillRect(0, 0, W, H);
  if (i.art) {
    // the cover, huge and dark, as a backdrop
    cover(ctx, i.art, -300, -200, W + 600, 1500);
    ctx.fillStyle = "rgba(8,11,18,0.72)";
    ctx.fillRect(0, 0, W, H);
    const fade = ctx.createLinearGradient(0, 700, 0, 1300);
    fade.addColorStop(0, "rgba(8,11,18,0)");
    fade.addColorStop(1, C.bg);
    ctx.fillStyle = fade;
    ctx.fillRect(0, 700, W, 600);
    ctx.fillStyle = C.bg;
    ctx.fillRect(0, 1300, W, H - 1300);
  } else nightSky(ctx, 520);
  topBar(ctx, r.range);
  // the cover itself
  const a = 600;
  const ax = (W - a) / 2;
  const ay = 230;
  ctx.save();
  ctx.shadowColor = "rgba(0,0,0,0.55)";
  ctx.shadowBlur = 80;
  ctx.shadowOffsetY = 30;
  ctx.beginPath();
  ctx.roundRect(ax, ay, a, a, 36);
  ctx.fillStyle = C.card;
  ctx.fill();
  ctx.restore();
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(ax, ay, a, a, 36);
  ctx.clip();
  if (i.art) ctx.drawImage(i.art, ax, ay, a, a);
  ctx.restore();
  let y = ay + a + 90;
  label(ctx, songLabel(r), W / 2, y, C.pink, "center");
  y = headline(ctx, r.song ? shortTitle(r.song.title) : "my week in PLAI", y + 22, 96, true);
  if (r.song) {
    ctx.fillStyle = C.muted;
    ctx.textAlign = "center";
    ctx.font = `400 36px ${SANS}`;
    ctx.fillText(clip(ctx, r.song.artist, W - PAD * 2), W / 2, y + 56);
    y += 56;
  }
  y = tags(ctx, r, y + 40, true) + 44;
  if (hasNames(r)) {
    const others = { ...r, topArtist: { name: r.song?.artist.split(",")[0] || "" } };
    y = namePills(ctx, others, y, { center: true, rows: 2 });
    statLine(ctx, r, y, true);
  } else {
    statsPanel(ctx, r.stats, y);
  }
  await footer(ctx, r);
}

async function drawYou(ctx: CanvasRenderingContext2D, r: RecapImageInput, i: Imgs) {
  nightSky(ctx, 470);
  topBar(ctx, r.range);
  // your photo in a glowing ring
  const cx = W / 2;
  const cy = 470;
  const rad = 220;
  ctx.save();
  ctx.shadowColor = "rgba(255,45,120,0.6)";
  ctx.shadowBlur = 70;
  ctx.beginPath();
  ctx.arc(cx, cy, rad + 14, 0, Math.PI * 2);
  ctx.strokeStyle = C.pink;
  ctx.lineWidth = 8;
  ctx.stroke();
  ctx.restore();
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, rad, 0, Math.PI * 2);
  ctx.clip();
  if (i.me) cover(ctx, i.me, cx - rad, cy - rad, rad * 2, rad * 2, 0.3);
  else {
    ctx.fillStyle = C.card;
    ctx.fillRect(cx - rad, cy - rad, rad * 2, rad * 2);
    ctx.fillStyle = C.pink;
    ctx.font = `500 200px ${SANS}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText((r.username[0] || "?").toUpperCase(), cx, cy + 8);
  }
  ctx.restore();
  let y = cy + rad + 100;
  label(ctx, "my week in PLAI", W / 2, y, C.pink, "center");
  y = headline(ctx, `@${r.username}`, y + 22, 92, true) + 40;
  const tg = tags(ctx, r, y, true);
  y = tg === y ? y : tg + 40;
  if (hasNames(r)) {
    // here the featured artist gets a card, so the pills list everyone else
    if (r.topArtist && y < 1600) y = card(ctx, y, 140, i.photo, true, artistLabel(r.topArtist), r.topArtist.name, r.topArtist.count ? `${r.topArtist.count} ${r.topArtist.count === 1 ? "song" : "songs"} liked this week` : undefined) + 40;
    y = namePills(ctx, r, y, { center: true, rows: 2 });
    y = statLine(ctx, r, y, true);
  } else {
    y = statsPanel(ctx, r.stats, y, 156) + 22;
    if (r.topArtist && y < 1600) y = card(ctx, y, 140, i.photo, true, artistLabel(r.topArtist), r.topArtist.name) + 16;
    if (r.song && y < 1600) card(ctx, y, 140, i.art, false, songLabel(r), `${shortTitle(r.song.title)} · ${r.song.artist}`);
  }
  await footer(ctx, r, "address");
}

async function drawMinimal(ctx: CanvasRenderingContext2D, r: RecapImageInput) {
  ctx.fillStyle = L.bg;
  ctx.fillRect(0, 0, W, H);
  logo(ctx, PAD, 160, 54, L.text);
  ctx.textAlign = "right";
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = L.muted;
  ctx.font = `500 28px ${SANS}`;
  ctx.fillText(r.range, W - PAD, 154);

  // headline
  ctx.textAlign = "left";
  ctx.fillStyle = L.text;
  ctx.font = `900 112px ${DISPLAY}`;
  ctx.fillText("MY WEEK", PAD - 4, 420);
  ctx.fillStyle = L.accent;
  ctx.fillText("IN MUSIC", PAD - 4, 540);

  // the numbers as an editorial list
  let y = 660;
  const rule = (yy: number) => {
    ctx.strokeStyle = L.rule;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(PAD, yy);
    ctx.lineTo(W - PAD, yy);
    ctx.stroke();
  };
  rule(y);
  const rows: [string, string][] = r.stats
    .filter((s) => s.n > 0)
    .slice(0, 4)
    .map((s) => [`${s.n}${s.extra ? ` ${s.extra}` : ""}`, s.label]);
  for (const [num, lab] of rows) {
    ctx.textAlign = "left";
    ctx.fillStyle = L.text;
    ctx.font = `500 76px ${SANS}`;
    ctx.fillText(num, PAD, y + 98);
    ctx.textAlign = "right";
    ctx.fillStyle = L.muted;
    ctx.font = `400 32px ${SANS}`;
    ctx.fillText(lab, W - PAD, y + 90);
    y += 132;
    rule(y);
  }
  // the details
  const details: [string, string][] = [];
  if (r.topArtist) details.push([artistLabel(r.topArtist).replace(/^my /, ""), r.topArtist.name]);
  if (r.topGenre) details.push(["top genre", r.topGenre]);
  if (r.song) details.push([songLabel(r).replace(/^my /, ""), `${shortTitle(r.song.title)} · ${r.song.artist}`]);
  y += 56;
  // new artists (and songs, if there's room) as pills
  if (hasNames(r)) {
    // all the week's artists here; the featured one is named again just below
    y = namePills(ctx, { ...r, topArtist: null }, y, { light: true, rows: 1, count: false }) + 34;
  }
  y += 14;
  for (const [k, v] of details) {
    if (y > 1660) break;
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    ctx.fillStyle = L.accent;
    ctx.font = `500 24px ${SANS}`;
    ctx.letterSpacing = "6px";
    ctx.fillText(k.toUpperCase(), PAD, y);
    ctx.letterSpacing = "0px";
    ctx.fillStyle = L.text;
    ctx.font = `500 42px ${SANS}`;
    ctx.fillText(clip(ctx, v, W - PAD * 2), PAD, y + 56);
    y += 128;
  }
  // footer
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  ctx.fillStyle = L.text;
  ctx.font = `500 32px ${SANS}`;
  ctx.fillText(`@${r.username}`, PAD, 1814);
  ctx.textAlign = "right";
  ctx.fillStyle = L.muted;
  ctx.font = `400 26px ${SANS}`;
  ctx.fillText("plai.delaneyprojects.xyz", W - PAD, 1814);
}

export async function makeRecapImage(r: RecapImageInput, template: RecapTemplate = "artist"): Promise<Blob> {
  try {
    await Promise.all([
      document.fonts.load(`400 40px "DM Sans"`),
      document.fonts.load(`500 40px "DM Sans"`),
      document.fonts.load(`900 40px "Unbounded"`),
    ]);
  } catch {}
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("couldn't make the picture");

  const [photo, art, me] = await Promise.all([
    r.topArtist?.photoUrl ? loadImage(r.topArtist.photoUrl) : Promise.resolve(null),
    r.song?.artUrl ? loadImage(r.song.artUrl) : Promise.resolve(null),
    template === "you" && r.avatarUrl ? loadImage(r.avatarUrl) : Promise.resolve(null),
  ]);
  const imgs = { photo, art, me };

  if (template === "song") await drawSong(ctx, r, imgs);
  else if (template === "you") await drawYou(ctx, r, imgs);
  else if (template === "minimal") await drawMinimal(ctx, r);
  else await drawArtist(ctx, r, imgs);

  return await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("couldn't make the picture"))), "image/png"),
  );
}
