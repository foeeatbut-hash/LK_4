/**
 * Изменения файлов компьютера: создать, переименовать, перенести, скопировать,
 * заменить, удалить.
 *
 * Правило одно: ошибка на любом шаге не теряет файл.
 *  · занятое имя никогда не затирается молча: место занимает только исключительное
 *    создание или жёсткая ссылка, которые сами отказывают, если имя уже есть;
 *  · перенос на другой диск — копия, сверка и лишь потом удаление исходника;
 *  · копия большого файла пишется под временным скрытым именем и получает своё
 *    имя целиком готовой: оборванная копия не выглядит настоящим файлом;
 *  · замена убирает прежний файл в корзину, а не перезаписывает его.
 */
import { constants, createReadStream, promises as fs, type BigIntStats } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';
import type { WindowsFileRef } from '../../filesystem/contracts.js';
import { DiskError, asDiskError } from './errors.js';
import { checkName, freeNames, joinRel, parentRel } from './names.js';
import { identityOf, forgetNames } from './list.js';
import { locateRef, type Located } from './resolve.js';
import { releaseUnder } from './watch.js';

export interface Bin { trash: (filename: string) => Promise<void>; restore: (filename: string, after: number) => Promise<void> }
export type Occupied = 'refuse' | 'free';

const exists = (filename: string) => fs.lstat(filename).then(() => true, (cause) => { if (cause?.code === 'ENOENT') return false; throw cause; });
const occupied = (name: string) => new DiskError('EEXIST', `Здесь уже есть «${name}». Выберите другое имя: прежний файл не тронут.`);
const part = (folder: string) => path.join(folder, `.lkin-${randomUUID()}.part`);
const samePath = (a: string, b: string) => process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
export const contains = (folder: string, target: string): boolean => {
  const relative = process.platform === 'win32' ? path.relative(folder.toLowerCase(), target.toLowerCase()) : path.relative(folder, target);
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
};
const stopped = (signal?: AbortSignal) => { if (signal?.aborted) throw new DiskError('ABORTED', 'Действие остановлено. Исходные файлы на месте.'); };

// Два действия над одним местом идут по очереди: два окна не поделят одно свободное имя
const queues = new Map<string, Promise<unknown>>();
async function inTurn<T>(key: string, work: () => Promise<T>): Promise<T> {
  const id = process.platform === 'win32' ? key.toLowerCase() : key;
  const run = (queues.get(id) || Promise.resolve()).catch(() => undefined).then(work);
  queues.set(id, run);
  try { return await run; } finally { if (queues.get(id) === run) queues.delete(id); }
}
/** Всё, что меняет диск: отказ словами, а запомненные списки папок устарели. */
async function changing<T>(key: string, work: () => Promise<T>): Promise<T> {
  try { return await inTurn(key, work); } catch (cause) { throw asDiskError(cause); } finally { forgetNames(); }
}

/** Человек действовал с тем, что видел в списке: под этим именем уже может лежать другой файл. */
async function expectSame(at: Located, itemId: unknown): Promise<BigIntStats> {
  const stat = await fs.lstat(at.path, { bigint: true });
  if (typeof itemId === 'string' && /^[0-9a-f]{40}$/u.test(itemId) && identityOf(stat, at.path) !== itemId) {
    throw new DiskError('CONFLICT', `Под именем «${at.name}» уже лежит другой файл. Обновите список и повторите.`);
  }
  return stat;
}
const notRoot = (at: Located, what: string) => { if (!at.relativePath) throw new DiskError('EACCES', `«${at.root.name}» — место Windows, его нельзя ${what}.`); };

async function folderOf(parent: WindowsFileRef): Promise<Located> {
  const at = await locateRef(parent);
  if (!(await fs.stat(at.path)).isDirectory()) throw new DiskError('ENOTDIR', 'Выберите папку, а не файл.');
  return at;
}

/**
 * Дать готовому объекту его имя, не затирая чужое. Обычное переименование в
 * Windows и Linux молча заменяет файл с тем же именем, поэтому файл получает
 * вторую ссылку (она отказывает, если имя занято), а прежняя снимается.
 */
