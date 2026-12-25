/** Настройки тегирования проекта: их меняет администратор, хранятся в базе отдельно для каждого проекта. */
import { isLetter } from './classes.js';

export interface PartRule {
  on: boolean;
  /** Буквы в теге проекта */
  letters: string;
  from: number;
  step: number;
  digits: number;
  /** Номер идёт по всему проекту, а не внутри своего агрегата */
  whole: boolean;
}
/** Строка списка тегов проекта из Excel */
export interface ListLine {
  /** Тег проекта */
  tag: string;
  /** Установка в расчёте: обозначение или наш код */
  unit: string;
  /** Элемент внутри установки: `F02` */
  part: string;
  name: string;
  /** Тег установки, в состав которой входит строка */
  parent?: string;
  /** Буквы типа, узнанные по наименованию */
  letter?: string;
}
export type ProjectTagMode = 'late' | 'rule' | 'list';
export interface ProjectTagRules {
  /** В проекте есть тег компании. Нет — всюду стоит только тег проекта */
  company: boolean;
  mode: ProjectTagMode;
  /** Код проекта в начале тега проекта */
  code: boolean;
  /** Тег установки: свой номер или обозначение из расчёта */
  unit: 'num' | 'file';
  /** Знак перед номером: AS-001 */
  sep: string;
  /** Знак между установкой и элементом */
  partSep: string;
  /** Кого нет в списке, получает тег по правилу */
  rest: boolean;
  parts: Record<string, Partial<PartRule>>;
  list: ListLine[];
}
export interface ChangeRules {
  /** Новый элемент в черновой и в утверждённой установке: заново по ходу воздуха или следующий номер */
  draft: 'flow' | 'next';
  ok: 'flow' | 'next';
  /** Номер снятого тега: никому или следующему, если тег не выдавали */
  gone: 'lock' | 'free';
  /** Другая марка на том же месте у утверждённого тега */
  brand: 'ask' | 'keep';
  /** КИП при пересчёте по ходу */
  kip: 'keep' | 'flow';
}
export interface TagSettings {
  /** Буквы отдельных единиц в теге компании */
  letters: { V: string; K: string; Z: string };
  /** Что ещё тегировать */
  also: { box: boolean; light: boolean };
  changes: ChangeRules;
  /** Наименования: ключ вида → шаблон */
  names: Record<string, string>;
  project: ProjectTagRules;
}

export const UNIT_KINDS: Record<string, string> = { Up: 'Установка приточная', Uv: 'Установка вытяжная', Ub: 'Установка приточно-вытяжная' };
/** Отдельные единицы и установки: тег по всему проекту */
export const TOP_PARTS: Record<string, { name: string; rule: PartRule }> = {
  Up: { name: UNIT_KINDS.Up, rule: { on: true, letters: 'AS', from: 1, step: 1, digits: 3, whole: false } },
  Uv: { name: UNIT_KINDS.Uv, rule: { on: true, letters: 'ES', from: 1, step: 1, digits: 3, whole: false } },
  Ub: { name: UNIT_KINDS.Ub, rule: { on: true, letters: 'HU', from: 1, step: 1, digits: 3, whole: false } },
  SV: { name: 'Отдельный вентилятор', rule: { on: true, letters: 'FN', from: 1, step: 1, digits: 3, whole: false } },
  SK: { name: 'Сетевой клапан', rule: { on: true, letters: 'FD', from: 1, step: 1, digits: 3, whole: false } },
  SZ: { name: 'Воздушная завеса', rule: { on: true, letters: 'AC', from: 1, step: 1, digits: 3, whole: false } },
};
const tens = (letters: string): Partial<PartRule> => ({ on: true, letters, from: 10, step: 10 });
/** Элементы установки по KKS, как в спецификациях */
export const KKS_PARTS: Record<string, Partial<PartRule>> = {
  V: { on: true, letters: 'KN', from: 1, step: 1 }, K: tens('KA'), F: tens('KT'), X: tens('KC'), N: tens('KC'), G: tens('KD'), Y: tens('KM'),
};

