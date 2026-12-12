// ============================================================
// Card Games VTT — scripts/table-stage.mjs
// Общий круглый стол для всех карточных игр: пол, стулья спинкой наружу,
// столешница (зелёное сукно или бордо), портреты, руки веером, ставки,
// фишка дилера, декор у мест и банк, куда летят монеты.
// Сцена рисуется в своих координатах 1344×896 и масштабируется под окно.
// ============================================================

import { MODULE_ID, esc } from "./bus.mjs";

const A = "modules/burn-gambling/poker/assets/table";
const W = 1344, H = 896;
const CX = W / 2, CY = H / 2, K = 280, ROUT = .98 * K, RFELT = .82 * K;
const ZX = CX, ZY = CY + 38, RX = 84, RY = 26;            // овал банка под общими картами

const P = (th, d) => [CX + d * Math.cos(th * Math.PI / 180), CY + d * Math.sin(th * Math.PI / 180)];
const px = (v) => `${Math.round(v * 10) / 10}px`;
// Кавычка или скобка в имени файла рвала бы url('…')
const cssUrl = (s) => esc(String(s).replace(/['()\\]/g, (c) => "%" + c.charCodeAt(0).toString(16)));

// декор у мест: [картинка, ширина, свой поворот]; высота = ширина × ASPECT
const DECO = [["mug", 60, 20], ["pouch", 62, -30], ["chalice", 36, 0], ["candle", 74, 35], ["bottle", 36, 0], ["dagger", 34, 60]];
const ASPECT = { mug: 89 / 117, pouch: 102 / 136, chalice: 76 / 72, candle: 108 / 158, bottle: 1, dagger: 458 / 127 };

// размеры карт: маленькие у чужих мест, большие у своего
const CARD = { poker: { s: [44, 61], b: [76, 105] }, uno: { s: [44, 65], b: [72, 106] } };
const SPAN = { s: 132, b: 380 };                          // наибольшая ширина веера

export function feltKey() {
  return game.settings.get(MODULE_ID, "tableFelt") === "bordo" ? "bordo" : "green";
}

// раскладка мест: зритель всегда внизу
function seatAngles(n, viewer) {
  return Array.from({ length: n }, (_, i) => 90 + ((i - viewer + n) % n) * 360 / n);
}

// веер карт у края сукна: центр, шаг вдоль касательной, размеры
function fan(th, big, n, kind) {
  const [cw, ch] = CARD[kind]?.[big ? "b" : "s"] ?? CARD.poker[big ? "b" : "s"];
  const span = SPAN[big ? "b" : "s"];
  const step = n > 1 ? Math.min(big ? cw + 6 : cw * .62, span / (n - 1)) : 0;
  const [x, y] = P(th, RFELT - (big ? 66 : 42));
  const rot = th - 90, ux = Math.cos(rot * Math.PI / 180), uy = Math.sin(rot * Math.PI / 180);
  return { x, y, rot, ux, uy, step, cw, ch, half: step * (n - 1) / 2 };
}

/**
 * HTML сцены. seats — по индексу игрока:
 *   { cls, img, name, gold, tags:[html], hand:[html], kind:"poker"|"uno", bet, extra:html }
 * center — html середины стола; pot — сумма банка или null (нет банка в игре);
 * dealerIdx — у кого фишка дилера (или -1); coins — html монет банка;
 * maxHand — обычный размер руки: под него держим место, чтобы декор не прыгал.
 */
export function stageHTML({ seats, viewer = 0, center = "", pot = null, potLabel = "", dealerIdx = -1, coins = "", maxHand = 2 }) {
  const n = seats.length, ang = seatAngles(n, viewer);
  const out = [];
  const bg = (img, z, extra = "") => `<div class="cg-layer" style="background-image:url(${A}/${img}.webp);z-index:${z}${extra}"></div>`;
  out.push(bg("floor", 0), bg(feltKey() === "bordo" ? "top-b" : "top-a", 2));

  const obst = [];                                         // занятые прямоугольники для декора и фишки
  const box = (x, y, hw, hh, pad = 0) => obst.push([x - hw - pad, y - hh - pad, x + hw + pad, y + hh + pad]);
  // середина стола и банк заняты всегда
  box(CX, CY - 40, 150, 40, 10);
  if (pot !== null) { box(ZX, ZY, RX, RY, 10); box(CX, CY + 92, 70, 14); }

  seats.forEach((s, i) => {
    const th = ang[i], big = i === viewer;
    const [fx, fy] = P(th, ROUT + 24);
    box(fx, fy, 40, 40); box(fx, fy + 50, 62, 10);
    // стул спинкой наружу
    const [cx, cy] = P(th, ROUT + 36);
    out.push(`<div class="cg-shd cg-chair"><img src="${A}/${i % 2 ? "chair1" : "chair"}.webp" style="left:${px(cx)};top:${px(cy)};transform:translate(-50%,-50%) rotate(${th + 90}deg)"></div>`);

    // веер: позиции считаем для фактического числа карт, а место под декор — для полного веера
    const f = fan(th, big, s.hand.length, s.kind);
    const fMax = fan(th, big, Math.max(s.hand.length, maxHand), s.kind);
    const rad = (fMax.half + fMax.cw / 2), hh = fMax.ch / 2;
    const ax = Math.abs(fMax.ux) * rad + Math.abs(fMax.uy) * hh, ay = Math.abs(fMax.uy) * rad + Math.abs(fMax.ux) * hh;
    box(fMax.x, fMax.y, ax, ay, 18);
    const cards = s.hand.map((c, j) => {
      const o = (j - (s.hand.length - 1) / 2) * f.step;
      const tilt = s.hand.length > 1 ? (j - (s.hand.length - 1) / 2) * Math.min(6, 24 / s.hand.length) : 0;
      return `<div class="cg-slot${big ? " big" : ""}" style="left:${px(f.x + f.ux * o)};top:${px(f.y + f.uy * o)};width:${f.cw}px;height:${f.ch}px;transform:translate(-50%,-50%) rotate(${f.rot + tilt}deg);z-index:${10 + j}">${c}</div>`;
    }).join("");

    // ставка — сразу за последней картой веера
    let bet = "";
    if (s.bet) {
      const o = (s.hand.length ? f.half + f.cw / 2 : 0) + 20;
      const bx = f.x + f.ux * o, by = f.y + f.uy * o;
      bet = `<div class="cg-bet" style="left:${px(bx)};top:${px(by)}">${s.bet}</div>`;
    }
    const bo = (fMax.half + fMax.cw / 2) + 20; box(fMax.x + fMax.ux * bo, fMax.y + fMax.uy * bo, 22, 12, 10);

    const face = s.img ? `<div class="cg-face" style="background-image:url('${cssUrl(s.img)}')"></div>` : `<div class="cg-face cg-noface"><i class="fa-solid fa-user"></i></div>`;
    const tags = (s.tags ?? []).filter(Boolean).join("");
    // доп. блок (статус, кнопки NPC): у своего места — справа от портрета, у чужих — снаружи стола
    const ux = Math.cos(th * Math.PI / 180), uy = Math.sin(th * Math.PI / 180);
    let extra = "";
    if (s.extra) {
      extra = big
        ? `<div class="cg-extra" style="left:${px(fx + 120)};top:${px(fy + 4)};transform:translate(0,-50%)">${s.extra}</div>`
        : `<div class="cg-extra" style="left:${px(P(th, ROUT + 64)[0])};top:${px(P(th, ROUT + 64)[1])};transform:translate(calc(-50% + ${Math.round(ux * 50)}%),calc(-50% + ${Math.round(uy * 50)}%))">${s.extra}</div>`;
    }
    out.push(`<div class="${s.cls ?? ""} cg-seat" data-pidx="${i}">
      <div class="cg-portrait" style="left:${px(fx)};top:${px(fy)}">${face}${tags ? `<div class="cg-tags">${tags}</div>` : ""}</div>
      <div class="cg-name" style="left:${px(fx)};top:${px(fy + 50)}"><b>${esc(s.name)}</b>${s.gold ? `<span>${s.gold}</span>` : ""}</div>
      ${extra}${cards}${bet}
    </div>`);
  });

  // фишка дилера и декор: ближайшее свободное место у края сукна
  const hit = (x, y, hw, hh) => obst.some(([a, b, c, d]) => x + hw > a && x - hw < c && y + hh > b && y - hh < d);
  const spot = (th, hw, hh, from, to) => {
    const r = Math.max(hw, hh), dds = to < 50 ? [r - 10, r - 4, r + 4] : [r - 4, -2, r + 6, r + 18, r + 30];
    for (let a = from; a <= to; a += 3) for (const da of [a, -a]) for (const dd of dds) {
      const [x, y] = P(th + da, RFELT - dd);
      if (!hit(x, y, hw, hh)) { box(x, y, hw, hh, 6); return [x, y]; }
    }
    return null;
  };
  if (dealerIdx >= 0 && dealerIdx < n) {
    const d = spot(ang[dealerIdx], 18, 18, 8, 36);
    if (d) out.push(`<div class="cg-dealer" style="left:${px(d[0])};top:${px(d[1])}"><b>${game.i18n.localize("POKER.Table.Dealer")}</b></div>`);
  }
  seats.forEach((_, i) => {
    const th = ang[i], [name, w0, tilt] = DECO[i % DECO.length], w = n >= 5 ? Math.round(w0 * .8) : w0, h = w * ASPECT[name];
    const rot = th - 90 + tilt, q = rot * Math.PI / 180;
    const hw = (Math.abs(w * Math.cos(q)) + Math.abs(h * Math.sin(q))) / 2, hh = (Math.abs(w * Math.sin(q)) + Math.abs(h * Math.cos(q))) / 2;
    const xy = spot(th, hw, hh, 20, 80);
    if (xy) out.push(`<div class="cg-shd cg-prop"><img src="${A}/${name}.webp" style="left:${px(xy[0])};top:${px(xy[1])};width:${w}px;transform:translate(-50%,-50%) rotate(${rot}deg)"></div>`);
  });

  out.push(`<div class="cg-center" style="left:${CX}px;top:${CY - 40}px">${center}</div>`);
  if (pot !== null) out.push(`<div class="cg-coins">${coins}</div><div class="cg-pot" style="left:${CX}px;top:${CY + 92}px">${potLabel}</div>`);
  return `<div class="cg-stage">${out.join("")}</div>`;
}

// ── Банк: монеты копятся в овале и летят от того, кто поставил ──────────────
const coinsFor = (v, unit) => v > 0 ? Math.max(1, Math.min(70, Math.round(5 * Math.sqrt(v / unit)))) : 0;
const rnd = (i, s) => { const x = Math.sin(i * 127.1 + s * 311.7) * 43758.5453; return x - Math.floor(x); };
function coinAt(i) {
  const a = rnd(i, 1) * Math.PI * 2, r = Math.pow(rnd(i, 2), .8);
  return [ZX + Math.cos(a) * r * RX, ZY + Math.sin(a) * r * RY - Math.min(6, i * .08), rnd(i, 3) * 360];
}
const coinStyle = (x, y, r) => `transform:translate(${px(x - 11)},${px(y - 11)}) rotate(${Math.round(r)}deg)`;

export class PotCoins {
  constructor() { this.pot = 0; this.n = 0; this.stacks = null; this.unit = 10; }
  reset() { this.pot = 0; this.n = 0; this.stacks = null; }
  // статичные монеты, которые уже лежат в банке
  html() {
    let h = ""; for (let i = 0; i < this.n; i++) { const [x, y, r] = coinAt(i); h += `<div class="cg-coin" style="${coinStyle(x, y, r)}"></div>`; }
    return h;
  }
  /**
   * После отрисовки: досыпать монеты под новый банк.
   * stacks — запасы игроков по индексу (кто потерял фишки — тот и бросал);
   * unit — «единица» ставки (большой блайнд), от неё считается число монет.
   */
  sync(root, pot, stacks, viewer, unit) {
    const layer = root.querySelector(".cg-coins"); if (!layer) return;
    if (unit > 0) this.unit = unit;
    const prev = this.stacks; this.stacks = stacks.slice();
    if (pot < this.pot || !prev || prev.length !== stacks.length) {    // новая раздача или первый показ
      const keep = !prev || prev.length !== stacks.length;
      this.pot = pot; layer.innerHTML = "";
      this.n = keep ? coinsFor(pot, this.unit) : 0;
      if (keep) { layer.innerHTML = this.html(); return; }
    }
    const want = coinsFor(pot, this.unit) - this.n;
    const paid = stacks.map((v, i) => Math.max(0, (prev[i] ?? v) - v));
    const total = paid.reduce((a, b) => a + b, 0);
    this.pot = pot;
    if (want <= 0) return;
    const ang = seatAngles(stacks.length, viewer);
    const from = total > 0 ? paid.map((v, i) => [v, i]).filter(([v]) => v > 0) : [[1, -1]];
    let left = want, j = 0;
    from.forEach(([v, i], k) => {
      const cnt = k === from.length - 1 ? left : Math.max(1, Math.round(want * v / (total || 1)));
      left -= cnt;
      const [sx, sy] = i >= 0 ? P(ang[i], ROUT + 24) : [CX, CY - 200];
      if (i >= 0 && v > 0) this._plus(layer, sx, sy - 50, v);
      for (let c = 0; c < cnt; c++, j++) this._throw(layer, sx, sy, j);
    });
  }
  _throw(layer, sx, sy, j) {
    const i = this.n++, [tx, ty, tr] = coinAt(i);
    const e = document.createElement("div"); e.className = "cg-coin"; e.style.cssText = coinStyle(tx, ty, tr);
    layer.appendChild(e);
    const mx = (sx + tx) / 2, my = (sy + ty) / 2 - 60;
    e.animate([
      { transform: `translate(${px(sx - 11)},${px(sy - 11)}) scale(1.1) rotate(0deg)`, opacity: 0 },
      { transform: `translate(${px(mx - 11)},${px(my - 11)}) scale(1.7) rotate(${tr / 2}deg)`, opacity: 1, offset: .45 },
      { transform: `translate(${px(tx - 11)},${px(ty - 11)}) scale(1) rotate(${tr}deg)`, opacity: 1 },
    ], { duration: 620, delay: j * 70, easing: "cubic-bezier(.35,.55,.45,1)", fill: "backwards" });
  }
  _plus(layer, x, y, v) {
    const e = document.createElement("div"); e.className = "cg-plus"; e.textContent = `+${v}`;
    e.style.left = px(x); e.style.top = px(y); layer.appendChild(e);
    e.animate([{ transform: "translate(-50%,-50%)", opacity: 1 }, { transform: "translate(-50%,-140%)", opacity: 0 }], { duration: 1200, fill: "forwards" })
      .finished.then(() => e.remove()).catch(() => {});
  }
}

// ── Масштаб сцены под окно ──────────────────────────────────────────────────
export function fitStage(root) {
  if (root._cgFit) return;
  const upd = () => {
    const r = root.getBoundingClientRect(); if (!r.width || !r.height) return;
    root.style.setProperty("--cg-scale", Math.min(r.width / W, r.height / H).toFixed(4));
  };
  root._cgFit = new ResizeObserver(upd); root._cgFit.observe(root); upd();
}
export function unfitStage(root) { root?._cgFit?.disconnect(); }

// ── Интерфейс поверх сцены: плашка, панели, инструменты, действия ────────────
/**
 * last — последнее действие из журнала (строка под баннером);
 * panels — { key: {icon, title, html} }; open — ключ открытой панели;
 * tools — доп. кнопки [{id, icon, title}]; actions — html кнопок хода.
 */
export function hudHTML({ title = "", info = "", banner = "", last = "", panels = {}, open = null, tools = [], actions = "" }) {
  const pbtn = Object.entries(panels).map(([k, p]) =>
    `<button type="button" class="cg-tool${open === k ? " active" : ""}" data-panel="${k}" data-tooltip="${esc(p.title)}"><i class="${p.icon}"></i></button>`).join("");
  const tbtn = tools.map((t) => `<button type="button" class="cg-tool" id="${t.id}" data-tooltip="${esc(t.title)}"><i class="${t.icon}"></i></button>`).join("");
  const pan = open && panels[open] ? `<div class="cg-panel"><h3>${esc(panels[open].title)}</h3><div class="cg-panel-body">${panels[open].html}</div></div>` : "";
  return `<div class="cg-hud">
    <div class="cg-badge">${title ? `<b>${title}</b>` : ""}${info ? `<span>${info}</span>` : ""}</div>
    ${banner || last ? `<div class="cg-top">${banner ? `<div class="cg-banner">${banner}</div>` : ""}${last ? `<div class="cg-last">${last}</div>` : ""}</div>` : ""}
    ${pan}
    <div class="cg-tools">${pbtn}${tbtn}</div>
    ${actions ? `<div class="cg-actions">${actions}</div>` : ""}
  </div>`;
}

// кнопки панелей и сукна (у ГМ); onPanel(key|null) — перерисовать
export function bindHud(root, current, onPanel) {
  root.querySelectorAll(".cg-tool[data-panel]").forEach((b) => b.addEventListener("click", () => {
    const k = b.dataset.panel; onPanel(current === k ? null : k);
  }));
  root.querySelector("#cg-felt")?.addEventListener("click", async () => {
    if (!game.user.isGM) return;
    await game.settings.set(MODULE_ID, "tableFelt", feltKey() === "bordo" ? "green" : "bordo");
  });
}

export const feltTool = () => game.user.isGM ? [{ id: "cg-felt", icon: "fa-solid fa-palette", title: game.i18n.localize("POKER.Table.FeltToggle") }] : [];

// аватар актёра для портрета (без «mystery-man»)
export const actorImg = (actorId) => {
  const a = actorId ? game.actors.get(actorId) : null;
  return a?.img && !a.img.includes("mystery-man") ? a.img : "";
};
