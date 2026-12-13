// ============================================================
// Card Games VTT — scripts/durak-app.mjs
// ============================================================

import { bus, L, LF, esc, gmSeat } from "./bus.mjs";
import { tableRanks, canTranslate, cardKey } from "./durak-game.mjs";
import { TableApp } from "./table-app.mjs";
import { stageHTML, actorImg } from "./table-stage.mjs";

export class DurakApp extends TableApp {
  static KIND = "durak";
  static DEFAULT_OPTIONS = { id: "durak-app", window: { title: "POKER.DK.Title" } };

  _showOthers = true;     // ГМ: показывать карты чужих
  _slot = -1;             // какую карту стола выбрал отбивающийся

  _drawTable(root, S) {
    const isGM = game.user.isGM, myIdx = this._mySeat(S), over = S.phase === "gameover";
    const isDefender = !over && myIdx === S.defenderIdx;
    if (over || !S.table[this._slot] || S.table[this._slot].defense) this._slot = -1;
    const canPick = !over && (isDefender || (isGM && gmSeat(S.players[S.defenderIdx])));

    const table = S.table.map((slot, ti) => `
      <div class="durak-slot${ti === this._slot ? " selected-slot" : ""}" ${canPick && !slot.defense ? `data-slot="${ti}" style="cursor:pointer"` : ""}>
        ${this._card(slot.attack)}
        ${slot.defense ? `<div class="durak-def-arrow">▼</div>${this._card(slot.defense)}`
          : isDefender ? `<div class="hint" style="font-size:11px;margin-top:4px">${L("DK.PickCard")}</div>` : ""}
      </div>`).join("") || `<div class="cg-center-empty">${L("DK.EmptyTable")}</div>`;
    const trump = `<div class="cg-trump">${this._card(S.trump)}
      <span>${L("DK.TrumpLabel")} ${S.trump.suit}</span><span>${LF("DK.DeckCount", { n: S.deck.length })}</span></div>`;

    const ranks = tableRanks(S);
    const seats = S.players.map((p, i) => {
      const isMe = i === myIdx, npc = isGM && gmSeat(p), mine = isMe || npc;
      const isAtt = !over && i === S.attackerIdx, isDef = !over && i === S.defenderIdx, passed = S.translators.includes(i);
      const fool = over && i === S.loserIdx;
      const show = over || mine || (isGM && this._showOthers);
      const play = mine && !over && !p.outOfGame;
      const hand = p.hand.map((c, ci) => {
        if (!show) return this._card(c, { hidden: true, covered: ci < p.hand.length - 1 });
        const attrs = `data-pidx="${i}" data-cidx="${ci}"`;
        if (play && isDef) return canTranslate(S, c)
          ? this._card(c, { cls: " durak-translate-card", attrs: `${attrs} title="${L("DK.DefendTip")}"`, extra: `<div class="dk-tr-badge">↩</div>` })
          : this._card(c, { cls: " durak-def-card", attrs });
        // Any non-defender can throw: empty table → only attacker; non-empty → matching rank
        if (play && (S.table.length ? ranks.includes(c.rank) : isAtt))
          return this._card(c, { cls: " durak-atk-card", attrs: `${attrs} title="${L("DK.Attack")}"` });
        return this._card(c);
      });
      const tag = (on, cls, text) => on ? `<span class="cg-tag ${cls}">${text}</span>` : "";
      return {
        cls: `${p.outOfGame ? " folded" : isAtt || passed ? " active" : ""}${isMe && !p.outOfGame ? " is-me" : ""}${fool ? " ncall" : ""}`,
        img: actorImg(p.actorId), name: p.name + (isMe ? ` (${L("Table.You")})` : ""),
        gold: LF("DK.CardsN", { n: p.hand.length }), kind: "poker", hand,
        tags: [
          tag(isAtt, "warn", `⚔ ${L("DK.PhaseAttack")}`), tag(isDef, "cold", `🛡 ${L("DK.PhaseDefend")}`), tag(passed && !isDef, "cold", "↩"),
          tag(p.outOfGame, "good", L("DK.OutBadge")), tag(fool, "warn", L("DK.FoolBadge")), tag(npc, "dim", "NPC"),
        ],
        extra: npc && !over && !p.outOfGame ? this._npcControls(S, i) : "",
      };
    });

    const perevod = S.variant === "perevodny";
    const rules = `<div id="combo-guide">
      ${this._rule("⚔", L("DK.PhaseAttack"), L("DK.RuleAttackDesc"))}
      ${this._rule("🛡", L("DK.PhaseDefend"), L("DK.RuleDefendDesc"))}
      ${this._rule("📥", L("DK.PhaseTake"), L("DK.RuleTakeDesc"))}
      ${perevod ? this._rule("↩", L("DK.RuleTranslateName"), L("DK.RuleTranslateDesc")) : this._rule("+", L("DK.RuleThrowName"), L("DK.RuleThrowDesc"))}
      ${isGM ? `<label class="cg-check"><input type="checkbox" id="dk-show-others" ${this._showOthers ? "checked" : ""}><span>${L("DK.ShowOthers")}</span></label>` : ""}
    </div>`;
    this._paint(root, stageHTML({ seats, viewer: Math.max(0, myIdx), center: trump + table, maxHand: 4 }), {
      title: L(perevod ? "DK.PerevTitle" : "DK.PodkidTitle"), last: esc(S.log[0]),
      banner: !over ? "" : S.loserIdx < 0 ? L("DK.Draw") : LF("DK.FoolBanner", { name: esc(S.players[S.loserIdx].name) }),
      panels: { log: this._logPanel(S), rules: { icon: "fa-solid fa-book", title: L("BJ.Rules"), html: rules } },
      actions: this._actions(S, myIdx, isGM),
    });
    this._bind(root);
  }

