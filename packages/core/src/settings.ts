import {
  DEFAULT_PROJECT_FOLDER_TEMPLATE,
  INTERNAL_FOLDER_NAME,
  isInternalFolderName,
  type FolderTemplateItem,
} from './contracts';
import {
  DEFAULT_LIMIT_SETTINGS,
  type LimitSettings,
  type LimitsMode,
} from './limits';
import { DEFAULT_SLA_CONFIG, type SlaConfig, type WorkCalendar } from './sla';
import {
  ALWAYS_CHECK_KEYS,
  DEFAULT_VERIFICATION_CONFIG,
  decideVerification,
  type AlwaysCheckKey,
  type ClientContext,
  type PositionFacts,
  type VerificationConfig,
  type VerificationDecision,
  type VerificationMode,
} from './verification';

// Настройки «Кабинет проектировщика» (link-programs.md, раздел 5). Хозяин —
// сервер LKOUT, меняет их только LKIN. Ядро описывает форму, значения по
// умолчанию, проверку, разницу для события `settings.changed` и снимок,
// который заявка берёт при отправке: настройки меняются, а уже отправленные
// заявки доживают по тем, с которыми их отправили.

export interface VerificationSettings {
  mode: VerificationMode;
  /** Доля выборки в режиме `risk`, 0…1 (в интерфейсе — проценты). */
  sampleRate: number;
  /** Первые N заявок нового клиента — всегда инженеру. */
  newClientRequests: number;
  /** Список «проверять всегда». Запрещённое автоматике (дымоудаление, огнестойкость, Ex, море) сюда не входит и не отключается. */
  alwaysCheck: AlwaysCheckKey[];
  /** Порог крупной установки, м³/ч. */
  largeUnitAirflowM3h: number;
}

export interface DeadlineSettings {
  /** Рабочее окно: часы начала и конца в поясе окна. Дни — пн–пт (производственный календарь поверх). */
  window: { startHour: number; endHour: number; utcOffsetMinutes: number };
  /** Принять за, рабочих часов. */
  acceptHours: number;
  /** Простой результат за, рабочих дней (день = длина окна). */
  resultDays: number;
  /** Праздники и переносы; ведёт LKIN по производственному календарю РФ. */
  calendar: { source: 'ru-production' | 'custom'; holidays: string[]; workdays: string[] };
}

export interface FileSettings {
  /** Шаблон папки проекта; внутренняя папка ВЕЗА обязательна. */
  folderTemplate: FolderTemplateItem[];
}

export interface PortalSettings {
  limits: LimitSettings;
  verification: VerificationSettings;
  deadlines: DeadlineSettings;
  files: FileSettings;
}

export const DEFAULT_PORTAL_SETTINGS: PortalSettings = {
  limits: { ...DEFAULT_LIMIT_SETTINGS },
  verification: {
    mode: DEFAULT_VERIFICATION_CONFIG.mode,
    sampleRate: DEFAULT_VERIFICATION_CONFIG.sampleRate,
    newClientRequests: DEFAULT_VERIFICATION_CONFIG.newClientRequests,
    alwaysCheck: [...DEFAULT_VERIFICATION_CONFIG.alwaysCheck],
    largeUnitAirflowM3h: DEFAULT_VERIFICATION_CONFIG.largeUnitAirflowM3h,
  },
  deadlines: {
    window: {
      startHour: DEFAULT_SLA_CONFIG.dayStartHour,
      endHour: DEFAULT_SLA_CONFIG.dayEndHour,
      utcOffsetMinutes: DEFAULT_SLA_CONFIG.utcOffsetMinutes,
    },
    acceptHours: DEFAULT_SLA_CONFIG.acceptHours,
    resultDays: DEFAULT_SLA_CONFIG.resultDays,
    calendar: { source: 'ru-production', holidays: [], workdays: [] },
  },
  files: { folderTemplate: DEFAULT_PROJECT_FOLDER_TEMPLATE.map((f) => ({ ...f })) },
};

/* ------------------------------- проверка ------------------------------- */

