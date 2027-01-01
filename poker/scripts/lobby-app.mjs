// ============================================================
// Card Games VTT — scripts/lobby-app.mjs  (Foundry V13/V14)
// ГМ рассаживает игроков и выбирает игру, игроки за неё голосуют.
// ============================================================

import { bus, L, LF, LN, esc, liveTable } from "./bus.mjs";
import { PokerGame }     from "./poker-game.mjs";
import { BlackjackGame } from "./blackjack-game.mjs";
import { DurakGame }     from "./durak-game.mjs";
import { UnoGame }       from "./uno-game.mjs";
import { DleGame }       from "./dle-game.mjs";
import { MODES }         from "./dle-data.mjs";
import { makeRoot }      from "./table-app.mjs";
import { fillThumbs }    from "./thumb.mjs";
import { SeatPicker, seatedPlayers, faceHTML, guardFaces } from "./seat-picker.mjs";

// key — что выбирают; name — ключ POKER.Game.*
const GAMES = [
  { key: "poker",       name: "Poker",      Game: PokerGame },
  { key: "blackjack",   name: "Blackjack",  Game: BlackjackGame },
  { key: "durak",       name: "Durak",      Game: DurakGame, variant: "podkidnoy" },
  { key: "durak-perev", name: "DurakPerev", Game: DurakGame, variant: "perevodny" },
  { key: "uno",         name: "Uno",        Game: UnoGame },
  ...Object.entries(MODES).map(([k, m]) => ({ key: `dle-${k}`, name: m.name, Game: DleGame, variant: k })),
];

const picture = (g) => `modules/burn-gambling/poker/assets/lobby/${g.key}.webp`;

/** Голос игрока: его портрет в медали. */
const medal = (user) => `<span class="lb-medal" data-tooltip="${esc(user.name)}">${faceHTML(user.avatar, user.name, 96)}</span>`;
/** Не поместились рядом с названием — вместо лишних медалей одна с числом. */
function fitVotes(root) {
  for (const box of root.querySelectorAll(".lb-votes")) {
    box.querySelector(".more")?.remove();
    const all = [...box.children]; if (!all.length) continue;
    all.forEach(m => m.hidden = false);
    const size = all[0].offsetWidth, room = Math.max(1, 1 + Math.floor((box.clientWidth - size) / (size * .72)));
    if (all.length <= room) continue;
    all.slice(room - 1).forEach(m => m.hidden = true);
    const more = document.createElement("span"); more.className = "lb-medal more";
    more.dataset.tooltip = esc(all.slice(room - 1).map(m => m.dataset.tooltip).join(", "));
    more.innerHTML = `<b>${room > 1 ? "+" : ""}${all.length - room + 1}</b>`; box.append(more);
  }
}

export class LobbyApp extends foundry.applications.api.ApplicationV2 {
  step     = "players";   // players | games
  only     = "";          // вид игр, открытый своей плиткой в BurnHub ("dle"); пусто — все
  _voting  = false;       // голосование открыто этим ГМом и ещё не кончилось игрой
  _votes   = {};          // { userId: gameKey }, ведёт ГМ и рассылает всем
  _pick    = "";          // чья картина в раме; у ГМа ещё и что запустит «Начать»

  static DEFAULT_OPTIONS = {
    id: "lobby-app",
    window: { title: "POKER.Lobby.Title", resizable: true },
    position: { width: 820, height: 720 },
    classes: ["poker-dialog"],
  };

  async _renderHTML() { return makeRoot(); }
  _replaceHTML(result, content) { content.replaceChildren(result); this.draw(); }
  _root() { return this.element?.querySelector("#poker-root") ?? null; }
  /** ГМ закрыл окно — в следующий раз откроются все игры; у тех, кто ещё голосует, тоже. */
  _onClose(options) { super._onClose(options); if (game.user.isGM) this.setOnly(""); }

