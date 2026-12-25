import type { WindowsFileEntry } from '../../lib/windowsFiles';
import { extensionOf, typeName } from './entryText';
export { extensionOf };

export type FolderLayout = 'extraLarge' | 'large' | 'medium' | 'small' | 'list' | 'details' | 'tiles' | 'content';
export type FolderSort = 'name' | 'modified' | 'type' | 'size';
export type FolderGroup = 'none' | 'name' | 'type' | 'date' | 'size' | 'project';
export type FolderColumn = 'name' | 'created' | 'modified' | 'type' | 'size' | 'author' | 'project' | 'storage' | 'cipher' | 'docType' | 'docRev' | 'docStatus' | 'inRegistry';

export interface FolderView {
  layout: FolderLayout;
  sort: FolderSort;
  descending: boolean;
  group: FolderGroup;
  columns: FolderColumn[];
  widths: Record<string, number>;
  checkboxes: boolean;
  extensions: boolean;
  hidden: boolean;
  /** «Компактный вид»: строки ближе друг к другу */
  compact: boolean;
}

export const VIEW_LABELS: Record<FolderLayout, string> = {
  extraLarge: 'Огромные значки', large: 'Крупные значки', medium: 'Обычные значки', small: 'Мелкие значки',
  list: 'Список', details: 'Таблица', tiles: 'Плитки', content: 'Содержимое',
};

export const FOLDER_COLUMNS: { id: FolderColumn; label: string }[] = [
  { id: 'name', label: 'Имя' }, { id: 'created', label: 'Дата создания' }, { id: 'modified', label: 'Дата изменения' }, { id: 'type', label: 'Тип' }, { id: 'size', label: 'Размер' }, { id: 'author', label: 'Автор' },
  { id: 'project', label: 'Проект' }, { id: 'storage', label: 'Хранение' },
  // Документооборот (docs/docflow-program.md, 3.2): значения даёт строка ВДР и имя по маске проекта
  { id: 'cipher', label: 'Шифр' }, { id: 'docType', label: 'Тип документа' }, { id: 'docRev', label: 'Ред.' }, { id: 'docStatus', label: 'Статус' }, { id: 'inRegistry', label: 'В реестре' },
];
const COLUMN_IDS = new Set<FolderColumn>(FOLDER_COLUMNS.map((column) => column.id));
const LAYOUTS = new Set<FolderLayout>(Object.keys(VIEW_LABELS) as FolderLayout[]);
const SORTS = new Set<FolderSort>(['name', 'modified', 'type', 'size']);
const GROUPS = new Set<FolderGroup>(['none', 'name', 'type', 'date', 'size', 'project']);

export const DEFAULT_VIEW: FolderView = {
  layout: 'details', sort: 'name', descending: false, group: 'none',
  columns: ['name', 'modified', 'type', 'size'], widths: { name: 320, modified: 160, type: 140, size: 110 },
  checkboxes: false, extensions: true, hidden: false, compact: false,
};

/** Проверяет сохранённые настройки: оставляет имя и ограничивает ширину столбцов. */
export function normalizeFolderView(value: unknown): FolderView {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { ...DEFAULT_VIEW, columns: [...DEFAULT_VIEW.columns], widths: { ...DEFAULT_VIEW.widths } };
  const input = value as Record<string, unknown>;
  const columnsInput = Array.isArray(input.columns) ? input.columns : DEFAULT_VIEW.columns;
  const columns = [...new Set(columnsInput.filter((column): column is FolderColumn => typeof column === 'string' && COLUMN_IDS.has(column as FolderColumn)))];
  if (!columns.includes('name')) columns.unshift('name');
  const widthsInput = input.widths && typeof input.widths === 'object' && !Array.isArray(input.widths) ? input.widths as Record<string, unknown> : {};
  const widths: Record<string, number> = {};
  for (const column of FOLDER_COLUMNS) {
    const width = widthsInput[column.id];
    widths[column.id] = typeof width === 'number' && Number.isFinite(width) ? Math.min(800, Math.max(60, Math.round(width))) : DEFAULT_VIEW.widths[column.id] ?? 140;
  }
  return {
    layout: LAYOUTS.has(input.layout as FolderLayout) ? input.layout as FolderLayout : DEFAULT_VIEW.layout,
    sort: SORTS.has(input.sort as FolderSort) ? input.sort as FolderSort : DEFAULT_VIEW.sort,
    descending: typeof input.descending === 'boolean' ? input.descending : DEFAULT_VIEW.descending,
    group: GROUPS.has(input.group as FolderGroup) ? input.group as FolderGroup : DEFAULT_VIEW.group,
    columns, widths,
    checkboxes: typeof input.checkboxes === 'boolean' ? input.checkboxes : DEFAULT_VIEW.checkboxes,
    extensions: typeof input.extensions === 'boolean' ? input.extensions : DEFAULT_VIEW.extensions,
    hidden: typeof input.hidden === 'boolean' ? input.hidden : DEFAULT_VIEW.hidden,
    compact: typeof input.compact === 'boolean' ? input.compact : DEFAULT_VIEW.compact,
  };
}

// Один сравниватель на всё: localeCompare с настройками собирает его заново на каждую пару, и папка на тысячи файлов вставала на секунды
const collator = new Intl.Collator('ru', { numeric: true, sensitivity: 'base' });
const byName = (a: WindowsFileEntry, b: WindowsFileEntry) => collator.compare(a.name, b.name);

/** Щелчок по столбцу: дата и размер сначала идут от большего, имя и тип — по алфавиту, как в Windows */
export const nextSort = (view: FolderView, sort: FolderSort): FolderView =>
  ({ ...view, sort, descending: view.sort === sort ? !view.descending : sort === 'modified' || sort === 'size' });

