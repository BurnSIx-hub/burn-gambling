/**
 * 🏇 Скачки — тотализатор с конюшней мастера.
 * Забег детерминирован зерном (race-sim.js): мастер рассылает только зерно,
 * каждый клиент сам просчитывает тот же забег. Ставки и выплаты ведёт
 * активный ГМ; состояние — в настройке мира horse-racing.raceState.
 */
import "./race-sim.js";
import { isMainTab, onMainTab } from "../../scripts/one-tab.mjs";
import { randomInt, randomSeed } from "../../scripts/rand.mjs";
const RaceSim = globalThis.RaceSim;

const MODULE_ID = "horse-racing";
const SOCKET_EVENT = "module.burn-gambling";
const ASSETS = "modules/burn-gambling/horse/assets/race";
const { ApplicationV2, DialogV2 } = foundry.applications.api;

const COATS = { bay: "#5a2a12", chestnut: "#9a4a1c", black: "#141212", grey: "#8d8d8a", white: "#dcd6c8", palomino: "#c8954a" };
const STYLES = ["front", "closer", "even"];
const SILKS = ["#b3261e", "#262426", "#2456a6", "#d4a017", "#2e7d32", "#e8e4da", "#6a2c91", "#d9661f"];
const SHEET = { top: [448, 224], side: [416, 320] };
const FRAMES = 12;
// после финиша: ряды листа post — 0 галоп→шаг, 1 шаг, 2 шаг→стоп, 3 стоит, 4 стоит, опустив голову, 5 рука вверх, 6 победитель
const POST_ROWS = [8, 12, 6, 12, 12, 4, 12];
const POST = { top: [280, 140], side: [260, 275] };   // кадр листа post; сбоку он выше (вскинутая рука): +60/440 сверху и снизу
const SIDE_PAD = 60, IDLE_S = 100 / 24;

const T = (key, data) => data ? game.i18n.format(`HORSERACING.${key}`, data) : game.i18n.localize(`HORSERACING.${key}`);
const esc = (s) => foundry.utils.escapeHTML(String(s ?? ""));

// ─────────────────────────────────────────────
// настройки и состояние
// ─────────────────────────────────────────────
Hooks.once("init", () => {
  game.settings.register(MODULE_ID, "raceState", {
    scope: "world", config: false, type: Object, default: {},
    onChange: () => { HorseRacingApp.instance?.refresh(); if (isActiveGM()) scheduleResolve(); }
  });
  game.settings.register(MODULE_ID, "playerBalances", {
    scope: "world", config: false, type: Object, default: {},
    onChange: () => HorseRacingApp.instance?.showBalance()
  });
  game.settings.register(MODULE_ID, "currencyName", {
    name: "HORSERACING.Settings.Currency", hint: "HORSERACING.Settings.CurrencyHint",
    scope: "world", config: true, type: String, default: ""
  });
  game.settings.register(MODULE_ID, "raceView", {
    scope: "client", config: false, type: String, default: "top"
  });
});

function currencyName() { return game.settings.get(MODULE_ID, "currencyName")?.trim() || T("CurrencyDefault"); }
function getBalances() { return foundry.utils.deepClone(game.settings.get(MODULE_ID, "playerBalances") || {}); }
function isActiveGM() { return !!game.users.activeGM?.isSelf && isMainTab(); }

/** Конюшня по умолчанию: клички из локализации, характеристики разные. */
function defaultStable(n = 6) {
  const names = T("Default.Names").split("|");
  const coats = Object.keys(COATS);
  const base = [[8, 5, "front"], [6, 8, "closer"], [7, 7, "even"], [5, 5, "even"], [9, 3, "front"], [4, 9, "closer"], [6, 6, "even"], [3, 4, "even"]];
  return Array.from({ length: n }, (_, i) => ({
    id: foundry.utils.randomID(), name: names[i] || T("HorseN", { n: i + 1 }), coat: coats[i % coats.length],
    silk: SILKS[i], speed: base[i][0], stamina: base[i][1], style: base[i][2], form: []
  }));
}

// масти старых лошадей (до 1.1 у лошади был только id-цвет)
const OLD_COATS = { white: "white", black: "black", brown: "bay", bay: "bay", grey: "grey", gray: "grey",
  chestnut: "chestnut", red: "chestnut", gold: "palomino", yellow: "palomino", palomino: "palomino" };

/** Лошади из мира до 1.1: {id:'white', color, name, odds} → новая запись. */
function normalizeHorses(list) {
  if (!Array.isArray(list) || !list.length) return defaultStable();
  if (list.every((h) => h.coat)) return list;
  const fresh = defaultStable(Math.max(4, Math.min(8, list.length)));
  return fresh.map((h, i) => {
    const old = list[i]; if (!old) return h;
    const name = (old.name || "").trim();
    const coat = OLD_COATS[old.id] || h.coat;
    return { ...h, coat, name: name && !/^(Лошадь|Horse) \d+$/.test(name) ? name : h.name, silk: old.color || h.silk };
  });
}

function getState() {
  const s = foundry.utils.deepClone(game.settings.get(MODULE_ID, "raceState") || {});
  s.phase ??= "setup";
  s.horses = normalizeHorses(s.horses);
  s.bets = Array.isArray(s.bets) ? s.bets : [];
  s.raceNo ??= 1;
  // мир до 1.1: гонка без зерна не воспроизводится — начинаем с кассы
  if ((s.phase === "racing" || s.phase === "results") && s.seed == null) s.phase = "setup";
  if (s.phase === "racing" || s.phase === "results") s.field = normalizeHorses(s.field ?? s.horses);
  else delete s.field;
  return s;
}
async function saveState(s) { await game.settings.set(MODULE_ID, "raceState", s); }
async function saveBalances(b) { await game.settings.set(MODULE_ID, "playerBalances", b); }
/** Забег и деньги — одним запросом: оборвись связь между двумя, выигрыш заплатили бы второй раз. */
async function saveBoth(s, b) {
  const doc = (key) => game.settings.get(MODULE_ID, key, { document: true });
  if (!doc("raceState")._id) await saveState(getState());
  if (!doc("playerBalances")._id) await saveBalances(getBalances());
  await Setting.implementation.updateDocuments([["raceState", s], ["playerBalances", b]].map(([key, v]) => ({ _id: doc(key)._id, value: JSON.stringify(v) })));
}

// Забег рассчитан в своём времени, а показываем мы его быстрее: вдвое, с кнопкой ×2 — вчетверо.
// startedAt — когда забег начался бы, если бы всё время шёл с нынешней скоростью.
const rateOf = (s) => (s.fast ? 4 : 2);
const raceTime = (s) => (game.time.serverTime - (s.startedAt ?? 0)) / 1000 * rateOf(s);

function betOdds(state, type, pick) {
  const o = state.odds; if (!o) return 0;
  if (type === "win") return o.win[pick[0]];
  if (type === "place") return o.place[pick[0]];
  return o.pair[`${pick[0]}-${pick[1]}`] ?? 0;
}
function betWins(bet, order) {
  if (bet.type === "win") return order[0] === bet.pick[0];
  if (bet.type === "place") return order[0] === bet.pick[0] || order[1] === bet.pick[0];
  return order[0] === bet.pick[0] && order[1] === bet.pick[1];
}

// ─────────────────────────────────────────────
// сокет: игроки и остальные ГМы просят, активный ГМ делает.
// Состояние целиком лежит в одной настройке, поэтому правки идут строго по
// одной: две одновременные ставки иначе читали одно и то же, и одна пропадала.
// ─────────────────────────────────────────────
let queue = Promise.resolve();
const oneByOne = (fn) => (...args) =>
  (queue = queue.then(() => fn(...args)).catch((e) => console.error("burn-gambling | скачки:", e)));

