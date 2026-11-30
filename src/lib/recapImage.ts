import { C, DISPLAY, H, SANS, W, avatar, clip, fitText, heading, loadImage, stars } from "@/lib/tasteMatchImage";

/**
 * Shareable "my week on PLAI" picture (1080×1920, story-sized), in the same style as the taste
 * match picture. Only the person's own week: their numbers, top artist and song of the week
 * (friends aren't named, since this gets posted publicly).
 */

export interface RecapImageInput {
  username: string;
  avatarUrl?: string | null;
  range: string; // "Nov 21 – Nov 27"
  stats: { n: number; label: string; extra?: string }[];
  topArtist?: { name: string; count?: number } | null;
  pick?: { title: string; artist: string; artUrl?: string | null } | null;
}

export async function makeRecapImage(r: RecapImageInput): Promise<Blob> {
  try {
    await document.fonts.load(`400 40px "DM Sans"`);
    await document.fonts.load(`500 40px "DM Sans"`);
    await document.fonts.load(`900 40px "Unbounded"`);
  } catch {}

  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("couldn't make the picture");

  ctx.fillStyle = C.bg;
  ctx.fillRect(0, 0, W, H);
  stars(ctx);
  const glow = ctx.createRadialGradient(W / 2, 760, 40, W / 2, 760, 620);
  glow.addColorStop(0, "rgba(255,45,120,0.18)");
  glow.addColorStop(1, "rgba(255,45,120,0)");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);

  // logo + label + dates
  ctx.textBaseline = "alphabetic";
  ctx.font = `900 84px ${DISPLAY}`;
  const pl = ctx.measureText("PL").width;
  const ai = ctx.measureText("AI").width;
  const logoX = (W - pl - ai) / 2;
  ctx.textAlign = "left";
  ctx.fillStyle = C.cream;
  ctx.fillText("PL", logoX, 190);
  ctx.save();
  ctx.shadowColor = "rgba(255,45,120,0.7)";
  ctx.shadowBlur = 32;
  ctx.fillStyle = C.pink;
  ctx.fillText("AI", logoX + pl, 190);
  ctx.restore();

  ctx.textAlign = "center";
  ctx.fillStyle = C.pink;
  ctx.font = `500 28px ${SANS}`;
  ctx.letterSpacing = "9px";
  ctx.fillText("MY WEEK ON PLAI", W / 2 + 4, 262);
  ctx.letterSpacing = "0px";
  ctx.fillStyle = C.muted;
  ctx.font = `400 30px ${SANS}`;
  ctx.fillText(r.range, W / 2, 312);

  // who
  await avatar(ctx, { username: r.username, avatarUrl: r.avatarUrl }, W / 2, 452, 88);
  ctx.fillStyle = C.cream;
  ctx.textAlign = "center";
  fitText(ctx, `@${r.username}`, 500, 46, W - 160);
  ctx.fillText(`@${r.username}`, W / 2, 610);

  // the numbers: up to 4, in a 2×2 grid
  let y = 700;
  const stats = r.stats.filter((s) => s.n > 0).slice(0, 4);
  if (stats.length) {
    const cols = stats.length === 1 ? 1 : 2;
    const cellW = 380;
    const rowH = 210;
    stats.forEach((s, i) => {
      const col = i % cols;
      const row = Math.floor(i / cols);
      const cx = cols === 1 ? W / 2 : W / 2 + (col === 0 ? -cellW / 2 - 10 : cellW / 2 + 10);
      const top = y + row * rowH;
      ctx.textAlign = "center";
      ctx.textBaseline = "alphabetic";
      ctx.fillStyle = C.cream;
      ctx.font = `500 120px ${SANS}`;
      const num = String(s.n);
      const numW = ctx.measureText(num).width;
      ctx.fillText(num, cx - (s.extra ? 26 : 0), top + 110);
      if (s.extra) {
        ctx.font = `400 56px ${SANS}`;
        ctx.textAlign = "left";
        ctx.fillText(s.extra, cx - 26 + numW / 2 + 12, top + 100);
        ctx.textAlign = "center";
      }
      ctx.fillStyle = C.muted;
      ctx.font = `400 32px ${SANS}`;
      ctx.fillText(s.label, cx, top + 160);
    });
    y += Math.ceil(stats.length / cols) * 210 + 40;
  }

  // top artist
  if (r.topArtist) {
    heading(ctx, "top artist", y);
    ctx.fillStyle = C.cream;
    ctx.textAlign = "center";
    fitText(ctx, r.topArtist.name, 500, 64, W - 200);
    ctx.fillText(r.topArtist.name, W / 2, y + 82);
    y += 150;
  }

  // song of the week
  if (r.pick && y < 1650) {
    heading(ctx, "my song of the week", y);
    const art = 200;
    const top = y + 36;
    const img = r.pick.artUrl ? await loadImage(r.pick.artUrl) : null;
    const left = (W - art) / 2;
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(left, top, art, art, 24);
    ctx.clip();
    if (img) ctx.drawImage(img, left, top, art, art);
    else {
      ctx.fillStyle = C.card;
      ctx.fillRect(left, top, art, art);
    }
    ctx.restore();
    ctx.textAlign = "center";
    ctx.fillStyle = C.cream;
    ctx.font = `500 40px ${SANS}`;
    ctx.fillText(clip(ctx, r.pick.title, W - 200), W / 2, top + art + 62);
    ctx.fillStyle = C.muted;
    ctx.font = `400 32px ${SANS}`;
    ctx.fillText(clip(ctx, r.pick.artist, W - 200), W / 2, top + art + 108);
  }

  // footer, small
  ctx.textAlign = "center";
  ctx.fillStyle = C.muted;
  ctx.font = `400 26px ${SANS}`;
  ctx.fillText("plai.delaneyprojects.xyz", W / 2, 1868);

  return await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("couldn't make the picture"))), "image/png"),
  );
}
