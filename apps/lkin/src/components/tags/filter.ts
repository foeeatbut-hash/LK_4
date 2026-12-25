/** Что показано на поле: условия, изоляция, скрытое, раздел и поиск. Чистый расчёт. */
import { alike, CLASSES, COMMON, domainOf, groupOf, letterOf, manyOf, unitOf, within } from '../../../shared/tags/classes';
import { ACT_NAMES, STATE_NAMES, type Field, type TagModel } from '../../../shared/tags/model';
import type { TagRow } from '../../../shared/tags/types';
import type { Sections } from './sections';

export type Prop = 'kind' | 'num' | 'type' | 'dom' | 'state' | 'act' | 'proj' | 'src' | 'brand' | 'name' | 'spec' | 'file';
export type Op = 'is' | 'not' | 'has' | 'empty';
export interface Cond { p: Prop; op: Op; v: string[] | string }
/** `show`: сами теги, установки целиком, где это есть, или установки, где этого нет */
export interface Filter { conds: Cond[]; any: boolean; show: 'tag' | 'unit' | 'none' }
export const NO_FILTER: Filter = { conds: [], any: false, show: 'tag' };
export const one = (p: Prop, v: string | string[]): Filter => ({ conds: [{ p, op: 'is', v: p === 'num' || Array.isArray(v) ? v : [v] }], any: false, show: 'tag' });

type Kind = 'set' | 'text' | 'num';
export const OPS: Record<Kind, Array<[Op, string]>> = {
  set: [['is', 'одно из'], ['not', 'кроме']], text: [['has', 'содержит'], ['not', 'не содержит'], ['empty', 'не заполнено']], num: [['is', 'в списке'], ['not', 'не в списке']],
};
const pairs = (o: Record<string, string>): Array<[string, string]> => Object.entries(o);
export const PROPS: Record<Prop, { name: string; kind: Kind; hint?: string; values?: (m: TagModel) => Array<[string, string]> }> = {
  kind: { name: 'Вид оборудования', kind: 'set', values: () => [['U', 'Установки'], ['V', 'Отдельные вентиляторы'], ['K', 'Сетевые клапаны'], ['Z', 'Воздушные завесы'], ['0', 'Общее для проекта']] },
  num: { name: 'Номер или обозначение', kind: 'num', hint: 'U010-U040, П5, K0003' },
  type: { name: 'Тип элемента', kind: 'set', values: (m) => { const has = new Set(m.rows.map((r) => letterOf(r.code))); return Object.keys(CLASSES).filter((l) => has.has(l)).map((l) => [l, manyOf(l)]); } },
  dom: { name: 'Раздел', kind: 'set', values: () => [['air', 'Воздух'], ['el', 'Электрика'], ['kip', 'КИП'], ['unit', 'Сами установки']] },
  state: { name: 'Состояние', kind: 'set', values: () => pairs(STATE_NAMES) },
  act: { name: 'Актуальность', kind: 'set', values: () => pairs(ACT_NAMES) },
  proj: { name: 'Тег проекта', kind: 'set', values: () => [['y', 'Есть'], ['n', 'Нет']] },
  src: { name: 'Откуда тег проекта', kind: 'set', values: () => [['src', 'Пришёл вместе с позицией'], ['rule', 'По правилу'], ['list', 'Из списка'], ['hand', 'Указан человеком'], ['old', 'Раньше был другой']] },
  brand: { name: 'Марка', kind: 'text', hint: 'ВОСК-63, ВЕРОСА-500' }, name: { name: 'Наименование', kind: 'text', hint: 'фильтр, насос' },
  spec: { name: 'Характеристика', kind: 'text', hint: '7,5 кВт' }, file: { name: 'Файл расчёта', kind: 'text', hint: 'Расчёт_2' },
};
export const READY: Array<[string, Filter]> = [
  ['Черновики', one('state', 'draft')], ['Электрика и КИП', one('dom', ['el', 'kip'])], ['Установки с рекуператором', { ...one('type', 'R'), show: 'unit' }],
  ['Установки без шумоглушителя', { conds: [{ p: 'type', op: 'is', v: ['G'] }, { p: 'kind', op: 'is', v: ['U'] }], any: false, show: 'none' }],
  ['Без тега проекта', { conds: [{ p: 'proj', op: 'is', v: ['n'] }, { p: 'dom', op: 'is', v: ['unit'] }], any: false, show: 'tag' }],
];
export const isFull = (c: Cond): boolean => c.op === 'empty' || c.v.length > 0;
const words = (v: string | string[], by: RegExp): string[] => String(v).split(by).map((x) => x.trim()).filter(Boolean);

