/**
 * Действия Проводника: создать, переименовать, скопировать, перенести, заменить, удалить.
 *
 * Правило одно: ошибка на любом шаге не оставляет ни потерянного файла, ни
 * половины работы.
 *
 *  • Копия сначала пишется скрытой (stage) и показывается одним действием в
 *    конце. Оборвалась — в папке ничего не появилось, а брошенное стирает та же
 *    уборка, что и недогруженные файлы.
 *  • Замена оставляет прежнее содержимое в версиях, а очень большое — в корзине.
 *  • Перенос с заменой не стирает источник, а кладёт его в корзину.
 *  • Перенос папки со всем содержимым — одна транзакция.
 */
import type { WindowsFilesRequest } from '../filesystem/contracts.js';
import {
  CATALOG_READONLY, LIGHT, LIVE, Refusal, asContainer, baseOf, changed, childFolders, claimName, cleanName, dirOf, fileByName, fileEntry, folderEntry, idOf,
  isoOf, join, mayWriteNode, notFound, ownershipIn, resolve, resolveItem, withParent, type Ctx, type Node, type Parent, type Row,
} from './explorerCore.js';
import { sameName } from './fileNames.js';
import { fileParts } from './routes/fileChunks.js';
import { copyFileContent } from './fileContentCopy.js';
import { ensureVersionTable, keepBefore, trimVersions } from './fileVersions.js';
import { ensureOfficeRevisionTable, immutableOfficeFileError, isIssuedOfficeFile } from './officeRevisions.js';
import { catalogRead } from './explorerCatalog.js';
import { eraseFile, eraseFolderTree } from './projectFolders.js';
import { rememberUndo } from './explorerUndo.js';
import { personalScopeWhere } from './fileAccess.js';
import { isInternalFolderName } from './explorerNames.js';

type Req<A extends string> = Extract<WindowsFilesRequest, { action: A }>;

/** Скрытая запись, пока копия пишется: этот тип не показывает ни один список */
const STAGE = 'EXPLORER_COPY';
/** Больше за одну копию не берём: столько же, сколько в архиве на скачивание */
const MAX_COPY = 20_000;

const isPlace = (node: Node) => node.t === 'top' || node.t === 'project' || (node.t === 'folder' && (node.folder.system || !node.path));
const nameOf = (node: Node) => baseOf(node.path);
const by = (c: Ctx) => String(c.user.id);

// ── Содержимое ────────────────────────────────────────────────────────────

export async function storeChunks(c: Ctx, tx: any, fileId: string, bytes: Buffer): Promise<void> {
  const size = Math.max(64 * 1024, await c.deps.chunkBytes());
  await tx.fileChunk.deleteMany({ where: { fileId } });
  for (let idx = 0, from = 0; from < bytes.length; idx++, from += size) {
    await tx.fileChunk.create({ data: { fileId, idx, data: bytes.subarray(from, from + size) } });
  }
}

/** Новый файл из байтов: имя занимается под замком папки, запись и содержимое — одной транзакцией */
export async function createFile(c: Ctx, parent: Row, rawName: string, bytes: Buffer, ifTaken: 'refuse' | 'free'): Promise<Row> {
  const target: Parent = { projectId: parent.projectId, folder: parent };
  // Предел куска спрашиваем до транзакции: внутри неё чужой запрос на SQLite ждал бы сам себя
  await c.deps.chunkBytes();
  return withParent(c, target, async (inside) => {
    const name = await claimName(inside, target, rawName, ifTaken);
    const file = await inside.prisma.fileNode.create({
      data: {
        name, filePath: `/explorer/${name}`, size: bytes.length, type: 'FILE', department: 'Unassigned', folderId: parent.id,
        ...ownershipIn(parent), createdById: by(c), updatedById: by(c),
      },
    });
    await storeChunks(c, inside.prisma, file.id, bytes);
    return file;
  });
}

interface Staged { id: string; size: number; type: string }

async function dropStaged(c: Ctx, ids: string[]): Promise<void> {
  for (let i = 0; i < ids.length; i += 400) {
    const part = ids.slice(i, i + 400);
    const live: Row[] = await c.prisma.fileNode.findMany({ where: { id: { in: part }, department: STAGE }, select: { id: true } });
    const own = live.map((f) => f.id);
    await c.prisma.fileChunk.deleteMany({ where: { fileId: { in: own } } });
    await c.prisma.fileNode.deleteMany({ where: { id: { in: own }, department: STAGE } });
  }
}

