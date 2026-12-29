// ============================================================
// Card Games VTT — scripts/table-app.mjs
// Общее у окон четырёх столов: корневой элемент со шрифтом, перерисовка
// с сохранением недонабранной ставки, место смотрящего, карты.
// ============================================================

import { bus, L, LF, esc, activePlayers } from "./bus.mjs";
import { ownsSeat }       from "./state-view.mjs";
import { PokerSettings }  from "./poker-settings.mjs";
import { fillThumbs }     from "./thumb.mjs";
import { hudHTML, bindHud, fitStage, unfitStage, feltTool } from "./table-stage.mjs";

/** Корневой элемент окна карточных игр (его же берёт лобби). */
export function makeRoot() {
  const el = document.createElement("div");
  el.id = "poker-root";
  PokerSettings.applyFont(el);
  // Второй щелчок двойного клика падает уже на перерисованный стол
  // и попадал в соседнюю карту или кнопку.
  el.addEventListener("click", (e) => {
    if (e.detail > 1 && e.target.closest("button, .poker-card, .uno-card, .uno-card-back")) {
      e.stopImmediatePropagation(); e.preventDefault();
    }
  }, true);
  return el;
}

export class TableApp extends foundry.applications.api.ApplicationV2 {
  static KIND = "";

  constructor() {
    super();
    this._panel = null;                 // открытая панель: "log" | "rules" | "history"
    bus.apps[this.constructor.KIND] = this;
  }

  static DEFAULT_OPTIONS = {
    window: { resizable: true },
    position: { width: 1920, height: 1080 },
    classes: ["poker-dialog"],
  };

  /** Состояние этого стола, каким его знает клиент. */
  get table() {
    return bus.last?.kind === this.constructor.KIND ? bus.last.state : { phase: "setup" };
  }

  _root() { return this.element?.querySelector("#poker-root") ?? null; }

  async _renderHTML() { return makeRoot(); }
  _replaceHTML(result, content) {
    unfitStage(this._root());
    content.replaceChildren(result);
    this.draw();
  }
  _onClose(options) { super._onClose(options); this._coins?.reset(); }

  /** Полная перерисовка; начатая ставка, фокус и курсор остаются на месте. */
  draw() {
    const root = this._root(); if (!root) return;
    const keep = [...root.querySelectorAll("[data-keep]")].map(el => ({
      key: el.dataset.keep, value: el.value, focus: el === document.activeElement, from: el.selectionStart, to: el.selectionEnd,
    }));
    const S = this.table; this._backs = 0;   // номер рубашки в перерисовке: сдвигает фазу её движения
    if (S.phase === "setup") { root.classList.remove("cg-mode"); this._drawSetup(root); }
    else this._drawTable(root, S);
    fillThumbs(root);
    for (const k of keep) {
      const el = root.querySelector(`[data-keep="${k.key}"]`); if (!el) continue;
      if (k.focus || !("live" in el.dataset)) el.value = k.value;     // data-live: пока поле не трогают, в нём то, что в состоянии
      if (k.focus) { el.focus(); el.setSelectionRange(k.from, k.to); }
    }
  }

  /** Сцена и интерфейс поверх неё. */
  _paint(root, stage, hud) {
    root.classList.add("cg-mode");
    root.innerHTML = stage + hudHTML({ ...hud, open: this._panel, tools: feltTool() });
    fitStage(root);
    bindHud(root, this._panel, (k) => { this._panel = k; this.draw(); });
  }

  _drawSetup(root) {
    root.innerHTML = `<div class="wait-screen">
      <div class="wt">${this.title}</div>
      <div class="ws">${L("BJ.WaitStart")}</div>
      <div class="wait-spin">🃏</div></div>`;
  }

  /** Индекс места смотрящего или -1. */
  _mySeat(S) {
    const players = activePlayers();
    return S.players.findIndex((_, i) => ownsSeat(this.constructor.KIND, S.players, i, game.user, players));
  }

  _logPanel(S) {
    return { icon: "fa-solid fa-scroll", title: L("Table.Log"), html: S.log.slice(0, 40).map(l => `<div>${esc(l)}</div>`).join("") };
  }

  /** covered — рубашку почти закрывают соседние карты: она неподвижна, чтобы полный стол не грузил браузер. */
  _card(card, { hidden = false, covered = false, cls = "", attrs = "", extra = "" } = {}) {
    if (hidden || !card || card.hidden) return PokerSettings.cardBack("poker-card back", { n: this._backs++, covered });
    const red = card.suit === "♥" || card.suit === "♦";
    return `<div class="poker-card ${red ? "red" : "black"}${cls}" ${attrs}>
      <div class="p-rank">${card.rank}</div><div class="p-suit">${card.suit}</div>${extra}
    </div>`;
  }

  /** Пункт справки: значок, имя, пояснение. */
  _rule(rank, name, desc) {
    return `<div class="combo-item"><div class="combo-rank">${rank}</div><div><div class="combo-name">${name}</div><div class="combo-desc">${desc}</div></div></div>`;
  }

  _waiting() { return `<div class="hint">${L("P.WaitingGM")}</div>`; }
  _turnHint(key, p) { return `<div class="hint">${LF(key, { name: esc(p?.name ?? "...") })}</div>`; }

  _request(method, data = {}) { bus.request(this.constructor.KIND, method, data); }

  /** Кнопка или карта → метод движка. data считается в момент клика; null — не слать. */
  _on(root, sel, method, data = () => ({})) {
    root.querySelectorAll(sel).forEach(el => el.addEventListener("click", () => {
      const d = data(el);
      if (d) this._request(method, d);
    }));
  }
}
