/** Ответ со всем составом проекта: одинаковые наборы характеристик едут один раз */
import type { OwnerRow } from './docs.js';

export interface PackedProject { rows: Array<[string, number, string, any]>; sets: any[] }
const mapSets = (doc: any, fn: (g: any) => any): any => (doc.src?.o ? {
  ...doc, src: { ...doc.src, o: { ...doc.src.o, g: fn(doc.src.o.g), els: (doc.src.o.els || []).map((e: any) => ({ ...e, g: fn(e.g) })) } },
} : doc);

export function pack(rows: OwnerRow[]): PackedProject {
  const at = new Map<string, number>(), sets: any[] = [];
  const put = (g: any) => { const k = JSON.stringify(g || []); let i = at.get(k); if (i === undefined) { i = sets.push(g || []) - 1; at.set(k, i); } return i; };
  return { rows: rows.map((r) => [r.key, r.ord, r.rev, mapSets(r.doc, put)]), sets };
}
export const unpack = (p: PackedProject): OwnerRow[] => p.rows.map(([key, ord, rev, doc]) => ({ key, ord, rev, doc: mapSets(doc, (i) => p.sets[i]) }));
