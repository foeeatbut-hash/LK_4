/**
 * Прежние версии файла: общее для редакторов Flux Office и Проводника.
 *
 * Версия — это содержимое файла ДО перезаписи, поэтому откат возможен всегда,
 * а «вернуть версию» само становится новой перезаписью и тоже откатывается.
 * Раньше это жило внутри server/routes/officeFiles.ts; Проводник (запись по
 * RPC, «заменить» при загрузке) пишет те же версии теми же словами, иначе у
 * файла было бы две истории, и человек видел бы только одну из них.
 */
import { createHash, randomUUID } from 'node:crypto';
import { getPrisma } from './context.js';
import { ensureTables as ensureDbTables } from './ddl.js';
import { oncePerDatabase } from './schemaRuntime.js';
import { maxRowBytes } from './limits.js';
import { MAX_NAME, splitName } from './fileNames.js';

/** Сколько прежних версий файла держим для отката */
export const KEEP_VERSIONS = 20;
/** Файл больше этого в версии не кладём: версия лежит одной строкой в базе, как и в Flux Office */
export const MAX_VERSION_BYTES = 256 * 1024 * 1024;

/** Таблица версий на старой базе может не быть заведена: создаём по требованию. Возвращает текст ошибки или '' */
export async function ensureVersionTable(): Promise<string> {
  const prisma = getPrisma();
  try { return await oncePerDatabase(prisma, 'office-file-versions', async () => {
    try {
      await (prisma as any).fileVersion.count();
      return '';
    } catch (_) {
      const why = await ensureDbTables(prisma, [{
        table: 'FileVersion',
        cols: [
          { name: 'id', kind: 'text', pk: true },
          { name: 'fileId', kind: 'text', notNull: true, def: '', indexed: true },
          { name: 'version', kind: 'int', notNull: true, def: 0 },
          { name: 'size', kind: 'int', notNull: true, def: 0 },
          { name: 'sha256', kind: 'text', notNull: true, def: '' },
          { name: 'data', kind: 'blob' },
          { name: 'createdById', kind: 'text' },
          { name: 'createdAt', kind: 'time', notNull: true, def: 'now' },
        ],
        indexes: [{ name: 'FileVersion_file_version_idx', cols: ['fileId', 'version'] }],
      }]);
      if (why) throw Error(why);
      return '';
    }
  }); } catch (err: any) { return err?.message || String(err); }
}

/**
 * Положить прежнее содержимое в версии. Вызывается ВНУТРИ транзакции записи,
 * до замены кусков: запись и версия либо есть обе, либо нет обеих.
 *
 * Файл, который в одну строку базы не помещается, уходит отдельным файлом в
 * корзину (setAside). Раньше такая версия молча не сохранялась — или рвала
 * соединение с базой вместе со всей записью.
 */
export async function saveVersionBefore(tx: any, a: { fileId: string; before: Buffer; beforeSha: string; userId: string | null; autosave?: boolean; autosaveMs?: number }): Promise<{ version: number; kept: boolean }> {
  const last = await tx.fileVersion.findFirst({ where: { fileId: a.fileId }, orderBy: { version: 'desc' }, select: { version: true, createdAt: true } });
  const version = (last?.version ?? 0) + 1;
  const due = !a.autosave || !last || Date.now() - new Date(last.createdAt).getTime() >= (a.autosaveMs ?? 0);
  if (due && !(await fitsVersion(tx, a.before.length))) {
    await setAside(tx, a.fileId, a.userId);
    return { version: last?.version ?? 0, kept: true };
  }
  if (due) {
    await tx.fileVersion.create({
      data: { id: randomUUID(), fileId: a.fileId, version, size: a.before.length, sha256: a.beforeSha, data: a.before, createdById: a.userId },
    });
  }
  return { version: due ? version : last?.version ?? 0, kept: due };
}

async function fitsVersion(db: any, size: number): Promise<boolean> {
  const row = await maxRowBytes(db);
  return size <= (row ? Math.min(row, MAX_VERSION_BYTES) : MAX_VERSION_BYTES);
}

/**
 * Отложить прежнее содержимое большого файла в корзину отдельным файлом. Куски
 * переезжают строками, без копирования, поэтому это быстро при любом размере.
 */
async function setAside(tx: any, fileId: string, userId: string | null): Promise<void> {
  const file = await tx.fileNode.findUnique({ where: { id: fileId } });
  if (!file) return;
  const [stem, ext] = splitName(file.name);
  const when = new Date().toLocaleString('ru', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).replace(',', '').replace(/:/g, '.');
  const tail = ` (до замены ${when})${ext}`;
  const kept = await tx.fileNode.create({
    data: {
      name: `${stem.slice(0, MAX_NAME - tail.length)}${tail}`, filePath: file.filePath, size: file.size, type: file.type, department: file.department,
      scope: file.scope, ownerId: file.ownerId, folderId: file.folderId, content: file.content, createdById: file.createdById, updatedById: file.updatedById,
      deletedAt: new Date(), deletedById: userId,
    },
  });
  await tx.fileChunk.updateMany({ where: { fileId }, data: { fileId: kept.id } });
}

/**
 * Сохранить прежнее содержимое перед заменой, не читая его зря: большой файл
 * откладывается кусками и в память не попадает.
 */
export async function keepBefore(tx: any, a: { fileId: string; size: number; userId: string | null }): Promise<void> {
  if (!(await fitsVersion(tx, a.size))) { await setAside(tx, a.fileId, a.userId); return; }
  const rows: Array<{ data: Uint8Array }> = await tx.fileChunk.findMany({ where: { fileId: a.fileId }, orderBy: { idx: 'asc' }, select: { data: true } });
  let before = Buffer.concat(rows.map((r) => Buffer.from(r.data)));
  if (!rows.length) {
    const raw = String((await tx.fileNode.findUnique({ where: { id: a.fileId }, select: { content: true } }))?.content || '');
    before = Buffer.from(raw.includes(',') ? raw.slice(raw.indexOf(',') + 1) : raw, 'base64');
  }
  await saveVersionBefore(tx, { fileId: a.fileId, before, beforeSha: createHash('sha256').update(before).digest('hex'), userId: a.userId });
}

/** Старше KEEP_VERSIONS — прочь; это только откат, а не история проекта */
export async function trimVersions(db: any, fileId: string): Promise<void> {
  const old = await db.fileVersion.findMany({ where: { fileId }, orderBy: { version: 'desc' }, skip: KEEP_VERSIONS, select: { id: true } });
  if (old.length) await db.fileVersion.deleteMany({ where: { id: { in: old.map((o: any) => o.id) } } });
}