export async function renameSafely(source: string, target: string): Promise<void> {
  if (source === target) return;
  if (samePath(source, target)) { await fs.rename(source, target); return; } // сменился только регистр букв
  const stat = await fs.lstat(source);
  if (stat.isFile() && !stat.isSymbolicLink()) {
    try { await fs.link(source, target); }
    catch (cause: any) {
      if (cause?.code === 'EEXIST' || cause?.code === 'EXDEV' || cause?.code === 'ENOENT') throw cause;
      // Флешки (FAT) и часть сетевых дисков не знают ссылок: остаётся проверка перед переименованием
      if (await exists(target)) throw Object.assign(new Error('exists'), { code: 'EEXIST' });
      await fs.rename(source, target); return;
    }
    try { await fs.unlink(source); }
    catch (cause) { await fs.unlink(target).catch(() => undefined); throw cause; } // файл занят: имя возвращается прежнее
    return;
  }
  if (await exists(target)) throw Object.assign(new Error('exists'), { code: 'EEXIST' });
  await fs.rename(source, target);
}

/** Поставить объект под желаемым именем, а при занятом — отказать или взять следующее свободное. */
async function claim(folder: string, name: string, directory: boolean, mode: Occupied, put: (target: string) => Promise<void>): Promise<string> {
  const names = function* () { yield name; if (mode === 'free') yield* freeNames(name, directory); };
  for (const candidate of names()) {
    try { await put(path.join(folder, candidate)); return candidate; }
    catch (cause: any) { if (cause?.code !== 'EEXIST') throw cause; }
  }
  throw occupied(name);
}

export async function createDiskFile(parent: WindowsFileRef, rawName: unknown, bytes: Uint8Array, mode: Occupied = 'refuse'): Promise<WindowsFileRef> {
  const name = checkName(rawName);
  const folder = await folderOf(parent).catch((cause) => { throw asDiskError(cause); });
  return changing(folder.path, async () => {
    const made = await claim(folder.path, name, false, mode, async (target) => {
      const file = await fs.open(target, 'wx');
      try { await file.writeFile(bytes); await file.sync().catch(() => undefined); await file.close(); }
      catch (cause) { await file.close().catch(() => undefined); await fs.unlink(target).catch(() => undefined); throw cause; }
    });
    return { rootId: folder.root.id, relativePath: joinRel(folder.relativePath, made) };
  });
}

export async function makeDiskFolder(parent: WindowsFileRef, rawName: unknown, mode: Occupied = 'refuse'): Promise<WindowsFileRef> {
  const name = checkName(rawName);
  const folder = await folderOf(parent).catch((cause) => { throw asDiskError(cause); });
  return changing(folder.path, async () => {
    const made = await claim(folder.path, name, true, mode, (target) => fs.mkdir(target));
    return { rootId: folder.root.id, relativePath: joinRel(folder.relativePath, made) };
  });
}

// ── Копирование ────────────────────────────────────────────────────────────
interface Item { relative: string; kind: 'file' | 'directory'; size: bigint; mtime: bigint }

/** Что копируем. Папка со ссылками целиком не копируется: по ссылке можно уйти на весь диск или по кругу. */
async function inspect(source: string, signal?: AbortSignal): Promise<Item[]> {
  const items: Item[] = []; const queue = [''];
  for (let index = 0; index < queue.length; index++) {
    stopped(signal);
    const relative = queue[index], filename = relative ? path.join(source, relative) : source;
    const stat = await fs.lstat(filename, { bigint: true });
    if (stat.isSymbolicLink()) throw new DiskError('ELINK', `Внутри есть ссылка «${path.basename(filename)}» на другое место. Скопируйте её отдельно, а остальное повторите без неё.`);
    if (stat.isFile()) { items.push({ relative, kind: 'file', size: stat.size, mtime: stat.mtimeNs }); continue; }
    if (!stat.isDirectory()) throw new DiskError('EINVAL', `«${path.basename(filename)}» — особый файл Windows, его нельзя скопировать.`);
    items.push({ relative, kind: 'directory', size: 0n, mtime: stat.mtimeNs });
    for (const name of await fs.readdir(filename)) queue.push(relative ? path.join(relative, name) : name);
  }
  return items;
}

