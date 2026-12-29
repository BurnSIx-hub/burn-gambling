// ============================================================
// Card Games VTT — scripts/pictures.mjs
// Уменьшить и нарезать картинку. Арт персонажа бывает 4096×4096, поэтому
// всё это считает отдельный поток (pictures-worker.mjs), а не окно игры.
// ============================================================

import { randomInt } from "../../scripts/rand.mjs";

/** Без видеокарты: загрузка большого арта в неё задержала бы кадры всей игры. */
const CPU = { willReadFrequently: true };
const OUT = 320;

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

/** Кадры вокруг одного места, zoom — доли картинки: [адрес данных, …]. */
export async function cutImage(src, zoom) {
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

/** Картинка целиком, но из крупных квадратов; steps — сколько их по длинной стороне: [адрес данных, …]. */
export async function pixelate(src, steps) {
  const img = await loadImage(src);
  try {
    // Прозрачные поля отрезаем: иначе мелкой фигуре досталось бы два-три квадрата
    const k = Math.min(1, 512 / Math.max(img.width, img.height));
    let w = Math.max(1, Math.round(img.width * k)), h = Math.max(1, Math.round(img.height * k));
    const c = new OffscreenCanvas(w, h), x = c.getContext("2d", CPU);
    x.imageSmoothingQuality = "high";
    x.drawImage(img, 0, 0, w, h);
    const d = x.getImageData(0, 0, w, h).data, W = w;
    let l = w, t = h, r = -1, b = -1;
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) if (d[(j * w + i) * 4 + 3] > 20) { l = Math.min(l, i); r = Math.max(r, i); t = Math.min(t, j); b = j; }
    if (r < 0) throw new Error(`empty image: ${src}`);
    w = r - l + 1; h = b - t + 1;
    const out = [];
    for (const n of steps) {
      const side = Math.max(w, h) / n, nx = Math.max(1, Math.round(w / side)), ny = Math.max(1, Math.round(h / side));
      const small = new OffscreenCanvas(nx, ny), y = small.getContext("2d", CPU), px = y.createImageData(nx, ny);
      // Среднее по квадрату считаем сами: так цвет одинаков во всех браузерах
      for (let q = 0; q < ny; q++) for (let p = 0; p < nx; p++) {
        const x0 = l + Math.floor(p * w / nx), x1 = l + Math.max(Math.floor((p + 1) * w / nx), Math.floor(p * w / nx) + 1);
        const y0 = t + Math.floor(q * h / ny), y1 = t + Math.max(Math.floor((q + 1) * h / ny), Math.floor(q * h / ny) + 1);
        let R = 0, G = 0, B = 0, A = 0;
        for (let j = y0; j < y1; j++) for (let i = x0; i < x1; i++) { const o = (j * W + i) * 4, a = d[o + 3]; R += d[o] * a; G += d[o + 1] * a; B += d[o + 2] * a; A += a; }
        if (A) px.data.set([R / A, G / A, B / A, A / ((x1 - x0) * (y1 - y0))], (q * nx + p) * 4);
      }
      y.putImageData(px, 0, 0);
      out.push(await toDataURL(await small.convertToBlob({ type: "image/png" })));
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
