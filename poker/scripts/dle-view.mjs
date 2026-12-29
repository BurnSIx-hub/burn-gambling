// ============================================================
// Card Games VTT — scripts/dle-view.mjs
// «Угадай, кто»: что видно с места. Ответ и чужие догадки игроку
// не приходят вовсе, вместо догадок — только цвета плиток.
// ============================================================

/** Подсказки, открытые к этой минуте: чем больше промахов, тем больше. */
export function clueFor(S, p) {
  const n = p.done ? 99 : p.misses, a = S.secret?.ability;
  switch (S.mode) {
    case "splash":  return { crop: S.crops?.[Math.min(n, S.crops.length - 1)] };
    case "ability": return a && { name: a.name, img: a.img, text: n >= 2 ? a.text : "", kind: n >= 4 ? a.kind : "" };
    case "classic": return { hint: n >= 4 ? S.secret?.hint : "", crop: n >= 7 ? S.crops?.[0] : "" };
  }
}

/** Догадка без имени: соседям видно только, насколько близко. */
const blind = (r) => ({ hit: r.hit, tiles: r.tiles.map(t => ({ t: t.t })) });

export function dleView(S, owns) {
  const over = S.phase === "result", V = { ...S };
  for (const k of ["pool", "facts", "secret", "crops", "used", "pack", "lib"]) delete V[k];
  V.reveal = over && S.secret ? { name: S.secret.name, img: S.secret.img, ability: S.secret.ability?.name } : null;
  V.players = S.players.map((p, i) => {
    if (owns(i)) return S.secret && !p.sittingOut ? { ...p, clue: clueFor(S, p) } : p;
    return over ? p : { ...p, rows: p.rows.map(blind) };
  });
  return V;
}
