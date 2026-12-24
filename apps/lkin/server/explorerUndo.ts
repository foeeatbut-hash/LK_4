/**
 * Отмена действий Проводника: Ctrl+Z для создания, переименования, переноса и
 * удаления в корзину.
 *
 * Стек у каждого сотрудника свой и живёт в памяти процесса: «в пределах окна»
 * значит «пока работаешь», а не «навсегда». После перезапуска сервера отменять
 * нечего, и это честнее, чем откатывать вслепую то, что с тех пор менял кто-то
 * другой. Запись хранит готовую обратную команду, а не снимок: откат — такое
 * же обычное действие и проходит все те же проверки прав.
 */
import type { WindowsFilesRequest } from '../filesystem/contracts.js';

export interface UndoRecord {
  id: string;
  label: string;
  at: string;
  /** Действие с файлами этого компьютера: отменить его может только окно на нём же */
  local?: boolean;
  /** Одно действие человека над многими файлами: отменяется целиком, а не по одному */
  group?: string;
  /** Что выполнить, чтобы отменить */
  inverse: WindowsFilesRequest;
  /** Что выполнить, чтобы вернуть отменённое */
  forward: WindowsFilesRequest;
}

/** Столько действий человека помним; действие над тысячей файлов — одно */
const LIMIT = 30, MAX_RECORDS = 20_000;
const stacks = new Map<string, { undo: UndoRecord[]; redo: UndoRecord[] }>();
let counter = 0;

const stackOf = (userId: string) => {
  let s = stacks.get(userId);
  if (!s) { s = { undo: [], redo: [] }; stacks.set(userId, s); }
  return s;
};

const steps = (list: UndoRecord[]) => list.reduce((count, record, index) => count + (record.group && record.group === list[index - 1]?.group ? 0 : 1), 0);

/** Последняя выданная запись: всё, что появилось после неё, создано текущим запросом */
export const undoMark = (): number => counter;
export function groupUndo(userId: string, since: number, group: unknown): void {
  if (typeof group !== 'string' || !group || group.length > 100) return;
  for (const record of stackOf(userId).undo) if (!record.group && Number(record.id.slice(1)) > since) record.group = group;
}
/** Следующая запись — часть того же действия? */
export function sameStep(userId: string, kind: 'undo' | 'redo', record: UndoRecord): boolean {
  const list = kind === 'undo' ? stackOf(userId).undo : stackOf(userId).redo;
  return !!record.group && list[list.length - 1]?.group === record.group;
}

export function rememberUndo(userId: string, label: string, forward: WindowsFilesRequest, inverse: WindowsFilesRequest, local = false): void {
  const s = stackOf(userId);
  s.undo.push({ id: `u${++counter}`, label, at: new Date().toISOString(), forward, inverse, ...(local ? { local } : {}) });
  while (s.undo.length > MAX_RECORDS || steps(s.undo) > LIMIT) s.undo.shift();
  // Новое действие обрывает «повтор»: вернуть можно только то, что отменили последним
  s.redo = [];
}

export function takeUndo(userId: string, kind: 'undo' | 'redo'): UndoRecord | null {
  const s = stackOf(userId);
  return (kind === 'undo' ? s.undo : s.redo).pop() || null;
}

/** После успешной отмены запись переезжает в «повтор», и наоборот */
export function moveUndo(userId: string, kind: 'undo' | 'redo', record: UndoRecord): void {
  const s = stackOf(userId);
  (kind === 'undo' ? s.redo : s.undo).push(record);
}

/** Название действия: у пачки — глагол и число, а не имя последнего файла */
export const stepLabel = (record: UndoRecord, count: number): string => count > 1 ? `${record.label.split(' «')[0]} (объектов: ${count})` : record.label;
function label(list: UndoRecord[]) {
  const last = list[list.length - 1];
  if (!last) return null;
  let count = 1;
  while (last.group && list[list.length - 1 - count]?.group === last.group) count++;
  return { id: last.id, label: stepLabel(last, count), at: last.at };
}
export function undoStateOf(userId: string) {
  const s = stackOf(userId);
  return { undo: label(s.undo), redo: label(s.redo) };
}

/** Для проверок */
export function resetUndo(): void { stacks.clear(); }
