import { validateDatabaseUri } from './databaseUri';

/** Настройка приложения допускает только корпоративную MariaDB/MySQL. */
export function companyDatabaseUri(raw: unknown): string | null {
  const uri = validateDatabaseUri(raw);
  if (!uri) return null;
  try {
    const url = new URL(uri);
    if (!['mysql:', 'mariadb:'].includes(url.protocol) || !url.username || !url.password) return null;
    if (/[\u0000-\u0020\u007f]/.test(uri) || /[\u0000-\u001f\u007f]/.test(decodeURIComponent(url.username + url.password + url.pathname))) return null;
    // URI не может задавать initSql, чтение файлов, socketPath или обход TLS.
    for (const [key, value] of url.searchParams) if (key !== 'ssl' || !['true', 'false', 'trust'].includes(value)) return null;
    return uri;
  } catch { return null; }
}

/**
 * Настройка каждого соединения. Сервера базы у людей разные, и без этого одна и та же
 * запись вела бы себя по-разному:
 *  • строгий режим: слишком длинное значение — ошибка, а не молча обрезанный текст;
 *  • время в UTC: умолчание CURRENT_TIMESTAMP совпадает с тем, что пишет программа;
 *  • READ COMMITTED: проверка «изменил ли коллега» внутри транзакции видит уже
 *    сохранённое, и вставки двух компьютеров не ждут друг друга на промежутках ключей.
 */
export const SESSION_SQL = [
  "SET SESSION sql_mode='STRICT_TRANS_TABLES,ERROR_FOR_DIVISION_BY_ZERO,NO_ENGINE_SUBSTITUTION', SESSION time_zone='+00:00'",
  'SET SESSION TRANSACTION ISOLATION LEVEL READ COMMITTED',
];

/**
 * Только явно разрешённые параметры драйвера; URI не задаёт чтение файлов или SQL.
 * ssl=true — шифрование с проверкой сертификата; ssl=trust — шифрование без проверки:
 * так отвечает MySQL 8 сразу после установки, у него свой самоподписанный сертификат.
 */
export function mariaDatabaseOptions(raw: unknown) {
  const uri = companyDatabaseUri(raw);
  if (!uri) throw new Error('Введите корректное подключение MariaDB/MySQL.');
  const url = new URL(uri);
  const ssl = url.searchParams.get('ssl');
  return {
    host: url.hostname.replace(/^\[|\]$/g, ''), port: Number(url.port || 3306),
    user: decodeURIComponent(url.username), password: decodeURIComponent(url.password),
    database: decodeURIComponent(url.pathname.slice(1)),
    ssl: ssl === 'true' ? { rejectUnauthorized: true } : ssl === 'trust' ? { rejectUnauthorized: false } : false,
    connectTimeout: 8000, permitLocalInfile: false, permitRedirect: false, allowPublicKeyRetrieval: false,
    timezone: 'Z', initSql: SESSION_SQL, keepAliveDelay: 30_000,
  };
}

/**
 * Пул одного компьютера. Своих соединений в простое — одно: по умолчанию драйвер держит
 * открытыми все десять, и полтора десятка сотрудников исчерпали бы предел сервера (151).
 */
export const poolOptions = (raw: unknown) => ({
  ...mariaDatabaseOptions(raw), connectionLimit: 10, minimumIdle: 1, idleTimeout: 120, acquireTimeout: 10_000,
});
