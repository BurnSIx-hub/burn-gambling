// ============================================================
// Card Games VTT — scripts/seat-picker.mjs
// Форма рассадки: шесть мест, персонаж и игрок на каждом.
// Одна на лобби и на подготовку покера.
// ============================================================

import { MODULE_ID, L, LF, esc, activePlayers } from "./bus.mjs";
import { getStakesConfig, isCurrencyMode, startingFunds, fmt } from "./currency.mjs";
import { actorImg } from "./table-stage.mjs";
import { thumbAttrs, fillThumbs } from "./thumb.mjs";

const MAX_PLAYERS = 6;
export const isImportant = (a) => !!a.flags?.[MODULE_ID]?.importantNPC;

/** Актёры без листа с валютой за стол «на валюту» не садятся; фишки годятся любой системе. */
const canPay = (a, stakes) => !isCurrencyMode(stakes) || !!a.system?.currency;

/** Персонажи игроков и отмеченные NPC. */
function seatActors(stakes) {
  return game.actors.filter(a => canPay(a, stakes)
    && (a.type === "character" || (a.type !== "npc" && a.hasPlayerOwner) || isImportant(a)));
}
export const npcActors = () => { const st = getStakesConfig(); return game.actors.filter(a => a.type === "npc" && canPay(a, st)); };

export const actorOption = (a) => `<option value="${a.id}">${esc(a.name)}${isImportant(a) ? " ⭐" : ""}</option>`;

export function seatsHTML() {
  const actors = seatActors(getStakesConfig()).map(actorOption).join("");
  const users = activePlayers().map(u => `<option value="${u.id}">${esc(u.name)}</option>`).join("");
  return `<div class="setup-players">${Array.from({ length: MAX_PLAYERS }, (_, i) => `
    <div class="setup-player">
      <label>${LF("Lobby.Seat", { n: i + 1 })}</label>
      <select class="seat-actor"><option value="">${L("Lobby.Empty")}</option>${actors}</select>
      <div class="setup-preview">—</div>
      <select class="setup-user"><option value="">${L("Lobby.NpcManaged")}</option>${users}</select>
    </div>`).join("")}</div>`;
}

export function bindSeats(root) {
  root.querySelectorAll(".setup-player").forEach(row => {
    row.querySelector(".seat-actor").addEventListener("change", () => previewSeat(row));
  });
}

export function previewSeat(row) {
  const a = game.actors.get(row.querySelector(".seat-actor").value);
  const img = a && actorImg(a.id), stakes = getStakesConfig();
  row.querySelector(".setup-preview").innerHTML = a
    ? `${img ? `<img ${thumbAttrs(img, 160)}>` : "🧙"}<span class="pp">${fmt(startingFunds(a, stakes), stakes)}</span>` : "—";
  fillThumbs(row);
}

/** Список игроков или null, если рассадка не годится (о причине уже сказано). */
export function collectSeats(root) {
  const players = [], actors = new Set(), users = new Set();
  for (const [i, row] of root.querySelectorAll(".setup-player").entries()) {
    const actorId = row.querySelector(".seat-actor").value, userId = row.querySelector(".setup-user").value || null;
    if (!actorId) continue;
    if (actors.has(actorId)) { ui.notifications.warn(LF("P.DupSeat", { n: i + 1 })); return null; }
    if (userId && users.has(userId)) { ui.notifications.warn(LF("P.DupUser", { name: game.users.get(userId)?.name ?? "" })); return null; }
    actors.add(actorId); if (userId) users.add(userId);
    players.push({ actorId, userId });
  }
  if (players.length < 2) { ui.notifications.warn(L("Lobby.MinTwoPlayers")); return null; }
  return players;
}
