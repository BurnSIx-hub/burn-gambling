// ============================================================
// Poker Table VTT — scripts/poker-app.mjs
// Окно покера: подготовка (места и блайнды) и круглый стол.
// ============================================================

import { bus, L, LF, r2, esc, gmSeat, parseAmount } from "./bus.mjs";
import { PokerGame } from "./poker-game.mjs";
import { TableApp }  from "./table-app.mjs";
import { getStakesConfig, isCurrencyMode, fmt } from "./currency.mjs";
import { stageHTML, actorImg, PotCoins } from "./table-stage.mjs";
import { seatsHTML, bindSeats, collectSeats } from "./seat-picker.mjs";

const COMBOS = ["Royal", "StraightFlush", "Quads", "FullHouse", "Flush", "Straight", "Trips", "TwoPair", "Pair", "High"];
const NEXT = { preflop: "flop", flop: "turn", turn: "river" };

export class PokerApp extends TableApp {
  static KIND = "poker";
  static DEFAULT_OPTIONS = { id: "poker-table-app", window: { title: "POKER.Game.Poker" } };

  _coins = new PotCoins();

  // ── Setup ──────────────────────────────────────────────────
  _drawSetup(root) {
    this._coins.reset();
    if (!game.user.isGM) return super._drawSetup(root);
    const stakes = getStakesConfig();
    root.innerHTML = `<div id="setup-area">
      <h2>${L("P.SetupTitle")}<span class="gm-badge">GM</span></h2>
      <div class="setup-hint">
        ${L("P.SetupHint2")}<br>
        <span style="color:#f0c040">${isCurrencyMode(stakes)
          ? LF("P.StakesInfoCurrency", { cur: L(`CurName.${stakes.key}`) })
          : LF("P.StakesInfoChips", { n: stakes.stack })}</span> · ${L("P.SetupHint3")}
      </div>
      ${seatsHTML()}
      <div class="setup-blinds">
        <label>${L("P.SmallBlindLabel")}</label>
        <input type="text" id="sb-input" value="1" style="width:60px">
        <label style="margin-left:14px">${L("P.BigBlindLabel")}</label>
        <input type="text" id="bb-input" value="2" style="width:60px">
        <span class="hint" style="margin-left:10px">${L("P.BlindsHint")}</span>
      </div>
      <div class="btn-row">
        <button id="btn-settings" class="b sm">${L("P.SettingsBtn")}</button>
        <button id="btn-start" class="g" style="font-size:1.1em;padding:10px 32px">${L("P.StartGame")}</button>
      </div>
    </div>`;
    bindSeats(root);
    root.querySelector("#btn-settings").addEventListener("click", () => bus.openSettings());
    root.querySelector("#btn-start").addEventListener("click", () => {
      const players = collectSeats(root); if (!players) return;
      const smallBlind = parseAmount(root.querySelector("#sb-input").value), bigBlind = parseAmount(root.querySelector("#bb-input").value);
      if (!(smallBlind > 0 && bigBlind >= smallBlind)) { ui.notifications.warn(L("P.BadBlinds")); return; }
      new PokerGame().startGame({ players, smallBlind, bigBlind });
      bus.emit("OPEN_TABLE", { kind: "poker" });
    });
  }

  // ── Стол ───────────────────────────────────────────────────
  _drawTable(root, S) {
    const myIdx = this._mySeat(S), viewer = Math.max(0, myIdx);
    const turn = S.phase === "betting" ? S.bettingOrder[0] : -1;
    const F = (v) => fmt(v, S.stakes);

    const stage = stageHTML({
      seats: S.players.map((p, i) => this._seat(p, i, S, { turn, myIdx, F })),
      viewer, dealerIdx: S.dealerIdx,
      center: S.community.length ? S.community.map(c => this._card(c)).join("") : `<div class="cg-center-empty">${L("P.WaitFlop")}</div>`,
      pot: S.pot, potLabel: S.pot > 0 ? `${L("P.Bank")} ${F(S.pot)}` : "", coins: this._coins.html(),
    });
    this._paint(root, stage, {
      title: L("Game.Poker"),
      info: [L(`Phase.${S.phase}`), LF("P.Round", { n: S.roundNum }), LF("P.Blinds", { sb: F(S.smallBlindAmt), bb: F(S.bigBlindAmt) })].join(" · "),
      banner: esc(S.resultBanner), last: esc(S.log[0]),
      panels: {
        log: this._logPanel(S),
        rules: { icon: "fa-solid fa-book", title: L("P.CombosHeader"),
          html: `<div id="combo-guide">${COMBOS.map((k, i) => this._rule(i + 1, L(`Hand.${k}`), L(`P.Combo${k}`))).join("")}</div>` },
        history: { icon: "fa-solid fa-clock-rotate-left", title: L("P.TabHistory"), html: this._history(S, F) },
      },
      actions: this._actions(S, myIdx, turn, F),
    });
    this._coins.sync(root, S.pot, S.players.map(p => p.platinum), viewer, S.bigBlindAmt);
    this._bind(root, S, myIdx);
  }

