/**
 * Проводник: `POST /api/explorer/rpc`.
 *
 * Файлы этого компьютера (рабочий стол, документы, диски, сеть) обслуживает
 * server/disk, файлы программы в базе — код ниже; выбирает `dispatch` по месту.
 *
 * Интерфейс Проводника говорит с «мостом» запросами `WindowsFilesRequest`
 * (filesystem/contracts.ts). В браузере моста нет, поэтому те же запросы идут
 * сюда и выполняются на таблицах Folder / FileNode / FileChunk — тех же, что
 * читают маршруты /api/folders и /api/files. Так серверное хранилище остаётся
 * одним: что положили через Проводник, видно остальным окнам, и наоборот.
 *
 * Места («корни») сотрудника — серверные папки, а не диски компьютера:
 *   srv-projects  «Проекты»       — по папке на проект («<код> <название>»), внутри папки по шаблону;
 *   srv-personal  «Мои файлы»     — личный корень сотрудника, чужой его не видит;
 *   srv-shared    «Общие»         — корень общего диска (запись по праву disk.write);
 *   srv-catalog   «Каталог ВЕЗА»  — документы и вложения каталога, только чтение.
 * Корзина — не место, а отдельный вид (recycleBin): 30 дней, потом очистка по сроку.
 * Путь внутри места — имена папок через «/»; номера в путь не попадают,
 * потому что интерфейс показывает путь человеку.
 *
 * Правила доступа не переписаны, а взяты из server/fileAccess.ts: кто вошёл —
 * только из сессии (authUser), скрытый проект и чужое личное для него «не
 * найдены». CSRF и вход проверяет общий слой /api в server.ts.
 */
import type { Express, Request, Response } from 'express';
import { createHash } from 'node:crypto';
import { hasFeature } from '../fileWriteGuard.js';
import { personalScopeWhere } from '../fileAccess.js';
import { fileBytes } from './fileChunks.js';
import { saveVersionBefore, trimVersions } from '../fileVersions.js';
import { isIssuedOfficeFile, immutableOfficeFileError } from '../officeRevisions.js';
import { catalogEntries, catalogRead, CATALOG_SECTIONS } from '../explorerCatalog.js';
import { groupUndo, moveUndo, sameStep, stepLabel, takeUndo, undoMark, undoStateOf, type UndoRecord } from '../explorerUndo.js';
import { permRuleFor } from '../permRoutes.js';
import {
  CATALOG_READONLY, NO_DISK, ROOTS, Refusal, accessOf, announceChanges, asContainer, buildCtx, catalogFileEntry, changed, childFiles, childFolders, cleanName,
  entryOf, fileEntry, folderEntry, join, locate, mayWriteNode, notFound, projectEntry, resolve, rootName, sameName, visibleProjects,
  type Ctx, type ExplorerRpcDeps, type Node,
} from '../explorerCore.js';
import { createFile, mayReplace, mkdir, moveOrCopy, rename, replaceCopy, storeChunks, trash } from '../explorerChange.js';
import { recycleEmpty, recycleItems, recyclePurge, recycleRestore } from '../explorerBin.js';
import { search } from '../explorerSearch.js';
import { DiskError, asDiskError } from '../disk/errors.js';
import { DISK_DENIED, mayUseDisk } from '../disk/guard.js';
import { diskBin } from '../disk/bin.js';
import { diskHandle, type DiskCaller } from '../disk/rpc.js';
import { involvesDisk, involvesServer } from '../disk/refs.js';
import { diskRoots } from '../disk/saved.js';
import { locateRef } from '../disk/resolve.js';
import { searchDisk } from '../disk/search.js';
import { diskEnabled } from '../disk/places.js';
import { transfer } from '../explorerTransfer.js';
import type { WindowsFileEntry, WindowsFileRef, WindowsFilesRequest } from '../../filesystem/contracts.js';