/**
 * Скрытая копия файла. Содержимое идёт кусками, память от размера не зависит.
 * Если источник за это время сохранили, копия собрана из двух разных версий —
 * такую не отдаём, а снимаем заново.
 */
async function stage(c: Ctx, source: { id: string; name: string }): Promise<Staged> {
  for (let attempt = 1; ; attempt++) {
    const before: Row | null = await c.prisma.fileNode.findFirst({ where: { id: source.id, ...LIVE }, select: LIGHT });
    if (!before) throw notFound(`«${source.name}» удалили, пока шло копирование.`);
    const hidden = await c.prisma.fileNode.create({
      data: { name: source.name, type: 'CHAT_FILE', department: STAGE, filePath: `/explorer-copy/${by(c)}`, size: Number(before.size) || 0, createdById: by(c), content: null },
    });
    try {
      let size = await copyFileContent(c.prisma, source.id, hidden.id);
      if (!size) {
        // Файл прежнего вида: содержимое строкой в записи — в копии оно уже кусками
        const step = Math.max(64 * 1024, await c.deps.chunkBytes());
        let idx = 0;
        for await (const part of fileParts({ id: source.id })) {
          for (let from = 0; from < part.length; from += step) {
            await c.prisma.fileChunk.create({ data: { fileId: hidden.id, idx: idx++, data: part.subarray(from, from + step) } });
          }
          size += part.length;
        }
      }
      const after: Row | null = await c.prisma.fileNode.findUnique({ where: { id: source.id }, select: { updatedAt: true } });
      if (after && isoOf(after.updatedAt) === isoOf(before.updatedAt)) return { id: hidden.id, size, type: before.type };
      if (attempt >= 3) throw new Refusal('CONFLICT', `«${source.name}» прямо сейчас сохраняют. Повторите копирование через минуту.`);
      await dropStaged(c, [hidden.id]);
    } catch (err) {
      await dropStaged(c, [hidden.id]).catch(() => null);
      throw err;
    }
  }
}

const reveal = (tx: any, c: Ctx, staged: Staged, name: string, folder: Row) => tx.fileNode.update({
  where: { id: staged.id },
  data: { name, type: staged.type, department: 'Unassigned', filePath: `/explorer/${name}`, size: staged.size, folderId: folder.id, ...ownershipIn(folder), updatedById: by(c) },
});

/** Файл с диска компьютера → папка программы. Содержимое идёт кусками, имя занимается последним. */
export async function putStream(c: Ctx, parentNode: Node, rawName: string, read: () => AsyncIterable<Buffer>, mode: 'refuse' | 'free' | 'replace', targetId?: string): Promise<{ rootId: string; relativePath: string }> {
  const target = asContainer(parentNode, true), folder = target.folder!, name = cleanName(rawName);
  await mayWriteNode(c, parentNode);
  const victim = mode === 'replace' ? await fileByName(c, folder.id, name) : null;
  if (victim) {
    if (targetId && targetId !== victim.id) throw new Refusal('CONFLICT', `В папке уже другой «${name}». Обновите список и решите ещё раз.`);
    await mayWriteNode(c, { t: 'file', rootId: parentNode.rootId, path: join(parentNode.path, victim.name), file: victim, folder });
    await mayReplace(c, victim);
  } else if (mode !== 'free') await claimName(c, target, name, 'refuse');
  const step = Math.max(64 * 1024, await c.deps.chunkBytes());
  const hidden = await c.prisma.fileNode.create({ data: { name, type: 'CHAT_FILE', department: STAGE, filePath: `/explorer-copy/${by(c)}`, size: 0, createdById: by(c), content: null } });
  try {
    let size = 0, idx = 0;
    for await (const part of read()) {
      for (let from = 0; from < part.length; from += step) await c.prisma.fileChunk.create({ data: { fileId: hidden.id, idx: idx++, data: part.subarray(from, from + step) } });
      size += part.length;
    }
    const staged = { id: hidden.id, size, type: 'FILE' };
    const made = await withParent(c, target, async (inside) => {
      if (victim) { await replaceContent(inside.prisma, c, victim, staged); return victim.name as string; }
      const free = await claimName(inside, target, name, mode === 'free' ? 'free' : 'refuse');
      await reveal(inside.prisma, c, staged, free, folder);
      return free;
    });
    if (victim) await trimVersions(c.prisma, victim.id);
    const path = join(parentNode.path, made);
    changed(c, parentNode.rootId, path, folder, victim?.id || hidden.id);
    return { rootId: parentNode.rootId, relativePath: path };
  } catch (err) { await dropStaged(c, [hidden.id]).catch(() => null); throw err; }
}

