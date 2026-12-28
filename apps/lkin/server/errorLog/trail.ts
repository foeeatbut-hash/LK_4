/**
 * Путь одного запроса: откуда пришёл, какие таблицы трогал, на чём споткнулся.
 *
 * Шаги копятся в памяти, пока запрос идёт, и уходят одной записью вместе с его
 * концом (server/errorLog/request.ts). AsyncLocalStorage доносит путь до базы и до
 * строк console.*, не путая одновременные запросы. Модуль ни от чего не зависит:
 * его зовут и context.ts, и diagnostics.ts.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import type { LogStep } from '../../shared/errorLog/model';
import { scrubText, scrubValue, shapeOf } from '../../shared/errorLog/scrub';

export interface Trail {
  trace: string;
  startedAt: number;
  route: string;
  steps: LogStep[];
  skipped: number;
  /** Исключение, из-за которого ответили отказом: у ответа остаётся только общий текст */
  error?: any;
  /** Последняя строка console.error внутри запроса */
  complaint?: string;
}

const storage = new AsyncLocalStorage<Trail>();
/** Запросы, которые идут прямо сейчас: по ним видно, что подвесило сервер */
export const running = new Set<Trail>();

export const currentTrail = (): Trail | undefined => storage.getStore();
export const runTrail = <T>(trail: Trail, work: () => T): T => storage.run(trail, work);

const HEAD = 10;
const TAIL = 40;
export function addStep(trail: Trail | undefined, step: Omit<LogStep, 't'> & { t?: number }): void {
  if (!trail) return;
  trail.steps.push({ t: Math.round(performance.now() - trail.startedAt - (step.ms || 0)), ...step });
  // Начало показывает, откуда пришли, конец — на чём сломалось; середина длинного цикла однообразна
  if (trail.steps.length > HEAD + TAIL) { trail.steps.splice(HEAD, 1); trail.skipped++; }
}

/** Настоящее исключение запоминается первым: дальше его часто заворачивают в общий текст */
export function noteError(error: unknown): void {
  const trail = currentTrail();
  if (trail && error && !trail.error) trail.error = error;
}

/** Переписка, заметки, почта и вход: в запись идёт только устройство данных, а не содержимое */
const PRIVATE_MODEL = /^(user|.*session|chat|direct|group|mail|note|appsetting|.*token|.*key)/i;
export const PRIVATE_ROUTE = /^\/api\/(login|logout|auth|owner|users|chat|mail|notes|db|settings|service|portal|releases|local|e3\/pair)(\/|$)/i;

const OPERATIONS: Record<string, string> = {
  findUnique: 'чтение', findUniqueOrThrow: 'чтение', findFirst: 'чтение', findFirstOrThrow: 'чтение', findMany: 'чтение', count: 'подсчёт', aggregate: 'подсчёт', groupBy: 'подсчёт',
  create: 'запись', createMany: 'запись', createManyAndReturn: 'запись', update: 'правка', updateMany: 'правка', updateManyAndReturn: 'правка', upsert: 'запись или правка', delete: 'удаление', deleteMany: 'удаление',
};

/** Обращение к базе — шаг пути; при отказе вместе с тем, что именно просили */
export function databaseStep(model: string | undefined, operation: string, args: unknown, ms: number, rows: number | undefined, error?: any): void {
  const trail = currentTrail();
  if (!trail) return;
  const what = `База: ${OPERATIONS[operation] || operation}${model ? ` · ${model}` : ''}`;
  if (!error) { addStep(trail, { what: 'db', text: rows === undefined ? what : `${what} · строк: ${rows}`, ms: Math.round(ms) }); return; }
  noteError(error);
  let asked = '';
  try { asked = JSON.stringify(!model || PRIVATE_MODEL.test(model) ? shapeOf(args) : scrubValue(args)).slice(0, 1200); } catch { /* цикл в данных */ }
  addStep(trail, { what: 'db', text: `${what} · отказ: ${databaseReason(error)}${asked ? `\nПросили: ${asked}` : ''}`, ms: Math.round(ms), failed: true });
}

/** Суть отказа базы: у Prisma она в последних строках, выше — кусок кода */
export function databaseReason(error: any): string {
  const lines = String(error?.message || error || '').split('\n').map((l) => l.trim()).filter(Boolean);
  const text = lines.length > 3 && /Invalid `/.test(lines.join(' ')) ? lines.slice(-2).join(' ') : lines.join(' ');
  return scrubText(`${error?.code ? `${error.code} ` : ''}${text}`, 600);
}
