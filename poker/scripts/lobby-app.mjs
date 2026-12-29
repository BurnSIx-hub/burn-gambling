// ============================================================
// Card Games VTT — scripts/lobby-app.mjs  (Foundry V13/V14)
// ГМ рассаживает игроков и выбирает игру, игроки за неё голосуют.
// ============================================================

import { MODULE_ID, bus, L, LF, esc, liveTable } from "./bus.mjs";
import { PokerGame }     from "./poker-game.mjs";
import { BlackjackGame } from "./blackjack-game.mjs";
import { DurakGame }     from "./durak-game.mjs";
import { UnoGame }       from "./uno-game.mjs";
import { DleGame }       from "./dle-game.mjs";
import { MODES }         from "./dle-data.mjs";
import { makeRoot }      from "./table-app.mjs";
import { seatsHTML, bindSeats, previewSeat, collectSeats, npcActors, actorOption, isImportant } from "./seat-picker.mjs";

// key — что выбирают; name — ключ POKER.Game.*
const GAMES = [
  { key: "poker",       icon: "♠",  name: "Poker",      Game: PokerGame },
  { key: "blackjack",   icon: "21", name: "Blackjack",  Game: BlackjackGame },
  { key: "durak",       icon: "🃏", name: "Durak",      Game: DurakGame, variant: "podkidnoy" },
  { key: "durak-perev", icon: "↩",  name: "DurakPerev", Game: DurakGame, variant: "perevodny" },
  { key: "uno",         icon: "🎴", name: "Uno",        Game: UnoGame },
  ...Object.entries(MODES).map(([k, m]) => ({ key: `dle-${k}`, icon: m.icon, name: m.name, Game: DleGame, variant: k })),
];

export class LobbyApp extends foundry.applications.api.ApplicationV2 {
  step     = "players";   // players | games
  only     = "";          // вид игр, открытый своей плиткой в BurnHub ("dle"); пусто — все
  _players = [];
  _voting  = false;       // голосование открыто этим ГМом и ещё не кончилось игрой
  _votes   = {};          // { userId: gameKey }, ведёт ГМ и рассылает всем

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
  _heading() { return this.only === "dle" ? `⚜ ${L("DLE.Title")} ⚜` : L("Lobby.Title"); }

  publicState() { return { step: this.step, votes: this._votes, only: this.only }; }
  /** Состояние голосования от ГМа. */
  receive({ step, votes, only = "" }) {
    if (game.user.isGM) return;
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
    if (this.step !== "games" || !this._games().some(g => g.key === key)) return;
    this._votes[user.id] = key;
    this._publish();
  }
  _publish() { bus.emit("LOBBY_STATE", this.publicState()); this.draw(); }

  draw() {
    const root = this._root(); if (!root) return;
    if (this.window?.title) this.window.title.textContent = this.title;
    if (this.step === "games") this._drawGames(root);
    else if (game.user.isGM) this._drawPlayers(root);
    else root.innerHTML = `
      <div id="poker-title">${this._heading()}</div>
      ${this._backHTML()}
      <div class="wait-screen">
        <div class="ws">${L("Lobby.WaitingGM")}</div>
        <div class="wait-spin">🃏</div>
      </div>`;
    root.querySelector("#lobby-table")?.addEventListener("click", () => bus.openTable(bus.last.kind));
  }

  /** Партия уже идёт: закрытое окно стола возвращают отсюда. */
  _backHTML() {
    const t = liveTable(); if (!t) return "";
    const name = L(`Game.${{ poker: "Poker", blackjack: "Blackjack", durak: t.state.variant === "perevodny" ? "DurakPerev" : "Durak", uno: "Uno", dle: MODES[t.state.mode]?.name }[t.kind]}`);
    return `<div class="btn-row"><button id="lobby-table" class="g">${LF("Lobby.BackToTable", { name })}</button></div>`;
  }

