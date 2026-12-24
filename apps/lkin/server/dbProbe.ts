/**
 * Проба адреса базы отдельным соединением, до создания клиента.
 *
 * Пул клиента на неверный адрес ждёт десятки секунд и отвечает одним общим
 * «нет соединения». Одно прямое соединение отказывает сразу и точно: не найден
 * сервер, закрыт порт, не подошёл пароль, нет такой базы.
 */
import { mariaDatabaseOptions } from '../shared/companyDatabase.js';
import { dbFailure, type DbFailure } from './dbError.js';

const TEXT: Record<string, [DbFailure['code'], string]> = {
  ENOTFOUND: ['DB_UNAVAILABLE', 'Сервер с таким именем не найден. Проверьте адрес и подключение к сети компании.'],
  EAI_AGAIN: ['DB_UNAVAILABLE', 'Имя сервера не определяется. Проверьте подключение к сети компании.'],
  ECONNREFUSED: ['DB_UNAVAILABLE', 'Сервер отвечает, но MySQL на этом порту не запущен. Проверьте порт (обычно 3306).'],
  ETIMEDOUT: ['DB_UNAVAILABLE', 'Сервер не ответил вовремя. Проверьте адрес, порт и подключение к сети компании.'],
  EHOSTUNREACH: ['DB_UNAVAILABLE', 'До сервера нет дороги по сети. Проверьте адрес и подключение к сети компании.'],
  ENETUNREACH: ['DB_UNAVAILABLE', 'Компьютер не подключён к сети.'],
  ER_ACCESS_DENIED_ERROR: ['DB_ACCESS', 'MySQL не принял имя пользователя или пароль.'],
  ER_ACCESS_DENIED_NO_PASSWORD_ERROR: ['DB_ACCESS', 'MySQL не принял имя пользователя или пароль.'],
  ER_DBACCESS_DENIED_ERROR: ['DB_ACCESS', 'У пользователя MySQL нет доступа к этой базе. Проверьте имя базы и права.'],
  ER_BAD_DB_ERROR: ['DB_ACCESS', 'Базы с таким именем на сервере нет. Создайте пустую базу или исправьте имя.'],
  ER_HOST_NOT_PRIVILEGED: ['DB_ACCESS', 'MySQL не пускает этот компьютер. Попросите администратора базы разрешить подключение с него.'],
  ER_HOST_IS_BLOCKED: ['DB_ACCESS', 'MySQL временно заблокировал этот компьютер после неудачных попыток. Попросите администратора базы снять блокировку.'],
  ER_CON_COUNT_ERROR: ['DB_UNAVAILABLE', 'На сервере MySQL заняты все соединения. Повторите чуть позже.'],
  HANDSHAKE_SSL_ERROR: ['DB_ACCESS', 'Сервер MySQL не поддерживает шифрование. Уберите ?ssl=true из адреса.'],
};

const codesOf = (err: any): string[] => {
  const out: string[] = [];
  for (let e = err, i = 0; e && i < 5; e = e.cause, i++) if (e.code) out.push(String(e.code));
  return out;
};

export function describeProbeError(err: any): DbFailure {
  const text = String(err?.message || '');
  for (const code of codesOf(err)) if (TEXT[code]) return dbFailure(...TEXT[code]);
  if (/self[- ]signed|certificate|CERT_/i.test(`${text} ${codesOf(err).join(' ')}`)) {
    return dbFailure('DB_ACCESS', 'Сертификат сервера MySQL не прошёл проверку. Замените в адресе ?ssl=true на ?ssl=trust или установите на сервер доверенный сертификат.');
  }
  if (/server does not support SSL|ssl not enabled/i.test(text)) return dbFailure(...TEXT.HANDSHAKE_SSL_ERROR);
  if (/timeout|timed out/i.test(text)) return dbFailure(...TEXT.ETIMEDOUT);
  if (err?.errno === 1045) return dbFailure(...TEXT.ER_ACCESS_DENIED_ERROR);
  return dbFailure('DB_UNAVAILABLE', 'Подключиться к базе не удалось. Проверьте адрес, порт и доступность сервера.');
}

/** MySQL 8 с обычной для него проверкой пароля отдаёт пароль только по шифрованному соединению */
const needsEncryption = (err: any) => /RSA public key|publicKey|caching_sha2|sha256_password/i.test(`${err?.message || ''} ${err?.cause?.message || ''}`);

export interface ProbeResult { url: string; version: string; empty: boolean }

/** Проверить адрес. Возвращает его же, при необходимости с включённым шифрованием. Бросает DbFailure. */
export async function probeDatabase(driver: any, url: string, timeoutMs = 8000): Promise<ProbeResult> {
  const attempt = async (address: string): Promise<ProbeResult> => {
    const { initSql: _later, ...options } = mariaDatabaseOptions(address);
    const conn = await driver.createConnection({ ...options, connectTimeout: timeoutMs, socketTimeout: timeoutMs });
    try {
      const [row] = await conn.query('SELECT VERSION() AS version, (SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE()) AS tables');
      return { url: address, version: String(row.version), empty: Number(row.tables) === 0 };
    } finally { await conn.end().catch(() => conn.destroy?.()); }
  };
  try { return await attempt(url); }
  catch (error: any) {
    if (!needsEncryption(error) || new URL(url).searchParams.has('ssl')) throw describeProbeError(error);
    const encrypted = new URL(url); encrypted.searchParams.set('ssl', 'trust');
    try { return await attempt(encrypted.toString()); } catch (second) { throw describeProbeError(second); }
  }
}
