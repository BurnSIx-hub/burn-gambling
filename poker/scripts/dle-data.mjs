// ============================================================
// Card Games VTT — scripts/dle-data.mjs
// «Угадай, кто»: откуда берутся загадки. Монстры — из компендиума,
// персонажи и NPC — из мира, и только те, кого партия уже встречала:
// ГМ играет наравне со всеми и никого сам не отбирает.
// Всё здесь работает только у ГМа, который ведёт партию.
// ============================================================

import { MODULE_ID, L, LF, shuffle } from "./bus.mjs";
import { offThread } from "./thumb.mjs";
import { readLibrary } from "./dle-library.mjs";
import { randomInt } from "../../scripts/rand.mjs";

/** Сколько квадратов по длинной стороне арта на каждой попытке: чем их больше, тем легче узнать. */
const PIXELS = [8, 12, 16, 24, 32, 48];

/** Строка с номером попытки; по-русски «со 2-й», а не «с 2-й». */
export const nth = (key, data) => LF(key, data).replace(/(?<!\p{L})([Сс]) 2-й/gu, "$1о 2-й");

/** tries — сколько попыток у игрока. */
export const MODES = {
  classic: { icon: "🐉", name: "DleClassic", tries: 10 },
  splash:  { icon: "🖼", name: "DleSplash",  tries: PIXELS.length },
  ability: { icon: "✨", name: "DleAbility", tries: 6 },
};

const SIZES = ["tiny", "sm", "med", "lg", "huge", "grg"];
const label = (v) => game.i18n.localize(v?.label ?? v ?? "");

// ── Персонажи и NPC мира ──────────────────────────────────────
const hasArt = (a) => !!a.img && !/^icons\/|mystery-man|\.svg(\?|$)/.test(a.img);
/** Картинка из модуля или системы — это бестиарий, а не лицо, которое игроки видели в кампании. */
const ownArt = (a) => hasArt(a) && !/^(modules|systems)\//.test(a.img);

/** Сцены, где бывали игроки: на каждую у Foundry есть запись тумана войны. Сами картинки тумана не запрашиваем. */
async function visitedScenes() {
  const Fog = getDocumentClass("FogExploration");
  const list = await Fog.database.get(Fog, { query: {}, index: true, indexFields: ["scene", "user"] })
    .catch((err) => { console.warn("burn-gambling | туман войны не прочитан", err); return []; });
  const id = (v) => v?.id ?? v, out = new Set([game.scenes.active?.id]);
  for (const f of list) if (!game.users.get(id(f.user))?.isGM) out.add(id(f.scene));
  return out;
}

/**
 * Имя, под которым партия знает NPC по жетонам. «Бами/ Эрис Кроуфолл» с жетоном «Бами» — просто Бами;
 * а если на жетоне совсем другое имя, настоящего игроки не знают, и загадывать такого нельзя (null).
 */
const plain = (s) => s.trim().replace(/\s+/g, " ").toLowerCase();
export function knownAs(name, tokens) {
  const has = (a, b) => ` ${a.replace(/[^\p{L}\d]+/gu, " ").trim()} `.includes(` ${b.replace(/[^\p{L}\d]+/gu, " ").trim()} `);
  // Foundry сама дописывает жетонам номера и прилагательные: «Злой Капитан Рук (2)» — всё тот же Капитан Рук
  if (tokens.some(t => has(plain(t), plain(name)))) return name;
  return tokens.find(t => plain(t).length > 2 && plain(name).startsWith(plain(t)) && has(plain(name), plain(t))) ?? null;
}

/**
 * Кого из мира можно загадать. Имена набора видны всем в списке ответов, поэтому NPC,
 * которых партия ещё не встречала, сюда не попадают: нужен открытый токен на сцене,
 * где были игроки, или права на просмотр листа.
 */
