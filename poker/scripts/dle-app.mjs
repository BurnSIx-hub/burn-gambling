// ============================================================
// Card Games VTT — scripts/dle-app.mjs
// Окно «Угадай, кто»: сукно, на нём загадка и свои догадки, справа соседи.
// Предметы (плитки, рама, свиток, сургуч) — assets/dle, рисованы в Blender.
// ============================================================

import { MODULE_ID, bus, L, LF, esc, gmSeat, parseAmount } from "./bus.mjs";
import { TableApp } from "./table-app.mjs";
import { fmt, isCurrencyMode } from "./currency.mjs";
import { actorImg, feltKey } from "./table-stage.mjs";
import { PokerSettings } from "./poker-settings.mjs";
import { MODES, nth } from "./dle-data.mjs";
import { clueFor } from "./dle-view.mjs";
import { thumbAttrs, fillVisibleThumbs } from "./thumb.mjs";

const SHOWN = 60;                                    // строк в выпадающем списке
const flat = (s) => s.toLowerCase().replaceAll("ё", "е");
/** «Мантикора [Manticore]»: английское имя ниже и тише. */
const nameHTML = (name) => { const m = name.match(/^(.+?)\s*\[(.+)\]$/); return m ? `${esc(m[1])}<small>${esc(m[2])}</small>` : esc(name); };
/** Картинка в уменьшенной копии; size — короткая сторона с запасом на плотный экран. */
const pic = (src, size = 96, cls = "") => src ? `<img class="${cls}" ${thumbAttrs(src, size)} alt="">` : `<span class="dle-nopic ${cls}"><i class="fa-solid fa-user"></i></span>`;

/** Значки столбцов. */
const COL = { type: "fa-paw", size: "fa-up-down-left-right", cr: "fa-skull", move: "fa-feather-pointed", home: "fa-mountain", hp: "fa-heart" };
const TILE = { "=": "yes", "~": "near", x: "no" };
const rep = (n, html) => Array.from({ length: Math.max(0, n) }, (_, i) => typeof html === "function" ? html(i) : html).join("");

export class DleApp extends TableApp {
  static KIND = "dle";
  static DEFAULT_OPTIONS = {
    id: "dle-app", window: { title: "POKER.DLE.Title" },
    position: { width: 1280, height: 880 }, classes: ["dle-window"],
  };

  _seat = -1;            // за кого угадывает ГМ
  _pool = null;          // { key, list }: из кого выбирать; приходит от ведущего один раз за загадку
  _asked = null;         // { key, timer }: список запрошен и ещё не пришёл
  _pick = 0;             // подсвеченная строка списка
  _joke = null;          // шутка на загрузку: выпадает один раз на загадку
  _shown = null;         // сколько догадок уже показано: новая плитка переворачивается один раз

  setPool({ key, list }) {
    if (key !== this.table.poolKey) return;
    clearTimeout(this._asked?.timer); this._asked = null;
    this._pool = { key, list }; this.draw();
  }
  _poolOf(S) {
    if (S.pool) return S.pool;                       // у ГМа полная копия
    if (this._pool?.key === S.poolKey) return this._pool.list;
    if (this._asked?.key !== S.poolKey) {            // ведущий мог в этот миг перезагружаться: не ответил — спросим снова
      clearTimeout(this._asked?.timer);
      this._asked = { key: S.poolKey, timer: setTimeout(() => { this._asked = null; this.draw(); }, 3000) };
      bus.emit("DLE_ASK", {}, [bus.last.lead]);
    }
    return null;
  }

  /** Ход соседа перерисовывает стол: открытый список имён остаётся открытым и на том же месте. */
  draw() {
    const drop = this._root()?.querySelector(".dle-drop:not([hidden])"), top = drop?.scrollTop;
    this._openList = null;
    super.draw();
    if (drop && this._openList) { this._openList(); this._root().querySelector(".dle-drop").scrollTop = top; }
  }

