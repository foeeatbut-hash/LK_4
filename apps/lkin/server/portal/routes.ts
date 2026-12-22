import type { Express, Request, Response } from 'express';
import {
  buildStaffActor,
  requiredPermissionForPortalRoute,
  resolvePortalPermissions,
  type PermEntryLike,
  type PortalUserLike,
} from './permissions';
import {
  ALLOWED_PORTAL_UPSTREAM_PREFIX,
  buildSafePortalUpstreamUrl,
  PORTAL_OFFLINE_CODE,
  PORTAL_OFFLINE_MESSAGE,
  PortalInvalidPathError,
  PortalOfflineError,
  resolvePortalBaseUrl,
  resolvePortalPublicUrl,
  validatePortalSubPath,
  type PortalClient,
  type PortalProxyMethod,
} from './client';

export interface PortalRoutesDeps {
  client: PortalClient;
  effectivePermsOf: (user: PortalUserLike) => Promise<Record<string, PermEntryLike>>;
  now?: () => number;
  listEngineers?: () => Promise<Array<{ staffId: string; name: string }>>;
  portalBaseUrl?: string;
  portalPublicUrl?: string;
}

const ALLOWED_METHODS = new Set<PortalProxyMethod>(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);
const PORTAL_ROUTE_PREFIX = '/api/portal/';

function extractRawSuffixFromOriginalUrl(originalUrl: string): string | null {
  const pathPart = originalUrl.split('?')[0] ?? '';
  if (!pathPart.startsWith(PORTAL_ROUTE_PREFIX)) return null;
  return pathPart.slice(PORTAL_ROUTE_PREFIX.length);
}

