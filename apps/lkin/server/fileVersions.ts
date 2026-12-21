/**
 * Прежние версии файла: общее для редакторов Flux Office и Проводника.
 *
 * Версия — это содержимое файла ДО перезаписи, поэтому откат возможен всегда,
 * а «вернуть версию» само становится новой перезаписью и тоже откатывается.
 * Раньше это жило внутри server/routes/officeFiles.ts; Проводник (запись по
 * RPC, «заменить» при загрузке) пишет те же версии теми же словами, иначе у
 * файла было бы две истории, и человек видел бы только одну из них.
 */
import { randomUUID } from 'node:crypto';
import { getPrisma } from './context.js';
import { ensureTables as ensureDbTables } from './ddl.js';
import { oncePerDatabase } from './schemaRuntime.js';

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
 * Возвращает номер версии или 0, если версию не кладём (файл больше предела).
 */
export async function saveVersionBefore(tx: any, a: { fileId: string; before: Buffer; beforeSha: string; userId: string | null; autosave?: boolean; autosaveMs?: number }): Promise<{ version: number; kept: boolean }> {
  const last = await tx.fileVersion.findFirst({ where: { fileId: a.fileId }, orderBy: { version: 'desc' }, select: { version: true, createdAt: true } });
  const version = (last?.version ?? 0) + 1;
  const keep = (!a.autosave || !last || Date.now() - new Date(last.createdAt).getTime() >= (a.autosaveMs ?? 0)) && a.before.length <= MAX_VERSION_BYTES;
  if (keep) {
    await tx.fileVersion.create({
      data: { id: randomUUID(), fileId: a.fileId, version, size: a.before.length, sha256: a.beforeSha, data: a.before, createdById: a.userId },
    });
  }
  return { version: keep ? version : last?.version ?? 0, kept: keep };
}

/** Старше KEEP_VERSIONS — прочь; это только откат, а не история проекта */
export async function trimVersions(db: any, fileId: string): Promise<void> {
  const old = await db.fileVersion.findMany({ where: { fileId }, orderBy: { version: 'desc' }, skip: KEEP_VERSIONS, select: { id: true } });
  if (old.length) await db.fileVersion.deleteMany({ where: { id: { in: old.map((o: any) => o.id) } } });
}