  _drawTable(root, S) {
    root.classList.add("cg-mode", "dle");
    root.classList.toggle("bordo", feltKey() === "bordo");
    if (!root.dataset.dle) {                           // вместо картинки, которой нет на месте, — силуэт
      root.dataset.dle = "1";
      root.addEventListener("error", (e) => { if (e.target.tagName === "IMG") e.target.outerHTML = pic("", 0, e.target.className); }, true);
    }
    if (S.phase !== "loading") this._joke = null;
    if (S.phase === "prep") {
      root.innerHTML = this._prepHTML(S);
      if (game.user.isGM) this._bindPrep(root);
      return;
    }
    if (S.phase === "loading") {
      const jokes = L(`DLE.Load_${S.mode}`).split("|");
      this._joke ??= jokes[Math.floor(Math.random() * jokes.length)];
      root.innerHTML = this._shell(S, `<div class="dle-wait">${this._back()}<span>${this._joke}</span></div>`);
      return;
    }
    const mine = this._mySeats(S), idx = mine.includes(this._seat) ? this._seat : mine[0] ?? -1;
    this._seat = idx;
    root.innerHTML = this._shell(S, this._boardHTML(S, idx, mine), this._rivalsHTML(S, idx), this._footHTML(S));
    this._bindBoard(root, S, idx);
    this._flip(root, S, idx);
  }

  /** Места, за которые можно угадывать: своё, а у ГМа — все без игрока в сети. */
  _mySeats(S) {
    if (!game.user.isGM) { const i = this._mySeat(S); return i < 0 ? [] : [i]; }
    return S.players.flatMap((p, i) => gmSeat(p) ? [i] : []);
  }

  /** Рубашка смотрящего, а вместо простой узорной — золотое затмение: карта здесь крупная и на виду. */
  _back() {
    const mine = PokerSettings.getCardSkin(), skin = PokerSettings.isLive(mine) ? mine : "eclipse";
    return `<div class="dle-card">${PokerSettings.cardBack("poker-card back", { skin, n: this._backs++ })}<b>?</b></div>`;
  }

  _shell(S, body, side = "", foot = "") {
    const m = MODES[S.mode];
    return `<div class="dle-head">
        <div><h2>${L(`Game.${m.name}`)}</h2>${S.mode === "classic" ? "" : `<p>${L(`Game.${m.name}Desc`)}</p>`}</div>
        ${S.phase === "playing" && S.pot > 0 ? this._potHTML(S) : ""}
      </div>
      <div class="dle-body${side ? "" : " solo"}"><section class="dle-main">${body}</section>${side ? `<aside class="dle-side">${side}</aside>` : ""}</div>
      ${foot ? `<div class="dle-foot">${foot}</div>` : ""}`;
  }

  /** Банк — горсть монет на сукне. */
  _potHTML(S) {
    const n = Math.min(16, 3 + S.players.filter(p => !p.sittingOut).length * 3);
    const coins = rep(n, i => `<i style="left:${Math.round(37 + 37 * Math.sqrt((i + .5) / n) * Math.cos(i * 2.4))}px;top:${Math.round(16 + 16 * Math.sqrt((i + .5) / n) * Math.sin(i * 2.4))}px;rotate:${(i * 67) % 360}deg"></i>`);
    return `<div class="dle-pot"><span class="dle-coins">${coins}</span><b>${fmt(S.pot, S.stakes)}</b></div>`;
  }

