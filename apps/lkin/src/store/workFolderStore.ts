/**
 * Папка, в которой человек сейчас работает.
 *
 * Временных файлов в программе нет: новый документ сразу ложится туда, где
 * человек находится. Знает это только Проводник, а создают документы и
 * редакторы Офиса, и меню стола. Поэтому Проводник сообщает своё место сюда, а
 * остальные спрашивают здесь и сами место не угадывают.
 *
 * Окон Проводника бывает несколько: рабочей считается папка того, в котором
 * работали последним. Закрыли его — рабочей становится папка предыдущего.
 */
import { create } from 'zustand';

export interface WorkFolder {
  /** Номер папки (Folder.id); null — место без папки: «Главная», список проектов, каталог */
  folderId: string | null;
  rootId: string;
  relativePath: string;
  /** Имя папки и путь для показа человеку: «Мои файлы › Отчёты» */
  name: string;
  path: string;
  writable: boolean;
  /** Почему писать нельзя; у доступной папки пусто */
  reason: string;
}

interface WorkFolderState {
  /** Последнее — рабочее */
  open: Array<{ windowId: string; folder: WorkFolder }>;
  /** Проводник сообщает своё место. `front` — человек только что работал в этом окне */
  report: (windowId: string, folder: WorkFolder | null, front?: boolean) => void;
  forget: (windowId: string) => void;
}

export const useWorkFolderStore = create<WorkFolderState>((set) => ({
  open: [],
  report: (windowId, folder, front = true) => set((s) => {
    const at = s.open.findIndex((o) => o.windowId === windowId);
    if (!folder) return at < 0 ? s : { open: s.open.filter((o) => o.windowId !== windowId) };
    const same = at >= 0 && JSON.stringify(s.open[at].folder) === JSON.stringify(folder);
    if (same && (!front || at === s.open.length - 1)) return s;
    if (at >= 0 && !front) return { open: s.open.map((o, i) => (i === at ? { windowId, folder } : o)) };
    return { open: [...s.open.filter((o) => o.windowId !== windowId), { windowId, folder }] };
  }),
  forget: (windowId) => set((s) => (s.open.some((o) => o.windowId === windowId) ? { open: s.open.filter((o) => o.windowId !== windowId) } : s)),
}));

const last = (s: WorkFolderState): WorkFolder | null => s.open[s.open.length - 1]?.folder ?? null;
/** Вне компонентов: рабочая папка прямо сейчас */
export const currentWorkFolder = (): WorkFolder | null => last(useWorkFolderStore.getState());
export const useWorkFolder = (): WorkFolder | null => useWorkFolderStore(last);

export interface NewFilePlace {
  /** Часть адреса для POST /api/office/files/new: `?name=…&${query}` */
  query: string;
  /** Куда ляжет файл — показать человеку */
  title: string;
  /** Почему не в открытую папку; пусто, если туда или если ничего не открыто */
  note: string;
}

/** Куда класть новый документ: в рабочую папку, а если в неё нельзя — на рабочий стол */
export function newFilePlace(projectId: string, folder: WorkFolder | null = currentWorkFolder()): NewFilePlace {
  if (folder?.folderId && folder.writable) {
    return { query: `where=folder&folderId=${encodeURIComponent(folder.folderId)}`, title: folder.path, note: '' };
  }
  return {
    query: `where=desk&projectId=${encodeURIComponent(projectId)}`,
    title: 'Рабочий стол',
    note: folder ? `В «${folder.name}» создать файл нельзя. ${folder.reason}`.trim() : '',
  };
}
