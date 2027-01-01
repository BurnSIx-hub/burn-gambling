// ============================================================
// Card Games VTT — scripts/uno-game.mjs
// UNO · 108 карт · 2–6 игроков
// v5: Stacking (+2/+4) включён всегда + 14 опциональных хоумрулов.
// Набор правил фиксируется при старте партии (S.rules) — смена
// настроек не влияет на идущую игру.
// ============================================================

import { randomInt } from "../../scripts/rand.mjs";
import { MODULE_ID, bus, L, LF, shuffle, seatNotify, cardIndex } from "./bus.mjs";

export const COLORS = ["red", "yellow", "green", "blue"];
const HAND_LIMIT = 15;
// Каждый круг игрок тратит одну карту: при доборе раз в круг руки не убывали,
// и партия не кончалась никогда.
const PROGRESSIVE_CIRCLES = 5;
const DIGITS = ["0","1","2","3","4","5","6","7","8","9"];

// ── House rules ───────────────────────────────────────────────
// Stacking is NOT here — it is a core rule, always on.
export const UNO_RULE_IDS = [
  "jumpIn",        // вклиниться вне очереди точной копией карты
  "sevenZero",     // 7 — обмен рукой, 0 — все передают руки по кругу
  "twoCards",      // две одинаковые цифры за один ход (Shift+клик)
  "forcePlay",     // есть чем ходить — нельзя брать
  "drawOne",       // взятая карта, если играбельна, играется сразу
  "silentUno",     // не нужно кричать UNO, ловли нет
  "killStop",      // карта того же значения играется вне очереди
  "suddenDeath",   // без подсчёта очков в конце
  "bluff4",        // челлендж блефа на Wild+4
  "progressive",   // каждый полный круг все берут +1
  "emptyPile",     // сброс не перетасовывается
  "doubleReverse", // для 2 игроков Reverse = Skip
  "handLimit",     // максимум 15 карт в руке
  "quitting",      // добровольный выход со сбросом карт
];

export function getUnoRules() {
  const saved = game.settings.get(MODULE_ID, "unoRules") || {};
  const rules = {};
  for (const id of UNO_RULE_IDS) rules[id] = !!saved[id];
  return rules;
}

// Card schema:
//   { color: "red"|"yellow"|"green"|"blue"|"wild", value: "0".."9"|"skip"|"reverse"|"draw2"|"wild"|"wild4" }

function buildUnoDeck() {
  const d = [];
  for (const c of COLORS) {
    d.push({ color: c, value: "0" });                                       // one 0
    for (const v of ["1","2","3","4","5","6","7","8","9"]) {                // two 1-9
      d.push({ color: c, value: v });
      d.push({ color: c, value: v });
    }
    for (const v of ["skip","reverse","draw2"]) {                           // two of each action
      d.push({ color: c, value: v });
      d.push({ color: c, value: v });
    }
  }
  for (let i = 0; i < 4; i++) d.push({ color: "wild", value: "wild" });
  for (let i = 0; i < 4; i++) d.push({ color: "wild", value: "wild4" });
  return shuffle(d);
}

// Basic playability (no stacking context)
function canPlayUno(card, topColor, topValue) {
  if (card.color === "wild") return true;             // wilds always playable
  if (card.color === topColor) return true;           // color match
  if (card.value === topValue) return true;           // value match
  return false;
}

// Full playability for the ACTIVE player, including the +2/+4 stack:
// while a draw stack is pending only the same draw card may be played.
export function canPlayUnoFull(card, S) {
  if (S.pendingDraw > 0) {
    if (S.pendingType === "draw2") return card.value === "draw2";
    if (S.pendingType === "wild4") return card.value === "wild4" && !S.rules?.bluff4;
    return false;
  }
  const top = S.discard[S.discard.length - 1];
  return canPlayUno(card, S.topColor, top?.value);
}

export const unoKey = (c) => `${c.color}:${c.value}`;