/** Файл, который отдаём одним ответом JSON; больше — потоком через /api/files/:id/raw */
const MAX_READ_BYTES = 32 * 1024 * 1024;
const DRIVE_PATH = /^\s*"?([a-zA-Z]:([\\/]|$)|\\\\)/u;
/** Страница списка: папку на тысячи файлов окно получает за один-два запроса */
const PAGE_MAX = 5000;
const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

function decodeBase64(value: unknown): Buffer {
  const text = String(value ?? '');
  // Buffer.from молча принимает мусор; строгая проверка не даёт записать обрезок
  if (text.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(text)) throw new Refusal('EINVAL', 'Содержимое передано в неверной кодировке.');
  return Buffer.from(text, 'base64');
}

async function catalogChildren(c: Ctx, node: Extract<Node, { t: 'cat' }>): Promise<WindowsFileEntry[]> {
  if (node.entry) throw new Refusal('ENOTDIR', 'Это файл, а не папка.');
  if (!node.section) return CATALOG_SECTIONS.map((s) => folderEntry(node.rootId, s.name, { id: `cat:${s.key}`, name: s.name }));
  const entries = await catalogEntries(c.prisma, node.section, c.deps.catalogDocsDirs?.() || []);
  return entries.map((e) => catalogFileEntry(node.rootId, join(node.path, e.name), e));
}

async function list(c: Ctx, req: Extract<WindowsFilesRequest, { action: 'list' }>) {
  const node = await resolve(c, req.ref);
  if (node.t === 'file') throw new Refusal('ENOTDIR', 'Это файл, а не папка.');
  const offset = Math.max(0, Number(req.offset) || 0);
  const limit = Math.max(1, Math.min(PAGE_MAX, Number(req.limit) || 200));
  let entries: WindowsFileEntry[];
  let more = false;
  if (node.t === 'folder') {
    // Папок в папке немного, они идут первыми и целиком; файлы — страницей из базы
    const folders = await childFolders(c, node.folder.projectId, node.folder.id);
    const page = folders.slice(offset, offset + limit).map((f) => folderEntry(node.rootId, join(node.path, f.name), f));
    const files = await childFiles(c, node.folder.id, { skip: Math.max(0, offset - folders.length), take: limit - page.length + 1 });
    more = files.length > limit - page.length;
    entries = [...page, ...files.slice(0, limit - page.length).map((f) => fileEntry(node.rootId, join(node.path, f.name), f))];
  } else {
    const all = node.t === 'cat' ? await catalogChildren(c, node)
      : node.t === 'top' ? (await visibleProjects(c)).map((p) => projectEntry(node.rootId, p))
        : (await childFolders(c, node.project.id, null)).map((f) => folderEntry(node.rootId, join(node.path, f.name), f));
    entries = all.slice(offset, offset + limit);
    more = offset + limit < all.length;
  }
  return {
    root: ROOTS.find((r) => r.id === node.rootId), entries, nextOffset: more ? offset + entries.length : null, truncated: false, unreadableCount: 0,
    // Номер папки и что в ней можно: окно гасит «Создать» заранее и говорит редактору, где человек работает
    folderId: node.t === 'folder' ? node.folder.id : null, ...(offset ? {} : { access: await accessOf(c, node) }),
  };
}

