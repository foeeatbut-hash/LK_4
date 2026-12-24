/**
 * Событие «в папках что-то изменилось» — `explorer:changed`.
 *
 * Кто бы ни изменил файлы — Проводник, стол, редактор, почта, — открытые окна
 * узнают об этом одинаково и перечитывают список сами. В событии только номера
 * и место: имена личного и «ВЕЗА (внутреннее)» посторонним не уходят.
 */
import { broadcast, pushToUser } from './context.js';
import { isInternalFolderName } from './explorerNames.js';

export interface FilesChanged {
  rootId?: string;
  relativePath?: string;
  /** Папки, чей список изменился */
  folderIds?: Array<string | null | undefined>;
  fileIds?: Array<string | null | undefined>;
  /** Кто изменил */
  by?: string | null;
  /** Личное: событие получает только владелец */
  ownerId?: string | null;
  /** Окно, которое уже знает об изменении из ответа */
  client?: string;
}

const ids = (list: Array<string | null | undefined> = []) => [...new Set(list.filter((id): id is string => !!id))].slice(0, 200);

export function announceFiles(change: FilesChanged): void {
  const parts = String(change.relativePath || '').split('/').filter(Boolean);
  const cut = parts.findIndex(isInternalFolderName);
  const payload = {
    rootId: change.rootId || '', relativePath: (cut >= 0 ? parts.slice(0, cut) : parts).join('/'), rescan: true,
    folderIds: ids(change.folderIds), fileIds: ids(change.fileIds), by: String(change.by || ''), ...(change.client ? { client: change.client } : {}),
  };
  if (change.ownerId) pushToUser(change.ownerId, 'explorer:changed', payload);
  else broadcast('explorer:changed', payload);
}
