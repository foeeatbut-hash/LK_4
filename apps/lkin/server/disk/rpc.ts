/**
 * Действия Проводника над файлами компьютера. Те же запросы `WindowsFilesRequest`,
 * что и для файлов в базе; куда идёт запрос, решает место (`involvesDisk`).
 */
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, promises as fs } from 'node:fs';
import path from 'node:path';
import type { WindowsFileEntry, WindowsFileRef, WindowsFilesRequest } from '../../filesystem/contracts.js';
import { rememberUndo } from '../explorerUndo.js';
import { writeZip, zipLimitProblem, type ZipItem } from '../zipStream.js';
import { NO_BIN, diskBin } from './bin.js';
import { copyDisk, createDiskFile, deleteDisk, hashFile, makeDiskFolder, moveDisk, placeDisk, renameDisk, replaceDisk, trashDisk, writeDisk, type Occupied } from './change.js';
import { DiskError, asDiskError } from './errors.js';
import { diskChildren, diskEntry, hiddenNames, listDisk } from './list.js';
import { baseRel, freeNames, nameKey, parentRel } from './names.js';
import { asVolume, locatePath, volumes } from './places.js';
import { locateRef } from './resolve.js';
import { addPlace, forgetPlace, refForText } from './saved.js';
import { shell, shellHost } from './shell.js';
import { extractDisk } from './extract.js';
import { desktopPlaces } from './desktopPlaces.js';
import { announceDisk, unwatchDisk, watchDisk } from './watch.js';

export interface DiskCaller {
  userId: string;
  /** Окно: списки корзины и меню Windows у каждого свои */
  owner: number;
  signal: AbortSignal;
  replaying?: boolean;
  /** Что изменилось: своё окно узнаёт из ответа */
  changes: Array<{ rootId: string; relativePath: string }>;
}

const MAX_READ_BYTES = 32 * 1024 * 1024;
function bytesOf(value: unknown): Buffer {
  const text = String(value ?? '');
  if (text.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/u.test(text)) throw new DiskError('EINVAL', 'Содержимое передано в неверной кодировке.');
  return Buffer.from(text, 'base64');
}
const parentOf = (ref: WindowsFileRef): WindowsFileRef => ({ rootId: ref.rootId, relativePath: parentRel(ref.relativePath) });
const place = (ref: WindowsFileRef): WindowsFileRef => ({ rootId: ref.rootId, relativePath: ref.relativePath });

function touched(c: DiskCaller, ...refs: WindowsFileRef[]) { for (const ref of refs) c.changes.push(place(ref)); }

async function answer(c: DiskCaller, ref: WindowsFileRef): Promise<WindowsFileEntry & { ref: WindowsFileRef; file: WindowsFileEntry; entry: WindowsFileEntry }> {
  touched(c, ref);
  const entry = await diskEntry(ref);
  return { ...entry, ref: place(ref), file: entry, entry };
}
/** Отмена созданного — в корзину. На сетевой папке корзины нет, поэтому и отмены создания там нет. */
async function rememberCreated(c: DiskCaller, label: string, request: WindowsFilesRequest, ref: WindowsFileRef, itemId: string) {
  if (c.replaying || (await locateRef(ref)).root.network) return;
  rememberUndo(c.userId, label, request, { action: 'trash', ref: place(ref), itemId }, true);
}

async function create(c: DiskCaller, req: any, mode: Occupied) {
  const bytes = bytesOf(req.base64);
  const done = await answer(c, await createDiskFile(req.parent, req.name, bytes, mode));
  // Содержимое большого файла ради «Повторить» в памяти не держим
  if (bytes.length <= 4 * 1024 * 1024) await rememberCreated(c, `Создание «${done.name}»`, { action: 'publish', parent: place(req.parent), name: done.name, base64: req.base64, draftId: '' }, done.ref, done.fileId);
  return done;
}

