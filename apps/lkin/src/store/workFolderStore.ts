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
  /** Номер папки в базе (Folder.id); null — папка этого компьютера или место без папки: список проектов, каталог */
  folderId: string | null;
  /** Адрес папки для запросов Проводника; у папок компьютера он единственный */
  folder?: { rootId: string; relativePath: string };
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
  /** Адрес папки: создать в ней можно запросом `createDraft` с этим `parent` */
  folder: { rootId: string; relativePath: string };
  /** Часть адреса для POST /api/office/files/new: `?name=…&${query}` */
  query: string;
  /** Куда ляжет файл — показать человеку */
  title: string;
  /** Почему не в открытую папку; пусто, если туда или если ничего не открыто */
  note: string;
}

/**
 * Куда класть новый документ: в рабочую папку, а если в неё нельзя — на рабочий
 * стол Windows. Папка компьютера передаётся адресом `root`+`path`, папка
 * программы — номером.
 */
export function newFilePlace(projectId: string, work: WorkFolder | null = currentWorkFolder()): NewFilePlace {
  if (work?.writable) {
    const folder = work.folder ?? { rootId: work.rootId, relativePath: work.relativePath };
    if (work.folderId) return { folder, query: `where=folder&folderId=${encodeURIComponent(work.folderId)}`, title: work.path, note: '' };
    if (!folder.rootId.startsWith('srv-')) return { folder, query: `where=disk&root=${encodeURIComponent(folder.rootId)}&path=${encodeURIComponent(folder.relativePath)}`, title: work.path, note: '' };
  }
  return {
    folder: { rootId: 'desktop', relativePath: '' },
    query: `where=desk&projectId=${encodeURIComponent(projectId)}`,
    title: 'Рабочий стол',
    note: work ? `В «${work.name}» создать файл нельзя. ${work.reason}`.trim() : '',
  };
}
