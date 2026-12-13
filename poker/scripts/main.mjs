// ============================================================
// Card Games VTT — scripts/main.mjs
// Точка входа карточных игр: настройки, клавиши, сокет, открытие окон.
// Движок партии живёт только у ГМа, который её начал; остальные
// получают копию состояния и шлют ходы запросами.
// ============================================================

import { SOCKET_NAME, bus, L, activePlayers } from "./bus.mjs";
import { PokerApp }       from "./poker-app.mjs";
import { BlackjackApp }   from "./blackjack-app.mjs";
import { DurakApp }       from "./durak-app.mjs";
import { UnoApp }         from "./uno-app.mjs";
import { PokerGame }      from "./poker-game.mjs";
import { BlackjackGame }  from "./blackjack-game.mjs";
import { DurakGame }      from "./durak-game.mjs";
import { UnoGame }        from "./uno-game.mjs";
import { LobbyApp }       from "./lobby-app.mjs";
import { PokerSettings, PokerSettingsApp } from "./poker-settings.mjs";
import { viewFor, ownsSeat } from "./state-view.mjs";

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
function emitState(users) {
  const { kind, state } = bus.last, players = activePlayers();
  for (const u of users) bus.emit("STATE", { kind, state: viewFor(kind, state, u, players) }, [u.id]);
}
bus.sendState = (engine) => {
  setLast(engine.constructor.KIND, engine.S);
  emitState(game.users.filter(u => u.active && !u.isSelf));
  saveSession();
};
function setLast(kind, state) {
  bus.last = { kind, state };
  bus.apps[kind]?.draw();
}

// Партия переживает F5 у ГМа: состояние лежит в sessionStorage его вкладки
const sessionKey = () => `burn-gambling.table.${game.world.id}`;
function saveSession() {
  if (bus.last.state.phase === "setup") sessionStorage.removeItem(sessionKey());
  else sessionStorage.setItem(sessionKey(), JSON.stringify(bus.last));
}
function restoreSession() {
  const saved = JSON.parse(sessionStorage.getItem(sessionKey()) ?? "null");
  if (saved && TABLES[saved.kind]) new TABLES[saved.kind].Game(saved.state).push();
}

/** Ход: в свой движок, а если партию ведёт другой ГМ — ему. */
bus.request = (kind, method, data) => {
  if (bus.game?.constructor.KIND === kind) { bus.game[method](data); return; }
  const gms = game.users.filter(u => u.isGM && u.active && !u.isSelf).map(u => u.id);
  if (gms.length) bus.emit("REQ", { kind, method, data }, gms);
  else ui.notifications.warn(L("Table.NoGM"));
};

function onRequest({ kind, method, data = {} }, sender) {
  if (!bus.game || bus.game.constructor.KIND !== kind) return;
  const access = Object.hasOwn(TABLES[kind].methods, method) ? TABLES[kind].methods[method] : null;
  if (!access) return;
  // Игрок ходит только за своё место, а раздаёт и вскрывает только ГМ
  if (!sender.isGM && (access !== SEAT || !ownsSeat(kind, bus.game.S.players, data.playerIdx, sender, activePlayers()))) {
    console.warn(`burn-gambling | ${kind}.${method}: ${sender.name} не сидит на этом месте`);
    return;
  }
  bus.game[method](data);
}

/** Игрок вошёл или перезагрузил страницу: отдаём ему стол и голосование. */
function syncUser(user) {
  if (bus.game) emitState([user]);
  if (bus.lobby?.rendered && bus.lobby.step === "games") bus.emit("OPEN_LOBBY", bus.lobby.publicState(), [user.id]);
}

let joining = true;        // первое состояние после загрузки страницы открывает игроку его стол
const FROM_GM = {
  STATE({ kind, state }) {
    // Партию ведёт другой ГМ — своя старая больше не отвечает и после F5 не оживёт
    if (bus.game) { bus.game = null; sessionStorage.removeItem(sessionKey()); }
    setLast(kind, state);
    if (joining && !game.user.isGM && state.players.some(p => p.userId === game.user.id)) bus.openTable(kind);
    joining = false;
  },
  OPEN_TABLE({ kind }) { bus.lobby?.receive({ step: "players", votes: {} }); bus.openTable(kind); },
  OPEN_LOBBY(data) { bus.openLobby(); bus.lobby.receive(data); },
  LOBBY_STATE(data) { bus.lobby?.receive(data); },
  PLAY_SOUND({ name }) { if (/^\w+\.mp3$/.test(name)) playLocal(name); },
  NOTIFY({ key, data }) { ui.notifications.warn(game.i18n.format(`POKER.${key}`, data)); },
};
const FROM_ANYONE = {
  REQ: onRequest,
  SYNC: (_data, sender) => { if (game.user.isGM) syncUser(sender); },
  LOBBY_VOTE: ({ game: key }, sender) => { if (game.user.isGM) bus.lobby?.handleVote(sender, key); },
};

function onMessage({ action, data }, senderId) {
  const sender = game.users.get(senderId);
  if (!sender) return;
  if (Object.hasOwn(FROM_ANYONE, action)) FROM_ANYONE[action](data, sender);
  else if (sender.isGM && Object.hasOwn(FROM_GM, action)) FROM_GM[action](data);
}

// ── Окна ──────────────────────────────────────────────────────
bus.openTable = (kind) => {
  for (const [k, app] of Object.entries(bus.apps)) if (k !== kind && app.rendered) app.close();
  bus.lobby?.close();
  (bus.apps[kind] ?? new TABLES[kind].App()).render({ force: true });
};
bus.openLobby = () => (bus.lobby ??= new LobbyApp()).render({ force: true });
bus.openLobbyForAll = (step) => {
  bus.openLobby();
  if (step) bus.lobby.setStep(step);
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
  game.burnGambling.openCards = () => bus.openLobby();
  game.socket.on(SOCKET_NAME, onMessage);
  if (game.user.isGM) restoreSession();
  else bus.emit("SYNC");
});

// Игрок пропал или вернулся: места без игрока ведёт ГМ, и кнопки надо перерисовать
Hooks.on("userConnected", () => {
  for (const app of Object.values(bus.apps)) if (app.rendered && app.table.phase !== "setup") app.draw();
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
