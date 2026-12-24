/**
 * Карточка проекта: какие данные о проекте есть и как они называются для других программ.
 *
 * Один перечень на окно, сервер и поля документов. Код поля — имя, по которому значение
 * берут «Теги», «Оборудование», бланки и документы Офиса: ключ `project.<код>` записан
 * внутри файлов Word и Excel, поэтому код не меняется и не удаляется никогда, а подпись
 * менять можно. Параметры, которые администратор завёл в проекте, — с приставкой `own.`, чтобы новое поле программы не
 * совпало с уже заведённым.
 */

export type ProjectFieldType = 'text' | 'long' | 'number' | 'date' | 'choice' | 'person';

export interface ProjectFieldSpec {
  code: string;
  title: string;
  section: string;
  type: ProjectFieldType;
  /** Единица числа: хранится отдельно от значения, ключ `project.<код>.unit` */
  unit?: string;
  options?: readonly string[];
  /** Что вписать: подсказка в пустом поле */
  sample?: string;
}

export const PROJECT_SECTIONS: ReadonlyArray<{ id: string; title: string }> = [
  { id: 'main', title: 'Карточка проекта' },
  { id: 'object', title: 'Объект' },
  { id: 'contract', title: 'Договор' },
  { id: 'parties', title: 'Участники' },
  { id: 'people', title: 'Ответственные' },
  { id: 'conditions', title: 'Условия площадки' },
  { id: 'own', title: 'Параметры проекта' },
];

/** Стороны проекта: у каждой одни и те же данные, на экране это таблица */
export const PROJECT_PARTIES = [
  { code: 'customer', title: 'Заказчик' },
  { code: 'contractor', title: 'Подрядчик' },
  { code: 'designer', title: 'Проектировщик' },
  { code: 'supplier', title: 'Поставщик' },
] as const;
export const PARTY_DETAILS = [
  { suffix: '', title: 'Организация' },
  { suffix: 'Address', title: 'Адрес' },
  { suffix: 'Contact', title: 'Контактное лицо' },
  { suffix: 'Phone', title: 'Телефон' },
  { suffix: 'Email', title: 'Почта' },
] as const;

const field = (section: string, code: string, title: string, type: ProjectFieldType = 'text', more: Partial<ProjectFieldSpec> = {}): ProjectFieldSpec =>
  ({ section, code, title, type, ...more });

export const PROJECT_CARD: readonly ProjectFieldSpec[] = [
  field('main', 'name', 'Наименование'),
  field('main', 'shortName', 'Краткое название'),
  field('main', 'code', 'Код проекта'),
  field('main', 'status', 'Статус проекта', 'choice', { options: ['ACTIVE', 'ARCHIVED'] }),
  field('main', 'stage', 'Стадия', 'text', { sample: 'П, Р' }),
  field('main', 'docLanguage', 'Язык документов', 'choice', { options: ['Русский', 'Английский', 'Русский и английский'] }),
  field('main', 'description', 'Краткое описание'),
  field('main', 'info', 'Подробное описание', 'long'),

  field('object', 'siteName', 'Объект'),
  field('object', 'siteTitle', 'Титул, корпус'),
  field('object', 'siteCity', 'Город'),
  field('object', 'siteAddress', 'Адрес площадки'),

  field('contract', 'contractNo', 'Номер договора'),
  field('contract', 'contractDate', 'Дата договора', 'date'),
  field('contract', 'orderNo', 'Номер заказа'),
  field('contract', 'deliveryDate', 'Срок поставки', 'date'),

  ...PROJECT_PARTIES.flatMap((p) => PARTY_DETAILS.map((d) =>
    field('parties', `${p.code}${d.suffix}`, d.suffix ? `${p.title}: ${d.title.toLowerCase()}` : p.title))),

  field('people', 'gip', 'ГИП', 'person'),
  field('people', 'prepared', 'Разработал', 'person'),
  field('people', 'checked', 'Проверил', 'person'),
  field('people', 'approved', 'Утвердил', 'person'),

  field('conditions', 'tempMin', 'Температура наружная, мин.', 'number', { unit: '°C' }),
  field('conditions', 'tempMax', 'Температура наружная, макс.', 'number', { unit: '°C' }),
  field('conditions', 'climate', 'Климатическое исполнение', 'text', { sample: 'У1, УХЛ4' }),
  field('conditions', 'seismic', 'Сейсмичность', 'number', { unit: 'баллов' }),
  field('conditions', 'explosionZone', 'Взрывоопасная зона'),
  field('conditions', 'powerSupply', 'Питающая сеть', 'text', { sample: '3×400 В, 50 Гц' }),
];

/** Поля, которые лежат колонками самой записи проекта; остальные — строками ProjectValue */
export const PROJECT_COLUMNS = ['name', 'code', 'customer', 'contractor', 'description', 'info', 'status'] as const;
export const isProjectColumn = (code: string): boolean => (PROJECT_COLUMNS as readonly string[]).includes(code);

