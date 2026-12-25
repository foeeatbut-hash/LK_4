/**
 * Действие человека — человеческой фразой.
 *
 * Журнал раньше писал то, что удобно программе: метод и адрес запроса.
 * «POST /api/files» ничего не говорит тому, кто разбирается, кто удалил
 * ведомость; а разбираются по журналу именно люди. Поэтому здесь адрес
 * превращается в фразу: «Загрузил файл», «Удалил тег», «Опубликовал релиз».
 *
 * Правила отдельным модулем, потому что у них есть правильный ответ и его
 * проверяет скрипт (scripts/test-action-log.ts). Незнакомый адрес не выдумывает
 * фразу — он честно называет действие как есть, иначе журнал начнёт врать.
 */

export interface ActionWords {
  /** Что сделал: «Загрузил файл» */
  what: string;
  /** Над чем: идентификатор или имя, если он есть в адресе */
  target: string;
  /** Куда идти смотреть */
  route: string;
}

/** Часть адреса после /api/ и до первого идентификатора */
const headOf = (path: string): string[] =>
  String(path || '').replace(/^\/api\//, '').split('?')[0].split('/').filter(Boolean);

const VERB: Record<string, string> = {
  POST: 'Создал',
  PUT: 'Изменил',
  PATCH: 'Изменил',
  DELETE: 'Удалил',
};

/** Разделы: и слово для фразы, и адрес, по которому это открыть */
const AREA: Record<string, { word: string; route: string }> = {
  projects: { word: 'проект', route: '/projects' },
  tags: { word: 'тег', route: '/registry' },
  files: { word: 'файл', route: '/explorer' },
  folders: { word: 'папку', route: '/explorer' },
  equipment: { word: 'оборудование', route: '/equipment' },
  components: { word: 'изделие', route: '/equipment' },
  'project-data': { word: 'данные документа', route: '/explorer' },
  notes: { word: 'заметку', route: '/notes' },
  calendar: { word: 'событие календаря', route: '/calendar' },
  chat: { word: 'сообщение', route: '/chat' },
  mail: { word: 'письмо', route: '/mail' },
  users: { word: 'сотрудника', route: '/users' },
  departments: { word: 'подразделение', route: '/users' },
  vdr: { word: 'строку ВДР', route: '/docflow' },
  procurement: { word: 'закупку', route: '/management' },
  updates: { word: 'обновление', route: '/settings?section=updates' },
  dictionaries: { word: 'справочник', route: '/directory' },
};

/**
 * Отдельные случаи, где глагол по методу врёт: вход — не «создание сессии», а
 * выгрузка обновления — не «создание файла».
 */
const SPECIAL: { test: (m: string, p: string[]) => boolean; what: string; route: string }[] = [
  { test: (m, p) => m === 'POST' && p[0] === 'login', what: 'Вошёл в программу', route: '/' },
  { test: (m, p) => m === 'POST' && p[0] === 'logout', what: 'Вышел из программы', route: '/' },
  { test: (m, p) => m === 'POST' && p[0] === 'auth' && p[1] === 'password', what: 'Сменил свой пароль', route: '/' },
  { test: (m, p) => p[0] === 'updates' && p[1] === 'upload', what: 'Загрузил файл обновления', route: '/settings?section=updates' },
  { test: (m, p) => m === 'POST' && p[0] === 'updates' && !p[1], what: 'Опубликовал релиз', route: '/settings?section=updates' },
  { test: (m, p) => m === 'DELETE' && p[0] === 'updates', what: 'Отозвал релиз', route: '/settings?section=updates' },
  { test: (m, p) => m === 'POST' && p[0] === 'users' && p[2] === 'permissions', what: 'Изменил права сотрудника', route: '/users' },
  { test: (m, p) => m === 'PUT' && p[0] === 'users' && p[2] === 'permissions', what: 'Изменил права сотрудника', route: '/users' },
  { test: (m, p) => m === 'POST' && p[0] === 'users' && p[2] === 'reset-password', what: 'Сбросил пароль сотрудника', route: '/users' },
  { test: (m, p) => m === 'POST' && p[0] === 'users' && p[2] === 'status', what: 'Включил или закрыл доступ сотруднику', route: '/users' },
  { test: (m, p) => m === 'PUT' && p[0] === 'users' && p[2] === 'projects', what: 'Изменил проекты сотрудника', route: '/users' },
  // Подразделения: «Создал подразделение» — по умолчанию; особые действия называем прямо
  { test: (m, p) => m === 'POST' && p[0] === 'departments' && p[1] === 'assign', what: 'Перевёл сотрудников в подразделение', route: '/users' },
  { test: (m, p) => m === 'POST' && p[0] === 'departments' && p[1] === 'undo', what: 'Отменил перевод сотрудников', route: '/users' },
  { test: (m, p) => m === 'POST' && p[0] === 'departments' && p[1] === 'legacy', what: 'Разложил сотрудников по подразделениям', route: '/users' },
  { test: (m, p) => m === 'POST' && p[0] === 'departments' && p[2] === 'archive', what: 'Отправил подразделение в архив', route: '/users' },
  { test: (m, p) => m === 'POST' && p[0] === 'departments' && p[2] === 'restore', what: 'Вернул подразделение из архива', route: '/users' },
  { test: (m, p) => m === 'PUT' && p[0] === 'departments' && p[2] === 'move', what: 'Перенёс подразделение', route: '/users' },

];

/**
 * Адреса внутри проекта (`projects/:id/tags`): действие не над проектом, а над тем,
 * что в нём. Без этого новая запись справочника значилась как «Создал проект».
 */
const IN_PROJECT: Record<string, { word: string; route: string }> = {
  tags: AREA.tags,
  dictionaries: AREA.dictionaries,
  tagging: { word: 'правила и позиции тегов', route: '/tagging' },
  systems: AREA.equipment,
  equipment: AREA.equipment,
  folders: AREA.folders,
  files: AREA.files,
  members: { word: 'состав проекта', route: '/projects' },
};

/** Заявки и переписка с проектировщиками: действие — последнее слово адреса */
const PORTAL: Record<string, string> = {
  accept: 'Принял заявку', ask: 'Задал вопрос по заявке', close: 'Закрыл заявку', publish: 'Отправил результат по заявке',
  assign: 'Назначил ответственного по заявке', files: 'Приложил файл к заявке', reply: 'Ответил проектировщику',
};

/** Идентификатор из адреса, если он там есть: по нему запись и находят */
function targetOf(parts: string[]): string {
  for (const part of parts.slice(1)) {
    if (/^[0-9a-f]{8}-[0-9a-f]{4}/i.test(part) || /^\d+\.\d+\.\d+/.test(part)) return part;
  }
  return '';
}

/**
 * Проводник шлёт все команды на один адрес, и действие видно только в теле.
 * Просмотра папок и открытия файлов здесь нет: журнал — о том, что изменили.
 */
const EXPLORER: Record<string, string> = {
  write: 'Изменил файл', publish: 'Загрузил файл', createDraft: 'Создал файл',
  mkdir: 'Создал папку', createDraftFolder: 'Создал папку', rename: 'Переименовал в Проводнике',
  move: 'Переместил в Проводнике', copy: 'Скопировал в Проводнике', trash: 'Удалил в корзину',
  permanentDelete: 'Удалил безвозвратно', recycleBinRestore: 'Вернул из корзины',
  recycleBinPurge: 'Стёр из корзины', recycleBinEmpty: 'Очистил корзину',
  archive: 'Сжал в архив', extract: 'Извлёк из архива',
  undo: 'Отменил действие в Проводнике', redo: 'Повторил действие в Проводнике',
};
const EXPLORER_READS = new Set([
  'roots', 'volumes', 'draftTrash', 'cloudRoots', 'quickAccess', 'draftsList', 'addRoot', 'undoState', 'watch', 'unwatch', 'deskPlaces',
  'searchCancel', 'syncLinkLocks', 'releaseLinkLocks', 'list', 'children', 'stat', 'thumbnail', 'read', 'fileHash',
  'publishDraft', 'publishDraftTree', 'recycleBin', 'search', 'resolveAddress', 'copyPath',
]);
const isExplorer = (p: string[]) => p[0] === 'explorer' && p[1] === 'rpc';

/** Над чем: имя файла или папки из команды Проводника */
function explorerTarget(body: any): string {
  const ref = body?.ref || body?.refs?.[0] || body?.parent;
  // Личные файлы видит только хозяин: в общем журнале их имён нет
  if (ref?.rootId === 'srv-personal') return 'личные файлы';
  const path = String(ref?.relativePath || '');
  const name = String(body?.name || body?.newName || '');
  if (body?.action === 'rename' && name) return `${path.split('/').pop() || ''} → ${name}`;
  return name && !body?.ref ? [path, name].filter(Boolean).join('/') : path;
}

export function describeAction(method: string, path: string, body?: any): ActionWords | null {
  const m = String(method || '').toUpperCase();
  if (m === 'GET' || m === 'HEAD' || m === 'OPTIONS') return null;
  const parts = headOf(path);
  if (!parts.length) return null;

  if (isExplorer(parts)) {
    const action = String(body?.action || '');
    if (EXPLORER_READS.has(action)) return null;
    // Незнакомая команда попадает в журнал как есть: молча её терять нельзя
    return { what: EXPLORER[action] || `Проводник: ${action || 'без действия'}`, target: explorerTarget(body), route: '/explorer' };
  }

  for (const s of SPECIAL) {
    if (s.test(m, parts)) return { what: s.what, target: targetOf(parts), route: s.route };
  }

  const last = parts[parts.length - 1];
  if (parts[0] === 'portal' && PORTAL[last]) return { what: PORTAL[last], target: parts[2] || '', route: '/requests' };

  const verb = VERB[m] || 'Выполнил';
  if (parts[0] === 'projects' && parts[2]) {
    const inner = IN_PROJECT[parts[2]];
    return inner
      ? { what: `${parts.length > 4 && m === 'POST' ? 'Изменил' : verb} ${inner.word}`, target: targetOf(parts), route: inner.route }
      : { what: 'Изменил проект', target: parts[1], route: '/projects' };
  }

  const area = AREA[parts[0]];
  if (!area) {
    // Незнакомый адрес не выдумывается: пишем как есть, чтобы журнал не врал
    return { what: `${verb}: ${parts.join('/')}`, target: targetOf(parts), route: '/' };
  }
  return { what: `${verb} ${area.word}`, target: targetOf(parts), route: area.route };
}

/** Адреса, которые в журнал не пишутся: они не действия человека */
const SKIP = [
  'logs', 'presence', 'notifications', 'health', 'limits', 'license',
  'guide', 'assistant', 'insight', 'translate', 'project-data/fn', 'project-data/search',
  // Куски вложения: файл на сорок мегабайт — это полторы сотни запросов, и
  // каждый оставил бы в журнале действий свою строку. Само обращение при этом
  // в журнал попадает: оно одно на весь файл
  'feedback/uploads',
  // Отметка «запись открыта» уходит из окна каждые 15 секунд, а сбой программа
  // сообщает сама (у него свой список — «Разбор обращений»): человек этого не делал
  'open-records', 'feedback/automatic-incidents',
];

export function isNoise(path: string): boolean {
  const parts = headOf(path);
  if (!parts.length) return true;
  // Предпросмотр перевода людей ничего не меняет — в журнал не пишется
  if (parts[0] === 'departments' && parts[parts.length - 1] === 'preview') return true;
  // Отметка «прочитано» ставится сама, когда открыли беседу
  if (parts[parts.length - 1] === 'read' && ['chat', 'portal', 'feedback'].includes(parts[0])) return true;
  return SKIP.includes(parts[0]) || SKIP.includes(`${parts[0]}/${parts[1]}`);
}
