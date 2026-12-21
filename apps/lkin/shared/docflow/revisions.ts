/**
 * Схема ревизий проекта и правила выпуска (docs/docflow-program.md, 5 и 7.1).
 *
 * Чистые функции для сервера и окна: какая ревизия следующая после выпущенной,
 * корректна ли дата выпуска, когда истекает срок ответа на возврат. Сервер
 * проверяет всё это сам; окно показывает те же причины отказа заранее.
 */

export interface DocflowRevisionRules {
  /** Буквенные ревизии по порядку, по одному символу, только латиница: «ABCDEFGHJKLMNPQRSTUVWXYZ». */
  letters: string;
  /** С какого числа начинаются цифровые ревизии после буквенных. */
  firstDigit: number;
}
/**
 * Ревизии пишутся только латиницей, I и O пропускаются: их путают с 1 и 0
 * (решение владельца 20.12.2026).
 */
export const DEFAULT_REVISION_RULES: DocflowRevisionRules = { letters: 'ABCDEFGHJKLMNPQRSTUVWXYZ', firstDigit: 0 };
/** Прежний алфавит по умолчанию (с I и O): проект, который его не менял, получает новый. */
const PREVIOUS_DEFAULT_LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/** Кириллические буквы, неотличимые от латинских: «А» набрана по-русски — это та же A. */
const CYRILLIC_LOOKALIKES: Record<string, string> = { А: 'A', В: 'B', С: 'C', Е: 'E', Н: 'H', К: 'K', М: 'M', Р: 'P', Т: 'T', Х: 'X' };

/**
 * Ревизия в рабочем виде: без пробелов, заглавными, русские двойники латинских
 * букв заменены латиницей. Другие кириллические буквы остаются как есть, и
 * проверка ревизии их отвергает.
 */
export function toLatinRevision(revision: unknown): string {
  return String(revision ?? '').trim().toUpperCase().replace(/[АВСЕНКМРТХ]/gu, (ch) => CYRILLIC_LOOKALIKES[ch] || ch);
}

/** Кириллица в ревизии (кроме двойников латинских букв) — ответ для человека, иначе null. */
export function revisionScriptProblem(revision: unknown): string | null {
  const latin = toLatinRevision(revision);
  return /[А-ЯЁ]/u.test(latin) ? `Ревизия «${String(revision)}»: ревизии пишутся только латиницей (A, B, C … или цифрами)` : null;
}

/** Любой ввод приводится к рабочим правилам: буквы без повторов и пробелов, число в разумных пределах. */
export function normalizeRevisionRules(raw: any): DocflowRevisionRules {
  const source = raw && typeof raw === 'object' ? raw : {};
  const seen = new Set<string>();
  // I и O в ревизиях не бывает и в своей схеме проекта (решение владельца 20.12.2026, п. 2)
  for (const ch of toLatinRevision(typeof source.letters === 'string' ? source.letters : '')) if (/^[A-HJ-NP-Z]$/.test(ch)) seen.add(ch);
  const first = Number(source.firstDigit);
  const letters = seen.size ? [...seen].slice(0, 40).join('') : DEFAULT_REVISION_RULES.letters;
  return {
    letters: letters === PREVIOUS_DEFAULT_LETTERS ? DEFAULT_REVISION_RULES.letters : letters,
    firstDigit: Number.isInteger(first) && first >= 0 && first <= 99 ? first : DEFAULT_REVISION_RULES.firstDigit,
  };
}

export type RevisionKind = 'letter' | 'digit';
export const kindOfRevision = (revision: string): RevisionKind | null => {
  const latin = toLatinRevision(revision);
  return /^\d{1,3}$/.test(latin) ? 'digit' : /^[A-Z]$/.test(latin) ? 'letter' : null;
};

/**
 * Какая ревизия должна идти после последней выпущенной. Пустая строка в
 * ответе — выпуска ещё не было и подойдёт любая ревизия нужного вида (реестр
 * мог быть импортирован уже с ревизией C). `null` — после этой ревизии такой
 * вид выпуска невозможен (буквенная после цифровой, буквы кончились).
 */
export function expectedRevision(rules: DocflowRevisionRules, last: string | null, kind: RevisionKind): string | null {
  const previous = toLatinRevision(last);
  if (!previous) return '';
  const lastKind = kindOfRevision(previous);
  if (kind === 'letter') {
    if (lastKind !== 'letter') return null;
    const index = rules.letters.indexOf(previous);
    if (index >= 0) return index + 1 < rules.letters.length ? rules.letters[index + 1] : null;
    // Ревизии нет в схеме (например, выпущена I или O до того, как их убрали из
    // схемы): следующая — первая буква схемы дальше по алфавиту.
    return [...rules.letters].find((letter) => letter > previous) ?? null;
  }
  if (lastKind === 'letter') return String(rules.firstDigit);
  return lastKind === 'digit' ? String(Number(previous) + 1) : null;
}

