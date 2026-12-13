// ============================================================
// Card Games VTT — scripts/durak-game.mjs
// Подкидной + Переводной Дурак · 36 карт (6–A) · 2–6 игроков
// ============================================================

import { bus, L, LF, shuffle, seatNotify, cardIndex } from "./bus.mjs";

const SUITS = ["♠","♥","♦","♣"];
const RANKS = ["6","7","8","9","10","J","Q","K","A"];

const rv = (card) => RANKS.indexOf(card.rank);
export const cardKey = (c) => c.rank + c.suit;

function canBeat(attack, defense, trumpSuit) {
  if (defense.suit === attack.suit) return rv(defense) > rv(attack);
  return defense.suit === trumpSuit;
}

export const durakInitialState = () => ({
  phase: "setup",       // setup | playing | gameover
  variant: "podkidnoy", // podkidnoy | perevodny
  players: [],
  deck: [],             // раздаётся с конца; козырь лежит первым и уходит последним
  trump: null,
  table: [],            // [{attack, defense|null}]
  attackerIdx: 0,
  defenderIdx: 1,
  translators: [],      // кто переводил в этом заходе (переводной)
  log: [],
  loserIdx: -1,         // -1 после конца партии — ничья
});

/** Ранги, которые можно подкидывать. */
export const tableRanks = (S) => S.table.flatMap(t => [t.attack.rank, t.defense?.rank]).filter(Boolean);

export function nextAlive(S, from) {
  const n = S.players.length;
  for (let i = 1; i <= n; i++) { const idx = (from + i) % n; if (!S.players[idx].outOfGame) return idx; }
  return from;
}

/** Можно ли перевести: ничего не отбито, ранг тот же, а у следующего хватит карт. */
export function canTranslate(S, card) {
  return S.variant === "perevodny" && S.table.length > 0
    && S.table.every(t => !t.defense) && S.table[0].attack.rank === card.rank
    && S.players[nextAlive(S, S.defenderIdx)].hand.length > S.table.length;
}

export class DurakGame {
  static KIND = "durak";
  constructor(state) { this.S = state ?? durakInitialState(); bus.game = this; }

  push() { bus.sendState(this); }
  log(msg) { this.S.log.unshift(msg); if (this.S.log.length > 60) this.S.log.pop(); }

  startGame({ players, variant = "podkidnoy" }) {
    this.S = durakInitialState();
    this.S.variant = variant;
    this.S.players = players.map(p => ({
      name: game.actors.get(p.actorId)?.name ?? L("P.Player"), actorId: p.actorId, userId: p.userId, hand: [], outOfGame: false,
    }));
    this._deal("DK.LogStarted", -1);
  }

  /** Реванш тем же составом: начинает проигравший. */
  rematch() {
    const { players, variant, loserIdx, phase } = this.S;
    if (phase !== "gameover") return;
    this.S = durakInitialState();
    this.S.variant = variant;
    this.S.players = players;
    this._deal("DK.LogRematch", loserIdx);
  }

  _deal(logKey, first) {
    const S = this.S;
    this.log(LF(logKey, { variant: L(S.variant === "perevodny" ? "DK.VPerevod" : "DK.VPodkid") }) + S.players.map(p => p.name).join(", "));
    S.deck = shuffle(SUITS.flatMap(suit => RANKS.map(rank => ({ rank, suit }))));
    S.trump = S.deck[0];
    bus.sound("new_round.mp3");
    for (const p of S.players) { p.hand = S.deck.splice(-6); p.outOfGame = false; }
    bus.sound("dealing.mp3", 900);   // после звука нового кона

    // Первым ходит проигравший, а в новой партии — у кого младший козырь
    const byFool = first >= 0;
    if (!byFool) {
      let min = 99; first = 0;
      S.players.forEach((p, i) => p.hand.forEach(c => { if (c.suit === S.trump.suit && rv(c) < min) { min = rv(c); first = i; } }));
    }
    S.attackerIdx = first;
    S.defenderIdx = nextAlive(S, first);
    S.phase = "playing";
    this.log(LF(byFool ? "DK.LogTrumpFool" : "DK.LogTrump", { card: cardKey(S.trump), name: S.players[first].name }));
    this.push();
  }

  // Any non-defender can attack / подкидывать (подкидной + переводной)
  attack({ playerIdx, cardIdx, card: key }) {
    const S = this.S, p = S.players[playerIdx];
    if (S.phase !== "playing" || !p || p.outOfGame || playerIdx === S.defenderIdx) return;
    // Empty table: only attacker starts the round
    if (!S.table.length && playerIdx !== S.attackerIdx) return;
    const idx = cardIndex(p.hand, cardIdx, key, cardKey);
    const card = p.hand[idx]; if (!card) return;
    if (S.table.length && !tableRanks(S).includes(card.rank)) return seatNotify(p, "DK.OnlySameRank");
    const beaten = S.table.filter(t => t.defense).length;
    if (S.table.length >= Math.min(6, S.players[S.defenderIdx].hand.length + beaten)) return seatNotify(p, "DK.TableFull");

    p.hand.splice(idx, 1);
    bus.sound("put_card.mp3");
    S.table.push({ attack: card, defense: null });
    this.log(LF("DK.LogAttack", { name: p.name, card: cardKey(card) }));
    this.push();
  }

