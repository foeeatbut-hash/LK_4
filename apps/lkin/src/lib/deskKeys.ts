/**
 * Клавиши окон.
 *
 * Вынесено из разметки, потому что ломается незаметно: сочетание, перехваченное
 * не вовремя, не падает и не мигает — оно просто отнимает клавишу у того, кто
 * в этот момент печатает.
 *
 * LK-in живёт во вкладке браузера, поэтому Alt+Tab, Ctrl+W, Ctrl+N и клавиша Win
 * до него чаще всего не доходят: их забирают Windows и браузер. Привычные
 * сочетания оставлены на случай, если дошли, а рядом есть свои — на Ctrl+Alt и
 * Ctrl+`. Клавиши значков стола живут в самом столе (components/Desktop).
 */

export type DeskAction =
  | 'nextWindow' | 'prevWindow' | 'closeWindow' | 'minimizeAll' | 'start' | 'newWindow' | 'snapPanel'
  | 'snapLeft' | 'snapRight' | 'grow' | 'shrink';

export interface KeyEventLike {
  key: string;
  /** Клавиша, а не буква: раскладка бывает русской */
  code?: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
}

/**
 * Печатает ли человек прямо сейчас. Поле ввода, область текста и всё, что
 * помечено contentEditable, забирают клавиши себе целиком.
 */
export function isTyping(el: { tagName?: string; isContentEditable?: boolean } | null): boolean {
  if (!el) return false;
  if (el.isContentEditable) return true;
  const tag = (el.tagName || '').toUpperCase();
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

const CTRL_ALT: Record<string, DeskAction> = {
  KeyD: 'minimizeAll', KeyW: 'closeWindow', KeyS: 'start', KeyZ: 'snapPanel',
  ArrowLeft: 'snapLeft', ArrowRight: 'snapRight', ArrowUp: 'grow', ArrowDown: 'shrink',
};

/**
 * Что делать по нажатию. null — не наше сочетание, отдаём дальше.
 *
 * `typing` приходит извне, а не вычисляется здесь: модуль не знает про DOM,
 * и это же позволяет его проверить.
 */
export function deskAction(e: KeyEventLike, opts: { typing: boolean }): DeskAction | null {
  const ctrl = !!(e.ctrlKey || e.metaKey);

  // Переключение окон работает и во время набора: содержимого оно не правит
  if (e.altKey && !ctrl && e.key === 'Tab') return e.shiftKey ? 'prevWindow' : 'nextWindow';
  if (e.ctrlKey && !e.altKey && e.code === 'Backquote') return e.shiftKey ? 'prevWindow' : 'nextWindow';
  if (e.ctrlKey && e.altKey && !e.shiftKey && e.code && CTRL_ALT[e.code]) return CTRL_ALT[e.code];
  if (ctrl && e.key === 'Escape') return 'start';

  if (opts.typing) return null;

  // Ещё одно окно той же программы — Ctrl+Shift+N, а не Ctrl+N: голый Ctrl+N
  // разделы занимают под новую запись
  if (ctrl && e.shiftKey && !e.altKey && e.code === 'KeyN') return 'newWindow';
  if (e.metaKey && !e.ctrlKey && !e.altKey && e.code === 'KeyZ') return 'snapPanel';
  if (ctrl && e.key === 'F4') return 'closeWindow';
  return null;
}

/**
 * Следующее окно по Alt+Tab.
 *
 * Порядок — по номеру наложения, а не по появлению: переключаются между тем,
 * что видно, и ожидают попасть в соседнее по глубине. Свёрнутые участвуют:
 * их для того и сворачивали, чтобы вернуть.
 */
export function nextInCycle<T extends { id: string; z: number }>(
  list: T[], currentId: string | null, back = false,
): T | null {
  if (!list.length) return null;
  const order = [...list].sort((a, b) => b.z - a.z);
  const i = order.findIndex((w) => w.id === currentId);
  if (i < 0) return order[0];
  const step = back ? -1 : 1;
  return order[(i + step + order.length) % order.length];
}
