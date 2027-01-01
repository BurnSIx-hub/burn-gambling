// ============================================================
// Poker Table VTT — scripts/poker-settings.mjs
// ============================================================

import { MODULE_ID, bus, L, esc } from "./bus.mjs";
import { getStakesConfig, CURRENCY_KEYS } from "./currency.mjs";
import { UNO_RULE_IDS, getUnoRules }      from "./uno-game.mjs";
import { monsterPacks, packId }           from "./dle-data.mjs";

// Рубашки: картинка и цвет — в poker.css (.skin-*), названия — POKER.Skin.* и POKER.SkinDesc.*
const CARD_SKINS = [
  "classic", "tavern", "ocean", "forest", "gold", "obsidian",
  "eclipse", "tide", "astro", "roots", "wave", "rose",
];
// Слои живых рубашек поверх основы; что и как движется — в poker.css, «Живые рубашки»
const layers = (names) => names.split(" ").map(n => `<i class="bk-${n}"></i>`).join("");
const LIVE_BACKS = {
  eclipse: layers("glow spark-a spark-b sheen"),
  tide:    layers("sea spark-a spark-b"),
  astro:   layers("ring1 ring2 ring3"),
  roots:   layers("pulse"),
  wave:    `<i class="bk-waves">${layers("band1 band2 band3 band4")}</i>`,
  rose:    layers("light"),
};
const FONTS = ["Caveat", "Alegreya", "Pacifico"];

// Рубашка и сукно меняются сразу, не дожидаясь чужого хода
const redrawTables = () => {
  for (const app of Object.values(bus.apps)) if (app.rendered && app.table.phase !== "setup") app.draw();
};

export class PokerSettings {
  static register() {
    game.settings.register(MODULE_ID, "uiFont", { scope: "client", config: false, type: String, default: "Caveat" });
    game.settings.register(MODULE_ID, "cardSkin", { scope: "client", config: false, type: String, default: "classic", onChange: redrawTables });
    game.settings.register(MODULE_ID, "animateBacks", { scope: "client", config: false, type: Boolean, default: true, onChange: redrawTables });
    game.settings.register(MODULE_ID, "dleLegend", { scope: "client", config: false, type: Boolean, default: true, onChange: redrawTables });
    // Сукно круглого стола: зелёное или бордо (видят все, меняет ГМ)
    game.settings.register(MODULE_ID, "tableFelt", { scope: "world", config: false, type: String, default: "green", onChange: redrawTables });
    // ── Stakes (poker & blackjack): toy chips by default ──────
    game.settings.register(MODULE_ID, "stakesMode", {
      scope:"world", config:false, type:String, default:"none", onChange: () => bus.refreshSeats(),
    });
    game.settings.register(MODULE_ID, "stakesCurrency", {
      scope:"world", config:false, type:String, default:"gp", onChange: () => bus.refreshSeats(),
    });
    game.settings.register(MODULE_ID, "chipStack", {
      scope:"world", config:false, type:Number, default:1000,
    });
    // ── UNO house rules (object of booleans, see UNO_RULE_IDS) ─
    game.settings.register(MODULE_ID, "unoRules", {
      scope:"world", config:false, type:Object, default:{},
    });
    // ── «Угадай, кто»: взнос, бестиарий (пусто — выбирается сам),
    //    откуда картинки (world | library) и своя библиотека: папка или ссылка ─
    game.settings.register(MODULE_ID, "dleAnte",   { scope:"world", config:false, type:Number, default:10 });
    game.settings.register(MODULE_ID, "dlePack",   { scope:"world", config:false, type:String, default:"" });
    game.settings.register(MODULE_ID, "dleSource", { scope:"world", config:false, type:String, default:"world" });
    // Настройки мира Foundry отдаёт всем, а по адресу библиотеки игрок нашёл бы ответ: он хранится в браузере ГМа
    game.settings.register(MODULE_ID, "dleLibrary",{ scope:"client", config:false, type:String, default:"" });
    game.settings.registerMenu(MODULE_ID, "pokerSettingsMenu", {
      name:"POKER.Settings.MenuName", label:"POKER.Settings.MenuLabel",
      hint:"POKER.Settings.MenuHint", icon:"fas fa-dice",
      type:PokerSettingsApp, restricted:false,
    });
  }