async function relocate(c: DiskCaller, req: any) {
  const moving = req.action === 'move';
  const { from, ref } = await (moving ? moveDisk : copyDisk)({ ref: req.ref, itemId: req.itemId, parent: req.parent, name: req.name || baseRel(req.ref.relativePath), keepBoth: req.keepBoth === true }, c.signal);
  if (moving) touched(c, from);
  const done = await answer(c, ref);
  const name = baseRel(from.relativePath);
  if (!moving) await rememberCreated(c, `Копирование «${name}»`, { action: 'copy', ref: from, parent: place(req.parent), name: done.name }, ref, done.fileId);
  else if (!c.replaying) rememberUndo(c.userId, `Перенос «${name}»`,
    { action: 'move', ref: from, parent: place(req.parent), name: done.name },
    { action: 'move', ref, itemId: done.fileId, parent: parentOf(from), name }, true);
  return done;
}

async function rename(c: DiskCaller, req: any) {
  const { from, ref } = await renameDisk(req.ref, req.name, req.itemId);
  touched(c, from);
  const done = await answer(c, ref), old = baseRel(from.relativePath);
  if (!c.replaying) rememberUndo(c.userId, `Переименование «${old}»`, { action: 'rename', ref: from, itemId: done.fileId, name: done.name }, { action: 'rename', ref, itemId: done.fileId, name: old }, true);
  return done;
}

async function trash(c: DiskCaller, req: any) {
  let gone: { path: string; at: number };
  try { gone = await trashDisk(req.ref, diskBin, req.itemId); }
  catch (cause: any) {
    if (cause?.code === 'NATIVE_NO_RECYCLE_BIN') throw new DiskError('NO_RECYCLE_BIN', NO_BIN);
    if (cause?.code === 'NATIVE_PATH_TOO_LONG') throw new DiskError('NO_RECYCLE_BIN', 'Путь слишком длинный для корзины Windows. Удалить можно только навсегда.');
    throw cause;
  }
  touched(c, req.ref);
  if (!c.replaying) rememberUndo(c.userId, `Удаление «${baseRel(req.ref.relativePath)}»`, { action: 'trash', ref: place(req.ref) }, { action: 'undoTrash', path: gone.path, at: gone.at, ref: place(req.ref) } as never, true);
  return { trashed: true };
}

async function replace(c: DiskCaller, req: any) {
  const move = req.move === true;
  const { from, ref, trashed } = await replaceDisk({ ref: req.ref, itemId: req.itemId, targetId: req.targetId, parent: req.parent, name: req.name, move }, diskBin, c.signal);
  if (move) touched(c, from);
  const done = await answer(c, ref);
  // На сетевой папке корзины нет: прежний файл вернуть неоткуда, и отмену не обещаем
  if (trashed && !c.replaying) rememberUndo(c.userId, `Замена «${done.name}»`,
    { action: 'replaceCopy', ref: from, parent: place(req.parent), name: done.name, ...(move ? { move: true } : {}) },
    { action: 'undoReplace', ref, itemId: done.fileId, path: trashed.path, at: trashed.at, ...(move ? { back: from } : {}) } as never, true);
  return { ...done, replaced: true };
}

/**
 * Отмена замены. Новый файл сначала освобождает место, и только потом прежний
 * возвращается из корзины: не вернулся — новый встаёт обратно, оба целы.
 */
async function undoReplace(c: DiskCaller, req: { ref: WindowsFileRef; itemId: string; path: string; at: number; back?: WindowsFileRef }) {
  const parent = parentOf(req.ref), name = baseRel(req.ref.relativePath);
  const step = async (ref: WindowsFileRef, to: WindowsFileRef, keepBoth = false, itemId?: string) =>
    (await moveDisk({ ref, itemId, parent: parentOf(to), name: baseRel(to.relativePath), keepBoth }, c.signal)).ref;
  const spare = name.replace(/(\.[^.]*)?$/u, (ext) => ` (отменённая замена)${ext}`);
  const aside = await step(req.ref, req.back || { rootId: parent.rootId, relativePath: parent.relativePath ? `${parent.relativePath}/${spare}` : spare }, !req.back, req.itemId);
  try { await diskBin.restore(req.path, req.at); }
  catch (cause) { await step(aside, req.ref); throw cause; }
  finally { touched(c, req.ref, aside); }
  if (!req.back) await trashDisk(aside, diskBin);
  return {};
}