  _npcControls(S, i) {
    const open = S.table.some(t => !t.defense);
    const btn = (act, cls, text) => `<button class="${act} sm ${cls}" data-idx="${i}">${text}</button>`;
    let h = "";
    if (i === S.defenderIdx && open) h = btn("dk-take", "r", `📥 ${L("DK.PhaseTake")}`);
    else if (i === S.attackerIdx && !open && S.table.length) h = btn("dk-pass", "", L("DK.NpcPass"));
    return h && `<div class="npc-controls">${h}</div>`;
  }

  _actions(S, myIdx, isGM) {
    if (S.phase === "gameover") return !isGM ? this._waiting() : `<div class="btn-row">
      <button id="dk-rematch" class="g">${L("DK.RematchBtn")}</button>
      <button id="dk-newgame" class="b">${L("DK.NewGameBtn")}</button>
      <button id="dk-lobby">${L("DK.ChangeGameBtn")}</button></div>`;
    const open = S.table.some(t => !t.defense), hint = (k) => `<div class="hint">${L(k)}</div>`;
    if (myIdx === S.attackerIdx) return (S.table.length && !open
      ? `<div class="btn-row"><button class="dk-pass g" data-idx="${myIdx}">${L("DK.PassBtn")}</button></div>` : "") + hint("DK.HintAttack");
    if (myIdx === S.defenderIdx) return (open ? `<div class="btn-row"><button class="dk-take r" data-idx="${myIdx}">${L("DK.TakeBtn")}</button></div>` : "")
      + (S.players[myIdx].hand.some(c => canTranslate(S, c)) ? hint("DK.HintTranslate") : "") + hint("DK.HintDefend");
    if (myIdx >= 0 && S.table.length && !S.players[myIdx].outOfGame) return hint("DK.HintThrow");
    return this._turnHint("DK.Attacks", S.players[S.attackerIdx]);
  }

  _bind(root) {
    const S = this.table;
    const at = (el) => {
      const playerIdx = Number(el.dataset.pidx), cardIdx = Number(el.dataset.cidx);
      return { playerIdx, cardIdx, card: cardKey(S.players[playerIdx].hand[cardIdx]) };
    };
    this._on(root, ".durak-atk-card", "attack", at);
    root.querySelectorAll("[data-slot]").forEach(el => el.addEventListener("click", () => {
      this._slot = Number(el.dataset.slot);
      root.querySelectorAll(".durak-slot").forEach(s => s.classList.toggle("selected-slot", s === el));
    }));
    // Карта с ↩: без выбранной карты стола — перевести, с выбранной — отбить
    root.querySelectorAll(".durak-translate-card, .durak-def-card").forEach(el => el.addEventListener("click", () => {
      if (this._slot >= 0) this._request("defend", { ...at(el), tableIdx: this._slot });
      else if (el.classList.contains("durak-translate-card")) this._request("translate", at(el));
      else ui.notifications.warn(L("DK.PickTableCard"));
    }));
    const seat = (el) => ({ playerIdx: Number(el.dataset.idx) });
    this._on(root, ".dk-pass", "passTurn", seat);
    this._on(root, ".dk-take", "takeCards", seat);
    this._on(root, "#dk-rematch", "rematch");
    root.querySelector("#dk-newgame")?.addEventListener("click", () => bus.openLobbyForAll("players"));
    root.querySelector("#dk-lobby")?.addEventListener("click", () => bus.openLobbyForAll());
    root.querySelector("#dk-show-others")?.addEventListener("change", e => { this._showOthers = e.target.checked; this.draw(); });
  }
}