// ── Замена ────────────────────────────────────────────────────────────────

/** Всё, что надо проверить о заменяемом файле до транзакции */
export async function mayReplace(c: Ctx, victim: Row): Promise<void> {
  await ensureOfficeRevisionTable();
  if (await isIssuedOfficeFile(c.prisma, victim.id)) throw new Refusal('EACCES', immutableOfficeFileError().message);
  const why = await ensureVersionTable();
  if (why) throw new Refusal('EIO', `Не удалось подготовить хранилище версий: ${why}`);
  await refuseHeld(c, [victim.id], 'заменить');
}

/**
 * Содержимое скрытой записи становится содержимым файла. Файл остаётся собой:
 * тот же номер, ссылки, теги, пометки; прежнее содержимое — в версиях.
 *
 * Строка захватывается по updatedAt, который мы видели (S17): сохранили файл
 * из редактора — замена отказывает, а не затирает чужую работу.
 */
export async function replaceContent(tx: any, c: Ctx, victim: Row, staged: { id: string; size: number }): Promise<void> {
  const stamp = new Date(Math.max(Date.now(), new Date(victim.updatedAt).getTime() + 1));
  const claim = await tx.fileNode.updateMany({ where: { id: victim.id, updatedAt: victim.updatedAt, deletedAt: null }, data: { updatedAt: stamp } });
  if (!claim.count) throw new Refusal('CONFLICT', `«${victim.name}» только что изменили. Обновите список и повторите, чтобы не затереть чужие правки.`);
  if (await isIssuedOfficeFile(tx, victim.id)) throw new Refusal('EACCES', immutableOfficeFileError().message);
  await keepBefore(tx, { fileId: victim.id, size: Number(victim.size) || 0, userId: by(c) });
  await tx.fileChunk.deleteMany({ where: { fileId: victim.id } });
  // Куски переезжают строками, без копирования содержимого
  await tx.fileChunk.updateMany({ where: { fileId: staged.id }, data: { fileId: victim.id } });
  await tx.fileNode.update({ where: { id: victim.id }, data: { size: staged.size, content: null, updatedById: by(c) } });
  await tx.fileNode.delete({ where: { id: staged.id } });
}

/** Файл открыт на правку у коллеги: его сохранение вернуло бы старое или пропало бы вместе с файлом */
async function refuseHeld(c: Ctx, fileIds: string[], verb: string): Promise<void> {
  if (!c.deps.holderOf || !fileIds.length) return;
  for (let i = 0; i < fileIds.length; i += 400) {
    // Таблицы держателей на старой базе может не быть — тогда и держать некому
    const rows: Row[] = await c.prisma.officeHolder.findMany({ where: { fileId: { in: fileIds.slice(i, i + 400) } }, select: { fileId: true } }).catch(() => []);
    for (const row of rows) {
      const holder = await c.deps.holderOf(row.fileId).catch(() => null);
      if (!holder || holder.userId === by(c)) continue;
      const file = await c.prisma.fileNode.findUnique({ where: { id: row.fileId }, select: { name: true } });
      throw new Refusal('EBUSY', `«${file?.name || 'Файл'}» сейчас правит ${holder.name}. ${verb[0].toUpperCase()}${verb.slice(1)} можно, когда файл закроют.`);
    }
  }
}

// ── Создание и имя ────────────────────────────────────────────────────────

export async function mkdir(c: Ctx, req: Req<'mkdir'>) {
  const parentNode = await resolve(c, req.parent);
  const target = asContainer(parentNode, false);
  await mayWriteNode(c, parentNode);
  const wanted = cleanName(req.name);
  const folder = await withParent(c, target, async (inside) => inside.prisma.folder.create({
    data: { name: await claimName(inside, target, wanted, (req.action as string) === 'mkdir' ? 'refuse' : 'free'), projectId: target.projectId, parentId: target.folder?.id ?? null, ...ownershipIn(target.folder) },
  }));
  const path = join(parentNode.path, folder.name);
  changed(c, parentNode.rootId, path, target.folder);
  return folderEntry(parentNode.rootId, path, folder);
}

