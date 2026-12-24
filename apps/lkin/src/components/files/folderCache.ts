import { windowsFilesRequest, type WindowsFileEntry, type WindowsFileRef, type WindowsRoot } from '../../lib/windowsFiles';

/**
 * Память списков: в папку, где уже были, возвращаются мгновенно, а свежий
 * список догоняет её тихо. Действия над файлами память не обманывает: сервер
 * сверяет номер файла, и по устаревшей строке ничего не сделает.
 */
export type FolderListing = { root?: WindowsRoot; entries: WindowsFileEntry[]; nextOffset: number | null; truncated: boolean; unreadableCount?: number; folderId?: string | null; access?: { folders: boolean; files: boolean; reason: string };
  /** Чей это список: сразу после перехода в состоянии ещё лежит прежняя папка */
  key?: string };

/** Первая страница — чтобы экран заполнился сразу, остальное читается крупно и в стороне */
export const FIRST_PAGE = 300, NEXT_PAGE = 5000;
const LIMIT = 40, AHEAD_MS = 4000;

/** Папка как ключ: пока он тот же, обновление тихое, когда другой — список другой. */
export const folderKey = (ref: WindowsFileRef | null) => ref ? `${ref.rootId}\u0000${ref.relativePath}\u0000${ref.draftId || ''}` : '';

const listings = new Map<string, { listing: FolderListing; scroll: number }>();
const ahead = new Map<string, Promise<FolderListing>>();
let owner = '';
/** Сменился человек — память прежнего ему не видна */
export function claimCache(user: string): void { if (user === owner) return; owner = user; listings.clear(); ahead.clear(); }

export const remembered = (key: string) => listings.get(key)?.listing ?? null;
export const rememberedScroll = (key: string) => listings.get(key)?.scroll ?? 0;
export function remember(key: string, listing: FolderListing): void {
  const scroll = rememberedScroll(key);
  listings.delete(key); listings.set(key, { listing, scroll });
  while (listings.size > LIMIT) listings.delete(listings.keys().next().value!);
}
export function rememberScroll(key: string, scroll: number): void { const item = listings.get(key); if (item) item.scroll = scroll; }
export const forget = (key: string): void => { listings.delete(key); };

export async function readPage(ref: WindowsFileRef, offset: number, limit: number): Promise<FolderListing> {
  const answer = await windowsFilesRequest<FolderListing>({ action: 'list', ref, offset, limit });
  if ('error' in answer) throw new Error(answer.error.message);
  return { ...answer.data, key: folderKey(ref) };
}
/** Первая страница; если её уже читают заранее, второй раз не спрашиваем */
export function firstPage(ref: WindowsFileRef): Promise<FolderListing> {
  const key = folderKey(ref), running = ahead.get(key);
  if (running) { ahead.delete(key); return running; }
  return readPage(ref, 0, FIRST_PAGE);
}
/** На папку нажали: пока человек делает второй щелчок, список уже едет. */
export function readAhead(ref: WindowsFileRef): void {
  const key = folderKey(ref);
  if (listings.has(key) || ahead.has(key)) return;
  const page = readPage(ref, 0, FIRST_PAGE);
  page.catch(() => undefined);
  ahead.set(key, page);
  setTimeout(() => { if (ahead.get(key) === page) ahead.delete(key); }, AHEAD_MS);
}

export const joinPages = (one: FolderListing, two: FolderListing): FolderListing => ({
  ...two, key: one.key, access: one.access, root: one.root ?? two.root, folderId: one.folderId ?? two.folderId, entries: one.entries.concat(two.entries), unreadableCount: (one.unreadableCount || 0) + (two.unreadableCount || 0),
});

const same = (a: WindowsFileEntry, b: WindowsFileEntry) => { const x = a as any, y = b as any; const keys = Object.keys(y); return keys.length === Object.keys(x).length && keys.every((key) => x[key] === y[key] || (typeof y[key] === 'object' && JSON.stringify(x[key]) === JSON.stringify(y[key]))); };
/** Прежние объекты для неизменившихся файлов: перерисуются только те строки, где правда что-то новое. */
export function keepSame(before: FolderListing | null, after: FolderListing): FolderListing {
  if (!before || before.key !== after.key) return after;
  const old = new Map(before.entries.map((entry) => [entry.relativePath, entry]));
  let moved = before.entries.length !== after.entries.length;
  const entries = after.entries.map((entry, index) => {
    const known = old.get(entry.relativePath), kept = known && same(known, entry) ? known : entry;
    if (kept !== before.entries[index]) moved = true;
    return kept;
  });
  return { ...after, entries: moved ? entries : before.entries };
}