  _games() { return this.only ? GAMES.filter(g => g.Game.KIND === this.only) : GAMES; }
  get title() { return this.only === "dle" ? L("DLE.Title") : super.title; }

  publicState() { return { step: this.step, votes: this._votes, only: this.only }; }
  /** Состояние голосования от ГМа. */
  receive({ step, votes, only = "" }) {
    if (game.user.isGM) { this._voting = false; this._votes = {}; return; }     // голоса собирает тот ГМ, который открыл голосование последним
    this.step = step; this._votes = votes; this.only = only;
    this.draw();
  }
  /** ГМ перешёл к другому шагу. */
  setStep(step) {
    if (step !== this.step) this._votes = {};
    this.step = step; this._voting = step === "games";
    this.draw();
  }
  /** ГМ открыл другую плитку: при идущем голосовании список игр меняется у всех. */
  setOnly(only) {
    if (only === this.only) return;
    this.only = only; this._votes = {};
    if (this._voting) this._publish();
  }
  handleVote(user, key) {
    if (!this._voting || !this._games().some(g => g.key === key)) return;
    this._votes[user.id] = key;
    this._publish();
  }
  _publish() { bus.emit("LOBBY_STATE", this.publicState()); this.draw(); }

  draw() {
    const root = this._root(); if (!root) return;
    if (this.window?.title) this.window.title.textContent = this.title;
    const view = this.step === "games" ? "games" : game.user.isGM ? "seats" : "wait";
    root.className = `dle bordo lobby-pick lb-${view}`;      // рама и сукно — от «Угадай, кто»
    if (view === "games") this._drawGames(root); else if (view === "seats") this._drawPlayers(root); else this._drawWait(root);
    root.querySelector("#lobby-table")?.addEventListener("click", () => bus.openTable(bus.last.kind));
  }

  /** Партия уже идёт: закрытое окно стола возвращают отсюда. */
  _backHTML() {
    const t = liveTable(); if (!t) return "";
    const name = L(`Game.${{ poker: "Poker", blackjack: "Blackjack", durak: t.state.variant === "perevodny" ? "DurakPerev" : "Durak", uno: "Uno", dle: MODES[t.state.mode]?.name }[t.kind]}`);
    return `<div class="btn-row"><button id="lobby-table" class="g">${LF("Lobby.BackToTable", { name })}</button></div>`;
  }

  /** Кто за столом: рассадка — seat-picker.mjs, здесь только кнопки под ней. */
  _drawPlayers(root) {
    this._picker ??= new SeatPicker((n) => { const go = this._root()?.querySelector("#lobby-next"); if (go) go.disabled = n < 2; });
    root.innerHTML = this._picker.html(`<button id="lobby-next" class="g">${L("Lobby.Next")}</button>${this._backHTML()}
      <p class="st-keys"><kbd>Numpad 7</kbd> ${L("Lobby.OpenForAll")}, <kbd>Shift+&lt;</kbd> ${L("Lobby.OpenOwn")}</p>`);
    this._picker.bind(root);
    root.querySelector("#lobby-next").addEventListener("click", () => bus.openLobbyForAll("games"));
  }

  /** Игрок ждёт, пока Мастер рассаживает: в раме сменяются картины игр. */
  _drawWait(root) {
    const games = this._games(); let i = 0;
    root.innerHTML = `<div class="lb-left">
      <div class="dle-frame">${games.map((g, n) => `<img src="${picture(g)}" alt=""${n ? "" : ` class="on"`}>`).join("")}</div>
      <div class="lb-text"><h2>${L("Lobby.WaitingGM")}</h2></div>
      <div class="lb-acts">${this._backHTML()}</div></div>`;
    const pics = root.querySelectorAll(".dle-frame img");
    const timer = setInterval(() => {
      if (!pics[0].isConnected) return clearInterval(timer);
      pics[i].classList.remove("on"); i = (i + 1) % pics.length; pics[i].classList.add("on");
    }, 5000);
  }

