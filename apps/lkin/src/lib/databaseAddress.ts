/** Адрес базы MySQL по частям и одной строкой. Пароль с @, # или / в строке кодируется сам. */
export interface DatabaseAddress { host: string; port: string; database: string; user: string; password: string; ssl: 'false' | 'true' | 'trust' }

export const EMPTY_ADDRESS: DatabaseAddress = { host: '', port: '3306', database: '', user: '', password: '', ssl: 'false' };

const decode = (value: string) => { try { return decodeURIComponent(value); } catch { return value; } };

/**
 * Разобрать вставленную строку. Стандартный URL здесь не годится: пароль в присланной
 * строке часто не закодирован, и «p@ss#1» он понял бы неверно. Граница пароля — последняя
 * «@» перед именем сервера. Не похоже на адрес — null, и вставка идёт обычным путём.
 */
export function splitDatabaseAddress(raw: string): DatabaseAddress | null {
  const found = String(raw || '').trim().match(/^(?:mysql|mariadb):\/\/([^:@/]+):(.*)@(\[[^\]]+\]|[^@:/?#]+)(?::(\d+))?\/([^?#/]+)(?:\?(.*))?$/i);
  if (!found) return null;
  const [, user, password, host, port, database, query] = found;
  const ssl = new URLSearchParams(query || '').get('ssl');
  return { host, port: port || '3306', database: decode(database), user: decode(user), password: decode(password), ssl: ssl === 'true' || ssl === 'trust' ? ssl : 'false' };
}

/** Строка для сервера; пустая, пока не заполнено главное */
export function buildDatabaseAddress(value: DatabaseAddress): string {
  const host = value.host.trim(); const port = value.port.trim() || '3306';
  if (!host || /[\s/@?#]/.test(host) || !/^\d{1,5}$/.test(port) || Number(port) < 1 || Number(port) > 65535) return '';
  if (!value.database.trim() || !value.user.trim() || !value.password) return '';
  const e = encodeURIComponent;
  return `mysql://${e(value.user.trim())}:${e(value.password)}@${host}:${port}/${e(value.database.trim())}${value.ssl === 'false' ? '' : `?ssl=${value.ssl}`}`;
}