export function test(m: TagModel, r: TagRow, c: Cond): boolean {
  const kind = PROPS[c.p].kind, u = unitOf(r.code);
  let ok: boolean;
  if (kind === 'set') {
    if (!c.v.length) return true;
    ok = (c.v as string[]).some((v) => {
      switch (c.p) {
        case 'kind': return (u === COMMON ? '0' : u[0]) === v;
        case 'type': return letterOf(r.code) === v;
        case 'dom': return domainOf(letterOf(r.code)) === v;
        case 'state': return m.stateOf(r) === v;
        case 'act': return r.act === v;
        case 'proj': return !!r.proj === (v === 'y');
        default: return v === 'old' ? !!r.old : r.origin === v;
      }
    });
  } else if (kind === 'num') {
    const list = words(c.v, /[,;]/).map((t) => t.toUpperCase());
    if (!list.length) return true;
    const nick = m.nick(u).toUpperCase(), shown = m.show(u), root = m.solo ? m.byCode.get(u) : undefined;
    ok = list.some((t) => {
      if (nick && nick === t) return true;
      if (m.solo) return !!root && (root.proj.startsWith(t) || m.bare(root).startsWith(t));
      const range = /^([A-Z])(\d+)\s*[-–]\s*[A-Z]?(\d+)$/.exec(t);
      return range ? shown[0] === range[1] && +u.slice(1) >= +range[2] && +u.slice(1) <= +range[3] : shown === t || m.show(r.code) === t;
    });
  } else {
    const t = m.value(r, c.p as Field);
    if (c.op === 'empty') return !t;
    const list = words(c.v, /;|,(?!\d)/);
    if (!list.length) return true;
    ok = list.some((x) => alike(t).includes(alike(x)));
  }
  return c.op === 'not' ? !ok : ok;
}
export function say(m: TagModel, c: Cond): string {
  const p = PROPS[c.p];
  if (c.op === 'empty') return `${p.name}: не заполнено`;
  const names = p.values && new Map(p.values(m));
  return `${p.name}: ${c.op === 'not' ? 'кроме ' : ''}${Array.isArray(c.v) ? c.v.map((v) => names?.get(v) ?? v).join(', ') : c.v}`;
}

/** Изолированное или скрытое: установки целиком и отдельные теги */
export interface Part { units: ReadonlySet<string>; ids: ReadonlySet<string> }
export function spread(m: TagModel, taken: Iterable<string>): Part {
  const units = new Set<string>(), ids = new Set<string>();
  for (const r of m.objects(taken)) {
    if (!r.code.includes('-')) units.add(r.code);
    else for (const k of m.units.get(unitOf(r.code)) ?? []) if (within(k.code, r.code)) ids.add(k.id);
  }
  return { units, ids };
}
export const partWords = (m: TagModel, p: Part): string => m.words([...[...p.units].flatMap((u) => m.byCode.get(u)?.id ?? []), ...p.ids]);

export interface Scope { filter: Filter; query: string; only: Part | null; hidden: Part | null; section: number; inside: boolean }
const inPart = (p: Part, r: TagRow): boolean => p.units.has(unitOf(r.code)) || p.ids.has(r.id);
export const inSight = (s: Pick<Scope, 'only' | 'hidden'>, r: TagRow): boolean => (!s.only || inPart(s.only, r)) && !(s.hidden && inPart(s.hidden, r));

export interface Picked { rows: TagRow[]; /** До условий: по ним считается раскраска внизу */ base: TagRow[] }
export function pick(m: TagModel, sections: Sections, s: Scope, byUnit: boolean): Picked {
  const conds = s.filter.conds.filter(isFull), q = s.query.trim(), wantsVoid = conds.some((c) => c.p === 'state' && c.op === 'is' && c.v.includes('void'));
  const base = m.rows.filter((r) => (r.state !== 'void' || wantsVoid || !!q && m.matches(r, q)) && inSight(s, r) && (s.section < 0 || sections.has(r, s.section, s.inside)));
  let rows = base;
  if (conds.length) {
    if (s.filter.show === 'tag') rows = base.filter((r) => (s.filter.any ? conds.some((c) => test(m, r, c)) : conds.every((c) => test(m, r, c))));
    else {
      // Для установок целиком каждое условие может выполняться на своём элементе
      const where = conds.map((c) => new Set(base.filter((r) => test(m, r, c)).map((r) => unitOf(r.code))));
      const all = (list: Array<Set<string>>, u: string) => (s.filter.any ? list.some((x) => x.has(u)) : list.every((x) => x.has(u)));
      if (s.filter.show === 'unit') rows = base.filter((r) => all(where, unitOf(r.code)));
      else {
        // «Где этого нет»: вид и номер отбирают установки, отсутствие проверяется по остальным условиям
        const own = conds.filter((c) => c.p === 'kind' || c.p === 'num'), rest = where.filter((_, i) => !own.includes(conds[i]));
        rows = base.filter((r) => own.every((c) => test(m, r, c)) && !(rest.length && all(rest, unitOf(r.code))));
      }
    }
  }
  if (q) {
    // По установкам найденное показывается вместе со своей установкой, в остальных видах только само
    const hit = rows.filter((r) => m.matches(r, q));
    if (byUnit) { const g = new Set(hit.map((r) => groupOf(r.code))); rows = rows.filter((r) => g.has(groupOf(r.code))); } else rows = hit;
  }
  return { rows, base };
}