async function copyOne(from: string, to: string, item: Item): Promise<void> {
  await fs.copyFile(from, to, constants.COPYFILE_EXCL);
  const [copy, source] = await Promise.all([fs.lstat(to, { bigint: true }), fs.lstat(from, { bigint: true })]);
  if (copy.size !== item.size || source.size !== item.size || source.mtimeNs !== item.mtime) throw new DiskError('CONFLICT', `«${path.basename(from)}» изменился во время копирования. Исходный файл на месте, повторите.`);
}

async function copyInto(source: string, temp: string, signal?: AbortSignal): Promise<Item[]> {
  const items = await inspect(source, signal);
  const total = items.reduce((sum, item) => sum + item.size, 0n);
  const disk = await fs.statfs(path.dirname(temp), { bigint: true }).catch(() => null);
  if (disk && disk.bavail > 0n && disk.bavail * disk.bsize < total) throw Object.assign(new Error('space'), { code: 'ENOSPC' });
  for (const item of items) {
    stopped(signal);
    const from = item.relative ? path.join(source, item.relative) : source, to = item.relative ? path.join(temp, item.relative) : temp;
    if (item.kind === 'directory') await fs.mkdir(to); else await copyOne(from, to, item);
  }
  stopped(signal);
  return items;
}
/** Скопировать целиком под временным именем в папку назначения. Сбой убирает только собственную копию. */
async function copyAside(source: string, folder: string, signal?: AbortSignal): Promise<{ temp: string; items: Item[] }> {
  const temp = part(folder);
  try { return { temp, items: await copyInto(source, temp, signal) }; }
  catch (cause) { await discard(temp); throw cause; }
}
/** Убрать собственную временную копию. Признак «только чтение» приехал с исходника и мешал бы удалению. */
const discard = (temp: string) => fs.rm(temp, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined);

export interface MoveRequest { ref: WindowsFileRef; itemId?: string; parent: WindowsFileRef; name: string; keepBoth?: boolean }
export interface Done { ref: WindowsFileRef; from: WindowsFileRef }

export async function copyDisk(req: MoveRequest, signal?: AbortSignal): Promise<Done> {
  const name = checkName(req.name);
  try {
    const source = await locateRef(req.ref); notRoot(source, 'скопировать целиком');
    const stat = await expectSame(source, req.itemId);
    const folder = await folderOf(req.parent);
    if (stat.isDirectory() && contains(source.path, folder.path)) throw new DiskError('EINVAL', 'Папку нельзя скопировать в неё саму.');
    if (!req.keepBoth && await exists(path.join(folder.path, name))) throw occupied(name);
    // Долгая копия не держит очередь папки: имя занимается одним мгновением в конце
    const { temp } = await copyAside(source.path, folder.path, signal);
    try {
      const made = await changing(folder.path, () => claim(folder.path, name, stat.isDirectory(), req.keepBoth ? 'free' : 'refuse', (target) => renameSafely(temp, target)));
      return { from: { rootId: source.root.id, relativePath: source.relativePath }, ref: { rootId: folder.root.id, relativePath: joinRel(folder.relativePath, made) } };
    } catch (cause) { await discard(temp); throw cause; }
  } catch (cause) { throw asDiskError(cause); }
}

/** Удалить то, что уже скопировано на другой диск, — и только его: появившееся за это время остаётся. */
async function removeCopied(source: string, items: Item[]): Promise<number> {
  let left = 0;
  for (const item of [...items].reverse()) {
    const filename = item.relative ? path.join(source, item.relative) : source;
    try {
      if (item.kind === 'directory') { await fs.rmdir(filename); continue; }
      const stat = await fs.lstat(filename, { bigint: true });
      if (stat.size !== item.size || stat.mtimeNs !== item.mtime) { left++; continue; }
      await fs.unlink(filename);
    } catch { left++; }
  }
  return left;
}

