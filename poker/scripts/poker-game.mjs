// ============================================================
// Poker Table VTT — scripts/poker-game.mjs
// Техасский холдем: блайнды, фишка дилера, побочные банки, история.
// Все ходы меняют состояние синхронно, лист персонажа пишется один раз
// в конце кона — поэтому двойной клик ничего не списывает дважды.
// ============================================================

import { bus, L, LF, r2, shuffle, seatNotify } from "./bus.mjs";
import { getStakesConfig, isCurrencyMode, getActorFunds, startingFunds,
         settleFunds, splitAmount, toUnit, fmt } from "./currency.mjs";

const SUITS = ["♠","♥","♦","♣"];
const RANKS = ["2","3","4","5","6","7","8","9","10","J","Q","K","A"];
const STREETS = { flop: 3, turn: 1, river: 1 };            // сколько карт открывает улица
const PREV = { flop: "preflop", turn: "flop", river: "turn" };

const buildDeck = () => shuffle(SUITS.flatMap(suit => RANKS.map(rank => ({ rank, suit }))));
const rankVal = (r) => RANKS.indexOf(r);

// Имя комбинации — ключ POKER.Hand.*, переводит его окно у каждого клиента
function handRank(cards) {
  const rv = cards.map(c => rankVal(c.rank)).sort((a, b) => b - a);
  const flush = cards.every(c => c.suit === cards[0].suit);
  const wheel = rv[0] === 12 && rv[1] === 3 && rv[2] === 2 && rv[3] === 1 && rv[4] === 0;
  const straight = wheel || rv.every((v, i) => i === 0 || rv[i - 1] - v === 1);
  const high = wheel ? 3 : rv[0];
  const cnt = {};
  for (const v of rv) cnt[v] = (cnt[v] || 0) + 1;
  const groups = Object.entries(cnt).map(([v, f]) => ({ v: Number(v), f })).sort((a, b) => b.f - a.f || b.v - a.v);
  const [f1, f2] = groups.map(g => g.f);
  const tb = groups.map(g => g.v);
  if (flush && straight)      return { score: 8, name: high === 12 ? "Royal" : "StraightFlush", tiebreak: [high] };
  if (f1 === 4)               return { score: 7, name: "Quads",     tiebreak: tb };
  if (f1 === 3 && f2 === 2)   return { score: 6, name: "FullHouse", tiebreak: tb };
  if (flush)                  return { score: 5, name: "Flush",     tiebreak: rv };
  if (straight)               return { score: 4, name: "Straight",  tiebreak: [high] };
  if (f1 === 3)               return { score: 3, name: "Trips",     tiebreak: tb };
  if (f1 === 2 && f2 === 2)   return { score: 2, name: "TwoPair",   tiebreak: tb };
  if (f1 === 2)               return { score: 1, name: "Pair",      tiebreak: tb };
  return { score: 0, name: "High", tiebreak: rv };
}
function compareHands(a, b) {
  if (a.score !== b.score) return a.score - b.score;
  for (let i = 0; i < a.tiebreak.length; i++) if (a.tiebreak[i] !== b.tiebreak[i]) return a.tiebreak[i] - b.tiebreak[i];
  return 0;
}
/** Лучшая пятёрка из семи карт: перебираем пары, которые не берём. */
export function bestHand(cards) {
  if (cards.length <= 5) return handRank(cards);
  let best = null;
  for (let i = 0; i < cards.length; i++) for (let j = i + 1; j < cards.length; j++) {
    const h = handRank(cards.filter((_, k) => k !== i && k !== j));
    if (!best || compareHands(h, best) > 0) best = h;
  }
  return best;
}

export const initialState = () => ({
  phase: "setup",          // setup | betting | preflop | flop | turn | river | showdown
  bettingFor: null,
  stakes: { mode: "none", key: "gp", stack: 1000 }, // captured at startGame
  players: [], deck: [], community: [],
  pot: 0, currentBetLevel: 0,
  minRaise: 0,             // наименьший рейз сверх уже стоящей ставки
  bettingOrder: [],        // очередь тех, кому ещё ходить; первый — чей ход
  log: [], resultBanner: "",
  dealerIdx: 0, sbIdx: -1, bbIdx: -1,
  smallBlindAmt: 1, bigBlindAmt: 2,
  roundHistory: [],        // [{round, winner, amount, combo}]
  roundNum: 0,
});

export class PokerGame {
  static KIND = "poker";
  constructor(state) {
    this.S = state ?? initialState(); bus.game = this;
    if (this.S.phase === "dealing") this.S.phase = "showdown";   // ведущий пропал посреди раздачи: её повторят
  }

