// ============================================================
// Card Games VTT — scripts/dle-game.mjs
// «Угадай, кто» по мотивам Loldle: классика, картинка, способность.
// Все угадывают одного и того же, каждый на своей доске. Меньше
// промахов — банк твой; поровну — делится; никто — ставки целы.
// ============================================================

import { MODULE_ID, bus, L, LF, r2, seatNotify } from "./bus.mjs";
import { getStakesConfig, isCurrencyMode, getActorFunds, startingFunds, settleFunds, splitAmount, toUnit, fmt } from "./currency.mjs";
import { MODES, makeRiddle, nth, tile, guessHasAbility } from "./dle-data.mjs";

const dleInitialState = () => ({
  phase: "setup",          // setup | prep | loading | playing | result
  mode: "classic", tries: 0,
  stakes: { mode: "none", key: "gp", stack: 1000 },
  ante: 0, pot: 0, roundNum: 0,
  players: [], log: [],
  pool: [], poolKey: "", cols: [], facts: [], secret: null, crops: [], pack: "", used: [],
});

export class DleGame {
  static KIND = "dle";
  constructor(state) {
    this.S = state ?? dleInitialState();
    // Загадку готовил ГМ, который ушёл или перезагрузился: начинаем с выбора
    if (this.S.phase === "loading") this.S.phase = "prep";
    for (const p of this.S.players) p.busy = false;
    bus.game = this;
  }

  push() { bus.sendState(this); }
  log(msg) { this.S.log.unshift(msg); if (this.S.log.length > 40) this.S.log.pop(); }
  _f(v) { return fmt(v, this.S.stakes); }

  startGame({ players, variant }) {
    const S = this.S;
    S.stakes = getStakesConfig();
    S.mode = Object.hasOwn(MODES, variant) ? variant : "classic";
    S.ante = game.settings.get(MODULE_ID, "dleAnte");
    S.players = players.map(({ actorId, userId }) => {
      const actor = game.actors.get(actorId);
      return { name: actor?.name ?? L("P.Player"), actorId, userId, platinum: startingFunds(actor, S.stakes), ...this._clean() };
    });
    S.phase = "prep";
    this.push();
  }
  _clean() { return { rows: [], misses: 0, found: false, done: false, sittingOut: false, isWinner: false, result: "", busy: false }; }

  /** ГМ выбрал другой режим, не выходя в лобби. */
  setMode({ mode }) {
    const S = this.S;
    if (S.phase !== "prep" || !Object.hasOwn(MODES, mode)) return;
    S.mode = mode; this.push();
  }
  toPrep() { if (this.S.phase === "result") { this.S.phase = "prep"; this.push(); } }

  /** Новая загадка. ante приходит с экрана подготовки; без неё — как в прошлый раз. */
  async begin({ ante } = {}) {
    const S = this.S, back = S.phase;
    if (back !== "prep" && back !== "result") return;
    S.phase = "loading";                 // второй клик сюда уже не войдёт
    this.push();
    await this._saved;
    if (ante !== undefined) {
      S.ante = toUnit(Math.max(0, Number(ante) || 0), S.stakes);
      // Помощнику мастера настройки мира могут быть закрыты: взнос тогда просто не запомнится на следующий раз
      try { await game.settings.set(MODULE_ID, "dleAnte", S.ante); } catch (err) { console.warn("burn-gambling | взнос не запомнен", err); }
    }
    const stop = (msg) => { if (bus.game !== this) return; ui.notifications.warn(msg); S.phase = "prep"; this.push(); };
    for (const p of S.players) {
      if (isCurrencyMode(S.stakes)) p.platinum = getActorFunds(game.actors.get(p.actorId), S.stakes);
      Object.assign(p, this._clean());
      p.sittingOut = p.done = p.platinum < S.ante;
    }
    const inGame = S.players.filter(p => !p.sittingOut);
    if (inGame.length < 2) return stop(L("Stakes.TooFewWithFunds"));

    let riddle;
    try { riddle = await makeRiddle(S.mode, S.used, S.players.map(p => p.actorId)); }
    catch (err) { console.error("burn-gambling | загадка не собралась", err); riddle = { error: "DLE.Broken" }; }
    if (bus.game !== this) return;       // пока готовили, стол занял другой
    if (riddle.error) return stop(L(riddle.error));

    Object.assign(S, riddle);
    S.poolKey = foundry.utils.randomID();
    S.used = [riddle.secret.id, ...S.used].slice(0, 60);
    S.tries = MODES[S.mode].tries;
    S.pot = r2(S.ante * inGame.length);
    S.roundNum++;
    S.phase = "playing";
    bus.sound("new_round.mp3");
    this.log(LF("DLE.LogRound", { n: S.roundNum, pot: this._f(S.pot) }));
    for (const p of S.players) if (p.sittingOut) { p.result = "—"; this.log(LF("Stakes.SitOut", { name: p.name })); }
    this.push();
  }

