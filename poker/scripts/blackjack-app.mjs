// ============================================================
// Card Games VTT — scripts/blackjack-app.mjs
// ============================================================

import { bus, L, LF, esc, gmSeat, parseAmount } from "./bus.mjs";
import { bjTotal, bjMaxBet, bjDoubleExtra } from "./blackjack-game.mjs";
import { TableApp } from "./table-app.mjs";
import { fmt }      from "./currency.mjs";
import { stageHTML, actorImg } from "./table-stage.mjs";

export class BlackjackApp extends TableApp {
  static KIND = "blackjack";
  static DEFAULT_OPTIONS = { id: "blackjack-app", window: { title: "POKER.Game.Blackjack" } };

  _drawTable(root, S) {
    const isGM = game.user.isGM, myIdx = this._mySeat(S), me = S.players[myIdx];
    const turn = S.phase === "playing" ? S.currentPlayerIdx : -1;
    const F = (v) => fmt(v, S.stakes);

    // Дилер — в середине стола: его карты, сумма и банк
    const cards = S.dealer.hand.map((c, i) => this._card(c, { hidden: i === 1 && S.dealer.hidden })).join("");
    const center = `<div class="cg-bj-dealer">
      <div class="hand-cards">${cards || `<div class="cg-center-empty">${L("BJ.Dealer")}</div>`}</div>
      <div><span class="cg-bj-total">${L("BJ.Dealer")} · ${S.dealer.hidden ? "?" : bjTotal(S.dealer.hand)}</span>
        <span class="cg-bj-total${S.dealerBank < 20 ? " bust" : ""}">${L("P.Bank")} ${F(S.dealerBank)}</span></div>
    </div>`;

    const seats = S.players.map((p, i) => {
      const isMe = i === myIdx, isTurn = i === turn, npc = isGM && gmSeat(p), total = bjTotal(p.hand);
      const show = isGM || isMe || S.phase === "result";
      return {
        cls: `${isTurn ? " active" : ""}${total > 21 ? " folded" : ""}${p.isWinner ? " winner" : ""}${isMe ? " is-me" : ""}`,
        img: actorImg(p.actorId), name: p.name + (isMe ? ` (${L("Table.You")})` : ""), gold: F(p.platinum), kind: "poker",
        tags: [
          isTurn ? `<span class="cg-tag">${L("Table.Turn")}</span>` : "",
          p.hand.length && show ? `<span class="cg-tag${total > 21 ? " warn" : total === 21 ? " good" : ""}">${total}</span>` : "",
          npc ? `<span class="cg-tag dim">NPC</span>` : "",
        ],
        extra: (p.result ? `<div style="color:${p.isWinner ? "#bfe3a0" : p.isPush ? "#f0cf86" : "#f0a070"}">${esc(p.result)}</div>` : "")
          + this._seatControls(S, p, i, { isTurn, npc, isMe, F }),
        bet: p.bet > 0 ? F(p.bet) : "",
        hand: p.hand.map(c => this._card(c, { hidden: !show })),
      };
    });

    this._paint(root, stageHTML({ seats, viewer: Math.max(0, myIdx), center, maxHand: 3 }), {
      title: L("Game.Blackjack"), last: esc(S.log[0]),
      panels: { log: this._logPanel(S), rules: { icon: "fa-solid fa-book", title: L("BJ.Rules"), html: this._rules() } },
      actions: this._actions(S, me, turn === myIdx, isGM, F),
    });
    this._bind(root);
  }

  _seatControls(S, p, i, { isTurn, npc, isMe, F }) {
    if (S.phase === "betting" && !p.bet && !p.sittingOut && (isMe || npc)) return `<div class="npc-controls">
      <input type="text" class="bj-bet-inp" data-keep="bet-${i}" placeholder="${LF("BJ.BetUpTo", { n: F(Math.min(p.platinum, bjMaxBet(S))) })}">
      <button class="bj-bet-btn sm g" data-idx="${i}">${L("BJ.PlaceBetBtn")}</button>
    </div>`;
    if (isTurn && npc) return `<div class="npc-controls">
      <button class="bj-act sm g" data-idx="${i}" data-act="playerHit">${L("BJ.NpcHit")}</button>
      <button class="bj-act sm" data-idx="${i}" data-act="playerStand">${L("BJ.NpcStand")}</button>
      ${p.hand.length === 2 && bjDoubleExtra(S, p) ? `<button class="bj-act sm o" data-idx="${i}" data-act="playerDouble">×2</button>` : ""}
    </div>`;
    return "";
  }

  _actions(S, me, myTurn, isGM, F) {
    if (S.phase === "result") return !isGM ? this._waiting() : `<div class="btn-row">
      <button id="bj-newround" class="g">${L("BJ.NewRound")}</button>
      <button id="bj-lobby">${L("BJ.ChangeGame")}</button></div>`;
    if (S.phase === "betting") return `<div class="hint">${me?.bet ? LF("BJ.BetAccepted", { n: F(me.bet) }) : L("BJ.PlaceBet")}</div>`;
    if (!me || !myTurn) return this._turnHint("BJ.TurnOf", S.players[S.currentPlayerIdx]);
    const i = S.currentPlayerIdx;
    return `<div id="turn-bar">${L("BJ.YourTurn")} <strong style="color:#f0c040">${bjTotal(me.hand)}</strong></div>
      <div class="btn-row">
        <button class="bj-act g" data-idx="${i}" data-act="playerHit">${L("BJ.Hit")}</button>
        <button class="bj-act r" data-idx="${i}" data-act="playerStand">${L("BJ.Stand")}</button>
        ${me.hand.length === 2 && bjDoubleExtra(S, me) ? `<button class="bj-act o" data-idx="${i}" data-act="playerDouble">${L("BJ.Double")}</button>` : ""}
      </div>`;
  }

  _rules() {
    return `<div id="combo-guide">${[["21", "ResBlackjack", "RuleBJDesc"], ["W", "ResWin", "RuleWinDesc"], ["=", "ResPush", "RulePushDesc"],
      ["💥", "ResBust", "RuleBustDesc"], ["17", "ResDealer", "RuleDealerDesc"], ["×2", "ResDouble", "RuleDoubleDesc"]]
      .map(([r, n, d]) => this._rule(r, L(`BJ.${n}`), L(`BJ.${d}`))).join("")}</div>`;
  }

  _bind(root) {
    this._on(root, ".bj-bet-btn", "placeBet", btn => {
      const amount = parseAmount(btn.previousElementSibling.value);
      if (amount > 0) return { playerIdx: Number(btn.dataset.idx), amount };
      ui.notifications.warn(L("BJ.EnterBet"));
      return null;
    });
    root.querySelectorAll(".bj-bet-inp").forEach(inp =>
      inp.addEventListener("keydown", e => { if (e.key === "Enter") inp.nextElementSibling.click(); }));
    root.querySelectorAll(".bj-act").forEach(btn =>
      btn.addEventListener("click", () => this._request(btn.dataset.act, { playerIdx: Number(btn.dataset.idx) })));
    this._on(root, "#bj-newround", "newRound");
    root.querySelector("#bj-lobby")?.addEventListener("click", () => bus.openLobbyForAll());
  }
}