async function worldPool() {
  const visited = await visitedScenes(), met = new Map(), players = game.users.filter(u => !u.isGM);
  for (const s of game.scenes) if (visited.has(s.id)) for (const t of s.tokens) if (!t.hidden) met.set(t.actorId, [...met.get(t.actorId) ?? [], t.name]);
  const list = game.actors.filter(a => (a.type === "character" || a.type === "npc") && (a.hasPlayerOwner ? hasArt(a) : ownArt(a)))
    .map(a => ({ id: a.id, img: a.img,
      name: a.hasPlayerOwner || players.some(u => a.testUserPermission(u, "LIMITED")) ? a.name : knownAs(a.name, met.get(a.id) ?? []) }))
    .filter(e => e.name).sort((a, b) => game.actors.get(b.id).hasPlayerOwner - game.actors.get(a.id).hasPlayerOwner);
  // Копии одного персонажа в списке не различить: остаётся одна, лучше та, что у игрока
  return [...new Map(list.reverse().map(e => [JSON.stringify([plain(e.name), e.img]), e])).values()];
}

// ── Бестиарии ─────────────────────────────────────────────────
export const monsterPacks = () => game.packs.filter(p => p.metadata.type === "Actor" && p.index.size >= 30);
/** Бестиарий из настроек; без выбора — AG, а нет его — самый большой. «none» — без монстров, для угадывания по способности. */
export function packId(mode = "ability") {
  const packs = monsterPacks(), saved = game.settings.get(MODULE_ID, "dlePack");
  if ((saved === "none" && mode === "ability") || packs.some(p => p.collection === saved)) return saved;
  const best = packs.find(p => p.collection === "ag-fifthpendium.actors") ?? packs.sort((a, b) => b.index.size - a.index.size)[0];
  return best?.collection ?? "none";
}

const FIELDS = ["img", "type", "system.details.type", "system.details.cr", "system.details.habitat",
  "system.traits.size", "system.attributes.movement", "system.attributes.hp.max"];

/** Бестиарий читается с сервера целиком, поэтому помним его до правки компендиума. */
const known = new Map();
Hooks.on("updateCompendium", (pack) => known.delete(pack.collection));
function monsters(id) {
  if (!known.has(id)) known.set(id, readMonsters(id).catch((err) => { known.delete(id); throw err; }));
  return known.get(id);
}

/** Скорость: в dnd5e 6 она лежит в movement.speeds, а указатель компендиума отдаёт запись как есть, старую или новую. */
const speed = (s, k) => parseFloat(s.attributes?.movement?.speeds?.[k] ?? s.attributes?.movement?.[k]) > 0;

/** Монстры со свойствами. Двойники (те же свойства и та же картинка) неотличимы, остаётся один. */
async function readMonsters(id) {
  const pack = game.packs.get(id);
  if (!pack) return [];
  const seen = new Set(), out = [];
  for (const a of await pack.getIndex({ fields: FIELDS })) {
    const s = a.system ?? {}, type = s.details?.type?.value, size = SIZES.indexOf(s.traits?.size), cr = parseFloat(s.details?.cr);
    if (a.type !== "npc" || !CONFIG.DND5E?.creatureTypes?.[type] || size < 0 || !Number.isFinite(cr) || !hasArt(a)) continue;
    const m = {
      id: a._id, name: a.name, img: a.img, type, size, cr,
      move: ["fly", "swim", "climb", "burrow"].filter(k => speed(s, k)),
      home: [...new Set((s.details.habitat?.value ?? []).map(h => h.type).filter(Boolean))].sort(),
      hp: Number(s.attributes?.hp?.max) || 0,
    };
    const key = JSON.stringify([type, size, cr, m.move, m.home, m.hp, m.img]);
    if (seen.has(key)) continue;
    seen.add(key); out.push(m);
  }
  return out;
}

// ── Сравнение свойств ─────────────────────────────────────────
const crText = (v) => ({ 0.125: "1/8", 0.25: "1/4", 0.5: "1/2" })[v] ?? String(v);
/** Столбцы: среду обитания знают не все бестиарии, без неё сравниваем ПЗ. */
const columns = (pool) => ["type", "size", "cr", "move", pool.filter(m => m.home.length).length > pool.length / 3 ? "home" : "hp"];

