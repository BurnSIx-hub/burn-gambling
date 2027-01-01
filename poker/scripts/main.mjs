// ============================================================
// Card Games VTT — scripts/main.mjs
// Точка входа карточных игр: настройки, клавиши, сокет, открытие окон.
// Движок партии живёт только у ГМа, который её начал; остальные
// получают копию состояния и шлют ходы запросами. Ведущий вышел —
// партию подхватывает другой ГМ: у ГМов копия полная.
// ============================================================

import { SOCKET_NAME, bus, L, liveTable } from "./bus.mjs";
import { PokerApp }       from "./poker-app.mjs";
import { BlackjackApp }   from "./blackjack-app.mjs";
import { DurakApp }       from "./durak-app.mjs";
import { UnoApp }         from "./uno-app.mjs";
import { DleApp }         from "./dle-app.mjs";
import { PokerGame }      from "./poker-game.mjs";
import { BlackjackGame }  from "./blackjack-game.mjs";
import { DurakGame }      from "./durak-game.mjs";
import { UnoGame }        from "./uno-game.mjs";
import { DleGame }        from "./dle-game.mjs";
import { LobbyApp }       from "./lobby-app.mjs";
import { PokerSettings, PokerSettingsApp } from "./poker-settings.mjs";
import { viewFor, splitState, ownsSeat } from "./state-view.mjs";
import { isMainTab, onMainTab, claimTab, otherTabs }      from "../../scripts/one-tab.mjs";

const SEAT = "seat", GM = "gm";          // кому можно звать метод движка
const TABLES = {
  poker: { App: PokerApp, Game: PokerGame, methods: {
    handleBet: SEAT, handleFold: SEAT,
    startBettingRound: GM, finishBettingRound: GM, doShowdown: GM, startRound: GM, resetToSetup: GM } },
  blackjack: { App: BlackjackApp, Game: BlackjackGame, methods: {
    placeBet: SEAT, playerHit: SEAT, playerStand: SEAT, playerDouble: SEAT, newRound: GM } },
  durak: { App: DurakApp, Game: DurakGame, methods: {
    attack: SEAT, defend: SEAT, translate: SEAT, takeCards: SEAT, passTurn: SEAT, rematch: GM } },
  uno: { App: UnoApp, Game: UnoGame, methods: {
    playCard: SEAT, drawCard: SEAT, chooseColor: SEAT, sayUno: SEAT, catchUno: SEAT,
    swapHands: SEAT, challengeWild4: SEAT, quitGame: SEAT, rematch: GM } },
  dle: { App: DleApp, Game: DleGame, methods: {
    guess: SEAT, setMode: GM, setSource: GM, setLibrary: GM, toPrep: GM, begin: GM, finishRound: GM } },
};

// ── Сообщения ─────────────────────────────────────────────────
bus.emit = (action, data = {}, recipients) =>
  game.socket.emit(SOCKET_NAME, { action, data }, recipients ? { recipients } : {});

function playLocal(name) {
  foundry.audio.AudioHelper.play({ src: `modules/burn-gambling/poker/sounds/${name}`, volume: 0.8, loop: false }, false);
}
bus.sound = (name, wait) => {
  if (wait) { setTimeout(bus.sound, wait, name); return; }
  playLocal(name); bus.emit("PLAY_SOUND", { name });
};

