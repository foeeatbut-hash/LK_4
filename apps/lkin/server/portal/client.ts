import { randomUUID } from 'node:crypto';
import { encodeActor, SERVICE_CALL_TIMEOUT_MS, type ActorRef, type ServiceHeaders } from '@veza/core';
import type { ServiceKeyStore } from '../service/keys';

export const PORTAL_OFFLINE_CODE = 'PORTAL_OFFLINE';
export const PORTAL_OFFLINE_MESSAGE =
  'Кабинет проектировщика недоступен, данные покажутся, когда связь восстановится';

/** Порт LKOUT по умолчанию (совпадает с apps/lkout/server/index.ts и local/lk.ps1). */
// C29: по умолчанию LKIN и LKOUT оба слушают 3000, и адрес «по умолчанию» указывал на
// сам LKIN. Запасной адрес — тот же, что в server.ts, а адрес, совпадающий с самим
// LKIN, отклоняется (portalTargetsSelf): сервер не шлёт ключ сервиса сам себе
export const DEFAULT_LKOUT_URL = 'http://127.0.0.1:3001';

/** Указывает ли адрес кабинета на этот же LKIN (та же машина и тот же порт) */
export function portalTargetsSelf(baseUrl: string, env: NodeJS.ProcessEnv = process.env): boolean {
  try {
    const url = new URL(baseUrl);
    const own = Number(env.LKIN_PORT || env.PORT) || 3000;
    const port = Number(url.port || (url.protocol === 'https:' ? 443 : 80));
    return ['127.0.0.1', 'localhost', '[::1]', '::1', '0.0.0.0'].includes(url.hostname.toLowerCase()) && port === own;
  } catch { return false; }
}
export const ALLOWED_PORTAL_UPSTREAM_PREFIX = '/api/staff/';

export class PortalOfflineError extends Error {
  readonly code = PORTAL_OFFLINE_CODE;
  readonly status = 503;

  constructor(cause?: unknown) {
    super(PORTAL_OFFLINE_MESSAGE);
    this.name = 'PortalOfflineError';
    if (cause !== undefined) (this as Error & { cause?: unknown }).cause = cause;
  }
}

export class PortalInvalidPathError extends Error {
  readonly code = 'INVALID_PORTAL_PATH';
  readonly status = 400;

  constructor(message = 'Некорректный путь запроса к кабинету.') {
    super(message);
    this.name = 'PortalInvalidPathError';
  }
}

export type PortalProxyMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export interface PortalProxyRequest {
  method: PortalProxyMethod;
  /** Путь после `/api/staff` с опциональной строкой запроса, например `/queue?filter=mine`. */
  pathWithQuery: string;
  actor: ActorRef;
  body?: unknown;
  requestId?: string;
}

export interface PortalProxyResponse {
  status: number;
  contentType: string;
  body: unknown;
  rawText: string;
  requestId: string;
}

export interface PortalBinaryResponse {
  status: number;
  contentType: string;
  contentDisposition?: string;
  buffer: Buffer;
  requestId: string;
}

export interface PortalClient {
  readonly baseUrl?: string;
  readonly publicUrl?: string;
  proxy(req: PortalProxyRequest): Promise<PortalProxyResponse>;
  proxyBinary?(req: PortalProxyRequest): Promise<PortalBinaryResponse>;
}

export interface PortalClientOptions {
  baseUrl?: string;
  publicUrl?: string;
  keyStore: ServiceKeyStore;
  timeoutMs?: number;
  retryDelaysMs?: readonly number[];
}

const RETRYABLE_STATUS = new Set([502, 503, 504]);
const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/;
const ENCODED_TRAVERSAL_RE = /%(?:2e|2f|5c|00|25(?:2e|2f|5c|00))/i;
const SCHEME_PREFIX_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;

function firstNonEmpty(...values: Array<string | undefined>): string {
  for (const v of values) {
    const trimmed = typeof v === 'string' ? v.trim() : '';
    if (trimmed) return trimmed;
  }
  return '';
}

export function resolvePortalBaseUrl(explicitBaseUrl?: string): string {
  const chosen = firstNonEmpty(
    explicitBaseUrl,
    process.env.LKOUT_INTERNAL_URL,
    process.env.LKOUT_SERVICE_URL,
    process.env.PORTAL_API_URL,
    process.env.LKOUT_URL,
    process.env.LKOUT_PUBLIC_URL,
    DEFAULT_LKOUT_URL,
  );
  return chosen.replace(/\/+$/, '');
}

