// Отказ базы человеческим языком.
//
// Написано по случаю, стоившему рабочего дня: в настройках перестали
// заводиться роли и их доступы. Сервер честно отдавал ошибку — но отдавал он
// её так, как её сказал драйвер:
//
//   Invalid `prisma2.role.create()` invocation: … Data too long for column
//   'permissions' at row 1
//
// В окне это показывалось всплывающей подсказкой, обрезанной по ширине, а в
// журнале сбоев — обрезанной по длине, ровно на том месте, где стояла причина.
// Человек видел «роль не создаётся» и не мог сделать с этим ничего.
//
// Поэтому причина переводится здесь, один раз, и одинаково для всех разделов:
// что случилось и что с этим делать. Подробность драйвера при этом не
// выбрасывается — она уходит в журнал, где ей и место.

/** Вид отказа, при котором виновата не запись, а база: что ответить человеку и повторять ли */
export type DbFailureCode = 'DB_UNAVAILABLE' | 'DB_ACCESS' | 'DB_SCHEMA' | 'DB_BUSY' | 'DB_FOREIGN';
export interface DbFailure { code: DbFailureCode; status: number; message: string }

const FAILURES: Record<DbFailureCode, DbFailure> = {
  DB_UNAVAILABLE: { code: 'DB_UNAVAILABLE', status: 503, message: 'Нет связи с базой. Программа восстановит её сама, несохранённое повторите после этого.' },
  DB_ACCESS: { code: 'DB_ACCESS', status: 503, message: 'База не приняла пользователя, пароль или не дала права. Проверьте подключение или обратитесь к администратору базы.' },
  DB_SCHEMA: { code: 'DB_SCHEMA', status: 503, message: 'База старше программы: в ней не хватает таблиц или полей. Перезапустите программу, она дополнит базу сама.' },
  DB_FOREIGN: { code: 'DB_FOREIGN', status: 503, message: 'В этой базе лежат данные другой программы.' },
  DB_BUSY: { code: 'DB_BUSY', status: 409, message: 'Эти данные прямо сейчас сохраняет коллега. Повторите через несколько секунд.' },
};
export const dbFailure = (code: DbFailureCode, message?: string): DbFailure => ({ ...FAILURES[code], ...(message ? { message } : {}) });

