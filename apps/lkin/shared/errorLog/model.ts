/**
 * Договор программы «Ошибки»: что записывают окно и сервер и что лежит в базе.
 *
 * Запись отвечает на вопросы «что случилось», «где человек работал», «откуда и
 * куда шёл запрос», «чем кончилось». Чистый модуль: его читают окно и сервер.
 */

export type LogLevel = 'error' | 'warn' | 'info';

/**
 * bug — ошибка; freeze — окно или сервер не отвечали; lag — ответили, но медленно;
 * refusal — программа отказала намеренно (нет права, запись изменил коллега);
 * report — написал сотрудник; action — обычное действие; service — служебная строка.
 */
export const LOG_KINDS = ['bug', 'freeze', 'lag', 'refusal', 'report', 'action', 'service'] as const;
export type LogKind = typeof LOG_KINDS[number];
/** Собираются в одинаковые: их разбирает администратор. Остальное видно только в журнале */
export const PROBLEM_KINDS: readonly LogKind[] = ['bug', 'freeze', 'lag', 'refusal', 'report'];
/** Об этом администратору приходит уведомление */
export const NOTIFY_KINDS: readonly LogKind[] = ['bug', 'freeze', 'report'];

export const KIND_TITLES: Record<LogKind, string> = {
  bug: 'Ошибка', freeze: 'Фриз', lag: 'Лаг', refusal: 'Отказ', report: 'Сообщение', action: 'Действие', service: 'Служебное',
};

export const ERROR_STATUSES = ['new', 'work', 'done', 'ignored'] as const;
export type ErrorStatus = typeof ERROR_STATUSES[number];
export const STATUS_TITLES: Record<ErrorStatus, string> = {
  new: 'Новая', work: 'В работе', done: 'Исправлена', ignored: 'Не ошибка',
};

/** Один шаг пути: нажатие, запрос, обращение к базе, строка сервера */
export interface LogStep {
  /** Миллисекунды от начала записи; у шагов окна до сбоя — отрицательные */
  t: number;
  what: 'click' | 'open' | 'request' | 'db' | 'log' | 'message' | 'error';
  text: string;
  ms?: number;
  failed?: boolean;
}

export interface LogDetails {
  /** Текст самой ошибки, как её назвал код или база */
  message?: string;
  stack?: string;
  steps?: LogStep[];
  /** Где был человек: окно и последнее нажатие */
  from?: { section?: string; window?: string; action?: string };
  request?: { query?: unknown; body?: unknown; bytes?: number };
  response?: { error?: string; code?: string; bytes?: number };
  /** Что тормозило: функции и файлы с их временем */
  slow?: Array<{ name: string; ms: number }>;
  /** Состояние окна или сервера в этот миг */
  state?: Record<string, string | number | boolean>;
  note?: string;
}

export interface LogEntry {
  id: string;
  /** ISO, по часам компьютера, где случилось */
  at: string;
  level: LogLevel;
  kind: LogKind;
  section: string;
  source: 'window' | 'server';
  title: string;
  route: string;
  status: number;
  code: string;
  durationMs: number;
  repeats: number;
  userId: string;
  userName: string;
  computer: string;
  version: string;
  trace: string;
  /** Пусто у записей, которые в одинаковые не собираются */
  fingerprint: string;
  details: LogDetails;
}

export const isProblem = (kind: LogKind): boolean => PROBLEM_KINDS.includes(kind);

/** Медленнее этого — лаг. Короче человек почти не замечает */
export const LAG_MS = 500;
/** Дольше этого окно не отвечало — фриз */
export const FREEZE_MS = 2000;
/** Запрос дольше этого — лаг */
export const SLOW_REQUEST_MS = 3000;
/** Программа открывалась дольше этого — лаг */
export const SLOW_OPEN_MS = 3000;

/** Сколько дней хранить: ставит администратор в программе «Ошибки» */
export interface KeepDays { actions: number; slow: number; problems: number }
export const KEEP_DEFAULT: KeepDays = { actions: 14, slow: 30, problems: 90 };
/** Записывать обычные действия и служебные строки или только сбои */
export interface ErrorSettings { keep: KeepDays; everything: boolean }
export const SETTINGS_DEFAULT: ErrorSettings = { keep: KEEP_DEFAULT, everything: true };

export function readSettings(raw: unknown): ErrorSettings {
  let value: any = raw;
  if (typeof raw === 'string') { try { value = JSON.parse(raw); } catch { value = null; } }
  const days = (v: unknown, fallback: number) => (Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 365 ? v as number : fallback);
  return {
    everything: value?.everything !== false,
    keep: {
      actions: days(value?.keep?.actions, KEEP_DEFAULT.actions),
      slow: days(value?.keep?.slow, KEEP_DEFAULT.slow),
      problems: days(value?.keep?.problems, KEEP_DEFAULT.problems),
    },
  };
}
