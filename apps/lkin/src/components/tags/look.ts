/** Как «Теги» выглядят: раскраска, поля на карточках, столбцы, свой вид сотрудника. */
import { domainOf, letterOf } from '../../../shared/tags/classes';
import { ACT_NAMES, STATE_NAMES, type Field, type TagModel } from '../../../shared/tags/model';
import type { TagRow } from '../../../shared/tags/types';
import type { Filter } from './filter';

export type Paint = 'state' | 'act' | 'dom';
export type How = 'unit' | 'type' | 'state' | 'brand' | 'sheet';
export type Size = 0 | 1 | 2;

/** Оттенки названы в tags.css: `data-tone` */
export const PAINTS: Record<Paint, { name: string; keys: string[]; label: (k: string) => string; tone: (k: string) => string; of: (m: TagModel, r: TagRow) => string; /** Чем красить свёрнутую установку: важное впереди */ first: string[] }> = {
  state: { name: 'По состоянию', keys: ['ask', 'draft', 'ok', 'out', 'void'], label: (k) => STATE_NAMES[k as 'ask'], tone: (k) => k, of: (m, r) => m.stateOf(r), first: ['ask', 'draft', 'ok', 'out', 'void'] },
  act: { name: 'По актуальности', keys: ['none', 'actual', 'info', 'warning', 'critical', 'draft'], label: (k) => ACT_NAMES[k as 'none'], tone: (k) => (k === 'none' ? 'draft' : k === 'draft' ? 'old' : k), of: (_, r) => r.act, first: ['critical', 'warning', 'draft', 'info', 'none', 'actual'] },
  dom: { name: 'По разделам', keys: ['air', 'el', 'kip', 'unit'], label: (k) => ({ air: 'Воздух', el: 'Электрика', kip: 'КИП', unit: 'Установки' })[k] ?? k, tone: (k) => k, of: (_, r) => domainOf(letterOf(r.code)), first: ['unit'] },
};
export const HOWS: Array<[How, string, string]> = [
  ['unit', 'по установкам', 'как стоят в воздухе, по ходу потока'], ['type', 'по типам', 'вентиляторы к вентиляторам'],
  ['state', 'по состоянию', 'что ждёт, что утверждено'], ['brand', 'по маркам', 'сколько чего одинакового'], ['sheet', 'ведомостью', 'все свойства в строку'],
];

export interface Look {
  /** Тег на поле: полный, без кода проекта, короткий */
  tag: 'full' | 'unit' | 'short';
  t2: Field; t3: Field; u2: Field; u3: Field;
  /** Что показывать в карточке */
  card: string[];
  /** Столбцы ведомости */
  cols: Field[];
}
export const LOOK: Look = { tag: 'full', t2: 'name', t3: 'brand', u2: 'name', u3: 'inn', card: ['name', 'nick', 'brand', 'spec', 'cm', 'log'], cols: ['main', 'code', 'name', 'brand', 'spec', 'stw', 'actw'] };
export const PART_LINES: Array<[Field, string]> = [['name', 'Наименование'], ['brand', 'Марка'], ['spec', 'Характеристика'], ['code', 'Тег компании целиком'], ['stw', 'Состояние'], ['actw', 'Актуальность'], ['no', 'Ничего']];
export const UNIT_LINES: Array<[Field, string]> = [['name', 'Наименование'], ['nick', 'Обозначение'], ['inn', 'Сколько внутри и вопросы'], ['brand', 'Марка'], ['stw', 'Состояние'], ['file', 'Файл расчёта'], ['no', 'Ничего']];
export const CARD_FIELDS: Array<[Field | 'cm' | 'log', string]> = [['name', 'Наименование'], ['nick', 'Обозначение'], ['brand', 'Марка'], ['spec', 'Характеристика'], ['parent', 'Входит в'], ['file', 'Файл расчёта'], ['actw', 'Актуальность'], ['cm', 'Комментарии'], ['log', 'История']];
export const COLUMNS: Array<[Field, string]> = [['main', 'Тег'], ['code', 'Тег компании'], ['name', 'Наименование'], ['brand', 'Марка'], ['type', 'Тип'], ['parent', 'Входит в'], ['spec', 'Характеристика'], ['stw', 'Состояние'], ['actw', 'Актуальность'], ['old', 'Старый код']];
/** В проекте без тега компании его столбца нет */
export const columnsOf = (m: TagModel): Array<[Field, string]> => (m.solo ? COLUMNS.filter((c) => c[0] !== 'code') : COLUMNS);

export interface SavedView { name: string; filter: Filter; how: How; paint: Paint; size: Size; look: Look }
/** Личное: едет за сотрудником на любой компьютер */
export interface TagPrefs { how: How; paint: Paint; size: Size; look: Look; overview: boolean; views: SavedView[]; exportCols: Field[] }
export const PREFS: TagPrefs = { how: 'unit', paint: 'state', size: 1, look: LOOK, overview: true, views: [], exportCols: ['main', 'code', 'name', 'brand', 'spec', 'stw'] };
const has = <T,>(list: readonly T[], v: unknown): v is T => list.includes(v as T);
export function readPrefs(raw: any): TagPrefs {
  const p = raw && typeof raw === 'object' ? raw : {}, l = p.look && typeof p.look === 'object' ? p.look : {}, pick = (v: unknown, all: Array<[string, string]>) => (Array.isArray(v) ? v.filter((x) => all.some((a) => a[0] === x)) : null);
  const line = (v: unknown, all: Array<[Field, string]>, other: Field) => (all.some((a) => a[0] === v) ? v as Field : other), cols = pick(l.cols, COLUMNS), out = pick(p.exportCols, COLUMNS);
  return {
    how: has(HOWS.map((h) => h[0]), p.how) ? p.how : PREFS.how, paint: has(['state', 'act', 'dom'] as const, p.paint) ? p.paint : PREFS.paint, size: has([0, 1, 2] as const, p.size) ? p.size : PREFS.size,
    overview: p.overview !== false, views: Array.isArray(p.views) ? p.views.filter((v: any) => v?.name && Array.isArray(v?.filter?.conds)).slice(0, 50) : [], exportCols: out?.length ? out as Field[] : PREFS.exportCols,
    look: {
      tag: has(['full', 'unit', 'short'] as const, l.tag) ? l.tag : LOOK.tag, t2: line(l.t2, PART_LINES, LOOK.t2), t3: line(l.t3, PART_LINES, LOOK.t3), u2: line(l.u2, UNIT_LINES, LOOK.u2), u3: line(l.u3, UNIT_LINES, LOOK.u3),
      card: pick(l.card, CARD_FIELDS) ?? LOOK.card, cols: cols?.length ? cols as Field[] : LOOK.cols,
    },
  };
}