async function read(ref: WindowsFileRef) {
  const at = await locateRef(ref), entry = await diskEntry(ref, at);
  if (entry.kind !== 'file') throw new DiskError('EISDIR', 'Это папка, а не файл.');
  if (entry.size > MAX_READ_BYTES) throw new DiskError('E2BIG', 'Файл слишком большой, чтобы открыть его в окне. Откройте его программой Windows.');
  const bytes = await fs.readFile(at.path);
  return { ...entry, size: bytes.length, base64: bytes.toString('base64'), sha256: createHash('sha256').update(bytes).digest('hex') };
}

const IMAGES: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp' };
const NO_THUMB = { dataUrl: '', width: 0, height: 0, thumbnail: false };
async function thumbnail(ref: WindowsFileRef, size: unknown, only: boolean, signal: AbortSignal) {
  if (process.platform === 'win32') {
    // Нет картинки — окно рисует свой значок по типу файла; красным об этом не говорим
    try { return await shell.thumbnail(ref, Number(size) || 96, only, signal) || NO_THUMB; } catch { return NO_THUMB; }
  }
  const at = await locateRef(ref), type = IMAGES[path.extname(at.path).slice(1).toLowerCase()];
  const stat = await fs.stat(at.path);
  if (!type || !stat.isFile() || stat.size > 2 * 1024 * 1024) return NO_THUMB;
  return { dataUrl: `data:${type};base64,${(await fs.readFile(at.path)).toString('base64')}`, width: 0, height: 0, thumbnail: true };
}

