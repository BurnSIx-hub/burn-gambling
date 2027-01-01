// ============================================================
// Card Games VTT — scripts/uno-app.mjs
// ============================================================

import { bus, L, LF, esc, gmSeat } from "./bus.mjs";
import { COLORS, UNO_RULE_IDS, canPlayUnoFull, canPlayOutOfTurn, unoKey } from "./uno-game.mjs";
import { TableApp } from "./table-app.mjs";
import { stageHTML, actorImg } from "./table-stage.mjs";

const SYMBOLS = { skip: "⏭", reverse: "🔄", draw2: "+2", wild: "★", wild4: "+4" };
const COLOR_NAME = { red: "UNO.Red", yellow: "UNO.Yellow", green: "UNO.Green", blue: "UNO.Blue" };

export class UnoApp extends TableApp {
  static KIND = "uno";
  static DEFAULT_OPTIONS = { id: "uno-app", window: { title: "POKER.Game.Uno" } };

  _showOthers = true;     // ГМ: показывать карты чужих

  _drawTable(root, S) {
    const isGM = game.user.isGM, myIdx = this._mySeat(S), R = S.rules, over = S.phase === "gameover";
    const top = S.discard[S.discard.length - 1];
    const mine = (i) => i === myIdx || (isGM && gmSeat(S.players[i]));   // этим местом распоряжаюсь я

    const seats = S.players.map((p, i) => {
      const isMe = i === myIdx, npc = isGM && gmSeat(p), isTurn = !over && i === S.activeIdx;
      const show = over || mine(i) || (isGM && this._showOthers);
      const hand = p.hand.map((c, ci) => {
        if (!show) return this._unoBack();
        let cls = "";
        if (mine(i) && S.phase === "playing") {
          if (isTurn) cls = canPlayUnoFull(c, S) ? " uno-playable" : " uno-unplayable";
          else if (canPlayOutOfTurn(c, S)) cls = " uno-playable";
        }
        return this._unoCard(c, cls, `data-cidx="${ci}" data-pidx="${i}"`);
      });
      const one = p.hand.length === 1 && !R.silentUno && !over;
      const tag = (on, cls, text, tip = "") => on ? `<span class="cg-tag ${cls}" ${tip ? `data-tooltip="${tip}"` : ""}>${text}</span>` : "";
      const btn = (on, act, cls, text, tip = "") => on ? `<button class="${act} sm ${cls}" data-idx="${i}" ${tip ? `data-tooltip="${tip}"` : ""}>${text}</button>` : "";
      const btns = [
        btn(!R.silentUno && !over && p.hand.length <= 2 && !p.saidUno && mine(i), "uno-say", "o", "UNO!", L("UNO.SayUnoTip")),
        // Ловят сидящие за столом и ГМ; самого себя поймать нельзя
        btn(one && !p.saidUno && S.phase === "playing" && !isMe && (isGM || myIdx >= 0), "uno-catch", "r", L("UNO.Catch")),
        btn(R.quitting && mine(i) && (S.phase === "playing" || S.phase === "needColor") && S.players.length > 2, "uno-quit", "", L("UNO.Quit"), L("UNO.QuitTip")),
        btn(npc && isTurn && S.phase === "playing", "uno-draw", "", L("UNO.NpcDraw")),
      ].join("");
      return {
        cls: `${isTurn ? " active" : ""}${isMe ? " is-me" : ""}${over && i === S.winnerIdx ? " winner" : ""}`,
        img: actorImg(p.actorId), name: p.name + (isMe ? ` (${L("Table.You")})` : ""),
        gold: LF("UNO.CardsN", { n: p.hand.length }), kind: "uno", hand,
        tags: [
          tag(isTurn, "", L("Table.Turn")), tag(one && p.saidUno, "good", "UNO!"), tag(one && !p.saidUno, "warn", L("UNO.MissedUno"), L("UNO.MissedUnoTip")),
          tag(over && i === S.winnerIdx, "good", L("UNO.WinBadge")), tag(npc, "dim", "NPC"),
        ],
        extra: btns && `<div class="npc-controls">${btns}</div>`,
      };
    });

    const picker = (title, buttons) => `<div class="uno-color-picker">
      <div class="uno-color-picker-title">${title}</div><div class="uno-color-picker-grid">${buttons}</div></div>`;
    const colorPicker = S.phase === "needColor" && (isGM || S.pendingWildBy === myIdx)
      ? picker(L("UNO.PickColorTitle"), COLORS.map(c => `<button class="uno-color-btn uno-pill-${c}" data-color="${c}">${L(COLOR_NAME[c])}</button>`).join("")) : "";
    const swapPicker = S.phase === "needSwap" && mine(S.swapBy)
      ? picker(L("UNO.PickSwapTitle"), S.players.map((q, i) => i === S.swapBy ? ""
        : `<button class="uno-color-btn uno-swap-btn" data-target="${i}">${esc(q.name)} (${q.hand.length})</button>`).join("")) : "";
    const center = `<div class="uno-table">
      <div class="uno-pile"><div class="uno-card-back" data-idx="${S.activeIdx}" data-tooltip="${L("UNO.DrawCard")}">UNO</div>
        <div class="cg-center-empty">${LF("UNO.DeckLabel", { n: S.deck.length })}</div></div>
      <div class="uno-pile">${this._unoCard(top)}<div class="uno-color-pill uno-pill-${S.topColor}">${L(COLOR_NAME[S.topColor])}</div></div>
    </div>${colorPicker}${swapPicker}`;

    this._paint(root, stageHTML({ seats, viewer: Math.max(0, myIdx), center, maxHand: 5 }), {
      title: "UNO", info: L(S.direction === 1 ? "UNO.Clockwise" : "UNO.CounterCw"),
      last: S.pendingDraw > 0 && S.phase === "playing"
        ? LF("UNO.StackBanner", { n: S.pendingDraw, name: esc(S.players[S.activeIdx].name) }) : esc(S.log[0]),
      banner: over ? LF("UNO.WinnerBanner", { name: esc(S.players[S.winnerIdx].name) }) : "",
      panels: { log: this._logPanel(S), rules: { icon: "fa-solid fa-book", title: L("BJ.Rules"), html: this._rules(R, isGM) } },
      actions: this._actions(S, myIdx, isGM, mine),
    });
    this._bind(root, S, myIdx, mine);
  }

