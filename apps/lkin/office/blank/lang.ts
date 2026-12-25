/**
 * Язык параметров шаблона: один и тот же в тексте Word, в ячейке Excel, в
 * условии, в отборе строк и в имени файла.
 *
 * Это не код программы: выражение разбирается здесь, ничего не выполняется, и
 * сделать оно может только то, что описано ниже. Слова пишутся по-английски
 * (`it.tag`) или по-русски (`позиция.тег`) — разбираются в одно и то же.
 *
 *   it, row, items, n, project.<код>, doc.<что>          откуда брать
 *   it.links.КЛАПАН.tag, it.[Расход воздуха]             связь, отбор по типу, характеристика
 *   count sum max min list round if ask has not empty    действия
 *   выражение | unit; empty=dash; name=Подпись           оформление
 */
import type { BlankMissing, BlankPosition, BlankProblem, BlankQuestion, BlankWorld } from './types.js';

export type Ast =
  | { t: 'num'; v: number } | { t: 'str'; v: string }
  | { t: 'path'; v: Seg[] } | { t: 'fn'; f: string; a: Ast[] } | { t: 'op'; o: string; l: Ast; r: Ast };
/** Звено пути; own — характеристика в квадратных скобках */
export interface Seg { w: string; own?: boolean }

export const ITEM_FIELDS: Record<string, string> = {
  tag: 'Тег', name: 'Наименование', brand: 'Марка', type: 'Тип', kind: 'Вид', code: 'Код позиции',
  system: 'Система', department: 'Отдел', wbs: 'WBS', fluid: 'Среда',
};
/** Связь: подпись и список ли это */
export const RELATIONS: Record<string, [string, boolean]> = {
  unit: ['Установка', false], parent: ['Входит в', false],
  parts: ['Состав', true], links: ['Управляет', true], by: ['Кто управляет', true],
};
export const DOC_FIELDS: Record<string, string> = {
  date: 'Дата', time: 'Время', year: 'Год', author: 'Кто сделал', name: 'Название шаблона',
  page: 'Страница', pages: 'Всего страниц', index: 'Номер по порядку', count: 'Сколько позиций',
};
export const FUNCTIONS: Record<string, string> = {
  count: 'Сколько', sum: 'Сумма', max: 'Наибольшее', min: 'Наименьшее', list: 'Список', round: 'Округлить',
  if: 'Если', ask: 'Вопрос', has: 'Содержит', not: 'Не', empty: 'Пусто', and: 'И', or: 'Или',
};
const RU: Record<string, string> = {
  позиция: 'it', строка: 'row', выбранные: 'items', проект: 'project', документ: 'doc', номер: 'n',
  тег: 'tag', наименование: 'name', марка: 'brand', тип: 'type', вид: 'kind', код: 'code', система: 'system', отдел: 'department', среда: 'fluid',
  установка: 'unit', владелец: 'parent', состав: 'parts', управляет: 'links', управляется: 'by',
  дата: 'date', время: 'time', год: 'year', автор: 'author', название: 'name', страница: 'page', страниц: 'pages', порядок: 'index', всего: 'count',
  сколько: 'count', сумма: 'sum', наибольшее: 'max', наименьшее: 'min', список: 'list', округлить: 'round', если: 'if', вопрос: 'ask',
  содержит: 'has', не: 'not', пусто: 'empty', и: 'and', или: 'or',
};
const ROOTS = ['it', 'row', 'items', 'n', 'project', 'doc'];