/** Содержимое выбранного для архива. Ссылки и нечитаемое — отказ, а не молча неполный архив. */
export async function diskZipItems(refs: WindowsFileRef[], signal: AbortSignal): Promise<ZipItem[]> {
  const items: ZipItem[] = [], used = new Set<string>();
  const add = async (filename: string, name: string): Promise<void> => {
    if (signal.aborted) throw new DiskError('ABORTED', 'Действие остановлено.');
    const stat = await fs.lstat(filename);
    if (stat.isSymbolicLink()) throw new DiskError('ELINK', `«${path.basename(filename)}» — ссылка на другое место, в архив её не положить.`);
    if (stat.isDirectory()) {
      items.push({ name: `${name}/`, modified: stat.mtime });
      for (const child of await fs.readdir(filename)) await add(path.join(filename, child), `${name}/${child}`);
    } else items.push({ name, modified: stat.mtime, size: stat.size, read: () => createReadStream(filename, { highWaterMark: 1024 * 1024 }) as AsyncIterable<Buffer> });
    const problem = zipLimitProblem(items);
    if (problem) throw new DiskError('E2BIG', problem);
  };
  for (const ref of refs) {
    const at = await locateRef(ref);
    let name = at.name.replace(/[\\/:*?"<>|]/gu, '_');
    if (used.has(nameKey(name))) for (const free of freeNames(name, false)) if (!used.has(nameKey(free))) { name = free; break; }
    used.add(nameKey(name));
    await add(at.path, name);
  }
  return items;
}
async function archive(c: DiskCaller, req: any) {
  const refs = Array.isArray(req.refs) ? req.refs as WindowsFileRef[] : [];
  if (!refs.length || refs.length > 5000) throw new DiskError('EINVAL', 'Выберите файлы для архива.');
  const raw = String(req.name || '').trim(), name = /\.zip$/iu.test(raw) ? raw : `${raw}.zip`;
  const items = await diskZipItems(refs, c.signal);
  const { ref } = await placeDisk(req.parent, name, 'free', diskBin, async (temp) => {
    const file = await fs.open(temp, 'wx');
    try { await writeZip(items, async (piece) => { await file.write(piece); }, () => !c.signal.aborted); } finally { await file.close(); }
    if (c.signal.aborted) throw new DiskError('ABORTED', 'Действие остановлено.');
    return false;
  });
  const done = await answer(c, ref);
  await rememberCreated(c, `Архив «${done.name}»`, { action: 'archive', refs: refs.map(place), parent: place(req.parent), name: done.name }, ref, done.fileId);
  return done;
}

const windowsOnly = () => { if (process.platform !== 'win32') throw new DiskError('NOT_WINDOWS', 'Эта возможность доступна только в Windows.'); };
const native = (cause: any): never => { throw new DiskError(String(cause?.code || 'EIO').replace(/^NATIVE_/u, ''), cause instanceof DiskError ? cause.message : asDiskError(cause).message); };

async function open(ref: WindowsFileRef) {
  windowsOnly();
  const at = await locateRef(ref);
  await fs.stat(at.path).catch((cause) => { throw asDiskError(cause); });
  await shellHost.call('open', { path: at.path }, 60_000).catch(native);
  return { opened: true };
}
async function reveal(ref: WindowsFileRef) {
  windowsOnly();
  const at = await locateRef(ref);
  await fs.stat(at.path).catch((cause) => { throw asDiskError(cause); });
  // Кавычек в имени файла Windows не бывает, поэтому путь не выйдет за свой аргумент
  spawn('explorer.exe', [at.relativePath ? `/select,"${at.path}"` : `"${at.path}"`], { windowsVerbatimArguments: true, detached: true, stdio: 'ignore' }).on('error', () => undefined).unref();
  return { revealed: true };
}

async function resolveAddress(text: string) {
  const ref = await refForText(text);
  if (!ref) return null;
  let entry: WindowsFileEntry;
  try { entry = await diskEntry(ref); }
  catch (cause: any) {
    if (cause?.code !== 'ENOENT') throw cause;
    // Называем первое звено, которого нет: в длинном адресе опечатку иначе не найти
    const parts = ref.relativePath.split('/').filter(Boolean);
    for (let index = 0; index < parts.length; index++) {
      const found = await diskEntry({ rootId: ref.rootId, relativePath: parts.slice(0, index + 1).join('/') }).then(() => true, (error: any) => error?.code !== 'ENOENT');
      if (!found) throw new DiskError('ENOENT', `Не удаётся найти «${parts[index]}». Проверьте адрес.`);
    }
    throw cause;
  }
  // Набрали «c:\проекты», на диске «Проекты»: показываем имена как на диске. Ссылки при этом не раскрываем
  const real = await fs.realpath((await locateRef(ref)).path).then(locatePath, () => null);
  const same = real && real.rootId === ref.rootId && real.relativePath.toLowerCase() === ref.relativePath.toLowerCase();
  return { ...(same ? real : ref), kind: entry.kind };
}

export async function diskHandle(c: DiskCaller, request: WindowsFilesRequest): Promise<unknown> {
  const req = request as any;
  switch (request.action as string) {
    case 'volumes': return (await volumes(true)).map(asVolume);
    case 'quickAccess': return shell.quickAccess().catch(() => ({ supported: false, items: [] }));
    case 'quickAccessPin': return shell.pin(req.ref, req.pinned);
    case 'cloudRoots': return shell.cloudRoots().catch(() => ({ supported: false, items: [] }));
    case 'addRoot': return addPlace(req.path);
    case 'forgetRoot': await forgetPlace(String(req.rootId)); return {};
    case 'openRecycleBin': windowsOnly(); execFile('explorer.exe', ['shell:RecycleBinFolder'], () => undefined); return {};
    case 'list': return listDisk(req.ref, req.offset, req.limit, (entries) => announceDisk({ ...place(req.ref), entries }));
    case 'children': return diskChildren(req.ref, req.peek === true);
    case 'stat': {
      const at = await locateRef(req.ref), entry = await diskEntry(req.ref, at);
      return { ...entry, hidden: entry.hidden || (await hiddenNames(path.dirname(at.path))).has(at.name.toLowerCase()) };
    }
    case 'systemProperties': return { ...await diskEntry(req.ref), ...await shell.fileProperties(req.ref, c.signal) };
    case 'read': return read(req.ref);
    case 'fileHash': return { sha256: await hashFile((await locateRef(req.ref)).path, c.signal) };
    case 'thumbnail': return thumbnail(req.ref, req.size, req.thumbnailOnly === true, c.signal);
    case 'icon': return (await thumbnail(req.ref, 48, false, c.signal)).dataUrl || null;
    case 'placeIcon': return shell.placeIcon(req.place, req.size).catch(() => null);
    case 'write': {
      const bytes = bytesOf(req.base64);
      await writeDisk(req.ref, bytes, req.baseSha256);
      return { ...await answer(c, req.ref), base64: req.base64, sha256: createHash('sha256').update(bytes).digest('hex') };
    }
    case 'publish': return create(c, req, 'refuse');
    case 'createDraft': return create(c, req, 'free');
    case 'publishDraft': { const entry = await diskEntry(req.ref); return { ref: place(req.ref), file: entry }; }
    case 'publishDraftTree': return { ref: place(req.ref), complete: true, published: 0, failed: [] };
    case 'mkdir': case 'createDraftFolder': {
      const done = await answer(c, await makeDiskFolder(req.parent, req.name, request.action === 'mkdir' ? 'refuse' : 'free'));
      await rememberCreated(c, `Создание папки «${done.name}»`, { action: 'mkdir', parent: place(req.parent), name: done.name }, done.ref, done.fileId);
      return done;
    }
    case 'rename': return rename(c, req);
    case 'move': case 'copy': return relocate(c, req);
    case 'replaceCopy': return replace(c, req);
    case 'trash': return trash(c, req);
    case 'permanentDelete': await deleteDisk(req.ref, req.itemId); touched(c, req.ref); return { deleted: true };
    case 'undoTrash': {
      if (!c.replaying) throw new DiskError('UNSUPPORTED', 'Это действие недоступно.');
      await diskBin.restore(req.path, req.at); touched(c, req.ref); return {};
    }
    case 'undoReplace':
      if (!c.replaying) throw new DiskError('UNSUPPORTED', 'Это действие недоступно.');
      return undoReplace(c, req);
    case 'archive': return archive(c, req);
    case 'extract': {
      const { ref, name } = await extractDisk(req.ref, req.parent, c.signal), done = await answer(c, ref);
      await rememberCreated(c, `Извлечение «${name}»`, { action: 'extract', ref: place(req.ref), parent: place(req.parent) }, ref, done.fileId);
      return done;
    }
    case 'resolveAddress': return resolveAddress(String(req.text || ''));
    case 'copyPath': return Promise.all((req.refs as WindowsFileRef[]).map(async (ref) => (await locateRef(ref)).path));
    case 'open': return open(req.ref);
    case 'reveal': return reveal(req.ref);
    case 'openWithList': return shell.openWithList(c.owner, req.ref);
    case 'openWith': return shell.openWith(c.owner, req.ref, req.handlerId).catch(native);
    case 'shellMenu': return shell.shellMenu(c.owner, req.refs, req.extended === true);
    case 'shellMenuInvoke': return shell.shellMenuInvoke(c.owner, req.token, req.commandId, req.label);
    case 'shellMenuClose': return shell.shellMenuClose(c.owner, req.token);
    case 'deskPlaces': return desktopPlaces();
    case 'watch': await watchDisk(req.ref); return {};
    case 'unwatch': await unwatchDisk(req.ref); return {};
    case 'locationKeys': return { keys: [], chains: (req.refs as unknown[]).map(() => null) };
    default: throw new DiskError('UNSUPPORTED', 'Это действие недоступно для файлов компьютера.');
  }
}
