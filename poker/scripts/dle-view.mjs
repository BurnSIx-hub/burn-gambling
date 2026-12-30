// ============================================================
// Card Games VTT — scripts/dle-view.mjs
// «Угадай, кто»: что видно с места. Ответ и чужие догадки игроку
// не приходят вовсе, вместо догадок — только цвета плиток.
// ============================================================

/** Подсказки, открытые к этой минуте: чем больше промахов, тем больше. */
export function clueFor(S, p) {
  const n = p.done ? 99 : p.misses;
  switch (S.mode) {
    case "splash":  return { crop: S.crops?.[Math.min(n, S.crops.length - 1)] };
    case "classic": return { hint: n >= 4 ? S.secret?.hint : "", attack: n >= 4 && !!S.secret?.attack, crop: n >= 7 ? S.crops?.[0] : "",
      none: [!S.secret?.hint, !S.crops?.length] };      // чего у загадки нет, того и не обещаем
  }
}

/** Догадка без имени: соседям видно только, насколько близко. */
const blind = (r) => ({ hit: r.hit, tiles: r.tiles.map(t => ({ t: t.t })) });

export function dleView(S, owns) {
  const over = S.phase === "result", V = { ...S };
  for (const k of ["pool", "facts", "secret", "crops", "used", "lib"]) delete V[k];
  V.reveal = over && S.secret ? { name: S.secret.name, img: S.secret.img } : null;
  V.players = S.players.map((p, i) => {
    if (owns(i)) return S.secret && !p.sittingOut ? { ...p, clue: clueFor(S, p) } : p;
    return over ? p : { ...p, rows: p.rows.map(blind) };
  });
  return V;
}
