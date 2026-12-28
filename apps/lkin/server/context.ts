// Общий контекст сервера для вынесенных модулей-роутов.
//
// PrismaClient в server.ts — изменяемая переменная (пересоздаётся при
// переключении/восстановлении БД). Поэтому вынесенные роуты не могут захватить
// её один раз при импорте — они читают актуальный экземпляр лениво через
// getPrisma() на момент запроса. server.ts обязан вызывать setPrisma() при
// каждом (пере)создании клиента.

import { AsyncLocalStorage } from 'node:async_hooks';
import type { Response } from 'express';
import { nextProjectId } from './entityIds.js';
import { isCodeKeyViolation } from './tagCodeKey.js';
import { classifyDbError } from './dbError.js';
import { noteError } from './errorLog/trail.js';

let _prisma: any = null;

export function setPrisma(p: any): void {
  _prisma = p;
  // База сменилась — разовые правки надо проверить заново: у новой базы свой
  // признак выполненного, и считать его выполненным по памяти нельзя
  for (const reset of onSwapped) { try { reset(); } catch (_) { /* сброс — не условие работы */ } }
}

/** Кто хочет знать о смене базы: сюда записываются сбросы кэшей */
const onSwapped: Array<() => void> = [];
export function onDatabaseSwapped(reset: () => void): void { onSwapped.push(reset); }

/** Разовая работа на каждой новой базе (перенос старых записей): когда база готова, а не при загрузке модуля */
const readyJobs: Array<() => void> = [];
export function onDatabaseReady(job: () => void): void { readyJobs.push(job); }
export function runDatabaseReady(): void { for (const job of readyJobs) { try { job(); } catch (_) { /* работа сама пишет о сбое */ } } }

export function getPrisma(): any { return _prisma; }

// Кто спрашивает: видимость проектов на время одного запроса. Ставит общий страж
// (server/projectEntityAccess.ts) для всех, кроме администратора. Вне запроса
// (фоновые работы, старт сервера) области нет — и ограничений нет.
type ProjectScope = (projectId: string) => Promise<boolean>;
const projectScope = new AsyncLocalStorage<ProjectScope>();
export const withProjectScope = <T>(canSee: ProjectScope, run: () => T): T => projectScope.run(canSee, run);

const NO_PROJECT_ACCESS = 'Нет доступа к данным проекта. Попросите добавить вас в состав.';

// Разрешение projectId: заглушки («null»/«undefined»/«default»/пусто) →
// первый проект в базе (создаётся, если проектов ещё нет).
export async function resolveProjectId(raw: string | undefined | null): Promise<string> {
  const prisma = getPrisma();
  const v = String(raw ?? '');
  const canSee = projectScope.getStore();
  if (v && v !== 'null' && v !== 'undefined' && v !== 'default') {
    if (canSee && !(await canSee(v))) throw new AppError(403, NO_PROJECT_ACCESS);
    return v;
  }
  // Служебный проект (общий диск) проектом «по умолчанию» быть не может:
  // иначе данные, у которых проект не назвали, легли бы в хранилище
  // Человеку без допуска «первым» становится первый видимый проект, а не чужой закрытый
  if (canSee) {
    const all = await prisma.project.findMany({ where: { system: false }, select: { id: true } });
    for (const p of all) if (await canSee(p.id)) return p.id;
    if (all.length) throw new AppError(403, NO_PROJECT_ACCESS);
  }
  let first = await prisma.project.findFirst({ where: { system: false } });
  if (!first) first = await prisma.project.create({ data: { id: await nextProjectId(prisma), name: 'Общий Проект' } });
  return first.id;
}

/**
 * Ошибка, текст и код которой можно показать человеку как есть.
 * Всё прочее (сбой базы, опечатка в коде) наружу общим текстом, а подробность — в журнал.
 */
export class AppError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'AppError';
    this.status = status;
  }
}

/** Код из ошибки: свой status (AppError, http-errors, body-parser) или переданный */
/** Признаки ошибки внешней библиотеки: HTTP-клиент, почтовый сервер */
const FOREIGN = ['response', 'request', 'config', 'responseCode', 'responseStatus', 'command'];

function statusOf(err: any, fallback: number): number {
  const s = Number(err?.status ?? err?.statusCode);
  if (!Number.isInteger(s) || s < 400 || s > 599) return fallback;
  // 401 и 407 из чужой библиотеки (почта, HTTP-клиент) окно прочло бы как «сессия
  // кончилась» и разлогинило человека. Свой отказ входа несут AppError и именованные
  // классы ошибок разделов; безымянный Error со status и ответ внешней библиотеки — нет
  if ((s === 401 || s === 407) && !(err instanceof AppError) && (err?.constructor === Error || FOREIGN.some((k) => k in Object(err)))) return 502;
  return s;
}