  _seat(p, i, S, { turn, myIdx, F }) {
    const isGM = game.user.isGM, isMe = i === myIdx, isTurn = i === turn;
    const npc = isGM && gmSeat(p);
    const toCall = r2(S.currentBetLevel - p.roundBet);
    const needCall = S.phase === "betting" && !p.folded && !p.allIn && toCall > 0 && !isTurn;
    const showCards = isGM || isMe || S.phase === "showdown";
    const tag = (on, cls, text) => on ? `<span class="cg-tag${cls}">${text}</span>` : "";
    const controls = npc && isTurn ? `<div class="npc-controls">
      <button class="npc-bet sm${toCall > 0 ? " g" : ""}" data-idx="${i}" data-amount="${toCall}">${L(toCall > 0 ? "P.Call" : "P.Check")}</button>
      <button class="npc-bet sm o" data-idx="${i}" data-amount="${p.platinum}">${L("P.AllIn")}</button>
      <button class="npc-fold sm r" data-idx="${i}">${L("P.FoldBtn")}</button>
    </div>` : "";
    return {
      cls: `${isTurn ? " active" : ""}${p.folded ? " folded" : ""}${p.isWinner ? " winner" : ""}${needCall ? " ncall" : ""}${isMe ? " is-me" : ""}`,
      img: actorImg(p.actorId), name: p.name + (isMe ? ` (${L("Table.You")})` : ""), gold: F(p.platinum), kind: "poker",
      tags: [
        tag(isTurn, "", L("Table.Turn")), tag(p.folded, " dim", L("Table.Fold")), tag(p.allIn, " warn", L("P.AllIn")),
        tag(p.isWinner, " good", L("Table.Winner")), tag(i === S.sbIdx, " cold", "SB"), tag(i === S.bbIdx, " cold", "BB"), tag(npc, " dim", "NPC"),
      ],
      extra: [
        needCall ? `<div>${LF("P.ToCall", { n: F(toCall) })}</div>` : "",
        p.handRank && S.phase === "showdown" ? `<div>${L(`Hand.${p.handRank}`)}</div>` : "",
        controls,
      ].join(""),
      hand: p.folded && !showCards ? [] : p.hand.map(c => this._card(c, { hidden: !showCards })),
      bet: p.currentBet > 0 ? F(p.currentBet) : "",
    };
  }

  _history(S, F) {
    const stats = S.players.map(p => {
      const total = r2(p.sessionWon - p.sessionLost);
      return `<tr><td class="hist-name">${esc(p.name)}</td><td style="color:#80ff80">+${F(p.sessionWon)}</td><td style="color:#ff8080">−${F(p.sessionLost)}</td>
        <td style="color:${total >= 0 ? "#80ff80" : "#ff8080"}">${total >= 0 ? "+" : "−"}${F(Math.abs(total))}</td></tr>`;
    }).join("");
    const rows = S.roundHistory.map(r => `<tr><td style="color:#f0c040">${r.round}</td><td class="hist-name">${esc(r.winner)}</td>
      <td style="color:#80ff80">+${F(r.amount)}</td><td style="color:#7a9060;font-size:.85em">${r.combo ? L(`Hand.${r.combo}`) : ""}</td></tr>`).join("");
    const table = (heads, body) => `<table class="hist-table"><thead><tr>${heads.map(k => `<th>${L(k)}</th>`).join("")}</tr></thead><tbody>${body}</tbody></table>`;
    return `<h3 style="margin:0 0 6px;font-size:13px">${L("P.HistStats")}</h3>
      ${table(["P.Player", "P.HistWon", "P.HistLost", "P.HistTotal"], stats)}
      <h3 style="margin:18px 0 6px;font-size:13px">${L("P.HistRounds")}</h3>
      ${rows ? table(["P.HistRound", "P.HistWinner", "P.Bank", "P.HistCombo"], rows) : `<div class="hint">${L("P.HistoryEmpty")}</div>`}`;
  }

