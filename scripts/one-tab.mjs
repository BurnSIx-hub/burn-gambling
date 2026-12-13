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

async function hold(name, steal) {
  try {
    await navigator.locks.request(name, { steal }, () => {
      become();
      return new Promise(() => {}); // держим, пока вкладка открыта
    });
  } catch (e) {
    if (e?.name !== "AbortError") return become();
    mine = false;                   // замок забрала новая вкладка
    hold(name, false);
  }
}

Hooks.once("ready", () => {
  if (navigator.locks) hold(`burn-gambling.${game.world.id}.${game.user.id}`, true);
  else become();
});