// ── Состояние: каждому своя копия ─────────────────────────────
// Игрок не получает ни колоды, ни чужих рук: их можно прочитать из консоли.
const TAB = foundry.utils.randomID();   // своё же сообщение приходит обратно: сервер шлёт его всем вкладкам адресата
function emitState(users, light = false) {
  const { state, ...head } = bus.last;
  for (const u of users) {
    const view = viewFor(head.kind, state, u);
    bus.emit("STATE", { ...head, state: light && u.isGM ? splitState(head.kind, view)[0] : view }, [u.id]);
  }
}
// Двое могли поднять стол разом (оба ГМа нажали F5). Кто начал вести позже, тот и прав;
// сравнивают все одинаково, поэтому ведущий остаётся ровно один.
let led = null, term = 0, sentKey = null;
const outranked = (a, b) => a.term < b.term || (a.term === b.term && a.tab < b.tab);
bus.sendState = (engine) => {
  if (bus.game !== engine) return;      // партию уже ведёт другой, а этот движок ждал записи денег
  joining = false;                      // ведём сами: своё у другой вкладки уже не спрашиваем
  if (led !== engine) { claimTab(); led = engine; sentKey = null; term = Math.max(game.time.serverTime, (bus.last?.term ?? 0) + 1); }
  setLast({ kind: engine.constructor.KIND, state: engine.S, lead: game.user.id, tab: TAB, term });
  // Список на сотни имён нужен другим ГМам один раз за загадку, а не с каждым ходом
  const light = sentKey !== null && sentKey === engine.S.poolKey;
  sentKey = engine.S.poolKey ?? null;
  emitState(game.users.filter(u => u.active), light);
  saveSession(light);
};
function setLast(last) {
  bus.last = last;
  bus.apps[last.kind]?.draw();
}

// Партия переживает F5 у ГМа: состояние лежит в sessionStorage его вкладки
const sessionKey = () => `burn-gambling.table.${game.world.id}`;
const dropSession = () => { sessionStorage.removeItem(sessionKey()); sessionStorage.removeItem(`${sessionKey()}.bulk`); };
function saveSession(light) {
  if (bus.last.state.phase === "setup") return dropSession();
  const [state, bulk] = splitState(bus.last.kind, bus.last.state);
  if (!light) sessionStorage.setItem(`${sessionKey()}.bulk`, JSON.stringify(bulk));
  sessionStorage.setItem(sessionKey(), JSON.stringify({ ...bus.last, state }));
}
function restoreSession() {
  const saved = JSON.parse(sessionStorage.getItem(sessionKey()) ?? "null");
  if (saved) delete Object.assign(saved.state, JSON.parse(sessionStorage.getItem(`${sessionKey()}.bulk`) ?? "null")).light;
  if (saved && TABLES[saved.kind] && !bus.game) new TABLES[saved.kind].Game(saved.state).push();
}

// Пока ГМа не было, стол мог уйти к другому: сперва спрашиваем остальных ГМов
// и поднимаем своё, только когда каждый ответил, что партию не ведёт. Другую свою вкладку
// тоже ждём: партию могла подхватить она, и старый снимок сыграл бы кон второй раз.
let waiting = null;
function askGMs() {
  waiting = new Set(game.users.filter(u => u.isGM && u.active).map(u => u.id)).add(game.user.id);
  bus.emit("SYNC");
  setTimeout(async () => { if (!await otherTabs()) noTable(game.user); }, 1000);
  setTimeout(noTable, 4000);           // чья-то вкладка не отвечает
}
function noTable(user) {
  if (!waiting) return;
  if (user) waiting.delete(user.id); else waiting.clear();
  if (!waiting.size) { waiting = null; restoreSession(); }
}

/** Ведущий ГМ пропал: партию продолжает главный из оставшихся. */
function takeOver(user) {
  const t = liveTable();
  if (t && !bus.game && t.lead === user.id && game.users.activeGM?.isSelf && isMainTab())
    new TABLES[t.kind].Game(t.state).push();
}

/**
 * Партию вела другая вкладка этого же ГМа. Сервер не скажет, когда её закроют, поэтому
 * ведёт та, что открыта последней, и та, в которой ГМ ходит.
 */
function takeFromTab() {
  const t = liveTable();
  if (t && !bus.game && t.lead === game.user.id) new TABLES[t.kind].Game(t.state).push();
}

/** Ход: в свой движок, а если партию ведёт другой ГМ — ему. */
bus.request = (kind, method, data) => {
  if (!bus.game && bus.last?.kind === kind) takeFromTab();
  if (bus.game?.constructor.KIND === kind) { bus.game[method](data); return; }
  const lead = game.users.get(bus.last?.lead);
  if (lead?.active) bus.emit("REQ", { kind, method, data }, [lead.id]);
  else ui.notifications.warn(L("Table.NoGM"));
};