  // ── Подготовка ──────────────────────────────────────────────
  /** Три загадки на столе. ГМ берёт одну и называет взнос; кого загадать, решает случай. */
  _prepHTML(S) {
    const gm = game.user.isGM, look = {
      classic: this._back(),
      splash: `<div class="dle-frame"><span><i class="fa-solid fa-user"></i></span></div>`,
      ability: `<div class="dle-scroll"><i class="fa-solid fa-wand-sparkles"></i><s></s><s></s><s></s></div>`,
    };
    const modes = Object.entries(MODES).map(([k, m]) => `<${gm ? `button type="button" data-mode="${k}"` : "div"} class="dle-pickmode${k === S.mode ? " on" : ""}">
      <span class="dle-look">${look[k]}</span><b>${L(`Game.${m.name}`)}</b></${gm ? "button" : "div"}>`).join("");
    const unit = isCurrencyMode(S.stakes) ? L(`Cur.${S.stakes.key}`) : "";
    return this._shell(S, `<div class="dle-prep${gm && S.mode === "splash" && S.source === "library" ? " snug" : ""}">
      <div class="dle-modes">${modes}</div>
      ${gm && S.mode === "splash" ? this._sourceHTML(S) : ""}
      <p class="dle-note">${L(`DLE.Prep_${S.mode === "splash" && S.source === "library" ? "library" : S.mode}`)}<br>${L("DLE.Prep_bank")}</p>
      ${gm ? `<div class="dle-start"><label><img src="modules/burn-gambling/poker/assets/table/coin.webp" alt="">${L("DLE.Ante")}
          <input type="text" id="dle-ante" data-keep="ante" inputmode="numeric" value="${S.ante}">${unit}</label>
        <button type="button" id="dle-begin" class="g">${L("DLE.Begin")}</button></div>` : `<p class="dle-soon">${L("DLE.WaitPrep")}</p>`}
    </div>`, "", gm ? `<button type="button" id="dle-lobby">${L("DLE.ChangeGame")}</button>` : "");
  }

  /** Откуда картинки. Для своей библиотеки — её адрес и сколько в ней нашлось. */
  _sourceHTML(S) {
    const own = S.source === "library", lib = S.lib ?? {};
    const tabs = [["world", "FromWorld"], ["library", "FromLibrary"]].map(([k, t]) => `<button type="button" class="dle-tab${k === S.source ? " on" : ""}" data-source="${k}">${L(`DLE.${t}`)}</button>`).join("");
    const state = lib.busy ? L("DLE.LibBusy") : lib.error ? L(lib.error) : lib.n ? LF("DLE.LibCount", { n: lib.n }) : L("DLE.LibNone");
    return `<div class="dle-source"><div class="dle-tabs">${tabs}</div>${own ? `<div class="dle-lib">
        <input type="text" id="dle-lib" data-keep="lib" data-live autocomplete="off" spellcheck="false" placeholder="${L("DLE.LibPath")}" aria-label="${L("DLE.LibPath")}" value="${esc(lib.path ?? "")}">
        <button type="button" id="dle-folder" data-tooltip="${L("DLE.LibFolder")}" aria-label="${L("DLE.LibFolder")}"><i class="fa-solid fa-folder-open"></i></button>
        <button type="button" id="dle-reread" data-tooltip="${L("DLE.LibReread")}" aria-label="${L("DLE.LibReread")}" ${lib.busy ? "disabled" : ""}><i class="fa-solid fa-rotate"></i></button>
      </div><small class="${lib.error ? "bad" : ""}">${state}</small>` : ""}</div>`;
  }

  _bindPrep(root) {
    // Адрес набрали и сразу жмут кнопку: сперва принимаем адрес, потом работает сама кнопка. Уйди курсор из поля
    // раньше щелчка, стол перерисовался бы прямо под мышью, и щелчок пропал
    const lib = root.querySelector("#dle-lib"), send = () => this._request("setLibrary", { path: lib.value });
    const commit = () => { if (lib.value.trim() !== (this.table.lib?.path ?? "")) send(); };
    if (lib) root.querySelectorAll("button:not(#dle-reread)").forEach(b => {
      b.addEventListener("mousedown", (ev) => ev.preventDefault());
      b.addEventListener("click", commit);
    });
    this._on(root, "[data-source]", "setSource", b => ({ source: b.dataset.source }));
    root.querySelector("#dle-reread")?.addEventListener("click", send);
    lib?.addEventListener("change", commit);
    lib?.addEventListener("keydown", (ev) => { if (ev.key === "Enter") { ev.preventDefault(); lib.blur(); } });
    root.querySelector("#dle-reread")?.addEventListener("mousedown", (ev) => ev.preventDefault());
    root.querySelector("#dle-folder")?.addEventListener("click", () => {
      const pick = (raw, picker) => {
        if (picker?.activeSource && picker.activeSource !== "data") return ui.notifications.warn(L("DLE.LibData"));
        let path = raw; try { path = decodeURIComponent(raw); } catch { /* уже раскодирован */ }
        const el = this._root()?.querySelector("#dle-lib"); if (el) el.value = path;
        this._request("setLibrary", { path });
      };
      new foundry.applications.apps.FilePicker.implementation({ type: "folder", current: /^https?:|^github/i.test(lib.value) ? "" : lib.value, callback: pick }).render({ force: true });
    });
    this._on(root, ".dle-pickmode", "setMode", b => ({ mode: b.dataset.mode }));
    this._on(root, "#dle-begin", "begin", () => {
      const raw = root.querySelector("#dle-ante").value.trim(), ante = raw === "" || Number(raw) === 0 ? 0 : parseAmount(raw);
      if (!(ante >= 0)) { ui.notifications.warn(L("DLE.BadAnte")); return null; }
      return { ante };
    });
    root.querySelector("#dle-lobby").addEventListener("click", () => bus.openLobbyForAll());
  }