Hooks.once("ready", () => {
  game.socket.on(SOCKET_EVENT, (data, senderId) => {
    const sender = game.users.get(senderId);
    if (!sender || typeof data !== "object" || !data) return;
    switch (data.type) {
      case "openApp": if (sender.isGM) openApp(); break;
      case "hrBet": if (isActiveGM()) gmPlaceBet(sender.id, data.bet); break;
      case "hrCancelBet": if (isActiveGM()) gmCancelBet(sender.id, data.id); break;
      case "hrGM": if (isActiveGM() && sender.isGM && Object.hasOwn(GM_OPS, data.op)) GM_OPS[data.op](...data.args); break;
    }
  });
  // v14 отдаёт сюда HTML из редактора чата: <p>/races</p>
  Hooks.on("chatMessage", (_log, msg) => {
    if (msg.replace(/<[^>]+>/g, "").trim().toLowerCase() !== "/races") return;
    openApp(); return false;
  });
  game.burnGambling ??= {};
  game.burnGambling.openRacing = () => openApp();
  // гонка шла, когда ГМ перезагрузился или вышел, — результат подводит тот, кто теперь главный
  onMainTab(() => { if (isActiveGM()) scheduleResolve(); });
  Hooks.on("userConnected", () => { if (isActiveGM()) scheduleResolve(); });
});

function emit(data) { game.socket.emit(SOCKET_EVENT, data); }

/** Кнопка ГМа. Второй ГМ просит главного: две правки с разных машин затёрли бы друг друга. */
function asGM(op, ...args) {
  if (isActiveGM()) return GM_OPS[op](...args);
  game.socket.emit(SOCKET_EVENT, { type: "hrGM", op, args }, { recipients: [game.users.activeGM?.id] });
}
function openBets() {
  if (["racing", "betting"].includes(getState().phase)) return;
  ui.notifications.info(T("Notif.Odds"));
  asGM("open");
}

/** Ставку и отмену проводит только главный ГМ; false — проводить некому. */
function placeBet(bet) {
  if (isActiveGM()) gmPlaceBet(game.user.id, bet);
  else if (game.users.activeGM) emit({ type: "hrBet", bet });
  else { ui.notifications.warn(T("Notif.NoGM")); return false; }
  return true;
}
function cancelBet(id) {
  if (isActiveGM()) gmCancelBet(game.user.id, id);
  else if (game.users.activeGM) emit({ type: "hrCancelBet", id });
  else ui.notifications.warn(T("Notif.NoGM"));
}

const gmPlaceBet = oneByOne(async (userId, bet) => {
  const s = getState();
  if (s.phase !== "betting" || !bet) return;
  const type = ["win", "place", "pair"].includes(bet.type) ? bet.type : null;
  const n = s.horses.length;
  const pick = (Array.isArray(bet.pick) ? bet.pick : []).map(Number);
  const amt = Number(bet.amt);
  if (!type || !Number.isSafeInteger(amt) || amt < 1) return;
  if (pick.length !== (type === "pair" ? 2 : 1) || pick.some((i) => !Number.isInteger(i) || i < 0 || i >= n)) return;
  if (type === "pair" && pick[0] === pick[1]) return;
  const bal = getBalances();
  const isGM = game.users.get(userId)?.isGM;
  if (!isGM) {
    if (!(bal[userId] >= amt)) return;
    bal[userId] -= amt;
  }
  s.bets.push({ id: foundry.utils.randomID(), uid: userId, type, pick, amt, k: betOdds(s, type, pick) });
  await saveBoth(s, bal);
});

const gmCancelBet = oneByOne(async (userId, id) => {
  const s = getState();
  if (s.phase !== "betting") return;
  const i = s.bets.findIndex((b) => b.id === id && b.uid === userId);
  if (i < 0) return;
  const [b] = s.bets.splice(i, 1);
  const bal = getBalances();
  if (!game.users.get(userId)?.isGM) bal[userId] = (bal[userId] || 0) + b.amt;
  await saveBoth(s, bal);
});

const gmOpenBets = oneByOne(async () => {
  const s = getState();
  if (s.phase === "racing" || s.phase === "betting") return;   // второй клик стёр бы уже принятые ставки
  if (s.phase === "results") s.raceNo += 1;
  const odds = await RaceSim.odds(s.horses);
  Object.assign(s, { phase: "betting", bets: [], result: null, seed: null, boost: null, odds });
  delete s.field;
  await saveState(s);
  ChatMessage.create({ content: T("Chat.BetsOpen", { n: s.raceNo }) });
});

const gmCancelRace = oneByOne(async () => {
  const s = getState();
  if (s.phase !== "betting") return;
  const bal = getBalances();
  for (const b of s.bets) if (!game.users.get(b.uid)?.isGM) bal[b.uid] = (bal[b.uid] || 0) + b.amt;
  s.bets = []; s.phase = "setup"; s.odds = null;
  await saveBoth(s, bal);
  ChatMessage.create({ content: T("Chat.BetsCancelled") });
});

/** forced — номер лошади, которую мастер назначил победителем, или -1. */
const gmStart = oneByOne(async (forced) => {
  const s = getState();
  if (s.phase !== "betting") return;
  let seed = randomSeed(), boost = null;
  if (s.horses[forced]) ({ seed, boost = null } = await RaceSim.forceWinner(s.horses, forced, seed));
  const race = RaceSim.simulate(s.horses, seed, { boost });
  // field — снимок лошадей на старте: форма и конюшня потом меняются, а повтор забега должен совпадать
  Object.assign(s, { phase: "racing", seed, boost, field: foundry.utils.deepClone(s.horses), startedAt: game.time.serverTime, T: race.T, order: race.order });
  await saveState(s);      // onChange поставит таймер на подведение итогов
});

/** Скорость ×2: меняется на ходу, для всех, и остаётся на следующие забеги. */
const gmSetFast = oneByOne(async (on) => {
  const s = getState(), t = raceTime(s);
  if (s.phase !== "racing" || t >= s.T || !!s.fast === !!on) return;
  s.fast = !!on;
  s.startedAt = game.time.serverTime - t / rateOf(s) * 1000;
  await saveState(s);      // onChange передвинет и таймер итогов
});

let resolveTimer = null;
function scheduleResolve() {
  clearTimeout(resolveTimer);
  const s = getState();
  if (s.phase !== "racing") return;
  // Часы сервера идут от запуска мира: после перезапуска старт «в будущем» — забег давно кончился
  const t = raceTime(s);
  const wait = t < -10 ? 0 : Math.max(0, (s.T - t) / rateOf(s) * 1000 + 800);
  resolveTimer = setTimeout(gmResolve, wait);
}

const gmResolve = oneByOne(async () => {
  if (!isActiveGM()) return;
  const s = getState();
  if (s.phase !== "racing") return;
  const order = s.order ?? RaceSim.simulate(s.field, s.seed, { boost: s.boost }).order;
  const bal = getBalances(), pays = [];
  for (const b of s.bets) {
    const win = betWins(b, order) ? Math.floor(b.amt * b.k) : 0;
    if (win && !game.users.get(b.uid)?.isGM) bal[b.uid] = (bal[b.uid] || 0) + win;
    pays.push({ ...b, win });
  }
  order.forEach((h, place) => {
    const hr = s.horses.find((x) => x.id === s.field[h]?.id); if (!hr) return;
    hr.form = [place + 1, ...(hr.form || [])].slice(0, 5);
  });
  s.phase = "results"; s.result = { order, pays };
  await saveBoth(s, bal);
  const cur = currencyName();
  const name = (i) => `№${i + 1} ${esc(s.field[i].name)}`;
  const won = pays.filter((p) => p.win);
  let msg = T("Chat.Winner", { name: name(order[0]) }) + "<br>" + T("Chat.Podium", { second: name(order[1]), third: name(order[2]) });
  msg += "<br><br>" + (won.length
    ? T("Chat.Payouts") + "<br>" + won.map((p) => `• ${esc(game.users.get(p.uid)?.name ?? "?")}: <b>${p.win} ${esc(cur)}</b>`).join("<br>")
    : T("Chat.NoWinners"));
  ChatMessage.create({ content: msg });
});

const gmSaveStable = oneByOne(async (horses) => {
  const s = getState();
  if (s.phase === "racing" || s.phase === "betting") return;
  s.horses = horses; s.odds = null;
  await saveState(s);
});

