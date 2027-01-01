// ============================================================
// Card Games VTT — scripts/seat-picker.mjs
// Рассадка: слева стол на шесть мест, справа список персонажей.
// Щелчок по имени сажает, щелчок по портрету за столом убирает.
// Одна на лобби и на подготовку покера; состав помнится, пока открыта страница.
// ============================================================

import { MODULE_ID, bus, L, LF, LN, esc, activePlayers } from "./bus.mjs";
import { getStakesConfig, isCurrencyMode, startingFunds, fmt } from "./currency.mjs";
import { actorImg } from "./table-stage.mjs";
import { thumbAttrs, fillThumbs, fillVisibleThumbs } from "./thumb.mjs";

const MAX_PLAYERS = 6, LONG = 8;                     // список длиннее — над ним появляется поиск
const isImportant = (a) => !!a.flags?.[MODULE_ID]?.importantNPC;

/** Актёры без листа с валютой за стол «на валюту» не садятся; фишки годятся любой системе. */
const canPay = (a, stakes) => !isCurrencyMode(stakes) || !!a.system?.currency;
const isHero = (a) => a.type === "character" || (a.type !== "npc" && a.hasPlayerOwner);
const OWNER = () => CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER;

const seats = Array(MAX_PLAYERS).fill(null);         // { actorId, userId } | null, по часовой стрелке
let next = null;                                     // пустое место, которое выбрали щелчком

const pickers = new Set();
/** Игрок вошёл или вышел, сменились ставки: открытая рассадка показывает это сразу. */
bus.refreshSeats = () => pickers.forEach(p => { if (p.shown) p.refresh(); });

/** Персонажа могли удалить, пока шло голосование. */
export const seatedPlayers = () => seats.filter(s => s && game.actors.has(s.actorId)).map(s => ({ ...s }));

