import {
  DEFAULT_SLA_CONFIG,
  calendarFromSettings,
  type DomainEvent,
  type FrozenSettings,
  type PortalSettings,
  type WorkCalendar,
} from '@veza/core';

// Событие об отсутствии производственного календаря на следующий год.
// Описано расширением DomainEvent, чтобы код собирался независимо от того,
// добавлен ли литерал `sla.calendar_missing` в закрытый список EVENT_TYPES ядра.
export interface CalendarMissingEvent extends Omit<DomainEvent, 'type'> {
  type: 'sla.calendar_missing';
}

export interface DateListParseResult {
  dates: string[];
  invalid: string[];
}

export interface CalendarImportResult {
  calendar: WorkCalendar;
  invalid: string[];
}

export interface CalendarCheckDay {
  isDecemberFirst: boolean;
  nextYear: number;
  localDate: string;
}

const MINUTE = 60_000;

function isValidIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

function normalizeDateToken(raw: string): string | null {
  const token = raw.trim();
  if (token.length === 0) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(token)) {
    return isValidIsoDate(token) ? token : null;
  }
  const ruMatch = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(token);
  if (ruMatch) {
    const [, day, month, year] = ruMatch;
    if (!day || !month || !year) return null;
    const iso = `${year}-${month}-${day}`;
    return isValidIsoDate(iso) ? iso : null;
  }
  return null;
}

export function workCalendarFromSettings(source: PortalSettings | FrozenSettings): WorkCalendar {
  const cal = calendarFromSettings(source);
  return {
    holidays: [...cal.holidays],
    workdays: [...cal.workdays],
  };
}

export function parseDateList(text: string): DateListParseResult {
  const valid = new Set<string>();
  const invalid: string[] = [];

  for (const rawLine of text.split(/\r?\n/)) {
    const withoutComment = rawLine.replace(/(#|\/\/).*$/, '').trim();
    if (withoutComment.length === 0) continue;

    for (const part of withoutComment.split(/[\s,;]+/)) {
      if (part.length === 0) continue;
      const iso = normalizeDateToken(part);
      if (iso) valid.add(iso);
      else invalid.push(part);
    }
  }

  return {
    dates: [...valid].sort(),
    invalid,
  };
}

export function importWorkCalendar(text: string): CalendarImportResult {
  const holidays = new Set<string>();
  const workdays = new Set<string>();
  const invalid: string[] = [];
  let section: 'holidays' | 'workdays' = 'holidays';

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/(#|\/\/).*$/, '').trim();
    if (line.length === 0) continue;

    const lower = line.toLowerCase();
    if (lower === '[holidays]' || lower === '[выходные]' || lower === '[праздники]') {
      section = 'holidays';
      continue;
    }
    if (lower === '[workdays]' || lower === '[рабочие]') {
      section = 'workdays';
      continue;
    }

    let target: 'holidays' | 'workdays' = section;
    let body = line;

    if (/^(\+|workday:|рабочий:)/i.test(body)) {
      target = 'workdays';
      body = body.replace(/^(\+|workday:|рабочий:)\s*/i, '');
    } else if (/^(-|holiday:|выходной:|праздник:)/i.test(body)) {
      target = 'holidays';
      body = body.replace(/^(-|holiday:|выходной:|праздник:)\s*/i, '');
    }

    for (const part of body.split(/[\s,;]+/)) {
      if (part.length === 0) continue;
      const iso = normalizeDateToken(part);
      if (!iso) {
        invalid.push(part);
        continue;
      }
      if (target === 'workdays') {
        workdays.add(iso);
        holidays.delete(iso);
      } else {
        holidays.add(iso);
        workdays.delete(iso);
      }
    }
  }

  return {
    calendar: {
      holidays: [...holidays].sort(),
      workdays: [...workdays].sort(),
    },
    invalid,
  };
}

export function hasCalendarForYear(calendar: WorkCalendar, year: number): boolean {
  const prefix = `${String(year).padStart(4, '0')}-`;
  return (
    calendar.holidays.some((d) => d.startsWith(prefix)) ||
    calendar.workdays.some((d) => d.startsWith(prefix))
  );
}

export function isCalendarMissingCheckDay(
  nowMs: number,
  utcOffsetMinutes = DEFAULT_SLA_CONFIG.utcOffsetMinutes,
): CalendarCheckDay {
  const shifted = new Date(nowMs + utcOffsetMinutes * MINUTE);
  const year = shifted.getUTCFullYear();
  const month = shifted.getUTCMonth() + 1;
  const day = shifted.getUTCDate();
  const localDate = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return {
    isDecemberFirst: month === 12 && day === 1,
    nextYear: year + 1,
    localDate,
  };
}

export function buildCalendarMissingEvent(nextYear: number, nowMs: number): CalendarMissingEvent {
  return {
    type: 'sla.calendar_missing',
    actor: { id: 'system', role: 'system' },
    at: new Date(nowMs).toISOString(),
    projectId: '',
    subject: { kind: 'project', id: 'calendar' },
    visibility: 'veza_only',
    payload: {
      year: nextYear,
      recipients: { coordinator: true },
      message: `Не заполнен производственный календарь на ${nextYear} год`,
    },
  };
}

export function checkNextYearCalendar(
  calendar: WorkCalendar,
  nowMs: number,
  notifiedYears: Set<number>,
  utcOffsetMinutes = DEFAULT_SLA_CONFIG.utcOffsetMinutes,
): CalendarMissingEvent | null {
  const day = isCalendarMissingCheckDay(nowMs, utcOffsetMinutes);
  if (!day.isDecemberFirst) return null;
  if (notifiedYears.has(day.nextYear)) return null;
  if (hasCalendarForYear(calendar, day.nextYear)) return null;

  notifiedYears.add(day.nextYear);
  return buildCalendarMissingEvent(day.nextYear, nowMs);
}