/**
 * Кого загадывать: у «Ассасина» и «Предводителя берсерков» все пять свойств одинаковы, и догадка со сплошь
 * зелёными плитками оказалась бы мимо. Такие остаются в списке ответов, но не загадываются.
 */
function unique(pool) {
  const cols = columns(pool), sig = (m) => JSON.stringify(cols.map(c => m[c])), count = new Map();
  for (const m of pool) count.set(sig(m), (count.get(sig(m)) ?? 0) + 1);
  const solo = pool.filter(m => count.get(sig(m)) === 1);
  return solo.length >= 10 ? solo : pool;
}

/** Плитка: t — совпало "=", частично "~", мимо "x"; a — в какую сторону ответ. */
export function tile(col, g, t) {
  if (Array.isArray(g[col])) {
    const a = g[col], b = t[col];
    const names = col === "move"
      ? a.map(k => L(`DLE.Move_${k}`))
      : a.map(k => label(CONFIG.DND5E.habitats?.[k]) || k);
    return {
      t: a.join() === b.join() ? "=" : a.some(k => b.includes(k)) ? "~" : "x",
      v: names.join(", ") || L(col === "move" ? "DLE.MoveNone" : "DLE.HomeNone"),
    };
  }
  if (col === "type") return { t: g.type === t.type ? "=" : "x", v: label(CONFIG.DND5E.creatureTypes[g.type]) };
  const v = col === "size" ? label(CONFIG.DND5E.actorSizes[SIZES[g.size]]) : col === "cr" ? crText(g.cr) : String(g[col]);
  return g[col] === t[col] ? { t: "=", v } : { t: "x", v, a: t[col] > g[col] ? "up" : "down" };
}

// ── Способности ───────────────────────────────────────────────
// Есть у десятков существ и ни о ком не говорят
const COMMON = new Set(("multiattack,spellcasting,innate spellcasting,magic resistance,legendary resistance,amphibious,pack tactics,"
  + "shape-shift,shapechanger,spider climb,flyby,sunlight sensitivity,regeneration,parry,water breathing,hold breath,swarm,illumination,"
  + "demonic restoration,fiendish restoration,incorporeal movement,death burst,siege monster,divine aid,nimble escape,keen senses,"
  + "keen smell,keen hearing and smell,keen sight,undead fortitude,false appearance,magic weapons,charge,pounce,leap,teleport,"
  + "ability score improvement,darkvision,мультиатака,заклинания,сотворение заклинаний,срабатывание ловушки,легендарная устойчивость,"
  + "сопротивление магии,устойчивость к магии,тёмное зрение,ночное зрение,увеличение характеристик").split(","));

/** «Паучьи лапы [Spider Climb]» и «Spider Climb» — одна способность. */
const abilityKey = (name) => (name.match(/\[([^\]]+)\]/)?.[1] ?? name).trim().toLowerCase().replace(/\s*\(.*\)$/, "");
const plainName = (name) => name.replace(/\s*\[[^\]]*\]/g, "").trim() || name;

const abilities = (doc, types) => doc.items.filter(i => types.includes(i.type) && i.img && !COMMON.has(abilityKey(i.name))
  && !i.flags?.dnd5e?.cachedFor);
export const hasAbility = (doc, key) => !!doc?.items.some(i => abilityKey(i.name) === key);

