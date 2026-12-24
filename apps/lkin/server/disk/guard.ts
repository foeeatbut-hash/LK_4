/**
 * Файлы компьютера видит только тот, кто сидит за этим компьютером.
 *
 * Сервер LK-in работает на компьютере сотрудника с его правами Windows, а
 * слушать может и сеть. Без этой проверки сосед, открывший адрес этого
 * компьютера, получил бы чужие диски. Поэтому запрос принимается, только если
 * пришёл с этого же компьютера, на его собственный адрес (localhost) и не со
 * страницы чужого сайта.
 */
import type { NextFunction, Request, Response } from 'express';
import { diskEnabled } from './places.js';

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
export const isLoopback = (address: string | undefined): boolean => LOOPBACK.has(String(address || ''));

export function isLocalRequest(req: Pick<Request, 'socket' | 'headers'>): boolean {
  if (!isLoopback(req.socket?.remoteAddress)) return false;
  // Посредник (nginx) сам стоит на этом же компьютере: он выдаёт себя заголовком или чужим именем узла
  if (req.headers['x-forwarded-for'] || req.headers.forwarded) return false;
  const host = String(req.headers.host || '').toLowerCase();
  if (!/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/u.test(host)) return false;
  const origin = req.headers.origin;
  if (origin !== undefined && String(origin).toLowerCase() !== `http://${host}`) return false;
  const site = req.headers['sec-fetch-site'];
  return site === undefined || site === 'same-origin' || site === 'none';
}

export const DISK_DENIED = 'Файлы этого компьютера открываются только в программе, запущенной на нём самом.';
export const mayUseDisk = (req: Pick<Request, 'socket' | 'headers'>): boolean => diskEnabled() && isLocalRequest(req);

/** Для маршрутов: `app.use('/api/…', localOnly)`. */
export function localOnly(req: Request, res: Response, next: NextFunction): void {
  if (mayUseDisk(req)) { next(); return; }
  res.locals.refused = true;
  res.status(403).json({ ok: false, error: { code: 'ELOCAL', message: DISK_DENIED } });
}
