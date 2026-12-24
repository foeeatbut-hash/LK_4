/**
 * Копирование и перенос между файлами компьютера и файлами программы (база).
 *
 * Это всегда копия: исходник при переносе уходит в корзину последним, когда на
 * новом месте всё уже лежит целиком. Оборвалось посередине — исходник цел, а
 * недописанное убрано.
 */
import { createReadStream, promises as fs } from 'node:fs';
import path from 'node:path';
import type { WindowsFileRef, WindowsFilesRequest } from '../filesystem/contracts.js';
import { diskBin } from './disk/bin.js';
import { deleteDisk, placeDisk, trashDisk } from './disk/change.js';
import { DiskError } from './disk/errors.js';
import { diskEntry } from './disk/list.js';
import { isDiskRef } from './disk/refs.js';
import { locateRef } from './disk/resolve.js';
import type { DiskCaller } from './disk/rpc.js';
import { mkdir, putStream, trash } from './explorerChange.js';
import { Refusal, asContainer, baseOf, freeName, mayWriteNode, resolve, resolveItem, type Ctx } from './explorerCore.js';
import { hasFeature } from './fileWriteGuard.js';
import { getUploadLimit } from './projectFolders.js';
import { zipItemsFor } from './routes/explorerDownload.js';

type Mode = 'refuse' | 'free' | 'replace';

export async function transfer(c: Ctx, disk: DiskCaller, request: WindowsFilesRequest): Promise<{ ref: WindowsFileRef; replaced?: boolean }> {
  const req = request as any;
  if (!['copy', 'move', 'replaceCopy'].includes(req.action) || !req.ref || !req.parent) throw new Refusal('UNSUPPORTED', 'Выделите файлы только на компьютере или только в программе и повторите.');
  const mode: Mode = req.action === 'replaceCopy' ? 'replace' : req.keepBoth ? 'free' : 'refuse';
  const moving = req.action === 'move' || (mode === 'replace' && req.move === true);
  const name = String(req.name || baseOf(String(req.ref.relativePath || '')));
  const ref = isDiskRef(req.ref) ? await toServer(c, disk, req, name, mode, moving) : await toDisk(c, disk, req, name, mode, moving);
  return { ref, ...(mode === 'replace' ? { replaced: true } : {}) };
}