/** Вклиниться вне очереди (jump-in / kill-stop) можно только на «чистом» столе. */
export function canPlayOutOfTurn(card, S) {
  const top = S.discard[S.discard.length - 1];
  if (S.phase !== "playing" || S.pendingDraw > 0 || !top || card.color === "wild" || card.value !== top.value) return false;
  return !!(S.rules.jumpIn && card.color === top.color) || !!(S.rules.killStop && top.color !== "wild");
}

// Card points for the endgame summary (when Sudden Death is off)
function cardPoints(c) {
  if (DIGITS.includes(c.value)) return parseInt(c.value);
  if (c.value === "wild" || c.value === "wild4") return 50;
  return 20; // skip / reverse / draw2
}

export const unoInitialState = () => ({
  phase: "setup",          // setup | playing | needColor | needSwap | challenge | gameover
  rules: {},               // house rules captured at startGame
  players: [],             // { name, actorId, userId, hand: [], saidUno: false }
  deck: [],
  discard: [],             // top card is discard[discard.length-1]
  topColor: "",            // effective color (set on wild via chosen color)
  direction: 1,            // 1 = clockwise (index+1), -1 = counter-clockwise
  activeIdx: 0,            // whose turn
  pendingDraw: 0,          // accumulated +2/+4 stack waiting to be taken
  pendingType: null,       // "draw2" | "wild4" — what can be stacked on top
  pendingWildBy: -1,       // index of player who just played a wild and must choose color
  challenge: null,         // { by, victim, prevColor } — Wild+4 bluff check (rule bluff4)
  swapBy: -1,              // index of player who played a 7 and picks a swap target (rule sevenZero)
  turnCount: 0,            // for the progressive rule
  log: [],
  winnerIdx: -1,
});

export class UnoGame {
  static KIND = "uno";
  constructor(state) { this.S = state ?? unoInitialState(); bus.game = this; }

  push() { bus.sendState(this); }
  log(msg) { this.S.log.unshift(msg); if (this.S.log.length > 60) this.S.log.pop(); }
  _lz(k, d) { return d ? LF(`UNO.${k}`, d) : L(`UNO.${k}`); }

  startGame({ players }) {
    this._start("LogStarted", players.map(p => ({
      name: game.actors.get(p.actorId)?.name ?? L("P.Player"), actorId: p.actorId, userId: p.userId, hand: [], saidUno: false,
    })));
  }

  /** Реванш тем же составом; правила берутся из настроек заново. */
  rematch() {
    if (this.S.phase === "gameover") this._start("LogRematch", this.S.players);
  }

  _start(logKey, players) {
    this.S = unoInitialState();
    this.S.rules = getUnoRules();
    this.S.players = players;
    this.log(this._lz(logKey) + players.map(p => p.name).join(", "));
    this._logActiveRules();
    this._deal();
  }

  _logActiveRules() {
    const on = UNO_RULE_IDS.filter(id => this.S.rules[id]).map(id => L(`UnoRule.${id}`));
    if (on.length) this.log(this._lz("LogRulesOn", { rules: on.join(", ") }));
  }

  _deal() {
    this.S.deck = buildUnoDeck();
    bus.sound("new_round.mp3");
    for (const p of this.S.players) { p.hand = this.S.deck.splice(-7); p.saidUno = false; }
    bus.sound("dealing.mp3", 900);   // после звука нового кона

    // Reveal first card. If wild — pick random color. If action — log and let it take effect.
    let starter = this.S.deck.pop();
    // Wild+4 первой картой не бывает — под низ колоды и тянем дальше
    while (starter.value === "wild4") { this.S.deck.unshift(starter); starter = this.S.deck.pop(); }
    this.S.discard.push(starter);

    if (starter.color === "wild") {
      this.S.topColor = COLORS[randomInt(4)];
      this.log(this._lz("LogStartWild", {color:this._colorRu(this.S.topColor)}));
    } else {
      this.S.topColor = starter.color;
    }

    // Random starting player
    this.S.activeIdx = randomInt(this.S.players.length);
    this.S.phase = "playing";

    // Apply starter's action effect to first player
    if (starter.value === "skip") {
      this.log(this._lz("LogFirstSkip", {name:this.S.players[this.S.activeIdx].name}));
      this.S.activeIdx = this._next(this.S.activeIdx);
    } else if (starter.value === "reverse") {
      this.S.direction = -1;
      this.log(this._lz("LogFirstReverse"));
    } else if (starter.value === "draw2") {
      const p = this.S.players[this.S.activeIdx];
      this._drawCards(p, 2);
      this.log(this._lz("LogFirstDraw2", {name:p.name}));
      this.S.activeIdx = this._next(this.S.activeIdx);
    }

    this.log(this._lz("LogFirstCard", {card:this._cardName(starter),name:this.S.players[this.S.activeIdx].name}));
    this.push();
  }