const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Начало слова, общее для всех падежей, и запасное — без беглой гласной: «козёл — козла», «лев — льва», «боец — бойца». */
function stems(w) {
  const out = [w.length > 4 ? w.slice(0, Math.max(4, w.length - 2)) : /^[а-яё]{3}[аеёийоуыэюяь]$/i.test(w) ? w.slice(0, 3) : w].map(s => `${escRe(s)}\\p{L}*`);
  const m = w.length < 8 && w.match(/^([а-яё]*?)([а-яё])[еёо]([бвгджзклмнпрстфхцчшщ])$/i);
  if (/^[а-яё]{2}[ая]$/i.test(w)) out.push(`${w.slice(0, 2)}\\p{L}{0,3}(?!\\p{L})`);   // «яма — ямы»
  if (m) out.push(`${m[1]}${m[2]}${/л/i.test(m[2]) ? "ь?" : /[аеёиоуыэюя]/i.test(m[2]) ? "й" : ""}${m[3]}\\p{L}{0,3}(?!\\p{L})`);
  return out;
}
/** Имя владельца в тексте выдало бы ответ: закрываем его в любом падеже. */
export function mask(text, name) {
  const words = name.split(/[^\p{L}]+/u).filter(w => w.length > 2).flatMap(stems);
  if (!words.length) return text;
  return text.replace(new RegExp(`(?<!\\p{L})(?:${words.join("|").replace(/[её]/gi, "[её]")})`, "giu"), "•••");
}

/** Описание без разметки: ссылки — словами, броски и поиск чисел — прочь. */
export function plainText(html) {
  const s = String(html ?? "")
    .replace(/(?:@\w+|&amp;Reference|&Reference)\[[^\]]*\]\{([^}]*)\}/g, "$1")
    .replace(/\[\[[^\]]*\]\]\{([^}]*)\}/g, "$1")
    .replace(/@\w+\[[^\]]*\]|(?:&amp;|&)Reference\[[^\]]*\]/g, "…")
    .replace(/\[\[lookup @name[^\]]*\]\]/g, "•••").replace(/\[\[[^\]]*\]\]/g, "…")
    .replace(/<\/(p|li|h\d|tr)>/g, " ");
  const el = new DOMParser().parseFromString(s, "text/html").body;
  el.querySelectorAll("section.secret:not(.revealed)").forEach(e => e.remove());   // заметки мастера: игрокам их не показывает и сам Foundry
  return el.textContent.replace(/\s+/g, " ").replace(/…\./g, "…").trim();
}

const loadOwner = (id, pack) => game.actors.get(id) ?? game.packs.get(pack)?.getDocument(id);

/** Способность, у которой мало владельцев. Ответом считается любой из них. */
async function findAbility(world, beasts, pack, used) {
  const counts = new Map(), owners = world.map(e => game.actors.get(e.id));
  for (const a of owners) for (const k of new Set(a.items.map(i => abilityKey(i.name)))) counts.set(k, (counts.get(k) ?? 0) + 1);
  const heroes = world.filter(e => abilities(game.actors.get(e.id), ["feat", "spell"]).some(i => counts.get(abilityKey(i.name)) <= 2));
  // Сначала новые; все уже были — можно повторить, лишь бы не прошлого подряд
  for (const may of [e => !used.includes(e.id), e => e.id !== used[0], () => true]) {
    const found = await pickAbility(shuffle(heroes.filter(may)), shuffle(beasts.filter(may)), counts, pack);
    if (found) return found;
  }
  return null;
}
async function pickAbility(chars, mobs, counts, pack) {
  // Персонажей на порядок меньше, чем монстров: сначала решаем, кого загадать, иначе они бы не выпадали
  for (let n = 0; n < 60 && (chars.length || mobs.length); n++) {
    const fromWorld = chars.length && (!mobs.length || randomInt(2) === 0), e = (fromWorld ? chars : mobs).pop();
    const doc = await loadOwner(e.id, pack);
    if (!doc) continue;
    const list = abilities(doc, fromWorld ? ["feat", "spell"] : ["feat"]).filter(i => !fromWorld || counts.get(abilityKey(i.name)) <= 2);
    if (!list.length) continue;
    const item = list[randomInt(list.length)], text = mask(plainText(item.system.description?.value), doc.name);
    const type = doc.system.details?.type?.value;
    return { ...e, ability: {
      key: abilityKey(item.name), name: mask(plainName(item.name), doc.name), img: item.img,
      text: text.length > 420 ? `${text.slice(0, 420).replace(/\s+\S*$/, "")}…` : text,
      kind: fromWorld && doc.type === "character" ? L("DLE.KindHero")
        : [label(CONFIG.DND5E?.creatureTypes?.[type]), label(CONFIG.DND5E?.actorSizes?.[doc.system.traits?.size])].filter(Boolean).join(", "),
    } };
  }
  return null;
}
export async function guessHasAbility(id, pack, key) { return hasAbility(await loadOwner(id, pack), key); }