export async function rename(c: Ctx, req: Req<'rename'>) {
  const node = await resolveItem(c, req.ref, req.itemId);
  if (node.t === 'cat') throw CATALOG_READONLY;
  if (isPlace(node)) {
    throw new Refusal('EACCES', node.t === 'project' ? 'Папка проекта называется по проекту: переименуйте проект в программе «Проекты».' : 'Это системное место — его нельзя переименовать.');
  }
  await mayWriteNode(c, node);
  const name = cleanName(req.name);
  const parent = await resolve(c, { rootId: node.rootId, relativePath: dirOf(node.path) });
  const target = asContainer(parent, node.t === 'file');
  const id = idOf(node);
  const table = node.t === 'file' ? 'fileNode' : 'folder';
  await withParent(c, target, async (inside) => {
    await claimName(inside, target, name, 'refuse', id);
    const where = node.t === 'file' ? { id, folderId: target.folder!.id, deletedAt: null } : { id, parentId: target.folder?.id ?? null, deletedAt: null };
    const done = await inside.prisma[table].updateMany({ where, data: { name, ...(node.t === 'file' ? { updatedById: by(c) } : {}) } });
    if (!done.count) throw notFound(`«${nameOf(node)}» только что перенесли или удалили. Обновите список.`);
  });
  const path = join(dirOf(node.path), name);
  changed(c, node.rootId, node.path, target.folder, node.t === 'file' ? id : undefined);
  changed(c, node.rootId, path, target.folder, node.t === 'file' ? id : undefined);
  const oldName = nameOf(node);
  if (!c.replaying) rememberUndo(by(c), `Переименование «${oldName}»`,
    { action: 'rename', ref: { rootId: node.rootId, relativePath: node.path }, itemId: id, name },
    { action: 'rename', ref: { rootId: node.rootId, relativePath: path }, itemId: id, name: oldName });
  const row = await c.prisma[table].findUnique({ where: { id }, ...(node.t === 'file' ? { select: LIGHT } : {}) });
  return { ref: { rootId: node.rootId, relativePath: path }, entry: node.t === 'file' ? fileEntry(node.rootId, path, row) : folderEntry(node.rootId, path, row) };
}

// ── Копия и перенос ───────────────────────────────────────────────────────

/** Лежит ли `candidateId` внутри `rootId` — чтобы не перенести папку саму в себя */
async function insideFolder(db: any, candidateId: string | null, rootId: string): Promise<boolean> {
  const seen = new Set<string>();
  for (let cur = candidateId; cur && !seen.has(cur);) {
    if (cur === rootId) return true;
    seen.add(cur);
    cur = (await db.folder.findUnique({ where: { id: cur }, select: { parentId: true } }))?.parentId || null;
  }
  return false;
}

/** Папка и всё под ней, по уровням: родитель всегда раньше детей */
async function treeOf(db: any, folderId: string, where: object = {}): Promise<Row[]> {
  const out: Row[] = await db.folder.findMany({ where: { id: folderId } });
  let level = [folderId];
  while (level.length) {
    const next: Row[] = [];
    for (let i = 0; i < level.length; i += 400) next.push(...await db.folder.findMany({ where: { parentId: { in: level.slice(i, i + 400) }, ...where } }));
    out.push(...next);
    level = next.map((f) => f.id);
  }
  return out;
}

async function filesIn(db: any, folderIds: string[], where: object = LIVE): Promise<Row[]> {
  const out: Row[] = [];
  for (let i = 0; i < folderIds.length; i += 400) out.push(...await db.fileNode.findMany({ where: { folderId: { in: folderIds.slice(i, i + 400) }, ...where }, select: LIGHT }));
  return out;
}

