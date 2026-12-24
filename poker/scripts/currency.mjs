// ============================================================
// Card Games VTT — scripts/currency.mjs
// Stakes engine: toy chips (default) or character-sheet currency.
// Shared by poker & blackjack. Settings are captured into game
// state at startGame, so changing them never affects a running game.
// Лист персонажа меняется один раз, в конце кона: прерванный кон
// (ГМ перезагрузился, начали другую игру) никому ничего не стоит.
// ============================================================

import { MODULE_ID, L, r2 } from "./bus.mjs";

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

/** Итоги кона — на листы. nets: [{ actorId, net }]. */
export async function settleFunds(nets, stakes) {
  if (!isCurrencyMode(stakes)) return;
  const sum = new Map();                   // один персонаж мог сидеть на двух местах
  for (const { actorId, net } of nets) if (net && game.actors.get(actorId)?.system?.currency) sum.set(actorId, r2((sum.get(actorId) ?? 0) + net));
  const after = (id) => ({ [`system.currency.${stakes.key}`]: Math.max(0, r2((Number(game.actors.get(id).system.currency[stakes.key]) || 0) + sum.get(id))) });
  if (!sum.size) return;
  try {   // всем одним запросом: закрой ведущий вкладку посреди выплаты, половина стола осталась бы без денег
    await Actor.implementation.updateDocuments([...sum.keys()].map(id => ({ _id: id, ...after(id) })));
  } catch (e) {
    console.error(`burn-gambling | не удалось записать итог кона: ${[...sum].map(([id, n]) => `${game.actors.get(id)?.name} ${n}`).join(", ")} ${stakes.key}`, e);
  }
}