  _next(from) {
    const n = this.S.players.length;
    return (from + this.S.direction + n) % n;
  }

  _cardName(card) {
    if (!card) return "—";
    const colors = { red:"🔴", yellow:"🟡", green:"🟢", blue:"🔵", wild:"⚫" };
    const values = { skip:"⏭", reverse:"🔄", draw2:"+2", wild:"Wild", wild4:"Wild+4" };
    return `${colors[card.color] ?? ""} ${values[card.value] ?? card.value}`;
  }

  _colorRu(c) {
    return this._lz({ red: "ColorRed", yellow: "ColorYellow", green: "ColorGreen", blue: "ColorBlue" }[c]);
  }

  /** Добирает до count карт и возвращает, сколько взято на самом деле. */
  _drawCards(player, count, silent = false) {
    let got = 0;
    while (got < count) {
      if (this.S.rules.handLimit && player.hand.length >= HAND_LIMIT) {
        this.log(this._lz("LogHandLimit", { name: player.name, n: HAND_LIMIT }));
        break;
      }
      if (!this.S.deck.length) this._reshuffle();
      if (!this.S.deck.length) break;   // карт больше нет нигде
      player.hand.push(this.S.deck.pop());
      got++;
    }
    if (got) { player.saidUno = false; if (!silent) bus.sound("one_card.mp3"); }
    return got;
  }

  _reshuffle() {
    // Empty pile rule: the discard is never reshuffled back
    if (this.S.rules.emptyPile) return;
    if (this.S.discard.length <= 1) return;
    const top = this.S.discard.pop();
    const cards = this.S.discard.splice(0);
    for (const c of cards) if (c.value === "wild" || c.value === "wild4") c.color = "wild";
    this.S.deck = shuffle(cards);
    this.S.discard = [top];
    this.log(this._lz("LogReshuffled"));
  }

  // ── Play a card ─────────────────────────────────────────────
  // second — заодно скинуть вторую такую же цифру (правило twoCards)
  playCard({ playerIdx, cardIdx, card: key, second }) {
    const S = this.S, p = S.players[playerIdx];
    if (S.phase !== "playing" || !p) return;
    const idx = cardIndex(p.hand, cardIdx, key, unoKey);
    const card = p.hand[idx]; if (!card) return;

    if (playerIdx !== S.activeIdx) {
      if (!canPlayOutOfTurn(card, S)) return;
      const jump = S.rules.jumpIn && card.color === S.discard[S.discard.length - 1].color;
      this.log(this._lz(jump ? "LogJumpIn" : "LogKillStop", { name: p.name }));
    } else if (!canPlayUnoFull(card, S)) {
      return seatNotify(S.pendingDraw > 0 ? "UNO.MustStackOrDraw" : "UNO.CantPlay");
    }

    p.hand.splice(idx, 1);
    bus.sound("put_card.mp3");
    let played = card;
    S.discard.push(played);
    this.log(this._lz("LogPlays", { name: p.name, card: this._cardName(played) }));

    if (second && S.rules.twoCards && DIGITS.includes(card.value)) {
      const j = p.hand.findIndex(c => c.value === card.value);
      if (j >= 0) {
        played = p.hand.splice(j, 1)[0];
        S.discard.push(played);
        this.log(this._lz("LogPlaysSecond", { name: p.name, card: this._cardName(played) }));
      }
    }

    // Последней картой победа засчитывается сразу — цвет выбирать уже незачем
    if (!p.hand.length) return this._win(p);

    if (played.color === "wild") {
      S.pendingWildBy = playerIdx;
      S.phase = "needColor";
      this.push(); return;
    }
    S.topColor = played.color;
    this._postPlay(played, playerIdx, null);
  }

