/**
 * Подробности без секретов.
 *
 * Записи нарочно подробные: текст ошибки, тело запроса, адрес. Читает их только
 * администратор, но пароль, ключ сеанса и адрес базы не должны попасть и к нему.
 * Поэтому всё, что идёт в запись, проходит здесь: имена полей, известные виды
 * секретов и точные значения, которые программа знает сама (пароль базы).
 */

const HIDDEN = '[скрыто]';
const SECRET_KEY = /pass(?:word|wd|phrase)?|pwd|парол|token|secret|cookie|authorization|csrf|api[_-]?key|private[_-]?key|credential|connection|database[_-]?url|(?:^|_)(?:sig|otp|pin|auth)$|setupcode|launchcode/i;
const known = new Map<string, string>();

/** Точное значение, которое нельзя показывать ни в каком тексте: пароль базы, ключ сеанса */
export function rememberSecret(value: string | null | undefined, label = HIDDEN): void {
  const text = String(value || '');
  // Слишком короткое совпадало бы с обычными словами и числами
  if (text.length < 4) return;
  known.set(text, label);
  try { const encoded = encodeURIComponent(text); if (encoded !== text) known.set(encoded, label); } catch { /* одиночный суррогат */ }
}

/** Адрес подключения целиком: пароль, пользователь, сервер и имя базы */
export function rememberDatabase(address: string | null | undefined): void {
  try {
    const url = new URL(String(address || ''));
    const open = (v: string) => { try { return decodeURIComponent(v); } catch { return v; } };
    rememberSecret(open(url.password));
    if (url.username !== 'root') rememberSecret(open(url.username), '[пользователь базы]');
    if (!/^(localhost|127\.0\.0\.1|\[?::1\]?)$/i.test(url.hostname)) rememberSecret(url.hostname, '[сервер базы]');
  } catch { /* не адрес */ }
}

export function scrubText(value: unknown, limit = 2000): string {
  let text = typeof value === 'string' ? value : String(value ?? '');
  // Огромное сначала режем: правила ниже проходят строку несколько раз
  if (text.length > limit * 4) text = `${text.slice(0, limit * 2)}\n…\n${text.slice(-limit * 2)}`;
  for (const [secret, label] of known) if (text.includes(secret)) text = text.split(secret).join(label);
  text = text
    .replace(/\b(?:mysql|mariadb|postgres(?:ql)?|mongodb|redis|amqp|smtps?|imaps?):\/\/[^\s"'<>]+/gi, '[адрес подключения]')
    .replace(/([a-z][a-z0-9+.-]*:\/\/)[^\s/@"']+@/gi, `$1${HIDDEN}@`)
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9+/=._-]{8,}/gi, `$1 ${HIDDEN}`)
    .replace(/\beyJ[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]*/g, HIDDEN)
    .replace(/(Код (?:запуска|входа)\s*[:=]?\s*)\S+/gi, `$1${HIDDEN}`)
    .replace(/((?:["']?)(?:[\w-]*(?:password|passwd|pwd|secret|token|api[_-]?key|cookie|csrf)|authorization|пароль)["']?\s*[:=]\s*)(?:"[^"\n]*"|'[^'\n]*'|[^\s,;&}\]]+)/gi, `$1${HIDDEN}`)
    // Подпись ссылки действует как ключ к файлу
    .replace(/([?&](?:s|sig|signature|key|auth|code)=)[^&#\s"']+/gi, `$1${HIDDEN}`);
  return text.length > limit ? `${text.slice(0, Math.ceil(limit * 0.6))}\n… (${text.length - limit} знаков пропущено)\n${text.slice(-Math.floor(limit * 0.4))}` : text;
}

/** Только устройство: какие поля и какой длины. Для переписки, заметок и почты */
export function shapeOf(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return value ?? null;
  if (typeof value === 'string') return `текст, ${value.length} зн.`;
  if (typeof value !== 'object') return typeof value === 'number' ? 'число' : typeof value;
  if (Array.isArray(value)) return `список, ${value.length}`;
  if (depth >= 2) return 'объект';
  return Object.fromEntries(Object.entries(value as object).slice(0, 40).map(([k, v]) => [k.slice(0, 60), SECRET_KEY.test(k) ? HIDDEN : shapeOf(v, depth + 1)]));
}

/** Значение с содержимым, но без секретов и без громоздкого */
export function scrubValue(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return value ?? null;
  if (typeof value === 'string') return scrubText(value, 300);
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (typeof value === 'bigint') return String(value);
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? 'неверная дата' : value.toISOString();
  if (typeof value !== 'object') return typeof value;
  if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) return `данные, ${value.byteLength} байт`;
  if (depth >= 5) return Array.isArray(value) ? `список, ${value.length}` : 'объект';
  if (Array.isArray(value)) {
    const head = value.slice(0, 10).map((v) => scrubValue(v, depth + 1));
    return value.length > 10 ? [...head, `… ещё ${value.length - 10}`] : head;
  }
  const entries = Object.entries(value as object);
  const out: Record<string, unknown> = {};
  for (const [key, v] of entries.slice(0, 40)) out[key.slice(0, 60)] = SECRET_KEY.test(key) ? HIDDEN : scrubValue(v, depth + 1);
  if (entries.length > 40) out['…'] = `ещё полей: ${entries.length - 40}`;
  return out;
}
