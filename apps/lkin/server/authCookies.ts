import crypto from 'node:crypto';
import type { Request, Response, RequestHandler } from 'express';
import { csrfCookieName, sessionCookieName } from '../shared/sessionCookies.js';

const authCookie = (req: { headers: any }) => sessionCookieName(req.headers?.host);
const csrfCookie = (req: { headers: any }) => csrfCookieName(req.headers?.host);
const MAX_AGE = 8 * 60 * 60 * 1000;

export function requestCookie(req: { headers: any }, name: string): string {
  const raw = String(req.headers?.cookie || '');
  for (const part of raw.split(';')) {
    const at = part.indexOf('=');
    if (part.slice(0, at).trim() !== name) continue;
    try { return decodeURIComponent(part.slice(at + 1).trim()); } catch { return ''; }
  }
  return '';
}
/** Explicit bearer takes precedence: embedded Office keeps its own transport. */
export function authTokenFromRequest(req: { headers: any }): string {
  const header = String(req.headers?.authorization || '');
  if (header) return /^Bearer\s+([^\s]+)$/i.exec(header)?.[1] || '';
  return requestCookie(req, authCookie(req));
}
function same(a: string, b: string): boolean {
  const left = Buffer.from(a), right = Buffer.from(b);
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}
function csrfSignature(nonce: string, token: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(`flux-csrf-v1\0${token}\0${nonce}`).digest('base64url');
}
export function validCsrf(value: string, token: string, secret: string): boolean {
  const parts = value.split('.');
  return parts.length === 2 && /^[a-f0-9]{48}$/.test(parts[0]) && same(parts[1], csrfSignature(parts[0], token, secret));
}
/**
 * Маршруты входа: у них нет сессии, которую можно угнать, поэтому проверка
 * CSRF-подписи к ним не применяется (Origin при cookie-входе проверяется ниже).
 * Путь приводится так же, как в шлюзе server.ts: Express принимает другой
 * регистр и хвостовой слеш, и защита обязана видеть тот же маршрут.
 */
const normalRoute = (path: string) => String(path || '').toLowerCase().replace(/\/+$/, '');
const isLoginRoute = (path: string) => ['/api/login', '/api/owner/setup'].includes(normalRoute(path));
/** Смена своего пароля выдаёт новый сеанс взамен закрытого; CSRF-подпись прежнего она предъявляет, как любая запись */
const issuesSession = (path: string) => isLoginRoute(path) || normalRoute(path) === '/api/auth/password';

export function createCookieAuth(secret: string) {
  // За TLS-прокси, чей адрес не loopback, req.secure остаётся false: флаг
  // Secure для cookie можно включить явно (FLUX_COOKIE_SECURE=1|true или COOKIE_SECURE=1|true)
  const rawCookieSecure = String(process.env.FLUX_COOKIE_SECURE ?? process.env.COOKIE_SECURE ?? '').trim().toLowerCase();
  const forceSecure = rawCookieSecure === '1' || rawCookieSecure === 'true';
  const options = (req: Request) => ({ path: '/', httpOnly: true, sameSite: 'lax' as const, secure: forceSecure || req.secure, maxAge: MAX_AGE });
  const issue = (req: Request, res: Response, token: string) => {
    const nonce = crypto.randomBytes(24).toString('hex');
    const csrf = `${nonce}.${csrfSignature(nonce, token, secret)}`;
    res.cookie(authCookie(req), token, options(req));
    res.cookie(csrfCookie(req), csrf, { ...options(req), httpOnly: false, sameSite: 'strict' });
    res.setHeader('Cache-Control', 'no-store');
  };
  const clear = (req: Request, res: Response) => {
    res.clearCookie(authCookie(req), { ...options(req), maxAge: undefined });
    res.clearCookie(csrfCookie(req), { ...options(req), maxAge: undefined, httpOnly: false, sameSite: 'strict' });
    res.setHeader('Cache-Control', 'no-store');
  };
  const middleware: RequestHandler = (req, res, next) => {
    const cookie = requestCookie(req, authCookie(req));
    const mutation = !['GET', 'HEAD', 'OPTIONS'].includes(req.method);
    if (cookie && !req.headers.authorization && mutation && !isLoginRoute(req.path)) {
      const csrf = requestCookie(req, csrfCookie(req));
      const header = String(req.headers['x-flux-csrf'] || '');
      if (!csrf || !same(csrf, header) || !validCsrf(csrf, cookie, secret)) {
        res.status(403).json({ error: 'Проверка безопасности сессии не пройдена. Обновите страницу.' }); return;
      }
    }
    if (issuesSession(req.path)) {
      const transport = String(req.headers['x-flux-auth-transport'] || '');
      if (transport === 'cookie') {
        // A custom header cannot be sent by a cross-site HTML form. Reject an
        // explicitly foreign Origin as well, even if CORS was configured broadly.
        const origin = req.headers.origin;
        if (origin && origin !== `${req.protocol}://${req.get('host')}`) {
          res.status(403).json({ error: 'Вход с другого сайта запрещён.' }); return;
        }
        const json = res.json.bind(res);
        res.json = ((body: any) => {
          if (res.statusCode < 400 && body?.success && typeof body.token === 'string') {
            issue(req, res, body.token);
            const { token: _token, ...safe } = body;
            return json(safe);
          }
          return json(body);
        }) as typeof res.json;
      }
    }
    next();
  };
  return { issue, clear, middleware };
}