/** Копия папки: сначала все файлы скрыто, затем папки и файлы показываются одной транзакцией */
async function copyFolder(c: Ctx, source: Row, target: Parent, name: string, ifTaken: 'refuse' | 'free'): Promise<string> {
  const tree = (await treeOf(c.prisma, source.id, { deletedAt: null, ...personalScopeWhere(c.user, c.mainAdminId) }))
    .filter((f) => !c.designer || !isInternalFolderName(f.name));
  // Скрытая папка отброшена — вместе с ней и всё, что под ней
  const kept = new Map<string, Row>();
  for (const f of tree) if (f.id === source.id || kept.has(f.parentId)) kept.set(f.id, f);
  const files = await filesIn(c.prisma, [...kept.keys()]);
  if (files.length + kept.size > MAX_COPY) throw new Refusal('E2BIG', `В папке больше ${MAX_COPY} файлов и папок: копируйте частями.`);
  const staged: Array<Staged & { from: string }> = [];
  try {
    for (const file of files) staged.push({ ...await stage(c, file), from: file.folderId });
    return await withParent(c, target, async (inside) => {
      const finalName = await claimName(inside, target, name, ifTaken);
      const made = new Map<string, Row>();
      for (const f of kept.values()) {
        const parentId = f.id === source.id ? target.folder?.id ?? null : made.get(f.parentId)!.id;
        made.set(f.id, await inside.prisma.folder.create({ data: { name: f.id === source.id ? finalName : f.name, projectId: target.projectId, parentId, ...ownershipIn(target.folder) } }));
      }
      const groups = new Map<string, Staged[]>();
      for (const s of staged) groups.set(`${s.from}|${s.type}`, [...(groups.get(`${s.from}|${s.type}`) || []), s]);
      for (const group of groups.values()) {
        const folder = made.get((group[0] as Staged & { from: string }).from)!;
        for (let i = 0; i < group.length; i += 400) {
          const part = group.slice(i, i + 400).map((s) => s.id);
          const shown = await inside.prisma.fileNode.updateMany({
            where: { id: { in: part }, department: STAGE },
            data: { type: group[0].type, department: 'Unassigned', filePath: '/explorer/', folderId: folder.id, ...ownershipIn(folder), updatedById: by(c) },
          });
          if (shown.count !== part.length) throw new Refusal('EIO', 'Копирование прервалось. В папке назначения ничего не изменилось, повторите.');
        }
      }
      return finalName;
    });
  } catch (err) {
    await dropStaged(c, staged.map((s) => s.id)).catch(() => null);
    throw err;
  }
}

/** Перенос папки: она сама, проект и раздел всего вложенного — вместе или никак */
async function moveFolder(c: Ctx, node: Extract<Node, { t: 'folder' }>, target: Parent, name: string, ifTaken: 'refuse' | 'free'): Promise<string> {
  const owner = ownershipIn(target.folder);
  const id = node.folder.id;
  // Замок и на проектах: две встречные перестановки папок иначе могли бы замкнуть дерево в кольцо
  return withParent(c, target, async (inside) => {
    const db = inside.prisma;
    if (await insideFolder(db, target.folder?.id ?? null, id)) throw new Refusal('EINVAL', 'Папку нельзя поместить саму в себя.');
    const finalName = await claimName(inside, target, name, ifTaken, id);
    const moved = await db.folder.updateMany({
      where: { id, parentId: node.folder.parentId ?? null, deletedAt: null },
      data: { parentId: target.folder?.id ?? null, name: finalName, projectId: target.projectId, ...owner },
    });
    if (!moved.count) throw notFound(`«${nameOf(node)}» только что перенесли или удалили. Обновите список.`);
    if (node.folder.projectId === target.projectId && node.folder.scope === owner.scope && (node.folder.ownerId ?? null) === owner.ownerId) return finalName;
    const all = (await treeOf(db, id)).map((f) => f.id);
    for (let i = 0; i < all.length; i += 400) {
      const part = all.slice(i, i + 400);
      await db.folder.updateMany({ where: { id: { in: part } }, data: { projectId: target.projectId, ...owner } });
      if (node.folder.scope !== owner.scope || (node.folder.ownerId ?? null) !== owner.ownerId) await db.fileNode.updateMany({ where: { folderId: { in: part } }, data: owner });
    }
    return finalName;
  }, { projects: [node.folder.projectId, target.projectId], folders: [id] });
}

