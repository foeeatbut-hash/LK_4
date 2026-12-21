import { ApiError } from './client';

type ErrorCode = ApiError['code'];
const CODES: ReadonlySet<string> = new Set(['FORBIDDEN', 'NOT_FOUND', 'NETWORK', 'VALIDATION']);

/** Префикс базового пути приложения (например, '' для '/' или '/cabinet' для '/cabinet/'). */
export function apiUrl(path: string): string {
  const rawBase =
    (import.meta as ImportMeta & { env?: { BASE_URL?: string } }).env?.BASE_URL || '/';
  const base = rawBase.replace(/\/+$/, '');
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return `${base}${normalizedPath}`;
}

/** Вызов функции сервера кабинета. Сессия — в cookie, пользователя сервер
 *  берёт из неё, а не из запроса. */
export async function rpc<T>(name: string, args: unknown[]): Promise<T> {
  let res: Response;
  try {
    res = await fetch(apiUrl(`/api/rpc/${encodeURIComponent(name)}`), {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ args }),
    });
  } catch {
    throw new ApiError('NETWORK', 'Сервер кабинета недоступен. Проверьте связь и повторите.');
  }
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    // пустой или не JSON ответ — разберём по статусу ниже
  }
  if (!res.ok) {
    const err = (body ?? {}) as { code?: string; message?: string };
    const code = (err.code && CODES.has(err.code) ? err.code : 'NETWORK') as ErrorCode;
    throw new ApiError(code, err.message || `Ошибка сервера (${res.status}).`);
  }
  return (body as { result: T }).result;
}
