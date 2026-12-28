/**
 * Строки console.* сервера — тоже записи.
 *
 * Внутри запроса строка становится шагом его пути: одна она мало что говорит, а рядом
 * с запросом сразу видно, к чему относится. Вне запроса — отдельная запись в разделе,
 * который назван в квадратных скобках: «[Почта] …», «[База] …».
 */
import { format } from 'node:util';
import { sectionOfLine } from '../../shared/errorLog/sections';
import { scrubText } from '../../shared/errorLog/scrub';
import { plainConsole } from './recorder';
import { recordLog } from './index';
import { addStep, currentTrail, noteError } from './trail';

const TROUBLE = /не удал|не выполн|не отправлен|не записан|не заведен|не заведён|не создан|ошибк|сбой|отказ(?!ов)|unavailable|(?<![a-z])error|error:|exception|failed|critical/i;
/** «ошибок: 0», «без ошибок» — это не беда */
const FINE = /без ошибок|ошибок:? 0|error[s]?: 0/i;

/** Слово «error» в пути к папке или внутри имени таблицы — не ошибка */
export const isTrouble = (text: string): boolean => TROUBLE.test(text.replace(/\S*[\\/]\S*/g, '')) && !FINE.test(text);

/** Эти строки повторяют то, что уже записано подробнее (index.ts, request.ts) */
const TWICE = /^\[(unhandledRejection|PROCESS|API ERROR|sendError)\]/;

let inside = false;
function take(level: 'info' | 'warn' | 'error', args: unknown[]): void {
  if (inside) return;
  inside = true;
  try {
    const error: any = args.find((a) => a instanceof Error);
    const text = scrubText(format(...args.map((a) => (a instanceof Error ? a.message : a))), 4000);
    if (!text.trim()) return;
    const trail = currentTrail();
    if (trail) {
      addStep(trail, { what: 'log', text: text.slice(0, 1000), failed: level !== 'info' });
      if (error) noteError(error);
      if (level === 'error') trail.complaint = text;
      return;
    }
    if (TWICE.test(text)) return;
    const bad = level !== 'info' || isTrouble(text);
    recordLog({
      kind: bad ? 'bug' : 'service', level: level === 'info' && bad ? 'warn' : level, section: sectionOfLine(text),
      title: text.split('\n')[0], code: String(error?.code || ''),
      details: { message: text, ...(error?.stack ? { stack: scrubText(error.stack, 8000) } : {}) },
    });
  } catch { /* запись о строке не мешает самой строке */ } finally { inside = false; }
}

let installed = false;
export function captureConsole(): void {
  if (installed) return;
  installed = true;
  console.log = (...args: unknown[]) => { plainConsole.log(...args); take('info', args); };
  console.warn = (...args: unknown[]) => { plainConsole.warn(...args); take('warn', args); };
  console.error = (...args: unknown[]) => { plainConsole.error(...args); take('error', args); };
}