export interface SettingsError {
  /** Путь к полю: `limits.designerActiveRequests`. */
  path: string;
  message: string;
}

export type SettingsValidation =
  | { ok: true; settings: PortalSettings }
  | { ok: false; errors: SettingsError[] };

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const isDate = (s: unknown): s is string => {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
};

/**
 * Проверяет настройки и возвращает полный набор. Пропущенное поле берёт
 * значение по умолчанию, так что администратор может прислать только то, что
 * меняет. Неверное значение — ошибка с путём, молча подставлять нельзя: это
 * политика проверки и лимиты.
 */
export function validateSettings(candidate: unknown): SettingsValidation {
  const errors: SettingsError[] = [];
  const err = (path: string, message: string) => errors.push({ path, message });
  const input: Obj = isObj(candidate) ? candidate : {};
  if (candidate !== undefined && candidate !== null && !isObj(candidate)) err('', 'Настройки должны быть объектом.');

  const section = (key: string): Obj => {
    const v = input[key];
    if (v === undefined) return {};
    if (!isObj(v)) {
      err(key, 'Раздел настроек должен быть объектом.');
      return {};
    }
    return v;
  };
  const int = (o: Obj, path: string, key: string, def: number, min: number, max: number): number => {
    const v = o[key];
    if (v === undefined) return def;
    if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) {
      err(`${path}.${key}`, `Целое число от ${min} до ${max}.`);
      return def;
    }
    return v;
  };

  // Лимиты
  const l = section('limits');
  const d = DEFAULT_PORTAL_SETTINGS;
  let mode: LimitsMode = d.limits.mode;
  if (l.mode !== undefined) {
    if (l.mode === 'designer' || l.mode === 'organization') mode = l.mode;
    else err('limits.mode', 'Режим лимитов: designer или organization.');
  }
  const limits: LimitSettings = {
    mode,
    designerActiveRequests: int(l, 'limits', 'designerActiveRequests', d.limits.designerActiveRequests, 1, 50),
    designerPositionsPerRequest: int(l, 'limits', 'designerPositionsPerRequest', d.limits.designerPositionsPerRequest, 1, 500),
    organizationPositionsInWork: int(l, 'limits', 'organizationPositionsInWork', d.limits.organizationPositionsInWork, 1, 10_000),
  };

  // Проверка
  const v = section('verification');
  let vmode: VerificationMode = d.verification.mode;
  if (v.mode !== undefined) {
    if (v.mode === 'full' || v.mode === 'risk') vmode = v.mode;
    else err('verification.mode', 'Режим проверки: full или risk.');
  }
  let sampleRate = d.verification.sampleRate;
  if (v.sampleRate !== undefined) {
    if (typeof v.sampleRate === 'number' && v.sampleRate >= 0 && v.sampleRate <= 1) sampleRate = v.sampleRate;
    else err('verification.sampleRate', 'Доля выборки — число от 0 до 1.');
  }
  let alwaysCheck = [...d.verification.alwaysCheck];
  if (v.alwaysCheck !== undefined) {
    const list = v.alwaysCheck;
    if (Array.isArray(list) && list.every((k) => (ALWAYS_CHECK_KEYS as readonly unknown[]).includes(k))) {
      // Порядок и повторы не значимы: храним в порядке каталога ключей, чтобы разница считалась честно.
      alwaysCheck = ALWAYS_CHECK_KEYS.filter((k) => list.includes(k));
    } else {
      err('verification.alwaysCheck', `Допустимы только ключи: ${ALWAYS_CHECK_KEYS.join(', ')}.`);
    }
  }
  let large = d.verification.largeUnitAirflowM3h;
  if (v.largeUnitAirflowM3h !== undefined) {
    if (typeof v.largeUnitAirflowM3h === 'number' && v.largeUnitAirflowM3h > 0 && v.largeUnitAirflowM3h <= 1_000_000) {
      large = v.largeUnitAirflowM3h;
    } else err('verification.largeUnitAirflowM3h', 'Порог крупной установки — положительное число до 1 000 000 м³/ч.');
  }
  const verification: VerificationSettings = {
    mode: vmode,
    sampleRate,
    newClientRequests: int(v, 'verification', 'newClientRequests', d.verification.newClientRequests, 0, 100),
    alwaysCheck,
    largeUnitAirflowM3h: large,
  };

  // Сроки
  const dl = section('deadlines');
  const w = isObj(dl.window) ? dl.window : {};
  if (dl.window !== undefined && !isObj(dl.window)) err('deadlines.window', 'Окно должно быть объектом.');
  const startHour = int(w, 'deadlines.window', 'startHour', d.deadlines.window.startHour, 0, 23);
  const endHour = int(w, 'deadlines.window', 'endHour', d.deadlines.window.endHour, 1, 24);
  if (endHour <= startHour) err('deadlines.window.endHour', 'Конец окна должен быть позже начала.');
  const utcOffsetMinutes = int(w, 'deadlines.window', 'utcOffsetMinutes', d.deadlines.window.utcOffsetMinutes, -720, 840);
  let acceptHours = d.deadlines.acceptHours;
  if (dl.acceptHours !== undefined) {
    if (typeof dl.acceptHours === 'number' && dl.acceptHours > 0 && dl.acceptHours <= 80) acceptHours = dl.acceptHours;
    else err('deadlines.acceptHours', 'Часов на приём — число от 0 до 80.');
  }
  const cal = isObj(dl.calendar) ? dl.calendar : {};
  if (dl.calendar !== undefined && !isObj(dl.calendar)) err('deadlines.calendar', 'Календарь должен быть объектом.');
  const dates = (key: 'holidays' | 'workdays'): string[] => {
    const raw = cal[key];
    if (raw === undefined) return [...d.deadlines.calendar[key]];
    if (!Array.isArray(raw) || !raw.every(isDate)) {
      err(`deadlines.calendar.${key}`, 'Список дат в формате ГГГГ-ММ-ДД.');
      return [];
    }
    return [...new Set(raw)].sort();
  };
  let source = d.deadlines.calendar.source;
  if (cal.source !== undefined) {
    if (cal.source === 'ru-production' || cal.source === 'custom') source = cal.source;
    else err('deadlines.calendar.source', 'Источник календаря: ru-production или custom.');
  }
  const deadlines: DeadlineSettings = {
    window: { startHour, endHour, utcOffsetMinutes },
    acceptHours,
    resultDays: int(dl, 'deadlines', 'resultDays', d.deadlines.resultDays, 1, 30),
    calendar: { source, holidays: dates('holidays'), workdays: dates('workdays') },
  };

  // Файлы
  const f = section('files');
  let folderTemplate = d.files.folderTemplate.map((x) => ({ ...x }));
  if (f.folderTemplate !== undefined) {
    const raw = f.folderTemplate;
    const tpl: FolderTemplateItem[] = [];
    if (!Array.isArray(raw) || raw.length === 0) {
      err('files.folderTemplate', 'Шаблон папки — непустой список.');
    } else {
      const seen = new Set<string>();
      raw.forEach((it, i) => {
        const p = `files.folderTemplate[${i}]`;
        if (!isObj(it) || typeof it.name !== 'string' || it.name.trim() === '') return err(p, 'У папки должно быть имя.');
        const name = it.name.trim();
        if (/[\\/]/.test(name) || name === '.' || name === '..') {
          return err(p, 'В имени папки нельзя использовать «/», «\\», «.» и «..».');
        }
        const key = name.normalize('NFC').toLowerCase().replace(/\s+/g, '');
        if (seen.has(key)) return err(p, `Папка «${name}» повторяется.`);
        seen.add(key);
        // Внутренняя папка определяется по имени, а не по флагу из запроса: флаг нельзя «забыть».
        const internal = isInternalFolderName(name) || it.internal === true;
        tpl.push(internal ? { name, internal: true } : { name });
      });
      if (!tpl.some((x) => isInternalFolderName(x.name))) {
        err('files.folderTemplate', `В шаблоне обязательна внутренняя папка «${INTERNAL_FOLDER_NAME}».`);
      } else {
        folderTemplate = tpl;
      }
    }
  }

  if (errors.length) return { ok: false, errors };
  return { ok: true, settings: { limits, verification, deadlines, files: { folderTemplate } } };
}