  _unoCard(card, cls = "", attrs = "") {
    if (card.hidden) return this._unoBack();
    const sym = SYMBOLS[card.value] ?? card.value;
    return `<div class="uno-card uno-${card.color}${cls}" ${attrs}>
      <div class="uno-corner uno-tl">${sym}</div><div class="uno-center">${sym}</div><div class="uno-corner uno-br">${sym}</div>
    </div>`;
  }
  _unoBack() { return `<div class="uno-card uno-back"><div class="uno-center uno-logo">UNO</div></div>`; }

  _rules(R, isGM) {
    const on = UNO_RULE_IDS.filter(id => R[id]);
    return `<div id="combo-guide">
      ${[["▶", L("UNO.PhasePlay"), "RulePlay"], ["⏭", "Skip", "RuleSkip"], ["🔄", "Reverse", "RuleReverse"], ["+2", "Draw 2", "RuleDraw2"],
        ["★", "Wild", "RuleWild"], ["+4", "Wild+4", "RuleWild4"], ["🔊", "UNO!", "RuleUno"]].map(([r, n, d]) => this._rule(r, n, L(`UNO.${d}`))).join("")}
      ${on.length ? `<div class="cg-house"><b>${L("UNO.HomeRulesHeader")}</b>
        ${on.map(id => `<div data-tooltip="${L(`UnoRuleDesc.${id}`)}">• ${L(`UnoRule.${id}`)}</div>`).join("")}</div>` : ""}
      ${isGM ? `<label class="cg-check"><input type="checkbox" id="uno-show-others" ${this._showOthers ? "checked" : ""}><span>${L("UNO.ShowOthers")}</span></label>` : ""}
    </div>`;
  }