const gmAddMoney = oneByOne(async (ids, amt, all) => {
  const bal = getBalances();
  for (const id of ids) bal[id] = (bal[id] || 0) + amt;
  await saveBalances(bal);
  const target = all ? T("Chat.AllPlayers") : esc(game.users.get(ids[0])?.name ?? "");
  ChatMessage.create({ content: T("Chat.Given", { amount: amt, currency: esc(currencyName()), target }) });
});

const GM_OPS = { open: gmOpenBets, cancel: gmCancelRace, start: gmStart, fast: gmSetFast, stable: gmSaveStable, money: gmAddMoney };

async function gmGive() {
  const players = game.users.filter((u) => !u.isGM);
  const content = `<div class="hr2-give">
    <label>${T("Give.Player")}<select name="who"><option value="all">${T("Give.AllPlayers")}</option>
    ${players.map((u) => `<option value="${u.id}">${esc(u.name)}</option>`).join("")}</select></label>
    <label>${T("Give.Amount")}<input name="amt" type="number" min="1" value="100"></label></div>`;
  const res = await DialogV2.wait({
    window: { title: T("Give.Title") }, content, rejectClose: false,
    buttons: [{ action: "ok", label: T("Give.Confirm"), icon: "fa-solid fa-coins", default: true,
      callback: (_e, btn) => ({ who: btn.form.elements.who.value, amt: parseInt(btn.form.elements.amt.value) || 0 }) },
    { action: "no", label: T("Give.Cancel") }]
  });
  if (!res || typeof res !== "object" || res.amt < 1) return;
  const all = res.who === "all";
  asGM("money", all ? players.map((u) => u.id) : [res.who], res.amt, all);
}

function openApp() {
  const app = HorseRacingApp.instance;
  if (app?.minimized) app.maximize();
  else if (app?.rendered) app.bringToFront();
  else (app ?? new HorseRacingApp()).render({ force: true });
}

// ─────────────────────────────────────────────
// спрайты: шёлк красится умножением по маске
// ─────────────────────────────────────────────
// Листы держим распакованными растрами. Обычные картинки браузер распаковывает сам и
// складывает в свой кэш, а листы после финиша (по 24 МБ) туда не помещаются: каждый кадр
// лошади стоил бы новой распаковки. Растры закрываем сами, как только они не нужны.
const bitmaps = new Map();
function loadImg(name) {
  if (!bitmaps.has(name)) {
    const p = fetch(`${ASSETS}/${name}.webp`)
      .then((r) => { if (!r.ok) throw new Error(`${name}: ${r.status}`); return r.blob(); })
      .then((b) => createImageBitmap(b));
    bitmaps.set(name, p);
    p.catch(() => { if (bitmaps.get(name) === p) bitmaps.delete(name); });   // в следующий раз попробуем ещё
  }
  return bitmaps.get(name);
}
/** Освободить листы, кроме подходящих под keep. */
function dropSheets(keep) {
  for (const [name, p] of bitmaps) {
    if (keep?.(name)) continue;
    bitmaps.delete(name); p.then((b) => b.close(), () => {});
  }
}
const isPost = (name) => name.includes("-post-");
/** Пара картинок листа: [маска шёлка, лошадь]. Не загрузились — null, забег идёт без них. */
function sheet(view, coat, post = false) {
  const p = post ? `${view}-post` : view;
  return Promise.all([loadImg(`${p}-mask`), loadImg(`${p}-${COATS[coat] ? coat : "bay"}`)])
    .catch((e) => { console.warn("burn-gambling | скачки: нет картинки", e.message); return null; });
}
// Шёлк красим покадрово: перекрашенный целиком лист на каждую лошадь занял бы сотни мегабайт.
// Весь холст g принадлежит одной лошади; пиксели вне неё стирает destination-in.
const tint = new OffscreenCanvas(1, 1), tintG = tint.getContext("2d");
function drawTinted(g, imgs, silk, sx, sy, w, h, dx, dy, dw, dh) {
  g.clearRect(0, 0, g.canvas.width, g.canvas.height);
  const [mask, base] = imgs ?? [];
  if (!mask?.width || !base.width) return;   // у закрытого растра ширина 0
  if (tint.width < w || tint.height < h) { tint.width = Math.max(tint.width, w); tint.height = Math.max(tint.height, h); }
  tintG.globalCompositeOperation = "copy"; tintG.drawImage(mask, sx, sy, w, h, 0, 0, w, h);
  tintG.globalCompositeOperation = "source-in"; tintG.fillStyle = silk; tintG.fillRect(0, 0, w, h);
  g.drawImage(base, sx, sy, w, h, dx, dy, dw, dh);
  g.globalCompositeOperation = "multiply"; g.drawImage(tint, 0, 0, w, h, dx, dy, dw, dh);
  g.globalCompositeOperation = "destination-in"; g.drawImage(base, sx, sy, w, h, dx, dy, dw, dh);
  g.globalCompositeOperation = "source-over";
}
/** Лошадь на холсте забега: рисуется заново, только когда сменился кадр. */
function drawHorse(o, view, horse, { run, post }, gait, phase, kind, galY) {
  const pf = postFrame(gait, phase, kind), [SW, SH] = SHEET[view];
  const frame = pf ? (pf[0] + 1) * 100 + pf[1] : Math.floor(phase * FRAMES) % FRAMES;
  if (o.frame === frame || !(pf ? post : run)) return;
  o.frame = frame;
  if (pf) drawTinted(o.g, post, horse.silk, pf[1] * POST[view][0], pf[0] * POST[view][1], ...POST[view], 0, 0, o.c.width, o.c.height);
  else drawTinted(o.g, run, horse.silk, frame * SW, 0, SW, SH, 0, galY, SW, SH);
}
// Стили и текст трогаем, только если они изменились: лишняя запись — лишняя вёрстка кадра
const px = (v) => `${v.toFixed(2)}px`;
const put = (e, key, v) => { const c = (e._put ??= {}); if (c[key] !== v) { c[key] = v; e.style[key] = v; } };
const say = (e, v) => { if (e._say !== v) { e._say = v; e.textContent = v; } };

// походка из симуляции → [ряд листа post, кадр]; null — галоп из обычного листа
function postFrame(g, q, kind) {
  if (g === 1) return [0, Math.min(7, Math.floor(q * 8))];
  if (g === 2) return [1, Math.floor(q * 12) % 12];
  if (g === 3) return [2, Math.min(5, Math.floor(q * 6))];
  if (g === 4) {
    if (kind === "win") return q < 0.4 ? [5, Math.floor(q / 0.4 * 4)] : [6, Math.floor((q - 0.4) / IDLE_S * 12) % 12];
    return [kind === "low" ? 4 : 3, Math.floor(q / IDLE_S * 12) % 12];
  }
  return null;
}
const lum = (c) => { const n = parseInt(String(c).slice(1), 16) || 0; return ((n >> 16) * 0.3 + ((n >> 8) & 255) * 0.59 + (n & 255) * 0.11) / 255; };
function chip(h, i, cls = "") {
  const light = lum(h.silk) > 0.7 ? "color:#222;text-shadow:none" : "";
  return `<span class="hr2-num ${cls}" style="background:${esc(h.silk)};${light}">${i + 1}</span>`;
}

// ─────────────────────────────────────────────
// трасса сверху: овал в метрах, мир 64×44 м
// ─────────────────────────────────────────────
const CX = 13.2, R0 = 8.4, LW = 0.66, FX = 6, WW = 64, WH = 44, ZM = 40;
const PC = 4 * CX + 2 * Math.PI * R0;
const KM = 1.5 * PC / RaceSim.LEN;
const U_START = CX + FX - 1.5 * PC;
function onTrackM(u, lane) {
  u = ((u % PC) + PC) % PC; const r = R0 + Math.min(lane, 8.3) * LW; let x, y, a;
  if (u < 2 * CX) { x = -CX + u; y = r; a = 0; }
  else if ((u -= 2 * CX) < Math.PI * R0) { const t = Math.PI / 2 - u / R0; x = CX + r * Math.cos(t); y = r * Math.sin(t); a = t - Math.PI / 2; }
  else if ((u -= Math.PI * R0) < 2 * CX) { x = CX - u; y = -r; a = Math.PI; }
  else { u -= 2 * CX; const t = -Math.PI / 2 - u / R0; x = -CX + r * Math.cos(t); y = r * Math.sin(t); a = t - Math.PI / 2; }
  return { x, y, a: -a };
}