export async function moveDisk(req: MoveRequest, signal?: AbortSignal): Promise<Done> {
  const name = checkName(req.name);
  try {
    const source = await locateRef(req.ref); notRoot(source, 'перенести');
    const stat = await expectSame(source, req.itemId);
    const folder = await folderOf(req.parent);
    const directory = stat.isDirectory();
    if (directory && !samePath(path.dirname(source.path), folder.path) && contains(source.path, folder.path)) throw new DiskError('EINVAL', 'Папку нельзя перенести в неё саму.');
    if (directory) releaseUnder(source.path); // наблюдение держит папку открытой, и Windows не дала бы её переименовать
    const mode: Occupied = req.keepBoth ? 'free' : 'refuse';
    const result = (made: string): Done => ({ from: { rootId: source.root.id, relativePath: source.relativePath }, ref: { rootId: folder.root.id, relativePath: joinRel(folder.relativePath, made) } });
    try { return result(await changing(folder.path, () => claim(folder.path, name, directory, mode, (target) => renameSafely(source.path, target)))); }
    catch (cause: any) {
      if (cause?.code === 'EEXIST') throw occupied(name);
      if (cause?.code !== 'EXDEV') throw cause;
    }
    // Другой диск: копия, сверка, и только потом исходник
    const { temp, items } = await copyAside(source.path, folder.path, signal);
    let made: string;
    try { made = await changing(folder.path, () => claim(folder.path, name, directory, mode, (target) => renameSafely(temp, target))); }
    catch (cause) { await discard(temp); throw cause; }
    const left = await removeCopied(source.path, items);
    forgetNames();
    if (left) throw new DiskError('EPARTIAL', `«${name}» скопирован, но исходник удалить не удалось: он занят или изменился. Файл есть в обоих местах.`);
    return result(made);
  } catch (cause) { throw asDiskError(cause); }
}

export const renameDisk = (ref: WindowsFileRef, name: string, itemId?: string): Promise<Done> =>
  moveDisk({ ref, itemId, name, parent: { rootId: ref.rootId, relativePath: parentRel(ref.relativePath) } });

type Trashed = { path: string; at: number } | null;
/** Готовый временный файл встаёт на место прежнего. Прежний уходит в корзину; где корзины нет, он отставляется в сторону и удаляется последним. */
async function swapIn(folder: Located, temp: string, target: string, seenId: string, bin: Bin): Promise<Trashed> {
  const name = path.basename(target);
  let trashed: Trashed = null, aside = '';
  try {
    const now = await fs.lstat(target, { bigint: true }).catch(() => null);
    if (now && identityOf(now, target) !== seenId) throw new DiskError('CONFLICT', `Под именем «${name}» уже лежит другой файл. Обновите список и повторите.`);
    if (now) {
      const at = Date.now();
      try { await bin.trash(target); trashed = { path: target, at }; }
      catch (cause: any) {
        if (!['NATIVE_NO_RECYCLE_BIN', 'NATIVE_PATH_TOO_LONG'].includes(cause?.code)) throw cause;
        aside = part(folder.path); await fs.rename(target, aside);
      }
    }
    await renameSafely(temp, target);
  } catch (cause) {
    if (aside) await renameSafely(aside, target).catch(() => undefined);
    else if (trashed) await bin.restore(trashed.path, trashed.at).catch(() => undefined);
    throw cause;
  }
  if (aside) await discard(aside);
  return trashed;
}

/** Файл, который пришёл не с этого диска (загрузка, файлы программы): сначала целиком пишется рядом, потом получает имя. */
export type PlaceMode = Occupied | 'replace';
export async function placeDisk(parent: WindowsFileRef, rawName: unknown, mode: PlaceMode, bin: Bin, write: (temp: string) => Promise<boolean>, targetId?: string): Promise<{ ref: WindowsFileRef; trashed: Trashed }> {
  const name = checkName(rawName);
  try {
    const folder = await folderOf(parent), temp = part(folder.path);
    try {
      const directory = await write(temp);
      return await changing(folder.path, async () => {
        const target = path.join(folder.path, name);
        if (mode === 'replace' && !directory && await exists(target)) {
          const old = await expectSame({ ...folder, path: target, name }, targetId);
          if (!old.isFile()) throw new DiskError('EINVAL', 'Заменить можно только файл файлом. Для папки выберите «Оставить оба».');
          const trashed = await swapIn(folder, temp, target, identityOf(old, target), bin);
          return { ref: { rootId: folder.root.id, relativePath: joinRel(folder.relativePath, name) }, trashed };
        }
        const made = await claim(folder.path, name, directory, mode === 'free' ? 'free' : 'refuse', (to) => renameSafely(temp, to));
        return { ref: { rootId: folder.root.id, relativePath: joinRel(folder.relativePath, made) }, trashed: null };
      });
    } catch (cause) { await discard(temp); throw cause; }
  } catch (cause) { throw asDiskError(cause); }
}