  _actions(S, myIdx, isGM, mine) {
    const ask = (k) => `<div class="hint" style="color:#ffcc40">${L(k)}</div>`;
    switch (S.phase) {
      case "gameover": return !isGM ? `<div class="hint">${L("UNO.GameOver")}</div>` : `<div class="btn-row">
        <button id="uno-rematch" class="g">${L("UNO.RematchBtn")}</button>
        <button id="uno-newgame" class="b">${L("DK.NewGameBtn")}</button>
        <button id="uno-lobby">${L("DK.ChangeGameBtn")}</button></div>`;
      case "needColor": {
        const by = S.players[S.pendingWildBy];
        return S.pendingWildBy === myIdx ? ask("UNO.PickColor") : this._turnHint(isGM ? "UNO.PickColorNpc" : "UNO.WaitColor", by);
      }
      case "needSwap": return mine(S.swapBy) ? ask("UNO.PickSwap") : this._turnHint("UNO.WaitSwap", S.players[S.swapBy]);
      case "challenge": {
        const { by, victim } = S.challenge;
        if (!mine(victim)) return this._turnHint("UNO.WaitChallenge", S.players[victim]);
        return `<div id="turn-bar">${LF("UNO.ChallengeAsk", { name: esc(S.players[by].name) })}</div>
          <div class="btn-row"><button class="uno-challenge r" data-yes="1">${L("UNO.ChallengeBtn")}</button>
          <button class="uno-challenge b">${L("UNO.Take4Btn")}</button></div>`;
      }
    }
    if (myIdx !== S.activeIdx) return this._turnHint("UNO.Turn", S.players[S.activeIdx]);
    return `<div class="btn-row"><button class="uno-draw b" data-idx="${myIdx}">${S.pendingDraw > 0 ? LF("UNO.TakeNBtn", { n: S.pendingDraw }) : L("UNO.DrawBtn")}</button></div>
      <div class="hint">${L(S.pendingDraw > 0 ? "UNO.HintStack" : "UNO.HintPlay")}</div>`;
  }

  _bind(root, S, myIdx, mine) {
    const seat = (el) => ({ playerIdx: Number(el.dataset.idx) });
    // Shift+клик — сыграть две одинаковые цифры (правило twoCards)
    root.querySelectorAll(".uno-card[data-cidx]").forEach(el => el.addEventListener("click", (ev) => {
      if (el.classList.contains("uno-unplayable")) { ui.notifications.warn(L(S.pendingDraw > 0 ? "UNO.MustStackOrDraw" : "UNO.CantPlay")); return; }
      if (!el.classList.contains("uno-playable")) return;
      const playerIdx = Number(el.dataset.pidx), cardIdx = Number(el.dataset.cidx), hand = S.players[playerIdx].hand, card = hand[cardIdx];
      const second = ev.shiftKey && S.rules.twoCards && /^\d$/.test(card.value);
      if (second && !hand.some((c, i) => i !== cardIdx && c.value === card.value)) ui.notifications.warn(L("UNO.NoSecondCard"));
      this._request("playCard", { playerIdx, cardIdx, card: unoKey(card), second });
    }));
    this._on(root, ".uno-draw", "drawCard", seat);
    this._on(root, ".uno-card-back", "drawCard", el => S.phase === "playing" && mine(S.activeIdx) ? seat(el) : null);
    this._on(root, ".uno-color-btn[data-color]", "chooseColor", el => ({ playerIdx: S.pendingWildBy, color: el.dataset.color }));
    this._on(root, ".uno-swap-btn", "swapHands", el => ({ playerIdx: S.swapBy, targetIdx: Number(el.dataset.target) }));
    this._on(root, ".uno-challenge", "challengeWild4", el => ({ playerIdx: S.challenge.victim, doChallenge: !!el.dataset.yes }));
    this._on(root, ".uno-say", "sayUno", seat);
    this._on(root, ".uno-catch", "catchUno", el => ({ playerIdx: myIdx, targetIdx: Number(el.dataset.idx) }));
    root.querySelectorAll(".uno-quit").forEach(el => el.addEventListener("click", async () => {
      const { actorId } = S.players[Number(el.dataset.idx)];
      const ok = await foundry.applications.api.DialogV2.confirm({ window: { title: "POKER.Game.Uno" }, content: `<p>${L("UNO.QuitConfirm")}</p>`, rejectClose: false });
      if (ok) this._request("quitGame", { ...seat(el), actorId });
    }));
    this._on(root, "#uno-rematch", "rematch");
    root.querySelector("#uno-newgame")?.addEventListener("click", () => bus.openLobbyForAll("players"));
    root.querySelector("#uno-lobby")?.addEventListener("click", () => bus.openLobbyForAll());
    root.querySelector("#uno-show-others")?.addEventListener("change", e => { this._showOthers = e.target.checked; this.draw(); });
  }
}
