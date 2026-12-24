/**
 * Зеркало настоящего рабочего стола: как показать ответ диска, ничего не дёргая.
 *
 * Действие человека видно сразу, не дожидаясь Windows: убранный значок пропадает,
 * созданный появляется. Но список, который начали читать до этого, ещё не знает
 * о действии — показанный как есть, он вернул бы значок на мгновение. Поэтому
 * своё действие держится поверх списков, начатых раньше него, и снимается первым
 * же списком, который начали читать после.
 *
 * Без React и сети: проверяется scripts/test-desk-mirror.ts.
 */
import type { WindowsDeskPlaces } from '../../filesystem/contracts';
import type { DeskFile } from './deskFiles';

interface Patch { id: string; put: DeskFile | null; /** Infinity — Windows ещё не ответила */ until: number }

const same = (a: DeskFile, b: DeskFile): boolean => a.name === b.name && a.kind === b.kind && a.size === b.size && a.updatedAt === b.updatedAt
  && a.shared === b.shared && a.ref.rootId === b.ref.rootId && a.ref.relativePath === b.ref.relativePath
  && a.entry.fileId === b.entry.fileId && a.entry.kind === b.entry.kind && a.entry.name === b.entry.name;

/** Прежние объекты остаются теми же: перерисуется только значок, который и правда изменился. Не изменилось ничего — прежний список */
export function keepSame(before: DeskFile[], next: DeskFile[]): DeskFile[] {
  const known = new Map(before.map((item) => [item.id, item]));
  const out = next.map((item) => { const old = known.get(item.id); return old && same(old, item) ? old : item; });
  return out.length === before.length && out.every((item, index) => item === before[index]) ? before : out;
}

export class DeskPatches {
  private clock = 0;
  private list: Patch[] = [];

  /** Отметка в начале чтения списка */
  begin(): number { return ++this.clock; }

  /** Показать поверх списков. Возвращает: `done` — Windows сделала, `undo` — отказала */
  add(changes: { id: string; put: DeskFile | null }[], finished = false): { done: () => void; undo: () => void } {
    const at = finished ? ++this.clock : Infinity;
    const mine: Patch[] = changes.map((change) => ({ ...change, until: at }));
    const ids = new Set(changes.map((change) => change.id));
    this.list = [...this.list.filter((patch) => !ids.has(patch.id)), ...mine];
    return {
      done: () => { const now = ++this.clock; for (const patch of mine) patch.until = now; },
      undo: () => { this.list = this.list.filter((patch) => !mine.includes(patch)); },
    };
  }

  /** `began` — отметка чтения, из которого пришёл список; без неё накладываем всё, что держится */
  apply(items: DeskFile[], began = 0): DeskFile[] {
    if (began) this.list = this.list.filter((patch) => patch.until > began);
    if (!this.list.length) return items;
    const patched = new Map(this.list.map((patch) => [patch.id, patch.put]));
    return [...items.filter((item) => !patched.has(item.id)), ...[...patched.values()].filter((item): item is DeskFile => !!item)];
  }
}

/**
 * Где значки стоят в Windows. Там раскладка в точках, у нас — в клетках: шаг сетки
 * Windows переводим в номер клетки. Значок со второго монитора (или из-за края)
 * места не получает — его поставит обычная раскладка.
 */
export function windowsCells(places: WindowsDeskPlaces | null, idOf: (item: { name: string; root: string | null }) => string | null): Record<string, { col: number; row: number }> {
  if (!places || !(places.step.x > 0) || !(places.step.y > 0)) return {};
  const out: Record<string, { col: number; row: number }> = {}, taken = new Set<string>();
  for (const item of places.items) {
    if (item.x < 0 || item.y < 0 || item.x >= places.area.w || item.y >= places.area.h) continue;
    const id = idOf(item), cell = { col: Math.round(item.x / places.step.x), row: Math.round(item.y / places.step.y) };
    const key = `${cell.col}:${cell.row}`;
    // Без выравнивания по сетке два значка Windows попадают в одну нашу клетку: второй встанет рядом
    if (!id || out[id] || taken.has(key)) continue;
    out[id] = cell; taken.add(key);
  }
  return out;
}