/** Название без регистра, лишних пробелов и вида кавычек: человек и выгрузка пишут его по-разному */
export const norm = (s: string): string =>
  String(s ?? '').toLowerCase().replace(/ё/g, 'е').replace(/["'«»„“”″]/g, '').replace(/[\s\u00a0\u202f]+/g, ' ').trim();
const LOOKALIKE: Record<string, string> = { a: 'а', b: 'в', c: 'с', e: 'е', h: 'н', k: 'к', m: 'м', o: 'о', p: 'р', t: 'т', x: 'х', y: 'у' };
/** Тип оборудования в пути: пишется заглавными (КЛАПАН). Латинские двойники русских букв не мешают */
export function classOf(word: string, world: Pick<BlankWorld, 'classes'>): string {
  if (word.length < 2 || word !== word.toUpperCase()) return '';
  if (world.classes.has(word)) return word;
  const ru = [...word.toLowerCase()].map((c) => LOOKALIKE[c] || c).join('').toUpperCase();
  return world.classes.has(ru) ? ru : '';
}

// ── Разбор ──────────────────────────────────────────────────────────────────

type Token = { k: 'str'; v: string } | { k: 'num'; v: number } | { k: 'path'; v: Seg[] } | { k: 'op'; v: string };
const LETTER = 'A-Za-zА-Яа-яЁё_';
const TOKEN = new RegExp(
  `\\s*(?:("[^"]*"|'[^']*'|«[^»]*»)|(\\d+(?:[.,]\\d+)?)|([${LETTER}][${LETTER}0-9]*(?:\\.(?:[${LETTER}][${LETTER}0-9]*|\\[[^\\]]*\\]))*)|(<=|>=|!=|<>|==|[-+*/()<>=,;≤≥≠]))`, 'y');
const SAME_OP: Record<string, string> = { '==': '=', '<>': '!=', '≤': '<=', '≥': '>=', '≠': '!=', ';': ',' };

function tokens(src: string): Token[] {
  const out: Token[] = [];
  TOKEN.lastIndex = 0;
  const s = src.trimEnd();
  while (TOKEN.lastIndex < s.length) {
    const at = TOKEN.lastIndex;
    const m = TOKEN.exec(s);
    if (!m) throw new Error(`Непонятный знак «${s.slice(at).trim()[0]}»`);
    if (m[1]) out.push({ k: 'str', v: m[1].slice(1, -1) });
    else if (m[2]) out.push({ k: 'num', v: Number(m[2].replace(',', '.')) });
    else if (m[3]) out.push({ k: 'path', v: [...m[3].matchAll(/\[([^\]]*)\]|([^.[\]]+)/g)].map((x) => (x[1] !== undefined ? { w: x[1].trim(), own: true } : { w: x[2] })) });
    else out.push({ k: 'op', v: SAME_OP[m[4]] || m[4] });
  }
  return out;
}

export interface Parsed { ast: Ast | null; error: string }
const cache = new Map<string, Parsed>();

export function parse(src: string): Parsed {
  const known = cache.get(src);
  if (known) return known;
  let r: Parsed;
  try { r = { ast: parseTokens(tokens(src)), error: '' }; } catch (e: any) { r = { ast: null, error: String(e.message) }; }
  if (cache.size > 5000) cache.clear();
  cache.set(src, r);
  return r;
}

const word = (w: string): string => RU[w.toLowerCase()] || w;
/** Слова пути — внутренними именами. Тип (КЛАПАН) и поля проекта остаются как написаны */
function canon(segs: Seg[]): Seg[] {
  const root = word(segs[0].w);
  return segs.map((s, i) => (i === 0 ? { w: root } : s.own || root === 'project' || (s.w.length > 1 && s.w === s.w.toUpperCase()) ? s : { w: word(s.w) }));
}

function parseTokens(T: Token[]): Ast {
  let p = 0;
  let depth = 0;
  const isOp = (...o: string[]) => T[p]?.k === 'op' && o.includes(T[p].v as string);
  const eat = (o: string) => { if (!isOp(o)) throw new Error(p < T.length ? `Ожидалось «${o}»` : `Выражение оборвано, нет «${o}»`); p++; };
  const chain = (next: () => Ast, ...ops: string[]) => () => { let l = next(); while (isOp(...ops)) { const o = T[p++].v as string; l = { t: 'op', o, l, r: next() }; } return l; };
  const unary = (): Ast => { if (isOp('-')) { p++; return { t: 'op', o: '-', l: { t: 'num', v: 0 }, r: unary() }; } return atom(); };
  const mul = chain(unary, '*', '/');
  const add = chain(mul, '+', '-');
  const cmp = (): Ast => { const l = add(); if (!isOp('<', '>', '<=', '>=', '=', '!=')) return l; const o = T[p++].v as string; return { t: 'op', o, l, r: add() }; };
  const args = (): Ast[] => { const a: Ast[] = []; if (!isOp(')')) { do a.push(expr()); while (isOp(',') && ++p); } eat(')'); return a; };
  const atom = (): Ast => {
    const t = T[p++];
    if (!t) throw new Error('Выражение оборвано');
    if (t.k === 'str' || t.k === 'num') return { t: t.k, v: t.v } as Ast;
    if (t.k === 'path') {
      if (isOp('(') && t.v.length === 1) { p++; return { t: 'fn', f: word(t.v[0].w).toLowerCase(), a: args() }; }
      return { t: 'path', v: canon(t.v) };
    }
    if (t.v === '(') { const a = expr(); eat(')'); return a; }
    throw new Error(`Лишний знак «${t.v}»`);
  };
  // «и», «или» между сравнениями: count(…) > 0 и it.[Ток] < 63
  const joined = (): string => { const t = T[p]; if (t?.k !== 'path' || t.v.length !== 1) return ''; const w = word(t.v[0].w).toLowerCase(); return w === 'and' || w === 'or' ? w : ''; };
  const both = (): Ast => { let l = cmp(); while (joined() === 'and') { p++; l = { t: 'fn', f: 'and', a: [l, cmp()] }; } return l; };
  function expr(): Ast {
    if (++depth > 60) throw new Error('Слишком сложное выражение');
    let l = both();
    while (joined() === 'or') { p++; l = { t: 'fn', f: 'or', a: [l, both()] }; }
    depth--;
    return l;
  }
  const a = expr();
  if (p < T.length) throw new Error('Лишнее в конце выражения');
  return a;
}

// ── Квадратик: выражение с оформлением или указание (#row, #if…) ────────────

/** Разделить по знаку, не заходя в кавычки и квадратные скобки */
export function splitOut(s: string, sep: string): string[] {
  const out = [''];
  let q = '';
  for (const c of s) {
    if (q) { if (c === q) q = ''; } else if (c === '"' || c === "'") q = c; else if (c === '«') q = '»'; else if (c === '[') q = ']';
    else if (c === sep) { out.push(''); continue; }
    out[out.length - 1] += c;
  }
  return out;
}
function options(s: string): Record<string, string> {
  const o: Record<string, string> = {};
  for (const part of splitOut(s, ';')) {
    const at = part.indexOf('=');
    const k = (at < 0 ? part : part.slice(0, at)).trim().toLowerCase();
    if (!k) continue;
    let v = at < 0 ? '1' : part.slice(at + 1).trim();
    if (/^(".*"|'.*'|«.*»)$/s.test(v) && k !== 'where' && k !== 'sort') v = v.slice(1, -1);
    o[OPTION_RU[k] || k] = v;
  }
  return o;
}
const OPTION_RU: Record<string, string> = { единица: 'unit', пусто: 'empty', подпись: 'name', где: 'where', порядок: 'sort', слить: 'merge' };
const EMPTY_RU: Record<string, string> = { прочерк: 'dash', линия: 'line', ничего: 'none' };

export type Directive = 'row' | 'each' | 'if' | 'else' | 'show' | '/each' | '/if';
const DIRECTIVE_RU: Record<string, Directive> = {
  строка: 'row', повтор: 'each', если: 'if', иначе: 'else', показать: 'show', '/повтор': '/each', '/если': '/if',
};
export interface Chip {
  /** Что записано в файле, целиком */
  raw: string;
  /** Указание: повтор строки, условие… Пусто — обычное значение */
  dir: Directive | '';
  expr: string;
  opt: Record<string, string>;
}
export function readChip(raw: string): Chip {
  const s = raw.trim();
  if (s[0] === '#' || s[0] === '/') {
    const m = /^([#/])\s*([A-Za-zА-Яа-яЁё]+)\s*([\s\S]*)$/.exec(s);
    const name = m ? (m[1] === '/' ? '/' : '') + m[2].toLowerCase() : '';
    const dir = (DIRECTIVE_RU[name] || (['row', 'each', 'if', 'else', 'show', '/each', '/if'].includes(name) ? name : '')) as Directive | '';
    const parts = splitOut(m?.[3] || '', ';');
    return { raw: s, dir: dir || 'else', expr: dir ? parts[0].trim() : '?', opt: options(parts.slice(1).join(';')) };
  }
  const parts = splitOut(s, '|');
  if (parts.length < 2) return { raw: s, dir: '', expr: s, opt: {} };
  const opt = options(parts.pop()!);
  if (opt.empty) opt.empty = EMPTY_RU[opt.empty.toLowerCase()] || opt.empty;
  return { raw: s, dir: '', expr: parts.join('|').trim(), opt };
}
/** Обратно в запись. Пустое оформление не пишется */
export function writeChip(expr: string, opt: Record<string, string | undefined>, dir: Directive | '' = ''): string {
  const quote = (k: string, v: string) => (/[;|'"]/.test(v) && k !== 'where' && k !== 'sort' ? `'${v.replace(/['"]/g, '’')}'` : v);
  const list = Object.entries(opt).filter(([, v]) => v).map(([k, v]) => (v === '1' && k === 'unit' ? k : `${k}=${quote(k, v!)}`)).join('; ');
  const safe = expr.replace(/"/g, "'");
  if (dir) return `${dir[0] === '/' ? '' : '#'}${dir}${safe ? ` ${safe}` : ''}${list ? `; ${list}` : ''}`.replace(/"/g, "'");
  return `${safe}${list ? ` | ${list}` : ''}`.replace(/"/g, "'");
}

/** Характеристика в пути. Скобка внутри названия сломала бы разбор */
export const ownSeg = (group: string, key: string, exact: boolean): string =>
  `[${(exact ? `${group}|${key}` : key).replace(/[[\]]/g, (c) => (c === '[' ? '(' : ')')).replace(/"/g, '″')}]`;

// ── Значение ────────────────────────────────────────────────────────────────

export type Value = string | number | boolean | null | BlankPosition | Array<string | number | BlankPosition | null>;
export interface Ctx {
  world: BlankWorld;
  it?: BlankPosition | null; items?: BlankPosition[]; row?: BlankPosition | null; n?: number;
  doc: Record<string, string>;
  ask?: (question: string, byDefault: string) => string;
  miss?: (m: BlankMissing) => void;
}
const isPos = (v: unknown): v is BlankPosition => !!v && typeof v === 'object' && !Array.isArray(v) && 'params' in (v as object);

export function num(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v !== 'string') return null;
  const s = v.replace(/[\s\u00a0\u202f]/g, '').replace(',', '.');
  return /^[-+]?\d+(\.\d+)?$/.test(s) ? Number(s) : null;
}
export const isEmpty = (v: Value): boolean => v == null || v === '' || (Array.isArray(v) && !v.some((x) => x != null && x !== ''));

export function text(v: Value): string {
  if (v == null) return '';
  if (Array.isArray(v)) return [...new Set(v.map((x) => text(x as Value)))].filter(Boolean).join(', ');
  if (isPos(v)) return v.tag || v.name;
  if (typeof v === 'number') return String(+v.toFixed(6)).replace('.', ',');
  if (typeof v === 'boolean') return v ? 'да' : 'нет';
  return v;
}
const truth = (v: Value): boolean => (Array.isArray(v) ? v.length > 0 : typeof v === 'string' ? v !== '' && norm(v) !== 'нет' : !!v);

/** Характеристика позиции. undefined — у такого оборудования её нет вовсе; '' — есть, но не заполнена */
export function paramOf(pos: BlankPosition, name: string): { value: string; unit: string } | undefined {
  const want = splitOut(name, '|');
  const key = norm(want.length > 1 ? want.slice(1).join('|') : name);
  const group = want.length > 1 ? norm(want[0]) : '';
  let empty: { value: string; unit: string } | undefined;
  for (const p of pos.params) {
    if (norm(p.key) !== key || (group && norm(p.group) !== group)) continue;
    if (p.value !== '') return p;
    empty ??= p;
  }
  return empty;
}
const FIELD_GET: Record<string, (p: BlankPosition, w: BlankWorld) => string> = {
  tag: (p) => p.tag, name: (p) => p.name, brand: (p) => p.brand, code: (p) => p.code, kind: (p) => p.kind,
  type: (p, w) => w.classes.get(p.cls) || '', system: (p) => p.system, department: (p) => p.department, wbs: (p) => p.wbs, fluid: (p) => p.fluid,
};

function walkPath(segs: Seg[], c: Ctx): Value {
  const [root, ...rest] = segs;
  if (root.w === 'n') return c.n ?? null;
  if (root.w === 'project') {
    const f = projectField(rest, c.world);
    if (f && f.text === '') c.miss?.({ key: `project.${f.code}`, tag: 'Проект', name: f.title, text: `${f.title}: не заполнено в карточке проекта` });
    return f ? f.text : null;
  }
  if (root.w === 'doc') return c.doc[rest[0]?.w] ?? null;
  let v: Value = root.w === 'it' ? c.it ?? null : root.w === 'row' ? c.row ?? null : root.w === 'items' ? c.items ?? null : null;
  for (const s of rest) {
    if (v == null) return null;
    const many = Array.isArray(v);
    const cls: string = !s.own && many ? classOf(s.w, c.world) : '';
    if (cls) { v = (v as BlankPosition[]).filter((x) => isPos(x) && x.cls === cls); continue; }
    const from: BlankPosition[] = (many ? v as unknown[] : [v]).filter(isPos);
    const out: Array<string | BlankPosition> = [];
    for (const p of from) {
      const rel = !s.own && RELATIONS[s.w];
      if (rel) {
        const keys = rel[1] ? p[s.w as 'parts' | 'links' | 'by'] : [p[s.w as 'unit' | 'parent']];
        for (const k of keys) { const x = k && c.world.positions.get(k); if (x) out.push(x); }
        continue;
      }
      const own = s.own || !FIELD_GET[s.w] ? paramOf(p, s.w) : undefined;
      const got = s.own || !FIELD_GET[s.w] ? own?.value : FIELD_GET[s.w](p, c.world);
      const label = s.own || !FIELD_GET[s.w] ? s.w.split('|').pop()! : ITEM_FIELDS[s.w];
      // В списке у части позиций такой характеристики не бывает: это не пропуск
      if (got === undefined && many) continue;
      if (got === undefined || got === '') {
        c.miss?.({ key: p.key, tag: p.tag || p.name, name: label, text: `${p.tag || p.name}, ${label.toLowerCase()}: ${got === undefined ? 'у этой позиции нет такой характеристики' : 'не заполнено'}` });
      }
      out.push(got ?? '');
    }
    const list = many || (!s.own && RELATIONS[s.w]?.[1]);
    v = list ? (out.every(isPos) ? [...new Set(out)] : out) : out[0] ?? null;
  }
  return v;
}
export function projectField(rest: Seg[], world: BlankWorld) {
  const name = rest.map((s) => s.w).join('.');
  const byCode = world.project.get(name);
  if (byCode) return byCode;
  const want = norm(name);
  for (const f of world.project.values()) if (norm(f.title) === want || f.code.toLowerCase() === want) return f;
  return undefined;
}

export function calc(a: Ast, c: Ctx): Value {
  const quiet = { ...c, miss: undefined };
  switch (a.t) {
    case 'num': case 'str': return a.v;
    case 'path': return walkPath(a.v, c);
    case 'op': {
      const l = calc(a.l, '+-*/'.includes(a.o) ? c : quiet);
      const r = calc(a.r, '+-*/'.includes(a.o) ? c : quiet);
      const x = num(l);
      const y = num(r);
      if (a.o === '+' && (x == null || y == null)) return isEmpty(l) || isEmpty(r) ? null : text(l) + text(r);
      if ('+-*/'.includes(a.o)) {
        if (x == null || y == null || (a.o === '/' && !y)) return null;
        return a.o === '+' ? x + y : a.o === '-' ? x - y : a.o === '*' ? x * y : x / y;
      }
      if (a.o === '=' || a.o === '!=') {
        const same = x != null && y != null ? x === y : norm(text(l)) === norm(text(r));
        return a.o === '=' ? same : !same;
      }
      if (x == null || y == null) return false;
      return a.o === '<' ? x < y : a.o === '>' ? x > y : a.o === '<=' ? x <= y : x >= y;
    }
    case 'fn': return callFn(a, c, quiet);
  }
}

function callFn(a: Extract<Ast, { t: 'fn' }>, c: Ctx, quiet: Ctx): Value {
  if (a.f === 'if') return truth(calc(a.a[0], quiet)) ? calc(a.a[1], c) : a.a[2] ? calc(a.a[2], c) : '';
  if (a.f === 'and') return a.a.every((x) => truth(calc(x, quiet)));
  if (a.f === 'or') return a.a.some((x) => truth(calc(x, quiet)));
  const v = a.a.map((x) => calc(x, ['count', 'empty', 'not', 'has'].includes(a.f) ? quiet : c));
  const all = (Array.isArray(v[0]) ? v[0] : v[0] == null ? [] : [v[0]]) as Value[];
  const filled = all.filter((x) => x != null && x !== '');
  switch (a.f) {
    case 'count': return filled.length;
    case 'sum': { const n = filled.map(num); return n.some((x) => x == null) || filled.length < all.length ? null : +n.reduce<number>((s, x) => s + x!, 0).toFixed(6); }
    case 'max': case 'min': {
      const n = (a.a.length > 1 ? v.flat() as Value[] : filled).map(num).filter((x): x is number => x != null);
      return n.length ? Math[a.f](...n) : null;
    }
    case 'list': return [...new Set(filled.map(text))].filter(Boolean).join(v.length > 1 ? text(v[1]) : ', ');
    case 'round': { const n = num(v[0]); return n == null ? null : +n.toFixed(Math.max(0, Math.min(6, num(v[1]) ?? 0))); }
    case 'has': return norm(text(v[0])).includes(norm(text(v[1])));
    case 'not': return !truth(v[0]);
    case 'empty': return isEmpty(v[0]);
    case 'ask': return c.ask ? c.ask(text(v[0]), text(v[1] ?? '')) : text(v[1] ?? '');
  }
  return null;
}

/** Единица измерения первого числа, из которого получилось значение */
export function unitOf(a: Ast, c: Ctx): string {
  if (a.t === 'path') {
    if (a.v[0].w === 'project') return projectField(a.v.slice(1), c.world)?.unit || '';
    const last = a.v[a.v.length - 1];
    if (a.v.length < 2 || (!last.own && (FIELD_GET[last.w] || RELATIONS[last.w]))) return '';
    const owner = walkPath(a.v.slice(0, -1), { ...c, miss: undefined });
    for (const p of (Array.isArray(owner) ? owner : [owner]) as Value[]) { const u = isPos(p) && paramOf(p, last.w)?.unit; if (u) return u; }
    return '';
  }
  if (a.t === 'fn') return ['sum', 'max', 'min', 'round', 'list'].includes(a.f) ? unitOf(a.a[0], c) : a.f === 'if' ? a.a.slice(1).map((x) => unitOf(x, c)).find(Boolean) || '' : '';
  if (a.t === 'op') return '+-*'.includes(a.o) ? unitOf(a.l, c) || unitOf(a.r, c) : a.o === '/' && a.r.t === 'num' ? unitOf(a.l, c) : '';
  return '';
}

export const EMPTY_LINE = '______________';
export type OnEmpty = 'stop' | 'dash' | 'line';
export interface Filled { text: string; num: number | null; empty: boolean }

/** Готовый текст квадратика. Пустое без оформления — пропуск: о нём узнаёт miss */
export function valueOf(chip: Chip, c: Ctx, onEmpty: OnEmpty = 'stop'): Filled {
  const { ast } = parse(chip.expr);
  if (!ast) return { text: '', num: null, empty: true };
  const missed: BlankMissing[] = [];
  const v = calc(ast, { ...c, miss: (m) => missed.push(m) });
  if (isEmpty(v)) {
    const how = chip.opt.empty || (onEmpty === 'stop' ? '' : onEmpty);
    // Условие без ветки «иначе» и пустой список — законная пустота
    const lawful = v === '' && !missed.length && (ast.t === 'fn') && (ast.f === 'if' || ast.f === 'list');
    if (!how && !lawful) {
      if (missed.length) missed.forEach((m) => c.miss?.(m));
      else c.miss?.({ key: '', tag: '', name: labelOf(chip.expr, c.world), text: `${labelOf(chip.expr, c.world)}: ${ast.t === 'fn' && ast.f === 'ask' ? 'нет ответа' : 'нет значения'}` });
    }
    return { text: lawful || how === 'none' ? '' : how === 'line' ? EMPTY_LINE : how === 'dash' ? '—' : how || '', num: null, empty: true };
  }
  // Сумма по неполным данным хуже, чем её отсутствие
  if (missed.length && !chip.opt.empty && onEmpty === 'stop') missed.forEach((m) => c.miss?.(m));
  let t = text(v);
  const unit = chip.opt.unit ? unitOf(ast, c) : '';
  if (unit && !norm(t).endsWith(norm(unit))) t = `${t} ${unit}`;
  return { text: t, num: unit ? null : typeof v === 'string' && /^0\d/.test(v.trim()) ? null : num(v as string | number), empty: false };
}
export const test = (src: string, c: Ctx): boolean => { const { ast } = parse(src); return ast ? truth(calc(ast, { ...c, miss: undefined })) : false; };

/** Позиции для повтора: отбор и порядок считаются для каждой позиции отдельно */
export function listOf(chip: Pick<Chip, 'expr' | 'opt'>, c: Ctx, as: 'row' | 'it'): BlankPosition[] {
  const { ast } = parse(chip.expr);
  const v = ast ? calc(ast, { ...c, miss: undefined }) : null;
  let list = (Array.isArray(v) ? v : [v]).filter(isPos);
  const at = (p: BlankPosition): Ctx => ({ ...c, [as]: p, miss: undefined });
  if (chip.opt.where) list = list.filter((p) => test(chip.opt.where, at(p)));
  if (chip.opt.sort) {
    const down = /^\s*-/.test(chip.opt.sort);
    const key = parse(chip.opt.sort.replace(/^\s*-/, '')).ast;
    if (key) {
      const vals = new Map(list.map((p) => [p, text(calc(key, at(p)))]));
      const cmp = (x: string, y: string) => { const a = num(x); const b = num(y); return a != null && b != null ? a - b : x.localeCompare(y, 'ru', { numeric: true }); };
      list = [...list].sort((p, q) => (down ? -1 : 1) * cmp(vals.get(p)!, vals.get(q)!));
    }
  }
  return list;
}

// ── Подписи и проверка ──────────────────────────────────────────────────────

/** Имя квадратика по-русски: «Клапан: тег», «Сколько: управляет» */
export function labelOf(src: string, world: Pick<BlankWorld, 'classes' | 'project'>): string {
  const chip = readChip(src);
  if (chip.opt.name) return chip.opt.name;
  if (chip.dir) {
    const what = chip.expr && !['if', 'show'].includes(chip.dir) ? label(parse(chip.expr).ast, chip.expr, world) : '';
    return { row: `↻ ${what}`, each: `↻ повтор: ${what}`, '/each': 'конец повтора', if: `если ${said(parse(chip.expr).ast, chip.expr, world)}`, else: 'иначе', '/if': 'конец условия', show: `строка, если ${said(parse(chip.expr).ast, chip.expr, world)}` }[chip.dir].toString();
  }
  return label(parse(chip.expr).ast, chip.expr, world);
}
/** Условие словами: «Управляет: клапан > 0». Длинное обрывается: целиком оно видно в панели */
function said(a: Ast | null, src: string, world: Pick<BlankWorld, 'classes' | 'project'>): string {
  const go = (x: Ast): string => (x.t === 'op' ? `${go(x.l)} ${({ '!=': '≠', '>=': '≥', '<=': '≤' } as Record<string, string>)[x.o] || x.o} ${go(x.r)}`
    : x.t === 'fn' && (x.f === 'and' || x.f === 'or') ? x.a.map(go).join(x.f === 'and' ? ' и ' : ' или ')
    : x.t === 'fn' && x.f === 'not' && x.a[0] ? `не ${go(x.a[0])}` : x.t === 'str' ? `«${x.v}»` : label(x, src, world));
  const out = a ? go(a) : '…';
  return out.length > 60 ? `${out.slice(0, 58)}…` : out;
}
const low = (s: string) => (/^[A-ZА-Я]{2}/.test(s) ? s : s.charAt(0).toLowerCase() + s.slice(1));
function label(a: Ast | null, src: string, world: Pick<BlankWorld, 'classes' | 'project'>): string {
  if (!a) return src;
  if (a.t === 'num') return String(a.v).replace('.', ',');
  if (a.t === 'str') return a.v;
  if (a.t === 'op') return 'Расчёт';
  if (a.t === 'fn') {
    if (['ask', 'list', 'round'].includes(a.f) && a.a[0]) return label(a.a[0], src, world);
    if (a.f === 'if') return 'По условию';
    return `${FUNCTIONS[a.f] || a.f}: ${low(label(a.a[0] || null, src, world))}`;
  }
  const [root, ...rest] = a.v;
  if (root.w === 'n') return '№';
  if (root.w === 'project') return projectField(rest, world as BlankWorld)?.title || rest.map((s) => s.w).join('.');
  if (root.w === 'doc') return DOC_FIELDS[rest[0]?.w] || 'Документ';
  let own = '';
  let field = '';
  for (const s of rest) {
    const cls = s.own ? '' : classOf(s.w, world as BlankWorld);
    if (cls) own = world.classes.get(cls)!;
    else if (!s.own && RELATIONS[s.w]) own = RELATIONS[s.w][0];
    else field = s.own ? s.w.split('|').pop()! : ITEM_FIELDS[s.w] || s.w;
  }
  return own && field ? `${own}: ${low(field)}` : own || field || (root.w === 'items' ? 'Выбранные' : 'Позиция');
}

/** Чем раскрасить квадратик */
export function toneOf(src: string): 'data' | 'project' | 'calc' | 'ask' | 'doc' | 'flow' | 'bad' {
  const chip = readChip(src);
  if (chip.dir) return 'flow';
  const { ast } = parse(chip.expr);
  if (!ast) return 'bad';
  if (ast.t === 'path') return ast.v[0].w === 'project' ? 'project' : ast.v[0].w === 'doc' || ast.v[0].w === 'n' ? 'doc' : 'data';
  return ast.t === 'fn' && ast.f === 'ask' ? 'ask' : ast.t === 'fn' && ast.f === 'list' ? 'data' : 'calc';
}

/** Вопросы, на которые человек ответит при заполнении: ask('Вопрос', 'ответ', 'вариант', …) */
export function questionsOf(src: string): BlankQuestion[] {
  const out: BlankQuestion[] = [];
  const walk = (a: Ast | null) => {
    if (!a) return;
    if (a.t === 'op') { walk(a.l); walk(a.r); }
    if (a.t !== 'fn') return;
    if (a.f === 'ask' && a.a[0]?.t === 'str') out.push({ text: a.a[0].v, byDefault: constText(a.a[1]), options: a.a.slice(2).map(constText).filter(Boolean) });
    a.a.forEach(walk);
  };
  const chip = readChip(src);
  for (const s of [chip.expr, chip.opt.where, chip.opt.sort]) if (s) walk(parse(s).ast);
  return out;
}
const constText = (a: Ast | undefined): string => (a?.t === 'str' ? a.v : a?.t === 'num' ? text(a.v) : '');

export interface CheckPlace { mode: 'each' | 'one'; inRow: boolean; inEach: boolean }
/** Имена характеристик проекта, без которых про характеристику судить нельзя */
export interface KnownNames { world: BlankWorld; params: Map<string, string> }

export function knownNames(world: BlankWorld): KnownNames {
  const params = new Map<string, string>();
  for (const p of world.positions.values()) for (const x of p.params) { params.set(norm(x.key), x.key); params.set(norm(`${x.group}|${x.key}`), `${x.group}|${x.key}`); }
  return { world, params };
}

export function checkExpr(src: string, at: CheckPlace, known: KnownNames): BlankProblem[] {
  const { ast, error } = parse(src);
  if (!ast) return [{ src, text: error, level: 'error' }];
  const bad: BlankProblem[] = [];
  const add = (level: BlankProblem['level'], t: string, hint?: string[]) => bad.push({ src, text: t, level, ...(hint?.length ? { hint } : {}) });
  const walk = (a: Ast): void => {
    if (a.t === 'op') { walk(a.l); walk(a.r); return; }
    if (a.t === 'fn') {
      if (!FUNCTIONS[a.f]) add('error', `Нет действия «${a.f}»`, near(a.f, Object.keys(FUNCTIONS)));
      else if (!a.a.length) add('error', `У действия «${FUNCTIONS[a.f]}» пустые скобки`);
      else if (a.f === 'ask' && a.a[0].t !== 'str') add('error', 'У вопроса нет текста: ask(\'Вопрос\')');
      a.a.forEach(walk);
      return;
    }
    if (a.t !== 'path') return;
    const [root, ...rest] = a.v;
    if (!ROOTS.includes(root.w)) { add('error', `Непонятное начало «${root.w}»`, near(root.w, ROOTS)); return; }
    if (root.w === 'n') { if (!at.inRow && !at.inEach) add('error', 'Номер строки есть только там, где строка или кусок повторяется'); return; }
    if (root.w === 'project') {
      if (!projectField(rest, known.world)) add('warn', `В проекте нет параметра «${rest.map((s) => s.w).join('.')}»`, near(rest.map((s) => s.w).join('.'), [...known.world.project.values()].flatMap((f) => [f.code, f.title])));
      return;
    }
    if (root.w === 'doc') { if (!DOC_FIELDS[rest[0]?.w]) add('error', `У документа нет «${rest[0]?.w ?? ''}»`, near(rest[0]?.w || '', Object.keys(DOC_FIELDS))); return; }
    if (root.w === 'row' && !at.inRow) { add('error', 'Поле строки стоит вне строки таблицы, которая повторяется'); return; }
    if (root.w === 'it' && at.mode === 'one' && !at.inEach) { add('error', 'Документ один на все позиции: здесь нужны «Выбранные», а не одна позиция'); return; }
    if (root.w === 'items' && at.mode === 'each') { add('error', 'Документ на каждую позицию: «Выбранных» здесь нет'); return; }
    let many = root.w === 'items';
    rest.forEach((s, i) => {
      if (!s.own && RELATIONS[s.w]) { many ||= RELATIONS[s.w][1]; return; }
      if (!s.own && classOf(s.w, known.world)) { if (!many) add('error', `Отбор «${s.w}» ставят после списка: состав, управляет, кто управляет`); return; }
      if (i < rest.length - 1) { add('error', `После «${s.w}» ничего быть не может`); return; }
      if (!s.own && ITEM_FIELDS[s.w]) return;
      if (!known.params.has(norm(s.w))) {
        add(s.own ? 'warn' : 'error', s.own ? `Характеристики «${s.w}» в проекте пока ни у кого нет` : `Нет поля «${s.w}»`,
          near(s.w, [...Object.keys(ITEM_FIELDS), ...Object.keys(RELATIONS), ...new Set(known.params.values())].filter((x) => !x.includes('|'))));
      }
    });
  };
  walk(ast);
  return bad;
}

/** Похожие слова: опечатка исправляется одним нажатием */
export function near(w: string, words: string[]): string[] {
  const a = norm(w);
  const dist = (b: string): number => {
    const m = [...Array(b.length + 1).keys()];
    for (let i = 1; i <= a.length; i++) {
      let q = m[0];
      m[0] = i;
      for (let j = 1; j <= b.length; j++) { const t = m[j]; m[j] = Math.min(m[j] + 1, m[j - 1] + 1, q + (a[i - 1] === b[j - 1] ? 0 : 1)); q = t; }
    }
    return m[b.length];
  };
  return [...new Set(words)].slice(0, 3000)
    .map((x) => { const b = norm(x); return [a.length > 3 && b.includes(a) ? 0.5 : dist(b), x] as const; })
    .filter(([d]) => d <= Math.max(1, a.length / 3)).sort((x, y) => x[0] - y[0]).slice(0, 3).map(([, x]) => x);
}

const BAD_NAME = /[<>:"/\\|?*\u0000-\u001f]/g;
/** Имя файла из записи «Бланк {{it.tag}} {{doc.date}}»: без знаков, которые Windows не разрешает */
export function fileNameOf(pattern: string, c: Ctx, ext: string): string {
  const raw = pattern.replace(/\{\{([\s\S]*?)\}\}/g, (_, x) => valueOf(readChip(x), { ...c, miss: undefined }, 'dash').text.replace(/^—$/, ''));
  const s = raw.replace(BAD_NAME, '-').replace(/\s+/g, ' ').replace(/[. ]+$/, '').trim().slice(0, 140);
  return `${/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(s) ? `${s}_` : s || 'Документ'}${ext}`;
}