/** Заменить файл другим файлом с этого же компьютера. */
export async function replaceDisk(req: MoveRequest & { targetId?: string; move?: boolean }, bin: Bin, signal?: AbortSignal): Promise<Done & { trashed: Trashed }> {
  const name = checkName(req.name);
  try {
    const source = await locateRef(req.ref); notRoot(source, 'использовать для замены');
    const stat = await expectSame(source, req.itemId);
    if (!stat.isFile()) throw new DiskError('EINVAL', 'Заменить можно только файл файлом. Для папки выберите «Оставить оба».');
    const folder = await folderOf(req.parent);
    if (samePath(source.path, path.join(folder.path, name))) throw new DiskError('EINVAL', 'Это тот же самый файл: заменять нечего.');
    let items: Item[] = [];
    const placed = await placeDisk(req.parent, name, 'replace', bin, async (temp) => { items = await copyInto(source.path, temp, signal); return false; }, req.targetId);
    if (req.move && await removeCopied(source.path, items)) throw new DiskError('EPARTIAL', `«${name}» заменён, но исходный файл удалить не удалось: он занят. Файл есть в обоих местах.`);
    return { ...placed, from: { rootId: source.root.id, relativePath: source.relativePath } };
  } catch (cause) { throw asDiskError(cause); }
}

/** Сохранить содержимое в существующий файл. Он подменяется целиком готовым, поэтому сбой записи оставляет прежний. */
export async function writeDisk(ref: WindowsFileRef, bytes: Uint8Array, baseSha256?: string): Promise<void> {
  try {
    const at = await locateRef(ref); notRoot(at, 'записать');
    await changing(at.path, async () => {
      if (!(await fs.stat(at.path)).isFile()) throw new DiskError('EISDIR', 'Это папка, а не файл.');
      if (baseSha256 && baseSha256 !== await hashFile(at.path)) throw new DiskError('CONFLICT', 'Файл изменили, пока вы его правили. Откройте его заново и повторите правку.');
      await fs.access(at.path, constants.W_OK).catch(() => { throw new DiskError('EROFS', 'Файл открыт только для чтения.'); });
      // По ссылке пишем в сам файл, а не поверх ссылки
      const target = await fs.realpath(at.path), temp = part(path.dirname(target));
      try {
        const file = await fs.open(temp, 'wx');
        try { await file.writeFile(bytes); await file.sync().catch(() => undefined); } finally { await file.close(); }
        await fs.rename(temp, target);
      } catch (cause) { await discard(temp); throw cause; }
    });
  } catch (cause) { throw asDiskError(cause); }
}
export async function hashFile(filename: string, signal?: AbortSignal): Promise<string> {
  const hash = createHash('sha256');
  for await (const piece of createReadStream(filename, { highWaterMark: 1024 * 1024, signal })) hash.update(piece as Buffer);
  return hash.digest('hex');
}

export async function trashDisk(ref: WindowsFileRef, bin: Bin, itemId?: string): Promise<{ path: string; at: number }> {
  try {
    const at = await locateRef(ref); notRoot(at, 'удалить');
    await expectSame(at, itemId);
    releaseUnder(at.path);
    return await changing(at.path, async () => {
      const time = Date.now();
      await bin.trash(at.path);
      if (await exists(at.path)) throw new DiskError('EBUSY', 'Windows не удалила объект: он открыт в другой программе. Файл на месте.');
      return { path: at.path, at: time };
    });
  } catch (cause) { throw asDiskError(cause); }
}

export async function deleteDisk(ref: WindowsFileRef, itemId?: string): Promise<void> {
  try {
    const at = await locateRef(ref); notRoot(at, 'удалить');
    const stat = await expectSame(at, itemId);
    releaseUnder(at.path);
    await changing(at.path, async () => {
      if (stat.isDirectory()) await fs.rm(at.path, { recursive: true, maxRetries: 2, retryDelay: 150 }); else await fs.unlink(at.path);
    });
  } catch (cause) { throw asDiskError(cause); }
}

