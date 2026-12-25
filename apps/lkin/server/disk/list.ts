/** Содержимое папок компьютера: список страницами, строка файла, подпапки для дерева. */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { promises as fs, type BigIntStats, type Dirent } from 'node:fs';
import path from 'node:path';
import type { WindowsFileEntry, WindowsFileRef, WindowsFolderNode } from '../../filesystem/contracts.js';
import { DiskError, asDiskError } from './errors.js';
import { hiddenHost } from './native/hiddenSource.js';
import { baseRel, joinRel, validName } from './names.js';
import { locateRef, type Located } from './resolve.js';

const PAGE_MAX = 5000;
const NAMES_MAX = 200_000;
const PARALLEL = 32;
/** Сколько ждать сведений о файлах сетевой папки: имена видны сразу, размеры и даты догоняют. */
const DETAILS_MS = 1500;
/** Незаконченная копия: пока файл едет, в списке его нет. */
export const PARTIAL = /^\.lkin-[0-9a-f-]{36}\.part$/u;
const ALWAYS_HIDDEN = new Set(['desktop.ini', 'thumbs.db', '$recycle.bin', 'system volume information']);
const collator = new Intl.Collator('ru', { numeric: true, sensitivity: 'base' });

export const identityOf = (stat: BigIntStats, filename: string): string =>
  createHash('sha256').update(stat.ino ? `${stat.dev}:${stat.ino}` : `path:${filename.toLowerCase()}`).digest('hex').slice(0, 40);

export async function eachLimit<T>(items: T[], limit: number, work: (item: T, index: number) => Promise<void>): Promise<void> {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => { while (next < items.length) { const index = next++; await work(items[index], index); } }));
}

let warm = false;
/**
 * Скрытые имена одной папки. В Windows это признак файла, по имени его не узнать.
 * Спрашиваем постоянного помощника: он отвечает за миллисекунды. Пока он только
 * поднимается или запрещён политикой, отвечает встроенная команда.
 */
export async function hiddenNames(folder: string): Promise<Set<string>> {
  if (process.platform !== 'win32') return new Set();
  const lower = (names: string[]) => new Set(names.filter(Boolean).map((name) => name.toLowerCase()));
  const asked = hiddenHost.call('hidden', { folder }).then((names) => lower(Array.isArray(names) ? names : []));
  if (warm) { const answer = await asked.catch(() => null); if (answer) return answer; warm = false; }
  else asked.then(() => { warm = true; }, () => undefined);
  const names = await new Promise<string>((resolve) => {
    // Путь едет переменной среды: он не часть команды, и знаки «&» или «%» в имени папки ничего не запустят. /u — ответ в UTF-16
    execFile('cmd.exe', ['/u', '/d', '/v:off', '/s', '/c', '"dir /a:h /b "%LKIN_DIR%""'], { env: { ...process.env, LKIN_DIR: folder }, windowsHide: true, windowsVerbatimArguments: true, timeout: 3000, maxBuffer: 16 * 1024 * 1024, encoding: 'buffer' },
      (_error, out) => resolve(Buffer.from(out || '').toString('utf16le')));
  });
  return lower(names.split(/\r?\n/u));
}
export const isHidden = (name: string, hidden: Set<string>) => hidden.has(name.toLowerCase()) || ALWAYS_HIDDEN.has(name.toLowerCase()) || name.startsWith('~$') || (process.platform !== 'win32' && name.startsWith('.'));

export const kindOf = (item: Dirent | BigIntStats): WindowsFileEntry['kind'] => item.isSymbolicLink() ? 'link' : item.isDirectory() ? 'directory' : item.isFile() ? 'file' : 'other';

export async function describe(rootId: string, relativePath: string, filename: string, hidden: boolean): Promise<WindowsFileEntry> {
  const own = await fs.lstat(filename, { bigint: true });
  // Ссылка на папку ведёт себя как папка: так её показывает и Windows. Битая остаётся ссылкой
  const stat = own.isSymbolicLink() ? await fs.stat(filename, { bigint: true }).catch(() => own) : own;
  const kind = kindOf(stat);
  return {
    name: baseRel(relativePath) || path.basename(filename), relativePath, rootId, storage: 'windows', kind, linked: own.isSymbolicLink(), hidden,
    fileId: identityOf(own, filename), size: kind === 'file' ? Number(stat.size) : 0, modifiedAt: stat.mtime.toISOString(), createdAt: stat.birthtime.toISOString(),
  };
}

export async function diskEntry(ref: WindowsFileRef, at?: Located): Promise<WindowsFileEntry> {
  const found = at || await locateRef(ref);
  try {
    const entry = await describe(found.root.id, found.relativePath, found.path, isHidden(found.name, new Set()));
    return { ...entry, name: found.name };
  } catch (cause) { throw asDiskError(cause); }
}

/** Незаконченная копия осталась от внезапно выключенного компьютера: через трое суток её уже никто не допишет. */
async function sweepPartial(filename: string): Promise<void> {
  try { if (Date.now() - (await fs.lstat(filename)).mtimeMs > 3 * 86_400_000) await fs.rm(filename, { recursive: true, force: true }); } catch { /* уборка не мешает работе с папкой */ }
}