export async function moveOrCopy(c: Ctx, req: Req<'move' | 'copy'>) {
  const node = await resolveItem(c, req.ref, req.itemId);
  const parentNode = await resolve(c, req.parent);
  const moving = req.action === 'move';
  const ifTaken = req.keepBoth ? 'free' : 'refuse';
  const finish = (name: string, folder: Row | null, fileId?: string) => {
    const path = join(parentNode.path, name);
    changed(c, parentNode.rootId, path, folder, fileId);
    return { ref: { rootId: parentNode.rootId, relativePath: path } };
  };
  if (node.t === 'cat') {
    // Из каталога можно только копировать файл: сам каталог не меняется
    if (moving || !node.entry) throw CATALOG_READONLY;
    const target = asContainer(parentNode, true);
    await mayWriteNode(c, parentNode);
    const file = await createFile(c, target.folder!, cleanName(req.name || node.entry.name), await catalogRead(c.prisma, node.entry), 'free');
    return finish(file.name, target.folder, file.id);
  }
  if (isPlace(node)) throw new Refusal('EACCES', 'Это системное место — его нельзя перенести или скопировать.');
  const target = asContainer(parentNode, node.t === 'file');
  if (moving) await mayWriteNode(c, node);
  await mayWriteNode(c, parentNode);
  const name = cleanName(req.name || nameOf(node));
  const id = idOf(node);
  if (node.t === 'folder' && await insideFolder(c.prisma, target.folder?.id ?? null, id)) throw new Refusal('EINVAL', 'Папку нельзя поместить саму в себя.');

  let finalName = name;
  if (node.t === 'folder') {
    finalName = moving ? await moveFolder(c, node, target, name, ifTaken) : await copyFolder(c, node.folder, target, name, ifTaken);
  } else if (node.t === 'file' && moving) {
    finalName = await withParent(c, target, async (inside) => {
      const free = await claimName(inside, target, name, ifTaken, id);
      const moved = await inside.prisma.fileNode.updateMany({
        where: { id, folderId: node.file.folderId, deletedAt: null }, data: { folderId: target.folder!.id, name: free, ...ownershipIn(target.folder), updatedById: by(c) },
      });
      if (!moved.count) throw notFound(`«${nameOf(node)}» только что перенесли или удалили. Обновите список.`);
      return free;
    });
  } else if (node.t === 'file') {
    // Занятое имя узнаём до копирования: незачем переписывать гигабайт ради отказа
    if (ifTaken === 'refuse') await claimName(c, target, name, 'refuse');
    const staged = await stage(c, { id, name });
    try {
      finalName = await withParent(c, target, async (inside) => {
        const free = await claimName(inside, target, name, ifTaken);
        await reveal(inside.prisma, c, staged, free, target.folder!);
        return free;
      });
    } catch (err) { await dropStaged(c, [staged.id]).catch(() => null); throw err; }
  }

  if (moving) changed(c, node.rootId, node.path, node.t === 'file' ? node.folder : node.t === 'folder' ? await parentRow(c, node.folder) : null, node.t === 'file' ? id : undefined);
  const out = finish(finalName, target.folder, node.t === 'file' && moving ? id : undefined);
  if (moving && !c.replaying) {
    const oldName = nameOf(node);
    rememberUndo(by(c), `Перенос «${oldName}»`,
      { action: 'move', ref: { rootId: node.rootId, relativePath: node.path }, itemId: id, parent: { rootId: parentNode.rootId, relativePath: parentNode.path }, name: finalName },
      { action: 'move', ref: out.ref, itemId: id, parent: { rootId: node.rootId, relativePath: dirOf(node.path) }, name: oldName });
  }
  return out;
}

const parentRow = (c: Ctx, folder: Row): Promise<Row | null> => folder.parentId ? c.prisma.folder.findUnique({ where: { id: folder.parentId } }) : Promise.resolve(null);

