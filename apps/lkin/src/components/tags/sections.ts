/** Разделы оборудования верхнего уровня, как на сайте завода. На экране только те, что есть в проекте. */
import { COMMON, isStandalone, letterOf } from '../../../shared/tags/classes';
import type { TagModel } from '../../../shared/tags/model';
import type { TagRow } from '../../../shared/tags/types';

export const SECTIONS = [
  'Воздухообрабатывающие вентиляционные агрегаты', 'Вентиляторы', 'Холодильное оборудование', 'Теплоэнергетическое оборудование', 'Клапаны и сетевые элементы', 'Автоматика', 'Отопительное оборудование',
];
const AIR = 0, FANS = 1, COLD = 2, HEAT = 3, VALVES = 4, AUTO = 5, WARM = 6;
const INSIDE: Record<string, number> = { V: FANS, S: HEAT, K: VALVES, G: VALVES, A: AUTO, N: WARM, X: WARM };

/** Раздел самой единицы; -1, если она вне разделов */
export function sectionOf(r: TagRow): number {
  if (r.code.startsWith(COMMON)) return -1;
  if (isStandalone(r.code)) return r.code[0] === 'V' ? FANS : r.code[0] === 'K' ? VALVES : WARM;
  const t = `${r.kind} ${r.name}`;
  if (/фанкойл|компрессорно|сплит|наружный блок|внутренний блок|автономн|холодильн|чиллер/i.test(t)) return COLD;
  if (/воздухонагрев|воздухоохлад|отопительн/i.test(t)) return WARM;
  if (/сепаратор/i.test(t)) return VALVES;
  return AIR;
}
/** Раздел детали внутри установки: датчики и фильтры своего раздела не имеют */
export const insideSection = (r: TagRow): number => (r.code[0] === 'U' && r.code.includes('-') && !r.code.startsWith(COMMON) ? INSIDE[letterOf(r.code)] ?? -1 : -1);

export interface SectionCount { own: number; inside: number; states: Record<string, number> }
export class Sections {
  readonly counts = SECTIONS.map((): SectionCount => ({ own: 0, inside: 0, states: {} }));
  readonly all: Record<string, number> = {};
  units = 0;
  tags = 0;
  private readonly roots = new Map<string, number>();
  constructor(readonly model: TagModel) {
    for (const r of model.rows) {
      const root = !r.code.includes('-'), s = root ? sectionOf(r) : insideSection(r), st = model.stateOf(r);
      if (root && (r.state !== 'void' || !this.roots.has(r.code))) this.roots.set(r.code, s);
      if (r.state === 'void') continue;
      this.tags++; this.all[st] = (this.all[st] ?? 0) + 1;
      if (root) this.units++;
      if (s < 0) continue;
      const c = this.counts[s];
      if (root) c.own++; else c.inside++;
      c.states[st] = (c.states[st] ?? 0) + 1;
    }
  }
  /** Раздел единицы, в которой стоит тег */
  of(code: string): number { const i = code.indexOf('-'); return this.roots.get(i < 0 ? code : code.slice(0, i)) ?? -1; }
  has(r: TagRow, section: number, inside: boolean): boolean { return this.of(r.code) === section || inside && insideSection(r) === section; }
}
