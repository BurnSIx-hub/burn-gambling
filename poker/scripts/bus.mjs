// ============================================================
// Card Games VTT — scripts/bus.mjs
// Общее для всех карточных игр: кто ведёт стол, чем рисовать,
// как дозваться до других клиентов. Из модуля берёт только случайность
// (rand.mjs, сам ничего не импортирует), поэтому игры и окна ссылаются
// сюда, а не друг на друга.
// ============================================================

import { randomInt } from "../../scripts/rand.mjs";

export const MODULE_ID   = "poker-table-vtt";      // namespace настроек прежнего модуля
export const SOCKET_NAME = "module.burn-gambling";

/**
 * Стол в мире один. game — движок, он есть только у ГМа-ведущего;
 * last — последнее известное состояние { kind, state, lead, tab, term } у каждого клиента:
 *        lead — id ГМа-ведущего, tab — его вкладка, term — когда она взялась вести;
 * asker — чей ход сейчас выполняет движок: id приславшего, null — сам ведущий;
 * apps — окна столов по виду игры. Функции заполняет main.mjs.
 */
export const bus = {
  game: null,
  last: null,
  asker: null,
  apps: {},
  lobby: null,
  emit() {},               // (action, data, [userId]?) — сообщение другим клиентам
  sendState() {},          // (game) — разослать состояние стола и перерисовать своё окно
  request() {},            // (kind, method, data) — ход: в свой движок или ГМу-ведущему
  sound() {},              // (file, wait) — звук у всех за столом, через wait мс
  openTable() {},          // (kind)
  openLobby() {}, openLobbyForAll() {}, refreshSeats() {}, openSettings() {},
};

/** Идущая (или только что законченная) партия, к столу которой можно вернуться. */
export const liveTable = () => (bus.last && bus.last.state.phase !== "setup" ? bus.last : null);

// Локализация: ключи POKER.* в lang/ru.json и lang/en.json
export const L   = (k)    => game.i18n.localize(`POKER.${k}`);
export const LF  = (k, d) => game.i18n.format(`POKER.${k}`, d);
/** Число со словом в нужной форме: ключи k.one, k.few, k.many, k.other. */
export const LN  = (k, n) => LF(`${k}.${new Intl.PluralRules(game.i18n.lang).select(n)}`, { n });
export const esc = (s)    => foundry.utils.escapeHTML(String(s ?? ""));
export const r2  = (v)    => Math.round(v * 100) / 100;

/** Тасование Фишера–Йетса (sort со случайным знаком заметно перекашивал колоду). */
export function shuffle(d) {
  for (let i = d.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [d[i], d[j]] = [d[j], d[i]];
  }
  return d;
}

/** Число из поля ввода; запятая годится наравне с точкой. Мусор — NaN. */
export const parseAmount = (s) => Number(String(s ?? "").trim().replace(",", ".") || NaN);

export const activePlayers = () => game.users.filter(u => !u.isGM && u.active);

/** Место ведёт ГМ: оно ничьё или его игрок сейчас не в сети. */
export const gmSeat = (p) => !p?.userId || !game.users.get(p.userId)?.active;

/** Отказ в ходе видит тот, кто ходил, а не ГМ, у которого крутится движок. */
export function seatNotify(key, data = {}) {
  if (bus.asker) bus.emit("NOTIFY", { key, data }, [bus.asker]);
  else ui.notifications?.warn(LF(key, data));
}

/**
 * Индекс карты в руке. Клиент шлёт номер и саму карту: если рука успела
 * сдвинуться (быстрый второй клик), ищем ту же карту, а не соседнюю.
 */
export function cardIndex(hand, idx, key, keyOf) {
  if (key === undefined) return hand[idx] ? idx : -1;
  if (hand[idx] && keyOf(hand[idx]) === key) return idx;
  return hand.findIndex(c => keyOf(c) === key);
}
