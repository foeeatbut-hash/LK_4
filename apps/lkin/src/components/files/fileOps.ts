/**
 * Буфер обмена файлов и слова для вопросов. Сами действия выполняет сервер
 * (useExplorerOperations): он же проверяет, что под именем лежит тот же файл,
 * который человек видел, поэтому содержимое заранее не читается.
 */
import type { BridgeRequest } from './createEntry';
import { isProgramRoot, type WindowsFileEntry, type WindowsFileRef } from '../../lib/windowsFiles';

export interface ClipItem {
  ref: WindowsFileRef; name: string; kind: WindowsFileEntry['kind'];
  /** Номер строки: под тем же именем мог оказаться уже другой файл */
  itemId?: string;
}
export interface Clip { items: ClipItem[]; cut: boolean }

export const entryRef = (entry: WindowsFileEntry, rootId: string): WindowsFileRef =>
  ({ rootId: entry.rootId || rootId, relativePath: entry.relativePath, ...(entry.draftId ? { draftId: entry.draftId } : {}) });

/** Номер файла, если он уже известен: у медленной сети строка сначала приходит без него. */
export const entryItemId = (entry: WindowsFileEntry): { itemId?: string } =>
  entry.detailsPending || !entry.fileId || entry.fileId.startsWith('path:') ? {} : { itemId: entry.fileId };

export const clipItem = (entry: WindowsFileEntry, rootId: string): ClipItem =>
  ({ ref: entryRef(entry, rootId), name: entry.name, kind: entry.kind, ...entryItemId(entry) });

// Буфер один на все окна Проводника: вырезать в одном окне и вставить в другом —
// обычное дело, и состояние компонента для этого не годится
let current: Clip | null = null;
const listeners = new Set<() => void>();
export const getClip = () => current;
export const subscribeClip = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export function setClip(next: Clip | null) { current = next?.items.length ? next : null; listeners.forEach((listener) => listener()); }

export const makeClip = (entries: WindowsFileEntry[], rootId: string, cut: boolean): Clip => ({ items: entries.map((entry) => clipItem(entry, rootId)), cut });

export interface OpFailure { name: string; message: string }
export interface OpResult { done: number; failed: OpFailure[] }

/**
 * Простая вставка без вопросов — рабочему столу: занятое имя получает номер, чужое не затирается.
 * В окне Проводника та же вставка идёт с выбором «заменить» и остановкой (useExplorerOperations).
 */
export async function pasteClip(request: BridgeRequest, clip: Clip, parent: WindowsFileRef, existing: Iterable<string>): Promise<OpResult> {
  const taken = new Set(existing), result: OpResult = { done: 0, failed: [] };
  for (const { ref, name, itemId } of clip.items) {
    if (clip.cut && ref.rootId === parent.rootId && ref.relativePath.split('/').slice(0, -1).join('/') === parent.relativePath) { result.done++; continue; }
    const free = !clip.cut && taken.has(name) ? copyName(name, taken) : name;
    const answer = await request({ action: clip.cut ? 'move' : 'copy', ref, parent, name: free, ...(itemId ? { itemId } : {}) });
    if ('error' in answer) result.failed.push({ name, message: answer.error.message }); else { result.done++; taken.add(free); }
  }
  return result;
}

/** «Отчёт.docx» → «Отчёт - копия.docx» → «Отчёт - копия (2).docx», как в Windows. */
export function copyName(name: string, taken: ReadonlySet<string>): string {
  const dot = name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const extension = dot > 0 ? name.slice(dot) : '';
  const used = new Set([...taken].map((item) => item.toLocaleLowerCase('ru')));
  let candidate = `${stem} - копия${extension}`;
  for (let index = 2; used.has(candidate.toLocaleLowerCase('ru')); index++) candidate = `${stem} - копия (${index})${extension}`;
  return candidate;
}

/** Файлы компьютера уходят в корзину Windows, файлы программы — в её корзину на 30 дней. */
export function trashQuestion(entries: WindowsFileEntry[], rootId = ''): string {
  const program = entries.filter((entry) => isProgramRoot(entry.rootId || rootId)).length;
  const what = entries.length === 1 ? `«${entries[0].name}»` : `выбранное (${entries.length})`;
  if (program === entries.length) return `Переместить ${what} в корзину программы? Она хранится 30 дней.`;
  return `Переместить ${what} в корзину Windows?`;
}