  // ── Доска ───────────────────────────────────────────────────
  _boardHTML(S, idx, mine) {
    const over = S.phase === "result", p = S.players[idx], classic = S.mode === "classic";
    const tabs = mine.length > 1 ? `<div class="dle-tabs">${mine.map(i => `<button type="button" class="dle-tab${i === idx ? " on" : ""}" data-seat="${i}">${esc(S.players[i].name)}</button>`).join("")}</div>` : "";
    const plays = p && !p.sittingOut, clue = plays ? p.clue ?? clueFor(S, p) ?? {} : {};
    const riddle = over ? this._revealHTML(S, p) : this._riddleHTML(S, p, clue, plays);
    const mood = !p ? L("DLE.Watching") : p.sittingOut ? L("DLE.SitOut") : "";
    const ask = over ? "" : mood ? `<div class="dle-say">${mood}</div>` : this._askHTML(S, p, idx);
    const rows = plays ? this._rowsHTML(S, p) : "";
    return classic
      ? `${tabs}<div class="dle-top">${riddle}${over ? "" : `<div class="dle-desk">${ask}${plays ? this._lettersHTML(p, clue) : ""}</div>`}</div>${rows}`
      : `${tabs}<div class="dle-duo"><div class="dle-riddle">${riddle}</div><div class="dle-desk">${ask}${rows}</div></div>`;
  }

  /** Возглас на верный ответ: по кону и попытке, чтобы не менялся при перерисовке. */
  _cheer(S, p) {
    const cheers = L("DLE.Cheers").split("|");
    return p.misses ? nth("DLE.YouFound", { cheer: cheers[(S.roundNum + p.misses) % cheers.length], n: p.misses + 1 }) : L("DLE.OneShot");
  }

  /** Попытки ещё были, но соперника уже не догнать: говорим почему. */
  _lateWhy(S, p) {
    const best = Math.min(...S.players.filter(q => q.found).map(q => q.misses));
    return p && !p.found && p.misses < S.tries && p.misses > best ? nth("DLE.LateWhy", { n: best + 1 }) : "";
  }

  _askHTML(S, p, idx) {
    if (p.done) return `<div class="dle-say${p.found ? " good" : ""}">${p.found ? this._cheer(S, p) : esc(p.result)}<small>${this._lateWhy(S, p) || L("DLE.WaitOthers")}</small></div>`;
    const ready = this._poolOf(S);
    return `<div class="dle-ask">
      <input type="text" id="dle-guess" data-keep="guess-${idx}" autocomplete="off" spellcheck="false" placeholder="${ready ? L(`DLE.Ask_${S.mode}`) : "…"}" ${ready ? "" : "disabled"}>
      <span class="dle-tries" data-tooltip="${L("DLE.Tries")}">${S.tries - p.misses}</span>
      <div class="dle-drop" hidden></div>
    </div>`;
  }

  /** Сургуч с числом промахов, после которых он сломается. */
  _seal(n, key) { return `<span class="dle-seal" data-tooltip="${LF(key, { n })}">${n}</span>`; }