  _actions(S, myIdx, turn, F) {
    const isGM = game.user.isGM, settings = `<button id="btn-settings" class="b sm">⚙</button>`;
    if (S.phase === "showdown") {
      if (!isGM) return this._waiting();
      // На фишки вдвоём с пустым стеком не сыграть; на валюту лист могли пополнить
      const more = isCurrencyMode(S.stakes) || S.players.filter(p => p.platinum > 0).length > 1;
      return `<div class="btn-row"><button id="btn-newgame">${L("P.NewGame")}</button>
        ${more ? `<button id="btn-newround" class="g">${L("P.OneMoreRound")}</button>` : ""}${settings}</div>`;
    }
    if (S.phase !== "betting") return !isGM ? this._waiting() : `<div class="btn-row">
      ${NEXT[S.phase] ? `<button id="btn-street">${L(`P.To_${NEXT[S.phase]}`)}</button>` : `<button id="btn-showdown" class="g">${L("P.Showdown")}</button>`}${settings}</div>`;

    const cur = S.players[turn], me = S.players[myIdx];
    let h = `<div id="turn-bar">${L("P.Turn")} <strong>${esc(cur.name)}</strong>&nbsp;|&nbsp;<span class="pp">${F(cur.platinum)}</span></div>`;
    if (turn === myIdx) {
      const toCall = r2(S.currentBetLevel - me.roundBet);
      h += `${toCall > 0 ? `<div id="call-hint">${L("P.NeedCall")} <span class="pp">${F(toCall)}</span></div>` : ""}
        <div class="bet-row">
          <label>${L("P.BetLabel")}</label>
          <input type="text" id="bet-input" data-keep="bet" placeholder="${LF("P.MinBet", { n: r2(toCall + S.minRaise) })}">
          <span class="hint">${L("P.PlatinumHint")}</span>
        </div>
        <div class="btn-row">
          ${toCall > 0 ? `<button id="btn-call" class="p">${LF("P.CallBtn", { n: F(Math.min(toCall, me.platinum)) })}</button>` : `<button id="btn-call">${L("P.Check")}</button>`}
          <button id="btn-raise" class="g">${L("P.RaiseBtn")}</button>
          <button id="btn-allin" class="o">🔥 ${L("P.AllIn")}</button>
          <button id="btn-fold" class="r">${L("P.FoldBtn")}</button>
        </div>`;
    } else if (!isGM && me && !me.folded) h += this._turnHint("P.WaitTurn", cur);
    if (isGM) h += `<div class="btn-row"><button id="btn-skip-bet" class="b">${L("P.FinishBetting")}</button>${settings}</div>`;
    return h;
  }

  _bind(root, S, myIdx) {
    const me = S.players[myIdx];
    root.querySelector("#btn-settings")?.addEventListener("click", () => bus.openSettings());
    this._on(root, "#btn-call",  "handleBet", () => ({ playerIdx: myIdx, amount: r2(S.currentBetLevel - me.roundBet) }));
    this._on(root, "#btn-allin", "handleBet", () => ({ playerIdx: myIdx, amount: me.platinum }));
    this._on(root, "#btn-fold",  "handleFold", () => ({ playerIdx: myIdx }));
    this._on(root, "#btn-raise", "handleBet", () => {
      const amount = parseAmount(root.querySelector("#bet-input").value);
      if (amount > 0) return { playerIdx: myIdx, amount };
      ui.notifications.warn(L("P.EnterBet"));
      return null;
    });
    root.querySelector("#bet-input")?.addEventListener("keydown", e => { if (e.key === "Enter") root.querySelector("#btn-raise").click(); });

    this._on(root, ".npc-bet",  "handleBet",  el => ({ playerIdx: Number(el.dataset.idx), amount: Number(el.dataset.amount) }));
    this._on(root, ".npc-fold", "handleFold", el => ({ playerIdx: Number(el.dataset.idx) }));
    this._on(root, "#btn-street",   "startBettingRound", () => ({ next: NEXT[S.phase] }));
    this._on(root, "#btn-showdown", "doShowdown");
    this._on(root, "#btn-skip-bet", "finishBettingRound");
    this._on(root, "#btn-newround", "startRound");
    this._on(root, "#btn-newgame",  "resetToSetup");
  }
}
