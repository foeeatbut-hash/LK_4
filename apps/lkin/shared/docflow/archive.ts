/**
 * Архив ревизий (решение владельца 20.12.2026): когда начинается новая ревизия,
 * файл прежней выпущенной ревизии копируется в подпапку «Архив ревизий» рабочей
 * папки проекта: Рабочая/Архив ревизий/<шифр>/<имя файла>. Сам файл ревизии не
 * переносится и не удаляется — связь, замок и история остаются как были; копия
 * только сохраняет выпущенное содержимое на случай, если рабочий файл поменяют.
 *
 * Чистые функции: путь копии, признак «файл из архива» для сверки и слежения.
 */
import { relativePathProblem } from './links';

export const ARCHIVE_FOLDER = 'Архив ревизий';

/** Шифр как имя папки Windows: без запрещённых знаков, точки и пробела в конце. */
export function archiveFolderName(cipher: string): string {
  const safe = String(cipher || '').replace(/[<>:"/\\|?*\u0000-\u001f]+/g, '-').replace(/[. ]+$/g, '').trim().slice(0, 120);
  return safe || 'без шифра';
}

/** Путь копии внутри рабочей папки. */
export function archivePathOf(cipher: string, fileName: string): string {
  return `${ARCHIVE_FOLDER}/${archiveFolderName(cipher)}/${fileName}`;
}

/** Файл лежит в архиве ревизий рабочей папки: сверка и выпуск его не считают документом. */
export function isArchivePath(relativePath: string): boolean {
  const first = String(relativePath || '').replace(/\\/g, '/').split('/').filter(Boolean)[0] || '';
  return first.toLowerCase() === ARCHIVE_FOLDER.toLowerCase();
}

/** Что не так с путём копии: пусто — путь годен. */
export function archivePathProblem(relativePath: string, fileName: string): string | null {
  const problem = relativePathProblem(relativePath, fileName);
  if (problem) return problem;
  const parts = relativePath.replace(/\\/g, '/').split('/');
  if (!isArchivePath(relativePath) || parts.length < 3) return `Копия кладётся в папку «${ARCHIVE_FOLDER}/<шифр>/» рабочей папки`;
  return null;
}

/**
 * Имя выгрузки документа (ситуация «Нужно отправить заказчику PDF», макет
 * OfficeScenarios): «<шифр>_<ревизия>.<расширение>». Ревизия от выгрузки не
 * меняется. PDF LKIN сам не собирает (в редакторе Офиса нет печати в PDF, а на
 * сервере — конвертера), поэтому выгружается исходный файл с этим именем.
 */
export function exportFileName(cipher: string, revision: string, sourceName: string, ext?: string): string {
  const dot = sourceName.lastIndexOf('.');
  const sourceExt = dot > 0 ? sourceName.slice(dot + 1) : '';
  const wanted = String(ext ?? sourceExt).replace(/^\./, '').toLowerCase();
  const stem = String(cipher || '').trim() ? archiveFolderName(cipher) : (dot > 0 ? sourceName.slice(0, dot) : sourceName) || 'документ';
  const rev = String(revision || '').replace(/[<>:"/\\|?*\u0000-\u001f\s]+/g, '');
  return `${stem}${rev ? `_${rev}` : ''}${wanted ? `.${wanted}` : ''}`;
}
