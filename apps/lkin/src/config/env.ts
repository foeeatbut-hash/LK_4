/** Окно работает с API того же сервера, с которого открыто; база выбирается на сервере (LKIN_DB). */
import { csrfCookieName } from '../../shared/sessionCookies';
import { maskSecrets } from '../lib/serverUrl';
import { failureText } from '../lib/failureText';
import { diagnosticFetch } from '../lib/diagnostics';

// Миграция: старый адрес не должен получить пароль или сессию после обновления.
try { localStorage.removeItem('flux_server_url'); } catch (_) {}
export let serverUrlWarning = '';
export function getConfiguredServerUrl(): string { return ''; }
export function getServerBaseUrl(): string {
  return typeof window !== 'undefined' && window.location.protocol === 'file:' ? 'http://localhost:3000' : '';
}
export async function setConfiguredServerUrl(url: string): Promise<void> {
  if (url.trim()) throw new Error('Адрес сервера задаётся адресом страницы: откройте программу с нужного сервера.');
  try { localStorage.removeItem('flux_server_url'); } catch (_) {}
}

// Сессия браузера живёт в HttpOnly-cookie; подключение к чужому адресу держит токен только в памяти.
try { localStorage.removeItem('flux_auth_token'); } catch (_) {}
let authToken = '';
let sessionEstablished = false;
const LOGGED_OUT_KEY = 'flux_local_logged_out';
function locallyLoggedOut(): boolean {
  try { return localStorage.getItem(LOGGED_OUT_KEY) === '1'; } catch { return false; }
}
export function getAuthToken(): string { return authToken; }
export async function setAuthToken(token: string): Promise<void> {
  const nextToken = token || '';
  try { localStorage.removeItem('flux_auth_token'); } catch (_) {}
  authToken = nextToken;
  sessionEstablished = !!nextToken;
}
export async function initializeAuthToken(): Promise<void> {
  // Old unencrypted sessions are deliberately not trusted or migrated.
  try { localStorage.removeItem('flux_auth_token'); } catch (_) {}
  if (locallyLoggedOut()) { authToken = ''; return; }
}
export function markSessionEstablished(): void {
  sessionEstablished = true;
  try { localStorage.removeItem(LOGGED_OUT_KEY); } catch (_) {}
  try { window.dispatchEvent(new Event('flux:session-changed')); } catch (_) {}
}
export function getAuthSessionKey(): string { return locallyLoggedOut() ? '' : authToken || (usesCookieTransport() ? csrfCookie() : ''); }
export function usesCookieTransport(): boolean {
  return typeof window !== 'undefined' && window.location.protocol !== 'file:' && (!SERVER_BASE_URL || new URL(SERVER_BASE_URL).origin === window.location.origin);
}
export async function logoutSession(): Promise<{ remoteRevoked: boolean }> {
  let remoteRevoked = false;
  try {
    const response = await fetch('/api/logout', { method: 'POST', signal: AbortSignal.timeout(8000) });
    remoteRevoked = response.ok || response.status === 401;
  } catch { /* Local logout must remain available when the database/network is down. */ }
  // Старая HttpOnly-cookie не должна вернуть профиль после выхода.
  try { localStorage.setItem(LOGGED_OUT_KEY, '1'); } catch (_) {}
  authToken = '';
  sessionEstablished = false;
  await setAuthToken('');
  return { remoteRevoked };
}
/**
 * Смена своего пароля закрывает прежний сеанс и открывает новый. Фоновые запросы,
 * ушедшие ещё со старым, вернут 401 — это не конец работы, и выбрасывать человека
 * за них нельзя. Поэтому отказ принимается во внимание, только если запрос нёс
 * нынешний сеанс.
 */
let sessionEpoch = 0;
let sessionRotating = false;
export async function rotateSession<T>(change: () => Promise<T>): Promise<T> {
  sessionRotating = true;
  try { return await change(); } finally { sessionEpoch++; sessionRotating = false; }
}
function csrfCookie(): string {
  try {
    const name = `${csrfCookieName(location.host)}=`;
    const part = document.cookie.split(';').find(value => value.trim().startsWith(name));
    return part ? decodeURIComponent(part.trim().slice(name.length)) : '';
  } catch (_) { return ''; }
}

