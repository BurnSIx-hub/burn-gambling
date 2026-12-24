/**
 * 🔥 Gambling — случайность для раздач, тасовки и зерна скачек.
 *
 * Берётся из crypto.getRandomValues, а не из Math.random: исход ставки не должен
 * зависеть от того, насколько хорош генератор конкретного браузера.
 */

const pool = new Uint32Array(64);
let left = 0;

function next32() {
  if (!left) { globalThis.crypto.getRandomValues(pool); left = pool.length; }
  return pool[--left];
}

/**
 * Равномерное целое из [0, n). Просто «x % n» перекосило бы распределение:
 * 2^32 не делится на n нацело, и младшие числа выпадали бы чаще. Поэтому
 * неполный хвост диапазона отбрасываем и тянем заново.
 */
export function randomInt(n) {
  if (!Number.isInteger(n) || n < 1 || n > 2 ** 32) throw new RangeError(`randomInt: ${n}`);
  const limit = Math.floor(2 ** 32 / n) * n;   // наибольшее кратное n, которое помещается в 32 бита
  let v;
  do v = next32(); while (v >= limit);
  return v % n;
}

/** Зерно забега: 31 бит, как прежде. */
export const randomSeed = () => next32() >>> 1;