interface Names { at: number; items: Dirent[]; hidden: Promise<Set<string>>; skipped: number; truncated: boolean }
const cache = new Map<string, Names>();
async function readNames(folder: string, fresh: boolean): Promise<Names> {
  const hit = cache.get(folder);
  // Страницы одного списка обязаны резаться по одному порядку имён, иначе файл попадёт в две страницы или ни в одну
  if (hit && !fresh && Date.now() - hit.at < 60_000) return hit;
  const items: Dirent[] = []; let skipped = 0, truncated = false;
  const directory = await fs.opendir(folder, { bufferSize: 256 });
  for await (const item of directory) {
    if (PARTIAL.test(item.name)) { void sweepPartial(path.join(folder, item.name)); continue; }
    if (!validName(item.name)) { skipped++; continue; }
    if (items.length >= NAMES_MAX) { truncated = true; break; }
    items.push(item);
  }
  items.sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || collator.compare(a.name, b.name));
  const names = { at: Date.now(), items, hidden: hiddenNames(folder), skipped, truncated };
  cache.delete(folder); cache.set(folder, names);
  if (cache.size > 12) cache.delete(cache.keys().next().value!);
  return names;
}
export const forgetNames = (): void => cache.clear();

/** Чего нельзя в этой папке. Windows называет отказ только при записи, поэтому заранее гасим лишь очевидное. */
const accessOf = () => ({ folders: true, files: true, reason: '' });

export async function listDisk(ref: WindowsFileRef, rawOffset: unknown, rawLimit: unknown, late: (entries: WindowsFileEntry[]) => void) {
  const at = await locateRef(ref);
  const offset = Math.max(0, Math.trunc(Number(rawOffset)) || 0), limit = Math.max(1, Math.min(PAGE_MAX, Math.trunc(Number(rawLimit)) || 500));
  try {
    if (!(await fs.stat(at.path)).isDirectory()) throw new DiskError('ENOTDIR', 'Это файл, а не папка.');
    const names = await readNames(at.path, offset === 0);
    const page = names.items.slice(offset, offset + limit);
    const rows: Array<WindowsFileEntry | null> = page.map(() => null);
    const hidden = await names.hidden;
    let unreadable = offset === 0 ? names.skipped : 0;
    let answered = false; const overdue: WindowsFileEntry[] = [];
    const work = eachLimit(page, PARALLEL, async (item, index) => {
      const relativePath = joinRel(at.relativePath, item.name), filename = path.join(at.path, item.name);
      const plain = (pending: boolean): WindowsFileEntry => ({ name: item.name, relativePath, rootId: at.root.id, storage: 'windows', kind: kindOf(item), linked: item.isSymbolicLink(), hidden: isHidden(item.name, hidden), fileId: `path:${relativePath}`, size: 0, modifiedAt: '', ...(pending ? { detailsPending: true } : {}) });
      let row: WindowsFileEntry | null;
      try { row = await describe(at.root.id, relativePath, filename, isHidden(item.name, hidden)); }
      // Файл без прав на чтение свойств всё равно есть в папке: показываем имя
      catch (cause: any) { row = cause?.code === 'ENOENT' ? null : plain(false); if (row && !answered) unreadable++; }
      if (answered) { if (row) overdue.push(row); if (overdue.length >= 200) late(overdue.splice(0)); } else rows[index] = row;
      if (!row) page[index] = null as never;
    });
    if (at.root.network) {
      let timer: NodeJS.Timeout | undefined;
      await Promise.race([work, new Promise<void>((resolve) => { timer = setTimeout(resolve, DETAILS_MS); })]);
      clearTimeout(timer);
      answered = true;
      page.forEach((item, index) => { if (item && !rows[index]) rows[index] = { name: item.name, relativePath: joinRel(at.relativePath, item.name), rootId: at.root.id, storage: 'windows', kind: kindOf(item), linked: item.isSymbolicLink(), hidden: isHidden(item.name, hidden), fileId: `path:${joinRel(at.relativePath, item.name)}`, size: 0, modifiedAt: '', detailsPending: true }; });
      void work.then(() => { if (overdue.length) late(overdue); }).catch(() => undefined);
    } else await work;
    const more = offset + limit < names.items.length;
    return {
      root: { id: at.root.id, name: at.root.name, kind: at.root.kind, available: true, network: at.root.network }, relativePath: at.relativePath,
      entries: rows.filter((row): row is WindowsFileEntry => !!row), nextOffset: more ? offset + limit : null, truncated: names.truncated, unreadableCount: unreadable,
      folderId: null, ...(offset ? {} : { access: accessOf() }),
    };
  } catch (cause) { throw asDiskError(cause); }
}

/** Подпапки для дерева. Скрытых в дереве нет, как и в Windows. */
export async function diskChildren(ref: WindowsFileRef, peek: boolean): Promise<{ folders: WindowsFolderNode[]; truncated: boolean }> {
  const at = await locateRef(ref);
  try {
    const names = await readNames(at.path, true);
    const hidden = await names.hidden;
    const items = names.items.filter((item) => (item.isDirectory() || item.isSymbolicLink()) && !isHidden(item.name, hidden)).slice(0, 5000);
    const folders: Array<WindowsFolderNode | null> = items.map(() => null);
    await eachLimit(items, PARALLEL, async (item, index) => {
      const filename = path.join(at.path, item.name);
      if (item.isSymbolicLink() && !(await fs.stat(filename).then((stat) => stat.isDirectory(), () => false))) return;
      folders[index] = { name: item.name, relativePath: joinRel(at.relativePath, item.name), storage: 'windows', ...(peek ? { hasChildren: at.root.network ? true : await hasFolders(filename) } : {}) };
    });
    return { folders: folders.filter((x): x is WindowsFolderNode => !!x), truncated: names.items.length > NAMES_MAX };
  } catch (cause) { throw asDiskError(cause); }
}
async function hasFolders(folder: string): Promise<boolean> {
  try {
    let seen = 0;
    // Папку на тысячи файлов ради стрелки целиком не читаем: лишняя стрелка безобиднее ожидания
    for await (const item of await fs.opendir(folder)) { if (item.isDirectory()) return true; if (++seen >= 500) return true; }
    return false;
  } catch { return false; }
}