/** Коды MySQL и MariaDB; Prisma прячет их в meta.driverAdapterError.cause */
const BY_NUMBER: Record<string, DbFailureCode> = {
  1040: 'DB_UNAVAILABLE', 1053: 'DB_UNAVAILABLE', 1203: 'DB_UNAVAILABLE', 1226: 'DB_UNAVAILABLE', 1927: 'DB_UNAVAILABLE',
  2002: 'DB_UNAVAILABLE', 2003: 'DB_UNAVAILABLE', 2006: 'DB_UNAVAILABLE', 2013: 'DB_UNAVAILABLE',
  45009: 'DB_UNAVAILABLE', 45012: 'DB_UNAVAILABLE', 45013: 'DB_UNAVAILABLE', 45028: 'DB_UNAVAILABLE',
  1044: 'DB_ACCESS', 1045: 'DB_ACCESS', 1049: 'DB_ACCESS', 1142: 'DB_ACCESS', 1143: 'DB_ACCESS', 1698: 'DB_ACCESS',
  1054: 'DB_SCHEMA', 1146: 'DB_SCHEMA',
  1205: 'DB_BUSY', 1213: 'DB_BUSY',
};
const BY_CODE: Record<string, DbFailureCode> = {
  P1000: 'DB_ACCESS', P1003: 'DB_ACCESS', P1010: 'DB_ACCESS',
  P1001: 'DB_UNAVAILABLE', P1002: 'DB_UNAVAILABLE', P1008: 'DB_UNAVAILABLE', P1017: 'DB_UNAVAILABLE', P2024: 'DB_UNAVAILABLE', P2037: 'DB_UNAVAILABLE',
  P2021: 'DB_SCHEMA', P2022: 'DB_SCHEMA', P2034: 'DB_BUSY',
};
const NETWORK = /^(ECONNREFUSED|ECONNRESET|ECONNABORTED|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|ENOTFOUND|EAI_AGAIN|EPIPE|ER_(SOCKET_\w+|CONNECTION_TIMEOUT|GET_CONNECTION_TIMEOUT|CMD_CONNECTION_CLOSED|CMD_NOT_EXECUTED_DESTROYED|CONNECTION_ALREADY_CLOSED|UNEXPECTED_PACKET))$/;
const isDatabaseError = (e: any): boolean => /^PrismaClient|^SqlError$|^DriverAdapterError$/.test(String(e?.name || '')) || /^P\d{4}$/.test(String(e?.code || ''))
  || !!e?.sqlState || /Invalid `[\w.$]*prisma\d*\./i.test(String(e?.message || ''));

/**
 * Виновата ли база целиком: нет связи, нет доступа, она старее программы или занята.
 * null — обычная ошибка записи (повтор значения, слишком длинный текст) или вовсе не база.
 * Сетевой сбой почты или другого сервера базой не считается: нужен признак драйвера.
 */
export function classifyDbError(err: any): DbFailure | null {
  if (!err || typeof err !== 'object') return null;
  if (err instanceof Error && String((err as any).code) in FAILURES) return dbFailure((err as any).code, err.message);
  if (!isDatabaseError(err)) return null;
  const chain: any[] = [];
  for (let e: any = err, i = 0; e && typeof e === 'object' && i < 6 && !chain.includes(e); i++) {
    chain.push(e);
    e = e.meta?.driverAdapterError || e.cause;
  }
  for (const e of [...chain].reverse()) {
    const number = BY_NUMBER[String(e.originalCode ?? e.errno ?? '')];
    if (number) return dbFailure(number);
    if (NETWORK.test(String(e.code || ''))) return dbFailure('DB_UNAVAILABLE');
    const kind = String(e.kind || '');
    if (/^(DatabaseNotReachable|ConnectionClosed|SocketTimeout|TooManyConnections)$/.test(kind)) return dbFailure('DB_UNAVAILABLE');
    if (/^(AuthenticationFailed|DatabaseAccessDenied|DatabaseDoesNotExist)$/.test(kind)) return dbFailure('DB_ACCESS');
    if (/^(TableDoesNotExist|ColumnNotFound)$/.test(kind)) return dbFailure('DB_SCHEMA');
    if (kind === 'TransactionWriteConflict') return dbFailure('DB_BUSY');
  }
  const text = String(err.message || '');
  if (/pool failed to retrieve a connection|pool timeout|Can'?t reach database|connection (?:is |was )?(?:already )?closed|Connection lost|socket has unexpectedly been closed|ECONNREFUSED|ECONNRESET|ETIMEDOUT/i.test(text)) return dbFailure('DB_UNAVAILABLE');
  if (err.code === 'P2028' && /Unable to start a transaction/i.test(text)) return dbFailure('DB_UNAVAILABLE');
  if (/write conflict or a deadlock|Deadlock found|Lock wait timeout/i.test(text)) return dbFailure('DB_BUSY');
  const byCode = BY_CODE[String(err.code || '')];
  return byCode ? dbFailure(byCode) : null;
}

/**
 * Последняя страховка для маршрутов, которые отдают окну сообщение драйвера как есть.
 * Возвращает ответ для человека или null, если в тексте нет следов базы.
 */
export function translateDriverText(text: unknown): DbFailure | { status: number; message: string } | null {
  const raw = String(text ?? '');
  if (!/Invalid `[\w.$]*(prisma|tx)\w*\.|pool failed to retrieve a connection|pool timeout|\(conn(?:ection)?[:=] ?-?\d+, no: ?\d+, SQLState/i.test(raw)) return null;
  const number = raw.match(/no: ?(\d+), SQLState/i)?.[1];
  const failure = classifyDbError({ name: 'PrismaClientText', message: raw, errno: number });
  return failure || { status: 500, message: explainDbError(raw) };
}