async function children(c: Ctx, req: Extract<WindowsFilesRequest, { action: 'children' }>) {
  const node = await resolve(c, req.ref);
  if (node.t === 'file') return { folders: [], truncated: false };
  if (node.t === 'cat') {
    const folders = node.section || node.entry ? [] : CATALOG_SECTIONS.map((s) => ({ name: s.name, relativePath: s.name, storage: 'windows' as const, ...(req.peek ? { hasChildren: false } : {}) }));
    return { folders, truncated: false };
  }
  let rows: Array<{ name: string; path: string; id: string; projectId: string }>;
  if (node.t === 'top') rows = (await visibleProjects(c)).map((p) => ({ name: p.folderName, path: p.folderName, id: '', projectId: p.id }));
  else {
    const projectId = node.t === 'project' ? node.project.id : node.folder.projectId;
    rows = (await childFolders(c, projectId, node.t === 'project' ? null : node.folder.id)).map((f) => ({ name: f.name, path: join(node.path, f.name), id: f.id, projectId }));
  }
  const shown = rows.slice(0, 2000);
  // Стрелка у папки нужна, только если внутри есть папки: спрашиваем разом, а не по запросу на строку
  const parents = new Set<string>();
  if (req.peek) {
    const inside = { deletedAt: null, ...personalScopeWhere(c.user, c.mainAdminId) };
    for (let i = 0; i < shown.length; i += 400) {
      const part = shown.slice(i, i + 400);
      const found: any[] = node.t === 'top'
        ? await c.prisma.folder.findMany({ where: { projectId: { in: part.map((r) => r.projectId) }, parentId: null, ...inside }, select: { projectId: true }, distinct: ['projectId'] })
        : await c.prisma.folder.findMany({ where: { parentId: { in: part.map((r) => r.id) }, ...inside }, select: { parentId: true }, distinct: ['parentId'] });
      for (const f of found) parents.add(node.t === 'top' ? f.projectId : f.parentId);
    }
  }
  const folders = shown.map((row) => ({
    name: row.name, relativePath: row.path, storage: 'windows' as const, ...(req.peek ? { hasChildren: parents.has(node.t === 'top' ? row.projectId : row.id) } : {}),
  }));
  return { folders, truncated: rows.length > shown.length };
}

async function read(c: Ctx, ref: WindowsFileRef) {
  const node = await resolve(c, ref);
  if (node.t === 'cat' && node.entry) {
    if (node.entry.size > MAX_READ_BYTES) throw new Refusal('E2BIG', 'Файл слишком большой, чтобы открыть его в окне. Скачайте его.');
    const bytes = await catalogRead(c.prisma, node.entry);
    return { ...catalogFileEntry(node.rootId, node.path, node.entry), size: bytes.length, base64: bytes.toString('base64'), sha256: sha256(bytes) };
  }
  if (node.t !== 'file') throw new Refusal('EISDIR', 'Это папка, а не файл.');
  if (Number(node.file.size) > MAX_READ_BYTES) throw new Refusal('E2BIG', 'Файл слишком большой, чтобы открыть его в окне. Скачайте его.');
  const bytes = await fileBytes(node.file);
  return { ...fileEntry(node.rootId, node.path, node.file), size: bytes.length, base64: bytes.toString('base64'), sha256: sha256(bytes) };
}

/** Картинки крупнее этого миниатюрой не показываются: она едет строкой в ответе, а значок формата ничем не хуже */
const THUMB_MAX_BYTES = 2 * 1024 * 1024;
const THUMB_TYPES: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp' };

/**
 * Миниатюра для вида «значки»: сама картинка, уменьшает её окно. Без отдельного
 * уменьшения на сервере (нет зависимости, которая это умеет), поэтому только
 * для небольших файлов. Права те же, что у чтения: resolve не отдаст закрытого.
 */
async function thumbnail(c: Ctx, ref: WindowsFileRef) {
  const node = await resolve(c, ref);
  if (node.t !== 'file') throw new Refusal('EINVAL', 'Миниатюра есть только у файла.');
  const type = THUMB_TYPES[(node.file.name.split('.').pop() || '').toLowerCase()];
  if (!type || Number(node.file.size) > THUMB_MAX_BYTES) return { dataUrl: '', width: 0, height: 0, thumbnail: false };
  const bytes = await fileBytes(node.file);
  return { dataUrl: `data:${type};base64,${bytes.toString('base64')}`, width: 0, height: 0, thumbnail: true };
}