  /** Загадка: закрытая карта, картина в раме или свиток. */
  _riddleHTML(S, p, c, plays) {
    if (S.mode === "classic") return this._back();
    if (S.mode === "splash") return `<div class="dle-frame px">${c.crop ? `<img src="${esc(c.crop)}" alt="">` : `<span>?</span>`}</div>`;
    if (!plays) return `<div class="dle-scroll"><h3>?</h3></div>`;
    return `<div class="dle-scroll">
      ${c.img ? `<div class="dle-bezel"><img src="${esc(c.img)}" alt=""></div>` : ""}
      <h3>${esc(c.name)}</h3>
      ${c.kind ? `<p class="dle-kind">${esc(c.kind)}</p>` : p.misses >= 4 || p.done ? "" : `<div class="dle-hush one"><s></s>${this._seal(4 - p.misses, "DLE.LaterKind")}</div>`}
      ${c.text ? `<p>${esc(c.text)}</p>` : p.misses >= 2 || p.done ? "" : `<div class="dle-hush"><s></s><s></s><s></s><s></s>${this._seal(2 - p.misses, "DLE.LaterText")}</div>`}
    </div>`;
  }

  /** Два письма с подсказками к монстру. */
  _lettersHTML(p, c) {
    const shut = (n, title, key) => p.done ? "" : `<div class="dle-letter shut"><b>${L(title)}</b>${this._seal(n - p.misses, key)}</div>`;
    return `<div class="dle-letters">
      ${c.hint ? `<div class="dle-letter"><small>${L("DLE.HintAbility")}</small><b>${esc(c.hint)}</b></div>` : p.misses < 4 ? shut(4, "DLE.LetterAbility", "DLE.LaterAbility") : ""}
      ${c.crop ? `<div class="dle-bezel"><img src="${esc(c.crop)}" alt=""></div>` : p.misses < 7 ? shut(7, "DLE.LetterCrop", "DLE.LaterCrop") : ""}
    </div>`;
  }

  /** Догадки, а под ними пустые гнёзда: столько попыток ещё осталось. */
  _rowsHTML(S, p) {
    const wide = S.cols.length > 0, cells = wide ? S.cols.length : 1;
    const rows = p.rows.map((r, i) => {
      const who = `<div class="dle-who">${r.img ? pic(r.img) : ""}<span>${nameHTML(r.name)}</span></div>`;
      const tiles = r.tiles.map((t, k) => `<div class="dle-tile ${TILE[t.t] ?? "no"}${t.v?.length > 30 ? " long" : t.a && t.v?.length > 9 ? " tight" : ""}" style="--i:${k}"><span>${t.v === undefined ? `<i class="fa-solid ${r.hit ? "fa-check" : "fa-xmark"}"></i>` : esc(t.v)}</span>${t.a ? `<i class="fa-solid fa-arrow-${t.a}" data-tooltip="${L(t.a === "up" ? "DLE.Up" : "DLE.Down")}"></i>` : ""}</div>`).join("");
      return `<div class="dle-row${r.hit ? " hit" : ""}" data-n="${p.rows.length - i}">${who}${tiles}</div>`;
    }).join("");
    const legend = wide && S.phase === "playing", open = game.settings.get(MODULE_ID, "dleLegend");
    const head = wide ? `<div class="dle-cols"><div>${legend && !open ? `<button type="button" class="dle-q" data-legend="1" data-tooltip="${L("DLE.Legend")}" aria-label="${L("DLE.Legend")}">?</button>` : ""}</div>${S.cols.map(c => `<div><i class="fa-solid ${COL[c]}"></i> ${L(`DLE.Col_${c}`)}</div>`).join("")}</div>` : "";
    const left = p.done || S.phase === "result" ? 0 : S.tries - p.rows.length;
    const first = !p.rows.length && left ? `<div class="dle-first">${L(`DLE.Empty_${S.mode}`)}</div>` : "";
    return `<div class="dle-rows${wide ? " wide" : ""}" style="--n:${cells}">${head}${rows}${first}${legend && open ? this._legendHTML() : ""}${rep(left, `<div class="dle-row dle-free">${rep(cells + 1, "<i></i>")}</div>`)}</div>`;
  }