  // Незнакомое значение (рубашку убрали из набора) — обычная рубашка и обычный шрифт
  static getCardSkin() { const v = game.settings.get(MODULE_ID, "cardSkin"); return CARD_SKINS.includes(v) ? v : CARD_SKINS[0]; }
  /**
   * Рубашка карты. Фаза движения берётся от общих часов, поэтому перерисовка стола
   * её не сбивает; n сдвигает фазу, чтобы соседние карты не мигали хором.
   */
  static cardBack(cls, { skin = PokerSettings.getCardSkin(), n = 0, covered = false, animate = game.settings.get(MODULE_ID, "animateBacks") } = {}) {
    const still = covered || !LIVE_BACKS[skin] || !animate || game.settings.get("core", "photosensitiveMode")
      || matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (still) return `<div class="${cls} skin-${skin}"></div>`;
    return `<div class="${cls} skin-${skin} bk-live" style="--t:-${(performance.now() / 1000 + n * 2.7).toFixed(2)}s">${LIVE_BACKS[skin]}</div>`;
  }
  /** Рубашка с картинкой, а не простой узор. */
  static isLive(skin) { return !!LIVE_BACKS[skin]; }
  static getUIFont()   { const v = game.settings.get(MODULE_ID, "uiFont");   return FONTS.includes(v) ? v : FONTS[0]; }
  static applyFont(root) {
    const font = `'${PokerSettings.getUIFont()}'`;
    root.style.setProperty("--cg-font", font);
    root.style.setProperty("--cg-font-title", font);
  }
}

// ── Settings Application ──────────────────────────────────────
export class PokerSettingsApp extends foundry.applications.api.ApplicationV2 {
  static DEFAULT_OPTIONS = {
    id: "poker-settings-app",
    window: { title: "POKER.Settings.Title", resizable: true },
    position: { width: 520, height: "auto" },
    classes: ["poker-dialog", "poker-settings-app"],
  };

  async _renderHTML() {
    const el = document.createElement("div");
    el.className = "pset-frame";
    el.innerHTML = this._buildHTML();
    return el;
  }
  _replaceHTML(result, content) { content.replaceChildren(result); }