/** Подсказки-картинки готовит ГМ и рассылает готовыми: по пути к файлу ответ узнали бы из консоли. */
const cutImage = (src, zoom) => offThread("cutImage", src, zoom);
const pixelate = (src) => offThread("pixelate", src, PIXELS);

// ── Загадка ───────────────────────────────────────────────────
const slim = ({ id, name, img }) => ({ id, name, img });

/**
 * Новая загадка: { pool, cols, facts, secret, crops }. Причина отказа — ключ POKER.DLE.*.
 * used — кого уже загадывали за эту партию, seated — кто сидит за столом: их портреты у всех на виду.
 * library — адрес своей библиотеки картинок; null — загадываем персонажей мира.
 */
export async function makeRiddle(mode, used, seated = [], library = null) {
  const pack = packId(mode);
  if (mode === "classic") {
    const beasts = await monsters(pack);
    if (beasts.length < 10) return { error: "DLE.FewMonsters" };
    const fit = unique(beasts), fresh = fit.filter(m => !used.includes(m.id)), secret = (fresh.length ? fresh : fit)[randomInt(fresh.length || fit.length)];
    // Подсказки приятны, но не обязательны: без картинки или способности загадка всё равно годится
    const crops = await cutImage(secret.img, [.45]).catch((err) => { console.warn("burn-gambling | подсказки-картинки не будет", err); return []; });
    const doc = await loadOwner(secret.id, pack), list = doc ? abilities(doc, ["feat"]) : [];
    const ability = list.length ? mask(plainName(list[randomInt(list.length)].name), secret.name) : "";
    return { pack, pool: beasts.map(slim), cols: columns(beasts), facts: beasts, secret: { ...secret, hint: ability }, crops };
  }
  if (mode === "splash" && library !== null) {
    const list = await readLibrary(library), fresh = list.filter(e => !used.includes(e.id));
    for (const e of shuffle([...(fresh.length ? fresh : list)]).slice(0, 6)) {
      const img = e.imgs[randomInt(e.imgs.length)];
      try { return { pack, pool: list.map(({ id, name }) => ({ id, name })), cols: [], facts: [], secret: { id: e.id, name: e.name, img }, crops: await pixelate(img) }; }
      catch (err) { console.warn(`burn-gambling | ${e.name}: картинка не годится`, err); }
    }
    return { error: "DLE.NoImages" };
  }
  const world = await worldPool();
  if (mode === "splash") {
    if (world.length < 4) return { error: "DLE.FewActors" };
    const hidden = world.filter(e => !seated.includes(e.id)), fresh = hidden.filter(e => !used.includes(e.id));
    for (const e of shuffle([...(fresh.length ? fresh : hidden.length ? hidden : world)]).slice(0, 12)) {
      try { return { pack, pool: world.map(slim), cols: [], facts: [], secret: e, crops: await pixelate(e.img) }; }
      catch (err) { console.warn(`burn-gambling | ${e.name}: картинка не годится`, err); }
    }
    return { error: "DLE.NoImages" };
  }
  const beasts = pack === "none" ? [] : await monsters(pack);
  if (world.length + beasts.length < 4) return { error: "DLE.FewActors" };
  const secret = await findAbility(world, beasts, pack, used);
  return secret ? { pack, pool: [...world, ...beasts].map(slim), cols: [], facts: [], secret, crops: [] } : { error: "DLE.NoAbility" };
}
