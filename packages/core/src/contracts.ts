// Обмен LKOUT ↔ LKIN (integration.md, раздел 6). Хранилище файлов одно — на
// сервере LKIN. Сервер LKOUT ходит к нему с ключом службы и называет,
// от чьего имени и в каком проекте действует; права решает LKIN.

export const STORAGE_OPERATIONS = [
  'createProjectFolder',
  'list',
  'stat',
  'download',
  'upload',
  'createFolder',
  'rename',
  'move',
  'delete',
] as const;
export type StorageOperation = (typeof STORAGE_OPERATIONS)[number];

export interface StorageRequest {
  /** Ключ службы LKOUT. Не ключ пользователя: пользователь тут только указан. */
  serviceKey: string;
  /** От чьего имени действуем. */
  designerId: string;
  /** Постоянный ID проекта LKOUT = ключ связи с папкой проекта в LKIN. */
  projectId: string;
  operation: StorageOperation;
  /** Путь внутри хранилища, см. designerMayAccess. */
  path: string;
  /** Остальные параметры операции (новое имя, куда переместить и т. п.). */
  args?: Record<string, unknown>;
}

export type StorageErrorCode =
  | 'unauthorized'
  | 'forbidden'
  | 'not_found'
  | 'conflict'
  | 'invalid_request'
  | 'internal';

export type StorageResponse<T = unknown> =
  | { ok: true; data: T }
  | { ok: false; error: { code: StorageErrorCode; message: string } };

// Внутренняя папка ВЕЗА: есть у каждого проекта, проектировщик её не видит.
export const INTERNAL_FOLDER_NAME = 'ВЕЗА (внутреннее)';

export interface FolderTemplateItem {
  name: string;
  /** Скрыта от проектировщика. */
  internal?: boolean;
}

// Шаблон по умолчанию; редактор шаблона — в настройках LKIN (задача 1.2).
export const DEFAULT_PROJECT_FOLDER_TEMPLATE: readonly FolderTemplateItem[] = [
  { name: 'Исходные данные' },
  { name: 'Расчёты' },
  { name: 'Подбор оборудования' },
  { name: 'Документы' },
  { name: 'Результаты ВЕЗА' },
  { name: INTERNAL_FOLDER_NAME, internal: true },
];

// Имя сравниваем без различий в регистре, пробелах и форме Unicode:
// «Веза (Внутреннее)» и «ВЕЗА  (внутреннее)» — та же папка.
function normalizeName(name: string): string {
  return name.normalize('NFC').toLowerCase().replace(/\s+/g, '');
}

const INTERNAL_NORMALIZED = normalizeName(INTERNAL_FOLDER_NAME);

export function isInternalFolderName(name: string): boolean {
  return normalizeName(name) === INTERNAL_NORMALIZED;
}

// Может ли проектировщик работать с путём. Путь: `<ID проекта>/<подпапка>/…`,
// разделитель `/` или `\`. Правила:
//  - первый сегмент — проект из списка проектировщика, иначе нет;
//  - любой сегмент «ВЕЗА (внутреннее)» — нет, на любой глубине;
//  - `.`, `..` и пустые сегменты в середине — нет: так обходят проверку.
// Здесь только правило. Что путь существует, проверяет хранилище.
export function designerMayAccess(path: string, projectIdsOfDesigner: readonly string[]): boolean {
  if (typeof path !== 'string' || path.length === 0) return false;
  const segments = path.split(/[\\/]/);
  // Один хвостовой разделитель допустим («проект/Расчёты/»).
  if (segments.length > 1 && segments[segments.length - 1] === '') segments.pop();
  if (segments.some((s) => s === '' || s === '.' || s === '..')) return false;
  const [projectId, ...rest] = segments;
  if (!projectId || !projectIdsOfDesigner.includes(projectId)) return false;
  return !rest.some(isInternalFolderName);
}
