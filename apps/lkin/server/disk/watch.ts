/**
 * Изменения, сделанные мимо программы: в проводнике Windows, в Excel, соседом в
 * сетевой папке. Открытая папка перечитывается сама.
 *
 * Наблюдение идёт только за папками, которые сейчас показаны. Сеть не всегда
 * присылает события, поэтому за сетевой папкой ещё и поглядываем раз в 15 секунд.
 */
import { promises as fs, watch as fsWatch, type FSWatcher } from 'node:fs';
import type { WindowsFileRef, WindowsFilesChanged } from '../../filesystem/contracts.js';
import { forgetNames } from './list.js';
import { locateRef } from './resolve.js';

const LIMIT = 96, QUIET_MS = 100, BUSY_MS = 1000, POLL_MS = 15_000;
interface Watched { path: string; refs: Map<string, { ref: WindowsFileRef; count: number }>; watcher: FSWatcher | null; timer?: NodeJS.Timeout; more?: boolean; quiet?: number; poll?: NodeJS.Timeout; seen: number; used: number }
const watched = new Map<string, Watched>();
const keyOf = (dir: string) => process.platform === 'win32' ? dir.toLowerCase() : dir;
const refKey = (ref: WindowsFileRef) => `${ref.rootId}/${ref.relativePath}`;

let emit: (change: WindowsFilesChanged) => void = () => undefined;
/** Кому сказать об изменении: только окнам на этом же компьютере (server.ts). Чужой компьютер этих папок не видит. */
export const setDiskEmitter = (send: (change: WindowsFilesChanged) => void): void => { emit = send; };
export const announceDisk = (change: WindowsFilesChanged): void => { try { emit(change); } catch { /* окно закрылось */ } };

/**
 * Первое изменение видно сразу, пачка следом — одним событием. Пока изменения не
 * кончаются (копируется большой файл), паузы растут до секунды: окну незачем
 * перечитывать папку десять раз в секунду.
 */
function changed(item: Watched) {
  if (item.timer) { item.more = true; return; }
  forgetNames();
  for (const { ref } of item.refs.values()) announceDisk({ rootId: ref.rootId, relativePath: ref.relativePath, rescan: true });
  const quiet = item.quiet || QUIET_MS;
  item.timer = setTimeout(() => {
    item.timer = undefined;
    if (!item.more) { item.quiet = QUIET_MS; return; }
    item.more = false; item.quiet = Math.min(quiet * 2, BUSY_MS); changed(item);
  }, quiet);
  item.timer.unref();
}
function start(item: Watched, network: boolean) {
  try {
    item.watcher = fsWatch(item.path, { persistent: false }, () => changed(item));
    // Папку удалили или пропала сеть: сказать окну и перейти на опрос
    item.watcher.on('error', () => { item.watcher?.close(); item.watcher = null; changed(item); poll(item); });
  } catch { item.watcher = null; }
  if (network || !item.watcher) poll(item);
}
function poll(item: Watched) {
  if (item.poll) return;
  let busy = false;
  item.poll = setInterval(() => {
    if (busy) return; // мёртвая сеть отвечает минутами: вторая проверка заняла бы ещё один поток
    busy = true;
    void fs.stat(item.path).then((stat) => stat.mtimeMs, () => -1).then((at) => { busy = false; if (item.seen && at !== item.seen) changed(item); item.seen = at; });
  }, POLL_MS);
  item.poll.unref();
}
function close(key: string) {
  const item = watched.get(key);
  if (!item) return;
  watched.delete(key); item.watcher?.close(); clearTimeout(item.timer); clearInterval(item.poll);
}

export async function watchDisk(ref: WindowsFileRef): Promise<void> {
  const at = await locateRef(ref), key = keyOf(at.path);
  if (!(await fs.stat(at.path)).isDirectory()) return;
  let item = watched.get(key);
  if (!item) { item = { path: at.path, refs: new Map(), watcher: null, seen: 0, used: 0 }; watched.set(key, item); start(item, at.root.network); }
  item.used = Date.now();
  const known = item.refs.get(refKey(ref));
  if (known) known.count++; else item.refs.set(refKey(ref), { ref: { rootId: ref.rootId, relativePath: ref.relativePath }, count: 1 });
  // Закрытая страница не всегда успевает отписаться: лишнее вытесняется самым старым
  while (watched.size > LIMIT) close([...watched].sort((a, b) => a[1].used - b[1].used)[0][0]);
}
export async function unwatchDisk(ref: WindowsFileRef): Promise<void> {
  for (const [key, item] of watched) {
    const known = item.refs.get(refKey(ref));
    if (!known) continue;
    if (--known.count <= 0) item.refs.delete(refKey(ref));
    if (!item.refs.size) close(key);
  }
}

/** Открытое наблюдение не даёт Windows переименовать или удалить папку: перед действием оно снимается и возвращается, если папка осталась. */
export function releaseUnder(dir: string): void {
  const base = keyOf(dir), sep = process.platform === 'win32' ? '\\' : '/';
  for (const [key, item] of watched) {
    if (key !== base && !key.startsWith(base.endsWith(sep) ? base : base + sep)) continue;
    item.watcher?.close(); item.watcher = null;
    const again = setTimeout(() => { if (watched.get(key) === item && !item.watcher) void fs.stat(item.path).then(() => start(item, !!item.poll), () => { changed(item); setTimeout(() => close(key), 1000).unref(); }); }, 1500);
    again.unref();
  }
}
export const closeWatches = (): void => { for (const key of [...watched.keys()]) close(key); };
