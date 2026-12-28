/**
 * След человека в этом окне: последние нажатия, открытые программы и запросы.
 *
 * Сам по себе никуда не уходит. Когда случается сбой, хвост следа прикладывается к
 * записи, и видно, что привело к ошибке. Здесь нет ни React, ни хранилищ: модуль
 * берёт обёртка запросов, которая загружается раньше всех.
 */
import type { LogStep } from '../../shared/errorLog/model';
import { scrubText } from '../../shared/errorLog/scrub';

export interface Place { section: string; window: string; action: string }
interface Kept extends Omit<LogStep, 't'> { at: number }

const KEEP = 60;
/** Позже этого нажатие уже не причина того, что происходит */
const RECENT_MS = 10_000;

const steps: Kept[] = [];
let last: (Place & { at: number }) | null = null;
let active: () => Place = () => ({ section: '/', window: '', action: '' });

/** Какое окно впереди, знает оболочка: она и подставляет ответ при запуске */
export const setActivePlace = (read: () => Place): void => { active = read; };

export function step(what: LogStep['what'], text: string, more: { ms?: number; failed?: boolean } = {}): void {
  steps.push({ at: Date.now(), what, text: scrubText(text, 400).replace(/\s+/g, ' ').trim(), ...more });
  if (steps.length > KEEP) steps.shift();
}

export function acted(place: Place): void { last = { ...place, at: Date.now() }; step('click', `${place.action}${place.window ? ` · ${place.window}` : ''}`); }

/** Где человек работает: окно последнего нажатия, а если давно не нажимал — то, что впереди */
export function here(): Place {
  if (last && Date.now() - last.at < RECENT_MS) return { section: last.section, window: last.window, action: last.action };
  try { return { ...active(), action: '' }; } catch { return { section: '/', window: '', action: '' }; }
}

/** Окно, которое впереди: кнопка «Сообщить о проблеме» сама в окнах не живёт */
export function ahead(): Place { try { return active(); } catch { return { section: '/', window: '', action: '' }; } }

/** Шаги к записи: время — до сбоя, поэтому отрицательное */
export const stepsBefore = (at = Date.now(), count = KEEP): LogStep[] => steps.slice(-count).map(({ at: when, ...rest }) => ({ ...rest, t: when - at }));

/** Заголовок запроса: по нему сервер знает, из какой программы и после чего запрос пришёл */
export function placeHeader(): string {
  const place = here();
  return encodeURIComponent(JSON.stringify({ s: place.section.replace(/^\//, ''), w: place.window.slice(0, 100), a: (last?.action || '').slice(0, 100), ...(last ? { t: Date.now() - last.at } : {}) }));
}

export function forgetTrail(): void { steps.length = 0; last = null; }
/** Вошли в программу: кнопка входа уже не объясняет, что происходит дальше */
export function leftPlace(): void { last = null; }