  push() { bus.sendState(this); }
  addLog(msg) { this.S.log.unshift(msg); if (this.S.log.length > 80) this.S.log.pop(); }
  _f(v) { return fmt(v, this.S.stakes); }

  startGame({ players, smallBlind = 1, bigBlind = 2 }) {
    const S = this.S, stakes = S.stakes = getStakesConfig();
    if (isCurrencyMode(stakes)) { smallBlind = Math.max(1, toUnit(smallBlind, stakes)); bigBlind = Math.max(smallBlind, toUnit(bigBlind, stakes)); }
    const built = [], excluded = [];
    for (const p of players) {
      const actor = p.actorId ? game.actors.get(p.actorId) : null;
      const name = actor?.name ?? L("P.Player");
      const funds = startingFunds(actor, stakes);
      // currency mode: don't seat players who can't cover the big blind
      if (isCurrencyMode(stakes) && funds < bigBlind) { excluded.push(name); continue; }
      built.push({
        name, actorId: p.actorId, userId: p.userId, platinum: funds,
        hand: [], folded: false, allIn: false, currentBet: 0, roundBet: 0,
        isWinner: false, handRank: "", checkedThisRound: false,
        sessionWon: 0, sessionLost: 0,
      });
    }
    if (excluded.length) {
      const msg = LF("Stakes.Excluded", { names: excluded.join(", ") });
      ui.notifications?.warn(msg);
      this.addLog(msg);
    }
    if (built.length < 2) {
      ui.notifications?.warn(L("Stakes.TooFewWithFunds"));
      S.phase = "setup"; this.push(); return;
    }
    S.players = built;
    S.smallBlindAmt = smallBlind;
    S.bigBlindAmt = bigBlind;
    S.phase = "showdown";              // отсюда startRound и стартует
    this.addLog(LF("P.LogStart", { sb: this._f(smallBlind), bb: this._f(bigBlind) }));
    this.startRound();
  }

  async startRound() {
    const S = this.S;
    if (S.phase !== "showdown") return;
    S.phase = "dealing";               // второй клик «Ещё кон» сюда уже не войдёт
    await this._saved;                 // итоги прошлого кона должны лечь на листы
    if (this.S !== S) return;          // пока ждали, ГМ начал новую игру
    S.roundNum++;
    S.deck = buildDeck();
    S.community = []; S.pot = 0; S.resultBanner = "";
    S.currentBetLevel = 0; S.bettingOrder = []; S.sbIdx = S.bbIdx = -1;

    for (const p of S.players) {
      // currency mode: the sheet is the source of truth between hands;
      // chips mode: the virtual stack persists for the whole session
      if (isCurrencyMode(S.stakes)) {
        p.platinum = getActorFunds(game.actors.get(p.actorId), S.stakes);   // персонажа удалили — играть не на что
      }
      p.folded = p.platinum <= 0;      // разорившиеся кон пропускают
      p.hand = p.folded ? [] : [S.deck.pop(), S.deck.pop()];
      p.allIn = p.isWinner = p.checkedThisRound = false;
      p.currentBet = p.roundBet = 0; p.handRank = "";
      if (p.folded) this.addLog(LF("Stakes.Busted", { name: p.name }));
    }
    const live = S.players.filter(p => !p.folded);
    if (live.length < 2) {
      for (const p of S.players) p.hand = [];
      const msg = L("Stakes.TooFewWithFunds");
      ui.notifications?.warn(msg); this.addLog(msg);
      S.phase = "showdown"; this.push(); return;
    }

    // Фишка дилера и блайнды достаются только тем, кто в игре.
    // Вдвоём малый блайнд ставит сам дилер: он первым говорит до флопа.
    S.dealerIdx = this._nextLive(S.roundNum > 1 ? S.dealerIdx : -1);
    S.sbIdx = live.length === 2 ? S.dealerIdx : this._nextLive(S.dealerIdx);
    S.bbIdx = this._nextLive(S.sbIdx);

    bus.sound("dealing.mp3");
    this.addLog(LF("P.LogDealt", { n: S.roundNum, name: S.players[S.dealerIdx].name }));
    this._postBlind(S.sbIdx, S.smallBlindAmt, "P.SmallBlind");
    this._postBlind(S.bbIdx, S.bigBlindAmt, "P.BigBlind");

    S.bettingFor = "preflop";
    S.phase = "betting";
    S.currentBetLevel = S.bigBlindAmt;
    S.minRaise = S.bigBlindAmt;
    this.addLog(LF("P.LogPreFlop", { sb: this._f(S.smallBlindAmt), bb: this._f(S.bigBlindAmt) }));
    // Первым ходит следующий за большим блайндом; блайнды не считаются ходом,
    // поэтому большой блайнд получает слово, даже если все только уравняли.
    this._advanceFrom(S.bbIdx);
  }