  /** Что значат цвета плиток; крестик прячет плашку, знак вопроса над догадками возвращает. */
  _legendHTML() {
    const items = [["yes", "Yes"], ["near", "Near"], ["no", "No"], ["no", "Up", "up"], ["no", "Down", "down"]];
    return `<div class="dle-legend"><button type="button" class="dle-x" data-legend="" data-tooltip="${L("DLE.Close")}" aria-label="${L("DLE.Close")}">×</button><b>${L("DLE.Legend")}</b>
      <div>${items.map(([c, k, a]) => `<span><i class="dle-bead ${c}">${a ? `<i class="fa-solid fa-arrow-${a}"></i>` : ""}</i>${L(`DLE.Tile${k}`)}</span>`).join("")}</div></div>`;
  }

  /** Ответ: карта перевёрнута, картина открыта целиком, свиток назвал хозяина. */
  _revealHTML(S, p) {
    const r = S.reveal ?? { name: S.secret?.name, img: S.secret?.img, ability: S.secret?.ability?.name };
    const win = S.players.filter(q => q.isWinner).map(q => q.name), late = this._lateWhy(S, p);
    const text = `<div class="dle-answer"><small>${L("DLE.Answer")}</small><h3>${nameHTML(r.name ?? "")}</h3>${r.ability ? `<p>${esc(r.ability)}</p>` : ""}
      <p class="dle-winners${win.length ? "" : " none"}">${win.length ? `<i class="fa-solid fa-crown"></i> ${esc(win.join(", "))}` : L("DLE.Nobody")}</p>${late ? `<p>${late}</p>` : ""}</div>`;
    if (S.mode === "classic") return `<div class="dle-card open">${pic(r.img, 400)}</div>${text}`;
    return `<div class="dle-frame full">${pic(r.img, 800)}</div>${text}`;
  }

  // ── Соседи ──────────────────────────────────────────────────
  _rivalsHTML(S, idx) {
    const seats = S.players.map((p, i) => {
      const grid = [...p.rows].reverse().map(r => `<div>${r.tiles.map(t => `<i class="dle-bead ${TILE[t.t] ?? "no"}"></i>`).join("")}</div>`).join("");
      const state = p.result || (p.found ? nth("DLE.FoundAt", { n: p.misses + 1 }) : LF("DLE.Left", { n: S.tries - p.misses }));
      return `<div class="dle-rival${i === idx ? " me" : ""}${p.isWinner ? " winner" : ""}${p.sittingOut ? " out" : ""}">
        <div class="dle-face">${pic(actorImg(p.actorId), 160)}</div>
        <div class="dle-seat"><b>${esc(p.name)}</b><span class="dle-gold">${fmt(p.platinum, S.stakes)}</span>
          <span class="dle-state${p.found ? " good" : ""}">${esc(state)}</span></div>
        ${grid ? `<div class="dle-grid">${grid}</div>` : ""}
      </div>`;
    }).join("");
    return `${seats}<div class="dle-decor"><img class="quill" src="modules/burn-gambling/poker/assets/dle/quill.webp" alt=""><img class="mug" src="modules/burn-gambling/poker/assets/table/mug.webp" alt=""></div>`;
  }

  _footHTML(S) {
    const last = `<span class="dle-last">${S.players.some(p => p.rows.length) ? `${LF("P.Round", { n: S.roundNum })} · ` : ""}${esc(S.log[0])}</span>`;
    if (!game.user.isGM) return last + (S.phase === "result" ? this._waiting() : "");
    return last + (S.phase === "result"
      ? `<button type="button" id="dle-lobby">${L("DLE.ChangeGame")}</button><button type="button" id="dle-prep">${L("DLE.Setup")}</button><button type="button" id="dle-again" class="g">${L("DLE.Again")}</button>`
      : `<button type="button" id="dle-stop" data-tooltip="${L("DLE.StopHint")}">${L("DLE.Stop")}</button>`);
  }

