/**
 * Отказ самой базы при входе и проверке сеанса: код, HTTP-статус и текст для человека.
 * null — ошибка не в базе. Подпись та же, что у общего classifyDbError треда MySQL
 * (server/dbError.ts): когда он попадёт в lk-5, этот файл заменяется им.
 */
export interface DatabaseFailure { code: 'DB_UNAVAILABLE' | 'DB_ACCESS' | 'DB_SCHEMA' | 'DB_BUSY'; status: number; message: string }

/** Драйвер прячет причину во вложенных полях (cause, meta) — собираем всё, что есть */
function words(error: any): string {
  const parts: string[] = [];
  const seen = new Set<any>();
  const walk = (value: any, depth: number) => {
    if (!value || depth > 4 || seen.has(value)) return;
    if (typeof value === 'string') { parts.push(value); return; }
    if (typeof value === 'number') { parts.push(String(value)); return; }
    if (typeof value !== 'object') return;
    seen.add(value);
    for (const key of ['name', 'code', 'errno', 'kind', 'message', 'originalMessage', 'originalCode', 'cause', 'meta', 'driverAdapterError']) walk(value[key], depth + 1);
  };
  walk(error, 0);
  return parts.join(' | ');
}

export function databaseFailure(error: unknown): DatabaseFailure | null {
  const text = words(error);
  if (/ER_ACCESS_DENIED|ER_DBACCESS_DENIED|ER_TABLEACCESS_DENIED|\bP1000\b|\bP1010\b|Access denied|AuthenticationFailed/i.test(text)) {
    return { code: 'DB_ACCESS', status: 503, message: 'База не приняла логин или пароль подключения. Проверьте адрес в блоке «База данных».' };
  }
  if (/\bP2021\b|\bP2022\b|ER_NO_SUCH_TABLE|ER_BAD_FIELD|TableDoesNotExist|ColumnNotFound|no such table|no such column|Unknown column|отсутствует; сначала подготовьте/i.test(text)) {
    return { code: 'DB_SCHEMA', status: 503, message: 'Структура базы не подходит этой версии LK-in. Сообщите администратору.' };
  }
  if (/SQLITE_BUSY|SQLITE_LOCKED|database is locked|ER_LOCK_WAIT|ER_LOCK_DEADLOCK/i.test(text)) {
    return { code: 'DB_BUSY', status: 503, message: 'База сейчас занята. Повторите через несколько секунд.' };
  }
  if (/ECONNREFUSED|ECONNRESET|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|ENOTFOUND|EPIPE|\bP1001\b|\bP1002\b|\bP1008\b|\bP1017\b|\bP2024\b|pool timeout|Can't reach database|DatabaseNotReachable|SocketTimeout|ConnectionClosed|socket has unexpectedly been closed|Connection (?:lost|closed|killed)|ER_CONNECTION|ER_GET_CONNECTION_TIMEOUT|ER_SOCKET|SQLITE_CANTOPEN|SQLITE_CORRUPT|SQLITE_NOTADB/i.test(text)) {
    return { code: 'DB_UNAVAILABLE', status: 503, message: 'Нет связи с базой данных. Проверьте сеть и повторите.' };
  }
  return null;
}