export const PROJECT_STATUS_TITLES: Record<string, string> = { ACTIVE: 'В работе', ARCHIVED: 'Архив' };
export const PROJECT_FIELD_TYPE_TITLES: Record<ProjectFieldType, string> = {
  text: 'Строка', long: 'Большой текст', number: 'Число', date: 'Дата', choice: 'Выбор из списка', person: 'Сотрудник',
};

const STANDARD = new Map(PROJECT_CARD.map((f) => [f.code, f]));
export const standardField = (code: string): ProjectFieldSpec | undefined => STANDARD.get(code);

const OWN_CODE = /^own\.[a-z][A-Za-z0-9]{0,59}$/;
export const isOwnCode = (code: string): boolean => OWN_CODE.test(code);

/** Из ключа `project.<путь>`: поле и его часть. Незнакомое поле — null */
export function parseProjectPath(path: string): { code: string; part: 'value' | 'unit' } | null {
  const unit = path.endsWith('.unit');
  const code = unit ? path.slice(0, -5) : path;
  const known = STANDARD.get(code);
  if (known) return unit && known.type !== 'number' ? null : { code, part: unit ? 'unit' : 'value' };
  return isOwnCode(code) ? { code, part: unit ? 'unit' : 'value' } : null;
}

const LETTERS: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p',
  р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
};

/** Код параметра из подписи: «Номер спецификации» → own.nomerSpetsifikatsii. Занятый получает номер */
export function ownCodeFrom(title: string, taken: Iterable<string>): string {
  const words = title.toLowerCase().replace(/[а-яё]/g, (c) => LETTERS[c] ?? '').split(/[^a-z0-9]+/).filter(Boolean);
  let base = words.map((w, i) => (i ? w[0].toUpperCase() + w.slice(1) : w)).join('').slice(0, 50);
  if (!/^[a-z]/.test(base)) base = `f${base}`;
  const busy = new Set([...taken].map((c) => c.toLowerCase()));
  for (let n = 1; ; n++) {
    const code = `own.${base}${n > 1 ? n : ''}`;
    if (!busy.has(code.toLowerCase())) return code;
  }
}

const TEXT_MAX = 2_000;
const LONG_MAX = 20_000;
export const PERSON_PREFIX = 'user:';

/** Привести набранное к виду, в котором оно хранится, либо объяснить отказ. Пустая строка — «не заполнено» */
export function cleanProjectValue(spec: Pick<ProjectFieldSpec, 'code' | 'title' | 'type' | 'options'>, raw: unknown): { value: string } | { error: string } {
  if (raw !== null && raw !== undefined && typeof raw !== 'string' && typeof raw !== 'number') return { error: `«${spec.title}»: значение не прочитано` };
  const value = String(raw ?? '').trim();
  if (!value) return spec.code === 'name' ? { error: 'Укажите название проекта' } : { value: '' };
  const max = spec.type === 'long' ? LONG_MAX : TEXT_MAX;
  if (value.length > max) return { error: `«${spec.title}»: не больше ${max} знаков` };
  switch (spec.type) {
    case 'number': {
      const n = value.replace(/[\s\u00a0]/g, '').replace(/^[−–]/, '-').replace(',', '.');
      return /^[-+]?\d+(\.\d+)?$/.test(n) ? { value: n.replace(/^\+/, '') } : { error: `«${spec.title}»: нужно число` };
    }
    case 'date': {
      const d = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00Z`) : null;
      return d && !Number.isNaN(d.getTime()) && d.toISOString().startsWith(value) ? { value } : { error: `«${spec.title}»: нужна дата` };
    }
    case 'choice': return spec.options?.includes(value) ? { value } : { error: `«${spec.title}»: такого варианта нет в списке` };
    default: return { value };
  }
}

/** Значение словами: дата по-русски, число с запятой, статус из списка. Человека по номеру подставляет сервер */
export function projectValueText(spec: Pick<ProjectFieldSpec, 'code' | 'type'>, value: string): string {
  if (!value) return '';
  if (spec.code === 'status') return PROJECT_STATUS_TITLES[value] ?? value;
  if (spec.type === 'date') { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value); return m ? `${m[3]}.${m[2]}.${m[1]}` : value; }
  if (spec.type === 'number') return value.replace('.', ',');
  return value;
}

/** Поле карточки, каким его отдаёт сервер */
export interface ProjectCardField extends ProjectFieldSpec {
  /** Ключ для документов и бланков */
  key: string;
  /** Как хранится; пусто — не заполнено (ноль это «0») */
  value: string;
  /** Как показать и напечатать */
  text: string;
  /** Номер записи параметра, который завёл администратор */
  ownId?: string;
  archived?: boolean;
  changed: { by: string; at: string } | null;
}

/** Правка поля: `was` — что видел человек; по нему сервер замечает правку коллеги именно в этом поле */
export type ProjectCardChanges = Record<string, { was: string; value: string }>;
export interface ProjectFieldConflict { code: string; title: string; was: string; now: string; by: string }