async function toServer(c: Ctx, disk: DiskCaller, req: any, name: string, mode: Mode, moving: boolean): Promise<WindowsFileRef> {
  const at = await locateRef(req.ref), entry = await diskEntry(req.ref, at);
  if (!at.relativePath) throw new Refusal('EACCES', 'Это место Windows целиком не копируется.');
  if (req.itemId && entry.fileId !== req.itemId) throw new Refusal('CONFLICT', `Под именем «${at.name}» уже лежит другой файл. Обновите список и повторите.`);
  if (entry.kind !== 'file' && entry.kind !== 'directory' || (entry.linked && entry.kind === 'directory')) throw new Refusal('EINVAL', 'Ссылку Windows скопировать нельзя. Скопируйте то, на что она ведёт.');
  if (mode === 'replace' && entry.kind !== 'file') throw new Refusal('EINVAL', 'Папку заменить нельзя: выберите «Оставить оба».');
  const limit = await getUploadLimit(c.prisma);
  // Сначала смотрим всё, потом пишем: отказ из-за последнего файла не должен оставлять половину папки
  const plan: Array<{ filename: string; relative: string[]; directory: boolean }> = [];
  const look = async (filename: string, relative: string[]): Promise<void> => {
    const stat = await fs.stat(filename);
    if ((await fs.lstat(filename)).isSymbolicLink() && stat.isDirectory()) throw new Refusal('ELINK', `Внутри есть ссылка «${path.basename(filename)}» на другую папку. Скопируйте без неё.`);
    if (stat.isFile() && stat.size > limit) throw new Refusal('E2BIG', `«${path.basename(filename)}» больше предела программы (${Math.round(limit / 1048576)} МБ).`);
    if (plan.push({ filename, relative, directory: stat.isDirectory() }) > 20_000) throw new Refusal('E2BIG', 'В папке больше 20 000 файлов: скопируйте частями.');
    if (stat.isDirectory()) for (const child of await fs.readdir(filename)) await look(path.join(filename, child), [...relative, child]);
  };
  await look(at.path, []);
  const upload = async (filename: string, parent: WindowsFileRef, as: string, how: Mode, targetId?: string) =>
    putStream(c, await resolve(c, parent), as, () => createReadStream(filename, { highWaterMark: 1024 * 1024, signal: disk.signal }) as AsyncIterable<Buffer>, how, targetId);

  let made: WindowsFileRef;
  if (entry.kind === 'file') made = await upload(at.path, req.parent, name, mode, req.targetId);
  else {
    const folder = await mkdir(c, { action: 'mkdir', parent: req.parent, name: mode === 'free' ? await freeFolder(c, req.parent, name) : name });
    made = { rootId: folder.rootId!, relativePath: folder.relativePath };
    try {
      for (const item of plan.slice(1)) {
        if (disk.signal.aborted) throw new DiskError('ABORTED', 'Копирование остановлено. Исходные файлы на месте.');
        const parent = { rootId: made.rootId, relativePath: [made.relativePath, ...item.relative.slice(0, -1)].join('/') }, as = item.relative[item.relative.length - 1];
        if (item.directory) await mkdir(c, { action: 'mkdir', parent, name: as }); else await upload(item.filename, parent, as, 'refuse');
      }
    } catch (cause) { await trash({ ...c, replaying: true }, { action: 'permanentDelete', ref: made }, true).catch(() => undefined); throw cause; }
  }
  if (moving) {
    // На сетевой папке корзины нет: копия уже лежит в программе, исходник удаляется
    try { await trashDisk(req.ref, diskBin, entry.fileId).catch((cause) => { if (cause?.code !== 'NATIVE_NO_RECYCLE_BIN') throw cause; return deleteDisk(req.ref, entry.fileId); }); }
    catch { throw new DiskError('EPARTIAL', `«${name}» скопирован, но исходник удалить не удалось: он занят. Файл есть в обоих местах.`); }
    disk.changes.push({ rootId: req.ref.rootId, relativePath: req.ref.relativePath });
  }
  return made;
}

async function freeFolder(c: Ctx, parent: WindowsFileRef, name: string): Promise<string> {
  return freeName(c, asContainer(await resolve(c, parent), false), name);
}

async function toDisk(c: Ctx, disk: DiskCaller, req: any, name: string, mode: Mode, moving: boolean): Promise<WindowsFileRef> {
  const node = await resolveItem(c, req.ref, req.itemId);
  if (moving) {
    if (!(await hasFeature(c.deps, c.user, 'files.delete'))) throw new Refusal('EACCES', 'Чтобы забрать файл из программы, нужно право «Удаление файлов и папок». Скопируйте его.');
    await mayWriteNode(c, node);
  }
  const { items } = await zipItemsFor(c, [req.ref]);
  const directory = items[0].name.endsWith('/');
  if (mode === 'replace' && directory) throw new Refusal('EINVAL', 'Папку заменить нельзя: выберите «Оставить оба».');
  const top = items[0].name.split('/')[0].length;
  const { ref } = await placeDisk(req.parent, name, mode, diskBin, async (temp) => {
    for (const item of items) {
      if (disk.signal.aborted) throw new DiskError('ABORTED', 'Копирование остановлено. Исходные файлы на месте.');
      const inside = item.name.slice(top).split('/').filter(Boolean);
      if (inside.some((x) => x === '..' || x === '.' || /[\\:]/u.test(x))) throw new Refusal('EINVAL', `Имя «${inside.join('/')}» нельзя записать на диск. Переименуйте его в программе.`);
      const target = path.join(temp, ...inside);
      if (!item.read) { await fs.mkdir(target); continue; }
      const file = await fs.open(target, 'wx');
      try { for await (const piece of item.read()) { if (disk.signal.aborted) break; await file.writeFile(piece); } await file.sync().catch(() => undefined); } finally { await file.close(); }
    }
    if (disk.signal.aborted) throw new DiskError('ABORTED', 'Копирование остановлено. Исходные файлы на месте.');
    return directory;
  }, req.targetId);
  disk.changes.push(ref);
  if (moving) await trash({ ...c, replaying: true }, { action: 'trash', ref: req.ref, itemId: req.itemId }, false);
  return ref;
}
