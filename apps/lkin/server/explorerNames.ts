/**
 * Чистые правила имён Проводника: шаблон папки проекта и «ВЕЗА (внутреннее)».
 *
 * Без базы и без express, чтобы их проверял обычный скрипт, а каждый маршрут
 * (список, поиск, прямой номер, корзина, скачивание) спрашивал одно и то же.
 * Правило сравнения имён — то же, что у designerMayAccess в общем пакете
 * связи с LKOUT: «Веза (Внутреннее)» и «ВЕЗА  (внутреннее)» — одна и та же
 * папка, иначе проектировщик обходил бы запрет переименованием регистра.
 */

/** Папка, которую проектировщик не видит ни в каком виде */
export const INTERNAL_FOLDER_NAME = 'ВЕЗА (внутреннее)';

export interface FolderTemplateItem {
  name: string;
  /** Скрыта от внешнего проектировщика; ровно одна — «ВЕЗА (внутреннее)» */
  internal?: boolean;
}

/** Шаблон из плана (docs/lkin/plan.md, 1.2); администратор правит его в общих настройках */
export const DEFAULT_FOLDER_TEMPLATE: readonly FolderTemplateItem[] = [
  { name: '01 Исходные данные' },
  { name: '02 Расчёты' },
  { name: '03 Подбор' },
  { name: '04 ХОВС и спецификация' },
  { name: '05 Чертежи и BIM' },
  { name: '06 КП и заявки' },
  { name: '07 Переписка' },
  { name: INTERNAL_FOLDER_NAME, internal: true },
];

const normalize = (name: string): string => String(name ?? '').normalize('NFC').toLowerCase().replace(/\s+/g, '');
const INTERNAL_NORMALIZED = normalize(INTERNAL_FOLDER_NAME);

export const isInternalFolderName = (name: string): boolean => normalize(name) === INTERNAL_NORMALIZED;

/** Есть ли «внутреннее» среди звеньев пути (на любой глубине) */
export const pathHasInternalSegment = (path: string): boolean =>
  String(path || '').split(/[\\/]/).some(isInternalFolderName);

/**
 * Внешний проектировщик — сотрудник проектной организации, а не ВЕЗА.
 * Пока признак — роль EXTERNAL_DESIGNER или флаг пользователя; вход
 * проектировщиков в LKIN не нужен, это задел под связь с LKOUT.
 */
export const isExternalDesigner = (user: { role?: string | null; externalDesigner?: boolean } | null | undefined): boolean =>
  !!user && (user.role === 'EXTERNAL_DESIGNER' || user.externalDesigner === true);

const FORBIDDEN = /[\\/:*?"<>|]/u;

/**
 * Шаблон из настроек → список без мусора. Пустой, битый или без внутренней
 * папки шаблон не принимается молча: внутренняя папка обязана быть всегда,
 * иначе у проекта появилось бы место, где скрывать нечего, и «скрытое» стало
 * бы вопросом настроек, а не правилом.
 */
export function normalizeTemplate(raw: unknown): { items: FolderTemplateItem[]; error?: string } {
  if (!Array.isArray(raw)) return { items: [], error: 'Шаблон — список папок' };
  const items: FolderTemplateItem[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    const name = String(typeof entry === 'string' ? entry : (entry as any)?.name ?? '').trim();
    if (!name) continue;
    if (name === '.' || name === '..' || name.length > 120 || FORBIDDEN.test(name)) {
      return { items: [], error: `Имя «${name.slice(0, 40)}» нельзя: без символов \\ / : * ? " < > |` };
    }
    const key = normalize(name);
    if (seen.has(key)) return { items: [], error: `Папка «${name}» указана дважды` };
    seen.add(key);
    items.push(isInternalFolderName(name) ? { name: INTERNAL_FOLDER_NAME, internal: true } : { name });
  }
  if (items.length > 50) return { items: [], error: 'В шаблоне не больше 50 папок' };
  if (!items.some((i) => i.internal)) items.push({ name: INTERNAL_FOLDER_NAME, internal: true });
  return { items };
}

/** Как папка проекта называется в Проводнике: «<код> <название>» */
export const projectFolderName = (project: { code?: string | null; name: string }): string => {
  const code = String(project.code || '').trim();
  const name = String(project.name || '').trim();
  // Косая черта в названии разорвала бы путь на два звена
  return (code && !normalize(name).startsWith(normalize(code)) ? `${code} ${name}` : name).replace(/[\\/]+/g, '-') || 'Без названия';
};

/** Проект в архиве: папка только для чтения */
export const isArchivedProject = (project: { status?: string | null } | null | undefined): boolean => project?.status === 'ARCHIVED';

/**
 * Из дерева папок убирается «ВЕЗА (внутреннее)» со всем, что внутри, — для
 * внешнего проектировщика. Работает по списку, который уже прочитан: папка
 * считается скрытой, если она сама или любой её предок названа внутренней.
 * Файлы скрытых папок уходят вместе с ними (их список лежит внутри папки).
 */
export function withoutInternal<T extends { id: string; name: string; parentId?: string | null }>(folders: T[]): T[] {
  const byId = new Map(folders.map((f) => [f.id, f]));
  const hidden = new Map<string, boolean>();
  const isHidden = (f: T, depth = 0): boolean => {
    const known = hidden.get(f.id);
    if (known !== undefined) return known;
    hidden.set(f.id, false);
    const parent = f.parentId ? byId.get(f.parentId) : undefined;
    const result = isInternalFolderName(f.name) || (!!parent && depth < 200 && isHidden(parent, depth + 1));
    hidden.set(f.id, result);
    return result;
  };
  return folders.filter((f) => !isHidden(f));
}