const STAGE_W = 1344, STAGE_H = 896;
const el = (t, cls, html) => { const e = document.createElement(t); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };

// ─────────────────────────────────────────────
// окно
// ─────────────────────────────────────────────
class HorseRacingApp extends ApplicationV2 {
  static instance = null;
  static DEFAULT_OPTIONS = {
    id: "horse-racing-app",
    classes: ["hr2-window"],
    window: { title: "HORSERACING.WindowTitle", icon: "fa-solid fa-horse-head", resizable: true },
    position: { width: 1120, height: 780 }
  };

  constructor(...a) { super(...a); HorseRacingApp.instance = this; }

  slip = { type: "win", pick: [], amt: 50 };
  forced = -1;            // кого мастер назначил победителем: переживает перерисовку кассы
  betsBefore = null;      // сколько моих ставок было, когда я отправил ещё одну
  buildToken = 0;

  async _renderHTML() { return el("div", "hr2-fit"); }
  _replaceHTML(result, content) {
    if (!this.fit) {
      content.replaceChildren(result); this.fit = result;
      this.stage = el("div", "hr2 hr2-stage"); result.append(this.stage);
      this.ro = new ResizeObserver(() => this.#scale()); this.ro.observe(content);
    }
    this.refresh(true);
  }
  #scale() {
    const c = this.fit?.parentElement; if (!c || !this.stage) return;
    const k = Math.min(c.clientWidth / STAGE_W, c.clientHeight / STAGE_H);
    this.stage.style.transform = `scale(${k})`;
    this.fit.style.width = STAGE_W * k + "px"; this.fit.style.height = STAGE_H * k + "px";
  }

  async close(o) {
    this.#stopRace(); this.ro?.disconnect(); clearTimeout(this.betTimer);
    if (HorseRacingApp.instance === this) { HorseRacingApp.instance = null; dropSheets(); }
    return super.close(o);
  }

  showBalance() {
    const b = this.stage?.querySelector(".hr2-bal b");
    if (b) b.textContent = `${game.user.isGM ? "∞" : getBalances()[game.user.id] || 0} ${currencyName()}`;
  }

  /** Перерисовать по состоянию: касса или забег. */
  refresh(force = false) {
    if (!this.stage) return;
    const s = getState();
    this.rs = s;
    if (s.phase === "racing" || s.phase === "results") {
      this.forced = -1;                 // назначен на один забег
      const key = `${s.seed}|${game.settings.get(MODULE_ID, "raceView")}`;
      if (this.raceKey !== key || force) this.#buildRace(s);   // выплаты к идущему забегу добавит #finale
      else this.#setRate(rateOf(s));
    } else {
      this.#stopRace();
      if (this.race) dropSheets((n) => n.startsWith("side-") && !isPost(n));   // для портретов
      this.race = this.hud = this.raceKey = null;
      this.#buildDesk(s);
    }
    this.#scale();
  }

  // ── касса ──────────────────────────────────
  #buildDesk(s) {
    const isGM = game.user.isGM, cur = esc(currencyName());
    const open = s.phase === "betting";
    if (!open) this.forced = -1;
    const O = s.odds;
    const bar = (v, c) => `<div class="hr2-bar ${c}">${Array.from({ length: 10 }, (_, k) => `<i class="${k < v ? "on" : ""}"></i>`).join("")}</div>`;
    const sl = this.slip;
    if (sl.pick.some((i) => i >= s.horses.length)) sl.pick = [];
    const rows = s.horses.map((h, i) => {
      const onW = sl.type === "win" && sl.pick[0] === i, onP = sl.type === "place" && sl.pick[0] === i;
      return `<div class="hr2-hr ${sl.pick.includes(i) ? "sel" : ""}">${chip(h, i)}<canvas class="hr2-pic" width="236" height="168" data-i="${i}"></canvas>
      <div class="hr2-nm"><b>${esc(h.name)}</b><span class="hr2-tag">${T("Style." + h.style)}</span><span class="hr2-coat">${T("Coat." + h.coat)}</span></div>
      ${bar(h.speed, "")}${bar(h.stamina, "st")}
      <div class="hr2-form">${(h.form || []).length ? h.form.map((p) => `<i class="p${p}">${p}</i>`).join("") : `<span class="hr2-dim">${T("Desk.NoForm")}</span>`}</div>
      <button type="button" class="hr2-odd ${onW ? "on" : ""}" data-bet="win" data-i="${i}" ${open ? "" : "disabled"}><b>${O ? "×" + O.win[i] : "—"}</b></button>
      <button type="button" class="hr2-odd ${onP ? "on" : ""}" data-bet="place" data-i="${i}" ${open ? "" : "disabled"}><b>${O ? "×" + O.place[i] : "—"}</b><small>${T("Desk.PlaceHint")}</small></button></div>`;
    }).join("");

    const mine = s.bets.filter((b) => b.uid === game.user.id);
    const betLine = (b, cancel) => `<div>${b.pick.map((p) => chip(s.horses[p], p, "sm")).join("")}<span>${T("Bet." + b.type)} · ${b.amt} ${cur}</span><span class="r">×${b.k}</span>${cancel ? `<a class="hr2-x" data-cancel="${b.id}" data-tooltip="${T("Desk.CancelBet")}"><i class="fa-solid fa-xmark"></i></a>` : ""}</div>`;
    const k = open && sl.pick.length === (sl.type === "pair" ? 2 : 1) ? betOdds(s, sl.type, sl.pick) : 0;
    const slots = (sl.type === "pair" ? [0, 1] : [0]).map((n) => {
      const i = sl.pick[n];
      return i == null ? `<div class="hr2-slot">${T(sl.type === "pair" ? (n ? "Desk.Second" : "Desk.First") : "Desk.PickHorse")}</div>`
        : `<div class="hr2-slot full">${chip(s.horses[i], i)}<div><small>${sl.type === "pair" ? T(n ? "Desk.Second" : "Desk.First") : T("Bet." + sl.type)}</small>${esc(s.horses[i].name)}</div></div>`;
    }).join("");

    // кто сколько поставил — видно всем
    const byUser = {};
    for (const b of s.bets) { const u = (byUser[b.uid] ??= { n: 0, amt: 0 }); u.n++; u.amt += b.amt; }
    const total = s.bets.reduce((a, b) => a + b.amt, 0);
    const who = Object.entries(byUser).map(([uid, v]) => `<div><span>${esc(game.users.get(uid)?.name ?? "?")}</span><b>${T("Desk.BetsN", { n: v.n })} · ${v.amt} ${cur}</b></div>`).join("")
      + `<div class="sum"><span>${T("Desk.Total")}</span><b>${total} ${cur}</b></div>`;

    const gm = isGM ? `<div class="hr2-panel hr2-gm"><h3>${T("GM.Title")} <span>${T("GM.OnlyYou")}</span></h3><div class="hr2-body">
      <div><label>${T("GM.Winner")}</label><select name="forced" ${open ? "" : "disabled"}><option value="-1">${T("GM.Random")}</option>${s.horses.map((h, i) => `<option value="${i}" ${i === this.forced ? "selected" : ""}>№${i + 1} ${esc(h.name)}</option>`).join("")}</select></div>
      <div><button type="button" data-act="stable" ${open ? `disabled data-tooltip="${T("GM.StableLocked")}"` : ""}><i class="fa-solid fa-horse"></i>${T("GM.Stable")}</button><button type="button" data-act="give"><i class="fa-solid fa-hand-holding-dollar"></i>${T("GM.Give")}</button></div>
      <div class="hr2-who">${who}</div>
      ${open
        ? `<div><button type="button" data-act="cancel"><i class="fa-solid fa-rotate-left"></i>${T("GM.CancelRace")}</button><button type="button" class="g big" data-act="start"><i class="fa-solid fa-flag-checkered"></i>${T("GM.Start")}</button></div>`
        : `<div><button type="button" data-act="openall"><i class="fa-solid fa-users"></i>${T("GM.OpenAll")}</button><button type="button" class="g big" data-act="open"><i class="fa-solid fa-coins"></i>${T("GM.OpenBets")}</button></div>`}
    </div></div>`
      : `<div class="hr2-panel hr2-gm"><h3>${T("Desk.Pool")}</h3><div class="hr2-body"><div class="hr2-who">${who}</div></div></div>`;