export const DEFAULT_PROJECT: ProjectTagRules = { company: true, mode: 'late', code: true, unit: 'num', sep: '-', partSep: '-', rest: false, parts: {}, list: [] };
/** Проект без тега компании: теги по обозначениям расчёта и KKS */
export const PROJECT_ONLY: Partial<ProjectTagRules> = { company: false, code: false, mode: 'rule', unit: 'file', partSep: '_', parts: KKS_PARTS };
export const DEFAULT_SETTINGS: TagSettings = {
  letters: { V: 'V', K: 'K', Z: 'Z' }, also: { box: false, light: false },
  changes: { draft: 'flow', ok: 'next', gone: 'lock', brand: 'ask', kip: 'keep' }, names: {}, project: DEFAULT_PROJECT,
};

const obj = (v: unknown): Record<string, any> => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, any> : {});
const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.slice(0, max) : '');
const oneOf = <T,>(v: unknown, all: readonly T[], other: T): T => (all.includes(v as T) ? v as T : other);
const int = (v: unknown, min: number, max: number, other: number): number => (Number.isInteger(v) && (v as number) >= min && (v as number) <= max ? v as number : other);
export const MAX_LIST = 20_000;

/** Настройки из базы или из окна: чужое и лишнее отбрасывается, недостающее берётся по умолчанию. */
export function readSettings(raw: unknown): TagSettings {
  const a = obj(raw), d = DEFAULT_SETTINGS, l = obj(a.letters), p = obj(a.project), c = obj(a.changes), also = obj(a.also);
  const letters = { ...d.letters };
  for (const k of ['V', 'K', 'Z'] as const) if (/^[A-HJ-NP-TV-Z]$/.test(l[k])) letters[k] = l[k];
  if (new Set(Object.values(letters)).size < 3) Object.assign(letters, d.letters);
  const parts: Record<string, Partial<PartRule>> = {};
  for (const [k, v] of Object.entries(obj(p.parts))) {
    if (!isLetter(k) && !TOP_PARTS[k]) continue;
    const x = obj(v), r: Partial<PartRule> = {};
    if (typeof x.on === 'boolean') r.on = x.on;
    if (typeof x.letters === 'string' && /^-?[A-Z]{0,4}$/.test(x.letters)) r.letters = x.letters;
    if (x.from !== undefined) r.from = int(x.from, 0, 9999, 1);
    if (x.step !== undefined) r.step = int(x.step, 1, 100, 1);
    if (x.digits !== undefined) r.digits = int(x.digits, 1, 4, 2);
    if (typeof x.whole === 'boolean') r.whole = x.whole;
    parts[k] = r;
  }
  const company = p.company !== false;
  const list: ListLine[] = (Array.isArray(p.list) ? p.list : []).slice(0, MAX_LIST).map(obj).map((x) => ({
    tag: text(x.tag, 120).trim(), unit: text(x.unit, 200), part: text(x.part, 30), name: text(x.name, 300),
    ...(x.parent ? { parent: text(x.parent, 120) } : {}), ...(isLetter(x.letter) ? { letter: x.letter } : {}),
  }));
  const names: Record<string, string> = {};
  for (const [k, v] of Object.entries(obj(a.names))) if (/^[A-Za-z0-9]{1,4}$/.test(k) && typeof v === 'string') names[k] = v.slice(0, 200);
  const mode = oneOf<ProjectTagMode>(p.mode, ['late', 'rule', 'list'], 'late');
  return {
    letters, names, also: { box: also.box === true, light: also.light === true },
    changes: {
      draft: oneOf(c.draft, ['flow', 'next'] as const, d.changes.draft), ok: oneOf(c.ok, ['flow', 'next'] as const, d.changes.ok),
      gone: oneOf(c.gone, ['lock', 'free'] as const, d.changes.gone), brand: oneOf(c.brand, ['ask', 'keep'] as const, d.changes.brand),
      kip: oneOf(c.kip, ['keep', 'flow'] as const, d.changes.kip),
    },
    project: {
      company, mode: !company && mode === 'late' ? 'rule' : mode, code: p.code !== false, unit: oneOf(p.unit, ['num', 'file'] as const, 'num'),
      sep: oneOf(p.sep, ['-', '.', ''], '-'), partSep: oneOf(p.partSep, ['-', '_', '.'], '-'), rest: p.rest === true, parts, list,
    },
  };
}