async function write(c: Ctx, req: Extract<WindowsFilesRequest, { action: 'write' }>) {
  const node = await resolve(c, req.ref);
  if (node.t === 'cat') throw CATALOG_READONLY;
  if (node.t !== 'file') throw new Refusal('EISDIR', 'Это папка, а не файл.');
  await mayWriteNode(c, node);
  await mayReplace(c, node.file);
  const bytes = decodeBase64(req.base64);
  // Сверка с тем, что человек видел: чужую правку молча затирать нельзя
  const before = await fileBytes(node.file);
  const current = sha256(before);
  if (req.baseSha256 && req.baseSha256 !== current) {
    throw new Refusal('CONFLICT', 'Файл изменили, пока вы его правили. Откройте его заново и повторите правку.');
  }
  // Прежнее содержимое — в версии в той же транзакции: перезапись без отката была бы потерей файла
  const saved = await c.prisma.$transaction(async (tx: any) => {
    // Строка захватывается по updatedAt, который мы прочли: сохранение другого человека между чтением и записью не затирается
    const claim = await tx.fileNode.updateMany({ where: { id: node.file.id, updatedAt: node.file.updatedAt, deletedAt: null }, data: { updatedAt: new Date(Math.max(Date.now(), new Date(node.file.updatedAt).getTime() + 1)) } });
    if (!claim.count) throw new Refusal('CONFLICT', 'Файл изменили, пока вы его правили. Откройте его заново и повторите правку.');
    if (await isIssuedOfficeFile(tx, node.file.id)) throw new Refusal('EACCES', immutableOfficeFileError().message);
    if (sha256(bytes) !== current) await saveVersionBefore(tx, { fileId: node.file.id, before, beforeSha: current, userId: String(c.user.id) });
    await storeChunks(c, tx, node.file.id, bytes);
    return tx.fileNode.update({ where: { id: node.file.id }, data: { size: bytes.length, content: null, updatedById: String(c.user.id) } });
  }, { timeout: 120_000, maxWait: 10_000 });
  await trimVersions(c.prisma, node.file.id);
  changed(c, node.rootId, node.path, node.folder, node.file.id);
  return { ...fileEntry(node.rootId, node.path, saved), base64: bytes.toString('base64'), sha256: sha256(bytes) };
}

async function makeFile(c: Ctx, parentRef: WindowsFileRef, rawName: string, base64: string, occupied: 'refuse' | 'free') {
  const parentNode = await resolve(c, parentRef);
  const target = asContainer(parentNode, true);
  await mayWriteNode(c, parentNode);
  const file = await createFile(c, target.folder!, cleanName(rawName), decodeBase64(base64), occupied);
  const path = join(parentNode.path, file.name);
  changed(c, parentNode.rootId, path, target.folder, file.id);
  return { ref: { rootId: parentNode.rootId, relativePath: path }, file: fileEntry(parentNode.rootId, path, file) };
}

function resolveAddress(c: Ctx, text: string) {
  if (DRIVE_PATH.test(text)) throw new Refusal('EOUTSIDE', NO_DISK);
  const parts = text.trim().replace(/^"(.*)"$/, '$1').split(/[\\/]+/).filter(Boolean);
  const root = ROOTS.find((r) => sameName(r.name, parts[0] || ''));
  return root ? { rootId: root.id, relativePath: parts.slice(1).join('/') } : null;
}

/** Отмена и повтор. Действие над пачкой файлов возвращается целиком; сорвалось на середине — говорим, сколько успели, остальное остаётся в истории. */
async function runUndo(c: Ctx, kind: 'undo' | 'redo', disk: DiskCaller | null) {
  const userId = String(c.user.id);
  let record = takeUndo(userId, kind), done = 0;
  if (!record) throw new Refusal('ENOENT', kind === 'undo' ? 'Отменять нечего.' : 'Повторять нечего.');
  for (;;) {
    try { await undoOne(c, kind, record, disk); done++; }
    catch (err) {
      if (done && (err instanceof Refusal || err instanceof DiskError)) throw new Refusal(err.code, `Выполнено для объектов: ${done}. Дальше не вышло: ${err.message}`);
      throw err;
    }
    if (!sameStep(userId, kind, record)) return { label: stepLabel(record, done), state: undoStateOf(userId) };
    record = takeUndo(userId, kind)!;
  }
}