// Номера мест, карт и ячеек — только целые: hand["length"] тоже «карта»
const INDEX_KEYS = ["playerIdx", "cardIdx", "tableIdx", "targetIdx"];

function onRequest({ kind, method, data = {} }, sender) {
  if (!bus.game || bus.game.constructor.KIND !== kind) return;
  if (!data || typeof data !== "object" || INDEX_KEYS.some(k => k in data && !Number.isInteger(data[k]))) return;
  const access = Object.hasOwn(TABLES[kind].methods, method) ? TABLES[kind].methods[method] : null;
  if (!access) return;
  // Игрок ходит только за своё место, а раздаёт и вскрывает только ГМ
  if (!sender.isGM && (access !== SEAT || !ownsSeat(bus.game.S.players, data.playerIdx, sender))) {
    console.warn(`burn-gambling | ${kind}.${method}: ${sender.name} не сидит на этом месте`);
    return;
  }
  bus.asker = sender.id;
  try { bus.game[method](data); } finally { bus.asker = null; }
}

/** Кто-то вошёл или перезагрузил страницу: отдаём ему стол и голосование. */
function syncUser(user) {
  // И о пустом столе: иначе вернувшийся ГМ поднял бы старый снимок, и сыгранный кон оплатили бы снова
  if (bus.game && (liveTable() || user.isGM)) emitState([user]);
  else if (user.isGM) bus.emit("NO_TABLE", {}, [user.id]);
  if (!user.isGM && bus.lobby?.rendered && bus.lobby._voting) bus.emit("OPEN_LOBBY", bus.lobby.publicState(), [user.id]);
}

let joining = true;        // первое состояние после загрузки страницы открывает игроку его стол
const FROM_GM = {
  STATE({ kind, state, tab, term }, sender) {
    if (tab === TAB || (bus.last && outranked({ tab, term }, bus.last))) return;
    if (state.light) {                 // облегчённое состояние: список берём из прошлого, а нет его — просим всё
      const had = bus.last?.kind === kind && bus.last.state.poolKey === state.poolKey ? splitState(kind, bus.last.state)[1] : null;
      if (!had) { bus.emit("SYNC", {}, [sender.id]); return; }
      Object.assign(state, had); delete state.light;
    }
    // Партию ведёт другой ГМ — своя старая больше не отвечает и после F5 не оживёт
    bus.game = waiting = null;
    dropSession();
    setLast({ kind, state, lead: sender.id, tab, term });
    if (joining && !game.user.isGM && state.players.some(p => p.userId === game.user.id)) bus.openTable(kind);
    if (joining && isMainTab()) takeFromTab();
    joining = false;
  },
  NO_TABLE(_data, sender) { if (!sender.isSelf) noTable(sender); },
  OPEN_TABLE({ kind }) { bus.lobby?.receive({ step: "players", votes: {} }); bus.openTable(kind); },
  OPEN_LOBBY(data) { (bus.lobby ??= new LobbyApp()).receive(data); bus.openLobby(); },   // сперва состояние: заголовок окна пишется при открытии
  LOBBY_STATE(data) { bus.lobby?.receive(data); },
  DLE_POOL(data) { bus.apps.dle?.setPool(data); },
  PLAY_SOUND({ name }) { if (/^\w+\.mp3$/.test(name)) playLocal(name); },
  NOTIFY({ key, data }) { ui.notifications.warn(game.i18n.format(`POKER.${key}`, data)); },
};
const FROM_ANYONE = {
  REQ: onRequest,
  SYNC: (_data, sender) => { if (game.user.isGM) syncUser(sender); },
  // Список, из кого выбирать, большой: он идёт отдельно и один раз за загадку
  DLE_ASK: (_data, sender) => {
    const S = bus.game?.constructor.KIND === "dle" ? bus.game.S : null;
    if (S) bus.emit("DLE_POOL", { key: S.poolKey, list: S.mode === "splash" ? S.pool.map(({ id, name }) => ({ id, name })) : S.pool }, [sender.id]);
  },
  LOBBY_VOTE: ({ game: key }, sender) => { if (game.user.isGM) bus.lobby?.handleVote(sender, key); },
};

