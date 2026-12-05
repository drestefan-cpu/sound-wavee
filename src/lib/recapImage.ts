import { C, DISPLAY, H, SANS, W, avatar, clip, drawLogo, loadImage, stars } from "@/lib/tasteMatchImage";

/**
 * Shareable "my week in PLAI" pictures (1080×1920, story-sized), in four styles:
 *  artist  — the top artist's photo as a poster, their name in display type
 *  song    — the song of the week's cover, large, with its title as the headline
 *  you     — the person's own photo in a glowing ring, their name as the headline
 *  minimal — no photos: a light, typographic page
 *  collage — the week's artists as instant prints taped down on a dark table
 *  grid    — a record's back sleeve: a grid of the week's covers over a numbered track list
 *  cutout  — "ARTIST OF THE WEEK" as a ransom note (one torn scrap per letter); the artist's name in
 *            giant letters cut out of their photo; the rest of the week as ransom-note word scraps
 *  vintage — a 90s bootleg rap-tee print: the week's artists cut out and blended into a smoky,
 *            glowing panel that fades into mist; the featured name huge in chrome with a script
 *            accent across it; lens-glint sparkles; the lineup below
 * Only the person's own week (friends aren't named, since this gets posted publicly).
 */

export type RecapTemplate = "artist" | "collage" | "grid" | "cutout" | "vintage" | "song" | "you" | "minimal";
export const RECAP_TEMPLATES: { key: RecapTemplate; label: string }[] = [
  { key: "artist", label: "artist" },
  { key: "collage", label: "collage" },
  { key: "grid", label: "grid" },
  { key: "vintage", label: "vintage" },
  { key: "cutout", label: "cutout" },
  { key: "song", label: "song" },
  { key: "you", label: "you" },
  { key: "minimal", label: "minimal" },
];
/** styles that use several artists' photos (the sheet fetches them before drawing) */
export const MULTI_PHOTO_TEMPLATES: RecapTemplate[] = ["collage", "cutout", "vintage"];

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
  songs?: { title: string; artist: string; art?: string | null }[];
  songCount?: number;
  /** the song: their song of the week (labelled so), or a song from their week */
  song?: { title: string; artist: string; artUrl?: string | null; isPick: boolean } | null;
  /** photos of the week's artists (in the order of `artists`), for collage / cutout / tee */
  artistPhotos?: { name: string; url: string }[];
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
  !a ? "my week in PLAI" : a.kind === "top" ? "my top artist this week" : "artist of the week";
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

/** footer: your photo + @username ("address" mode: nothing, the style already shows your name) */
async function footer(ctx: CanvasRenderingContext2D, r: RecapImageInput, mode: "full" | "address" = "full") {
  if (mode === "address") return;
  await avatar(ctx, { username: r.username, avatarUrl: r.avatarUrl }, PAD + 34, 1812, 34);
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillStyle = C.cream;
  ctx.font = `500 32px ${SANS}`;
  ctx.fillText(`@${r.username}`, PAD + 84, 1814);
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
}

// ── shared bits for the print-inspired styles ──────────────────────────────
const SLAB = '"Alfa Slab One", Georgia, serif';
const COND = '"Oswald", "DM Sans", sans-serif';
const TALL = '"Anton", "Oswald", sans-serif';
const SCRIPT = '"Yellowtail", cursive';
let printFonts: Promise<void> | null = null;
/** the tee / cutout typefaces, loaded the first time they're needed */
function loadPrintFonts() {
  if (!printFonts) {
    printFonts = (async () => {
      if (!document.querySelector("link[data-plai-print-fonts]")) {
        const link = document.createElement("link");
        link.rel = "stylesheet";
        link.href = "https://fonts.googleapis.com/css2?family=Alfa+Slab+One&family=Anton&family=Oswald:wght@500;700&family=Yellowtail&display=swap";
        link.dataset.plaiPrintFonts = "1";
        document.head.appendChild(link);
        await new Promise((r) => {
          link.onload = r;
          link.onerror = r;
          setTimeout(r, 3000);
        });
      }
      await Promise.all([
        document.fonts.load(`400 60px "Alfa Slab One"`),
        document.fonts.load(`700 60px "Oswald"`),
        document.fonts.load(`500 60px "Oswald"`),
        document.fonts.load(`400 60px "Anton"`),
        document.fonts.load(`400 60px "Yellowtail"`),
      ]).catch(() => {});
    })();
  }
  return printFonts;
}

/** the same "random" every time for the same text, so a picture doesn't change between renders */
function seeded(text: string) {
  let h = 2166136261;
  for (let k = 0; k < text.length; k++) h = Math.imul(h ^ text.charCodeAt(k), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h ^= h >>> 16) >>> 0) / 4294967296;
  };
}

/** film grain over the whole picture */
function grain(ctx: CanvasRenderingContext2D, light: boolean, amount = 0.05, seed = "grain") {
  const rnd = seeded(seed);
  ctx.save();
  for (let k = 0; k < 26000; k++) {
    ctx.fillStyle = light ? `rgba(255,255,255,${rnd() * amount})` : `rgba(0,0,0,${rnd() * amount * 2})`;
    ctx.fillRect(rnd() * W, rnd() * H, 1.6, 1.6);
  }
  ctx.restore();
}

function newLayer() {
  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  return [c, c.getContext("2d")!] as const;
}

/** text along a circle: over the top (reads left to right) or under the bottom */
function arcText(
  ctx: CanvasRenderingContext2D,
  text: string,
  cx: number,
  cy: number,
  r: number,
  where: "top" | "bottom",
  font: string,
  color: string,
  spacing = 0,
) {
  ctx.save();
  ctx.font = font;
  ctx.fillStyle = color;
  ctx.textAlign = "center";
  const chars = [...text];
  const widths = chars.map((ch) => ctx.measureText(ch).width + spacing);
  const total = widths.reduce((a, b) => a + b, 0) - spacing;
  if (where === "top") {
    ctx.textBaseline = "alphabetic";
    let a = -Math.PI / 2 - total / r / 2;
    chars.forEach((ch, k) => {
      const mid = a + (widths[k] - spacing) / 2 / r;
      ctx.save();
      ctx.translate(cx + r * Math.cos(mid), cy + r * Math.sin(mid));
      ctx.rotate(mid + Math.PI / 2);
      ctx.fillText(ch, 0, 0);
      ctx.restore();
      a += widths[k] / r;
    });
  } else {
    ctx.textBaseline = "top";
    let a = Math.PI / 2 + total / r / 2;
    chars.forEach((ch, k) => {
      const mid = a - (widths[k] - spacing) / 2 / r;
      ctx.save();
      ctx.translate(cx + r * Math.cos(mid), cy + r * Math.sin(mid));
      ctx.rotate(mid - Math.PI / 2);
      ctx.fillText(ch, 0, 0);
      ctx.restore();
      a -= widths[k] / r;
    });
  }
  ctx.restore();
}