export function resolvePortalPublicUrl(explicitPublicUrl?: string): string {
  const chosen = firstNonEmpty(
    explicitPublicUrl,
    process.env.LKOUT_PUBLIC_URL,
    process.env.LK_PUBLIC_URL,
    process.env.PORTAL_PUBLIC_URL,
    process.env.LKOUT_URL,
    process.env.PORTAL_API_URL,
    DEFAULT_LKOUT_URL,
  );
  return chosen.replace(/\/+$/, '');
}

export function validatePortalSubPath(
  rawSubPath: string,
): { ok: true; subPath: string } | { ok: false; reason: string } {
  const raw = String(rawSubPath ?? '');

  if (CONTROL_CHAR_RE.test(raw)) {
    return { ok: false, reason: 'Управляющие символы и нулевые байты в пути запрещены.' };
  }
  if (raw.includes('\\')) {
    return { ok: false, reason: 'Обратные слэши в пути запрещены.' };
  }
  if (raw.includes('?') || raw.includes('#')) {
    return { ok: false, reason: 'Параметры запроса и фрагменты не допускаются внутри пути.' };
  }
  if (ENCODED_TRAVERSAL_RE.test(raw)) {
    return { ok: false, reason: 'Закодированные последовательности обхода пути запрещены.' };
  }

  const trimmedLeading = raw.replace(/^\/+/, '');
  if (SCHEME_PREFIX_RE.test(trimmedLeading) || raw.startsWith('//') || raw.includes('://')) {
    return { ok: false, reason: 'Абсолютные URL и схемы протоколов в пути запрещены.' };
  }
  if (raw.includes('//')) {
    return { ok: false, reason: 'Двойные слэши в пути запрещены.' };
  }

  const segments = trimmedLeading ? trimmedLeading.split('/') : [];
  for (const seg of segments) {
    if (!seg || seg === '.' || seg === '..' || seg.includes('..')) {
      return { ok: false, reason: 'Последовательности обхода каталогов в пути запрещены.' };
    }
    let decoded: string;
    try {
      decoded = decodeURIComponent(seg);
    } catch {
      return { ok: false, reason: 'Некорректное URL-кодирование сегмента пути.' };
    }
    if (
      CONTROL_CHAR_RE.test(decoded) ||
      decoded.includes('/') ||
      decoded.includes('\\') ||
      decoded === '.' ||
      decoded === '..' ||
      decoded.includes('..') ||
      SCHEME_PREFIX_RE.test(decoded)
    ) {
      return { ok: false, reason: 'Недопустимые символы в декодированном сегменте пути.' };
    }
  }

  return { ok: true, subPath: `/${segments.join('/')}` };
}

