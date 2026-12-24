/**
 * Сложить две правки одного стола: свою и с другого компьютера.
 *
 * Обе отталкивались от одного прежнего вида (`base`). Что изменил только один —
 * берётся у него; что изменили оба — остаётся своё: человек сидит за этим
 * экраном сейчас. Объекты складываются по ключам, списки — по составу
 * (закреплённое здесь и закреплённое там окажутся в одном списке).
 *
 * Без React, DOM и сети: проверяется scripts/test-shell-sync.ts.
 */

export const same = (a: unknown, b: unknown): boolean => {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  // Ключ со значением undefined в базу не попадает — для сравнения его нет
  const ka = Object.keys(a).filter((k) => (a as any)[k] !== undefined);
  const kb = Object.keys(b).filter((k) => (b as any)[k] !== undefined);
  return ka.length === kb.length && ka.every((k) => (b as any)[k] !== undefined && same((a as any)[k], (b as any)[k]));
};

const isMap = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
/** Чем опознаётся строка списка: сама собой или своим id. null — список складывать не по чему */
const idOf = (v: unknown): string | null => {
  if (typeof v === 'string' || typeof v === 'number') return `=${v}`;
  if (isMap(v) && typeof v.id === 'string') return `#${v.id}`;
  return null;
};

function mergeLists(base: unknown[], mine: unknown[], theirs: unknown[]): unknown[] | null {
  const index = (list: unknown[]) => {
    const out = new Map<string, unknown>();
    for (const v of list) { const id = idOf(v); if (id === null) return null; out.set(id, v); }
    return out;
  };
  const b = index(base); const m = index(mine); const t = index(theirs);
  if (!b || !m || !t) return null;
  const out: unknown[] = [];
  for (const [id, v] of m) {
    if (!t.has(id)) {
      // Там убрали, а здесь не трогали — убираем и здесь
      if (b.has(id) && same(b.get(id), v)) continue;
      out.push(v);
    } else out.push(merge3(b.get(id), v, t.get(id)));
  }
  for (const [id, v] of t) if (!m.has(id) && !b.has(id)) out.push(v);
  return out;
}

export function merge3<T>(base: T | undefined, mine: T, theirs: T): T;
export function merge3(base: unknown, mine: unknown, theirs: unknown): unknown {
  if (same(mine, theirs) || same(base, theirs)) return mine;
  if (same(base, mine)) return theirs;
  if (isMap(mine) && isMap(theirs)) {
    const from = isMap(base) ? base : {};
    const out: Record<string, unknown> = {};
    for (const key of new Set([...Object.keys(mine), ...Object.keys(theirs)])) {
      const value = merge3(from[key], mine[key], theirs[key]);
      if (value !== undefined) out[key] = value;
    }
    return out;
  }
  if (Array.isArray(mine) && Array.isArray(theirs)) {
    return mergeLists(Array.isArray(base) ? base : [], mine, theirs) ?? mine;
  }
  return mine;
}