/** Обратная команда проходит обычный путь со всеми проверками прав */
async function undoOne(c: Ctx, kind: 'undo' | 'redo', record: UndoRecord, disk: DiskCaller | null): Promise<void> {
  const userId = String(c.user.id);
  try {
    const replay = kind === 'undo' ? record.inverse : record.forward;
    // Право — по действию, которое выполняется, а не по слову «undo»/«redo» (S27): шлюз
    // пускает отмену по «Загрузке файлов», а внутри может оказаться удаление в корзину,
    // для которого нужно «Удаление файлов и папок». Таблица прав та же, что у шлюза
    if (record.local && !disk) throw new Refusal('ELOCAL', DISK_DENIED);
    const rule = permRuleFor('POST', '/api/explorer/rpc', replay);
    for (const need of rule ? [rule, ...(rule.also || [])] : []) {
      if (!(await hasFeature(c.deps, c.user, need.perm))) throw new Refusal('EACCES', `Недостаточно прав: «${need.title}». Обратитесь к администратору.`);
    }
    const made: any = await dispatch({ ...c, replaying: true }, replay, disk && { ...disk, replaying: true });
    // Повтор создаёт файл заново, с новым номером: по старому следующая отмена приняла бы его за чужой
    const back: any = kind === 'undo' ? record.forward : record.inverse;
    if (record.local && back.itemId && made?.fileId) back.itemId = made.fileId;
  } catch (err) {
    // Запись возвращаем: отказ из-за чужой блокировки или сети не должен стирать историю
    if ((err instanceof Refusal || err instanceof DiskError) && err.code === 'ENOENT') throw new Refusal('ENOENT', 'Отменить не удалось: файл или папку с тех пор изменили.');
    moveUndo(userId, kind === 'undo' ? 'redo' : 'undo', record);
    throw err;
  }
  moveUndo(userId, kind, record);
}

/** Номера корзины Windows в общем списке отличаются приставкой: восстановить и стереть надо там, где объект лежит */
const WIN = 'win:';
async function bothBins(c: Ctx, disk: DiskCaller, request: any): Promise<unknown> {
  const ids: string[] = Array.isArray(request.ids) ? request.ids.map(String) : [];
  const own = ids.filter((id) => id.startsWith(WIN)).map((id) => id.slice(WIN.length)), rest = ids.filter((id) => !id.startsWith(WIN));
  if (request.action === 'recycleBin') {
    const [windows, server] = await Promise.all([diskBin.list(disk.owner), recycleItems(c)]);
    const items = [...windows.items.map((item) => ({ ...item, id: WIN + item.id })), ...server].sort((a, b) => String(b.deletedAt || '').localeCompare(String(a.deletedAt || '')));
    return { ...windows, supported: true, items };
  }
  if (request.action === 'recycleBinRestore' || request.action === 'recycleBinPurge') {
    const back = request.action === 'recycleBinRestore', total = { done: 0, failed: [] as Array<{ id: string; name: string; code?: string; message: string }>, renamed: [] as unknown[] };
    // Отказ в одной корзине не отменяет сделанного в другой: ответ всегда один на обе
    if (own.length) { const out = await (back ? diskBin.bringBack : diskBin.purge)(disk.owner, own); total.done += out.done; total.failed.push(...out.failed.map((row) => ({ ...row, id: WIN + row.id }))); }
    if (rest.length) try { const out = await (back ? recycleRestore : recyclePurge)(c, rest); total.done += out.done; total.failed.push(...out.failed); total.renamed.push(...out.renamed); }
    catch (error) { if (!own.length || !(error instanceof Refusal)) throw error; total.failed.push(...rest.map((id) => ({ id, name: '', message: error.message }))); }
    if (!total.done && total.failed.length === 1) throw new Refusal((total.failed[0].code || 'EEXIST') as any, total.failed[0].message);
    return total;
  }
  await diskBin.empty();
  // Без права «Удаление файлов и папок» корзина программы остаётся как есть
  return await hasFeature(c.deps, c.user, 'files.delete') ? recycleEmpty(c) : { done: 0, failed: [] };
}