/** Соединение оборвалось до ответа: чтение можно повторить сразу на новом соединении */
export const isDbReset = (err: any): boolean => classifyDbError(err)?.code === 'DB_UNAVAILABLE';
/** Взаимная блокировка: база откатила запись целиком, одиночную можно повторить */
export const isDbDeadlock = (err: any): boolean => {
  for (let e: any = err, i = 0; e && typeof e === 'object' && i < 6; i++, e = e.meta?.driverAdapterError || e.cause) {
    if (e.code === 'P2034' || String(e.originalCode ?? e.errno ?? '') === '1213' || e.kind === 'TransactionWriteConflict') return true;
  }
  return false;
};

/**
 * Отказ базы одной понятной фразой.
 *
 * Возвращает предложение для человека. Если случай незнакомый — отдаёт
 * последнюю строку сообщения драйвера: она короче и ближе к сути, чем
 * многострочный дамп с телом запроса.
 */
export function explainDbError(error: any, what = 'Запись'): string {
  const raw = String(error?.message || error || '').trim();
  if (!raw) return `${what} не сохранилась: база данных отказала без объяснения.`;
  const failure = classifyDbError(error);
  if (failure && ['DB_UNAVAILABLE', 'DB_ACCESS', 'DB_BUSY'].includes(failure.code)) return `${what} не сохранилась. ${failure.message}`;

  // Слишком длинное значение. Именно из-за него не сохранялись доступы роли:
  // список прав — это JSON, а колонка в общей базе была на 191 символ
  if (/Data too long|value too long|1406|22001/i.test(raw)) {
    const col = raw.match(/column '([^']+)'|column "([^"]+)"/i);
    const where = col ? ` в поле «${col[1] || col[2]}»` : '';
    return `${what} не сохранилась: значение${where} слишком длинное. Сократите его. `
      + 'Если оно короткое, перезапустите программу: она сама расширит поле в базе.';
  }

  // Колонки нет вовсе — база отстала от программы
  if (/Unknown column|column .* does not exist|no such column|1054|42703/i.test(raw)) {
    return `${what} не сохранилась: в общей базе нет нужного поля — она старее программы. `
      + 'Перезапустите программу: недостающие поля добавляются при запуске.';
  }
  if (/Table .* doesn'?t exist|relation .* does not exist|no such table|1146|42P01/i.test(raw)) {
    return `${what} не сохранилась: в общей базе нет нужной таблицы — она старее программы. `
      + 'Перезапустите программу: недостающие таблицы создаются при запуске.';
  }

  // Повтор уникального значения
  if (/Unique constraint|Duplicate entry|1062|23505/i.test(raw)) {
    return `${what} не сохранилась: такая запись уже есть.`;
  }
  // Ссылка на то, чего нет
  if (/Foreign key constraint|1452|23503/i.test(raw)) {
    return `${what} не сохранилась: она ссылается на запись, которой больше нет. Обновите список.`;
  }
  // Обязательное поле пустое
  if (/cannot be null|not-null constraint|1048|23502/i.test(raw)) {
    const col = raw.match(/column '([^']+)'|column "([^"]+)"/i);
    return `${what} не сохранилась: не заполнено обязательное поле${col ? ` «${col[1] || col[2]}»` : ''}.`;
  }

  // Связи нет. Отдельный случай: тут виновата не запись, а сеть или база
  if (/connection closed|Can'?t reach database|ECONNREFUSED|ETIMEDOUT|connection lost/i.test(raw)) {
    return `${what} не сохранилась: нет связи с общей базой. Проверьте подключение и повторите.`;
  }

  // Незнакомый случай: последняя содержательная строка вместо всего дампа
  const last = raw.split('\n').map(s => s.trim()).filter(Boolean).pop() || raw;
  return `${what} не сохранилась: ${last.slice(0, 200)}`;
}