  _nextLive(from) {
    const n = this.S.players.length;
    for (let k = 1; k <= n; k++) { const i = (from + k + n) % n; if (!this.S.players[i].folded) return i; }
    return from;
  }

  /** Фишки со стека в банк. */
  _pay(p, amount) {
    const paid = Math.min(amount, p.platinum);
    p.platinum = r2(p.platinum - paid);
    p.roundBet = r2(p.roundBet + paid);
    p.currentBet = r2(p.currentBet + paid);
    this.S.pot = r2(this.S.pot + paid);
    if (p.platinum <= 0) p.allIn = true;
    return paid;
  }

  _postBlind(idx, amount, label) {
    const p = this.S.players[idx];
    this.addLog(`${p.name} — ${L(label)} ${this._f(this._pay(p, amount))}`);
  }

  /** Новая улица: сначала карты на стол, потом торги. */
  startBettingRound({ next }) {
    const S = this.S;
    if (!STREETS[next] || S.phase !== PREV[next]) return;
    const cards = S.deck.splice(0, STREETS[next]);
    S.community.push(...cards);
    bus.sound("put_card.mp3");
    this.addLog(LF("P.LogStreet", { street: L(`Phase.${next}`), cards: cards.map(c => c.rank + c.suit).join(" ") }));

    S.phase = "betting"; S.bettingFor = next;
    S.currentBetLevel = 0; S.minRaise = S.bigBlindAmt;
    for (const p of S.players) { p.roundBet = 0; p.checkedThisRound = false; }
    // После префлопа торговля начинается слева от дилера, а не с места 0
    this._advanceFrom(S.dealerIdx);
  }

  // checkedThisRound — «уже сказал слово в этом круге» (чек, колл, рейз)
  _needsToAct(p) {
    return !p.folded && !p.allIn && (!p.checkedThisRound || p.roundBet < this.S.currentBetLevel);
  }

  /** Очередь — все, кому ещё нужно ходить, по часовой стрелке после fromIdx.
   *  Пустая очередь или один против олл-инов, уравнявший их, — круг закрыт: доплачивать
   *  до ставки, которую соперник внёс не целиком, незачем. */
  _advanceFrom(fromIdx) {
    const S = this.S, n = S.players.length, order = [];
    for (let k = 1; k <= n; k++) { const j = (fromIdx + k) % n; if (this._needsToAct(S.players[j])) order.push(j); }
    const canBet = S.players.filter(p => !p.folded && !p.allIn);
    const rivals = Math.max(0, ...S.players.filter(p => !p.folded && p !== canBet[0]).map(p => p.roundBet));
    if (!order.length || (canBet.length === 1 && canBet[0].roundBet >= rivals)) {
      this.finishBettingRound(); return;
    }
    S.bettingOrder = order;
    this.push();
  }

  _isTurnOf(idx) { return this.S.phase === "betting" && this.S.bettingOrder[0] === idx; }

  handleBet({ playerIdx, amount }) {
    if (!this._isTurnOf(playerIdx)) return; // не его очередь — пакет устарел или подделан
    const S = this.S, p = S.players[playerIdx];
    amount = toUnit(Number(amount), S.stakes);
    if (!(amount >= 0)) return;
    const toCall = r2(S.currentBetLevel - p.roundBet);
    const allIn = amount >= p.platinum;
    if (amount === 0) {
      if (toCall > 0) return;
      this.addLog(LF("P.LogCheck", { name: p.name }));
    } else {
      if (amount < toCall && !allIn) return seatNotify("P.TooSmall", { n: this._f(toCall) });
      const raise = r2(amount - toCall);
      if (raise > 0 && raise < S.minRaise && !allIn)
        return seatNotify("P.TooSmall", { n: this._f(r2(toCall + S.minRaise)) });
      const paid = this._pay(p, amount);
      const isRaise = p.roundBet > S.currentBetLevel;
      if (isRaise) {
        S.minRaise = Math.max(S.minRaise, r2(p.roundBet - S.currentBetLevel));
        S.currentBetLevel = p.roundBet;
      }
      this.addLog(LF("P.LogCallRaise", { name: p.name, action: L(isRaise ? "P.Raise" : "P.CallWord"), amount: this._f(paid), pot: this._f(S.pot) }));
    }
    p.checkedThisRound = true;
    // После рейза очередь заново строится от рейзера: все остальные снова
    // должны ответить, начиная со следующего по кругу.
    this._advanceFrom(playerIdx);
  }