function onMessage({ action, data }, senderId) {
  const sender = game.users.get(senderId);
  if (!sender) return;
  if (Object.hasOwn(FROM_ANYONE, action)) FROM_ANYONE[action](data, sender);
  else if (sender.isGM && Object.hasOwn(FROM_GM, action)) FROM_GM[action](data, sender);
}

// ── Окна ──────────────────────────────────────────────────────
bus.openTable = (kind) => {
  for (const [k, app] of Object.entries(bus.apps)) if (k !== kind && app.rendered) app.close();
  bus.lobby?.close();
  (bus.apps[kind] ?? new TABLES[kind].App()).render({ force: true });
};
/** only — показать игры одного вида ("dle"), "" — все; без него всё как было. Выбирает ГМ, игрокам приходит от него. */
bus.openLobby = (only) => {
  bus.lobby ??= new LobbyApp();
  if (game.user.isGM && only !== undefined) bus.lobby.setOnly(only);
  return bus.lobby.render({ force: true });
};
bus.openLobbyForAll = (step) => {
  bus.openLobby();
  bus.lobby.setStep(step ?? bus.lobby.step);      // и без шага: голоса снова собираем мы
  bus.emit("OPEN_LOBBY", bus.lobby.publicState());
};
bus.openSettings = () =>
  (foundry.applications.instances.get("poker-settings-app") ?? new PokerSettingsApp()).render({ force: true });

// ── Запуск ────────────────────────────────────────────────────
Hooks.once("init", () => {
  PokerSettings.register();
  game.keybindings.register("burn-gambling", "openLobbyForAll", {
    name: "POKER.Keys.OpenForAll", hint: "POKER.Keys.OpenForAllHint",
    editable: [{ key: "Numpad7" }],
    restricted: true,
    // Numpad 7 в ядре двигает токен по диагонали: с выбранным токеном не мешаем.
    // Иначе забираем нажатие себе, чтобы заодно не уезжала карта.
    repeat: true,
    onDown: ({ repeat }) => {
      if (canvas.tokens?.controlled.length) return false;
      if (!repeat) bus.openLobbyForAll();
      return true;
    },
    precedence: CONST.KEYBINDING_PRECEDENCE.PRIORITY,
  });
  game.keybindings.register("burn-gambling", "openLobby", {
    name: "POKER.Keys.OpenOwn",
    editable: [{ key: "Comma", modifiers: ["Shift"] }],
    onDown: () => { bus.openLobby(); return true; },
  });
});

Hooks.once("ready", () => {
  game.burnGambling ??= {};
  game.burnGambling.openCards = () => bus.openLobby("");
  // Идёт партия — сразу к столу, иначе к выбору загадки
  game.burnGambling.openDle = () => liveTable()?.kind === "dle" ? bus.openTable("dle") : bus.openLobby("dle");
  game.socket.on(SOCKET_NAME, onMessage);
  onMainTab(takeFromTab);              // вкладку, что вела партию, закрыли
  if (game.user.isGM) askGMs();
  else bus.emit("SYNC");
});

// Игрок пропал или вернулся: места без игрока ведёт ГМ, и кнопки надо перерисовать
Hooks.on("userConnected", (user, connected) => {
  if (!connected) takeOver(user);
  else if (user.isGM && bus.game) emitState([user]);   // была только связь: у него мог остаться свой движок
  for (const app of Object.values(bus.apps)) if (app.rendered && app.table.phase !== "setup") app.draw();
  bus.refreshSeats();
});

Hooks.on("getSceneControlButtons", controls => {
  if (game.modules.get("burnhub")?.active) return; // с BurnHub кнопка в папке 🔥 Burn; без него — своя (видна всем)
  const tools = controls.tokens?.tools;
  if (tools) tools["card-games"] = {
    name: "card-games", title: "POKER.Lobby.Tile", icon: "fas fa-dice",
    order: Object.keys(tools).length, button: true, visible: true,
    onChange: () => bus.openLobby(),
  };
});