/* ------------------------------ разница ------------------------------ */

export interface SettingsChange {
  path: string;
  before: unknown;
  after: unknown;
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

// Сравниваем по листьям; массивы (список «всегда», календарь, шаблон папки) — целиком:
// «было → стало» для списка читается как список.
function walk(path: string, a: unknown, b: unknown, out: SettingsChange[]): void {
  if (isObj(a) && isObj(b)) {
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
      walk(path ? `${path}.${key}` : key, a[key], b[key], out);
    }
    return;
  }
  if (!same(a, b)) out.push({ path, before: a, after: b });
}

/** Что изменилось между двумя наборами: для события `settings.changed` («кто» добавляет вызывающий). */
export function diffSettings(before: PortalSettings, after: PortalSettings): SettingsChange[] {
  const out: SettingsChange[] = [];
  walk('', before, after, out);
  return out;
}

/* ---------------------- снимок для заявки ---------------------- */

export interface FrozenSettings {
  /** Версия формы снимка: нужна, когда в настройках появятся новые поля. */
  version: 1;
  settings: PortalSettings;
  /** Отпечаток содержимого: по нему видно, что у двух заявок одни настройки. */
  fingerprint: string;
}

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null) {
    Object.freeze(value);
    for (const v of Object.values(value)) deepFreeze(v);
  }
  return value;
}