/** Файлы компьютера, файлы программы или и то и другое. `disk` — null, если запрос пришёл с другого компьютера. */
async function dispatch(c: Ctx, request: WindowsFilesRequest, disk: DiskCaller | null): Promise<unknown> {
  const action = request.action;
  if (action === 'undo' || action === 'redo') return runUndo(c, action, disk);
  if (disk) {
    if (action === 'roots') return [...await diskRoots(), ...ROOTS];
    if (action.startsWith('recycleBin')) return bothBins(c, disk, request);
  }
  if (!involvesDisk(request)) return handle(c, request);
  // Без дисков (другой компьютер, не Windows) окно получает прежние пустые ответы, а адрес на диске — ясный отказ
  if (!disk) {
    if (['volumes', 'cloudRoots', 'quickAccess', 'addRoot', 'resolveAddress'].includes(action)) return handle(c, request);
    throw diskEnabled() ? new Refusal('ELOCAL', DISK_DENIED) : new Refusal('EOUTSIDE', NO_DISK);
  }
  if (involvesServer(request)) return transfer(c, disk, request);
  return diskHandle(disk, request);
}

async function handle(c: Ctx, request: WindowsFilesRequest): Promise<unknown> {
  const req = request as any;
  switch (request.action) {
    case 'roots': return ROOTS;
    case 'volumes': case 'draftTrash': return [];
    case 'cloudRoots': return { supported: false, items: [] };
    case 'quickAccess': return { supported: false, items: [] };
    case 'draftsList': return { entries: [], total: 0, nextOffset: null, unreadableCount: 0 };
    case 'addRoot': return { canceled: true };
    case 'undoState': return undoStateOf(String(c.user.id));
    case 'watch': case 'unwatch': case 'searchCancel': case 'syncLinkLocks': case 'releaseLinkLocks': return {};
    case 'list': return list(c, req);
    case 'children': return children(c, req);
    case 'stat': return entryOf(await resolve(c, req.ref));
    case 'thumbnail': return thumbnail(c, req.ref);
    case 'read': return read(c, req.ref);
    case 'fileHash': { const { sha256: hash } = await read(c, req.ref); return { sha256: hash }; }
    case 'write': return write(c, req);
    case 'publish': return makeFile(c, req.parent, req.name, req.base64, 'refuse');
    case 'createDraft': return makeFile(c, req.parent, req.name, req.base64, 'free');
    // Черновиков на сервере нет: файл создан сразу, «публикация» ничего не меняет
    case 'publishDraft': return { ref: req.ref, file: entryOf(await resolve(c, req.ref)) };
    case 'publishDraftTree': return { ref: req.ref, complete: true, published: 0, failed: [] };
    case 'createDraftFolder': case 'mkdir': { const entry = await mkdir(c, req); return { ref: { rootId: entry.rootId, relativePath: entry.relativePath }, file: entry, ...entry }; }
    case 'rename': return rename(c, req);
    case 'move': case 'copy': return moveOrCopy(c, req);
    case 'replaceCopy': return replaceCopy(c, req);
    case 'trash': return trash(c, req, false);
    case 'permanentDelete': return trash(c, req, true);
    case 'locate': return locate(c, req);
    case 'recycleBin': return { supported: true, items: await recycleItems(c) };
    case 'recycleBinRestore': return recycleRestore(c, Array.isArray(req.ids) ? req.ids.map(String) : []);
    case 'recycleBinPurge': return recyclePurge(c, Array.isArray(req.ids) ? req.ids.map(String) : []);
    case 'recycleBinEmpty':
      if (!(await hasFeature(c.deps, c.user, 'files.delete'))) throw new Refusal('EACCES', 'Недостаточно прав: «Удаление файлов и папок». Обратитесь к администратору.');
      return recycleEmpty(c);
    case 'search': return search(c, req);
    case 'resolveAddress': return resolveAddress(c, String(req.text || ''));
    case 'copyPath': return (req.refs as WindowsFileRef[]).map((r) => [rootName(r.rootId), ...String(r.relativePath).split('/').filter(Boolean)].join('\\'));
    default:
      throw new Refusal('UNSUPPORTED', 'Это действие работает только с папками компьютера и недоступно для файлов на сервере.');
  }
}

