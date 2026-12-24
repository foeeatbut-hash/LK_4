import type { Server } from 'socket.io';
import type { createAuthSessions } from './authSessions.js';
import { authTokenFromRequest } from './authCookies.js';

const READ_EVENTS = new Set(['presence:list', 'play:hello', 'play:heartbeat', 'play:snapshot', 'office:join', 'office:leave', 'office:y-want', 'office:x-want', 'office:y-aware', 'office:host-open', 'office:host-close']);

/**
 * Вызов редактора, меняющий документ или общую модель, а не читающий.
 *
 * Раньше смотрели подстроку save|write|export|delete|create|rename, и при
 * истёкшей лицензии оставались доступны изменяющие каналы вроде
 * workbook:setCellValue. Теперь канал разбирается на слова (camelCase и
 * разделители) и отказ даёт любое изменяющее слово: «offset» от этого не
 * страдает, а «setCellValue» и «pdf:insert-page» — да. Полный белый список
 * чтений потребовал бы описи всех каналов GenOffice, которой в репозитории нет.
 */
const MUTATING_WORDS = new Set([
  'save', 'write', 'export', 'delete', 'create', 'rename', 'set', 'add', 'insert', 'remove', 'update', 'apply', 'edit',
  'paste', 'cut', 'merge', 'clear', 'replace', 'move', 'sort', 'fill', 'import', 'upload', 'commit', 'undo', 'redo',
  'put', 'patch', 'annotate', 'redact', 'sign', 'flatten', 'rotate', 'crop', 'split', 'resize', 'format', 'protect',
  'unprotect', 'drop', 'append', 'reorder', 'submit', 'attach', 'embed', 'stamp', 'fix', 'toggle', 'push', 'send',
]);
/** Канал, названный глаголом чтения, читает, что бы ни стояло дальше: getDataSet, getFormat, listSortKeys */
const READ_VERBS = new Set(['get', 'read', 'list', 'is', 'has', 'query', 'find', 'fetch', 'count', 'load', 'peek', 'describe', 'measure', 'search', 'check', 'can', 'preview']);
export function isMutatingOfficeChannel(channel: string): boolean {
  const text = String(channel || '');
  if (/save|write|export|delete|create|rename/i.test(text)) return true;
  const words = text.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().match(/[a-z0-9]+/g) || [];
  // Первое слово после префикса программы (pdf:, workbook:) — глагол
  const verb = text.includes(':') ? (text.slice(text.indexOf(':') + 1).replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().match(/[a-z0-9]+/g) || [])[0] : words[0];
  if (verb && READ_VERBS.has(verb)) return false;
  return words.some((word) => MUTATING_WORDS.has(word));
}

/**
 * Сколько годится удачная проверка сессии для пакетов одного сокета (S12).
 * Раньше каждый пакет (каждый офисный y-update при наборе текста) шёл в базу:
 * пользователь, отзыв, должности, штамп — 3 и больше запроса. Отзыв этим
 * сервером виден сразу (`verify` смотрит локальный список без базы), отзыв
 * другим сервером на той же базе — не позже чем через SESSION_CHECK_MS.
 */
export const SESSION_CHECK_MS = 1500;

/** Проверка сессии для пакетов сокета: свежий удачный ответ запоминается на SESSION_CHECK_MS */
export function sessionGate(sessions: Pick<ReturnType<typeof createAuthSessions>, 'validate' | 'verify'>, token: string, now: () => number = Date.now) {
  let okAt = -Infinity;
  return {
    async check(): Promise<void> {
      if (!sessions.verify(token)) { okAt = -Infinity; throw new Error('unauthorized'); }
      if (now() - okAt < SESSION_CHECK_MS) return;
      const current = await sessions.validate(token);
      if (!current) { okAt = -Infinity; throw new Error('unauthorized'); }
      okAt = now();
    },
    /** Следующий пакет проверяется в базе заново */
    reset(): void { okAt = -Infinity; },
    /** Сессию только что проверили в базе (вход сокета) */
    mark(): void { okAt = now(); },
  };
}

/** Открытая вкладка не сохраняет отозванные права до следующего входа. */
export function protectSessionSockets(io: Server, sessions: ReturnType<typeof createAuthSessions>): void {
  io.use(async (socket, next) => {
    const token = String(socket.handshake.auth?.token || authTokenFromRequest({ headers: socket.handshake.headers }));
    try {
      const user = await sessions.validate(token);
      if (!user) return next(new Error('unauthorized'));
      // Временный пароль: до его смены открыта только сама смена пароля
      if (user.mustChangePassword === true) return next(new Error('password change required'));
      (socket as any).userId = user.id;
      socket.data.userId = user.id;
      const gate = sessionGate(sessions, token);
      // Вход сокета только что проверен в базе
      gate.mark();
      socket.use(async (packet, accept) => {
        try {
          await gate.check();
          accept();
        } catch (_) { socket.disconnect(true); }
      });
      // Сверка по таймеру — всегда в базе, мимо запомненного ответа
      const timer = setInterval(() => { gate.reset(); void gate.check().catch(() => socket.disconnect(true)); }, 30000);
      timer.unref();
      socket.once('disconnect', () => clearInterval(timer));
      next();
    } catch (_) { next(new Error('unauthorized')); }
  });
}