    const typing = this.stage.querySelector("input[name=amt]:focus"), caret = typing && [typing.selectionStart, typing.selectionEnd];
    const scrolled = [".hr2-list", ".hr2-mylist", ".hr2-who"].map((q) => [q, this.stage.querySelector(q)?.scrollTop]);
    this.stage.innerHTML = `<div class="hr2-bg"></div>
      <div class="hr2-title">${T("Desk.RaceN", { n: s.raceNo })} <small>${open ? `<b>●</b> ${T("Desk.Open")}` : `<span class="hr2-dim">●</span> ${T("Desk.Closed")}`} · ${T("Desk.Horses", { n: s.horses.length })}</small></div>
      <div class="hr2-bal">${T("Balance")} <b></b></div>
      <div class="hr2-panel hr2-list"><h3>${T("Desk.Runners")} <span>${open ? T("Desk.ClickOdds") : T("Desk.WaitOpen")}</span></h3>
        <div class="hr2-hd"><span>№</span><span></span><span>${T("Desk.Horse")}</span><span>${T("Desk.Speed")}</span><span>${T("Desk.Stamina")}</span><span>${T("Desk.Form")}</span><span>${T("Bet.win")}</span><span>${T("Bet.place")}</span></div>${rows}</div>
      <div class="hr2-panel hr2-slip"><h3>${T("Desk.Slip")}</h3>
        <div class="hr2-tabs">${["win", "place", "pair"].map((t) => `<button type="button" class="${sl.type === t ? "on" : ""}" data-tab="${t}">${T("Bet." + t)}</button>`).join("")}</div>
        <div class="hr2-body"><div class="hr2-dim hr2-rule">${T("Rule." + sl.type)}</div>
        <div class="hr2-pick">${slots}</div>
        <div class="hr2-chips">${[10, 50, 100, 500].map((v) => `<button type="button" data-amt="${v}">${v}</button>`).join("")}</div>
        <input type="text" inputmode="numeric" name="amt" value="${sl.amt}">
        <div class="hr2-calc"><span>${T("Desk.Odds")} <b>${k ? "×" + k : "—"}</b></span><span>${T("Desk.Payout")} <b class="pay"></b></span></div>
        <button type="button" class="g big" data-act="bet"><i class="fa-solid fa-coins"></i>${T("Desk.Place")}</button>
        <div class="hr2-sub">${T("Desk.MyBets")}</div>
        <div class="hr2-mylist">${mine.length ? mine.map((b) => betLine(b, open)).join("") : `<span class="hr2-dim">${T("Desk.NoBets")}</span>`}</div>
      </div></div>${gm}`;

    for (const [q, top] of scrolled) if (top) this.stage.querySelector(q).scrollTop = top;
    this.showBalance();
    this.#bindDesk(s, k);
    if (caret) { const inp = this.stage.querySelector("input[name=amt]"); inp.focus(); inp.setSelectionRange(...caret); }
    this.#keepStable(!open);
    this.#portraits(this.stage.querySelectorAll("canvas.hr2-pic"), s.horses, [3 * SHEET.side[0] + 40, 30, 336, 240]);

