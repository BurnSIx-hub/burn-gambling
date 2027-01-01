// ============================================================
// Card Games VTT — scripts/currency.mjs
// Stakes engine: toy chips (default) or character-sheet currency.
// Shared by poker & blackjack. Settings are captured into game
// state at startGame, so changing them never affects a running game.
// Лист персонажа меняется один раз, в конце кона: прерванный кон
// (ГМ перезагрузился, начали другую игру) никому ничего не стоит.
// ============================================================

import { MODULE_ID, L, LF, r2 } from "./bus.mjs";

export const CURRENCY_KEYS = ["cp", "sp", "ep", "gp", "pp"];

// Current stakes config from world settings (GM-controlled)
export function getStakesConfig() {
  const mode = game.settings.get(MODULE_ID, "stakesMode") === "currency" ? "currency" : "none";
  let key    = game.settings.get(MODULE_ID, "stakesCurrency");
  let stack  = Number(game.settings.get(MODULE_ID, "chipStack"));
  if (!CURRENCY_KEYS.includes(key)) key = "gp";
  if (!(stack >= 1)) stack = 1000;
  return { mode, key, stack: Math.round(stack) };
}

export const isCurrencyMode = (stakes) => stakes?.mode === "currency";

/** Сумма в валюте своего стола. */
export function fmt(v, stakes) {
  const n = Number.isFinite(v) ? v : 0;
  return isCurrencyMode(stakes) ? `${n} ${L(`Cur.${stakes.key}`)}` : `${n}🪙`;
}

/** Монеты с листа не дробятся (dnd5e отбрасывает дробную часть), фишки — до сотых. */
export const toUnit = (v, stakes) =>
  isCurrencyMode(stakes) ? Math.floor(v + 1e-9) : Math.floor(v * 100 + 1e-6) / 100;

/** Делит сумму на n долей целыми фишками; остаток уходит первым по одной. */
export function splitAmount(amount, n) {
  const base = Math.floor(amount / n);
  const parts = Array(n).fill(base);
  let rest = r2(amount - base * n);
  for (let i = 0; rest > 0; i++) {
    const d = Math.min(1, rest);
    parts[i] = r2(parts[i] + d);
    rest = r2(rest - d);
  }
  return parts;
}

// ── Actor funds (currency mode only; chips never touch the sheet) ──
export function getActorFunds(actor, stakes) {
  const v = Number(actor?.system?.currency?.[stakes.key]);
  return v > 0 ? toUnit(v, stakes) : 0;
}

// Starting funds for a seat: chip stack, or what the sheet holds
export const startingFunds = (actor, stakes) =>
  isCurrencyMode(stakes) ? getActorFunds(actor, stakes) : stakes.stack;

/**
 * Итоги кона — на листы. nets: [{ actorId, name, net }]; bank — платит и получает банк дилера, а не соседи.
 * Монеты из воздуха не берутся: чего на листе проигравшего уже нет (потратил посреди кона, персонажа
 * удалили), того не получит и выигравший. Возвращает, сколько недостало.
 */
export async function settleFunds(nets, stakes, { bank = false } = {}) {
  if (!isCurrencyMode(stakes)) return 0;
  const sum = new Map();                   // один персонаж мог сидеть на двух местах
  for (const { actorId, name, net } of nets) if (net) { const s = sum.get(actorId) ?? { name, net: 0 }; s.net = r2(s.net + net); sum.set(actorId, s); }
  const purse = (id) => game.actors.get(id)?.system?.currency, coins = (id) => Math.max(0, Number(purse(id)?.[stakes.key]) || 0);
  const all = [...sum], list = (rows) => rows.map(([name, n]) => `${name} ${fmt(n, stakes)}`).join(", ");
  const tell = (key, rows) => { if (rows.length) ui.notifications.warn(LF(key, { list: list(rows) }), { permanent: true }); };

  const short = [];
  for (const [id, s] of all) if (s.net < 0 && coins(id) < -s.net) { short.push([s.name, r2(-s.net - coins(id))]); s.net = -coins(id); }
  const lack = r2(short.reduce((t, [, n]) => t + n, 0)), winners = all.filter(([, s]) => s.net > 0);
  if (lack && !bank && winners.length) {
    const total = winners.reduce((t, [, s]) => t + s.net, 0);
    let rest = r2(total - lack);
    for (const [, s] of winners) { s.was = s.net; s.net = toUnit(s.net * (total - lack) / total, stakes); rest = r2(rest - s.net); }
    for (const [, s] of winners) { const d = Math.min(rest, s.was - s.net); s.net = r2(s.net + d); rest = r2(rest - d); }   // остаток от деления
  }
  tell("Stakes.Short", short);
  tell("Stakes.NoSheet", winners.filter(([id, s]) => s.net > 0 && !purse(id)).map(([, s]) => [s.name, s.net]));

  const rows = all.filter(([id, s]) => s.net && purse(id));
  if (!rows.length) return lack;
  try {   // всем одним запросом: закрой ведущий вкладку посреди выплаты, половина стола осталась бы без денег
    await Actor.implementation.updateDocuments(rows.map(([id, s]) => ({ _id: id, [`system.currency.${stakes.key}`]: r2(coins(id) + s.net) })));
  } catch (e) {
    console.error("burn-gambling | не удалось записать итог кона", e);
    tell("Stakes.NotSaved", rows.map(([, s]) => [s.name, s.net]));
  }
  return lack;
}