/** «Заменить» при копировании или переносе: содержимое ложится в файл, который уже есть в папке */
export async function replaceCopy(c: Ctx, req: Req<'replaceCopy'>) {
  const node = await resolveItem(c, req.ref, req.itemId);
  const parentNode = await resolve(c, req.parent);
  const target = asContainer(parentNode, true);
  const name = cleanName(req.name);
  const victim = await fileByName(c, target.folder!.id, name);
  const isFolder = (await childFolders(c, target.projectId, target.folder!.id)).some((f) => sameName(f.name, name));
  if (isFolder || node.t === 'folder') throw new Refusal('EINVAL', 'Папку заменить нельзя: выберите «Оставить оба».');
  if (node.t === 'cat' ? !node.entry || req.move : node.t !== 'file') throw node.t === 'cat' ? CATALOG_READONLY : new Refusal('EINVAL', 'Заменить можно только файл.');
  // Заменяемый файл тем временем убрали — это уже обычная копия или перенос
  if (!victim) return moveOrCopy(c, { action: req.move ? 'move' : 'copy', ref: req.ref, itemId: req.itemId, parent: req.parent, name });
  if (victim.id === idOf(node)) throw new Refusal('EINVAL', 'Это один и тот же файл.');
  if (req.targetId && req.targetId !== victim.id) throw new Refusal('CONFLICT', `В папке уже другой «${name}». Обновите список и решите ещё раз.`);
  if (req.move) await mayWriteNode(c, node);
  await mayWriteNode(c, { t: 'file', rootId: parentNode.rootId, path: join(parentNode.path, victim.name), file: victim, folder: target.folder });
  await mayReplace(c, victim);
  if (req.move && node.t === 'file') await refuseHeld(c, [node.file.id], 'перенести');

  let staged: { id: string; size: number };
  if (node.t === 'cat') {
    const bytes = await catalogRead(c.prisma, node.entry!);
    const hidden = await c.prisma.fileNode.create({ data: { name, type: 'CHAT_FILE', department: STAGE, filePath: `/explorer-copy/${by(c)}`, size: bytes.length, createdById: by(c), content: null } });
    staged = { id: hidden.id, size: bytes.length };
    await storeChunks(c, c.prisma, hidden.id, bytes);
  } else staged = await stage(c, { id: idOf(node), name });

  let binId = '';
  try {
    await withParent(c, target, async (inside) => {
      await replaceContent(inside.prisma, c, victim, staged);
      if (!req.move || node.t !== 'file') return;
      const gone = await inside.prisma.fileNode.updateMany({ where: { id: node.file.id, updatedAt: node.file.updatedAt, deletedAt: null }, data: { deletedAt: new Date(), deletedById: by(c) } });
      if (!gone.count) throw new Refusal('CONFLICT', `«${nameOf(node)}» только что изменили. Обновите список и повторите.`);
      binId = node.file.id;
    });
  } catch (err) { await dropStaged(c, [staged.id]).catch(() => null); throw err; }
  await trimVersions(c.prisma, victim.id);
  if (binId && node.t === 'file') changed(c, node.rootId, node.path, node.folder, binId);
  const path = join(parentNode.path, victim.name);
  changed(c, parentNode.rootId, path, target.folder, victim.id);
  return { ref: { rootId: parentNode.rootId, relativePath: path }, replaced: true };
}

// ── Удаление ──────────────────────────────────────────────────────────────

export async function trash(c: Ctx, req: Req<'trash' | 'permanentDelete'>, permanent: boolean) {
  const node = await resolveItem(c, req.ref, req.itemId);
  if (node.t === 'cat') throw CATALOG_READONLY;
  if (isPlace(node)) throw new Refusal('EACCES', 'Это системное место — его нельзя удалить.');
  await mayWriteNode(c, node);
  const id = idOf(node);
  if (permanent && node.t === 'file' && req.itemVersion && node.file.version !== req.itemVersion) {
    throw new Refusal('CONFLICT', `«${nameOf(node)}» изменили после того, как вы открыли папку. Обновите список: безвозвратно удаляется только то, что вы видите.`);
  }
  const fileIds = node.t === 'file' ? [id] : (await filesIn(c.prisma, (await treeOf(c.prisma, id, { deletedAt: null })).map((f) => f.id))).map((f) => f.id);
  await refuseHeld(c, fileIds, 'удалить');
  const recycleId = node.t === 'file' ? `f:${id}` : `d:${id}`;
  const parent = node.t === 'file' ? node.folder : node.t === 'folder' ? await parentRow(c, node.folder) : null;
  if (permanent) {
    if (node.t === 'file') await eraseFile(c.prisma, id);
    else await eraseFolderTree(c.prisma, id);
  } else {
    const data = { deletedAt: new Date(), deletedById: by(c) };
    const table = node.t === 'file' ? c.prisma.fileNode : c.prisma.folder;
    // Уже в корзине — то, чего человек и хотел: чужое удаление своим именем не переписываем
    await table.updateMany({ where: { id, deletedAt: null }, data });
    if (!c.replaying) rememberUndo(by(c), `Удаление «${nameOf(node)}»`,
      { action: 'trash', ref: { rootId: node.rootId, relativePath: node.path }, itemId: id },
      { action: 'recycleBinRestore', ids: [recycleId], returnTo: { rootId: node.rootId, relativePath: node.path } } as any);
  }
  changed(c, node.rootId, node.path, parent, node.t === 'file' ? id : undefined);
  return { recycleId };
}