  // GM-only: stakes mode + UNO house rules
  _buildGMHTML() {
    const stakes = getStakesConfig(), unoRules = getUnoRules();
    const curOpts = CURRENCY_KEYS.map(k =>
      `<option value="${k}" ${stakes.key===k?"selected":""}>${L(`CurName.${k}`)} (${L(`Cur.${k}`)})</option>`
    ).join("");

    const ruleRows = UNO_RULE_IDS.map(id => `
      <label class="uno-rule-row" title="${L(`UnoRuleDesc.${id}`)}"
        style="display:flex;align-items:center;gap:6px;cursor:pointer;font-size:.92em;color:#e8d9a0">
        <input type="checkbox" class="uno-rule-cb" data-rule="${id}" ${unoRules[id]?"checked":""}>
        <span>${L(`UnoRule.${id}`)}</span>
      </label>`).join("");

    const pack = packId(), packs = monsterPacks().map(p => [p.collection,
      `${[game.modules.get(p.metadata.packageName)?.title, p.title].filter(Boolean).join(": ")} (${p.index.size})`]).concat(pack ? [] : [["", "—"]])
      .map(([id, name]) => `<option value="${esc(id)}" ${id === pack ? "selected" : ""}>${esc(name)}</option>`).join("");

    return `
      <div class="pset-group">
        <label>💰 ${L("Settings.StakesTitle")} <span style="font-size:.75em;color:#70a060">${L("Settings.ForAll")}</span></label>
        <div style="display:flex;flex-direction:column;gap:6px;margin:8px 0">
          <label style="cursor:pointer;color:#e8d9a0">
            <input type="radio" name="stakes-mode" value="none" ${stakes.mode!=="currency"?"checked":""}>
            ${L("Settings.StakesModeNone")}
          </label>
          <label style="cursor:pointer;color:#e8d9a0">
            <input type="radio" name="stakes-mode" value="currency" ${stakes.mode==="currency"?"checked":""}>
            ${L("Settings.StakesModeCurrency")}
          </label>
        </div>
        <div style="display:flex;gap:18px;align-items:center;flex-wrap:wrap;margin:6px 0">
          <span>
            <label style="color:#a0c870">${L("Settings.StakesStack")}</label>
            <input type="number" id="stakes-stack" value="${stakes.stack}" min="10" max="1000000" step="10" style="width:90px">
          </span>
          <span>
            <label style="color:#a0c870">${L("Settings.StakesCurrencyLabel")}</label>
            <select id="stakes-currency">${curOpts}</select>
          </span>
        </div>
        <div class="hint">${L("Settings.StakesHint")}</div>
      </div>

      <div class="pset-group">
        <label>🎴 ${L("Settings.UnoRulesTitle")} <span style="font-size:.75em;color:#70a060">${L("Settings.ForAll")}</span></label>
        <div class="hint" style="margin-bottom:6px">${L("Settings.UnoRulesHint")}</div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:5px 14px;max-height:240px;overflow-y:auto;padding-right:4px">
          ${ruleRows}
        </div>
      </div>

      <div class="pset-group">
        <label>🐉 ${L("DLE.Title")}: ${L("DLE.Pack")} <span style="font-size:.75em;color:#70a060">${L("Settings.ForAll")}</span></label>
        <select id="dle-pack" style="width:100%;margin:8px 0">${packs}</select>
        <div class="hint">${L("DLE.PackHint")}</div>
      </div>`;
  }

  _buildHTML() {
    const isGM = game.user.isGM, skin = PokerSettings.getCardSkin(), font = PokerSettings.getUIFont();
    const skinBtns = CARD_SKINS.map((id, n) => `
      <div class="skin-opt${id === skin ? " selected" : ""}" data-skin="${id}" title="${L(`Skin.${id}`)} — ${L(`SkinDesc.${id}`)}">
        ${PokerSettings.cardBack("skin-preview", { skin: id, n })}
        <span>${L(`Skin.${id}`)}</span>
      </div>`).join("");

    const felt = game.settings.get(MODULE_ID, "tableFelt") === "bordo" ? "bordo" : "green";
    const swatches = [["green", "top-a"], ["bordo", "top-b"]].map(([k, img]) =>
      `<div class="cswatch felt-opt${k===felt?" selected":""}" data-felt="${k}" title="${L(`Settings.Felt_${k}`)}"
            style="background:url('modules/burn-gambling/poker/assets/table/${img}.webp') center/240% no-repeat"></div>`
    ).join("");

    return `<div class="pset-scroll" style="padding:16px;background:#0d1a0f;color:#e8d9a0;font-family:'Alegreya',serif">
      <h2 style="font-family:'Caveat',cursive;color:#f0c040;text-align:center;margin-bottom:16px;font-size:1.1em">
        ${L("Settings.TableTitle")}
      </h2>

      <div class="pset-group">
        <label>🃏 ${L("Settings.SkinLabel")} <span style="font-size:.75em;color:#70a060">${L("Settings.OnlyYou")}</span></label>
        <div class="skin-grid">${skinBtns}</div>
        <div class="hint">${L("Settings.SkinHint2")}</div>
        <label class="pset-check" title="${L("Settings.AnimateBacksHint")}">
          <input type="checkbox" id="pset-animate" ${game.settings.get(MODULE_ID, "animateBacks") ? "checked" : ""}>
          <span>${L("Settings.AnimateBacks")}</span>
        </label>
      </div>

      ${isGM ? this._buildGMHTML() : ""}

      ${isGM ? `<div class="pset-group">
        <label>🟢 ${L("Settings.FeltLabel")} <span style="font-size:.75em;color:#70a060">${L("Settings.ForAll")}</span></label>
        <div class="color-swatches">${swatches}</div>
      </div>` : ""}

      <div class="pset-group">
        <label>⌨ ${L("Settings.Hotkeys")}</label>
        <div style="margin-top:16px">
          <label style="color:#f0c040;font-size:.9em;display:block;margin-bottom:8px">
            ✍️ ${L("Settings.UIFont")} <span style="font-size:.75em;color:#70a060">${L("Settings.OnlyYou")}</span>
          </label>
          <div style="display:flex;gap:10px;flex-wrap:wrap">
            ${FONTS.map(f => `
              <div class="font-choice${f === font ? " selected" : ""}" data-font="${f}" style="font-family:'${f}',cursive">
                ${L("Settings.FontSample")} 🃏 ${f}
              </div>`).join("")}
          </div>
        </div>
        <div style="font-size:.85em;color:#a0c870;line-height:2">
          <div><kbd style="background:#1a2a1a;border:1px solid #3a5a3a;border-radius:4px;padding:2px 7px;color:#c0e0a0;font-family:monospace">Numpad 7</kbd> — ${L("Lobby.OpenForAll")} <span style="color:#ff8888">(GM)</span></div>
          <div><kbd style="background:#1a2a1a;border:1px solid #3a5a3a;border-radius:4px;padding:2px 7px;color:#c0e0a0;font-family:monospace">Shift + &lt;</kbd> — ${L("Lobby.OpenOwn")} ${L("Settings.AnyPlayer")}</div>
        </div>
      </div>

    </div>

    <div class="pset-footer">
      <button id="pset-save"  class="g" style="padding:8px 28px;font-size:1.05em;cursor:pointer">${L("Settings.Save")}</button>
      <button id="pset-close"           style="padding:8px 20px;font-size:1.05em;cursor:pointer">${L("Settings.Close")}</button>
    </div>`;
  }