    // ставку подтверждает только её появление в общем списке
    if (this.betsBefore != null && mine.length > this.betsBefore) ui.notifications.info(T("Notif.BetAccepted"));
    if (!open || mine.length > this.betsBefore) this.betsBefore = null;
    // картинки забега подгружаем, пока идут ставки: иначе старт пройдёт в пустом окне
    if (open) {
      const view = game.settings.get(MODULE_ID, "raceView");
      for (const h of s.horses) sheet(view, h.coat);
    }
  }

  /** Портреты: один кадр бокового листа. */
  #portraits(canvases, horses, crop) {
    for (const c of canvases) {
      const h = horses[+c.dataset.i]; if (!h) continue;
      sheet("side", h.coat).then((imgs) => { if (c.isConnected) drawTinted(c.getContext("2d"), imgs, h.silk, ...crop, 0, 0, c.width, c.height); });
    }
  }

  /** k — коэффициент собранной ставки, 0 — ещё не собрана. */
  #bindDesk(s, k) {
    const st = this.stage, sl = this.slip;
    const redraw = () => this.#buildDesk(getState());
    st.querySelectorAll("[data-tab]").forEach((b) => b.addEventListener("click", () => { sl.type = b.dataset.tab; sl.pick = []; redraw(); }));
    st.querySelectorAll(".hr2-odd").forEach((b) => b.addEventListener("click", () => {
      const i = +b.dataset.i, t = b.dataset.bet;
      if (sl.type === "pair") {
        if (sl.pick.includes(i)) sl.pick = sl.pick.filter((x) => x !== i);
        else sl.pick = sl.pick.length >= 2 ? [sl.pick[1], i] : [...sl.pick, i];
      } else { sl.type = t; sl.pick = [i]; }
      redraw();
    }));
    // сумма: от неё зависят только выплата, кнопка и подсветка фишек
    const inp = st.querySelector("input[name=amt]"), pay = st.querySelector(".hr2-calc .pay"), go = st.querySelector("[data-act=bet]");
    const amount = (v) => {
      sl.amt = v;
      pay.textContent = k ? `${Math.floor(v * k)} ${currencyName()}` : "—";
      go.disabled = !(k && v > 0);
      st.querySelectorAll("[data-amt]").forEach((b) => b.classList.toggle("on", +b.dataset.amt === v));
    };
    amount(sl.amt);
    inp.addEventListener("input", () => amount(Math.max(0, parseInt(inp.value) || 0)));
    st.querySelectorAll("[data-amt]").forEach((b) => b.addEventListener("click", () => { inp.value = b.dataset.amt; amount(+b.dataset.amt); }));
    st.querySelectorAll("[data-cancel]").forEach((a) => a.addEventListener("click", () => cancelBet(a.dataset.cancel)));
    const act = (name, fn) => st.querySelector(`[data-act=${name}]`)?.addEventListener("click", fn);
    act("bet", () => {
      const bet = { type: sl.type, pick: [...sl.pick], amt: sl.amt };
      if (!game.user.isGM && (getBalances()[game.user.id] || 0) < bet.amt) return ui.notifications.warn(T("Notif.NotEnough"));
      if (!placeBet(bet)) return;
      this.betsBefore = s.bets.filter((b) => b.uid === game.user.id).length;
      sl.pick = []; redraw();
      clearTimeout(this.betTimer);      // ГМ мог в эту минуту перезагружать страницу
      this.betTimer = setTimeout(() => { if (this.betsBefore == null) return; this.betsBefore = null; ui.notifications.warn(T("Notif.BetLost")); }, 6000);
    });
    act("open", openBets);
    act("openall", () => emit({ type: "openApp" }));
    act("cancel", () => asGM("cancel"));
    act("give", gmGive);
    act("stable", () => this.#stable(s));
    st.querySelector("select[name=forced]")?.addEventListener("change", (e) => { this.forced = +e.target.value; });
    act("start", () => asGM("start", this.forced));
  }

  // ── конюшня мастера ─────────────────────────
  #stable(s) {
    let horses = foundry.utils.deepClone(s.horses);
    const shade = el("div", "hr2-shade"), box = el("div", "hr2-panel hr2-stable");
    this.stableEls?.forEach((e) => e.remove());
    this.stableEls = [shade, box];
    this.stage.append(shade, box);
    const close = () => { shade.remove(); box.remove(); this.stableEls = null; };
    const draw = () => {
      box.innerHTML = `<h3>${T("Stable.Title")} <span>${T("Stable.Sub")}</span></h3>
      <div class="hr2-st-h"><span>№</span><span>${T("Stable.Silk")}</span><span>${T("Stable.Name")}</span><span>${T("Stable.Coat")}</span><span>${T("Desk.Speed")}</span><span>${T("Desk.Stamina")}</span><span>${T("Stable.Style")}</span><span></span></div>
      ${horses.map((h, i) => `<div class="hr2-st-r" data-i="${i}">${chip(h, i)}<input type="color" name="silk" value="${esc(h.silk)}"><input type="text" name="name" value="${esc(h.name)}" maxlength="24">
        <div class="hr2-coats">${Object.entries(COATS).map(([c, col]) => `<i class="${c === h.coat ? "on" : ""}" data-coat="${c}" style="background:${col}" data-tooltip="${T("Coat." + c)}"></i>`).join("")}</div>
        <div class="hr2-rng"><input type="range" name="speed" min="1" max="10" value="${h.speed}"><b>${h.speed}</b></div>
        <div class="hr2-rng"><input type="range" name="stamina" min="1" max="10" value="${h.stamina}"><b>${h.stamina}</b></div>
        <select name="style">${STYLES.map((k) => `<option value="${k}" ${k === h.style ? "selected" : ""}>${T("Style." + k)}</option>`).join("")}</select>
        <a class="hr2-x" data-del="${i}" ${horses.length <= 4 ? "hidden" : ""}><i class="fa-solid fa-xmark"></i></a></div>`).join("")}
      <div class="hr2-st-f"><span class="hr2-hint">${T("Stable.Hint")}</span>
        <button type="button" data-st="add" ${horses.length >= 8 ? "disabled" : ""}><i class="fa-solid fa-plus"></i>${T("Stable.Add")}</button>
        <button type="button" data-st="rand"><i class="fa-solid fa-dice"></i>${T("Stable.Random")}</button>
        <button type="button" data-st="close">${T("Give.Cancel")}</button>
        <button type="button" class="g" data-st="save"><i class="fa-solid fa-floppy-disk"></i>${T("Stable.Save")}</button></div>`;
      box.querySelectorAll(".hr2-st-r").forEach((r) => {
        const h = horses[+r.dataset.i];
        r.querySelector("[name=silk]").addEventListener("input", (e) => { h.silk = e.target.value; r.querySelector(".hr2-num").style.background = h.silk; });
        r.querySelector("[name=name]").addEventListener("change", (e) => { h.name = e.target.value.trim() || h.name; });
        r.querySelector("[name=style]").addEventListener("change", (e) => { h.style = e.target.value; });
        for (const k of ["speed", "stamina"]) r.querySelector(`[name=${k}]`).addEventListener("input", (e) => { h[k] = +e.target.value; e.target.nextElementSibling.textContent = h[k]; });
        r.querySelectorAll("[data-coat]").forEach((c) => c.addEventListener("click", () => { h.coat = c.dataset.coat; draw(); }));
        r.querySelector("[data-del]")?.addEventListener("click", () => { horses.splice(+r.dataset.i, 1); draw(); });
      });
      const b = (n, fn) => box.querySelector(`[data-st=${n}]`)?.addEventListener("click", fn);
      b("add", () => {
        const used = new Set(horses.map((h) => h.silk));
        const pool = defaultStable(8).filter((d) => !horses.some((h) => h.name === d.name));
        const d = pool[0] ?? defaultStable(8)[horses.length];
        horses.push({ ...d, id: foundry.utils.randomID(), silk: SILKS.find((c) => !used.has(c)) ?? d.silk, form: [] }); draw();
      });
      b("rand", () => {
        const r = () => 1 + randomInt(10);
        horses = horses.map((h) => ({ ...h, speed: r(), stamina: r(), style: STYLES[randomInt(STYLES.length)], coat: Object.keys(COATS)[randomInt(Object.keys(COATS).length)] })); draw();
      });
      b("close", close);
      b("save", async () => { close(); await asGM("stable", horses); });
    };
    draw();
  }

  /** Открытый редактор конюшни переживает перерисовку, а с началом ставок закрывается. */
  #keepStable(allowed) {
    if (!this.stableEls) return;
    if (allowed) this.stage.append(...this.stableEls); else this.stableEls = null;
  }

  // ── забег ──────────────────────────────────
  #stopRace() { cancelAnimationFrame(this.raf); this.raf = null; this.buildToken++; }

  async #buildRace(s) {
    this.#stopRace();
    const view = game.settings.get(MODULE_ID, "raceView");
    this.raceKey = `${s.seed}|${view}`;
    const race = RaceSim.simulate(s.field, s.seed, { boost: s.boost });
    const H = s.field, token = this.buildToken;
    // время забега — от старта у мастера по часам сервера; на стыке прощаем пару секунд,
    // чтобы старт не пропал, а при смене вида забег продолжается с того же места
    const rate = rateOf(s);
    if (this.race?.seed === s.seed) this.#setRate(rate);
    else {
      let t = raceTime(s);
      if (s.phase === "results") t = Math.max(t, race.T + 2 * rate);
      else if (t < 3) t = 0;
      this.race = { race, seed: s.seed, rate, t0: performance.now() - t / rate * 1000 };
    }
    this.hud = null;

    const stage = this.stage; stage.innerHTML = "";
    this.#keepStable(s.phase === "results");
    dropSheets((n) => n.startsWith(`${view}-`) || (n.startsWith("side-") && !isPost(n)));   // сменили вид — чужие листы долой
    const sheets = await Promise.all(H.map(async (h) => ({ run: await sheet(view, h.coat), post: null })));
    if (token !== this.buildToken) return;     // пока грузились картинки, пришло новое состояние
    H.forEach((h, i) => sheet(view, h.coat, true).then((p) => { sheets[i].post = p; }));   // нужны только к финишу

    const frameAt = (t) => {
      const k = t / race.dt, i = Math.min(Math.floor(k), race.frames.length - 1), j = Math.min(i + 1, race.frames.length - 1), f = Math.max(0, k - i);
      const over = Math.max(0, t - (race.frames.length - 1) * race.dt);   // после конца записи стоящие дышат дальше
      return {
        s: race.frames[i].map((v, h) => v + (race.frames[j][h] - v) * f), l: race.lanes[i].map((v, h) => v + (race.lanes[j][h] - v) * f),
        g: race.gaits[i], q: race.phases[i].map((v, h) => race.gaits[j][h] === race.gaits[i][h] ? v + (race.phases[j][h] - v) * f + (race.gaits[i][h] === 4 ? over : 0) : v),
      };
    };
    const NM = (i) => `№${(i ?? 0) + 1} ${H[i ?? 0].name}`;
    const commentary = (t) => {
      let last = T("Say.Ready");
      for (const e of race.events) { if (e.t > t) break; last = T("Say." + e.k, { h: NM(e.h) }); }
      return last;
    };

    // HUD
    const hud = el("div", "hr2-hud");
    const badge = el("div", "hr2-badge", `<b>${T("Desk.RaceN", { n: s.raceNo })}</b><span></span>`);
    const top = el("div", "hr2-top", `<div class="hr2-say"></div>`);
    const myBets = s.bets.filter((b) => b.uid === game.user.id);
    const cur = esc(currencyName());
    const mine = el("div", "hr2-mine", `<div class="hd">${T("Race.YourBets")}</div>` + (myBets.length
      ? myBets.map((b) => `<div data-id="${b.id}">${b.pick.map((p) => chip(H[p], p, "sm")).join("")}<span>${T("Bet." + b.type)} · ${b.amt} ${cur}</span><span class="res"></span></div>`).join("")
      : `<div class="hr2-dim">${T("Desk.NoBets")}</div>`));
    const tools = el("div", "hr2-tools", `<button type="button" class="${view === "top" ? "on" : ""}" data-view="top"><i class="fa-solid fa-map"></i>${T("Race.Top")}</button><button type="button" class="${view === "side" ? "on" : ""}" data-view="side"><i class="fa-solid fa-video"></i>${T("Race.Side")}</button>`
      + (game.user.isGM && s.phase === "racing" ? `<button type="button" class="${s.fast ? "on" : ""}" data-act="fast" data-tooltip="${T("GM.FastHint")}"><i class="fa-solid fa-forward"></i>×2</button>` : ""));
    const fast = tools.querySelector("[data-act=fast]");
    fast?.addEventListener("click", () => asGM("fast", !this.rs.fast));
    tools.querySelectorAll("[data-view]").forEach((b) => b.addEventListener("click", async () => { await game.settings.set(MODULE_ID, "raceView", b.dataset.view); this.refresh(); }));
    const B = el("div", "hr2-board", `<h3>${T("Race.Positions")} <span></span></h3>`);
    const rows = H.map((h, i) => { const r = el("div", "row" + (myBets.some((b) => b.pick.includes(i)) ? " me" : ""), `<span class="pl"></span>${chip(h, i)}<b>${esc(h.name)}</b><span class="gap"></span>`); B.append(r); return r; });
    hud.append(badge, top, mine, tools, B);
    const cells = rows.map((r) => ({ pl: r.querySelector(".pl"), gap: r.querySelector(".gap") }));
    const lapEl = B.querySelector("h3 span"), leftEl = badge.querySelector("span"), sayEl = top.querySelector(".hr2-say");
    this.hud = { hud, top, mine, fast, banner: false, done: false };
    let boardAt = -Infinity;
    /** Таблица мест, круг, комментатор: десяти раз в секунду достаточно. */
    const updHud = (sv, t) => {
      if (Math.abs(t - boardAt) < 0.1 * this.race.rate) return;
      boardAt = t;
      const tt = Math.min(t, race.T);
      const ord = [...sv.keys()].sort((a, b) => sv[b] - sv[a]);
      const fin = (h) => race.tFin[h] <= tt;
      if (fin(ord[0])) ord.sort((a, b) => (fin(a) && fin(b)) ? race.tFin[a] - race.tFin[b] : fin(a) ? -1 : fin(b) ? 1 : sv[b] - sv[a]);
      const gap = (h) => fin(h) ? (race.tFin[h] - race.tFin[ord[0]]) * 18 / RaceSim.BL : (sv[ord[0]] - sv[h]) / RaceSim.BL;
      ord.forEach((h, k) => {
        const g = gap(h);
        put(rows[h], "transform", `translateY(${(k - h) * 21}px)`);
        say(cells[h].pl, k + 1);
        say(cells[h].gap, k && g >= 0.05 ? T("Race.Gap", { n: g.toFixed(1) }) : "");
      });
      const left = Math.max(0, (RaceSim.LEN - sv[ord[0]]) * KM);
      say(lapEl, left > PC * 0.5 + 1 ? T("Race.Lap", { n: 1 }) : left > 0 ? T("Race.Lap", { n: 2 }) : T("Race.Finish"));
      say(leftEl, left > 0 ? T("Race.ToFinish", { m: Math.round(left * 10) }) : T("Race.Over"));
      say(sayEl, commentary(tt));
      if (t >= race.T + 0.8) this.#finale(NM(race.order[0]));
    };

    stage.prepend(hud);          // конюшня мастера, если открыта, остаётся сверху
    if (view === "side") this.#raceSide(hud, race, H, sheets, frameAt, updHud);
    else this.#raceTop(hud, race, H, sheets, frameAt, updHud);
  }

  /** Время забега сейчас. Когда финишировал последний, ход плавно замедляется до обычного: лошади переходят на шаг. */
  #now(now = performance.now()) {
    const { race: { T }, t0, rate } = this.race, x = (now - t0) / 1000, over = x - T / rate;
    return over < 0 ? x * rate : T + over + (rate - 1) * (1 - Math.exp(-over));
  }
  #setRate(rate) {
    const r = this.race, t = this.#now();
    if (r.rate !== rate && t < r.race.T) Object.assign(r, { rate, t0: performance.now() - t / rate * 1000 });
    this.hud?.fast?.classList.toggle("on", this.rs.fast === true);
  }

  /** Кто победил — сразу после финиша; выплаты — когда их посчитает мастер. */
  #finale(winner) {
    const hud = this.hud;
    if (!hud.banner) {
      hud.banner = true;
      hud.fast?.remove();          // ускорять больше нечего
      hud.top.insertAdjacentHTML("beforeend", `<div class="hr2-banner">${T("Race.Winner", { h: esc(winner) })}</div>`);
    }
    if (!hud.done && this.rs.phase === "results" && this.rs.result) { hud.done = true; this.#results(this.rs); }
  }

  #loop(fn) {
    const { frames, dt } = this.race.race, calm = frames.length * dt + 1;
    let drawn = performance.now(), shown = this.#now(drawn);
    const step = () => {
      if (!this.stage.isConnected) return;
      this.raf = requestAnimationFrame(step);
      const now = performance.now(), t = this.#now(now);
      // забег кончился, лошади лишь дышат на месте — пятнадцати кадров в секунду довольно
      if (this.minimized || (t > calm && now - drawn < 66)) return;
      const ticks = Math.min(6 * this.race.rate, Math.max(0, t - shown) * 60);   // сколько кадров забега по 1/60 с прошло
      drawn = now; shown = t; fn(t, (k) => 1 - (1 - k) ** ticks);
    };
    this.raf = requestAnimationFrame(step);
  }

  #raceTop(hud, race, H, sheets, frameAt, updHud) {
    const world = el("div", "hr2-world"); hud.before(world);
    world.append(el("div", "hr2-track"));
    const [SW, SH] = SHEET.top;
    const MPU = RaceSim.BL * KM / 6.35, DW = 8.6 * MPU * ZM, DH = DW * SH / SW;
    const hs = H.map(() => { const c = el("canvas", "hr2-hz"); c.width = SW; c.height = SH; Object.assign(c.style, { width: DW + "px", height: DH + "px" }); world.append(c); return { c, g: c.getContext("2d") }; });
    // мини-карта: дорожка нарисована один раз, поверх неё — рамка и точки
    const MW = 236, MS = MW / WW, MH = WH * MS, mx = (x) => (x + WW / 2) * MS, my = (y) => (WH / 2 - y) * MS;
    const mini = () => {
      const c = el("canvas", "hr2-mini"); c.width = MW * 2; c.height = MH * 2; Object.assign(c.style, { width: MW + "px", height: MH + "px" });
      const g = c.getContext("2d"); g.scale(2, 2); return [c, g];
    };
    const [oval, og] = mini(), [mm, mg] = mini();
    og.fillStyle = "rgba(11,10,19,.8)"; og.fillRect(0, 0, MW, MH);
    og.lineWidth = 6.4 * MS; og.strokeStyle = "#6b4a2c"; og.beginPath();
    for (let u = 0; u <= PC + 0.5; u += 0.5) { const p = onTrackM(u, 4.4); og.lineTo(mx(p.x), my(p.y)); }
    og.stroke();
    og.strokeStyle = "#e9e4d6"; og.lineWidth = 1.5; og.beginPath(); og.moveTo(mx(FX), my(8)); og.lineTo(mx(FX), my(14.4)); og.stroke();
    hud.append(mm);
    let miniKey = "";
    const VW = STAGE_W / ZM, VH = STAGE_H / ZM;
    const N = H.length; let cam = null;
    this.#loop((t, ease) => {
      const { s, l, g, q } = frameAt(t);
      const ord = [...s.keys()].sort((a, b) => s[b] - s[a]), lead = s[ord[0]], mid = s[ord[Math.floor(N / 2)]];
      let cp = onTrackM(U_START + Math.max(lead - 30 / KM, (lead + mid) / 2) * KM + 2, 3.8);
      if (t > race.T + 0.5) {   // все финишировали — камера к остановившейся группе
        const ps = s.map((v, i) => onTrackM(U_START + v * KM, l[i]));
        cp = { x: ps.reduce((a, p) => a + p.x, 0) / N, y: ps.reduce((a, p) => a + p.y, 0) / N };
      }
      const want = { x: Math.min(WW / 2 - VW / 2, Math.max(-WW / 2 + VW / 2, cp.x)), y: Math.min(WH / 2 - VH / 2, Math.max(-WH / 2 + VH / 2, cp.y)) };
      const k = ease(t > race.T + 0.5 ? 0.025 : 0.06);
      cam = cam ? { x: cam.x + (want.x - cam.x) * k, y: cam.y + (want.y - cam.y) * k } : want;
      put(world, "transform", `translate(${px(STAGE_W / 2 - (cam.x + WW / 2) * ZM)},${px(STAGE_H / 2 - (WH / 2 - cam.y) * ZM)})`);
      hs.forEach((o, i) => {
        const p = onTrackM(U_START + s[i] * KM, l[i]), x = (p.x + WW / 2) * ZM, y = (WH / 2 - p.y) * ZM;
        drawHorse(o, "top", H[i], sheets[i], g[i], q[i], race.stops[i], 0);
        put(o.c, "transform", `translate(${px(x - DW / 2)},${px(y - DH / 2)}) rotate(${p.a.toFixed(4)}rad)`);
        put(o.c, "zIndex", 10 + Math.round(s[i]));
      });
      const dots = ord.reverse().map((i) => { const p = onTrackM(U_START + s[i] * KM, l[i]); return [i, mx(p.x).toFixed(1), my(p.y).toFixed(1)]; });
      const key = `${dots.join()}|${cam.x.toFixed(2)},${cam.y.toFixed(2)}`;
      if (miniKey !== key) {
        miniKey = key;
        mg.clearRect(0, 0, MW, MH); mg.drawImage(oval, 0, 0, MW, MH);
        mg.lineWidth = 1; mg.strokeStyle = "rgba(240,207,134,.8)"; mg.strokeRect(mx(cam.x - VW / 2), my(cam.y + VH / 2), VW * MS, VH * MS);
        mg.strokeStyle = "#0b0a13";
        for (const [i, x, y] of dots) { mg.beginPath(); mg.arc(x, y, 3.6, 0, 7); mg.fillStyle = H[i].silk; mg.fill(); mg.stroke(); }
      }
      updHud(s, t);
    });
  }

  #raceSide(hud, race, H, sheets, frameAt, updHud) {
    const laneY = (l) => (31.2 - (2.5 + l * 2.65) * 0.309) * 25;
    const sky = el("div", "hr2-layer hr2-sky"), far = el("div", "hr2-layer hr2-far"), near = el("div", "hr2-layer hr2-near");
    const post = el("div", "hr2-post"), fl = el("div", "hr2-fline");
    post.style.cssText = `top:${laneY(8.7) - 150}px;height:150px`;
    fl.style.cssText = `top:${laneY(8.7)}px;height:${laneY(-0.8) - laneY(8.7)}px`;
    hud.before(sky, far, near, fl, post);
    const [SW, SH0] = SHEET.side, SH = SH0 + 2 * SIDE_PAD, SC = 0.5 * 50 / 50.73, DW = SW * SC, DH = SH * SC, GX = 198 * SC, GY = (273.4 + SIDE_PAD) * SC, PXU = 12.5;
    const hs = H.map(() => {
      const w = el("div", "hr2-hs"), sh = el("div", "gsh"), c = el("canvas"); c.width = SW; c.height = SH;
      Object.assign(c.style, { position: "absolute", left: `${-GX}px`, top: `${-GY}px`, width: DW + "px", height: DH + "px" });
      Object.assign(sh.style, { left: "-55px", top: "-8px" });
      w.append(sh, c); hud.before(w); return { w, c, g: c.getContext("2d") };
    });
    const edges = H.map((h, i) => { const e = el("div", "hr2-edge", chip(h, i) + "<span></span>"); hud.before(e); return { e, gap: e.querySelector("span:last-child") }; });
    let cam = null;
    this.#loop((t, ease) => {
      const { s, l, g, q } = frameAt(t);
      const lead = Math.max(...s), last = Math.min(...s);
      // пока все не финишировали — черта в кадре; потом камера идёт к остановившейся группе
      const want = t < race.T + 0.5 ? Math.min(lead, RaceSim.LEN + 20) - 64 : Math.max(lead - 93, (lead + last) / 2 - 47);
      cam = cam == null ? want : cam + (want - cam) * ease(t < race.T + 0.5 ? 0.12 : 0.03);
      const sx = (v) => 880 + (v - cam - 64) * PXU;
      put(near, "backgroundPosition", `${px(-(cam * PXU) % 1600)} 0`); put(far, "backgroundPosition", `${px(-(cam * PXU * 0.4) % 1600)} 0`);
      const fx = sx(RaceSim.LEN), vis = fx > -20 && fx < STAGE_W + 60;
      for (const [e, dx] of [[post, 5], [fl, 2]]) { put(e, "display", vis ? "block" : "none"); if (vis) put(e, "left", px(fx - dx)); }
      const behind = [];
      hs.forEach((o, i) => {
        const x = sx(s[i]), y = laneY(l[i]);
        if (x > -DW && x < STAGE_W + DW) drawHorse(o, "side", H[i], sheets[i], g[i], q[i], race.stops[i], SIDE_PAD);
        put(o.w, "transform", `translate(${px(x)},${px(y)})`);
        put(o.w, "zIndex", 10 + Math.round((9 - l[i]) * 10));
        if (x < -40) behind.push([i, (lead - s[i]) / RaceSim.BL]);
      });
      behind.sort((a, b) => a[1] - b[1]);
      edges.forEach(({ e, gap }, i) => {
        const k = behind.findIndex((b) => b[0] === i);
        put(e, "display", k < 0 ? "none" : "flex"); if (k < 0) return;
        put(e, "top", `${560 + k * 26}px`);
        say(gap, `← ${T("Race.Gap", { n: behind[k][1].toFixed(1) }).replace(/^−/, "")}`);
      });
      updHud(s, t);
    });
  }

  #results(s) {
    const { order, pays } = s.result, H = s.field, cur = esc(currencyName());
    // свои ставки: зачёркнуть проигранные, отметить выигрыш
    for (const p of pays) {
      const row = this.hud.mine.querySelector(`[data-id="${p.id}"]`); if (!row) continue;
      row.classList.add(p.win ? "ok" : "no"); row.querySelector(".res").textContent = p.win ? `+${p.win} ${currencyName()}` : "";
    }
    const label = (p) => `${esc(game.users.get(p.uid)?.name ?? "?")} · ${T("Bet." + p.type)} ${p.pick.map((i) => "№" + (i + 1)).join(" → ")} · ${p.amt} ${cur}`;
    const box = el("div", "hr2-pay", `<h2>${T("Results.Title")}</h2>
      <div class="pl3">${order.slice(0, 3).map((h, k) => `<div><canvas width="104" height="80" data-i="${h}"></canvas>${T("Results.Place", { n: k + 1 })} · №${h + 1} ${esc(H[h].name)}</div>`).join("")}</div>
      <table>${pays.length ? pays.map((p) => `<tr class="${p.uid === game.user.id ? "me" : ""}"><td>${label(p)}</td><td>${p.win ? "+" + p.win + " " + cur : "—"}</td></tr>`).join("") : `<tr><td class="hr2-dim">${T("Chat.NoWinners")}</td><td></td></tr>`}</table>
      ${game.user.isGM ? `<div class="btns"><button type="button" data-act="stable"><i class="fa-solid fa-horse"></i>${T("GM.Stable")}</button><button type="button" class="g" data-act="open"><i class="fa-solid fa-coins"></i>${T("GM.OpenBets")}</button></div>` : ""}`);
    this.hud.hud.append(box);
    this.#portraits(box.querySelectorAll("canvas"), H, [3 * SHEET.side[0] + 60, 40, 300, 230]);
    box.querySelector("[data-act=open]")?.addEventListener("click", openBets);
    box.querySelector("[data-act=stable]")?.addEventListener("click", () => this.#stable(getState()));
  }
}
