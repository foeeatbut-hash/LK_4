/**
 * Кого из восстановленных окон открывать и когда.
 *
 * После входа окон бывает десяток. Открыть их разом — значит заморозить
 * программу в первую же секунду, поэтому первым просыпается верхнее, остальные —
 * по одному, а свёрнутые ждут, пока их развернут.
 *
 * И защита от зависания: программа, которая повесила вкладку при открытии,
 * повесила бы её и при следующем входе — выйти из этого круга человек не смог
 * бы. Поэтому открываемые окна записаны до открытия и вычеркнуты, когда
 * страница снова отвечает. Осталась запись — в прошлый раз не ответила.
 *
 * Без React: проверяется scripts/test-window-waking.ts.
 */
export interface Sleeper { id: string; z: number; minimized: boolean }

/** Кого разбудить следующим; null — будить некого */
export function nextToWake(windows: Sleeper[], awake: ReadonlySet<string>, held: ReadonlySet<string>): string | null {
  const waiting = windows.filter((w) => !w.minimized && !awake.has(w.id) && !held.has(w.id));
  return waiting.length ? waiting.reduce((a, b) => (b.z > a.z ? b : a)).id : null;
}

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
/** Столько страница должна отвечать после открытия, чтобы считать его удачным */
export const SETTLE = 4_000;

export function openingLog(store: Store | null, key: string) {
  let now: string[] = [];
  const write = () => {
    try { if (now.length) store?.setItem(key, JSON.stringify(now)); else store?.removeItem(key); } catch { /* без памяти нет и защиты */ }
  };
  return {
    /** Кто не ответил в прошлый раз. Запись при этом стирается: второй раз не спросим */
    stuck: (): string[] => {
      try {
        const list = JSON.parse(store?.getItem(key) || '[]');
        store?.removeItem(key);
        return Array.isArray(list) ? list.filter((x) => typeof x === 'string') : [];
      } catch { return []; }
    },
    begin: (id: string) => { if (!now.includes(id)) { now = [...now, id]; write(); } },
    done: (id: string) => { if (now.includes(id)) { now = now.filter((x) => x !== id); write(); } },
    /** Человек ушёл сам: страница отвечала */
    clear: () => { now = []; write(); },
  };
}
