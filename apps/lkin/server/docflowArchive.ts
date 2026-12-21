/**
 * Архив ревизий на сервере (решение владельца 20.12.2026, п. 8).
 *
 * Тело файла на сервер не передаётся, как и при выпуске: копию в «Архив
 * ревизий» рабочей папки делает мост файлов на компьютере человека (src/lib/
 * docflowArchive.ts), а сервер записывает в историю ревизии, где лежит копия.
 * Сервер принимает запись, только если копия — то самое выпущенное
 * содержимое: её отпечаток равен отпечатку выпуска. Ничего не удаляется и не
 * переносится: файл ревизии, его связь и замок остаются на месте.
 */
import { archivePathProblem } from '../shared/docflow/archive.js';
import { purposeAllows } from '../shared/docflow/links.js';
import { projectBindingsOf } from './routes/projectFolderBindings.js';

const SHA = /^[0-9a-f]{64}$/;

export class ArchiveError extends Error {
  constructor(message: string, readonly status = 400) { super(message); this.name = 'ArchiveError'; }
}

export interface ArchiveInput { revisionId: string; folderKey: string; relativePath: string; fileName: string; sha256: string }

/** Выпущенная ревизия строки, которую можно положить в архив: действующий выпуск с отпечатком. */
async function issuedRecord(db: any, itemId: string, revisionId: string) {
  const record = await db.docRegisterItemRevision.findUnique({ where: { id: revisionId } });
  if (!record || record.itemId !== itemId) throw new ArchiveError('Выпуск не найден у этой строки', 404);
  if (record.undoneAt || !record.issuedKey) throw new ArchiveError(`Ревизия ${record.revision} не выпущена: в архив кладётся только выпущенный файл`, 422);
  if (!SHA.test(String(record.sha256 || ''))) throw new ArchiveError(`У выпуска ревизии ${record.revision} нет отпечатка файла: сверить копию не с чем`, 422);
  return record;
}

/** Записывает, где лежит архивная копия выпущенной ревизии. Повтор с тем же путём — тот же итог. */
export async function recordArchive(prisma: any, itemId: string, input: ArchiveInput, actorId: string) {
  const sha256 = String(input.sha256 || '').toLowerCase();
  if (!SHA.test(sha256)) throw new ArchiveError('Не получен отпечаток архивной копии');
  const problem = archivePathProblem(String(input.relativePath || ''), String(input.fileName || ''));
  if (problem) throw new ArchiveError(problem);
  const item = await prisma.docRegisterItem.findUnique({ where: { id: itemId } });
  if (!item) throw new ArchiveError('Строка реестра уже удалена', 404);
  const bindings = await projectBindingsOf(prisma, item.projectId);
  const place = bindings.find((b) => b.locationKey === input.folderKey);
  if (!place) throw new ArchiveError('Папка архива не привязана к проекту строки', 422);
  if (!purposeAllows('file', place.purpose) || place.purpose === 'issue') throw new ArchiveError('Архив ревизий лежит в рабочей папке проекта', 422);
  const relativePath = input.relativePath.split(/[\\/]+/).join('/');
  return prisma.$transaction(async (db: any) => {
    const record = await issuedRecord(db, itemId, String(input.revisionId || ''));
    if (sha256 !== String(record.sha256).toLowerCase()) throw new ArchiveError(`Копия не совпадает с выпущенным файлом ревизии ${record.revision}: файл изменили после выпуска. Архив не записан.`, 422);
    if (record.archivePath) {
      if (record.archiveFolderKey === input.folderKey && record.archivePath.toLowerCase() === relativePath.toLowerCase()) return { record, repeated: true };
      throw new ArchiveError(`Ревизия ${record.revision} уже лежит в архиве: ${record.archivePath}`, 409);
    }
    const written = await db.docRegisterItemRevision.update({
      where: { id: record.id },
      data: { archiveFolderKey: input.folderKey, archivePath: relativePath, archiveSha256: sha256, archivedAt: new Date(), archivedById: actorId || null },
    });
    return { record: written, repeated: false };
  });
}