  chooseColor({ playerIdx, color }) {
    if (this.S.phase !== "needColor" || this.S.pendingWildBy !== playerIdx || !COLORS.includes(color)) return;
    const top = this.S.discard[this.S.discard.length - 1];
    const prevColor = this.S.topColor;
    top.color = color;
    this.S.topColor = color;
    this.log(this._lz("LogChooses", {name:this.S.players[playerIdx].name,color:this._colorRu(color)}));
    this.S.pendingWildBy = -1;
    this.S.phase = "playing";
    this._postPlay(top, playerIdx, prevColor);
  }

  _postPlay(played, playerIdx, prevColor) {
    // 7-0 rule: swaps happen before the turn passes
    if (this.S.rules.sevenZero && played.value === "7") {
      this.S.swapBy = playerIdx;
      this.S.phase = "needSwap";
      this.push();
      return;
    }
    if (this.S.rules.sevenZero && played.value === "0") {
      this._rotateHands();
    }

    // Apply action effects
    let nextIdx = this._next(playerIdx);

    switch (played.value) {
      case "skip": {
        this.log(this._lz("LogSkip", {name:this.S.players[nextIdx].name}));
        nextIdx = this._next(nextIdx);
        break;
      }
      case "reverse": {
        this.S.direction *= -1;
        if (this.S.players.length === 2) {
          if (this.S.rules.doubleReverse) {
            // reverse acts as skip — same player goes again
            this.log(this._lz("LogSkipReverse2", {name:this.S.players[nextIdx].name}));
            nextIdx = playerIdx;
          } else {
            nextIdx = this._next(playerIdx);
            this.log(this._lz("LogDirChanged"));
          }
        } else {
          nextIdx = this._next(playerIdx);
          this.log(this._lz("LogDirChanged"));
        }
        break;
      }
      case "draw2": {
        // Core stacking rule: the victim may stack another +2 or take the pile
        this.S.pendingDraw = this.S.pendingDraw + 2;
        this.S.pendingType = "draw2";
        this.log(this._lz("LogStackPlus", { name: this.S.players[nextIdx].name, n: this.S.pendingDraw }));
        break;
      }
      case "wild4": {
        if (this.S.rules.bluff4) {
          // Bluff challenge: the victim may check the bluffer's hand
          this.S.challenge = { by: playerIdx, victim: nextIdx, prevColor };
          this.S.phase = "challenge";
          this.S.activeIdx = nextIdx;
          this.log(this._lz("LogChallengeOffer", { name: this.S.players[nextIdx].name }));
          this.push();
          return;
        }
        this.S.pendingDraw = this.S.pendingDraw + 4;
        this.S.pendingType = "wild4";
        this.log(this._lz("LogStackPlus", { name: this.S.players[nextIdx].name, n: this.S.pendingDraw }));
        break;
      }
      // "wild" and digits: no extra effect
    }

    this.S.activeIdx = nextIdx;
    this._tickTurn();
    this.push();
  }

  _win(p) {
    this.S.winnerIdx = this.S.players.indexOf(p);
    this.S.phase = "gameover";
    this.log(this._lz("LogWin", {name:p.name}));
    // Points summary, unless Sudden Death
    if (!this.S.rules.suddenDeath) {
      let total = 0;
      for (const q of this.S.players) {
        if (q === p || !q.hand.length) continue;
        const pts = q.hand.reduce((s, c) => s + cardPoints(c), 0);
        total += pts;
        this.log(this._lz("LogPoints", { name: q.name, n: pts }));
      }
      if (total > 0) this.log(this._lz("LogPointsTotal", { name: p.name, n: total }));
    }
    bus.sound("new_round.mp3");
    this.push();
  }

