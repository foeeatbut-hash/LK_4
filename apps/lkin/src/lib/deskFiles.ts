/**
 * Файлы настоящего рабочего стола Windows — значками стола LK-in.
 *
 * Стол Windows складывается из двух папок: личной и общей для всех, кто
 * работает за этим компьютером. Обе приходят от «Проводника» корнями `desktop`
 * и `publicDesktop`; где они лежат на самом деле (OneDrive, другой диск),
 * решает он. Здесь — только что показать и под каким именем.
 *
 * Без React и сети: проверяется scripts/test-desk-files.ts.
 */
import type { WindowsFileEntry, WindowsFileRef, WindowsRoot } from './windowsFiles';
import type { DeskItem } from './desktop';

export interface DeskFile extends DeskItem { ref: WindowsFileRef; entry: WindowsFileEntry }

/** Служебное, что Windows держит на столе и сама же прячет */
const SERVICE = /^(desktop\.ini|thumbs\.db|\.ds_store|~\$.*)$/i;
const SHORTCUT = /\.(lnk|url)$/i;

export const isShortcut = (entry: Pick<WindowsFileEntry, 'name' | 'kind'>): boolean => entry.kind === 'link' || SHORTCUT.test(entry.name);

/** Подпись: у ярлыка расширения не видно и в Windows; у файла оно говорит, что внутри */
export const deskLabel = (entry: Pick<WindowsFileEntry, 'name' | 'kind'>): string =>
  (entry.kind === 'directory' ? entry.name : entry.name.replace(SHORTCUT, ''));

/** Набранное в поле имени — в имя файла: скрытое расширение ярлыка возвращается */
export function renamedTo(entry: Pick<WindowsFileEntry, 'name' | 'kind'>, typed: string): string {
  const name = typed.trim();
  const hidden = entry.kind === 'directory' ? '' : SHORTCUT.exec(entry.name)?.[0] || '';
  return name && hidden && !name.toLowerCase().endsWith(hidden.toLowerCase()) ? name + hidden : name;
}

/**
 * Чем значок помнит своё место. Имя, а не номер файла: у стола в OneDrive файл
 * один и тот же на двух компьютерах, а номера у него разные. Регистр Windows не
 * различает — не различаем и мы.
 */
export const deskId = (name: string, shared: boolean): string => `${shared ? 'all' : 'my'}:${name.toLowerCase()}`;

export function deskFile(entry: WindowsFileEntry, rootId: string, shared: boolean): DeskFile {
  return {
    id: deskId(entry.name, shared), kind: entry.kind === 'directory' ? 'folder' : 'file',
    name: deskLabel(entry), shared, size: entry.size, updatedAt: entry.modifiedAt,
    ref: { rootId, relativePath: entry.relativePath }, entry,
  };
}

/** Что лежит на столе. Черновики прежних версий и скрытое не показываем */
export function deskFiles(lists: { root: WindowsRoot; shared: boolean; entries: WindowsFileEntry[] }[]): DeskFile[] {
  const seen = new Set<string>();
  return lists.flatMap(({ root, shared, entries }) => entries
    .filter((e) => !e.hidden && !e.draftId && !SERVICE.test(e.name))
    .map((e) => deskFile(e, root.id, shared)))
    .filter((f) => !seen.has(f.id) && !!seen.add(f.id));
}

export const deskRoots = (roots: WindowsRoot[]): { root: WindowsRoot; shared: boolean }[] =>
  roots.filter((r) => r.kind === 'desktop' || r.kind === 'publicDesktop').map((root) => ({ root, shared: root.kind === 'publicDesktop' }));

/** «Отчёт.docx» занято — «Отчёт (2).docx», как в Windows */
export function freeName(name: string, taken: Iterable<string>): string {
  const used = new Set([...taken].map((n) => n.toLowerCase()));
  if (!used.has(name.toLowerCase())) return name;
  const dot = name.lastIndexOf('.');
  const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
  for (let n = 2; ; n++) if (!used.has(`${stem} (${n})${ext}`.toLowerCase())) return `${stem} (${n})${ext}`;
}

/** Места помнятся и для файлов другого компьютера, но не бесконечно */
export function trimCells<T>(cells: Record<string, T>, present: Iterable<string>, max = 1500): Record<string, T> {
  const keys = Object.keys(cells);
  if (keys.length <= max) return cells;
  const here = new Set(present);
  const extra = new Set(keys.filter((k) => !here.has(k)).slice(0, keys.length - max));
  return Object.fromEntries(Object.entries(cells).filter(([k]) => !extra.has(k)));
}
