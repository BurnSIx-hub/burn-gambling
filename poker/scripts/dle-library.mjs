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
/** Так зовут что угодно, не только арт персонажа. */
const WEAK = new Set(["image", "img", "pic", "full"]);
const SKIP = new Set(["silhouette", "mask", "силуэт", "маска"]);

const fail = (key) => Object.assign(new Error(key), { key });
const plain = (s) => s.normalize("NFC").toLowerCase().replaceAll("ё", "е");
const decode = (s) => { try { return decodeURIComponent(s); } catch { return s; } };
const words = (s) => s.normalize("NFC").split(/[\s_\-.()]+/).filter(Boolean);
const isKind = (w) => KIND.has(plain(w)), isNumber = (w) => /^\d+$/.test(w);
/** «prorab_Sveta» и «SeaLord» — «Prorab Sveta» и «Sea Lord». */
const title = (list) => list.join(" ").replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2").replace(/^\p{Ll}/u, c => c.toUpperCase());

const dull = (w) => isKind(w) || isNumber(w);

/**
 * Файл → { dir, kind, rank, bare, led, weak, name, home }. bare — своего имени у файла нет («art.webp», «1.png»): его имя у папки (home).
 * «Eris_art.webp» зовут Eris, а «art_bow.webp» — Bow, но в папке персонажа это лишь ещё один его арт.
 */
function parse(path) {
  const dirs = path.split("/"), all = words(dirs.pop().replace(/\.[^.]+$/, ""));
  if (!all.length || all.some(w => SKIP.has(plain(w)))) return null;
  const kind = all.find(isKind), from = all.findIndex(w => !dull(w)), rest = from < 0 ? [] : all.slice(from), to = rest.findIndex(dull);
  return { dir: dirs.join("/"), kind: kind && plain(kind), rank: kind ? KIND.get(plain(kind)) : 0, bare: from < 0, led: isKind(all[0]), weak: !kind || WEAK.has(plain(kind)),
    name: title(to < 0 ? rest : rest.slice(0, to)), home: title(dirs.reverse().map(words).find(d => d.length && !d.every(dull)) ?? []) };
}

/** Файлы → персонажи: [{ id, name, imgs }]. У каждого остаются только лучшие картинки. */
export function people(files, out = new Map()) {
  const dirs = new Map();
  for (const f of files) { const p = parse(f.path); if (p) dirs.set(p.dir, [...dirs.get(p.dir) ?? [], { ...f, ...p }]); }
  for (const list of dirs.values()) {
    // Папка одного персонажа: в ней лежит просто «art.webp» или «token.webp»; остальное там — его вещи и заготовки.
    // Случайные «image.png» и «1.png» среди портретов папку персонажем не делают, а папка, где все файлы
    // вроде «Token_Eris», — набор, если имён в ней хотя бы четыре. «art_bow» рядом с «token_bow» — снова один персонаж.
    const arts = list.filter(f => f.bare || f.led), count = (l) => new Set(l.map(f => f.name)).size;
    const one = !!list[0].home && (list.some(f => f.bare && f.led && !f.weak) || (arts.length === list.length
      ? list.some(f => f.bare) || count(list) < 4 || new Set(list.map(f => f.kind)).size > 1 : list.some(f => f.bare) && count(list.filter(f => !arts.includes(f))) <= arts.length));
    for (const f of one ? arts : list) { const name = one ? f.home : f.name; if (name) add(out, name, f.img, f.rank); }
  }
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
  if ([403, 429].includes(res.status) && new URL(url).hostname === "api.github.com") throw fail("DLE.LibLimit");      // GitHub без входа отвечает 60 раз в час
  if (!res.ok) throw fail("DLE.LibClosed");
  try { return await res.json(); } catch { throw fail("DLE.LibClosed"); }
}

async function fromGitHub(url) {
  let [owner, repo, view, ref = "HEAD", ...rest] = url.pathname.split("/").filter(Boolean).map(decode);
  if (!repo) throw fail("DLE.LibClosed");
  const name = repo.replace(/\.git$/, ""), enc = (s) => s.split("/").map(encodeURIComponent).join("/");
  const raw = () => `https://raw.githubusercontent.com/${enc(owner)}/${enc(name)}/${enc(ref)}/`;
  if (view === "blob") return fromList(raw() + enc(rest.join("/")));
  let tree;
  // В имени ветки бывает косая черта, и по ссылке не видно, где кончается ветка и начинается папка: пробуем длиннее
  for (let more = Math.min(rest.length, 3); !tree; more--) {
    try { ({ tree = [] } = await getJSON(`https://api.github.com/repos/${enc(owner)}/${enc(name)}/git/trees/${encodeURIComponent(ref)}?recursive=1`)); }
    catch (err) { if (err.key !== "DLE.LibClosed" || more <= 0) throw err; ref += `/${rest.shift()}`; }
  }
  const base = rest.length ? `${rest.join("/")}/` : "";
  return people(tree.filter(f => f.type === "blob" && IMAGE.test(f.path) && f.path.startsWith(base)).map(f => ({ path: f.path, img: raw() + enc(f.path) })));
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
  return people(files, out);
}

async function fromFolder(path) {
  // Сервер раскодирует путь сам, поэтому «50% скидка» надо отдать закодированной
  const enc = (s) => s.split("/").map(encodeURIComponent).join("/");
  const Picker = foundry.applications.apps.FilePicker.implementation, files = [], queue = [path], seen = new Set();
  while (queue.length && seen.size < 500) {
    const dir = queue.shift();
    if (seen.has(dir)) continue;
    seen.add(dir);
    let r;
    try { r = await Picker.browse("data", enc(dir)); } catch { if (dir === path) throw fail("DLE.LibClosed"); continue; }
    // Вместо файла и того, чего нет, сервер может отдать папку выше: так за библиотеку сошли бы все данные мира
    if (dir === path && decode(r.target ?? "").replace(/^\/+|\/+$/g, "") !== path) throw fail("DLE.LibClosed");
    for (const f of r.files) if (IMAGE.test(f)) files.push({ path: decode(f), img: f });
    queue.push(...r.dirs.map(decode));
  }
  if (queue.length) console.warn(`burn-gambling | в «${path}» больше 500 папок, остальные не прочитаны`);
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
      const path = decode(src).replace(/^\/+|\/+$/g, "");
      const list = !url ? /\.json$/i.test(path) ? await fromList(new URL(path.split("/").map(encodeURIComponent).join("/"), document.baseURI).href) : await fromFolder(path) : /^(www\.)?github\.com$/i.test(url.hostname) ? await fromGitHub(url) : await fromList(url.href);
      if (list.length < 4) throw fail("DLE.LibFew");
      return list;
    })();
    known.set(src, job);
    job.catch(() => known.delete(src));
  }
  return known.get(src);
}