export function registerExplorerRpcRoutes(app: Express, deps: ExplorerRpcDeps): void {
  app.post('/api/explorer/rpc', async (req: Request, res: Response) => {
    // Кто действует — только из сессии: тело запроса сотрудника не называет
    const user = (req as any).authUser;
    if (!user?.id) return res.status(401).json({ ok: false, error: { code: 'EAUTH', message: 'Требуется вход в систему' } });
    const request = req.body as WindowsFilesRequest;
    if (!request || typeof request !== 'object' || typeof (request as any).action !== 'string') {
      return res.status(400).json({ ok: false, error: { code: 'EINVAL', message: 'Не указано действие' } });
    }
    const client = String(req.header('x-explorer-client') || '').slice(0, 100);
    // Закрыли окно или нажали «Остановить» — длинная копия прекращается, исходники на месте
    const gone = new AbortController();
    res.on('close', () => { if (!res.writableFinished) gone.abort(); });
    const disk: DiskCaller | null = mayUseDisk(req)
      ? { userId: String(user.id), owner: createHash('sha256').update(`${user.id}|${client}`).digest().readUInt32BE(0), signal: gone.signal, changes: [] } : null;
    try {
      if (disk && request.action === 'search' && involvesDisk(request)) {
        await locateRef(request.ref); // недоступное место — обычный отказ, а не пустой поиск
        // Найденное идёт строками JSON по мере обхода: ждать весь диск не нужно
        res.set({ 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering': 'no' });
        await searchDisk(request, gone.signal, (event) => { if (!res.destroyed) res.write(`${JSON.stringify(event)}\n`); });
        return res.end();
      }
      const c = await buildCtx(user, deps);
      const mark = undoMark();
      const data = await dispatch(c, request, disk);
      groupUndo(String(user.id), mark, (request as any).group);
      announceChanges(c, client);
      res.json({ ok: true, data, changes: [
        ...c.changes.map(({ rootId, relativePath, folderId, fileId }) => ({ rootId, relativePath, folderIds: folderId ? [folderId] : [], fileIds: fileId ? [fileId] : [] })),
        ...(disk?.changes || []),
      ] });
    } catch (err: any) {
      if (res.headersSent) { res.end(`${JSON.stringify({ requestId: (request as any).requestId, hits: [], done: true, scanned: 0, elapsedMs: 0, reason: 'error', error: { code: 'EIO', message: 'Поиск прервался. Повторите.' } })}\n`); return; }
      res.locals.refused = true;
      if (err instanceof Refusal || err instanceof DiskError) return res.json({ ok: false, error: { code: err.code, message: err.message } });
      if (disk && involvesDisk(request)) { const known = asDiskError(err); return res.json({ ok: false, error: { code: known.code, message: known.message } }); }
      console.warn('[explorer/rpc]', (request as any).action, err?.message);
      res.status(500).json({ ok: false, error: { code: 'EIO', message: 'Не удалось выполнить действие на сервере. Повторите позже.' } });
    }
  });
}
