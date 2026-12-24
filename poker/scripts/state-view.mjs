// ============================================================
// Card Games VTT — scripts/state-view.mjs
// Что из состояния игры видит конкретный пользователь.
// ГМ ведёт игру и знает всё; игроку уходит копия без колоды и чужих карт.
// ============================================================

import { dleView } from "./dle-view.mjs";

/** Карта, которую получатель видеть не должен: окна рисуют её рубашкой. */
export const HIDDEN_CARD = Object.freeze({ hidden: true });

/**
 * Состояние двумя частями: [ход, тяжёлое]. Тяжёлое — список и картинки загадки «Угадай, кто»,
 * сотни килобайт; оно меняется только вместе с poolKey. У остальных игр его нет.
 */
export function splitState(kind, S) {
  if (kind !== "dle") return [S, null];
  const { pool, facts, crops, ...rest } = S;
  return [{ ...rest, light: true }, { pool, facts, crops }];
}

/**
 * Место idx принадлежит пользователю, если оно за ним закреплено.
 * Блэкджек, дурак и UNO позволяют единственному активному игроку без места
 * вести единственное свободное место; покер и «Угадай, кто» — нет.
 */
export function ownsSeat(kind, players, idx, user, activePlayers) {
  const p = players?.[idx];
  if (!p || !user) return false;
  if (p.userId) return p.userId === user.id;
  if (kind === "poker" || kind === "dle") return false;
  if (players.some(x => x.userId === user.id)) return false;
  const unassigned = players.filter(x => !x.userId);
  return unassigned.length === 1 && activePlayers.length === 1 && activePlayers[0].id === user.id;
}

/** Когда карты чужого места открыты всем — по правилам и по окнам игр. */
function revealed(kind, S, p) {
  switch (kind) {
    case "poker": {
      // Вскрываются только дошедшие до вскрытия; если все спасовали — никто
      const live = S.players.filter(x => !x.folded);
      return S.phase === "showdown" && !p.folded && live.length > 1;
    }
    case "blackjack": return S.phase === "result";
    case "durak":
    case "uno":       return S.phase === "gameover";
  }
  return false;
}

/**
 * Копия состояния для user. kind: poker | blackjack | durak | uno | dle.
 * activePlayers — активные пользователи-не-ГМы (для правила свободного места).
 */
export function viewFor(kind, S, user, activePlayers) {
  if (user?.isGM) return S;
  if (kind === "dle") return dleView(S, (i) => ownsSeat(kind, S.players, i, user, activePlayers));
  const V = structuredClone(S);
  V.deck = (S.deck || []).map(() => HIDDEN_CARD);
  V.players = (V.players || []).map((p, i) => {
    if (ownsSeat(kind, S.players, i, user, activePlayers) || revealed(kind, S, S.players[i])) return p;
    const q = { ...p, hand: (p.hand || []).map(() => HIDDEN_CARD) };
    // Сила руки тоже выдаёт карты — до вскрытия её нет
    delete q.handRank;
    return q;
  });
  // Закрытая карта дилера
  if (kind === "blackjack" && V.dealer?.hidden && V.dealer.hand?.length > 1)
    V.dealer.hand = V.dealer.hand.map((c, i) => (i === 1 ? HIDDEN_CARD : c));
  return V;
}