/** Почему ревизия не подходит для выпуска; null — подходит. */
export function revisionProblem(rules: DocflowRevisionRules, last: string | null, candidate: string, kind: RevisionKind): string | null {
  const wanted = toLatinRevision(candidate);
  const script = revisionScriptProblem(candidate);
  if (script) return script;
  if (kindOfRevision(wanted) !== kind) return `Причина выпуска требует ${kind === 'letter' ? 'буквенную' : 'цифровую'} ревизию, а у строки «${candidate || '—'}»`;
  if (kind === 'letter' && !rules.letters.includes(wanted)) return `Ревизии «${candidate}» нет в схеме проекта`;
  const next = expectedRevision(rules, last, kind);
  if (next === null) return `После ревизии ${last} такой выпуск невозможен по схеме проекта`;
  if (next && next !== wanted) return `После ревизии ${last} следующей должна быть ${next}, а у строки ${candidate}`;
  return null;
}

/**
 * Какую рабочую ревизию откроет «Начать ревизию …» после выпущенной: буква за
 * буквой, после цифровой — следующая цифра, «утвердить» — сразу цифровая.
 * null — ревизии нет в схеме или следующей нет. Тот же расчёт делает сервер
 * (server/routes/vdr.ts, issue-revision), окно по нему подписывает кнопку.
 */
export function nextWorkingRevision(rules: DocflowRevisionRules, current: string, certify = false): string | null {
  const latin = toLatinRevision(current);
  if (kindOfRevision(latin) !== 'digit' && !rules.letters.includes(latin) && !expectedRevision(rules, latin, 'letter')) return null;
  const preferDigit = certify || kindOfRevision(latin) === 'digit';
  return expectedRevision(rules, latin, preferDigit ? 'digit' : 'letter') || expectedRevision(rules, latin, 'digit') || null;
}

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
/** Календарная дата «ГГГГ-ММ-ДД» существует на самом деле (31 февраля — нет). */
export function validDay(day: unknown): day is string {
  if (typeof day !== 'string') return false;
  const m = DATE.exec(day);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const probe = new Date(Date.UTC(y, mo - 1, d));
  return y >= 2000 && y <= 2100 && probe.getUTCFullYear() === y && probe.getUTCMonth() === mo - 1 && probe.getUTCDate() === d;
}

/** Календарный день хранится полуднем UTC: в любом часовом поясе он показывается тем же числом. */
export const dayToInstant = (day: string): Date => new Date(`${day}T12:00:00.000Z`);
export const instantToDay = (value: string | Date | null | undefined): string => (value ? new Date(value).toISOString().slice(0, 10) : '');

/** Прибавить календарные дни к календарному дню — арифметика по UTC, без перехода на летнее время. */
export function addCalendarDays(day: string, days: number): string {
  const base = Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)));
  return new Date(base + Math.trunc(days) * 86_400_000).toISOString().slice(0, 10);
}

export const validTimeZone = (zone: unknown): zone is string => {
  if (typeof zone !== 'string' || !zone || zone.length > 80) return false;
  try { new Intl.DateTimeFormat('ru-RU', { timeZone: zone }); return true; } catch { return false; }
};

/** Сдвиг пояса от UTC в миллисекундах в данный момент. */
function zoneOffset(zone: string, at: Date): number {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(at);
  const n = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  return Date.UTC(n('year'), n('month') - 1, n('day'), n('hour'), n('minute'), n('second')) - Math.floor(at.getTime() / 1000) * 1000;
}

/**
 * Последняя секунда календарного дня в часовом поясе пользователя. Срок
 * «до такого-то числа» истекает в конце этого дня у него на часах, а не по
 * серверному времени и не через столько-то миллисекунд после получения.
 */
export function endOfDay(day: string, zone: string): Date {
  const wall = Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)), 23, 59, 59);
  let guess = new Date(wall - zoneOffset(zone, new Date(wall)));
  guess = new Date(wall - zoneOffset(zone, guess)); // второй проход: сдвиг мог измениться между догадкой и итогом
  return guess;
}

/** Срок ответа: дата получения + календарные дни; истекает в конце последнего дня. */
export const responseDeadline = (receivedDay: string, days: number, zone: string): Date => endOfDay(addCalendarDays(receivedDay, days), zone);