/** wear on a print layer: small specks and scuffs knocked out of the ink */
function wear(layer: CanvasRenderingContext2D, seed: string) {
  const rnd = seeded(seed);
  layer.save();
  layer.globalCompositeOperation = "destination-out";
  for (let k = 0; k < 2600; k++) {
    layer.fillStyle = `rgba(0,0,0,${0.25 + rnd() * 0.6})`;
    const x = rnd() * W;
    const y = rnd() * H;
    const s = rnd() < 0.92 ? 1 + rnd() * 2.4 : 3 + rnd() * 7;
    layer.beginPath();
    layer.ellipse(x, y, s, s * (0.4 + rnd() * 0.8), rnd() * Math.PI, 0, Math.PI * 2);
    layer.fill();
  }
  // a few long faint scuffs
  for (let k = 0; k < 40; k++) {
    layer.strokeStyle = `rgba(0,0,0,${0.15 + rnd() * 0.25})`;
    layer.lineWidth = 1 + rnd() * 2;
    const x = rnd() * W;
    const y = rnd() * H;
    layer.beginPath();
    layer.moveTo(x, y);
    layer.lineTo(x + 40 + rnd() * 160, y + (rnd() - 0.5) * 30);
    layer.stroke();
  }
  layer.restore();
}

/** wrap names into centred lines joined by a separator; returns the lines */
function wrapNames(ctx: CanvasRenderingContext2D, names: string[], maxW: number, sep: string, maxLines: number, total: number) {
  const lines: string[] = [];
  let line = "";
  let used = 0;
  for (const n of names) {
    const next = line ? `${line}${sep}${n}` : n;
    if (ctx.measureText(next).width <= maxW) {
      line = next;
      used++;
      continue;
    }
    if (lines.length + 1 >= maxLines) break;
    if (line) lines.push(line);
    line = n;
    used++;
  }
  if (line) lines.push(line);
  if (total > used && lines.length) lines[lines.length - 1] += `${sep}+${total - used}`;
  return lines;
}

const photoFor = (r: RecapImageInput, imgs: Map<string, HTMLImageElement>, name?: string | null) =>
  (name && imgs.get(name)) || null;

// ── collage ──────────────────────────────────────────────────────────────────
const COLLAGE_LAYOUTS: [number, number, number][][] = [
  [[540, 830, -3]],
  [[370, 690, -6], [710, 1040, 5]],
  [[320, 620, -7], [760, 700, 6], [540, 1090, -2]],
  [[300, 590, -6], [780, 620, 5], [310, 1090, 4], [770, 1110, -4]],
  // the centre print overlaps the photos, never the names under the corner prints
  [[275, 540, -7], [805, 560, 6], [285, 1165, 5], [795, 1175, -5], [540, 1010, -1]],
];
const COLLAGE_SIZE = [600, 500, 450, 420, 380];

async function drawCollage(ctx: CanvasRenderingContext2D, r: RecapImageInput, imgs: Map<string, HTMLImageElement>, fallback: Imgs) {
  nightSky(ctx, 820);
  grain(ctx, true, 0.05, `collage-${r.username}`);
  topBar(ctx, r.range);

  // the featured artist goes on top (drawn last), the rest in order
  const featured = r.topArtist?.name;
  const named = (r.artists || []).map((a) => a.name).filter((n) => imgs.has(n));
  const order = [...named.filter((n) => n !== featured), ...named.filter((n) => n === featured)].slice(-5);
  const prints: { name: string; img: HTMLImageElement }[] = order.map((n) => ({ name: n, img: imgs.get(n)! }));
  if (!prints.length && fallback.photo && featured) prints.push({ name: featured, img: fallback.photo });
  const n = Math.max(1, prints.length);
  const layout = COLLAGE_LAYOUTS[n - 1];
  const size = COLLAGE_SIZE[n - 1];
  const rnd = seeded(`tape-${r.username}-${r.range}`);

  prints.forEach((pr, k) => {
    const [x, y, deg] = layout[k];
    const frame = 22;
    const capH = Math.round(size * 0.2);
    const w = size;
    const h = size + capH;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate((deg * Math.PI) / 180);
    // print + soft shadow
    ctx.shadowColor = "rgba(0,0,0,0.55)";
    ctx.shadowBlur = 50;
    ctx.shadowOffsetY = 24;
    ctx.fillStyle = "#F4EFE7";
    ctx.fillRect(-w / 2, -h / 2, w, h);
    ctx.shadowColor = "transparent";
    // photo
    const pw = w - frame * 2;
    ctx.save();
    ctx.beginPath();
    ctx.rect(-w / 2 + frame, -h / 2 + frame, pw, pw);
    ctx.clip();
    cover(ctx, pr.img, -w / 2 + frame, -h / 2 + frame, pw, pw, 0.22);
    // a slight warm fade, like a print
    ctx.fillStyle = "rgba(255,200,170,0.06)";
    ctx.fillRect(-w / 2 + frame, -h / 2 + frame, pw, pw);
    ctx.restore();
    // caption
    ctx.fillStyle = "#141B2A";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const capSize = fitFont(ctx, pr.name.toUpperCase(), (s2) => `400 ${s2}px ${SLAB}`, Math.round(size * 0.075), pw - 20, 18);
    ctx.font = `400 ${capSize}px ${SLAB}`;
    ctx.fillText(pr.name.toUpperCase(), 0, h / 2 - capH / 2 - frame / 4);
    // tape
    ctx.rotate(((rnd() - 0.5) * 14 * Math.PI) / 180);
    ctx.fillStyle = "rgba(255,45,120,0.78)";
    const tw = size * 0.36;
    ctx.fillRect(-tw / 2, -h / 2 - 22, tw, 46);
    ctx.fillStyle = "rgba(255,255,255,0.12)";
    ctx.fillRect(-tw / 2, -h / 2 - 22, tw, 8);
    ctx.restore();
  });

  // the caption block
  let y = 1480;
  label(ctx, `${r.artistCount || prints.length} artists · ${r.songCount || 0} songs`, PAD, y, C.pink);
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = C.cream;
  const s1 = fitFont(ctx, "MY WEEK IN", (s2) => `900 ${s2}px ${DISPLAY}`, 86, W - PAD * 2, 50);
  ctx.fillText("MY WEEK IN", PAD - 4, y + 30 + s1);
  y += 30 + s1;
  ctx.fillStyle = C.pink;
  ctx.font = `900 ${s1}px ${DISPLAY}`;
  ctx.fillText("ARTISTS", PAD - 4, y + 12 + s1);
  await footer(ctx, r);
}

