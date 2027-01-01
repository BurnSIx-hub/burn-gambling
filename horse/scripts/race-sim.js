// Симуляция скачек: детерминированная по зерну. Все клиенты считают один и тот же забег.
// Лошадь: {id, name, coat, silk, speed 1..10, stamina 1..10, style: 'front'|'closer'|'even', form:[места]}
(function (root) {
  function rng(seed) { // mulberry32
    let a = seed >>> 0;
    return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  const DT = 0.1;          // шаг, с
  const gauss = r => { let u = 0; for (let k = 0; k < 4; k++) u += r(); return (u - 2) * 1.7; };
  const LEN = 800;         // длина забега, условные метры (полтора круга)
  const BL = 15;           // длина корпуса, единиц забега (сбоку и сверху лошадь ровно такая)
  const BW = 1.15;         // ширина корпуса в дорожках
  const LMAX = 8.1;        // самая внешняя дорожка
  const STYLE = {
    front:  p => 1.06 - 0.10 * p,          // рвёт со старта, к концу сдаёт
    closer: p => 0.95 + 0.14 * p * p,      // копит силы, финиширует
    even:   p => 1.0,
  };
  // форма: средний результат последних забегов → небольшой бонус
  function formBonus(form, n) {
    if (!form || !form.length) return 0;
    const avg = form.reduce((a, b) => a + b, 0) / form.length;
    return (n / 2 - avg) / n * 0.03;
  }
  // ── после черты ──────────────────────────────────
  const FR = 12, GALLOP_HZ = 14 / FR;   // кадров в цикле галопа, циклов в секунду на полном ходу
  const V_EASE = 8, V_WALK = 5, WALK_S = 35 / 24, G2W = 0.8, W2I = 0.5;
  // вариант остановки: победитель вскидывает руку; отставшие и невыносливые чаще встают, опустив голову
  function pickStop(h, horse, place, n, r) {
    const long = r() < 0.3, k = place === 1 ? 'win' : r() < 0.12 + 0.3 * (place - 1) / Math.max(1, n - 1) + (5 - (horse.stamina ?? 5)) / 30 ? 'low' : 'idle';
    return {
      kind: k,
      ease: place === 1 ? 4.5 + r() : long ? 6 + r() * 1.5 : 3.5 + r() * 1.5,   // сколько ещё идёт галопом
      walk: 2 + r() * 2.5,                                                        // сколько шагом
      lane: Math.max(0.5, Math.min(LMAX, LMAX - 0.6 - (place - 1) * 0.95)),      // первые уходят наружу
    };
  }
  function runOut(h, t, dt) {
    const p = h.stop, tau = t - h.tFin, c0 = Math.floor(h.q);
    if (h.g === 0) {             // сбавляет галоп; на шаг переходит с начала цикла
      h.v = Math.max(V_EASE, h.v - (h.vFin - V_EASE) / p.ease * dt);
      h.q += dt * GALLOP_HZ * Math.pow(Math.max(h.v, 1) / 17, 0.4);
      if ((tau >= p.ease || h.v < V_EASE + 0.5) && Math.floor(h.q) !== c0) { h.g = 1; h.q = 0; h.walkT = 0; }
    } else if (h.g === 1) {
      h.q = Math.min(1, h.q + dt / G2W); h.v = Math.min(h.v, V_EASE - (V_EASE - V_WALK) * h.q);
      if (h.q >= 1) { h.g = 2; h.q = 0.55; }
    } else if (h.g === 2) {
      h.v = Math.min(V_WALK, h.v + dt); h.q += dt * (h.v / V_WALK) / WALK_S; h.walkT += dt;
      if (h.walkT >= p.walk && Math.floor(h.q) !== c0) { h.g = 3; h.q = 0; }
    } else if (h.g === 3) {
      h.q = Math.min(1, h.q + dt / W2I); h.v = V_WALK * (1 - h.q);
      if (h.q >= 1) { h.g = 4; h.q = 0; h.v = 0; }
    } else { h.v = 0; h.q += dt; }
    h.s += h.v * dt;
  }
  /**
   * Полный забег: {order, frames: [[s по лошадям]], lanes, gaits, phases, events, T, ...}.
   * opts.boost — {номер: множитель скорости}; opts.fast — грубый шаг без записи кадров;
   * opts.upTo — закончить, когда финишируют столько лошадей (порядок верен только для них).
   */
  function simulate(horses, seed, opts = {}) {
    const r = rng(seed), n = horses.length;
    const st = horses.map((h, i) => ({
      i, s: 0, v: 0, lane: i * BW, laneT: i * BW, drift: 0, energy: 1,
      base: (16.5 + h.speed * 0.15) * (1 + formBonus(h.form, n) + gauss(r) * 0.05),
      endur: 0.4 + h.stamina * 0.07, style: STYLE[h.style] || STYLE.even,
      event: null, evT: 0, done: false, tFin: 0, pref: 0,
      g: 0, q: i * 3.7 / FR, place: 0, stop: null,   // походка: 0 галоп, 1 галоп→шаг, 2 шаг, 3 шаг→стоп, 4 стоит; q — фаза или ход перехода
    }));
    const r2 = rng(seed ^ 0x5bd1e995);   // как лошади останавливаются — отдельно, на исход забега не влияет
    st.forEach(h => { h.pref = r() * 1.6; });   // кто-то идёт у бровки, кто-то держится шире
    const frames = [], events = [], laneHist = [], gaits = [], phases = [];
    let t = 0, leader = -1, finished = 0;
    events.push({ t: 0, k: 'start' });
    const dt = opts.fast ? 0.25 : DT;
    const upTo = Math.min(n, opts.upTo ?? n), record = !opts.fast && !opts.upTo;
    let tEnd = Infinity;
    while ((finished < upTo || (record && t < tEnd)) && t < 400) {
      const keep = record && Math.round(t / dt) % 2 === 0;
      for (const h of st) {
        h.s0 = h.s;
        if (h.done) { runOut(h, t, dt); continue; }
        h.q += dt * GALLOP_HZ;
        const p = Math.min(h.s / LEN, 1);
        // усталость: запас сил тратится быстрее у лидера и у тех, кто рвёт
        h.energy = Math.max(0, h.energy - dt * (0.012 + (h.style === STYLE.front ? 0.004 : 0)) / h.endur);
        const tired = p > 0.5 ? (1 - h.energy) * 0.3 * (p - 0.5) / 0.5 : 0;
        h.drift += (r() - 0.5) * 0.06; h.drift *= 0.97;
        let mult = h.style(p) - tired + h.drift * 0.15;
        // события
        if (!h.event && p > 0.08 && p < 0.92 && r() < 0.002 * dt * 10) {
          const k = r(); h.event = k < 0.35 ? 'stumble' : k < 0.75 ? 'burst' : (p > 0.6 ? 'fade' : 'burst'); h.evT = h.event === 'fade' ? 5 : 1.6;
          events.push({ t, k: h.event, h: h.i });
        }
        if (h.event) {
          mult *= h.event === 'stumble' ? 0.55 : h.event === 'burst' ? 1.12 : 0.9;
          h.evT -= dt; if (h.evT <= 0) h.event = null;
        }
        const target = h.base * mult * (opts.boost?.[h.i] ?? 1);
        h.v += (target - h.v) * Math.min(1, dt * (t < 3 ? 1.6 : 0.9));
        h.s += h.v * dt;
      }
      // столкновения: идущий сзади не въезжает в корпус того, кто впереди на его дорожке
      for (let pass = 0; pass < 2; pass++) {
        const ord = [...st].sort((a, b) => b.s - a.s);
        for (let k = 1; k < n; k++) {
          const h = ord[k];
          for (let j = 0; j < k; j++) {
            const o = ord[j];
            if (Math.abs(o.lane - h.lane) < BW && o.s - h.s < BL) { h.s = Math.max(h.s0, o.s - BL); if (h.v > o.v + 0.5) h.v = o.v + 0.5; }
          }
        }
      }
      for (const h of st) if (!h.done && h.s >= LEN) {
        h.done = true; h.tFin = t + dt * (LEN - h.s0) / Math.max(1e-6, h.s - h.s0); finished++;
        h.place = finished; h.stop = pickStop(h, horses[h.i], finished, n, r2); h.vFin = h.v;
      }
      // дорожки: тянутся к бровке, если впереди рядом никого
      const byS = [...st].sort((a, b) => b.s - a.s);
      byS.forEach(h => {
        // занятость дорожки L: кто-то сбоку или чуть впереди в пределах корпуса
        const near = byS.filter(o => o !== h && o.s - h.s > -BL && o.s - h.s < BL + 10);
        const busy = L => { for (const o of near) if (Math.abs(o.lane - L) < BW) return true; return false; };
        const pref = h.done ? h.stop.lane : h.pref * (1 - Math.min(1, h.s / LEN) * 0.5);
        let want = h.lane, best = Infinity;
        for (let L = 0; L <= LMAX + 1e-9; L += 0.25) {
          // после черты лошадь уходит к своей дорожке и пропускает тех, кто ещё бежит
          const c = (busy(L) ? 100 : 0) + (h.done ? Math.abs(L - pref) : Math.abs(L - h.lane) + Math.abs(L - pref) * 0.35);
          if (c < best) { best = c; want = L; }
        }
        h.laneT = Math.min(want, LMAX);
        // вбок — только если рядом (в пределах корпуса) никого: сближаться ближе ширины нельзя
        const side = h.done ? 0.8 * Math.min(1, h.v / 10) : 0.8;   // стоящая лошадь вбок не едет
        const nl = h.lane + Math.max(-side, Math.min(side, (h.laneT - h.lane) * 1.2)) * dt;
        if (!near.some(o => Math.abs(o.s - h.s) < BL && Math.abs(o.lane - nl) < BW && Math.abs(o.lane - nl) < Math.abs(o.lane - h.lane))) h.lane = nl;
      });
      const lead = byS[0].i;
      if (lead !== leader && t > 2 && !byS[0].done) { events.push({ t, k: 'lead', h: lead }); }
      leader = lead;
      if (keep) { frames.push(st.map(h => +h.s.toFixed(2))); laneHist.push(st.map(h => +h.lane.toFixed(2))); gaits.push(st.map(h => h.g)); phases.push(st.map(h => +h.q.toFixed(3))); }
      t += dt;
      if (record && finished === n && tEnd === Infinity && st.every(h => h.g === 4 && h.q > 1.5)) tEnd = t;
    }
    const order = [...st].sort((a, b) => (b.done - a.done) || a.tFin - b.tFin || b.s - a.s).map(h => h.i);
    const photo = st[order[1]].tFin - st[order[0]].tFin < 0.25;
    events.push({ t: st[order[0]].tFin, k: photo ? 'photo' : 'win', h: order[0] });
    return { order, frames, lanes: laneHist, gaits, phases, stops: st.map(h => h.stop?.kind ?? 'idle'), events, dt: DT * 2, T: Math.max(...st.map(h => h.tFin)), tFin: st.map(h => h.tFin), LEN };
  }
  /**
   * Вероятности по Монте-Карло → коэффициенты с маржой: {win: [], place: [], pair: {'a-b': k}}.
   * Считает порциями: сотни забегов подряд подвешивали окно мастера на пару секунд.
   */
  async function odds(horses, runs = 800, margin = 0.12) {
    const n = horses.length, win = new Array(n).fill(0), place = new Array(n).fill(0), pairs = {};
    let slice = performance.now();
    for (let k = 0; k < runs; k++) {
      const { order: [a, b] } = simulate(horses, 7919 * k + 13, { fast: true, upTo: 2 });
      win[a]++; place[a]++; place[b]++;
      pairs[`${a}-${b}`] = (pairs[`${a}-${b}`] || 0) + 1;
      if (performance.now() - slice > 12) { await new Promise(r => setTimeout(r)); slice = performance.now(); }
    }
    const nice = x => { const v = Math.min(60, Math.max(1.05, x)); return v < 2 ? Math.round(v * 20) / 20 : v < 5 ? Math.round(v * 10) / 10 : v < 20 ? Math.round(v * 2) / 2 : Math.round(v); };
    const o = c => nice((1 - margin) / Math.max(c / runs, 0.004)), pair = {};
    for (let a = 0; a < n; a++) for (let b = 0; b < n; b++) if (a !== b) pair[`${a}-${b}`] = o(pairs[`${a}-${b}`] || 0.5);
    return { win: win.map(o), place: place.map(o), pair };
  }
  /**
   * Зерно, при котором победит лошадь winner (её назначил мастер). Слабая сама может
   * не выиграть никогда, поэтому после долгих неудач ей добавляется скорость. Прибавку видно в
   * настройке мира, зерно — нет: оно той же длины, что у честного забега.
   */
  async function forceWinner(horses, winner, from) {
    let slice = performance.now();
    for (let k = 0; k < 3000; k++) {
      const seed = (from + k * 2654435761) >>> 1, up = Math.max(0, Math.floor((k - 360) / 40)) * 0.01;
      if (performance.now() - slice > 12) { await new Promise(r => setTimeout(r)); slice = performance.now(); }
      const boost = up ? { [winner]: 1 + up } : undefined;
      if (simulate(horses, seed, { boost, upTo: 1 }).order[0] === winner) return { seed, boost };
    }
    return { seed: from };
  }
  root.RaceSim = { simulate, odds, forceWinner, LEN, BL };
})(globalThis);