  _drawPlayers(root) {
    const npcs = npcActors();
    const rows = npcs.map(a => `<label class="npc-imp-row${isImportant(a) ? " is-imp" : ""}">
        <input type="checkbox" data-actorid="${a.id}" ${isImportant(a) ? "checked" : ""}><span>${esc(a.name)}</span>
      </label>`).join("") || `<div class="hint">${L("Lobby.NoNpcs")}</div>`;

    root.innerHTML = `
      <div id="poker-title">${this._heading()}<span class="gm-badge">GM</span></div>
      ${this._backHTML()}
      <div class="setup-hint">
        ${L("Lobby.SetupHint")}<br>
        <kbd>Numpad 7</kbd> — ${L("Lobby.OpenForAll")} &nbsp; <kbd>Shift+&lt;</kbd> — ${L("Lobby.OpenOwn")}
      </div>
      ${seatsHTML()}
      <details class="npc-imp-section">
        <summary>${L("Lobby.ImportantNpcs")} <span class="npc-imp-count">${npcs.filter(isImportant).length}</span></summary>
        <div class="npc-imp-list">${rows}</div>
      </details>
      <div class="btn-row" style="padding:8px 14px 14px">
        <button id="lobby-next" class="g" style="font-size:1.1em;padding:10px 36px">${L("Lobby.Next")}</button>
      </div>`;

    bindSeats(root);
    root.querySelectorAll("input[data-actorid]").forEach(cb => cb.addEventListener("change", () => this._toggleNpc(root, cb)));
    root.querySelector("#lobby-next").addEventListener("click", () => {
      const players = collectSeats(root);
      if (!players) return;
      this._players = players;
      bus.openLobbyForAll("games");
    });
  }

  /** Отмеченный NPC сразу появляется в списках мест (и пропадает, если снять). */
  async _toggleNpc(root, cb) {
    const actor = game.actors.get(cb.dataset.actorid); if (!actor) return;
    await actor.update({ [`flags.${MODULE_ID}.importantNPC`]: cb.checked });
    cb.closest(".npc-imp-row").classList.toggle("is-imp", cb.checked);
    root.querySelector(".npc-imp-count").textContent = root.querySelectorAll("input[data-actorid]:checked").length;
    root.querySelectorAll(".setup-player").forEach(row => {
      const sel = row.querySelector(".seat-actor");
      sel.querySelector(`option[value="${actor.id}"]`)?.remove();
      if (cb.checked) sel.insertAdjacentHTML("beforeend", actorOption(actor));
      previewSeat(row);
    });
  }

  _drawGames(root) {
    const isGM = game.user.isGM, mine = this._votes[game.user.id];
    const cards = this._games().map(g => {
      const voters = Object.entries(this._votes).filter(([, k]) => k === g.key).map(([id]) => esc(game.users.get(id)?.name ?? "?"));
      const voted = !isGM && mine === g.key;
      const hint = isGM ? ["gm", "Lobby.Start"] : voted ? ["voted", "Lobby.Voted"] : ["", "Lobby.Vote"];
      return `<div class="game-card${voted ? " voted" : ""}" data-game="${g.key}">
        <div class="game-icon">${g.icon}</div>
        <div class="game-info">
          <div class="game-name">${L(`Game.${g.name}`)}</div>
          <div class="game-desc">${L(`Game.${g.name}Desc`)}</div>
        </div>
        <div class="vote-bar">${voters.length ? `👍 ${voters.join(", ")}` : "—"}</div>
        <span class="game-action-hint ${hint[0]}">${L(hint[1])}</span>
      </div>`;
    }).join("");

    root.innerHTML = `
      <div id="poker-title">${L("Lobby.ChooseGame")}${isGM ? '<span class="gm-badge">GM</span>' : ""}</div>
      ${this._backHTML()}
      <div class="setup-hint" style="text-align:center;padding-bottom:6px">${isGM
        ? `${L("Lobby.PlayersLabel")} <strong style="color:#f0c040">${this._players.length}</strong>
           &nbsp;·&nbsp;<span id="lobby-back" style="cursor:pointer;color:#80b0ff;text-decoration:underline">${L("Lobby.ChangeLineup")}</span>`
        : L("Lobby.VoteHint")}</div>
      <div id="lobby-games">${cards}</div>`;

    root.querySelector("#lobby-back")?.addEventListener("click", () => { this.setStep("players"); this._publish(); });
    root.querySelectorAll(".game-card").forEach(card => card.addEventListener("click", () => {
      if (isGM) this._launch(GAMES.find(g => g.key === card.dataset.game));
      else bus.emit("LOBBY_VOTE", { game: card.dataset.game });
    }));
  }

  _launch({ Game, variant }) {
    this._votes = {}; this._voting = false; this.only = "";
    new Game().startGame({ players: this._players, variant });
    bus.openTable(Game.KIND);
    bus.emit("OPEN_TABLE", { kind: Game.KIND });
  }
}
