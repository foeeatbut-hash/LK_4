import type { RequestStatus } from './status/request';

// Расчёт сроков (decisions.md, Р1 ред. 2; plan.md, 1.4).
// Ядро не читает часы: «сейчас» и календарь приходят аргументами.
// Время везде — миллисекунды Unix (UTC).

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export interface SlaConfig {
  /** Смещение рабочего пояса от UTC в минутах. Москва — +180 без перехода на летнее время с 2014 года. */
  utcOffsetMinutes: number;
  dayStartHour: number;
  dayEndHour: number;
  /** Этап 1: принять заявку, рабочих часов. */
  acceptHours: number;
  /** Этап 2: простой результат, рабочих дней. День = длина окна (9 часов). */
  resultDays: number;
}

export const DEFAULT_SLA_CONFIG: SlaConfig = {
  utcOffsetMinutes: 180,
  dayStartHour: 8,
  dayEndHour: 17,
  acceptHours: 4,
  resultDays: 2,
};

// Производственный календарь передаётся снаружи: он меняется каждый год,
// а ядро должно давать один ответ при одинаковых входных данных.
export interface WorkCalendar {
  /** Нерабочие будни: праздники и перенесённые выходные, 'YYYY-MM-DD'. */
  holidays: readonly string[];
  /** Рабочие субботы и воскресенья (перенос), 'YYYY-MM-DD'. */
  workdays: readonly string[];
}

export const EMPTY_CALENDAR: WorkCalendar = { holidays: [], workdays: [] };

// Предел обхода дней: календарь без рабочих дней не должен зациклить расчёт.
const MAX_SCAN_DAYS = 800;

// Номер суток в рабочем поясе (число дней от 1970-01-01 по «местному» времени).
function localDayIndex(ms: number, cfg: SlaConfig): number {
  return Math.floor((ms + cfg.utcOffsetMinutes * MINUTE) / DAY);
}

const MAX_DATE_MS = 8_640_000_000_000_000;

function weekdayOfDayIndex(dayIndex: number): number {
  // 1970-01-01 (dayIndex = 0) — четверг (4); 0 — воскресенье, 6 — суббота.
  return (((dayIndex + 4) % 7) + 7) % 7;
}

function dayKey(dayIndex: number): string | null {
  const ms = dayIndex * DAY;
  if (!Number.isFinite(ms) || Math.abs(ms) > MAX_DATE_MS) return null;
  return new Date(ms).toISOString().slice(0, 10);
}

function parseIsoDayIndex(iso: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const ms = Date.UTC(y, mo - 1, d);
  if (!Number.isFinite(ms)) return null;
  return Math.floor(ms / DAY);
}

export function isWorkingDay(dayIndex: number, cal: WorkCalendar): boolean {
  const weekday = weekdayOfDayIndex(dayIndex); // 0 — воскресенье
  const weekend = weekday === 0 || weekday === 6;
  const key = dayKey(dayIndex);
  if (key === null) return !weekend;
  if (weekend) return cal.workdays.includes(key);
  return !cal.holidays.includes(key);
}

// Границы рабочего окна дня в миллисекундах UTC.
function windowOf(dayIndex: number, cfg: SlaConfig): [number, number] {
  const base = dayIndex * DAY - cfg.utcOffsetMinutes * MINUTE;
  return [base + cfg.dayStartHour * HOUR, base + cfg.dayEndHour * HOUR];
}

export function workingDayLengthMs(cfg: SlaConfig = DEFAULT_SLA_CONFIG): number {
  return (cfg.dayEndHour - cfg.dayStartHour) * HOUR;
}

