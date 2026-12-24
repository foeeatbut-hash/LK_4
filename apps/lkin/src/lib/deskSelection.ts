/** Выделение и ходьба по значкам. Без React: проверяется scripts/test-desk-files.ts */
import type { Cell } from './desktop';

export interface Selection { ids: string[]; anchor: string | null }

/** Нажатие по значку: простое — один, с Ctrl — добавить или снять, с Shift — от прежнего до этого */
export function clickSelection(now: Selection, order: string[], id: string, keys: { ctrl: boolean; shift: boolean }): Selection {
  if (keys.shift && now.anchor && order.includes(now.anchor)) {
    const [a, b] = [order.indexOf(now.anchor), order.indexOf(id)].sort((x, y) => x - y);
    const range = order.slice(a, b + 1);
    return { ids: keys.ctrl ? [...new Set([...now.ids, ...range])] : range, anchor: now.anchor };
  }
  if (keys.ctrl) return { ids: now.ids.includes(id) ? now.ids.filter((x) => x !== id) : [...now.ids, id], anchor: id };
  return { ids: [id], anchor: id };
}

/** Соседний значок по стрелке: ближайший в ту сторону, а не клетка — между значками бывают пустоты */
export function neighbour(cells: Map<string, Cell>, from: string | null, key: string): string | null {
  const all = [...cells.entries()].sort(([, a], [, b]) => a.col - b.col || a.row - b.row);
  const at = from ? cells.get(from) : undefined;
  if (!at) return all[0]?.[0] || null;
  let best: string | null = null;
  let cost = Infinity;
  for (const [id, c] of all) {
    if (id === from) continue;
    const dx = c.col - at.col, dy = c.row - at.row;
    const ahead = key === 'ArrowRight' ? dx : key === 'ArrowLeft' ? -dx : key === 'ArrowDown' ? dy : -dy;
    if (ahead <= 0) continue;
    const side = key === 'ArrowRight' || key === 'ArrowLeft' ? Math.abs(dy) : Math.abs(dx);
    const price = side * 100 + ahead;
    if (price < cost) { cost = price; best = id; }
  }
  return best;
}
