// ============================================================
// Card Games VTT — scripts/dle-library.mjs
// Своя библиотека картинок для «Угадай по картинке»: папка Foundry,
// репозиторий GitHub или список JSON. Имя персонажа берётся из имени
// файла или папки, все его картинки собираются под одним именем.
// ============================================================

const IMAGE = /\.(webp|png|jpe?g|avif|gif)$/i;
/** Слова, которые называют картинку, а не персонажа. Чем меньше число, тем охотнее загадываем: в полный рост лучше, чем жетон. */
const KIND = new Map([
  ...["art", "full", "арт"].map(w => [w, 0]),
  ...["subject", "portrait", "avatar", "bust", "image", "img", "pic", "портрет", "аватар"].map(w => [w, 1]),
  ...["token", "tokens", "токен", "токены"].map(w => [w, 2]),
]);
const SKIP = new Set(["silhouette", "mask", "силуэт", "маска"]);

const fail = (key) => Object.assign(new Error(key), { key });
const plain = (s) => s.normalize("NFC").toLowerCase().replaceAll("ё", "е");
const decode = (s) => { try { return decodeURIComponent(s); } catch { return s; } };
const words = (s) => s.normalize("NFC").split(/[\s_\-.()]+/).filter(Boolean);
const isKind = (w) => KIND.has(plain(w)), isNumber = (w) => /^\d+$/.test(w);
/** «prorab_Sveta» и «SeaLord» — «Prorab Sveta» и «Sea Lord». */
const title = (list) => list.join(" ").replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2").replace(/^\p{Ll}/u, c => c.toUpperCase());

/** «Eris_art.webp» → Eris, а «Eris/art_bow.webp» — тоже Eris: у файла своего имени нет, оно у папки. */
function parse(path) {
  const dirs = path.split("/"), all = words(dirs.pop().replace(/\.[^.]+$/, ""));
  if (!all.length || all.some(w => SKIP.has(plain(w)))) return null;
  const kind = all.find(isKind), shared = isKind(all[0]) || all.every(isNumber);
  const cut = all.findIndex((w, i) => i > 0 && (isKind(w) || isNumber(w))), dir = dirs.join("/");
  let own = cut > 0 ? all.slice(0, cut) : all;
  if (shared) {
    const home = dirs.reverse().map(words).find(d => d.length && !d.every(w => isKind(w) || isNumber(w)));
    if (home) own = home;
  }
  if (own.every(isNumber)) return null;               // «1.png» без папки: называть некого
  return { name: title(own), rank: kind ? KIND.get(plain(kind)) : 0, dir, shared: shared && !!dirs.length };
}

/** Файлы → персонажи: [{ id, name, imgs }]. У каждого остаются только лучшие картинки. */
export function people(files) {
  const list = files.map(f => ({ ...f, ...parse(f.path) })).filter(f => f.name);
  // В папке, где лежит безымянный art.webp, живёт один персонаж: остальное там — его вещи и заготовки
  const homes = new Set(list.filter(f => f.shared).map(f => f.dir)), out = new Map();
  for (const f of list) if (f.shared || !homes.has(f.dir)) add(out, f.name, f.img, f.rank);
  return finish(out);
}
function add(out, name, img, rank = 0) {
  const id = `lib:${plain(name)}`, had = out.get(id);
  if (!had || rank < had.rank) out.set(id, { id, name: had?.name ?? name, rank, imgs: [img] });
  else if (rank === had.rank && !had.imgs.includes(img)) had.imgs.push(img);
}
const finish = (out) => [...out.values()].map(({ id, name, imgs }) => ({ id, name, imgs }));

// ── Откуда читаем ─────────────────────────────────────────────
async function getJSON(url) {
  let res;
  try { res = await fetch(url, { signal: AbortSignal.timeout(20000) }); } catch { throw fail("DLE.LibClosed"); }
  if (res.status === 403 || res.status === 429) throw fail("DLE.LibLimit");      // GitHub без входа отвечает 60 раз в час
  if (!res.ok) throw fail("DLE.LibClosed");
  try { return await res.json(); } catch { throw fail("DLE.LibClosed"); }
}

async function fromGitHub(url) {
  const [owner, repo, view, ref = "HEAD", ...rest] = url.pathname.split("/").filter(Boolean).map(decode);
  if (!repo) throw fail("DLE.LibClosed");
  const name = repo.replace(/\.git$/, ""), enc = (s) => s.split("/").map(encodeURIComponent).join("/");
  const raw = `https://raw.githubusercontent.com/${enc(owner)}/${enc(name)}/${enc(ref)}/`, folder = rest.join("/");
  if (view === "blob") return fromList(raw + enc(folder));
  const { tree = [] } = await getJSON(`https://api.github.com/repos/${enc(owner)}/${enc(name)}/git/trees/${encodeURIComponent(ref)}?recursive=1`);
  const base = folder ? `${folder}/` : "";
  return people(tree.filter(f => f.type === "blob" && IMAGE.test(f.path) && f.path.startsWith(base)).map(f => ({ path: f.path, img: raw + enc(f.path) })));
}

/** Список JSON: [{ name, img }], [ссылка, …] или { имя: ссылка }. Относительные ссылки считаются от самого списка. */
async function fromList(url) {
  const data = await getJSON(url), out = new Map(), files = [];
  const rows = Array.isArray(data) ? data : Object.entries(data ?? {}).map(([name, img]) => ({ name, img }));
  for (const r of rows) for (const src of [typeof r === "string" ? r : r?.img].flat()) {
    if (typeof src !== "string" || !URL.canParse(src, url)) continue;
    const img = new URL(src, url).href, name = typeof r.name === "string" && r.name.trim();
    if (name) add(out, name, img); else files.push({ path: decode(new URL(img).pathname).slice(1), img });
  }
  return [...finish(out), ...people(files)];
}

async function fromFolder(path) {
  const Picker = foundry.applications.apps.FilePicker.implementation, files = [], queue = [path], seen = new Set();
  while (queue.length && seen.size < 500) {
    const dir = queue.shift();
    if (seen.has(dir)) continue;
    seen.add(dir);
    let r;
    try { r = await Picker.browse("data", dir); } catch { if (dir === path) throw fail("DLE.LibClosed"); continue; }
    for (const f of r.files) if (IMAGE.test(f)) files.push({ path: decode(f), img: f });
    queue.push(...r.dirs);
  }
  return people(files);
}

// ── Память ────────────────────────────────────────────────────
const known = new Map();
/** Все персонажи библиотеки. Читается один раз; fresh — перечитать. Ошибка несёт key — строку POKER.*. */
export function readLibrary(src, fresh = false) {
  src = src.trim();
  if (fresh) known.delete(src);
  if (!known.has(src)) {
    const job = (async () => {
      if (!src) throw fail("DLE.LibNone");
      const url = /^(https?:\/\/|(www\.)?github\.com\/)/i.test(src) ? new URL(/^http/i.test(src) ? src : `https://${src}`) : null;
      const list = !url ? await fromFolder(decode(src).replace(/^\/+|\/+$/g, "")) : /^(www\.)?github\.com$/i.test(url.hostname) ? await fromGitHub(url) : await fromList(url.href);
      if (list.length < 4) throw fail("DLE.LibFew");
      return list;
    })();
    known.set(src, job);
    job.catch(() => known.delete(src));
  }
  return known.get(src);
}