// Рабочее время между двумя моментами.
export function workingMsBetween(
  fromMs: number,
  toMs: number,
  cal: WorkCalendar,
  cfg: SlaConfig = DEFAULT_SLA_CONFIG,
): number {
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs) || toMs <= fromMs) return 0;
  const dayLen = workingDayLengthMs(cfg);
  if (!Number.isFinite(dayLen) || dayLen <= 0) return 0;

  const first = localDayIndex(fromMs, cfg);
  const last = localDayIndex(toMs, cfg);
  if (!Number.isFinite(first) || !Number.isFinite(last) || last < first) return 0;

  if (last - first <= MAX_SCAN_DAYS) {
    let total = 0;
    for (let d = first; d <= last; d++) {
      if (!isWorkingDay(d, cal)) continue;
      const [ws, we] = windowOf(d, cfg);
      const a = Math.max(fromMs, ws);
      const b = Math.min(toMs, we);
      if (b > a) total += b - a;
    }
    return total;
  }

  // O(1) fast-path for wide spans (> MAX_SCAN_DAYS): partial boundary days + exact full interior days.
  let total = 0;
  if (isWorkingDay(first, cal)) {
    const [ws, we] = windowOf(first, cfg);
    const a = Math.max(fromMs, ws);
    const b = Math.min(toMs, we);
    if (b > a) total += b - a;
  }
  if (last > first && isWorkingDay(last, cal)) {
    const [ws, we] = windowOf(last, cfg);
    const a = Math.max(fromMs, ws);
    const b = Math.min(toMs, we);
    if (b > a) total += b - a;
  }

  const innerStart = first + 1;
  const innerEnd = last - 1;
  if (innerStart <= innerEnd) {
    const totalInnerDays = innerEnd - innerStart + 1;
    const fullWeeks = Math.floor(totalInnerDays / 7);
    let workingDays = fullWeeks * 5;
    const rem = totalInnerDays - fullWeeks * 7;
    for (let i = 0; i < rem; i++) {
      const wd = weekdayOfDayIndex(innerStart + fullWeeks * 7 + i);
      if (wd !== 0 && wd !== 6) workingDays += 1;
    }
    for (const h of new Set(cal.holidays)) {
      const idx = parseIsoDayIndex(h);
      if (idx !== null && idx >= innerStart && idx <= innerEnd) {
        const wd = weekdayOfDayIndex(idx);
        if (wd !== 0 && wd !== 6) workingDays -= 1;
      }
    }
    for (const w of new Set(cal.workdays)) {
      const idx = parseIsoDayIndex(w);
      if (idx !== null && idx >= innerStart && idx <= innerEnd) {
        const wd = weekdayOfDayIndex(idx);
        if (wd === 0 || wd === 6) workingDays += 1;
      }
    }
    if (workingDays > 0) total += workingDays * dayLen;
  }

  return total;
}

// Момент, когда пройдёт `durationMs` рабочего времени, если считать с `startMs`.
// Граница окна: ровно на 17:00 срок остаётся сегодня, а не переносится на завтра.
export function addWorkingMs(
  startMs: number,
  durationMs: number,
  cal: WorkCalendar,
  cfg: SlaConfig = DEFAULT_SLA_CONFIG,
): number {
  let left = Math.max(0, durationMs);
  let cursor = startMs;
  const first = localDayIndex(startMs, cfg);
  for (let d = first; d < first + MAX_SCAN_DAYS; d++) {
    if (!isWorkingDay(d, cal)) continue;
    const [ws, we] = windowOf(d, cfg);
    const from = Math.max(cursor, ws);
    if (from >= we) continue;
    const room = we - from;
    if (left <= room) return from + left;
    left -= room;
    cursor = we;
  }
  throw new RangeError('В календаре нет рабочих дней в пределах горизонта расчёта');
}

// ---- Ход заявки ----------------------------------------------------------

// Момент входа в статус. История идёт по возрастанию времени.
export interface StatusEntry {
  at: number;
  status: RequestStatus;
}

export type SlaBand = 'green' | 'yellow' | 'red';

// Граница включена в более «мягкую» полосу: ровно 60 % — ещё зелёная,
// ровно 100 % (срок наступил, но не прошёл) — ещё жёлтая.
export function slaBand(ratio: number): SlaBand {
  if (ratio <= 0.6) return 'green';
  if (ratio <= 1) return 'yellow';
  return 'red';
}