/** Сообщение драйвера базы: имена моделей и текст запроса человеку не нужны */
function isDriverError(err: any): boolean {
  const name = String(err?.name || '');
  const msg = String(err?.message || '');
  return /^PrismaClient/.test(name) || /^P\d{4}$/.test(String(err?.code || '')) || /Invalid `[\w.]*prisma\d*\./i.test(msg);
}

/** Кому сообщить, что запрос не достучался до базы: состояние связи ведёт server/dbRuntime.ts */
let onDbFailure: ((code: string) => void) | null = null;
export function setDbFailureListener(fn: (code: string) => void): void { onDbFailure = fn; }

// Единый ответ об ошибке (сохраняет привычный формат { error }).
// Код берётся из самой ошибки (err.status), иначе из параметра. Если ответ уже
// начат (файл идёт потоком), JSON дописать некуда: res.status().json() бросил бы
// ERR_HTTP_HEADERS_SENT из catch и дал необработанный отказ — обрываем соединение,
// чтобы клиент увидел обрыв, а не «успешно» оборванный файл.
export function sendError(res: Response, err: any, code = 500): void {
  noteError(err);
  if (res.headersSent) {
    console.error('[sendError] ответ уже начат, соединение закрыто:', err?.message || err);
    try { res.destroy(); } catch (_) { /* сокет уже закрыт */ }
    return;
  }
  // Любой путь записи, не поймавший нарушение ключа кода сам, отвечает отказом, а не 500
  if (isCodeKeyViolation(err)) {
    res.status(409).json({ error: 'Тег с таким кодом уже заведён в этом проекте. Укажите другой код.', duplicate: true });
    return;
  }
  // Нет связи, база занята или старее программы — своим кодом: окно отличает это от отказа в записи
  const database = classifyDbError(err);
  if (database) {
    console.error('[sendError] база:', err?.message || err);
    onDbFailure?.(database.code);
    res.status(database.status).json({ error: database.message, code: database.code });
    return;
  }
  const status = statusOf(err, code);
  let message = err?.message || String(err);
  if (isDriverError(err)) {
    console.error('[sendError] сбой базы:', err?.message || err);
    message = 'Не удалось выполнить операцию с базой данных. Подробности в журнале сервера.';
  } else if (status >= 500 && !(err instanceof AppError)) {
    console.error('[sendError]', err?.stack || err);
  }
  res.status(status).json({ error: message });
}

// Личное уведомление пользователю (реализация живёт в server.ts — там же
// socket-рассылка). Вынесенные роуты зовут notifyUser() лениво.
type Notifier = (userId: string, category: string, title: string, body?: string, targetRoute?: string) => Promise<void>;
let _notifier: Notifier | null = null;
export function setNotifier(fn: Notifier): void { _notifier = fn; }
export async function notifyUser(userId: string, category: string, title: string, body = '', targetRoute = ''): Promise<void> {
  try { if (_notifier && userId) await _notifier(userId, category, title, body, targetRoute); } catch (_) {}
}

// Широковещательное событие всем открытым окнам программы. Реализация живёт
// в server.ts вместе с socket.io; вынесенные модули зовут broadcast() лениво.
type Broadcaster = (event: string, payload: any) => void;
let _broadcast: Broadcaster | null = null;
export function setBroadcaster(fn: Broadcaster): void { _broadcast = fn; }
export function broadcast(event: string, payload: any): void {
  try { if (_broadcast) _broadcast(event, payload); } catch (_) { /* сокет мог отвалиться */ }
}

/**
 * Событие одному человеку, без записи в базу.
 *
 * Отличается от notifyUser тем, что ничего не создаёт: запись уже лежит в базе,
 * и её надо только донести быстрее, чем сработает опрос. Нужно очереди
 * уведомлений — она сама решает, что и когда записывать, и вторая запись рядом
 * означала бы два уведомления об одном событии.
 */
type UserPush = (userId: string, event: string, payload: any) => void;
let _push: UserPush | null = null;
export function setUserPush(fn: UserPush): void { _push = fn; }
export function pushToUser(userId: string, event: string, payload: any): void {
  try { if (_push && userId) _push(userId, event, payload); } catch (_) { /* сокет догонит опросом */ }
}

/**
 * Сбросить профиль сессии из кэша сервера.
 *
 * Сервер держит профиль вошедшего полминуты, чтобы не ходить в базу на каждый
 * запрос. Кто меняет права мимо маршрутов «Сотрудников» (кнопки диагностики
 * платформы), обязан сбросить и кэш — иначе выданное право полминуты
 * «не работает», а человек решает, что кнопка сломана.
 */
let _forget: ((userId?: string) => void) | null = null;
export function setSessionForget(fn: (userId?: string) => void): void { _forget = fn; }
export function forgetSessionUser(userId?: string): void {
  try { _forget?.(userId); } catch (_) { /* кэш истечёт сам */ }
}

// Настройка приложения: глобальная (userId=null) или персональная.
// Используется и в server.ts, и в вынесенных роутах — живёт здесь, чтобы не
// дублироваться.
//
// Ключ (key, userId) при userId = NULL база не сторожит: NULL не равен NULL, и два
// компьютера завели бы две строки. Поэтому у новой общей настройки номер назначен
// заранее: второй получит отказ первичного ключа и обновит уже созданную строку.
export async function upsertSetting(key: string, userId: string | null, value: string) {
  const prisma = getPrisma();
  const owner = userId || null;
  for (let attempt = 1; ; attempt++) {
    const existing = await prisma.appSetting.findFirst({ where: { key, userId: owner }, orderBy: { id: 'asc' } });
    if (existing) return prisma.appSetting.update({ where: { id: existing.id }, data: { value } });
    try { return await prisma.appSetting.create({ data: { ...(owner ? {} : { id: `global:${key}`.slice(0, 191) }), key, userId: owner, value } }); }
    catch (error: any) { if (attempt > 2 || error?.code !== 'P2002') throw error; }
  }
}