  _rotateHands() {
    const n = this.S.players.length;
    const hands = this.S.players.map(q => q.hand);
    for (let i = 0; i < n; i++) {
      const to = (i + this.S.direction + n) % n;
      this.S.players[to].hand = hands[i];
    }
    for (const q of this.S.players) q.saidUno = false;
    this.log(this._lz("LogZeroRotate"));
    bus.sound("dealing.mp3");
  }

  // 7-rule: the player who played a 7 picks whom to swap hands with
  swapHands({ playerIdx, targetIdx }) {
    if (this.S.phase !== "needSwap" || this.S.swapBy !== playerIdx) return;
    const p = this.S.players[playerIdx];
    const t = this.S.players[targetIdx];
    if (!t || targetIdx === playerIdx) return;
    [p.hand, t.hand] = [t.hand, p.hand];
    p.saidUno = false; t.saidUno = false;
    this.log(this._lz("LogSevenSwap", { name: p.name, target: t.name }));
    bus.sound("dealing.mp3");
    this.S.swapBy = -1;
    this.S.phase = "playing";
    this.S.activeIdx = this._next(playerIdx);
    this._tickTurn();
    this.push();
  }

  // Wild+4 bluff challenge (rule bluff4)
  challengeWild4({ playerIdx, doChallenge }) {
    const ch = this.S.challenge;
    if (!ch || this.S.phase !== "challenge" || playerIdx !== ch.victim) return;
    const bluffer = this.S.players[ch.by];
    const victim  = this.S.players[ch.victim];
    this.S.challenge = null;
    this.S.phase = "playing";

    if (!doChallenge) {
      this._drawCards(victim, 4);
      this.log(this._lz("LogChallengeTake", { name: victim.name }));
      this.S.activeIdx = this._next(ch.victim);
    } else {
      // Bluff = the bluffer still had a card of the previous color
      const hadColor = bluffer.hand.some(c => c.color === ch.prevColor);
      if (hadColor) {
        this._drawCards(bluffer, 4);
        this.log(this._lz("LogChallengeBluff", { name: bluffer.name, color: this._colorRu(ch.prevColor) }));
        this.S.activeIdx = ch.victim; // honest challenger plays on
      } else {
        this._drawCards(victim, 6);
        this.log(this._lz("LogChallengeFair", { name: victim.name }));
        this.S.activeIdx = this._next(ch.victim);
      }
    }
    this._tickTurn();
    this.push();
  }

  // Voluntary quit (rule quitting)
  // actorId — кого выводили: пока окно спрашивало, другой мог выйти, и места сдвинулись
  quitGame({ playerIdx, actorId }) {
    if (!this.S.rules.quitting) return;
    if (this.S.phase !== "playing" && this.S.phase !== "needColor") return;
    const p = this.S.players[playerIdx];
    if (!p || p.actorId !== actorId) return;

    // cards go under the discard pile
    this.S.discard.unshift(...p.hand.map(c =>
      (c.value === "wild" || c.value === "wild4") ? { ...c, color: "wild" } : c));
    this.log(this._lz("LogQuit", { name: p.name }));

    // clean pending states tied to this player
    if (this.S.pendingWildBy === playerIdx) {
      // their wild stays on top with a random color
      this.S.pendingWildBy = -1;
      this.S.phase = "playing";
      this.S.topColor = COLORS[randomInt(4)];
      const top = this.S.discard[this.S.discard.length - 1];
      if (top) top.color = this.S.topColor;
    }

    const wasActive = this.S.activeIdx === playerIdx;
    const nextAfter = wasActive ? this._next(playerIdx) : this.S.activeIdx;

    this.S.players.splice(playerIdx, 1);

    // re-point indices after removal
    const fix = idx => (idx > playerIdx ? idx - 1 : idx);
    this.S.activeIdx = fix(nextAfter);
    if (this.S.pendingWildBy >= 0) this.S.pendingWildBy = fix(this.S.pendingWildBy);

    if (this.S.players.length === 1) {
      this._win(this.S.players[0]);
      return;
    }
    this.push();
  }