// `stopped` — заявку закрыли, не дождавшись конца этапа.
export type StageState = 'not_started' | 'running' | 'paused' | 'done' | 'stopped';

export interface StageResult {
  state: StageState;
  budgetMs: number;
  /** Израсходовано рабочего времени без пауз. */
  spentMs: number;
  /** Доля срока; может быть больше 1. */
  ratio: number;
  band: SlaBand;
  /** Когда истечёт, если ход не уйдёт к проектировщику. null — этап на паузе или не начат. */
  deadline: number | null;
  /** Для завершённого этапа: уложились ли. */
  metInTime: boolean | null;
}

export interface SlaResult {
  accept: StageResult;
  result: StageResult;
}

// Какие статусы тратят время этапа. Всё остальное — пауза: часы стоят,
// пока заявка в `waiting_designer`, а также в черновике и в ожидании
// подтверждения доступа (инженерам она ещё не пришла).
const ACCEPT_COUNTS: readonly RequestStatus[] = ['submitted'];
const RESULT_COUNTS: readonly RequestStatus[] = ['accepted'];

function spentIn(
  history: readonly StatusEntry[],
  counts: readonly RequestStatus[],
  untilMs: number,
  cal: WorkCalendar,
  cfg: SlaConfig,
  stopAt: number | null,
): number {
  let spent = 0;
  for (let i = 0; i < history.length; i++) {
    const cur = history[i]!;
    if (!counts.includes(cur.status)) continue;
    const start = cur.at;
    let end = history[i + 1]?.at ?? untilMs;
    if (stopAt !== null) end = Math.min(end, stopAt);
    spent += workingMsBetween(start, Math.min(end, untilMs), cal, cfg);
  }
  return spent;
}

// Момент, когда накопленное рабочее время этапа достигло бюджета: идём по
// отрезкам, которые тратят время, и ищем тот, где бюджет закончился.
function exhaustionMoment(
  history: readonly StatusEntry[],
  counts: readonly RequestStatus[],
  budgetMs: number,
  nowMs: number,
  cal: WorkCalendar,
  cfg: SlaConfig,
): number {
  let acc = 0;
  for (let i = 0; i < history.length; i++) {
    const cur = history[i]!;
    if (!counts.includes(cur.status)) continue;
    const end = Math.min(history[i + 1]?.at ?? nowMs, nowMs);
    const part = workingMsBetween(cur.at, end, cal, cfg);
    if (acc + part >= budgetMs) return addWorkingMs(cur.at, budgetMs - acc, cal, cfg);
    acc += part;
  }
  return nowMs;
}

function stage(
  history: readonly StatusEntry[],
  counts: readonly RequestStatus[],
  budgetMs: number,
  endStatus: RequestStatus,
  nowMs: number,
  cal: WorkCalendar,
  cfg: SlaConfig,
): StageResult {
  const startIdx = history.findIndex((h) => counts.includes(h.status));
  if (startIdx < 0) {
    return { state: 'not_started', budgetMs, spentMs: 0, ratio: 0, band: 'green', deadline: null, metInTime: null };
  }
  const endEntry = history.slice(startIdx).find((h) => h.status === endStatus);
  const stopAt = endEntry ? endEntry.at : null;
  const spentMs = spentIn(history, counts, nowMs, cal, cfg, stopAt);
  const ratio = budgetMs > 0 ? spentMs / budgetMs : 0;
  const band = slaBand(ratio);
  if (endEntry && endEntry.at <= nowMs) {
    return { state: 'done', budgetMs, spentMs, ratio, band, deadline: null, metInTime: spentMs <= budgetMs };
  }
  const last = history[history.length - 1]!;
  if (last.status === 'closed') {
    return { state: 'stopped', budgetMs, spentMs, ratio, band, deadline: null, metInTime: null };
  }
  if (!counts.includes(last.status)) {
    return { state: 'paused', budgetMs, spentMs, ratio, band, deadline: null, metInTime: null };
  }
  const remaining = budgetMs - spentMs;
  // Срок уже прошёл: показываем момент, когда бюджет кончился (он в прошлом),
  // а не начало следующего рабочего окна. Иначе просрочка «уезжает» в будущее
  // и очередь ставит её в конец.
  const deadline =
    remaining > 0
      ? addWorkingMs(nowMs, remaining, cal, cfg)
      : exhaustionMoment(history, counts, budgetMs, nowMs, cal, cfg);
  return { state: 'running', budgetMs, spentMs, ratio, band, deadline, metInTime: null };
}

