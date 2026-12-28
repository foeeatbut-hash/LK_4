/** Куда ложатся документы: папка по умолчанию, её имя для человека, открыть её */
import type { BlankDocRef } from '../../../office/blank/types';
import { currentDiskFolder, folderTitle } from '../../lib/diskOffice';
import { currentWorkFolder } from '../../store/workFolderStore';
import { useWindowStore } from '../../store/windowStore';

export interface Folder extends BlankDocRef { title: string }
export { folderTitle };

/** Папка, открытая в Проводнике; нет такой — рабочий стол */
export function startFolder(): Folder {
  const open = currentDiskFolder();
  const work = currentWorkFolder();
  return open && work?.writable ? { ...open, title: work.path || folderTitle(open) } : { rootId: 'desktop', relativePath: '', title: 'Рабочий стол' };
}
export const showFolder = (ref: BlankDocRef): void => useWindowStore.getState().open(`/explorer?${new URLSearchParams({ root: ref.rootId, path: ref.relativePath })}`);
export const parentOf = (ref: BlankDocRef): BlankDocRef => ({ rootId: ref.rootId, relativePath: ref.relativePath.split('/').slice(0, -1).join('/') });