// Адрес зафиксирован на момент загрузки: смена сервера = перезагрузка окна,
// чтобы не жить в состоянии «половина запросов туда, половина сюда»
export const SERVER_BASE_URL = getServerBaseUrl();

export const ENV_CONFIG = {
  // '' + '/api' = относительный '/api' — работает в браузере, открытом с сервера
  apiUrl: `${SERVER_BASE_URL}/api`,
  // socket.io сам поднимает websocket поверх http(s)-адреса
  socketUrl: SERVER_BASE_URL ||
    (typeof window !== 'undefined' && window.location.protocol !== 'file:'
      ? window.location.origin
      : 'http://localhost:3000'),
};

// Глобальная обёртка fetch: (1) переписывает корневые пути (/api/…, /chat_files/…)
// на адрес сервера, когда страница открыта не с него (Electron file:// или задан
// сервер Flux); (2) подробно логирует запросы/ответы в журнал — чтобы в
// crash-логе было видно «что нажали → какой запрос → что ответил сервер».
if (typeof window !== 'undefined') {
  const needsRewrite = window.location.protocol === 'file:';
  const baseUrl = SERVER_BASE_URL || 'http://localhost:3000';
  // Диагностика встаёт ВНУТРЬ этой обёртки, а не поверх неё: так она видит уже
  // переписанный адрес и уже подставленный токен — то есть то, что
  // действительно ушло на сервер, а не то, что просил вызывающий код
  const originalFetch = diagnosticFetch(window.fetch.bind(window));

  /**
   * Запись в журнал. Пароли замазываются ВСЕГДА и на входе, а не там, где о них
   * вспомнили: строка подключения к базе однажды уже уехала в журнал открытым
   * текстом — вместе с паролем от общей базы отдела.
   */
  const logApi = (level: 'INFO' | 'ERROR', ctx: string, msg: string) => {
    // Доставка самих записей об ошибках: её сбой новой записи не порождает
    if (msg.includes('/api/errors')) return;
    try {
      // ленивый импорт, чтобы не создавать циклов на этапе модуля
      const store = (window as any).__pdmLogStore;
      if (store) store.getState().addLog(level, ctx, maskSecrets(msg));
    } catch (_) {}
  };

  window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    let urlForLog = '';
    try {
      if (typeof input === 'string') {
        urlForLog = input;
        if (needsRewrite && input.startsWith('/')) input = baseUrl + input;
      } else if (input instanceof URL) {
        urlForLog = input.pathname + input.search;
        if (needsRewrite && input.protocol === 'file:') input = baseUrl + input.pathname + input.search;
      } else if (typeof Request !== 'undefined' && input instanceof Request) {
        urlForLog = input.url;
        if (needsRewrite && input.url.startsWith('file://')) {
          const u = new URL(input.url);
          input = new Request(baseUrl + u.pathname + u.search, input);
        }
      }
    } catch (e) {}

    const method = (init?.method || (input instanceof Request ? input.method : 'GET') || 'GET').toUpperCase();
    // Only the configured API origin may receive session credentials. A URL
    // containing /api/ on an unrelated service must never receive our bearer.
    let isApi = false;
    try {
      const target = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, window.location.href);
      const apiOrigin = new URL(SERVER_BASE_URL || window.location.origin).origin;
      isApi = target.origin === apiOrigin && target.pathname.startsWith('/api/');
    } catch (_) {}
    const shortUrl = urlForLog.replace(/^https?:\/\/[^/]+/, '').replace(/^.*\/api\//, '/api/')
      // Подписи и токены в строке запроса (?s=, ?token=) в журнал не попадают
      .replace(/([?&](?:s|sig|signature|token|access_token|key|auth)=)[^&#]*/gi, '$1***');
    let sentToken = false;
    const sentEpoch = sessionEpoch;
    const sentWhileRotating = sessionRotating;
    if (isApi) {
      const token = getAuthToken();
      const headers = new Headers(init?.headers || (input instanceof Request ? input.headers : undefined));
      const own = headers.get('Authorization') || '';
      if (token && (!own || /^Bearer\s*$/i.test(own))) headers.set('Authorization', `Bearer ${token}`);
      sentToken = !!headers.get('Authorization') || sessionEstablished;
      const sameOrigin = !SERVER_BASE_URL || new URL(SERVER_BASE_URL).origin === window.location.origin;
      if (['/api/login', '/api/owner/setup', '/api/auth/password'].includes(shortUrl)) {
        headers.set('X-Flux-Auth-Transport', sameOrigin ? 'cookie' : 'memory');
      }
      if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) {
        const csrf = csrfCookie();
        if (csrf && sameOrigin) headers.set('X-Flux-CSRF', csrf);
        // Ключ повтора записи (server/opReceipt.ts): один логический запрос — один ключ.
        // Автоповтора здесь нет; кто повторяет запрос сам (очередь действий без связи,
        // К6), обязан передать свой X-Flux-Op-Id — тогда он сохранится и при повторе
        if (!headers.get('X-Flux-Op-Id')) {
          try { headers.set('X-Flux-Op-Id', crypto.randomUUID()); } catch (_) { /* старый webview без crypto.randomUUID — запрос идёт без ключа */ }
        }
      }
      init = { ...(init || {}), headers, credentials: sameOrigin ? 'include' : 'omit' };
    }
    // Фоновые поллинги (уведомления, чат) идут каждые несколько секунд —
    // их успешные запросы не пишем, чтобы не забивать журнал шумом (ошибки пишем)
    const isBackgroundPoll = method === 'GET' && /\/api\/(notifications|chat\/(messages|group-messages|groups))/.test(shortUrl);
    if (isApi && !isBackgroundPoll) logApi('INFO', 'Запрос', `${method} ${shortUrl}`);

    try {
      const res = await originalFetch(input as any, init);
      if (isApi && (!isBackgroundPoll || !res.ok)) {
        logApi(res.ok ? 'INFO' : 'ERROR', 'Ответ', `${res.status} ${method} ${shortUrl}`);
        /**
         * У отказа читаем объяснение сервера.
         *
         * Раньше в журнале оставалось голое «500 GET /api/calendar/events», и
         * причина терялась насовсем: сервер её называл, но никто не слушал.
         * Именно поэтому поломка календаря на общей базе неделю выглядела как
         * «программа выкидывает из календаря» без единой зацепки.
         *
         * Тело читаем с копии ответа, чтобы не отобрать его у вызывающего кода.
         * Длинный дамп сохраняется с двух концов: причина у драйверов базы
         * стоит в конце, и обрезка по началу выбрасывала именно её
         * (правила — lib/failureText).
         */
        if (!res.ok) {
          res.clone().text()
            .then((body) => {
              const said = failureText(body);
              if (said) logApi('ERROR', 'Ответ', `${res.status} ${shortUrl} — ${said}`);
            })
            .catch(() => { /* тело уже прочитано или его нет */ });
        }
      }
      /**
       * Сессия недействительна → на экран входа. Но только если запрос
       * ДЕЙСТВИТЕЛЬНО нёс токен.
       *
       * Отказ на запрос без токена означает ошибку в коде, а не конец сессии,
       * и выбрасывать за неё человека из программы — худшее из возможных
       * решений: он теряет несохранённое и не понимает, за что.
       *
       * /api/login не считается: там 401 = просто неверный пароль.
       */
      if (res.status === 401 && isApi && sentToken && !shortUrl.startsWith('/api/login') && !shortUrl.startsWith('/api/owner/setup')) {
        if (sentEpoch === sessionEpoch && !sessionRotating && !sentWhileRotating) {
          // Причину называет сервер: «профиль отключён», «пароль изменён» — экран входа её покажет
          const reason = await res.clone().json().then((body: any) => String(body?.error || ''), () => '');
          try { window.dispatchEvent(new CustomEvent('flux:auth-expired', { detail: { reason } })); } catch (_) {}
        }
      } else if (res.status === 401 && isApi && !sentToken && shortUrl !== '/api/auth/me') {
        logApi('ERROR', 'Ответ', `401 ${shortUrl} — запрос ушёл без токена (ошибка в коде, сессия цела)`);
      }
      return res;
    } catch (err: any) {
      if (isApi) logApi('ERROR', 'Сбой запроса', `${method} ${shortUrl}: ${err?.message || err}`);
      throw err;
    }
  }) as typeof window.fetch;
}