export function buildSafePortalUpstreamUrl(
  baseUrl: string,
  pathWithQuery: string,
  allowedPrefix = ALLOWED_PORTAL_UPSTREAM_PREFIX,
): string {
  const raw = String(pathWithQuery ?? '');
  if (CONTROL_CHAR_RE.test(raw)) {
    throw new PortalInvalidPathError('Управляющие символы в запросе к кабинету запрещены.');
  }
  const hashIdx = raw.indexOf('#');
  if (hashIdx >= 0) {
    throw new PortalInvalidPathError('Фрагмент URL (#) не допускается в прокси-запросе.');
  }

  const qIdx = raw.indexOf('?');
  const rawPath = qIdx >= 0 ? raw.slice(0, qIdx) : raw;
  const rawQuery = qIdx >= 0 ? raw.slice(qIdx) : '';

  const checked = validatePortalSubPath(rawPath);
  // `=== false`, а не `!ok`: без strictNullChecks TypeScript не сужает объединение по `!ok`
  if (checked.ok === false) {
    throw new PortalInvalidPathError(checked.reason);
  }

  let baseParsed: URL;
  try {
    baseParsed = new URL(baseUrl);
  } catch {
    throw new PortalInvalidPathError('Некорректный базовый URL кабинета проектировщика.');
  }
  if (baseParsed.protocol !== 'http:' && baseParsed.protocol !== 'https:') {
    throw new PortalInvalidPathError('Базовый URL кабинета должен использовать http или https.');
  }

  const normalizedPrefix = allowedPrefix.endsWith('/') ? allowedPrefix : `${allowedPrefix}/`;
  const prefixNoTrail = normalizedPrefix.replace(/\/+$/, '');
  const basePathPrefix = baseParsed.pathname.replace(/\/+$/, '');
  const expectedPrefix = `${basePathPrefix}${normalizedPrefix}`;
  const expectedPrefixNoTrail = `${basePathPrefix}${prefixNoTrail}`;
  const relativeSubPath = checked.subPath.replace(/^\/+/, '');
  const candidatePath = relativeSubPath ? `${expectedPrefix}${relativeSubPath}` : expectedPrefixNoTrail;

  let target: URL;
  try {
    target = new URL(`${candidatePath}${rawQuery}`, baseParsed.origin);
  } catch {
    throw new PortalInvalidPathError('Не удалось сформировать целевой URL проксирования.');
  }

  if (target.origin !== baseParsed.origin) {
    throw new PortalInvalidPathError('Обнаружена попытка смены целевого хоста при проксировании.');
  }
  if (
    target.pathname !== expectedPrefixNoTrail &&
    !target.pathname.startsWith(expectedPrefix)
  ) {
    throw new PortalInvalidPathError('Целевой путь выходит за пределы разрешённого префикса /api/staff/.');
  }
  if (target.pathname.includes('..') || target.pathname.includes('//')) {
    throw new PortalInvalidPathError('Нормализованный путь содержит недопустимые последовательности.');
  }

  return target.toString();
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function createPortalClient(options: PortalClientOptions): PortalClient {
  const normalizedBase = resolvePortalBaseUrl(options.baseUrl);
  const normalizedPublic = resolvePortalPublicUrl(options.publicUrl);
  const timeoutMs = options.timeoutMs ?? SERVICE_CALL_TIMEOUT_MS;

  return {
    baseUrl: normalizedBase,
    publicUrl: normalizedPublic,

    async proxy(req: PortalProxyRequest): Promise<PortalProxyResponse> {
      if (portalTargetsSelf(normalizedBase)) throw new PortalOfflineError(new Error('Адрес кабинета проектировщика совпадает с адресом LKIN: задайте LKOUT_URL'));
      const requestId = req.requestId || randomUUID();
      const url = buildSafePortalUpstreamUrl(normalizedBase, req.pathWithQuery);
      const hasBody = req.method !== 'GET' && req.method !== 'DELETE' && req.body !== undefined;
      const retryDelays = options.retryDelaysMs ?? (req.method === 'GET' ? [200, 500] : []);

      const headers: Record<string, string> = {
        ...({
          'x-service-key': options.keyStore.getOutgoingKey('lkin_to_lkout'),
          'x-act-as': encodeActor(req.actor),
          'x-request-id': requestId,
        } satisfies ServiceHeaders),
        ...(hasBody ? { 'content-type': 'application/json' } : {}),
      };

      const payload = hasBody ? JSON.stringify(req.body) : undefined;
      let lastError: unknown;

      for (let attempt = 0; attempt <= retryDelays.length; attempt++) {
        try {
          const res = await fetch(url, {
            method: req.method,
            headers,
            body: payload,
            signal: AbortSignal.timeout(timeoutMs),
          });
          if (RETRYABLE_STATUS.has(res.status) && attempt < retryDelays.length) {
            await sleep(retryDelays[attempt]);
            continue;
          }
          const rawText = await res.text();
          const contentType = res.headers.get('content-type') || 'application/json; charset=utf-8';
          let body: unknown = null;
          if (rawText) {
            try {
              body = JSON.parse(rawText);
            } catch {
              body = rawText;
            }
          }
          return { status: res.status, contentType, body, rawText, requestId };
        } catch (err) {
          lastError = err;
          if (attempt < retryDelays.length) {
            await sleep(retryDelays[attempt]);
            continue;
          }
        }
      }

      throw new PortalOfflineError(lastError);
    },

    async proxyBinary(req: PortalProxyRequest): Promise<PortalBinaryResponse> {
      if (portalTargetsSelf(normalizedBase)) throw new PortalOfflineError(new Error('Адрес кабинета проектировщика совпадает с адресом LKIN: задайте LKOUT_URL'));
      const requestId = req.requestId || randomUUID();
      const url = buildSafePortalUpstreamUrl(normalizedBase, req.pathWithQuery);
      const headers: Record<string, string> = {
        ...({
          'x-service-key': options.keyStore.getOutgoingKey('lkin_to_lkout'),
          'x-act-as': encodeActor(req.actor),
          'x-request-id': requestId,
        } satisfies ServiceHeaders),
      };
      try {
        const res = await fetch(url, { method: req.method, headers, signal: AbortSignal.timeout(timeoutMs) });
        const ab = await res.arrayBuffer();
        return {
          status: res.status,
          contentType: res.headers.get('content-type') || 'application/octet-stream',
          contentDisposition: res.headers.get('content-disposition') || undefined,
          buffer: Buffer.from(ab),
          requestId,
        };
      } catch (err) {
        throw new PortalOfflineError(err);
      }
    },
  };
}