  // ── Draw ────────────────────────────────────────────────────
  drawCard({ playerIdx }) {
    const S = this.S, p = S.players[playerIdx];
    if (S.phase !== "playing" || playerIdx !== S.activeIdx) return;

    // Pending +2/+4 stack: drawing means taking the whole pile
    if (S.pendingDraw > 0) {
      const n = this._drawCards(p, S.pendingDraw);
      this.log(this._lz("LogStackTaken", { name: p.name, n }));
      S.pendingDraw = 0; S.pendingType = null;
      return this._passTurn(playerIdx);
    }

    // Force play: you must play if you can
    if (S.rules.forcePlay && p.hand.some(c => canPlayUnoFull(c, S))) return seatNotify("UNO.ForcePlayWarn");

    if (!this._drawCards(p, 1)) {
      // Брать нечего (колода пуста) или некуда (лимит руки)
      if (this._stuck()) return this._winByPoints();
      if (!S.deck.length) this.log(this._lz("LogDeckEmptyPass", { name: p.name }));
      return this._passTurn(playerIdx);
    }
    // Взятую карту не называем: журнал общий, её видели бы все
    this.log(this._lz("LogDraws", { name: p.name }));

    // Draw 1 rule: a playable drawn card is played immediately
    const last = p.hand.length - 1;
    if (S.rules.drawOne && canPlayUnoFull(p.hand[last], S)) {
      this.log(this._lz("LogDrawPlay", { name: p.name }));
      return this.playCard({ playerIdx, cardIdx: last });
    }
    this._passTurn(playerIdx);
  }

  _passTurn(from) {
    this.S.activeIdx = this._next(from);
    this._tickTurn();
    this.push();
  }

  /** Тупик: ни у кого нет хода, и никто не может взять карту. */
  _stuck() {
    const S = this.S;
    const noCards = !S.deck.length && (S.rules.emptyPile || S.discard.length <= 1);
    return S.players.every(q => (noCards || (S.rules.handLimit && q.hand.length >= HAND_LIMIT))
      && !q.hand.some(c => canPlayUnoFull(c, S)));
  }

  _winByPoints() {
    const pts = (q) => q.hand.reduce((t, c) => t + cardPoints(c), 0);
    this.log(this._lz("LogStuck"));
    this._win(this.S.players.reduce((a, b) => (pts(b) < pts(a) ? b : a)));
  }

  // Progressive rule: every PROGRESSIVE_CIRCLES-th full circle everyone draws one more card
  _tickTurn() {
    if (!this.S.rules.progressive) return;
    this.S.turnCount++;
    if (this.S.turnCount % (this.S.players.length * PROGRESSIVE_CIRCLES)) return;
    let got = 0;
    for (const q of this.S.players) got += this._drawCards(q, 1, true);
    if (!got) return;
    bus.sound("one_card.mp3");
    this.log(this._lz("LogProgressive"));
  }

  // Player declares UNO (when they will have 1 card after current play, OR they have 1 already)
  sayUno({ playerIdx }) {
    const S = this.S, p = S.players[playerIdx];
    if (S.rules.silentUno || S.phase === "gameover" || !p || p.saidUno) return;
    if (p.hand.length > 2) return seatNotify("UNO.UnoOnly12");
    p.saidUno = true;
    this.log(this._lz("LogUnoShout", { name: p.name }));
    this.push();
  }

  // Someone catches a player who has 1 card and didn't say UNO → +2 penalty
  catchUno({ targetIdx, playerIdx }) {
    const S = this.S, target = S.players[targetIdx];
    if (S.rules.silentUno || S.phase !== "playing" || !target || targetIdx === playerIdx) return;
    if (target.hand.length !== 1 || target.saidUno) return;
    const n = this._drawCards(target, 2);
    if (!n) target.saidUno = true;     // карт нет — поймали, но штрафовать нечем
    this.log(this._lz("LogCatch", { catcher: S.players[playerIdx]?.name ?? this._lz("Someone"), target: target.name, n }));
    this.push();
  }
}