  // Переводной only: defender redirects attack by playing same rank
  translate({ playerIdx, cardIdx, card: key }) {
    const S = this.S, p = S.players[playerIdx];
    if (S.phase !== "playing" || playerIdx !== S.defenderIdx) return;
    const idx = cardIndex(p.hand, cardIdx, key, cardKey);
    const card = p.hand[idx];
    if (!card || !canTranslate(S, card)) return;

    p.hand.splice(idx, 1);
    bus.sound("put_card.mp3");
    S.table.push({ attack: card, defense: null });
    if (!S.translators.includes(playerIdx)) S.translators.push(playerIdx);
    // Переведший сам становится атакующим. Иначе вдвоём атакующий и защитник
    // оказывались одним игроком, и закончить заход было некому.
    S.attackerIdx = playerIdx;
    S.defenderIdx = nextAlive(S, playerIdx);
    this.log(LF("DK.LogTranslate", { name: p.name, card: cardKey(card), target: S.players[S.defenderIdx].name }));
    this.push();
  }

  defend({ playerIdx, cardIdx, card: key, tableIdx }) {
    const S = this.S, p = S.players[playerIdx];
    if (S.phase !== "playing" || playerIdx !== S.defenderIdx) return;
    const slot = S.table[tableIdx];
    if (!slot || slot.defense) return;
    const idx = cardIndex(p.hand, cardIdx, key, cardKey);
    const card = p.hand[idx]; if (!card) return;
    if (!canBeat(slot.attack, card, S.trump.suit))
      return seatNotify(p, "DK.CantBeat", { a: cardKey(slot.attack), d: cardKey(card) });

    p.hand.splice(idx, 1);
    bus.sound("put_card.mp3");
    slot.defense = card;
    this.log(LF("DK.LogDefend", { name: p.name, a: cardKey(slot.attack), d: cardKey(card) }));
    this.push();
  }

  takeCards({ playerIdx }) {
    const S = this.S, p = S.players[playerIdx];
    if (S.phase !== "playing" || playerIdx !== S.defenderIdx || S.table.every(t => t.defense)) return;
    const taken = S.table.flatMap(t => [t.attack, t.defense]).filter(Boolean);
    p.hand.push(...taken);
    this.log(LF("DK.LogTake", { name: p.name, n: taken.length }));
    this._endRound(nextAlive(S, playerIdx));
  }

  // Only the attacker can pass (end the round)
  passTurn({ playerIdx }) {
    const S = this.S;
    if (S.phase !== "playing" || playerIdx !== S.attackerIdx) return;
    if (!S.table.length || S.table.some(t => !t.defense)) return;
    this.log(LF("DK.LogDefended", { name: S.players[S.defenderIdx].name }));
    this._endRound(S.defenderIdx);
  }

  /** Конец захода: добор, вышедшие, новые роли. */
  _endRound(nextAttacker) {
    const S = this.S;
    S.table = [];
    S.translators = [];
    this._refill();
    for (const p of S.players) if (!p.outOfGame && !p.hand.length) {
      p.outOfGame = true;
      this.log(LF("DK.LogWentOut", { name: p.name }));
    }
    const alive = S.players.filter(p => !p.outOfGame);
    if (alive.length <= 1) {
      S.phase = "gameover";
      S.loserIdx = S.players.indexOf(alive[0]);
      this.log(alive.length ? LF("DK.LogFool", { name: alive[0].name }) : L("DK.Draw"));
      this.push(); return;
    }
    S.attackerIdx = S.players[nextAttacker].outOfGame ? nextAlive(S, nextAttacker) : nextAttacker;
    S.defenderIdx = nextAlive(S, S.attackerIdx);
    this.push();
  }

  /** Добор до шести: начинает атаковавший, по кругу, отбивавшийся — последним. */
  _refill() {
    const S = this.S, n = S.players.length, order = [];
    for (let k = 0; k < n; k++) { const i = (S.attackerIdx + k) % n; if (i !== S.defenderIdx) order.push(i); }
    order.push(S.defenderIdx);
    let drew = false;
    for (const i of order) {
      const p = S.players[i];
      while (!p.outOfGame && p.hand.length < 6 && S.deck.length) { p.hand.push(S.deck.pop()); drew = true; }
    }
    if (drew) bus.sound("one_card.mp3");
  }
}
