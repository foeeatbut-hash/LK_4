/**
 * Выражения параметров руками окна: что вставить, как разобрать условие обратно на строки.
 * Сам язык — office/blank/lang.ts; здесь только запись, человек её не видит.
 */
import { classOf, norm, num, parse, readChip, writeChip, RELATIONS, type Ast, type Seg } from '../../../../office/blank/lang';
import type { BlankMode, BlankParamInfo } from '../../../../office/blank/types';
import { count } from '../api';
import type { Names } from '../names';

/** Откуда берётся параметр там, где стоит курсор */
export type Root = 'it' | 'row' | 'items';
export interface Place { mode: BlankMode; /** Отметка повтора строки под курсором, «#row …» */ rowMark: string; forClass: string }

export const quote = (s: string): string => `'${s.replace(/'/g, '’')}'`;
export const literal = (s: string): string => { const n = num(s); return n == null ? quote(s.trim()) : String(n); };
const seg = (s: Seg): string => (s.own ? `[${s.w}]` : s.w);
export function srcOf(a: Ast): string {
  switch (a.t) {
    case 'num': return String(a.v);
    case 'str': return quote(a.v);
    case 'path': return a.v.map(seg).join('.');
    case 'fn': return `${a.f}(${a.a.map(srcOf).join(', ')})`;
    case 'op': return `(${srcOf(a.l)} ${a.o} ${srcOf(a.r)})`;
  }
}

export type Test = 'filled' | 'empty' | '=' | '!=' | '>' | '<' | '>=' | '<=' | 'has';
export interface Rule { left: string; test: Test; right: string }
export interface Rules { join: 'and' | 'or'; list: Rule[] }
export const TESTS: Array<{ value: Test; label: string }> = [
  { value: 'filled', label: 'заполнено' }, { value: 'empty', label: 'не заполнено' }, { value: '=', label: 'равно' }, { value: '!=', label: 'не равно' },
  { value: '>', label: 'больше' }, { value: '<', label: 'меньше' }, { value: '>=', label: 'не меньше' }, { value: '<=', label: 'не больше' }, { value: 'has', label: 'содержит' },
];
export const lone = (t: Test): boolean => t === 'filled' || t === 'empty';
export function rulesToSrc(r: Rules): string {
  const one = (x: Rule) => (x.test === 'filled' ? `not(empty(${x.left}))` : x.test === 'empty' ? `empty(${x.left})` : x.test === 'has' ? `has(${x.left}, ${quote(x.right.trim())})` : `${x.left} ${x.test} ${literal(x.right)}`);
  return r.list.filter((x) => x.left && (lone(x.test) || x.right.trim())).map(one).join(` ${r.join} `);
}
/** null — условие сложнее, чем строки «что, как, с чем»: его правят записью */
export function srcToRules(src: string): Rules | null {
  if (!src.trim()) return { join: 'and', list: [] };
  const { ast } = parse(src);
  if (!ast) return null;
  const join = ast.t === 'fn' && ast.f === 'or' ? 'or' : 'and';
  const parts = (a: Ast): Ast[] => (a.t === 'fn' && a.f === join ? a.a.flatMap(parts) : [a]);
  const list: Rule[] = [];
  for (const a of parts(ast)) {
    if (a.t === 'fn' && a.f === 'empty' && a.a[0]) list.push({ left: srcOf(a.a[0]), test: 'empty', right: '' });
    else if (a.t === 'fn' && a.f === 'not' && a.a[0]?.t === 'fn' && a.a[0].f === 'empty') list.push({ left: srcOf(a.a[0].a[0]), test: 'filled', right: '' });
    else if (a.t === 'fn' && a.f === 'has' && a.a[1]?.t === 'str') list.push({ left: srcOf(a.a[0]), test: 'has', right: a.a[1].v });
    else if (a.t === 'op' && !'+-*/'.includes(a.o) && (a.r.t === 'num' || a.r.t === 'str')) list.push({ left: srcOf(a.l), test: a.o as Test, right: String(a.r.v).replace('.', a.r.t === 'num' ? ',' : '.') });
    else return null;
  }
  return { join, list };
}