export function registerPortalRoutes(app: Express, deps: PortalRoutesDeps): void {
  const upstreamBaseUrl = resolvePortalBaseUrl(deps.portalBaseUrl ?? deps.client.baseUrl);
  const publicPortalUrl = resolvePortalPublicUrl(deps.portalPublicUrl ?? deps.client.publicUrl);

  app.all('/api/portal/*', async (req: Request, res: Response) => {
    const user = (req as Request & { authUser?: PortalUserLike }).authUser;
    if (!user) {
      res.status(401).json({ ok: false, code: 'UNAUTHORIZED', message: 'Требуется вход в систему.' });
      return;
    }

    const method = req.method.toUpperCase() as PortalProxyMethod;
    if (!ALLOWED_METHODS.has(method)) {
      res.status(405).json({ ok: false, code: 'METHOD_NOT_ALLOWED', message: 'Метод не поддерживается.' });
      return;
    }

    // Проверяем исходный путь до декодирования Express (защита от %2e%2e, %2f, %5c, // и подмены хоста).
    const rawOriginalSuffix = extractRawSuffixFromOriginalUrl(req.originalUrl || '');
    if (rawOriginalSuffix !== null) {
      const origCheck = validatePortalSubPath(rawOriginalSuffix);
      if (origCheck.ok === false) { // `=== false` сужает тип и без strictNullChecks
        res.status(400).json({ ok: false, code: 'INVALID_PATH', message: origCheck.reason });
        return;
      }
    }

    const rawSuffix = String(req.params[0] || '');
    const suffixCheck = validatePortalSubPath(rawSuffix);
    if (suffixCheck.ok === false) {
      res.status(400).json({ ok: false, code: 'INVALID_PATH', message: suffixCheck.reason });
      return;
    }
    const subPath = suffixCheck.subPath;

    const qIdx = req.originalUrl.indexOf('?');
    const query = qIdx >= 0 ? req.originalUrl.slice(qIdx) : '';

    // Проверяем итоговый URL проксирования через new URL(): совпадение origin и строгое начало с /api/staff/.
    try {
      buildSafePortalUpstreamUrl(upstreamBaseUrl, `${subPath}${query}`, ALLOWED_PORTAL_UPSTREAM_PREFIX);
    } catch (err) {
      const msg = err instanceof PortalInvalidPathError ? err.message : 'Некорректный путь проксирования.';
      res.status(400).json({ ok: false, code: 'INVALID_PATH', message: msg });
      return;
    }

    const permsMap = await deps.effectivePermsOf(user);
    const granted = resolvePortalPermissions(user, permsMap, deps.now?.());
    const needed = requiredPermissionForPortalRoute(method, subPath);

    if (!granted.includes(needed)) {
      res.status(403).json({
        ok: false,
        code: 'FORBIDDEN',
        message: `Недостаточно прав для этого действия (${needed}).`,
      });
      return;
    }

    const actor = buildStaffActor(user, granted);
    if (!actor) {
      res.status(403).json({ ok: false, code: 'FORBIDDEN', message: 'Недостаточно прав для работы с кабинетом.' });
      return;
    }

    const headerReqId = req.headers['x-request-id'];
    const requestId = typeof headerReqId === 'string' && headerReqId.trim() ? headerReqId.trim() : undefined;

    if (method === 'GET' && subPath === '/config') {
      res.status(200).json({
        ok: true,
        portalPublicUrl: resolvePortalPublicUrl(deps.portalPublicUrl ?? deps.client.publicUrl ?? publicPortalUrl),
      });
      return;
    }

    if (method === 'GET' && subPath === '/engineers') {
      try {
        const engineers = deps.listEngineers ? await deps.listEngineers() : [];
        res.status(200).json({ ok: true, engineers });
      } catch {
        res.status(500).json({ ok: false, code: 'INTERNAL_ERROR', message: 'Не удалось загрузить список инженеров.' });
      }
      return;
    }

    const isFileDownload = method === 'GET' && /^\/(requests|threads)\/[^/]+\/files\/[^/]+$/.test(subPath);
    if (isFileDownload && deps.client.proxyBinary) {
      try {
        const bin = await deps.client.proxyBinary({ method, pathWithQuery: `${subPath}${query}`, actor, requestId });
        res.status(bin.status);
        res.setHeader('Content-Type', bin.contentType);
        if (bin.contentDisposition) res.setHeader('Content-Disposition', bin.contentDisposition);
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'");
        res.setHeader('Cache-Control', 'no-store');
        res.send(bin.buffer);
      } catch (err) {
        if (err instanceof PortalInvalidPathError) {
          res.status(400).json({ ok: false, code: err.code, message: err.message });
          return;
        }
        if (err instanceof PortalOfflineError) {
          res.status(503).json({ ok: false, code: PORTAL_OFFLINE_CODE, message: PORTAL_OFFLINE_MESSAGE });
          return;
        }
        res.status(502).json({ ok: false, code: 'PORTAL_PROXY_ERROR', message: 'Ошибка при загрузке файла.' });
      }
      return;
    }

    try {
      const upstream = await deps.client.proxy({
        method,
        pathWithQuery: `${subPath}${query}`,
        actor,
        body: method === 'GET' || method === 'DELETE' ? undefined : req.body,
        requestId,
      });

      if (upstream.body !== null && typeof upstream.body === 'object') {
        const isRepLinksPayload = (method === 'GET' || method === 'POST') && subPath === '/rep-links';
        if (isRepLinksPayload && !Array.isArray(upstream.body)) {
          const payload = upstream.body as Record<string, unknown>;
          if (!payload.portalPublicUrl) {
            res.status(upstream.status).json({
              ...payload,
              portalPublicUrl: resolvePortalPublicUrl(deps.portalPublicUrl ?? deps.client.publicUrl ?? publicPortalUrl),
            });
            return;
          }
        }
        res.status(upstream.status).json(upstream.body);
      } else if (upstream.rawText) {
        // C20: не-JSON ответ кабинета отдаётся как текст в песочнице: HTML, пришедший
        // от LKOUT, не должен открыться страницей с адреса LKIN и выполнить скрипт
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'");
        const textType = /^(text\/plain|text\/csv|application\/json)\b/i.test(upstream.contentType) ? upstream.contentType : 'text/plain; charset=utf-8';
        res.status(upstream.status).type(textType).send(upstream.rawText);
      } else {
        res.status(upstream.status).end();
      }
    } catch (err) {
      if (err instanceof PortalInvalidPathError) {
        res.status(400).json({ ok: false, code: err.code, message: err.message });
        return;
      }
      if (err instanceof PortalOfflineError) {
        res.status(503).json({ ok: false, code: PORTAL_OFFLINE_CODE, message: PORTAL_OFFLINE_MESSAGE });
        return;
      }
      res.status(502).json({ ok: false, code: 'PORTAL_PROXY_ERROR', message: 'Ошибка при обращении к кабинету проектировщика.' });
    }
  });
}
