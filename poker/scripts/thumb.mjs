// ============================================================
// Card Games VTT — scripts/thumb.mjs
// Портреты в кружках и списках. Арт персонажа бывает 4096×4096: ради
// кружка в 60 пикселей браузер распаковывал 64 МБ, и стол замирал на
// треть секунды. Уменьшенная копия делается один раз за загрузку страницы.
// ============================================================

import { esc } from "./bus.mjs";

const ready = new Map();        // "размер|путь" → адрес копии, а если её не сделать — сам путь
const jobs = new Map();
let line = Promise.resolve();   // по одной: пачка портретов не должна занять все ядра

// ── Отдельный поток ───────────────────────────────────────────
let worker = null, sleep = 0, lastId = 0;
const calls = new Map();        // id → { ok, fail }
function hire() {
  worker = new Worker(new URL("./pictures-worker.mjs", import.meta.url), { type: "module" });
  worker.onmessage = ({ data: { id, result, error } }) => {
    const c = calls.get(id); calls.delete(id);
    if (error) c?.fail(new Error(error)); else c?.ok(result);
  };
  worker.onerror = () => { worker = null; broken = true; for (const c of calls.values()) c.fail(new Error("worker")); calls.clear(); };
}
let broken = false;             // модуль отдаётся с чужого адреса — браузер поток не даст, считаем в окне

/** Вызвать функцию из pictures.mjs в отдельном потоке. Простаивает полминуты — поток закрывается. */
export async function offThread(job, src, ...args) {
  src = new URL(src, document.baseURI).href;            // в потоке относительный путь считался бы от его файла
  try { if (!worker && !broken) hire(); } catch { broken = true; }
  if (!broken) {
    clearTimeout(sleep);
    try {
      return await new Promise((ok, fail) => { const id = ++lastId; calls.set(id, { ok, fail }); worker.postMessage({ id, job, args: [src, ...args] }); });
    } catch (err) { if (!broken) throw err; }
    finally { clearTimeout(sleep); if (!calls.size) sleep = setTimeout(() => { worker?.terminate(); worker = null; }, 30000); }
  }
  return (await import("./pictures.mjs"))[job](src, ...args);
}

// ── Копии ─────────────────────────────────────────────────────
/** el — тег, который ждёт копию: пока дошла очередь, список могли перерисовать, и она уже никому не нужна. */
function thumb(src, size, el) {
  const key = `${size}|${src}`;
  if (!jobs.has(key)) {
    const waits = [], job = line.then(async () => {
      if (!waits.some(e => e.isConnected && !e.closest("[hidden]"))) { jobs.delete(key); return null; }
      // Чужой сайт может не отдать файл скрипту, а svg не разобрать: тогда показываем оригинал
      ready.set(key, await offThread("shrink", src, size).then(b => URL.createObjectURL(b)).catch(() => src));
      return ready.get(key);
    });
    jobs.set(key, { job, waits }); line = job;
  }
  const { job, waits } = jobs.get(key);
  waits.push(el);
  return job.finally(() => { waits.length = 0; });
}

/** Атрибуты для тега: готовая копия сразу, иначе пометка, по которой её поставит fillThumbs. size — короткая сторона, px. */
export function thumbAttrs(src, size, asBackground = false) {
  const url = ready.get(`${size}|${src}`);
  if (!url) return `data-thumb="${esc(src)}" data-size="${size}"`;
  return asBackground ? `style="background-image:url('${esc(cssUrl(url))}')"` : `src="${esc(url)}"`;
}
/** Путь внутри url('…'): кавычки и скобки в имени файла его бы оборвали. */
const cssUrl = (s) => String(s).replace(/['()\\]/g, (c) => "%" + c.charCodeAt(0).toString(16));

/** Поставить копии во всех помеченных тегах внутри root. */
export function fillThumbs(root) { root.querySelectorAll("[data-thumb]").forEach(fill); }
function fill(el) {
  const { thumb: src, size } = el.dataset;
  thumb(src, Number(size), el).then((url) => {
    if (!url || !el.isConnected) return;
    el.removeAttribute("data-thumb");
    if (el.tagName === "IMG") el.src = url; else el.style.backgroundImage = `url('${cssUrl(url)}')`;
  });
}

/** То же для длинного списка с прокруткой: копии только у видимых строк, остальные файлы не качаем. */
const watchers = new WeakMap();
export function fillVisibleThumbs(list) {
  watchers.get(list)?.disconnect();
  const io = new IntersectionObserver((seen) => {
    for (const { isIntersecting, target } of seen) if (isIntersecting) { io.unobserve(target); fill(target); }
  }, { root: list, rootMargin: "60px" });
  watchers.set(list, io);
  list.querySelectorAll("[data-thumb]").forEach((el) => io.observe(el));
}
