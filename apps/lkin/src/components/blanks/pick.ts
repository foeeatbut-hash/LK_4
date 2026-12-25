/** Выбор строк списка как в Проводнике: щелчок, Shift — участок, «выбрать все найденные» */
import type { BlankPick } from '../../../office/blank/types';

export interface Picked { on: Set<string>; last: string }
export const NOTHING: Picked = { on: new Set(), last: '' };

/** Щелчок по строке. Shift красит участок от прошлой строки в то же состояние, что и нажатую */
export function clickRow(was: Picked, shown: string[], key: string, shift: boolean): Picked {
  const on = new Set(was.on);
  const make = !on.has(key);
  const a = shift ? shown.indexOf(was.last) : -1;
  const b = shown.indexOf(key);
  const range = a >= 0 && b >= 0 ? shown.slice(Math.min(a, b), Math.max(a, b) + 1) : [key];
  for (const k of range) if (make) on.add(k); else on.delete(k);
  return { on, last: key };
}
/** Галочка в шапке: все найденные выбраны — снять с них, иначе выбрать. Выбранное вне поиска не трогается */
export function clickAll(was: Picked, shown: string[]): Picked {
  const on = new Set(was.on);
  const all = shown.length > 0 && shown.every((k) => on.has(k));
  for (const k of shown) if (all) on.delete(k); else on.add(k);
  return { on, last: was.last };
}
const flat = (s: string) => s.toLowerCase().replace(/ё/g, 'е');
/** Каждое слово запроса должно найтись где угодно в строке: «шу шквал» находит ШУ-01 Шкаф ШКВАЛ */
export function findPicks(list: BlankPick[], query: string, cls: string): BlankPick[] {
  const words = flat(query).split(/\s+/).filter(Boolean);
  return list.filter((p) => (!cls || p.cls === cls) && (!words.length || words.every((w) => flat(`${p.tag} ${p.name} ${p.brand} ${p.unit} ${p.system}`).includes(w))));
}
const natural = new Intl.Collator('ru', { numeric: true, sensitivity: 'base' });
/** ШУ-2 раньше ШУ-10; без тега — в конце */
export const byTag = (a: BlankPick, b: BlankPick): number => (a.tag ? 0 : 1) - (b.tag ? 0 : 1) || natural.compare(a.tag || a.name, b.tag || b.name);
