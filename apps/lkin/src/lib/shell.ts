/**
 * Рабочий стол сотрудника в общей базе: единственный на программу экземпляр
 * синхронизации (src/lib/shellSync.ts), подключённый к сети и памяти браузера.
 *
 * Кто хранит здесь своё: окна (windowStore), значки (desktopStore) и личные
 * настройки (userPrefs). Кто вошёл — сообщает src/store/shellBinding.ts.
 */
import { ENV_CONFIG, getAuthToken } from '../config/env';
import { ShellSync, type PutResult, type ShellStorage, type ShellTransport } from './shellSync';
import type { ShellPart } from '../../shared/shellState';

/** Эта вкладка: по метке отличаем свою запись от записи с другого компьютера */
export const SHELL_CLIENT = Math.random().toString(36).slice(2) + Date.now().toString(36);

/** Второй экран — та же программа в отдельном окне браузера со своими окнами внутри */
export const isSecondScreen = (() => {
  try { return new URLSearchParams(window.location.search).get('screen') === '2'; } catch { return false; }
})();
export const WINDOWS_PART: ShellPart = isSecondScreen ? 'windows-2' : 'windows';

/**
 * Этот компьютер. Диски и папки у каждого свои: окно с файлом с одного
 * компьютера на другом открыть нечем (windowStore).
 */
export const THIS_PC = (() => {
  try {
    const known = localStorage.getItem('lk_pc');
    if (known) return known;
    localStorage.setItem('lk_pc', SHELL_CLIENT);
  } catch { /* приватный режим: каждый запуск — новый компьютер */ }
  return SHELL_CLIENT;
})();

const headers = (): Record<string, string> => {
  const token = getAuthToken();
  return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
};
const limit = (ms: number): AbortSignal | undefined => {
  try { return AbortSignal.timeout(ms); } catch { return undefined; }
};

const transport: ShellTransport = {
  load: async () => {
    const res = await fetch(`${ENV_CONFIG.apiUrl}/shell`, { headers: headers(), signal: limit(10_000) });
    return res.ok ? (await res.json())?.parts || {} : null;
  },
  put: async (part, version, value, leaving): Promise<PutResult> => {
    const body = JSON.stringify({ version, value, client: SHELL_CLIENT });
    const res = await fetch(`${ENV_CONFIG.apiUrl}/shell/${part}`, {
      method: 'PUT', headers: headers(), body,
      // Запрос вдогонку закрытой странице браузер принимает только короткий;
      // длинный останется в копии и уйдёт при следующем входе
      ...(leaving ? { keepalive: body.length < 60_000 } : { signal: limit(15_000) }),
    });
    if (res.ok) return { kind: 'ok', version: Number((await res.json()).version) };
    if (res.status === 409) return { kind: 'conflict', current: (await res.json().catch(() => null))?.current || null };
    return [400, 403, 413].includes(res.status) ? { kind: 'refused' } : { kind: 'later' };
  },
};

const storage: ShellStorage = {
  get: (key) => { try { return localStorage.getItem(key); } catch { return null; } },
  set: (key, value) => { try { localStorage.setItem(key, value); } catch { /* приватный режим или места нет */ } },
};

export const shell = new ShellSync(transport, storage);

/**
 * Стол прежних версий жил в памяти браузера, часть — одна на всех, кто сидел за
 * этим компьютером. Отдаём её только тому, кто работал здесь последним, и один
 * раз: иначе следующий сотрудник получил бы чужие значки.
 */
const LEGACY_TAKEN = 'lk_shell_legacy_taken';
const legacyOwner = (() => {
  try { return String(JSON.parse(localStorage.getItem('pdm_session_user') || 'null')?.id || ''); } catch { return ''; }
})();
export function legacyValue<T>(userId: string | null, key: string): T | null {
  try {
    const taken = localStorage.getItem(LEGACY_TAKEN);
    if (!userId || (taken ? taken !== userId : legacyOwner !== userId)) return null;
    const raw = localStorage.getItem(key);
    if (raw === null) return null;
    localStorage.setItem(LEGACY_TAKEN, userId);
    try { return JSON.parse(raw) as T; } catch { return raw as unknown as T; }
  } catch { return null; }
}