  handleFold({ playerIdx }) {
    if (!this._isTurnOf(playerIdx)) return;
    const p = this.S.players[playerIdx];
    p.folded = true;
    this.addLog(LF("P.LogFold", { name: p.name }));
    if (this.S.players.filter(x => !x.folded).length === 1) this._settle();
    else this._advanceFrom(playerIdx);
  }

  /** Круг торгов закрыт — сам собой или кнопкой ГМа. */
  finishBettingRound() {
    const S = this.S;
    if (S.phase !== "betting") return;
    S.bettingOrder = [];
    S.phase = S.bettingFor;
    this.addLog(LF("P.LogBetsDone", { pot: this._f(S.pot) }));
    this.push();
  }

  doShowdown() {
    if (this.S.phase === "river") this._settle();
  }

  /** Раздел банка: вскрытие или победа последнего, кто не спасовал. */
  _settle() {
    const S = this.S, n = S.players.length;
    S.bettingOrder = [];
    const active = S.players.filter(p => !p.folded);

    // Ставка, которую никто не уравнял, возвращается — это не выигрыш
    const [top, second] = [...S.players].sort((a, b) => b.currentBet - a.currentBet);
    const extra = r2(top.currentBet - second.currentBet);
    if (extra > 0 && !top.folded) {
      top.currentBet = r2(top.currentBet - extra);
      top.platinum = r2(top.platinum + extra);
      S.pot = r2(S.pot - extra);
      if (S.pot > 0) this.addLog(LF("P.LogReturned", { name: top.name, n: this._f(extra) }));
    }

    const showdown = active.length > 1, hands = new Map();
    if (showdown) for (const p of active) {
      const h = bestHand([...p.hand, ...S.community]);
      hands.set(p, h); p.handRank = h.name;
    }
    // Победители — по часовой стрелке от дилера: лишняя фишка уходит ближнему
    const bySeat = (p) => (S.players.indexOf(p) - S.dealerIdx - 1 + n) % n;
    const best = (list) => {
      let ws = [];
      for (const p of list) {
        const c = ws.length && showdown ? compareHands(hands.get(p), hands.get(ws[0])) : 1;
        if (c > 0) ws = [p]; else if (c === 0) ws.push(p);
      }
      return ws.sort((a, b) => bySeat(a) - bySeat(b));
    };

    // Побочные банки: каждый уровень вклада олл-ина — отдельный банк,
    // за который борются только те, кто внёс не меньше этого уровня.
    const won = new Map(), levels = [...new Set(active.map(p => p.currentBet))].sort((x, y) => x - y);
    let prev = 0, left = S.pot, mainWinners = null;
    levels.forEach((lvl, k) => {
      const sum = S.players.reduce((t, p) => t + Math.max(0, Math.min(p.currentBet, lvl) - prev), 0);
      const amount = k === levels.length - 1 ? left : Math.min(left, r2(sum));   // последнему — и вклады спасовавших сверх уровней
      prev = lvl; left = r2(left - amount);
      const ws = best(active.filter(p => p.currentBet >= lvl));
      mainWinners ??= ws;
      splitAmount(amount, ws.length).forEach((v, i) => won.set(ws[i], r2((won.get(ws[i]) || 0) + v)));
    });

    const nets = [];
    for (const p of S.players) {
      const got = won.get(p) || 0, net = r2(got - p.currentBet);
      p.isWinner = got > 0;
      p.platinum = r2(p.platinum + got);
      if (net > 0) p.sessionWon = r2(p.sessionWon + net);
      else p.sessionLost = r2(p.sessionLost - net);
      nets.push({ actorId: p.actorId, name: p.name, net });
    }

    // В баннере и истории — победители главного банка (первого)
    const combo = (p) => p.handRank ? ` · ${L(`Hand.${p.handRank}`)}` : "";
    const names = mainWinners.map(w => w.name).join(" & "), share = won.get(mainWinners[0]) || 0;
    S.resultBanner = LF("P.LogWinSplit", { names, share: this._f(share), combo: combo(mainWinners[0]) });
    for (const [w, sum] of won) if (sum > 0) this.addLog(LF("P.LogWinTake", { names: w.name, share: this._f(sum), combo: combo(w) }));
    S.roundHistory.unshift({ round: S.roundNum, winner: names, amount: share, combo: mainWinners[0].handRank });
    if (S.roundHistory.length > 20) S.roundHistory.pop();

    S.pot = 0; S.phase = "showdown";
    this.push();
    this._saved = settleFunds(nets, S.stakes);
  }

  /** Новая игра. Идущий кон второй ГМ так не сотрёт. */
  resetToSetup() { if (this.S.phase === "showdown") { this.S = initialState(); this.push(); } }
}
