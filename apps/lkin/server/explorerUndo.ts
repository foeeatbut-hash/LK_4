/**
 * Отмена действий Проводника на сервере: Ctrl+Z для переименования, переноса и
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
  /** Что выполнить, чтобы отменить */
  inverse: WindowsFilesRequest;
  /** Что выполнить, чтобы вернуть отменённое */
  forward: WindowsFilesRequest;
}

const LIMIT = 30;
const stacks = new Map<string, { undo: UndoRecord[]; redo: UndoRecord[] }>();
let counter = 0;

const stackOf = (userId: string) => {
  let s = stacks.get(userId);
  if (!s) { s = { undo: [], redo: [] }; stacks.set(userId, s); }
  return s;
};

export function rememberUndo(userId: string, label: string, forward: WindowsFilesRequest, inverse: WindowsFilesRequest, local = false): void {
  const s = stackOf(userId);
  s.undo.push({ id: `u${++counter}`, label, at: new Date().toISOString(), forward, inverse, ...(local ? { local } : {}) });
  if (s.undo.length > LIMIT) s.undo.shift();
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

const label = (r: UndoRecord | undefined) => r ? { id: r.id, label: r.label, at: r.at } : null;
export function undoStateOf(userId: string) {
  const s = stackOf(userId);
  return { undo: label(s.undo[s.undo.length - 1]), redo: label(s.redo[s.redo.length - 1]) };
}

/** Для проверок */
export function resetUndo(): void { stacks.clear(); }
