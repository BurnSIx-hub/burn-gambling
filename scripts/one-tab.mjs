/**
 * 🔥 Gambling — одна вкладка на учётную запись.
 *
 * Сообщения для ГМа сервер отдаёт всем его вкладкам. Ставку списали бы обе, поэтому
 * отвечает одна — открытая последней; закрыли её — очередь прежней. Замок браузера
 * (Web Locks) есть только по https и на localhost: без него отвечает каждая.
 */

let mine = false;
const listeners = [];

export const isMainTab = () => mine;
/** Позвать, когда эта вкладка станет главной (в том числе при загрузке). */
export const onMainTab = (fn) => { listeners.push(fn); if (mine) fn(); };

function become() { mine = true; for (const fn of listeners) fn(); }

const lock = () => `burn-gambling.${game.world.id}.${game.user.id}`;
let turn = 0, leave = () => {};         // turn — номер последней заявки; leave — отдать замок или выйти из очереди
async function hold(steal) {
  const my = ++turn, wait = new AbortController();
  leave();
  leave = () => wait.abort();
  try {
    await navigator.locks.request(lock(), steal ? { steal } : { signal: wait.signal }, () => {
      if (my !== turn) return;
      const held = new Promise((done) => { leave = done; });
      become();
      return held;                      // держим, пока вкладка открыта
    });
  } catch (e) {
    if (my !== turn) return;            // отказались сами
    if (e?.name !== "AbortError") return become();
    mine = false;                       // замок забрала другая вкладка
    hold(false);
  }
}

/** Сделать эту вкладку главной: в ней начали партию или ходят. */
export const claimTab = () => { if (navigator.locks && !mine) hold(true); };
/** Открыт ли этот мир у того же пользователя ещё в одной вкладке. Без замков не узнать. */
export async function otherTabs() {
  if (!navigator.locks) return false;
  const { held, pending } = await navigator.locks.query();
  return [...held, ...pending].filter((l) => l.name === lock()).length > 1;
}

Hooks.once("ready", () => {
  addEventListener("pageshow", (e) => { if (e.persisted) location.reload(); });   // стол за это время ушёл дальше
  if (!navigator.locks) return become();
  hold(true);
  // Ушедшую страницу браузер может не закрыть, а заморозить: замок достался бы ей, и не ответил бы никто
  addEventListener("pagehide", () => { turn++; mine = false; leave(); });
});