// Оба этапа по истории переходов.
//  - Этап 1 идёт, пока заявка `submitted`, и заканчивается первым `accepted`.
//  - Этап 2 идёт, пока заявка `accepted`, и заканчивается первым `published`.
//    После возврата (`returned`) повторный срок не заводим: это решение
//    владельца, пока его нет (см. docs/shared/core.md, «Открытые вопросы»).
export function evaluateSla(
  history: readonly StatusEntry[],
  nowMs: number,
  cal: WorkCalendar,
  cfg: SlaConfig = DEFAULT_SLA_CONFIG,
): SlaResult {
  const accept = stage(history, ACCEPT_COUNTS, cfg.acceptHours * HOUR, 'accepted', nowMs, cal, cfg);
  const result = stage(history, RESULT_COUNTS, cfg.resultDays * workingDayLengthMs(cfg), 'published', nowMs, cal, cfg);
  return { accept, result };
}

// Плановые сроки до отправки: «ответим до …». Принять — 4 часа от отправки;
// результат — в худшем случае: приняли ровно в конце первого срока.
export function plannedDeadlines(
  submittedAtMs: number,
  cal: WorkCalendar,
  cfg: SlaConfig = DEFAULT_SLA_CONFIG,
): { accept: number; result: number } {
  const accept = addWorkingMs(submittedAtMs, cfg.acceptHours * HOUR, cal, cfg);
  const result = addWorkingMs(accept, cfg.resultDays * workingDayLengthMs(cfg), cal, cfg);
  return { accept, result };
}

// ---- Пояс проектировщика --------------------------------------------------

export interface ZonedTime {
  zone: string;
  /** 'YYYY-MM-DD' в поясе. */
  date: string;
  /** 'HH:mm' в поясе. */
  time: string;
  /** Смещение пояса от UTC в минутах на этот момент. */
  offsetMinutes: number;
  /** Разница с московским временем в часах (дробная для поясов с получасом). */
  diffFromMoscowHours: number;
}

// Неизвестный пояс — RangeError от Intl: имя пояса проверяет вызывающий.
// Хабаровск (+10) в Node отдан поясом Asia/Vladivostok: «Asia/Khabarovsk» там
// не распознаётся, поэтому имена поясов берём из Intl.supportedValuesOf. Только Intl, без библиотек. Смещение получаем, собирая «местное» время
// обратно как UTC и сравнивая с исходным моментом: так не нужен список
// поясов и учитывается переход на летнее время.
export function toZone(ms: number, zone: string): ZonedTime {
  const fmt = new Intl.DateTimeFormat('en-GB', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  const parts: Record<string, string> = {};
  for (const p of fmt.formatToParts(new Date(ms))) parts[p.type] = p.value;
  const asUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour),
    Number(parts.minute),
    Number(parts.second),
  );
  // Секунды отбрасываем в обеих частях: смещение — целые минуты.
  const offsetMinutes = Math.round((asUtc - Math.floor(ms / 1000) * 1000) / MINUTE);
  return {
    zone,
    date: `${parts.year}-${parts.month}-${parts.day}`,
    time: `${parts.hour}:${parts.minute}`,
    offsetMinutes,
    diffFromMoscowHours: (offsetMinutes - DEFAULT_SLA_CONFIG.utcOffsetMinutes) / 60,
  };
}
