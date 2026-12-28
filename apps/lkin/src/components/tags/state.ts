/** Состояние окна «Тегов» и всё, что с ним делают кнопки. Данные тегов живут в store/projectTags. */
import { createContext, useContext } from 'react';
import { unitOf } from '../../../shared/tags/classes';
import type { TagAction } from '../../../shared/tags/actions';
import type { TagModel } from '../../../shared/tags/model';
import type { TagRow } from '../../../shared/tags/types';
import type { BoardState } from '../../store/projectTags';
import { NO_FILTER, one, spread, type Part, type Scope } from './filter';
import type { Layout } from './layout';
import type { TagPrefs } from './look';
import type { Sections } from './sections';

/** Диалог поверх поля */
export type Panel = '' | 'export' | 'match' | 'check' | 'retag' | 'log' | 'load' | 'settings';
export type Popup = '' | 'filter' | 'how' | 'view' | 'more';
type Step = Pick<Scope, 'filter' | 'query' | 'only' | 'hidden'>;
export interface ViewState extends Scope {
  /** Прежние отборы: «Шаг назад» */
  past: Step[];
  open: Record<string, boolean>;
  wide: Record<string, boolean>;
  /** Открытая карточка и то, что в ней раскрыто */
  card: string;
  tab: '' | 'cm' | 'log';
  /** Правка номера */
  rename: string;
  /** Взятые теги */
  hand: string[];
  menu: { x: number; y: number } | null;
  compare: string[];
  popup: Popup;
  panel: Panel;
  retag: string[];
  note: string;
}
export const START: ViewState = {
  filter: NO_FILTER, query: '', only: null, hidden: null, section: -1, inside: true, past: [], open: {}, wide: {}, card: '', tab: '', rename: '', hand: [], menu: null,
  compare: [], popup: '', panel: '', retag: [], note: '',
};
/** Любой новый отбор закрывает то, что висело над полем */
const CALM = { card: '', rename: '', menu: null, hand: [] as string[], note: '' };
export const calm = (o: Partial<ViewState>): Partial<ViewState> => ({ ...CALM, ...o });
export const CLEAR: Partial<ViewState> = { filter: NO_FILTER, query: '', only: null, hidden: null, section: -1, inside: true, past: [] };
const step = (s: ViewState): Step[] => [...s.past, { filter: s.filter, query: s.query, only: s.only, hidden: s.hidden }].slice(-30);

export type Patch = Partial<ViewState> | ((s: ViewState) => Partial<ViewState>);
export interface TagScreen {
  projectId: string;
  board: BoardState;
  m: TagModel;
  sections: Sections;
  s: ViewState;
  set: (p: Patch) => void;
  prefs: TagPrefs;
  setPrefs: (p: Partial<TagPrefs>) => void;
  /** Показанные теги */
  rows: TagRow[];
  /** Показанные до условий */
  base: TagRow[];
  layout: Layout;
  /** Показано не всё */
  partial: boolean;
  busy: boolean;
  /** Записать действие; false — отказ, он уже показан человеку */
  run: (a: TagAction) => Promise<boolean>;
  toEquipment: (r: TagRow) => void;
  /** Показать тег на поле, что бы ни было отобрано */
  goTo: (r: TagRow) => void;
  scrollTop: () => void;
  toggleUnit: (r: TagRow, unit: string, keepOthers?: boolean) => void;
}
export const TagContext = createContext<TagScreen | null>(null);
export const useTags = (): TagScreen => useContext(TagContext)!;

export const isolate = (m: TagModel, part: Part) => (s: ViewState): Partial<ViewState> => {
  if (!part.units.size && !part.ids.size) return {};
  const units = [...new Set([...part.ids].map((id) => unitOf(m.byId.get(id)?.code ?? '')))].filter(Boolean);
  return calm({ past: step(s), only: part, hidden: null, filter: NO_FILTER, query: '', popup: '', open: units.length && units.length < 4 ? { ...s.open, ...Object.fromEntries(units.map((u) => [u, true])) } : s.open });
};
export const hide = (m: TagModel, ids: string[]) => (s: ViewState): Partial<ViewState> => {
  const p = spread(m, ids);
  return calm({ past: step(s), hidden: { units: new Set([...(s.hidden?.units ?? []), ...p.units]), ids: new Set([...(s.hidden?.ids ?? []), ...p.ids]) } });
};
export const back = (s: ViewState): Partial<ViewState> => (s.past.length ? calm({ ...s.past[s.past.length - 1], past: s.past.slice(0, -1) }) : {});
export const MAX_COMPARE = 6;
export const compare = (m: TagModel, ids: string[]) => (s: ViewState): Partial<ViewState> => {
  const all = [...new Set([...s.compare, ...m.objects(ids).map((r) => r.id)])];
  return calm({ compare: all.slice(0, MAX_COMPARE), note: all.length > MAX_COMPARE ? `Сравнить можно не больше ${MAX_COMPARE}` : '' });
};
export const showOne = (r: TagRow): Partial<ViewState> => ({ ...CLEAR, filter: r.state === 'void' ? one('state', 'void') : NO_FILTER });