  async guess({ playerIdx, id }) {
    const S = this.S, p = S.players[playerIdx], g = typeof id === "string" && S.pool.find(e => e.id === id);
    if (S.phase !== "playing" || !p || p.done || p.busy || !g) return;
    if (p.rows.some(r => r.id === id)) return seatNotify("DLE.Already", { name: g.name });
    let hit = g.id === S.secret.id, tiles = [];
    if (S.mode === "classic") {
      const f = S.facts.find(m => m.id === id);
      tiles = S.cols.map(c => tile(c, f, S.secret));
    } else {
      if (S.mode === "splash") hit ||= g.img === S.secret.img;     // одно лицо под двумя именами
      else if (!hit) {
        const key = S.poolKey;
        p.busy = true;
        try { hit = await guessHasAbility(id, S.pack, S.secret.ability.key); } finally { p.busy = false; }
        if (bus.game !== this || S.phase !== "playing" || S.poolKey !== key || p.done) return;
      }
      tiles = [{ t: hit ? "=" : "x" }];
    }
    p.rows.unshift({ id, name: g.name, img: S.mode === "splash" ? "" : g.img, tiles, hit });
    if (hit) {
      p.found = p.done = true;
      this.log(nth("DLE.LogFound", { name: p.name, n: p.misses + 1 }));
    } else {
      p.misses++;
      this.log(LF("DLE.LogMiss", { name: p.name, n: p.misses, of: S.tries }));
      if (p.misses >= S.tries) { p.done = true; p.result = L("DLE.OutOfTries"); }
    }
    bus.sound(hit ? "dealing.mp3" : "put_card.mp3");
    this._sweep();
  }

  /** Кто уже не может даже сравняться с лучшим, тот своё отыграл. */
  _sweep() {
    const S = this.S, best = Math.min(...S.players.filter(p => p.found).map(p => p.misses));
    for (const p of S.players) if (!p.done && p.misses > best) { p.done = true; p.result = L("DLE.TooLate"); }
    if (S.players.every(p => p.done)) this._finish(best);
    else this.push();
  }

  /** ГМ не ждёт того, кто задумался или ушёл. */
  finishRound() {
    const S = this.S;
    if (S.phase !== "playing") return;
    for (const p of S.players) if (!p.done) { p.done = true; p.result = L("DLE.Unsolved"); }
    this._sweep();
  }

  _finish(best) {
    const S = this.S, nets = [], inGame = S.players.filter(p => !p.sittingOut);
    const winners = inGame.filter(p => p.found && p.misses === best);
    S.phase = "result";
    this.log(LF("DLE.LogAnswer", { name: S.secret.name }));
    if (winners.length) {
      const shares = splitAmount(S.pot, winners.length);
      for (const p of inGame) {
        const k = winners.indexOf(p), net = r2((k < 0 ? 0 : shares[k]) - S.ante);
        p.platinum = r2(p.platinum + net);
        nets.push({ actorId: p.actorId, net });
        if (k < 0) { if (p.found) p.result = nth("DLE.FoundAt", { n: p.misses + 1 }); continue; }
        p.isWinner = true;
        p.result = S.pot > 0 ? LF("DLE.WinPot", { n: this._f(shares[k]) }) : L("DLE.Win");
        this.log(LF("DLE.LogWin", { name: p.name, n: this._f(shares[k]) }));
      }
    } else this.log(L("DLE.LogNobody"));
    S.pot = 0;
    this.push();
    this._saved = settleFunds(nets, S.stakes);
  }
}
