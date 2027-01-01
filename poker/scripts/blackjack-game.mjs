// ============================================================
// Card Games VTT — scripts/blackjack-game.mjs
// Блэкджек против банка дилера. Деньги ходят только в конце раунда.
// ============================================================

import { bus, L, LF, r2, shuffle, seatNotify } from "./bus.mjs";
import { getStakesConfig, isCurrencyMode, getActorFunds, startingFunds,
         settleFunds, toUnit, fmt } from "./currency.mjs";

const SUITS = ["♠","♥","♦","♣"];
const RANKS = ["2","3","4","5","6","7","8","9","10","J","Q","K","A"];
const DEALER_BANK_DEFAULT = 200;

const buildDeck = () => shuffle(SUITS.flatMap(suit => RANKS.map(rank => ({ rank, suit }))));
const cardValue = (c) => c.rank === "A" ? 11 : (Number(c.rank) || 10);

export function bjTotal(hand) {
  let total = 0, aces = 0;
  for (const c of hand) { if (c.hidden) continue; total += cardValue(c); if (c.rank === "A") aces++; }
  while (total > 21 && aces-- > 0) total -= 10;
  return total;
}

/** Наименьшая ставка: монеты с листа не дробятся. */
const minBet = (S) => isCurrencyMode(S.stakes) ? 1 : 0.5;

/** Потолок ставки: банк поровну на всех, кто играет раунд, — чтобы выиграть мог каждый. */
export function bjMaxBet(S) {
  const n = S.players.filter(p => !p.sittingOut).length || 1;
  return Math.max(minBet(S), Math.floor(S.dealerBank / n));
}
/** Сколько можно доставить при удвоении (0 — удвоить нечем). */
export function bjDoubleExtra(S, p) {
  const atRisk = S.players.reduce((t, q) => t + (q.bet || 0), 0);
  return Math.max(0, toUnit(Math.min(p.bet, p.platinum - p.bet, S.dealerBank - atRisk), S.stakes));
}

export const bjInitialState = () => ({
  phase: "setup",          // setup | betting | playing | result
  stakes: { mode: "none", key: "gp", stack: 1000 }, // captured at startGame
  players: [],
  dealer: { hand: [], hidden: true },
  dealerBank: DEALER_BANK_DEFAULT,
  deck: [], log: [],
  currentPlayerIdx: 0,
  roundNum: 0,
});

export class BlackjackGame {
  static KIND = "blackjack";
  constructor(state) {
    this.S = state ?? bjInitialState(); bus.game = this;
    if (this.S.phase === "dealing") this.S.phase = "result";     // ведущий пропал посреди раздачи: её повторят
  }

  push() { bus.sendState(this); }
  log(msg) { this.S.log.unshift(msg); if (this.S.log.length > 40) this.S.log.pop(); }
  _f(v) { return fmt(v, this.S.stakes); }

  startGame({ players }) {
    const S = this.S, stakes = S.stakes = getStakesConfig();
    const built = [], excluded = [];
    for (const p of players) {
      const actor = p.actorId ? game.actors.get(p.actorId) : null;
      const name = actor?.name ?? L("P.Player");
      const funds = startingFunds(actor, stakes);
      if (funds < minBet(S)) { excluded.push(name); continue; }
      built.push({ name, actorId: p.actorId, userId: p.userId, platinum: funds,
        hand: [], bet: 0, done: false, natural: false, sittingOut: false, result: "", isWinner: false, isPush: false });
    }
    if (excluded.length) {
      const msg = LF("Stakes.Excluded", { names: excluded.join(", ") });
      ui.notifications?.warn(msg);
      this.log(msg);
    }
    if (!built.length) {
      ui.notifications?.warn(L("Stakes.TooFewWithFunds"));
      S.phase = "setup"; this.push(); return;
    }
    S.players = built;
    S.phase = "result";                // отсюда newRound и стартует
    this.log(LF("BJ.LogStart", { n: this._f(S.dealerBank) }));
    this.newRound();
  }

  async newRound() {
    const S = this.S;
    if (S.phase !== "result") return;
    S.phase = "dealing";               // второй клик «Новый раунд» сюда уже не войдёт
    await this._saved;
    const stop = (msg) => { ui.notifications?.warn(msg); this.log(msg); S.phase = "result"; this.push(); };
    if (S.dealerBank < minBet(S)) return stop(L("BJ.BankEmpty"));
    S.roundNum++;
    S.deck = buildDeck();
    S.dealer = { hand: [], hidden: true };
    S.currentPlayerIdx = 0;
    for (const p of S.players) {
      if (isCurrencyMode(S.stakes)) p.platinum = getActorFunds(game.actors.get(p.actorId), S.stakes);   // персонажа удалили — играть не на что
      p.hand = []; p.bet = 0; p.result = "";
      p.natural = p.isWinner = p.isPush = false;
      // broke players sit the round out instead of blocking the deal
      p.done = p.sittingOut = p.platinum < minBet(S);
      if (p.sittingOut) { p.result = "—"; this.log(LF("Stakes.SitOut", { name: p.name })); }
    }
    if (S.players.every(p => p.sittingOut)) return stop(L("Stakes.TooFewWithFunds"));
    S.phase = "betting";
    bus.sound("new_round.mp3");
    this.log(LF("BJ.LogRound", { n: S.roundNum, bank: this._f(S.dealerBank) }));
    this.push();
  }

  placeBet({ playerIdx, amount }) {
    const S = this.S, p = S.players[playerIdx];
    if (S.phase !== "betting" || !p || p.sittingOut || p.bet > 0) return;
    amount = Number(amount);
    if (!(amount > 0)) return;
    const max = bjMaxBet(S);
    if (amount > max && p.platinum > max) seatNotify("BJ.BetCapped", { n: this._f(max) });
    p.bet = toUnit(Math.min(Math.max(minBet(S), amount), p.platinum, max), S.stakes);
    this.log(LF("BJ.LogBet", { name: p.name, n: this._f(p.bet) }));
    if (S.players.every(q => q.bet > 0 || q.sittingOut)) this._dealInitial();
    else this.push();
  }

