const MONTHS_SHORT_RU = [
  'янв',
  'фев',
  'мар',
  'апр',
  'май',
  'июн',
  'июл',
  'авг',
  'сен',
  'окт',
  'ноя',
  'дек',
];

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function isIsoDateString(value: string): boolean {
  if (!value || typeof value !== 'string') return false;
  const parsed = Date.parse(value);
  return !Number.isNaN(parsed) && /^\d{4}-\d{2}-\d{2}/.test(value);
}

/**
 * Formats an ISO 8601 timestamp into concise human-readable Russian text
 * strictly at render time ("сейчас", "13:02", "вчера, 16:35", "21 ноя").
 */
export function formatRelativeTimeRu(iso: string, now: Date = new Date()): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;

  const diffMs = now.getTime() - date.getTime();
  if (diffMs >= -60_000 && diffMs < 90_000) {
    return 'сейчас';
  }

  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();

  const timeStr = `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
  if (sameDay) {
    return timeStr;
  }

  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const isYesterday =
    date.getFullYear() === yesterday.getFullYear() &&
    date.getMonth() === yesterday.getMonth() &&
    date.getDate() === yesterday.getDate();

  if (isYesterday) {
    return `вчера, ${timeStr}`;
  }

  return `${date.getDate()} ${MONTHS_SHORT_RU[date.getMonth()]}`;
}

export function formatShortDateRu(iso: string): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return `${date.getDate()} ${MONTHS_SHORT_RU[date.getMonth()]}`;
}

/** Русское склонение по числу: pluralRu(1, 'проект', 'проекта', 'проектов') → «проект». */
export function pluralRu(n: number, one: string, few: string, many: string): string {
  const abs = Math.abs(Math.trunc(n));
  const last = abs % 10;
  const lastTwo = abs % 100;
  if (lastTwo >= 11 && lastTwo <= 14) return many;
  if (last === 1) return one;
  if (last >= 2 && last <= 4) return few;
  return many;
}

/** Короткое название для вкладки: до `max` знаков, обрезка по границе слова, без висячих запятых и тире. */
export function shortProjectName(name: string, max = 28): string {
  const clean = name.trim().replace(/\s+/g, ' ');
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max + 1);
  // Объекты различает имя в кавычках: «Производственно-складской…» одинаков у всех складов
  const quoted = clean.match(/«[^«»]+»/);
  if (quoted && !cut.includes(quoted[0]) && quoted[0].length <= max) return quoted[0];
  const space = cut.lastIndexOf(' ');
  const base = space >= Math.floor(max / 2) ? cut.slice(0, space) : clean.slice(0, max);
  return base.replace(/[\s,;:·—–-]+$/, '');
}

export function formatDateTimeRu(iso: string): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return `${pad2(date.getDate())}.${pad2(date.getMonth() + 1)}.${date.getFullYear()} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}