// ── grid (a record's back sleeve) ───────────────────────────────────────────
async function drawGrid(ctx: CanvasRenderingContext2D, r: RecapImageInput, covers: (HTMLImageElement | null)[]) {
  ctx.fillStyle = C.bg;
  ctx.fillRect(0, 0, W, H);
  grain(ctx, true, 0.04, `grid-${r.username}`);
  topBar(ctx, r.range);

  const songs = r.songs || [];
  const n = songs.length;
  const cols = n >= 9 ? 3 : n >= 5 ? 3 : n >= 2 ? 2 : 1;
  const rows = Math.min(Math.ceil(Math.min(n, 9) / cols), 3);
  const shown = Math.min(n, cols * rows);
  const gap = 14;
  const gw = W - PAD * 2;
  const tile = Math.floor((gw - gap * (cols - 1)) / cols);
  let y = 230;
  label(ctx, `${r.songCount || n} ${(r.songCount || n) === 1 ? "song" : "songs"} i liked`, PAD, y + 24, C.pink);
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  const hs = fitFont(ctx, "MY WEEK IN", (s2) => `900 ${s2}px ${DISPLAY}`, 86, W - PAD * 2, 50);
  ctx.fillStyle = C.cream;
  ctx.fillText("MY WEEK IN", PAD - 4, y + 56 + hs);
  ctx.fillStyle = C.pink;
  ctx.fillText("COVERS", PAD - 4, y + 56 + hs * 2 + 10);
  y += 56 + hs * 2 + 10 + 44;
  for (let k = 0; k < shown; k++) {
    const x = PAD + (k % cols) * (tile + gap);
    const ty = y + Math.floor(k / cols) * (tile + gap);
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x, ty, tile, tile, 10);
    ctx.clip();
    const img = covers[k];
    if (img) ctx.drawImage(img, x, ty, tile, tile);
    else {
      ctx.fillStyle = C.card;
      ctx.fillRect(x, ty, tile, tile);
      ctx.fillStyle = C.muted;
      ctx.font = `500 28px ${SANS}`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(clip(ctx, shortTitle(songs[k].title), tile - 30), x + tile / 2, ty + tile / 2);
    }
    // track number in the corner, like a sleeve
    ctx.fillStyle = "rgba(8,11,18,0.72)";
    ctx.beginPath();
    ctx.roundRect(x + 12, ty + 12, 58, 40, 20);
    ctx.fill();
    ctx.fillStyle = C.cream;
    ctx.font = `500 22px ${SANS}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(String(k + 1).padStart(2, "0"), x + 41, ty + 33);
    ctx.restore();
  }
  y += rows * tile + (rows - 1) * gap + 56;

  // the track list
  ctx.strokeStyle = "rgba(240,235,227,0.14)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(PAD, y);
  ctx.lineTo(W - PAD, y);
  ctx.stroke();
  y += 18;
  const rowH = 60;
  const room = Math.floor((1700 - y) / rowH);
  const list = songs.slice(0, Math.max(0, room));
  list.forEach((t, k) => {
    const ry = y + k * rowH + 38;
    ctx.textBaseline = "alphabetic";
    ctx.textAlign = "left";
    ctx.fillStyle = C.pink;
    ctx.font = `500 26px ${SANS}`;
    ctx.fillText(String(k + 1).padStart(2, "0"), PAD, ry);
    ctx.fillStyle = C.cream;
    ctx.font = `500 32px ${SANS}`;
    const title = clip(ctx, shortTitle(t.title), 520);
    ctx.fillText(title, PAD + 60, ry);
    ctx.textAlign = "right";
    ctx.fillStyle = C.muted;
    ctx.font = `400 28px ${SANS}`;
    ctx.fillText(clip(ctx, t.artist.split(",")[0], W - PAD * 2 - 60 - ctx.measureText(title).width - 40), W - PAD, ry);
  });
  if ((r.songCount || n) > list.length && list.length) {
    ctx.textAlign = "left";
    ctx.fillStyle = C.muted;
    ctx.font = `400 26px ${SANS}`;
    ctx.fillText(`+${(r.songCount || n) - list.length} more`, PAD + 60, y + list.length * rowH + 38);
  }
  await footer(ctx, r);
}

// ── cutout ───────────────────────────────────────────────────────────────────
type ScrapStyle = { bg: string; ink: string; font: (s: number) => string; upper: boolean };
const SCRAP_STYLES: ScrapStyle[] = [
  { bg: "#F4EFE7", ink: "#141B2A", font: (s2) => `400 ${s2}px ${SLAB}`, upper: true },
  { bg: C.pink, ink: "#FFFFFF", font: (s2) => `700 ${s2}px ${COND}`, upper: true },
  { bg: "#FFFFFF", ink: C.pink, font: (s2) => `900 ${s2 * 0.82}px ${DISPLAY}`, upper: true },
  { bg: "#141B2A", ink: "#F4EFE7", font: (s2) => `600 ${s2}px ${SANS}`, upper: false },
  { bg: "#D8C3A0", ink: "#141B2A", font: (s2) => `400 ${s2 * 1.05}px ${TALL}`, upper: true },
  { bg: "#DCDAD3", ink: "#0B0B0C", font: (s2) => `400 ${s2}px ${SLAB}`, upper: false },
  { bg: "#0B0B0C", ink: C.pink, font: (s2) => `400 ${s2 * 1.05}px ${TALL}`, upper: true },
];

/** a scrap's outline: scissor-cut edges, slightly uneven, never a perfect rectangle */
function scrapPath(ctx: CanvasRenderingContext2D, w: number, h: number, rnd: () => number) {
  const j = Math.max(2, Math.min(w, h) * 0.05);
  const pts: [number, number][] = [];
  const along = (x0: number, y0: number, x1: number, y1: number) => {
    const n = Math.max(2, Math.round(Math.hypot(x1 - x0, y1 - y0) / 26));
    for (let k = 0; k < n; k++) {
      const t = k / n;
      pts.push([x0 + (x1 - x0) * t + (rnd() - 0.5) * j, y0 + (y1 - y0) * t + (rnd() - 0.5) * j]);
    }
  };
  along(-w / 2, -h / 2, w / 2, -h / 2);
  along(w / 2, -h / 2, w / 2, h / 2);
  along(w / 2, h / 2, -w / 2, h / 2);
  along(-w / 2, h / 2, -w / 2, -h / 2);
  ctx.beginPath();
  pts.forEach(([x, y], k) => (k ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.closePath();
}

/** one paper scrap with text, centred at (cx, cy); returns nothing (measure with scrapSize) */
function drawScrap(ctx: CanvasRenderingContext2D, text: string, cx: number, cy: number, w: number, h: number, size: number, st: ScrapStyle, deg: number, seed: string) {
  const rnd = seeded(seed);
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate((deg * Math.PI) / 180);
  ctx.shadowColor = "rgba(0,0,0,0.5)";
  ctx.shadowBlur = 12;
  ctx.shadowOffsetY = 6;
  scrapPath(ctx, w, h, rnd);
  ctx.fillStyle = st.bg;
  ctx.fill();
  ctx.shadowColor = "transparent";
  // a faint paper fibre texture
  ctx.save();
  ctx.clip();
  for (let k = 0; k < (w * h) / 900; k++) {
    ctx.fillStyle = `rgba(${rnd() < 0.5 ? "0,0,0" : "255,255,255"},${0.03 + rnd() * 0.05})`;
    ctx.fillRect(-w / 2 + rnd() * w, -h / 2 + rnd() * h, 1 + rnd() * 3, 1);
  }
  ctx.restore();
  ctx.fillStyle = st.ink;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = st.font(size);
  ctx.fillText(st.upper ? text.toUpperCase() : text, 0, size * 0.04);
  ctx.restore();
}

function scrapSize(ctx: CanvasRenderingContext2D, text: string, size: number, st: ScrapStyle, padX = 0.34) {
  ctx.font = st.font(size);
  const t = st.upper ? text.toUpperCase() : text;
  return { w: Math.min(ctx.measureText(t).width, 760) + size * padX * 2, h: size * 1.35 };
}

/** a ransom-note line: every letter on its own scrap, mixed papers and type; wraps on words */
function ransom(ctx: CanvasRenderingContext2D, phrase: string, y: number, size: number, seed: string, maxW = W - PAD * 2) {
  const rnd = seeded(seed);
  type L = { ch: string; st: ScrapStyle; s: number; w: number; h: number; deg: number; dy: number };
  const words = phrase.split(" ").map((word) =>
    [...word].map((ch): L => {
      const st = SCRAP_STYLES[Math.floor(rnd() * SCRAP_STYLES.length)];
      const s2 = size * (0.86 + rnd() * 0.3);
      const { w, h } = scrapSize(ctx, ch, s2, st, 0.2);
      return { ch, st, s: s2, w: Math.max(w, s2 * 0.62), h, deg: (rnd() - 0.5) * 14, dy: (rnd() - 0.5) * size * 0.16 };
    }),
  );
  const gap = 6;
  const space = size * 0.42;
  const wordW = (wd: L[]) => wd.reduce((a, l) => a + l.w, 0) + gap * (wd.length - 1);
  const lines: L[][][] = [[]];
  let lw = 0;
  for (const wd of words) {
    const ww = wordW(wd);
    if (lw && lw + space + ww > maxW) {
      lines.push([]);
      lw = 0;
    }
    lines[lines.length - 1].push(wd);
    lw += (lw ? space : 0) + ww;
  }
  const lineH = size * 1.5;
  lines.forEach((line, li) => {
    const total = line.reduce((a, wd) => a + wordW(wd), 0) + space * (line.length - 1);
    let x = (W - total) / 2;
    const cy = y + li * lineH + lineH / 2;
    line.forEach((wd) => {
      wd.forEach((l, k) => {
        drawScrap(ctx, l.ch, x + l.w / 2, cy + l.dy, l.w, l.h, l.s, l.st, l.deg, `${seed}-${li}-${x}-${k}`);
        x += l.w + gap;
      });
      x += space - gap;
    });
  });
  return y + lines.length * lineH;
}

/** words as scraps flowing in rows from the left; returns the y below */
function scrapWords(ctx: CanvasRenderingContext2D, items: string[], size: number, y: number, maxY: number, seed: string) {
  const rnd = seeded(seed);
  let x = PAD;
  let yy = y;
  const h = size * 1.35;
  for (const it of items) {
    const st = SCRAP_STYLES[Math.floor(rnd() * SCRAP_STYLES.length)];
    const deg = (rnd() - 0.5) * 6;
    const { w } = scrapSize(ctx, it, size, st);
    if (x + w > W - PAD && x > PAD) {
      x = PAD;
      yy += h + 20;
    }
    if (yy + h > maxY) break;
    drawScrap(ctx, it, x + w / 2, yy + h / 2, w, h, size, st, deg, `${seed}-${it}`);
    x += w + 14;
  }
  return yy + h;
}

async function drawCutout(ctx: CanvasRenderingContext2D, r: RecapImageInput, imgs: Map<string, HTMLImageElement>, fallback: Imgs) {
  ctx.fillStyle = C.bg;
  ctx.fillRect(0, 0, W, H);
  grain(ctx, true, 0.05, `cutout-${r.username}`);
  topBar(ctx, r.range);
  // lay out once off-screen to measure, then draw centred between the header and the footer
  const [scratch, sc] = newLayer();
  void scratch;
  const end = await cutoutBody(sc, r, imgs, fallback, 0);
  const dy = Math.max(0, Math.min(170, Math.round((1730 - end) / 2)));
  await cutoutBody(ctx, r, imgs, fallback, dy);
  await footer(ctx, r);
}

async function cutoutBody(ctx: CanvasRenderingContext2D, r: RecapImageInput, imgs: Map<string, HTMLImageElement>, fallback: Imgs, dy: number) {
  const seed = `cutout-${r.username}-${r.range}`;

  // the heading, as a ransom note
  const heading = !r.topArtist ? "MY WEEK" : r.topArtist.kind === "top" ? "MY TOP ARTIST" : "ARTIST OF THE WEEK";
  let y = ransom(ctx, heading, 228 + dy, 72, `${seed}-head`);

  // the artist's name, in giant letters cut out of their photo
  const name = (r.topArtist?.name || `@${r.username}`).toUpperCase();
  const img = photoFor(r, imgs, r.topArtist?.name) || fallback.photo || fallback.art;
  const gw = W - PAD * 2 + 20;
  // one line if it fits big enough, else split on a space
  let lines = [name];
  let size = fitFont(ctx, name, (s2) => `400 ${s2}px ${TALL}`, 400, gw, 90);
  if (size < 210 && name.includes(" ")) {
    const mid = name.lastIndexOf(" ", Math.ceil(name.length / 2) + 2) > 0 ? name.lastIndexOf(" ", Math.ceil(name.length / 2) + 2) : name.indexOf(" ");
    lines = [name.slice(0, mid), name.slice(mid + 1)];
    size = Math.min(...lines.map((ln) => fitFont(ctx, ln, (s2) => `400 ${s2}px ${TALL}`, 340, gw, 90)));
  }
  // letters stretched taller (poster-style), so they hold more of the photo
  const K = 1.32;
  const cap = size * 0.86 * K; // Anton's cap height, stretched
  const gapL = 22;
  const top = y + 30;
  const baseOf = (k: number) => top + cap + k * (cap + gapL);
  const drawName = (c: CanvasRenderingContext2D, mode: "fill" | "stroke") => {
    c.textAlign = "center";
    c.textBaseline = "alphabetic";
    c.font = `400 ${size}px ${TALL}`;
    lines.forEach((ln, k) => {
      c.save();
      c.translate(W / 2, baseOf(k));
      c.scale(1, K);
      if (mode === "fill") c.fillText(ln, 0, 0);
      else c.strokeText(ln, 0, 0);
      c.restore();
    });
  };
  const [layer, l] = newLayer();
  l.fillStyle = "#fff";
  drawName(l, "fill");
  const bottom = baseOf(lines.length - 1);
  // pink, lifted off the page
  const [pinkLayer, pl] = newLayer();
  pl.drawImage(layer, 0, 0);
  pl.globalCompositeOperation = "source-in";
  pl.fillStyle = C.pink;
  pl.fillRect(0, 0, W, H);
  ctx.save();
  ctx.shadowColor = "rgba(0,0,0,0.55)";
  ctx.shadowBlur = 30;
  ctx.shadowOffsetY = 18;
  ctx.drawImage(pinkLayer, 12, 12);
  ctx.restore();
  // the photo inside the letters: the whole picture fitted to the letters' height, its sides
  // extended with a soft, blurred copy of itself so nothing is empty
  l.globalCompositeOperation = "source-in";
  const bh = bottom - top + 40;
  const by = top - 20;
  if (img) {
    l.save();
    l.filter = "blur(22px) saturate(1.3)";
    cover(l, img, -40, by - 40, W + 80, bh + 80, 0.25);
    l.restore();
    // tone the blurred sides pink so they read as part of the design, not a grey gap
    l.globalCompositeOperation = "source-atop";
    l.fillStyle = "rgba(255,45,120,0.28)";
    l.fillRect(0, by, W, bh);
    // where the photo goes: by default the whole picture, centred. If we can see the eyes, try
    // positions (and, if needed, a little zoom) until both eyes sit inside a letter, not in a gap.
    const aspect = img.naturalWidth / img.naturalHeight;
    let ih = bh;
    let iw = aspect * ih;
    let ix = W / 2 - iw / 2;
    let iy = by;
    const { findEyes } = await import("@/lib/cutout");
    const eyes = await findEyes(img, `${r.topArtist?.name || "me"}|${img.src}`).catch(() => null);
    if (eyes) {
      const letters = l.getImageData(0, 0, W, H).data; // (still only the white letters at this point)
      const inLetter = (x: number, y: number) => {
        // the eye and a little around it must be on a letter
        for (const [dx, dy] of [[0, 0], [-10, 0], [10, 0], [0, -8], [0, 8]]) {
          const px = Math.round(x + dx);
          const py = Math.round(y + dy);
          if (px < 0 || py < 0 || px >= W || py >= H || letters[(py * W + px) * 4 + 3] < 200) return false;
        }
        return true;
      };
      let best: { score: number; ix: number; iy: number; ih: number } | null = null;
      for (const zoom of [1, 1.2, 1.45, 1.75]) {
        const h2 = bh * zoom;
        const w2 = aspect * h2;
        // keep the eyes about 40% down the letters when zoomed, never leaving a gap above or below
        const eyeY = ((eyes.left[1] + eyes.right[1]) / 2) * h2;
        const y2 = zoom === 1 ? by : Math.min(by, Math.max(by + bh - h2, by + bh * 0.4 - eyeY));
        for (let x2 = W / 2 - w2 / 2 - 420; x2 <= W / 2 - w2 / 2 + 420; x2 += 6) {
          const lx = x2 + eyes.left[0] * w2;
          const rx = x2 + eyes.right[0] * w2;
          const ly = y2 + eyes.left[1] * h2;
          const ry = y2 + eyes.right[1] * h2;
          if (!inLetter(lx, ly) || !inLetter(rx, ry)) continue;
          // prefer: less zoom, then the face nearer the middle
          const score = -zoom * 1000 - Math.abs((lx + rx) / 2 - W / 2);
          if (!best || score > best.score) best = { score, ix: x2, iy: y2, ih: h2 };
        }
        if (best) break;
      }
      if (best) {
        ih = best.ih;
        iw = aspect * ih;
        ix = best.ix;
        iy = best.iy;
      }
    }
    const fit = document.createElement("canvas");
    fit.width = Math.round(iw);
    fit.height = Math.round(ih);
    const fc = fit.getContext("2d")!;
    fc.drawImage(img, 0, 0, iw, ih);
    // feather its left and right edges into the blurred copy
    fc.globalCompositeOperation = "destination-in";
    const fade = fc.createLinearGradient(0, 0, iw, 0);
    fade.addColorStop(0, "rgba(0,0,0,0)");
    fade.addColorStop(0.12, "rgba(0,0,0,1)");
    fade.addColorStop(0.88, "rgba(0,0,0,1)");
    fade.addColorStop(1, "rgba(0,0,0,0)");
    fc.fillStyle = fade;
    fc.fillRect(0, 0, iw, ih);
    l.globalCompositeOperation = "source-atop"; // on top of the blurred copy, still only inside the letters
    l.drawImage(fit, ix, iy);
  } else {
    l.fillStyle = C.cream;
    l.fillRect(0, 0, W, H);
  }
  ctx.drawImage(layer, 0, 0);
  // cut edge: a thin light line around each letter
  const [edgeLayer, el] = newLayer();
  el.strokeStyle = "rgba(244,239,231,0.85)";
  el.lineWidth = 3;
  drawName(el, "stroke");
  ctx.drawImage(edgeLayer, 0, 0);

  // why, in one quiet line
  y = bottom + 62;
  if (r.topArtist?.count) {
    ctx.textAlign = "center";
    ctx.textBaseline = "alphabetic";
    ctx.fillStyle = C.muted;
    ctx.font = `400 30px ${SANS}`;
    ctx.fillText(`${r.topArtist.count} ${r.topArtist.count === 1 ? "song" : "songs"} liked this week`, W / 2, y);
    y += 40;
  }

  // the rest of the week
  const names = (r.artists || []).map((a) => a.name).filter((n) => n !== r.topArtist?.name);
  const songs = (r.songs || []).map((t) => shortTitle(t.title));
  if (names.length) {
    label(ctx, "also this week", PAD, y + 34, C.pink);
    y = scrapWords(ctx, names, 58, y + 60, 1560, `${seed}-names`) + 48;
  }
  if (songs.length && y < 1620) {
    label(ctx, `${r.songCount || songs.length} songs i liked`, PAD, y + 24, C.pink);
    y = scrapWords(ctx, songs, 42, y + 48, 1745, `${seed}-songs`);
  }
  return y;
}

// ── vintage (90s bootleg tee) ───────────────────────────────────────────────
/** a lens glint: thin crossed rays with a soft glow */
function glint(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, tint = "255,255,255") {
  ctx.save();
  const g = ctx.createRadialGradient(x, y, 0, x, y, r * 0.55);
  g.addColorStop(0, `rgba(${tint},0.95)`);
  g.addColorStop(0.25, `rgba(${tint},0.35)`);
  g.addColorStop(1, `rgba(${tint},0)`);
  ctx.fillStyle = g;
  ctx.fillRect(x - r, y - r, r * 2, r * 2);
  for (const [len, wid, rot] of [[r, 2.4, 0], [r, 2.4, Math.PI / 2], [r * 0.45, 1.4, Math.PI / 4], [r * 0.45, 1.4, -Math.PI / 4]] as const) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot);
    const ray = ctx.createLinearGradient(-len, 0, len, 0);
    ray.addColorStop(0, `rgba(${tint},0)`);
    ray.addColorStop(0.5, `rgba(${tint},1)`);
    ray.addColorStop(1, `rgba(${tint},0)`);
    ctx.fillStyle = ray;
    ctx.beginPath();
    ctx.ellipse(0, 0, len, wid, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  ctx.restore();
}

/** a photo with feathered edges (an oval fade), for figures that couldn't be cut out */
function feathered(img: HTMLImageElement, size: number) {
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const x = c.getContext("2d")!;
  cover(x, img, 0, 0, size, size, 0.22);
  x.globalCompositeOperation = "destination-in";
  const g = x.createRadialGradient(size / 2, size * 0.45, size * 0.2, size / 2, size * 0.5, size * 0.52);
  g.addColorStop(0, "rgba(0,0,0,1)");
  g.addColorStop(1, "rgba(0,0,0,0)");
  x.fillStyle = g;
  x.fillRect(0, 0, size, size);
  return c;
}

/** a figure: the cut-out (or feathered photo), its lower part fading out so it melts into the mist */
function figure(ctx: CanvasRenderingContext2D, img: HTMLImageElement, cut: HTMLCanvasElement | null, cx: number, cy: number, h: number) {
  const size = 640;
  const src = cut || feathered(img, size);
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const x = c.getContext("2d")!;
  x.drawImage(src, 0, 0, size, size);
  x.globalCompositeOperation = "destination-out";
  const fade = x.createLinearGradient(0, size * 0.6, 0, size);
  fade.addColorStop(0, "rgba(0,0,0,0)");
  fade.addColorStop(1, "rgba(0,0,0,1)");
  x.fillStyle = fade;
  x.fillRect(0, 0, size, size);
  // soften the other three edges too, where a photo's frame would cut the figure in a straight line
  const edge = size * 0.12;
  for (const [x0, y0, x1, y1, rx, ry, rw, rh] of [
    [0, 0, edge, 0, 0, 0, edge, size],
    [size, 0, size - edge, 0, size - edge, 0, edge, size],
    [0, 0, 0, edge, 0, 0, size, edge],
  ] as const) {
    const g = x.createLinearGradient(x0, y0, x1, y1);
    g.addColorStop(0, "rgba(0,0,0,1)");
    g.addColorStop(1, "rgba(0,0,0,0)");
    x.fillStyle = g;
    x.fillRect(rx, ry, rw, rh);
  }
  ctx.save();
  // a dark halo so overlapping figures separate, like the printed originals
  ctx.shadowColor = "rgba(0,0,0,0.75)";
  ctx.shadowBlur = 40;
  ctx.drawImage(c, cx - h / 2, cy - h / 2, h, h);
  ctx.restore();
}

/** the name in chrome: dark outline, a sky-to-sunset gradient with a hard horizon, a fine highlight */
function chromeName(ctx: CanvasRenderingContext2D, text: string, cx: number, baseline: number, maxW: number, maxSize: number) {
  const t = text.toUpperCase();
  let size = maxSize;
  ctx.font = `400 ${size}px ${TALL}`;
  ctx.letterSpacing = "4px";
  while (size > 90 && ctx.measureText(t).width > maxW) {
    size -= 6;
    ctx.font = `400 ${size}px ${TALL}`;
  }
  const top = baseline - size * 0.86; // Anton's cap height
  ctx.save();
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  ctx.lineJoin = "round";
  // depth: a hard offset in deep magenta, then the outline
  ctx.fillStyle = "#3A0618";
  ctx.fillText(t, cx + 6, baseline + 10);
  ctx.strokeStyle = "#07070A";
  ctx.lineWidth = size * 0.075;
  ctx.strokeText(t, cx, baseline);
  const g = ctx.createLinearGradient(0, top, 0, baseline);
  g.addColorStop(0, "#1B2340");
  g.addColorStop(0.18, "#5E7FB8");
  g.addColorStop(0.47, "#E8EEF8");
  g.addColorStop(0.5, "#5A1A3A"); // the horizon line
  g.addColorStop(0.53, "#C2185B");
  g.addColorStop(0.78, "#FF6FA0");
  g.addColorStop(1, "#FFE3EE");
  ctx.fillStyle = g;
  ctx.fillText(t, cx, baseline);
  ctx.strokeStyle = "rgba(255,255,255,0.55)";
  ctx.lineWidth = 2;
  ctx.strokeText(t, cx, baseline);
  ctx.restore();
  ctx.letterSpacing = "0px";
  ctx.font = `400 ${size}px ${TALL}`;
  ctx.letterSpacing = "4px";
  const w = ctx.measureText(t).width;
  ctx.letterSpacing = "0px";
  return { size, top, width: w };
}

async function drawVintage(ctx: CanvasRenderingContext2D, r: RecapImageInput, imgs: Map<string, HTMLImageElement>, fallback: Imgs) {
  const INK = "#F3EBDD";
  // the shirt: near-black cotton
  ctx.fillStyle = "#0B0B0C";
  ctx.fillRect(0, 0, W, H);
  grain(ctx, true, 0.045, `vintage-${r.username}`);

  const P = { x: 80, y: 380, w: W - 160, h: 1120 }; // the printed panel
  const featuredName = r.topArtist?.name || r.artists?.[0]?.name || `@${r.username}`;
  const rnd = seeded(`vintage-${r.username}-${r.range}-${featuredName}`);

  // ── the panel's backdrop: smoke and glow, with a soft, rough edge ──
  const [back, b] = newLayer();
  b.fillStyle = "#14060D";
  b.fillRect(P.x, P.y, P.w, P.h);
  b.filter = "blur(48px)";
  const smoke = ["255,45,120", "120,20,70", "255,140,180", "40,120,140", "255,45,120"];
  for (let k = 0; k < 26; k++) {
    const col = smoke[k % smoke.length];
    b.fillStyle = `rgba(${col},${0.12 + rnd() * 0.28})`;
    b.beginPath();
    b.ellipse(P.x + rnd() * P.w, P.y + rnd() * P.h, 80 + rnd() * 220, 60 + rnd() * 160, rnd() * Math.PI, 0, Math.PI * 2);
    b.fill();
  }
  b.filter = "none";
  // the soft edge
  const [mask, m] = newLayer();
  m.filter = "blur(26px)";
  m.fillStyle = "#000";
  m.fillRect(P.x + 30, P.y + 30, P.w - 60, P.h - 60);
  m.filter = "none";
  b.globalCompositeOperation = "destination-in";
  b.drawImage(mask, 0, 0);
  b.globalCompositeOperation = "source-over";
  ctx.drawImage(back, 0, 0);
  // splatter around the edge, like a worn screen print
  for (let k = 0; k < 420; k++) {
    const side = Math.floor(rnd() * 4);
    const t = rnd();
    const x = side < 2 ? P.x + t * P.w : side === 2 ? P.x + rnd() * 40 : P.x + P.w - rnd() * 40;
    const y = side >= 2 ? P.y + t * P.h : side === 0 ? P.y + rnd() * 40 : P.y + P.h - rnd() * 40;
    ctx.fillStyle = `rgba(${rnd() < 0.7 ? "255,45,120" : "243,235,221"},${0.15 + rnd() * 0.45})`;
    ctx.beginPath();
    ctx.arc(x + (rnd() - 0.5) * 60, y + (rnd() - 0.5) * 60, 1 + rnd() * 4, 0, Math.PI * 2);
    ctx.fill();
  }

  // ── the figures ──
  const { cutOutPerson } = await import("@/lib/cutout");
  const featuredImg = photoFor(r, imgs, r.topArtist?.name) || fallback.photo || fallback.art;
  const others = (r.artists || [])
    .map((a) => a.name)
    .filter((n) => n !== r.topArtist?.name && imgs.has(n))
    .slice(0, 4);
  const items = [featuredImg ? { name: featuredName, img: featuredImg } : null, ...others.map((n) => ({ name: n, img: imgs.get(n)! }))].filter(
    Boolean,
  ) as { name: string; img: HTMLImageElement }[];
  const cuts = await Promise.all(items.map(async (x) => ({ ...x, cut: await cutOutPerson(x.img, x.name).catch(() => null) })));
  const [main, ...rest] = cuts;
  const spots: [number, number, number][] = [
    [250, 760, 520],
    [835, 770, 520],
    [230, 1170, 470],
    [855, 1185, 470],
  ];
  // the figures go on their own layer, toned together like one print
  const [figs, fg] = newLayer();
  rest.forEach((c, k) => figure(fg, c.img, c.cut, ...spots[k]));
  if (main) figure(fg, main.img, main.cut, W / 2, 1000, 840);
  const [shape, sh] = newLayer();
  sh.drawImage(figs, 0, 0); // the figures' outline, to keep the toning on them only
  fg.globalCompositeOperation = "source-atop";
  fg.fillStyle = "rgba(255,45,120,0.10)"; // a warm pink cast over every photo
  fg.fillRect(0, 0, W, H);
  fg.globalCompositeOperation = "soft-light";
  fg.fillStyle = "rgba(255,190,215,0.35)";
  fg.fillRect(0, 0, W, H);
  fg.globalCompositeOperation = "destination-in";
  fg.drawImage(shape, 0, 0);
  fg.globalCompositeOperation = "source-over";
  ctx.drawImage(figs, 0, 0);

  // mist rising from the bottom of the panel, then back to the shirt
  const [fogL, f] = newLayer();
  // (wisps at different heights and sizes, so it reads as smoke, not a band)
  f.filter = "blur(36px)";
  for (let k = 0; k < 22; k++) {
    f.fillStyle = `rgba(255,${190 + Math.floor(rnd() * 50)},${215 + Math.floor(rnd() * 35)},${0.06 + rnd() * 0.14})`;
    f.beginPath();
    f.ellipse(P.x + rnd() * P.w, P.y + P.h - 260 + rnd() * 260, 60 + rnd() * 150, 24 + rnd() * 60, (rnd() - 0.5) * 0.6, 0, Math.PI * 2);
    f.fill();
  }
  f.filter = "none";
  ctx.drawImage(fogL, 0, 0);
  const sink = ctx.createLinearGradient(0, P.y + P.h - 180, 0, P.y + P.h + 30);
  sink.addColorStop(0, "rgba(11,11,12,0)");
  sink.addColorStop(1, "rgba(11,11,12,1)");
  ctx.fillStyle = sink;
  ctx.fillRect(0, P.y + P.h - 180, W, 260);

  // ── type ──
  const [layer, l] = newLayer();
  // small header
  l.textAlign = "center";
  l.textBaseline = "alphabetic";
  l.fillStyle = INK;
  l.font = `500 30px ${COND}`;
  l.letterSpacing = "12px";
  l.fillText("MY WEEK IN PLAI", W / 2 + 6, 200);
  l.letterSpacing = "0px";
  l.fillStyle = C.pink;
  l.font = `400 30px ${SANS}`;
  l.fillText("✦", W / 2 - 230, 198);
  l.fillText("✦", W / 2 + 236, 198);

  // the name in chrome, overlapping the top of the panel
  const name = chromeName(l, featuredName, W / 2, 520, W - 120, 330);
  // the script accent across it
  const script = r.topArtist?.kind === "top" ? "my top artist" : "artist of the week";
  l.save();
  l.translate(W / 2 + 10, 520 + 34);
  l.rotate((-6 * Math.PI) / 180);
  l.textAlign = "center";
  l.textBaseline = "alphabetic";
  l.font = `400 104px ${SCRIPT}`;
  l.lineJoin = "round";
  l.strokeStyle = "#07070A";
  l.lineWidth = 16;
  l.strokeText(script, 0, 0);
  l.strokeStyle = C.pink;
  l.lineWidth = 7;
  l.strokeText(script, 0, 0);
  l.fillStyle = "#FFFFFF";
  l.fillText(script, 0, 0);
  l.restore();

  // lineup under the panel
  let y = P.y + P.h + 10;
  const names = (r.artists || []).map((a) => a.name.toUpperCase()).filter((n) => n !== featuredName.toUpperCase());
  if (names.length) {
    l.fillStyle = C.pink;
    l.font = `500 26px ${COND}`;
    l.letterSpacing = "10px";
    l.fillText("ALSO THIS WEEK", W / 2 + 5, y + 4);
    l.letterSpacing = "0px";
    y += 14;
    l.font = `400 58px ${TALL}`;
    l.letterSpacing = "2px";
    const lines = wrapNames(l, names, W - PAD * 2, "  ✦  ", 2, Math.max(names.length, (r.artistCount || 0) - 1));
    lines.forEach((ln, k) => {
      l.fillStyle = k % 2 ? C.pink : INK;
      l.fillText(ln, W / 2, y + 58 + k * 72);
    });
    l.letterSpacing = "0px";
    y += 58 + lines.length * 72;
  }
  l.fillStyle = "rgba(243,235,221,0.75)";
  l.font = `500 28px ${COND}`;
  l.letterSpacing = "9px";
  l.fillText(`${r.range.toUpperCase()}   ·   @${r.username.toUpperCase()}`, W / 2 + 4, Math.min(Math.max(y + 46, 1760), 1790));
  l.letterSpacing = "0px";
  drawLogo(l, W / 2, 1868, 34, { letters: INK, accent: C.pink, glow: false, align: "center" });
  ctx.drawImage(layer, 0, 0);

  // glints: on the name's corners and the panel's edges
  const nx = W / 2 - name.width / 2;
  glint(ctx, nx + name.width * 0.86, name.top + 10, 70);
  glint(ctx, nx + name.width * 0.12, 520 - name.size * 0.18, 50);
  glint(ctx, P.x + 70, P.y + P.h * 0.62, 46, "255,200,225");
  glint(ctx, P.x + P.w - 60, P.y + P.h * 0.36, 58);
  glint(ctx, P.x + P.w * 0.72, P.y + P.h - 210, 40, "255,200,225");

  // light wear across the whole print, so photos and type age together
  const rw = seeded(`vintage-wear-${r.username}-${r.range}`);
  ctx.save();
  for (let k = 0; k < 1000; k++) {
    ctx.fillStyle = `rgba(11,11,12,${0.2 + rw() * 0.45})`;
    const x = rw() * W;
    const yy = 150 + rw() * (H - 300);
    const sz = rw() < 0.94 ? 0.8 + rw() * 1.8 : 2.5 + rw() * 4;
    ctx.beginPath();
    ctx.ellipse(x, yy, sz, sz * (0.4 + rw() * 0.7), rw() * Math.PI, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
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

  if (template === "cutout" || template === "vintage" || template === "collage") await loadPrintFonts();
  const [photo, art, me] = await Promise.all([
    r.topArtist?.photoUrl ? loadImage(r.topArtist.photoUrl) : Promise.resolve(null),
    r.song?.artUrl ? loadImage(r.song.artUrl) : Promise.resolve(null),
    template === "you" && r.avatarUrl ? loadImage(r.avatarUrl) : Promise.resolve(null),
  ]);
  const imgs = { photo, art, me };
  // the week's artist photos (collage / cutout / tee) and covers (grid)
  const artistImgs = new Map<string, HTMLImageElement>();
  if (MULTI_PHOTO_TEMPLATES.includes(template)) {
    const loaded = await Promise.all((r.artistPhotos || []).slice(0, 6).map(async (a) => [a.name, await loadImage(a.url)] as const));
    for (const [name, img] of loaded) if (img) artistImgs.set(name, img);
  }
  const covers =
    template === "grid" ? await Promise.all((r.songs || []).slice(0, 9).map((t) => (t.art ? loadImage(t.art) : Promise.resolve(null)))) : [];

  if (template === "collage") await drawCollage(ctx, r, artistImgs, imgs);
  else if (template === "grid") await drawGrid(ctx, r, covers);
  else if (template === "cutout") await drawCutout(ctx, r, artistImgs, imgs);
  else if (template === "vintage") await drawVintage(ctx, r, artistImgs, imgs);
  else if (template === "song") await drawSong(ctx, r, imgs);
  else if (template === "you") await drawYou(ctx, r, imgs);
  else if (template === "minimal") await drawMinimal(ctx, r);
  else await drawArtist(ctx, r, imgs);

  return await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("couldn't make the picture"))), "image/png"),
  );
}