  _dealInitial() {
    const S = this.S;
    S.phase = "playing";
    bus.sound("dealing.mp3");
    for (const p of S.players) {
      if (p.sittingOut) continue;
      p.hand = [S.deck.pop(), S.deck.pop()];
      if (bjTotal(p.hand) === 21) { p.done = p.natural = true; this.log(LF("BJ.LogBJ", { name: p.name })); }
    }
    S.dealer.hand = [S.deck.pop(), S.deck.pop()];
    this._advance(0);
  }

  /** Ход — первому из неоконченных мест начиная с from; таких нет — дилеру. */
  _advance(from) {
    const S = this.S, next = S.players.findIndex((p, i) => i >= from && !p.done);
    if (next < 0) return this._dealerTurn();
    S.currentPlayerIdx = next;
    this.log(LF("BJ.LogTurn", { name: S.players[next].name }));
    this.push();
  }

  _turnOf(idx) {
    const S = this.S;
    return S.phase === "playing" && S.currentPlayerIdx === idx ? S.players[idx] : null;
  }

  _takeCard(p) {
    p.hand.push(this.S.deck.pop());
    bus.sound("put_card.mp3");
    return bjTotal(p.hand);
  }

  playerHit({ playerIdx }) {
    const p = this._turnOf(playerIdx); if (!p) return;
    const total = this._takeCard(p);
    this.log(LF("BJ.LogHit", { name: p.name, total }));
    if (total < 21) return this.push();
    p.done = true;
    this.log(total > 21 ? LF("BJ.LogBust", { name: p.name }) : `🎯 ${p.name} — 21!`);
    this._advance(playerIdx + 1);
  }

  playerStand({ playerIdx }) {
    const p = this._turnOf(playerIdx); if (!p) return;
    p.done = true;
    this.log(LF("BJ.LogStand", { name: p.name, total: bjTotal(p.hand) }));
    this._advance(playerIdx + 1);
  }

  playerDouble({ playerIdx }) {
    const p = this._turnOf(playerIdx); if (!p || p.hand.length !== 2) return;
    const extra = bjDoubleExtra(this.S, p);
    if (!extra) return seatNotify("BJ.CantDouble", { name: p.name });
    p.bet = r2(p.bet + extra);
    p.done = true;
    const total = this._takeCard(p);
    this.log(LF("BJ.LogDouble", { name: p.name, bet: this._f(p.bet), total }));
    if (total > 21) this.log(LF("BJ.LogBust", { name: p.name }));
    this._advance(playerIdx + 1);
  }

  _dealerTurn() {
    const S = this.S;
    S.dealer.hidden = false;
    bus.sound("put_card.mp3");
    // Добирать незачем, если все перебрали или выиграли с раздачи
    if (S.players.some(p => !p.sittingOut && !p.natural && bjTotal(p.hand) <= 21))
      while (bjTotal(S.dealer.hand) < 17) S.dealer.hand.push(S.deck.pop());
    this.log(LF("BJ.LogDealerTotal", { n: bjTotal(S.dealer.hand) }));
    this._resolve();
  }

  _resolve() {
    const S = this.S, dt = bjTotal(S.dealer.hand), dealerNatural = dt === 21 && S.dealer.hand.length === 2;
    const nets = [], losers = [], winners = [];
    for (const p of S.players) {
      if (p.sittingOut) continue;
      const pt = bjTotal(p.hand);
      if (pt > 21)                                            losers.push([p, LF("BJ.BustN", { n: pt })]);
      else if (p.natural && !dealerNatural)                   winners.push([p, toUnit(p.bet * 1.5, S.stakes)]);
      else if (dealerNatural && !p.natural)                   losers.push([p, LF("BJ.LoseN", { pt, dt })]);
      else if (dt > 21 || pt > dt)                            winners.push([p, p.bet]);
      else if (pt === dt) { p.isPush = true; p.result = LF("BJ.PushN", { n: pt }); this.log(LF("BJ.LogPush", { name: p.name })); }
      else                                                    losers.push([p, LF("BJ.LoseN", { pt, dt })]);
    }
    // Сначала проигравшие пополняют банк, потом он платит
    for (const [p, result] of losers) {
      p.result = result;
      p.platinum = r2(p.platinum - p.bet);
      S.dealerBank = r2(S.dealerBank + p.bet);
      nets.push({ actorId: p.actorId, name: p.name, net: -p.bet });
      this.log(LF("BJ.LogLose", { name: p.name, n: this._f(p.bet) }));
    }
    for (const [p, win] of winners) {
      const paid = Math.min(win, S.dealerBank), n = this._f(paid);
      p.isWinner = true;
      p.result = LF(p.natural ? "BJ.BJPlus" : "BJ.WinPlus", { n });
      p.platinum = r2(p.platinum + paid);
      S.dealerBank = r2(S.dealerBank - paid);
      nets.push({ actorId: p.actorId, name: p.name, net: paid });
      this.log(LF(p.natural ? "BJ.LogBJWin" : "BJ.LogWin", { name: p.name, n }));
    }
    if (S.dealerBank < minBet(S)) this.log(L("BJ.BankEmpty"));
    S.phase = "result";
    this.push();
    this._saved = settleFunds(nets, S.stakes, { bank: true }).then((lack) => {
      if (!lack) return;
      S.dealerBank = Math.max(0, r2(S.dealerBank - lack));       // проигравший отдал не всё
      this.push();
    });
  }
}