  /** Слева картина выбранной игры, справа список на пергаменте. Картины — assets/lobby/<ключ>.webp */
  _drawGames(root) {
    const isGM = game.user.isGM, games = this._games(), mine = this._votes[game.user.id];
    if (!games.some(g => g.key === this._pick)) this._pick = games[0].key;
    const on = isGM ? this._pick : mine;                       // у игрока выделен только отданный голос
    const focus = document.activeElement?.closest?.(".lb-game")?.dataset.game;
    const voters = (key) => Object.entries(this._votes).filter(([, k]) => k === key).map(([id]) => game.users.get(id)).filter(Boolean);

    root.innerHTML = `
      <div class="lb-left">
        <div class="dle-frame">${games.map(g => `<img src="${picture(g)}" data-pic="${g.key}" alt="">`).join("")}</div>
        <div class="lb-text"><h2></h2><p></p></div>
        <div class="lb-acts">${isGM ? `<button id="lobby-start" class="g">${L("Lobby.Start")}</button>` : `<span class="lb-wait">${L(mine ? "Lobby.WaitingGM" : "Lobby.VoteHint")}</span>`}
        ${this._backHTML()}</div>
      </div>
      <div class="lb-paper${games.length < 4 ? " short" : ""}">
        <h2>${L("Lobby.ChooseGame")}</h2>
        <div id="lobby-games">${games.map(g => `<button type="button" class="lb-game${g.key === on ? " on" : ""}" data-game="${g.key}" aria-pressed="${g.key === on}">
          <span>${L(`Game.${g.name}`)}</span><span class="lb-votes">${voters(g.key).map(medal).join("")}</span></button>`).join("")}</div>
        ${isGM ? `<p class="lb-lineup">${LN("Lobby.Count", seatedPlayers().length)} <button type="button" id="lobby-back" class="lb-link">${L("Lobby.ChangeLineup")}</button></p>` : ""}
      </div>`;

    this._show(root, this._pick);
    const list = root.querySelector("#lobby-games"); guardFaces(list);
    fitVotes(root); fillThumbs(root);
    if (focus) root.querySelector(`.lb-game[data-game="${focus}"]`)?.focus({ preventScroll: true });
    root.querySelector("#lobby-back")?.addEventListener("click", () => { this.setStep("players"); this._publish(); });
    root.querySelector("#lobby-start")?.addEventListener("click", () => this._launch(GAMES.find(g => g.key === this._pick)));
    list.addEventListener("pointerleave", () => this._show(root, this._pick));
    list.querySelectorAll(".lb-game").forEach(row => {
      const key = row.dataset.game;
      row.addEventListener("pointerenter", () => this._show(root, key));       // посмотреть игру можно и не выбирая
      row.addEventListener("click", () => {
        this._pick = key;
        if (isGM) this.draw();
        else { this._show(root, key); bus.emit("LOBBY_VOTE", { game: key }); }
      });
    });
  }
  _show(root, key) {
    const g = GAMES.find(x => x.key === key);
    root.querySelectorAll("[data-pic]").forEach(i => i.classList.toggle("on", i.dataset.pic === key));
    root.querySelector(".lb-text h2").textContent = L(`Game.${g.name}`);
    root.querySelector(".lb-text p").textContent = L(`Game.${g.name}Desc`);
  }
  _onPosition(position) { super._onPosition(position); const r = this._root(); if (r?.classList.contains("lb-games")) fitVotes(r); }

  _launch({ Game, variant }) {
    const players = seatedPlayers();
    if (players.length < 2) { ui.notifications.warn(L("Lobby.NeedTwo")); return bus.openLobbyForAll("players"); }
    this._votes = {}; this._voting = false; this.only = ""; this._pick = "";
    new Game().startGame({ players, variant });
    bus.openTable(Game.KIND);
    bus.emit("OPEN_TABLE", { kind: Game.KIND });
  }
}
