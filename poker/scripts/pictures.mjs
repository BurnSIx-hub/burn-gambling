// ============================================================
// Card Games VTT — scripts/pictures.mjs
// Уменьшить и нарезать картинку. Арт персонажа бывает 4096×4096, поэтому
// всё это считает отдельный поток (pictures-worker.mjs), а не окно игры.
// ============================================================

import { randomInt } from "../../scripts/rand.mjs";

/** Без видеокарты: загрузка большого арта в неё задержала бы кадры всей игры. */
const CPU = { willReadFrequently: true };
const ZOOM = [.15, .21, .3, .42, .6, .85], OUT = 320;

async function loadImage(src) {
  const res = await fetch(src, { signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`no image: ${src}`);
  return createImageBitmap(await res.blob());
}
const toDataURL = (blob) => new Promise((ok, fail) => {
  const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => fail(r.error); r.readAsDataURL(blob);
});

/** Место, где есть на что смотреть: пустой фон ничего не подсказывает. */
function pickSpot(img, side) {
  const k = 96 / Math.max(img.width, img.height);
  const w = Math.max(8, Math.round(img.width * k)), h = Math.max(8, Math.round(img.height * k));
  const c = new OffscreenCanvas(w, h);
  const x = c.getContext("2d", CPU);
  x.drawImage(img, 0, 0, w, h);
  const d = x.getImageData(0, 0, w, h).data;
  const lum = (i) => d[i + 3] / 255 * (.3 * d[i] + .59 * d[i + 1] + .11 * d[i + 2]);
  const n = Math.max(3, Math.min(w, h, Math.round(side * k))), spots = [];
  for (let s = 0; s < 60; s++) {
    const sx = randomInt(w - n + 1), sy = randomInt(h - n + 1);
    let edge = 0, solid = 0;
    for (let j = sy; j < sy + n - 1; j++) for (let i = sx; i < sx + n - 1; i++) {
      const p = (j * w + i) * 4, v = lum(p);
      edge += Math.abs(v - lum(p + 4)) + Math.abs(v - lum(p + w * 4));
      solid += d[p + 3] > 128 ? 1 : 0;
    }
    spots.push({ x: (sx + n / 2) / k, y: (sy + n / 2) / k, score: edge * solid });
  }
  spots.sort((a, b) => b.score - a.score);
  return spots[randomInt(15)];
}

/** Всё более широкие кадры вокруг одного места: [адрес данных, …]. */
export async function cutImage(src, zoom = ZOOM) {
  const img = await loadImage(src), W = img.width, H = img.height, m = Math.min(W, H);
  try {
    const spot = pickSpot(img, m * zoom[0]), out = [];
    for (const z of zoom) {
      const c = new OffscreenCanvas(OUT, OUT), x = c.getContext("2d", CPU);
      const s = m * z, clamp = (v, max) => Math.max(0, Math.min(max - s, v - s / 2));
      x.imageSmoothingQuality = "high";
      x.fillStyle = "#1a120c"; x.fillRect(0, 0, OUT, OUT);
      x.drawImage(img, clamp(spot.x, W), clamp(spot.y, H), s, s, 0, 0, OUT, OUT);
      out.push(await toDataURL(await c.convertToBlob({ type: "image/webp", quality: .82 })));
    }
    return out;
  } finally { img.close(); }
}

/** Уменьшенная копия; size — короткая сторона, px. */
export async function shrink(src, size) {
  const big = await loadImage(src);
  try {
    const k = Math.min(1, size / Math.min(big.width, big.height));
    const c = new OffscreenCanvas(Math.max(1, Math.round(big.width * k)), Math.max(1, Math.round(big.height * k))), x = c.getContext("2d", CPU);
    x.imageSmoothingQuality = "high";
    x.drawImage(big, 0, 0, c.width, c.height);
    return await c.convertToBlob({ type: "image/webp", quality: .9 });
  } finally { big.close(); }
}