function canon(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v ?? null);
  if (Array.isArray(v)) return `[${v.map(canon).join(',')}]`;
  const o = v as Obj;
  return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${canon(o[k])}`).join(',')}}`;
}

function fnv(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

/**
 * Снимок настроек, который фиксируется в заявке при отправке. Это глубокая
 * замороженная копия: правка настроек после отправки её не меняет, а случайная
 * правка снимка в коде — ошибка. Политика проверки, лимиты и сроки заявки
 * берутся только из снимка.
 */
export function freezeSettingsForRequest(settings: PortalSettings): FrozenSettings {
  const copy = JSON.parse(JSON.stringify(settings)) as PortalSettings;
  return deepFreeze({ version: 1 as const, settings: copy, fingerprint: fnv(canon(copy)) });
}

/* ------------- настройки → конфигурации правил ядра -------------- */

type SettingsSource = PortalSettings | FrozenSettings;
const plain = (s: SettingsSource): PortalSettings => ('settings' in s ? s.settings : s);

/** Конфигурация `decideVerification`; порог крупной установки — из настроек, не константа. */
export function verificationConfigFromSettings(source: SettingsSource): VerificationConfig {
  const v = plain(source).verification;
  return {
    mode: v.mode,
    alwaysCheck: v.alwaysCheck,
    newClientRequests: v.newClientRequests,
    sampleRate: v.sampleRate,
    sampleSalt: DEFAULT_VERIFICATION_CONFIG.sampleSalt,
    largeUnitAirflowM3h: v.largeUnitAirflowM3h,
  };
}

/** Решение о проверке по снимку настроек заявки. */
export function decideVerificationFor(
  source: SettingsSource,
  position: PositionFacts,
  client: ClientContext,
): VerificationDecision {
  return decideVerification(position, client, verificationConfigFromSettings(source));
}

export function limitSettingsFrom(source: SettingsSource): LimitSettings {
  return plain(source).limits;
}

export function slaConfigFromSettings(source: SettingsSource): SlaConfig {
  const d = plain(source).deadlines;
  return {
    utcOffsetMinutes: d.window.utcOffsetMinutes,
    dayStartHour: d.window.startHour,
    dayEndHour: d.window.endHour,
    acceptHours: d.acceptHours,
    resultDays: d.resultDays,
  };
}

export function calendarFromSettings(source: SettingsSource): WorkCalendar {
  const c = plain(source).deadlines.calendar;
  return { holidays: c.holidays, workdays: c.workdays };
}
