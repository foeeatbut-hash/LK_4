/** Чем обмениваются окно «Тегов» и сервер. Пустое в строке не едет: в проекте бывает десять тысяч тегов. */
import type { TagSettings } from './settings.js';
import type { TagRow } from './types.js';

const EMPTY: TagRow = {
  id: '', version: 1, pos: '', code: '', state: 'draft', proj: '', origin: '', ruleKind: '', rulePrefix: '', ruleNumber: 0, order: 0, question: '', questionTo: '',
  kept: '', issued: false, old: '', act: 'none', comments: 0, name: '', brand: '', spec: '', nick: '', file: '', kind: '', brought: '',
};
export type WireRow = Partial<TagRow> & { id: string };
export const packRow = (r: TagRow): WireRow => Object.fromEntries(Object.entries(r).filter(([k, v]) => k === 'id' || v !== EMPTY[k as keyof TagRow])) as WireRow;
export const unpackRow = (r: WireRow): TagRow => ({ ...EMPTY, ...r });

export interface TagBoard {
  rows: WireRow[];
  settings: TagSettings;
  /** Версия настроек: её же присылают обратно при сохранении */
  version: number;
  prefix: string;
  /** Сколько установок вернёт отмена последнего пересчёта */
  undo: number;
  /** Позиций, которым тег обещали дать позже */
  waiting: number;
  canEdit: boolean;
  canRules: boolean;
}
/** Ответ на действие: только то, что изменилось */
export interface TagReply {
  /** Файл «Осталось исправить», base64: строки, которые не загрузились */
  restFile?: string;
  restCount?: number; changed: WireRow[]; removed: string[]; note: string; undo: number; version: number; settings?: TagSettings }
export interface TagLogLine { id: string; at: string; who: string; tagId: string; tag: string; what: string }
export interface TagComment { id: string; text: string; act: string; by: string; at: string; mine: boolean }
/** Событие «теги проекта изменились»; `by` — номер действия: своё окно его уже показало */
export interface TagsChanged { projectId: string; by?: string }