/** Лицо в кружке; без портрета — первая буква. */
export const faceHTML = (src, name, size) => src && !src.includes("mystery-man") ? `<img ${thumbAttrs(src, size)} data-letter="${esc(letter(name))}" alt="">` : `<b>${esc(letter(name))}</b>`;
/** Под портретом тесно: «Рэндал (человек воин)» — «Рэндал», целиком имя в подсказке и в списке. */
const shortName = (name) => name.replace(/\s*[([].*$/, "") || name;
const letter = (name) => [...name][0] ?? "?";
/** Файла портрета нет на месте — вместо битой картинки та же буква. */
export function guardFaces(box) {
  box.addEventListener("error", ({ target: img }) => { if (img.dataset?.letter) { const b = document.createElement("b"); b.textContent = img.dataset.letter; img.replaceWith(b); } }, true);
}

/** Чей это персонаж: игрок выбрал его своим или один им владеет. Кто уже за столом, второй раз не садится. */
function playerOf(a) {
  const free = activePlayers().filter(u => !seats.some(s => s?.userId === u.id)), own = free.filter(u => a.ownership?.[u.id] === OWNER());
  return (free.find(u => u.character?.id === a.id) ?? (own.length === 1 ? own[0] : null))?.id ?? null;
}

export class SeatPicker {
  #npc = false; #query = ""; #rows = []; #root = null; #onChange;

  /** onChange — число сидящих изменилось: окно обновляет свои кнопки. */
  constructor(onChange) { this.#onChange = onChange; pickers.add(this); }

  /** acts — кнопки под столом. */
  html(acts) {
    return `<div class="lb-left">
        <div class="st-scene"></div>
        <div class="lb-text"><h2></h2><p></p></div>
        <div class="lb-acts">${acts}</div>
      </div>
      <div class="lb-paper st-paper">
        <div class="st-top"><h2></h2>
        <input type="text" class="st-find" autocomplete="off" spellcheck="false" placeholder="${L("Lobby.Find")}" aria-label="${L("Lobby.Find")}"></div>
        <div class="st-list"></div>
        <p class="lb-lineup"><button type="button" class="lb-link st-npc"></button></p>
      </div>`;
  }

  bind(root) {
    this.#root = root; root.querySelectorAll(".st-scene, .st-list").forEach(guardFaces);
    const scene = root.querySelector(".st-scene"), list = root.querySelector(".st-list"), find = root.querySelector(".st-find");
    scene.addEventListener("click", (e) => {
      const face = e.target.closest(".st-face"); if (!face) return;
      const i = Number(face.closest(".st-seat").dataset.seat);
      if (seats[i]) this.#sit(i, null); else { next = i; this.#drawSeats(); }
      root.querySelector(`.st-seat[data-seat="${i}"] .st-face`).focus({ preventScroll: true });
    });
    scene.addEventListener("change", (e) => {
      const i = Number(e.target.closest(".st-seat").dataset.seat), userId = e.target.value || null;
      for (const s of seats) if (userId && s?.userId === userId) s.userId = null;      // пересел: прежнее место ведёт Мастер
      seats[i].userId = userId; this.#drawSeats();
      root.querySelector(`.st-seat[data-seat="${i}"] select`).focus({ preventScroll: true });
    });
    list.addEventListener("click", (e) => {
      const row = e.target.closest(".st-actor"), a = row && game.actors.get(row.dataset.actor); if (!a) return;
      if (this.#npc) return this.#mark(a);
      const at = seats.findIndex(s => s?.actorId === a.id);
      if (at >= 0) return this.#sit(at, null);
      const free = this.#next(); if (free < 0) { ui.notifications.warn(L("Lobby.TableFull")); return; }
      this.#sit(free, { actorId: a.id, userId: playerOf(a) });
    });
    find.addEventListener("input", () => { this.#query = find.value; this.#drawList(); });
    root.querySelector(".st-npc").addEventListener("click", () => { this.#npc = !this.#npc; this.#query = find.value = ""; this.#drawSheet(); });
    find.value = this.#query;
    this.refresh();
  }

  get shown() { return !!this.#root?.isConnected; }

  /** Места и список заново; начатый поиск остаётся. */
  refresh() {
    const stakes = getStakesConfig();
    seats.forEach((s, i) => { const a = s && game.actors.get(s.actorId); if (s && !(a && canPay(a, stakes))) seats[i] = null; });
    this.#drawSeats(); this.#drawSheet();
  }

  #next() { return next !== null && !seats[next] ? next : seats.indexOf(null); }

  #sit(i, seat) { seats[i] = seat; next = null; this.#drawSeats(); this.#drawMarks(); }

  /** NPC в списке персонажей и обратно; снятый встаёт из-за стола. */
  async #mark(a) {
    const on = !isImportant(a);
    await a.update({ [`flags.${MODULE_ID}.importantNPC`]: on });
    const at = on ? -1 : seats.findIndex(s => s?.actorId === a.id);
    if (at >= 0) this.#sit(at, null); else this.#drawMarks();
  }

  #drawSeats() {
    const users = activePlayers(), going = this.#next(), n = seats.filter(Boolean).length;
    this.#root.querySelector(".st-scene").innerHTML = seats.map((s, i) => {
      const a = s && game.actors.get(s.actorId);
      if (!a) return `<div class="st-seat empty${i === going ? " next" : ""}" data-seat="${i}"><button type="button" class="st-face" aria-label="${LF("Lobby.Seat", { n: i + 1 })}"><span class="lb-medal"></span></button><span class="st-name">${LF("Lobby.Seat", { n: i + 1 })}</span></div>`;
      const gone = s.userId && !users.some(u => u.id === s.userId) ? game.users.get(s.userId) : null;
      const opts = [...users, ...(gone ? [gone] : [])].map(u => `<option value="${u.id}"${u.id === s.userId ? " selected" : ""}>${esc(u.name)}</option>`).join("");
      return `<div class="st-seat" data-seat="${i}">
        <button type="button" class="st-face" data-tooltip="${L("Lobby.StandUp")}" aria-label="${esc(a.name)}: ${L("Lobby.StandUp")}"><span class="lb-medal">${faceHTML(actorImg(a.id), a.name, 200)}</span></button>
        <span class="st-name" title="${esc(a.name)}">${esc(shortName(a.name))}</span>
        <select aria-label="${L("Lobby.WhoPlays")}"><option value="">${L("Lobby.GmPlays")}</option>${opts}</select></div>`;
    }).join("");
    fillThumbs(this.#root.querySelector(".st-scene"));
    this.#root.querySelector(".lb-text h2").textContent = n ? LN("Lobby.Count", n) : L("Lobby.CountNone");
    this.#root.querySelector(".lb-text p").textContent = L(n < 2 ? "Lobby.NeedTwo" : "Lobby.SeatHint");
    this.#onChange?.(n);
  }

  /** Весь лист: персонажи или, пока добавляют NPC, все NPC мира. */
  #drawSheet() {
    const stakes = getStakesConfig(), q = (s) => this.#root.querySelector(s);
    const mine = (a) => activePlayers().some(u => u.character?.id === a.id || a.ownership?.[u.id] === OWNER());
    const rank = (a) => isHero(a) ? (mine(a) ? 0 : 1) : 2;           // сперва те, чьи игроки в сети, NPC в конце
    this.#rows = game.actors.filter(a => canPay(a, stakes) && (this.#npc ? a.type === "npc" : isHero(a) || isImportant(a)))
      .map(a => ({ a, r: rank(a), key: a.name.toLocaleLowerCase() })).sort((x, y) => x.r - y.r || x.a.name.localeCompare(y.a.name, game.i18n.lang));
    q(".lb-paper h2").textContent = L(this.#npc ? "Lobby.AddNpcTitle" : "Lobby.WhoSits");
    q(".st-npc").textContent = L(this.#npc ? "Lobby.Done" : "Lobby.AddNpc");
    q(".st-find").hidden = this.#rows.length <= LONG;
    if (q(".st-find").hidden) this.#query = q(".st-find").value = "";
    this.#drawList();
  }
  #drawList() {
    const stakes = getStakesConfig(), list = this.#root.querySelector(".st-list"), text = this.#query.trim().toLocaleLowerCase();
    const rows = this.#rows.filter(r => r.key.includes(text));
    list.innerHTML = rows.map(({ a }) => `<button type="button" class="st-actor" data-actor="${a.id}">
        <span class="st-pic">${faceHTML(a.img, a.name, 96)}</span><span class="st-who">${esc(a.name)}</span>${isCurrencyMode(stakes) ? `<span class="st-funds">${fmt(startingFunds(a, stakes), stakes)}</span>` : ""}</button>`).join("")
      || `<p class="st-none">${L(text ? "Lobby.NotFound" : this.#npc ? "Lobby.NoNpcs" : "Lobby.NoHeroes")}</p>`;
    list.scrollTop = 0; fillVisibleThumbs(list);
    this.#drawMarks();
  }
  /** Красным — кто уже за столом, а при добавлении NPC — кто уже в списке. */
  #drawMarks() {
    for (const row of this.#root.querySelectorAll(".st-actor")) {
      const id = row.dataset.actor, on = this.#npc ? isImportant(game.actors.get(id)) : seats.some(s => s?.actorId === id);
      row.classList.toggle("on", on); row.setAttribute("aria-pressed", on);
    }
  }
}