/** Тип оборудования, на котором кончается путь: у «it.links.КЛАПАН» это КЛАПАН */
export function classAt(src: string, names: Names, forClass: string): string {
  const { ast } = parse(src);
  if (ast?.t !== 'path') return '';
  for (let i = ast.v.length - 1; i > 0; i--) { const s = ast.v[i]; if (s.own) continue; const c = classOf(s.w, names); if (c) return c; if (RELATIONS[s.w]) return s.w === 'unit' ? 'УСТАНОВКА' : ''; }
  return ast.v[0].w === 'row' ? '' : forClass;
}
export const rowClass = (mark: string, names: Names, forClass: string): string => classAt(readChip(mark).expr, names, forClass);

/** Характеристики типа: одинаковые названия из разных групп различаются группой */
export interface ParamRow { seg: string; key: string; group: string; unit: string; filled: number; total: number }
export function paramsOf(all: BlankParamInfo[], cls: string): ParamRow[] {
  const groups = new Map<string, Set<string>>();
  for (const p of all) if (!cls || p.cls === cls) { const k = norm(p.key); (groups.get(k) || groups.set(k, new Set()).get(k)!).add(norm(p.group)); }
  const out = new Map<string, ParamRow>();
  for (const p of all) {
    if (cls && p.cls !== cls) continue;
    const at = `${norm(p.group)}\n${norm(p.key)}`;
    const known = out.get(at);
    if (known) { known.filled += p.filled; known.total += p.total; known.unit ||= p.unit; continue; }
    const clean = (s: string) => s.replace(/[[\]]/g, (c) => (c === '[' ? '(' : ')')).replace(/"/g, '″');
    const exact = groups.get(norm(p.key))!.size > 1;
    out.set(at, { seg: `[${exact ? `${clean(p.group)}|${clean(p.key)}` : clean(p.key)}]`, key: p.key, group: p.group, unit: p.unit, filled: p.filled, total: p.total });
  }
  return [...out.values()];
}

/** Повтор: что перебирать, какие подходят, в каком порядке, что писать без строк */
export interface Repeat { base: string; cls: string; where: string; sort: string; empty: string; /** Чего окно не показывает: слитые ячейки, несколько строк на позицию */ keep?: Record<string, string> }
export const bases = (mode: BlankMode): Array<{ value: string; label: string }> => [
  ...(mode === 'one' ? [{ value: 'items', label: 'Все выбранные позиции' }] : []),
  { value: 'it.links', label: 'Чем управляет позиция' }, { value: 'it.parts', label: 'Что входит в позицию' }, { value: 'it.by', label: 'Кто управляет позицией' }, { value: 'it.unit.parts', label: 'Всё в той же установке' },
];
export const repeatRaw = (r: Repeat, dir: 'row' | 'each'): string => writeChip(r.cls ? `${r.base}.${r.cls}` : r.base, { ...r.keep, where: r.where, sort: r.sort, empty: r.empty }, dir);
export function readRepeat(raw: string, names: Names, mode: BlankMode): Repeat {
  const c = readChip(raw);
  const { ast } = parse(c.expr);
  if (!c.expr || ast?.t !== 'path') return { base: mode === 'one' ? 'items' : 'it.links', cls: '', where: '', sort: '', empty: '' };
  const last = ast.v[ast.v.length - 1];
  const cls = last.own ? '' : classOf(last.w, names);
  return { base: srcOf({ t: 'path', v: cls ? ast.v.slice(0, -1) : ast.v }), cls, where: c.opt.where || '', sort: c.opt.sort || '', empty: c.opt.empty || '', keep: Object.fromEntries(Object.entries(c.opt).filter(([k]) => !['where', 'sort', 'empty'].includes(k))) };
}
/**
 * Значение в строке повтора. У одной позиции из десяти нет марки — это не повод не делать
 * документ, поэтому пустая клетка сразу получает прочерк; в тексте о пустом спросят
 */
export const inCell = (raw: string): string => (raw === 'n' || /\|/.test(raw) ? raw : writeChip(raw, { empty: 'dash' }));
/** Ответ сервера о повторе «3: В-01, КЛ-01, М-01» — словами */
export const rowsText = (text: string): string => text.replace(/^(\d+): /, (_m, n: string) => `${count(Number(n), 'позиция', 'позиции', 'позиций')}: `);