  _onRender(context, options) {
    super._onRender(context, options);
    const el = this.element;
    // Один выбранный из группы плиток
    for (const sel of [".skin-opt", ".font-choice", ".felt-opt"]) {
      const group = el.querySelectorAll(sel);
      group.forEach(o => o.addEventListener("click", () => group.forEach(x => x.classList.toggle("selected", x === o))));
    }
    el.querySelector("#pset-animate").addEventListener("change", (e) => {
      el.querySelectorAll(".skin-opt").forEach((o, n) => {
        o.firstElementChild.outerHTML = PokerSettings.cardBack("skin-preview", { skin: o.dataset.skin, n, animate: e.target.checked });
      });
    });
    el.querySelector("#pset-close").addEventListener("click", () => this.close());
    el.querySelector("#pset-save").addEventListener("click", (e) => { e.currentTarget.disabled = true; this._save(); });
  }

  async _save() {
    const el = this.element, set = (key, value) => game.settings.set(MODULE_ID, key, value);
    await set("cardSkin", el.querySelector(".skin-opt.selected").dataset.skin);
    await set("animateBacks", el.querySelector("#pset-animate").checked);
    await set("uiFont", el.querySelector(".font-choice.selected").dataset.font);
    document.querySelectorAll("#poker-root").forEach(PokerSettings.applyFont);
    // Настройки мира — только у ГМа, у игрока этих полей нет
    if (game.user.isGM) {
      await set("stakesMode", el.querySelector('input[name="stakes-mode"]:checked').value);
      await set("stakesCurrency", el.querySelector("#stakes-currency").value);
      await set("chipStack", Math.max(1, parseInt(el.querySelector("#stakes-stack").value) || 1000));
      await set("unoRules", Object.fromEntries([...el.querySelectorAll(".uno-rule-cb")].map(cb => [cb.dataset.rule, cb.checked])));
      await set("dlePack", el.querySelector("#dle-pack").value);
      await set("tableFelt", el.querySelector(".felt-opt.selected").dataset.felt);
    }
    ui.notifications.info(L("Settings.Saved"));
    this.close();
  }
}