  _bindBoard(root, S, idx) {
    root.querySelectorAll(".dle-tab").forEach(b => b.addEventListener("click", () => { this._seat = Number(b.dataset.seat); this._pick = 0; this.draw(); }));
    const legend = root.querySelector("[data-legend]");
    legend?.addEventListener("mousedown", (ev) => ev.preventDefault());      // курсор остаётся в поле с догадкой
    legend?.addEventListener("click", async (ev) => {
      const keys = ev.detail === 0;                                          // нажато с клавиатуры
      await game.settings.set(MODULE_ID, "dleLegend", !!legend.dataset.legend);
      root.querySelector(".dle-legend")?.scrollIntoView({ block: "nearest" });
      if (keys) root.querySelector("[data-legend]")?.focus();
    });
    this._on(root, "#dle-stop", "finishRound");
    this._on(root, "#dle-prep", "toPrep");
    this._on(root, "#dle-again", "begin");
    root.querySelector("#dle-lobby")?.addEventListener("click", () => bus.openLobbyForAll());

    const inp = root.querySelector("#dle-guess"), drop = root.querySelector(".dle-drop"), pool = inp && this._poolOf(S);
    if (!pool) return;
    const tried = new Set(S.players[idx].rows.map(r => r.id));
    if (this._names?.pool !== pool) {                   // имена раскладываем по алфавиту один раз на загадку, а не на каждую букву
      const abc = new Intl.Collator(game.i18n.lang);
      this._names = { pool, rows: pool.map(e => ({ e, q: flat(e.name) })).sort((a, b) => abc.compare(a.e.name, b.e.name)) };
    }
    const names = this._names.rows;
    let list = [];
    const paint = () => {
      const q = flat(inp.value.trim()), hits = names.filter(r => !tried.has(r.e.id) && r.q.includes(q));
      // Сначала те, чьё имя с этого начинается
      list = [...hits.filter(r => r.q.startsWith(q)), ...hits.filter(r => !r.q.startsWith(q))].slice(0, SHOWN).map(r => r.e);
      this._pick = Math.max(0, Math.min(this._pick, list.length - 1));
      drop.innerHTML = list.map((e, i) => `<div class="dle-opt${i === this._pick ? " on" : ""}" data-i="${i}">${S.mode === "splash" ? "" : pic(e.img)}<span>${nameHTML(e.name)}</span></div>`).join("")
        || `<div class="dle-none">${L("DLE.NotFound")}</div>`;
      drop.hidden = false;
      fillVisibleThumbs(drop);
      drop.querySelector(".on")?.scrollIntoView({ block: "nearest" });
    };
    this._openList = paint;
    const send = (e) => {
      if (!e) return;
      inp.value = ""; drop.hidden = true; this._pick = 0;
      this._request("guess", { playerIdx: idx, id: e.id });
    };
    inp.addEventListener("input", () => { this._pick = 0; paint(); });
    inp.addEventListener("click", paint);               // не по фокусу: его возвращает каждая перерисовка
    inp.addEventListener("blur", () => { drop.hidden = true; });
    inp.addEventListener("keydown", (ev) => {
      if (ev.key === "ArrowDown" || ev.key === "ArrowUp") { ev.preventDefault(); this._pick += ev.key === "ArrowDown" ? 1 : -1; paint(); }
      else if (ev.key === "Enter") { ev.preventDefault(); if (!drop.hidden && inp.value.trim()) send(list[this._pick]); }
      else if (ev.key === "Escape" && !drop.hidden) { ev.preventDefault(); ev.stopPropagation(); drop.hidden = true; }
    });
    // mousedown раньше blur: иначе список закрылся бы до выбора
    drop.addEventListener("mousedown", (ev) => { ev.preventDefault(); const o = ev.target.closest(".dle-opt"); if (o) send(list[Number(o.dataset.i)]); });
  }

  /** Переворачивается только новая догадка; перерисовка из-за соседей её не повторяет. */
  _flip(root, S, idx) {
    const n = S.players[idx]?.rows.length ?? 0, key = `${S.poolKey}:${idx}`;
    if (this._shown?.key === key && n > this._shown.n) root.querySelector(`.dle-row[data-n="${n}"]`)?.classList.add("new");
    this._shown = { key, n };
  }
}