type Group = { rank: number; label: string };
const DAY = 86_400_000, KB = 1024, MB = 1024 * KB, GB = 1024 * MB;
const startOfDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
function dateGroup(value: string, now: Date): Group {
  const at = Date.parse(value);
  if (Number.isNaN(at)) return { rank: 0, label: 'Не указано' };
  const today = startOfDay(now), week = today - ((now.getDay() + 6) % 7) * DAY;
  const month = new Date(now.getFullYear(), now.getMonth(), 1).getTime(), lastMonth = new Date(now.getFullYear(), now.getMonth() - 1, 1).getTime(), year = new Date(now.getFullYear(), 0, 1).getTime();
  const steps: Array<[number, string]> = [[today + DAY, 'Позднее'], [today, 'Сегодня'], [today - DAY, 'Вчера'], [week, 'Ранее на этой неделе'], [week - 7 * DAY, 'На прошлой неделе'], [month, 'Ранее в этом месяце'], [lastMonth, 'В прошлом месяце'], [year, 'Ранее в этом году']];
  const found = steps.findIndex(([from]) => at >= from);
  return found < 0 ? { rank: 1, label: 'Давно' } : { rank: steps.length + 1 - found, label: steps[found][1] };
}
function sizeGroup(entry: WindowsFileEntry): Group {
  if (entry.kind === 'directory') return { rank: 0, label: 'Не указано' };
  const steps: Array<[number, string]> = [[0, 'Пустые (0 КБ)'], [16 * KB, 'Крошечные (0-16 КБ)'], [MB, 'Маленькие (16 КБ-1 МБ)'], [128 * MB, 'Средние (1-128 МБ)'], [GB, 'Большие (128 МБ-1 ГБ)'], [4 * GB, 'Огромные (1-4 ГБ)'], [Infinity, 'Гигантские (>4 ГБ)']];
  const at = steps.findIndex(([to]) => entry.size <= to);
  return { rank: at + 1, label: steps[at][1] };
}
/** Буквы по отрезкам, как в русской Windows */
const LETTERS: Array<[RegExp, string]> = [[/^\d/u, '0-9'], [/^[A-H]/iu, 'A-H'], [/^[I-P]/iu, 'I-P'], [/^[Q-Z]/iu, 'Q-Z'], [/^[А-ЖЁ]/iu, 'А-Ж'], [/^[З-П]/iu, 'З-П'], [/^[Р-Я]/iu, 'Р-Я']];
function groupOf(entry: WindowsFileEntry, group: FolderGroup, now: Date): Group {
  if (group === 'date') return dateGroup(entry.modifiedAt, now);
  if (group === 'size') return sizeGroup(entry);
  if (group === 'name') { const at = LETTERS.findIndex(([test]) => test.test(entry.name)); return at < 0 ? { rank: LETTERS.length, label: 'Другое' } : { rank: at, label: LETTERS[at][1] }; }
  if (group === 'type') return { rank: entry.kind === 'directory' ? 0 : 1, label: typeName(entry) };
  if (group === 'project') return { rank: 0, label: entry.projectNames?.slice().sort().join(', ') || 'Без проекта' };
  return { rank: 0, label: '' };
}
export const groupLabel = (entry: WindowsFileEntry, group: FolderGroup, now = new Date()): string => groupOf(entry, group, now).label;

export function orderedEntries(entries: WindowsFileEntry[], view: FolderView, now = new Date()): WindowsFileEntry[] {
  const way = view.descending ? -1 : 1;
  // Ключи считаются один раз на файл, а не на каждое сравнение
  const keys = new Map<WindowsFileEntry, { value: number; text: string; group: Group | null }>();
  for (const entry of entries) keys.set(entry, {
    value: view.sort === 'modified' ? Date.parse(entry.modifiedAt) || 0 : view.sort === 'size' ? entry.size : 0,
    text: view.sort === 'type' ? typeName(entry) : '', group: view.group === 'none' ? null : groupOf(entry, view.group, now),
  });
  return [...entries].sort((a, b) => {
    const x = keys.get(a)!, y = keys.get(b)!;
    // Группы дат и размеров идут от новых и больших, остальные — по порядку
    if (x.group && y.group) { const between = x.group.rank - y.group.rank || collator.compare(x.group.label, y.group.label); if (between) return view.group === 'date' || view.group === 'size' ? -between : between; }
    if ((a.kind === 'directory') !== (b.kind === 'directory')) return a.kind === 'directory' ? -1 : 1;
    return (x.value - y.value || (x.text && collator.compare(x.text, y.text)) || byName(a, b)) * way;
  });
}

export type ContentsRow = { kind: 'group'; key: string; label: string; count: number } | { kind: 'entry'; key: string; entry: WindowsFileEntry };
const contentsEntryKey = (entry: WindowsFileEntry) => entry.uiKey || entry.fileId;

/** Строки панели в том же порядке, что и клавиатурное перемещение. `entries` уже упорядочены (`orderedEntries`); у свёрнутой группы остаётся только заголовок. */
export function contentsRows(entries: WindowsFileEntry[], view: FolderView, closed?: ReadonlySet<string>, now = new Date()): ContentsRow[] {
  if (view.group === 'none') return entries.map((entry) => ({ kind: 'entry', key: contentsEntryKey(entry), entry }));
  const rows: ContentsRow[] = [];
  let header: Extract<ContentsRow, { kind: 'group' }> | null = null;
  for (const entry of entries) {
    const label = groupLabel(entry, view.group, now);
    if (!header || header.label !== label) { header = { kind: 'group', key: `group:${label}`, label, count: 0 }; rows.push(header); }
    header.count++;
    if (!closed?.has(label)) rows.push({ kind: 'entry', key: contentsEntryKey(entry), entry });
  }
  return rows;
}
