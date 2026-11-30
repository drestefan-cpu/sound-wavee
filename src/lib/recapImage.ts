import { C, DISPLAY, H, SANS, W, avatar, clip, loadImage, stars } from "@/lib/tasteMatchImage";

/**
 * Shareable "my week on PLAI" picture (1080×1920, story-sized).
 * Layout: the top artist's photo fills the top and fades into PLAI's night sky; their name in big
 * display type with genre / new-artist tags; the week's numbers on a frosted panel; the song of
 * the week as its own card; the person and PLAI's address quietly at the bottom.
 * Only the person's own week (friends aren't named, since this gets posted publicly).
 */

export interface RecapImageInput {
  username: string;
  avatarUrl?: string | null;
  range: string; // "Nov 21 – Nov 27"
  stats: { n: number; label: string; extra?: string }[];
  topArtist?: { name: string; photoUrl?: string | null } | null;
  topGenre?: string | null;
  newArtists?: number | null;
  pick?: { title: string; artist: string; artUrl?: string | null } | null;
}

const PAD = 84;

function cover(ctx: CanvasRenderingContext2D, img: HTMLImageElement, x: number, y: number, w: number, h: number, focusY = 0.3) {
  const scale = Math.max(w / img.naturalWidth, h / img.naturalHeight);
  const sw = w / scale;
  const sh = h / scale;
  const sx = (img.naturalWidth - sw) / 2;
  const sy = Math.max(0, Math.min(img.naturalHeight - sh, (img.naturalHeight - sh) * focusY));
  ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h);
}

/** Largest font size (up to max) at which the text fits the width */
function fitSize(ctx: CanvasRenderingContext2D, text: string, font: (s: number) => string, max: number, width: number, min = 40) {
  let s = max;
  for (; s > min; s -= 4) {
    ctx.font = font(s);
    if (ctx.measureText(text).width <= width) break;
  }
  ctx.font = font(s);
  return s;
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

function panel(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 40);
  ctx.fillStyle = "rgba(255,255,255,0.045)";
  ctx.fill();
  ctx.strokeStyle = "rgba(255,255,255,0.09)";
  ctx.lineWidth = 2;
  ctx.stroke();
}

function label(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, color: string = C.muted) {
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = color;
  ctx.font = `500 24px ${SANS}`;
  ctx.letterSpacing = "6px";
  ctx.fillText(text.toUpperCase(), x, y);
  ctx.letterSpacing = "0px";
}

export async function makeRecapImage(r: RecapImageInput): Promise<Blob> {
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

  const [photo, art] = await Promise.all([
    r.topArtist?.photoUrl ? loadImage(r.topArtist.photoUrl) : Promise.resolve(null),
    r.pick?.artUrl ? loadImage(r.pick.artUrl) : Promise.resolve(null),
  ]);

  // ── background: the artist's photo fading into the night sky ──
  ctx.fillStyle = C.bg;
  ctx.fillRect(0, 0, W, H);
  const heroH = 1100;
  if (photo) {
    cover(ctx, photo, 0, 0, W, heroH);
    const fade = ctx.createLinearGradient(0, 340, 0, heroH);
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
  } else {
    stars(ctx);
    const glow = ctx.createRadialGradient(W / 2, 520, 40, W / 2, 520, 700);
    glow.addColorStop(0, "rgba(255,45,120,0.28)");
    glow.addColorStop(1, "rgba(255,45,120,0)");
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);
  }
  // a soft pink glow behind the panels
  const glow = ctx.createRadialGradient(W / 2, 1400, 60, W / 2, 1400, 760);
  glow.addColorStop(0, "rgba(255,45,120,0.12)");
  glow.addColorStop(1, "rgba(255,45,120,0)");
  ctx.fillStyle = glow;
  ctx.fillRect(0, heroH - 200, W, H - heroH + 200);

  // ── top bar: logo · dates ──
  ctx.textBaseline = "alphabetic";
  ctx.font = `900 54px ${DISPLAY}`;
  const pl = ctx.measureText("PL").width;
  ctx.textAlign = "left";
  ctx.fillStyle = C.cream;
  ctx.fillText("PL", PAD, 148);
  ctx.save();
  ctx.shadowColor = "rgba(255,45,120,0.75)";
  ctx.shadowBlur = 24;
  ctx.fillStyle = C.pink;
  ctx.fillText("AI", PAD + pl, 148);
  ctx.restore();
  ctx.textAlign = "right";
  ctx.fillStyle = "rgba(240,235,227,0.85)";
  ctx.font = `500 28px ${SANS}`;
  ctx.fillText(r.range, W - PAD, 142);

  // ── headline: top artist ──
  let y = 790;
  label(ctx, r.topArtist ? "my top artist this week" : "my week on PLAI", PAD, y, C.pink);
  const headline = r.topArtist?.name || `@${r.username}`;
  const size = fitSize(ctx, headline.toUpperCase(), (s) => `900 ${s}px ${DISPLAY}`, 132, W - PAD * 2, 56);
  ctx.fillStyle = C.cream;
  ctx.textAlign = "left";
  ctx.fillText(headline.toUpperCase(), PAD - 4, y + 24 + size);
  y += 24 + size + 44;

  // tags
  let x = PAD;
  if (r.topGenre) x += pill(ctx, r.topGenre.toLowerCase(), x, y, true) + 14;
  if (r.newArtists && r.newArtists > 0) pill(ctx, `${r.newArtists} new ${r.newArtists === 1 ? "artist" : "artists"}`, x, y, false);
  if (r.topGenre || (r.newArtists && r.newArtists > 0)) y += 62;
  y += 44;

  // ── the numbers, on a frosted panel ──
  const stats = r.stats.filter((s) => s.n > 0).slice(0, 4);
  if (stats.length) {
    const cols = Math.min(stats.length, 2);
    const rows = Math.ceil(stats.length / 2);
    const ROW = 168;
    const ph = rows * ROW + 40;
    panel(ctx, PAD, y, W - PAD * 2, ph);
    const cellW = (W - PAD * 2) / cols;
    stats.forEach((s, i) => {
      const cx = PAD + (i % cols) * cellW + 52;
      const top = y + 30 + Math.floor(i / cols) * ROW;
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
    // hairlines between cells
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
      ctx.moveTo(PAD + 40, y + 20 + ROW);
      ctx.lineTo(W - PAD - 40, y + 20 + ROW);
      ctx.stroke();
    }
    y += ph + 28;
  }

  // ── song of the week card ──
  if (r.pick && y < 1560) {
    const ch = 188;
    panel(ctx, PAD, y, W - PAD * 2, ch);
    const a = 128;
    const ax = PAD + 32;
    const ay = y + (ch - a) / 2;
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(ax, ay, a, a, 20);
    ctx.clip();
    if (art) ctx.drawImage(art, ax, ay, a, a);
    else {
      ctx.fillStyle = C.card;
      ctx.fillRect(ax, ay, a, a);
    }
    ctx.restore();
    const tx = ax + a + 36;
    const tw = W - PAD - 40 - tx;
    label(ctx, "my song of the week", tx, y + 60, C.pink);
    ctx.fillStyle = C.cream;
    ctx.font = `500 40px ${SANS}`;
    ctx.fillText(clip(ctx, r.pick.title, tw), tx, y + 110);
    ctx.fillStyle = C.muted;
    ctx.font = `400 30px ${SANS}`;
    ctx.fillText(clip(ctx, r.pick.artist, tw), tx, y + 150);
  }

  // ── footer: who · where ──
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

  return await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("couldn't make the picture"))), "image/png"),
  );
}
