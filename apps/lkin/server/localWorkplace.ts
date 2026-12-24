import type { Request } from 'express';

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

/**
 * Запрос со своего рабочего места: LK-in запущен на этом же компьютере ярлыком
 * ЗАПУСК.cmd (только он задаёт LKIN_SETTINGS_ID и держит связь с программой), и
 * страница открыта с него же. На сервере компании ответ всегда «нет», даже если
 * обратный прокси стоит на той же машине и все запросы приходят с 127.0.0.1.
 */
export function isLocalWorkplace(req: Request): boolean {
  if (!process.env.LKIN_SETTINGS_ID || !process.send) return false;
  if (!LOOPBACK.has(req.socket.remoteAddress || '') || req.headers['x-forwarded-for'] || req.headers.forwarded) return false;
  const host = String(req.headers.host || '');
  if (!['127.0.0.1', 'localhost'].some((name) => host === `${name}:${req.socket.localPort}`)) return false;
  // Чужая страница, открытая в том же браузере, сюда не проходит
  const origin = req.headers.origin;
  return req.method === 'GET' ? !origin || origin === `http://${host}` : origin === `http://${host}`;
}
