/** Вход, первый запуск и смена своего пароля: один вид отказа для всех трёх форм. */
import { ENV_CONFIG, markSessionEstablished, rotateSession, setAuthToken } from '../config/env';
import type { User } from '../services/dataService';

export class AuthError extends Error {
  constructor(message: string, readonly status: number, readonly code = '', readonly retryAfter = 0, readonly field = '') { super(message); }
}

async function send(path: string, body: unknown): Promise<User> {
  let response: Response;
  try {
    response = await fetch(`${ENV_CONFIG.apiUrl}${path}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(30000),
    });
  } catch {
    throw new AuthError('Программа не отвечает. Проверьте, что LK-in запущена, и повторите.', 0, 'NO_SERVER');
  }
  const data: any = await response.json().catch(() => null);
  if (!response.ok || !data?.success || !data.user) {
    throw new AuthError(data?.message || data?.error || 'Не удалось выполнить действие. Повторите попытку.', response.status, data?.code, Number(data?.retryAfter) || 0, data?.field);
  }
  // Сеанс — до показа программы: первые же запросы экранов уходят уже с ним
  await setAuthToken(data.token || '');
  markSessionEstablished();
  return data.user;
}

export const login = (symbol: string, password: string) => send('/login', { symbol, password });
export const createOwner = (values: { code?: string; symbol: string; name: string; password: string }) => send('/owner/setup', values);
export const changeOwnPassword = (currentPassword: string, password: string) => rotateSession(() => send('/auth/password', { currentPassword, password }));

export async function ownerSetupState(): Promise<{ needed: boolean; codeRequired: boolean; canLogin: boolean }> {
  try {
    const response = await fetch(`${ENV_CONFIG.apiUrl}/owner/setup`, { cache: 'no-store', signal: AbortSignal.timeout(10000) });
    const data = response.ok ? await response.json() : null;
    return { needed: data?.needed === true, codeRequired: data?.codeRequired !== false, canLogin: data?.canLogin === true };
  } catch { return { needed: false, codeRequired: true, canLogin: true }; }
}
