/**
 * Архив ревизий на компьютере (решение владельца 20.12.2026, п. 8).
 *
 * Когда начинается новая ревизия, файл прежней выпущенной ревизии копируется
 * в «Архив ревизий/<шифр>/» рабочей папки проекта. Копию делает мост файлов:
 * тело файла на сервер не уходит. Перед копией содержимое сверяется с
 * отпечатком выпуска — в архив попадает ровно то, что выдали; изменённый
 * после выпуска файл в архив не кладётся, человек видит причину. Сервер
 * записывает путь копии в историю ревизии (server/docflowArchive.ts).
 * Ничего не удаляется и не переносится: файл ревизии, связь и замок остаются.
 */
import { archiveFolderName, ARCHIVE_FOLDER } from '../../shared/docflow/archive';
import type { DocLinkDto, IssueDto } from '../../shared/docflow/links';
import type { ProjectFolderBinding } from './projectFolderBindings';
import { windowsFilesRequest, type WindowsFileContent, type WindowsFileEntry, type WindowsFileRef } from './windowsFiles';
import { ensureFolders, folderOfBinding, freeName, refOfLink, newGroup } from './docflowFiles';
import { docflowCall } from './docflowApi';

export type ArchiveResult = { ok: true; relativePath: string; repeated: boolean } | { ok: false; error: string };

const hasBridge = () => typeof window !== 'undefined' && !!(window as any).electron?.windowsFiles;

/** Рабочая папка для архива: та, где лежит файл ревизии, если она рабочая, иначе первая рабочая папка проекта. */
export function archiveBinding(link: Pick<DocLinkDto, 'folderKey'>, bindings: ProjectFolderBinding[], projectId: string): ProjectFolderBinding | null {
  const own = bindings.find((b) => b.locationKey === link.folderKey && b.projectId === projectId);
  if (own && (!own.purpose || own.purpose === 'work')) return own;
  return bindings.find((b) => b.projectId === projectId && b.purpose === 'work') || null;
}

/** Копирует выпущенный файл ревизии в архив и записывает это на сервере. */
export async function archiveIssuedRevision(input: {
  projectId: string; itemId: string; cipher: string; issue: IssueDto; link: DocLinkDto | null | undefined; bindings: ProjectFolderBinding[];
}): Promise<ArchiveResult> {
  const { issue, link } = input;
  if (issue.archivePath) return { ok: true, relativePath: issue.archivePath, repeated: true };
  if (!hasBridge()) return { ok: false, error: 'Архив ревизий делает программа на компьютере: в браузере нет доступа к рабочей папке.' };
  if (!link) return { ok: false, error: `Файл выпущенной ревизии ${issue.revision} не связан со строкой: копировать нечего.` };
  if (!issue.sha256) return { ok: false, error: `У выпуска ревизии ${issue.revision} нет отпечатка файла: сверить копию не с чем.` };
  const ref = await refOfLink(link, input.bindings);
  if (!ref) return { ok: false, error: 'Папка файла ревизии не найдена на этом компьютере: откройте её в Проводнике и проверьте привязку.' };
  const read = await windowsFilesRequest<WindowsFileContent>({ action: 'read', ref });
  if ('error' in read) return { ok: false, error: read.error.message };
  if (read.data.sha256 !== issue.sha256) return { ok: false, error: `Файл ревизии ${issue.revision} изменён после выпуска: в архив кладётся только выданное содержимое. Архив не сделан.` };
  const work = archiveBinding(link, input.bindings, input.projectId);
  const base = work ? await folderOfBinding(work) : null;
  if (!work || !base) return { ok: false, error: 'У проекта нет рабочей папки на этом компьютере: архив ревизий кладётся в неё.' };
  const folderPath = `${ARCHIVE_FOLDER}/${archiveFolderName(input.cipher)}`;
  try {
    const parent = await ensureFolders(base, folderPath, newGroup('archive'));
    // Та же копия уже лежит (прошлая попытка оборвалась до записи на сервере) — берём её
    let name = link.fileName;
    const existing = await windowsFilesRequest<WindowsFileEntry>({ action: 'stat', ref: { ...parent, relativePath: `${parent.relativePath}/${name}` } as WindowsFileRef });
    let sameCopy = false;
    if (existing.ok) {
      const old = await windowsFilesRequest<WindowsFileContent>({ action: 'read', ref: { ...parent, relativePath: `${parent.relativePath}/${name}` } as WindowsFileRef });
      sameCopy = !('error' in old) && old.data.sha256 === issue.sha256;
      if (!sameCopy) name = await freeName(parent, name);
    }
    if (!sameCopy) {
      const published = await windowsFilesRequest<{ ref: WindowsFileRef; file: WindowsFileContent }>({ action: 'publish', parent, name, base64: read.data.base64, draftId: `docflow-archive:${issue.id}` });
      if ('error' in published) return { ok: false, error: published.error.message };
      if (published.data.file.sha256 !== issue.sha256) return { ok: false, error: 'Копия в архиве не совпала с выпущенным файлом. Проверьте её вручную.' };
    }
    const relativePath = `${folderPath}/${name}`;
    const answer = await docflowCall<{ repeated: boolean }>('POST', `/api/vdr/items/${encodeURIComponent(input.itemId)}/archive`, {
      revisionId: issue.id, folderKey: work.locationKey, relativePath, fileName: name, sha256: issue.sha256,
    });
    if (!answer.ok) return { ok: false, error: answer.data.error || 'Копия сделана, но сервер не записал её в историю ревизии. Повторите «В архив».' };
    return { ok: true, relativePath, repeated: !!answer.data.repeated };
  } catch (e: any) {
    return { ok: false, error: e?.message || 'Архив ревизии не сделан' };
  }
}
