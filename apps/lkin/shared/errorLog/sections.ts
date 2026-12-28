/**
 * По каким разделам раскладываются записи.
 *
 * Правило человека: в какой программе работаем, в том разделе записи и собираются.
 * Поэтому раздел берётся из окна, где человек только что что-то сделал; у фоновых
 * запросов такого окна нет, и раздел даёт адрес запроса. Всё, что не программа,
 * лежит отдельно: интерфейс, вход, база, сервер.
 */

/** Разделы, у которых нет своей программы */
export const COMMON_SECTIONS: Record<string, string> = {
  interface: 'Интерфейс: стол, окна, Пуск',
  login: 'Вход и сеанс',
  database: 'База данных',
  server: 'Сервер программы',
  update: 'Обновление программы',
};

/** Программы, у которых адрес окна и раздел записей называются по-разному */
const SAME: Record<string, string> = {
  '': 'home', doc: 'office', sheet: 'office', pdf: 'office', 'office-doc': 'office', 'office-sheet': 'office', 'windows-file': 'office',
  'blank-template': 'blanks',
};
/** Имена разделов, которых нет среди программ «Пуска» */
export const EXTRA_TITLES: Record<string, string> = { home: 'Главная', office: 'Офис: документы, таблицы, PDF' };

/** Раздел по адресу окна: `/equipment?unit=1` → `equipment` */
export function sectionOfPath(path: unknown): string {
  const head = String(path ?? '').replace(/^#/, '').split(/[?#]/)[0].split('/').filter(Boolean)[0] || '';
  const name = SAME[head] ?? head.toLowerCase();
  return /^[a-z][a-z0-9-]{0,40}$/.test(name) ? name : 'interface';
}

/** Первая часть адреса API → раздел. Порядок важен: частное раньше общего */
const ROUTES: Array<[RegExp, string]> = [
  [/^projects\/[^/]+\/e3-(json|profile)$/, 'e3'],
  [/^projects\/[^/]+\/equipment/, 'equipment'], [/^projects\/[^/]+\/tag-board/, 'registry'], [/^projects\/[^/]+\/blanks/, 'blanks'],
  [/^(login|logout|auth|owner|test-profiles|me)(\/|$)/, 'login'],
  [/^(db|backup|admin\/sync-schema|entity-id)(\/|-|$)/, 'database'],
  [/^(releases|local\/update)(\/|$)/, 'update'],
  [/^(equipment|monoblocks|components|classes|import-profiles)/, 'equipment'], [/^(tags|tag-|registry)/, 'registry'],
  [/^(catalog|products)/, 'catalog'], [/^(e3)/, 'e3'], [/^blank/, 'blanks'],
  [/^(office|word|sheet)/, 'office'], [/^(explorer|files|file-|folders|disk|uploads?|archives?)/, 'explorer'],
  [/^(dictionaries|dictionary)/, 'directory'], [/^(chat)/, 'chat'], [/^(mail)/, 'mail'], [/^(calendar)/, 'calendar'],
  [/^(notes)/, 'notes'], [/^(translate)/, 'translate'], [/^(guide|assistant|insight)/, 'guide'],
  [/^(vdr|docflow|project-data)/, 'docflow'], [/^(builder)/, 'builder'], [/^(portal|requests)/, 'requests'], [/^(selection)/, 'selection'],
  [/^(users|roles|departments|members)/, 'users'], [/^(settings|policy|limits)/, 'settings'], [/^projects/, 'projects'],
  [/^(notifications|notif-prefs|shell|desktop|presence|open-records)/, 'interface'],
];

/** Раздел по адресу запроса; незнакомый адрес — «Сервер программы» */
export function sectionOfRoute(route: unknown): string {
  const path = String(route ?? '').replace(/^[A-Z]+\s+/, '').replace(/^\/?api\//, '').split('?')[0].toLowerCase();
  return ROUTES.find(([rule]) => rule.test(path))?.[1] || 'server';
}

/** Раздел служебной строки по её метке: «[Почта] …» → mail */
const TAGS: Array<[RegExp, string]> = [
  [/^(база|db|startup db|schema|sqlite|mysql|prisma|миграц|живые события)/i, 'database'],
  [/^(owner|setup|права|security|тестовые профили|вход|session)/i, 'login'], [/^(обновлен|release|верси)/i, 'update'],
  [/^(проводник|диск|корзина)/i, 'explorer'], [/^(почта|mail)/i, 'mail'], [/^(чат|chat)/i, 'chat'], [/^(офис|office)/i, 'office'],
  [/^(каталог|catalog)/i, 'catalog'], [/^(e3)/i, 'e3'], [/^(бланк)/i, 'blanks'], [/^(перевод)/i, 'translate'],
  [/^(тег|tag)/i, 'registry'], [/^(оборудован)/i, 'equipment'],
];
export function sectionOfLine(line: string): string {
  const tag = line.match(/^\s*\[([^\]]{1,60})\]/)?.[1] || '';
  return TAGS.find(([rule]) => rule.test(tag))?.[1] || 'server';
}

/** Имя раздела для человека; `programs` — имена программ по адресу, их знает окно */
export function sectionTitle(section: string, programs: Record<string, string> = {}): string {
  return COMMON_SECTIONS[section] || EXTRA_TITLES[section] || programs[section] || section;
}
