// Подключение кабинета к MySQL/MariaDB по адресу из окна входа — тем же подходом,
// что в LK-in (apps/lkin/server/routes/connection.ts):
//   • только на своём компьютере: сервер слушает 127.0.0.1, запрос с 127.0.0.1,
//     Origin = Host = localhost|127.0.0.1:<порт>, одноразовый токен экземпляра
//     в заголовке X-LKOUT-Settings, Sec-Fetch-Site: same-origin, JSON;
//   • адрес — mysql://… или mariadb://… с логином и паролем, единственный
//     параметр ?ssl=true|false (initSql, socketPath, чтение файлов запрещены);
//   • сначала проверка отдельным соединением (вход, права на запись, свободна ли
//     база, есть ли в ней данные кабинета), потом переключение.
// Отличие от LK-in: кабинет держит данные в памяти и пишет снимками, поэтому
// база меняется без перезапуска процесса: прежнее хранилище дописывается и
// закрывается только после того, как новое открыто и прочитано. Данные прежнего
// хранилища (state.json или другая база) не трогаются.
// Пароль не пишется ни в журнал, ни в ответы: наружу уходит только сервер:порт/база.
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { IncomingMessage } from 'node:http';
import { LKOUT_SCHEMA_VERSION, lkoutLockName, parseMysqlUrl, type MysqlConnectionOptions } from './storage/mysql';
import type { LkoutStorage, PersistedSnapshot } from './storage/types';

const LOOPBACK_ADDRS = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

export interface DbSwitchAvailability {
  enabled: boolean;
  /** Почему выключено — для журнала запуска, не для браузера. */
  reason?: string;
}

/** Переключение из окна входа включено только для кабинета на своём компьютере. */
export function dbSwitchAvailability(opts: {
  env: Record<string, string | undefined>;
  host: string;
  trustProxy: boolean;
  dbKind: string;
}): DbSwitchAvailability {
  const flag = String(opts.env.LKOUT_DB_SWITCH ?? '').trim().toLowerCase();
  if (flag === '0' || flag === 'false') return { enabled: false, reason: 'выключено LKOUT_DB_SWITCH=0' };
  if (!LOOPBACK_HOSTS.has(String(opts.host).trim().toLowerCase())) {
    return { enabled: false, reason: 'сервер открыт в сеть (LK_HOST не 127.0.0.1)' };
  }
  if (opts.trustProxy) return { enabled: false, reason: 'сервер стоит за прокси (TRUST_PROXY)' };
  // Базу, заданную администратором переменными окружения, из окна входа не меняем.
  if (!['', 'auto', 'json'].includes(opts.dbKind)) return { enabled: false, reason: `база задана LKOUT_DB=${opts.dbKind}` };
  if (opts.env.NODE_ENV === 'production' && flag !== '1' && flag !== 'true') {
    return { enabled: false, reason: 'NODE_ENV=production (включить: LKOUT_DB_SWITCH=1)' };
  }
  return { enabled: true };
}

/** Запрос пришёл из окна кабинета на этом же компьютере, а не со стороны. null — можно. */
export function localSwitchRequestError(req: IncomingMessage, instance: string): string | null {
  const addr = req.socket?.remoteAddress ?? '';
  const host = String(req.headers.host ?? '');
  const port = req.socket?.localPort;
  const hostOk = [...LOOPBACK_HOSTS].some((h) => host === `${h}:${port}`);
  const origin = String(req.headers.origin ?? '');
  const proxied = ['x-forwarded-for', 'x-forwarded-host', 'forwarded', 'x-real-ip'].some((h) => req.headers[h] !== undefined);
  const contentType = String(req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
  if (
    !LOOPBACK_ADDRS.has(addr) ||
    !hostOk ||
    proxied ||
    origin !== `http://${host}` ||
    req.headers['sec-fetch-site'] !== 'same-origin' ||
    !instance ||
    req.headers['x-lkout-settings'] !== instance ||
    contentType !== 'application/json'
  ) {
    return 'Подключение базы доступно только в кабинете, запущенном на этом компьютере.';
  }
  return null;
}

/** Строгая проверка адреса до любого соединения. Бросает ошибку с понятным текстом. */
export function normalizeMysqlUri(raw: unknown): string {
  if (typeof raw !== 'string') throw new Error('Вставьте адрес базы MySQL.');
  const value = raw.trim();
  if (!value) throw new Error('Вставьте адрес базы MySQL.');
  if (value.length > 4096 || /[\\\u0000-\u001f\u007f]/.test(value) || value.includes('#') || /%(?![0-9a-f]{2})/i.test(value)) {
    throw new Error('Проверьте адрес базы: mysql://пользователь:пароль@сервер:3306/база');
  }
  try {
    parseMysqlUrl(value);
  } catch (err) {
    // Тексты parseMysqlUrl уже по-русски и пароль не содержат.
    if (err instanceof URIError) throw new Error('Проверьте адрес базы: в логине или пароле неверно закодирован знак %.');
    throw err instanceof Error ? err : new Error('Проверьте адрес базы.');
  }
  return value;
}

/** Что можно показать человеку: сервер:порт/база, без логина и пароля. */
export function mysqlTarget(uri: string): string {
  const o = parseMysqlUrl(uri);
  const host = o.host.includes(':') ? `[${o.host}]` : o.host;
  return `${host}:${o.port}/${o.database}`;
}

export interface ProbeResult {
  /** В базе ещё нет данных кабинета (таблиц lkout_* нет или они пусты). */
  empty: boolean;
  users: number;
  projects: number;
  /** В той же базе есть таблицы LK-in: файлы проектов пойдут в проводник LK-in напрямую. */
  lkinTables: boolean;
}

interface ProbeConnection {
  query(sql: string, values?: unknown[]): Promise<unknown>;
  end(): Promise<void>;
}

export type ProbeConnect = (opts: MysqlConnectionOptions & { socketTimeout: number }) => Promise<ProbeConnection>;

function isNoTable(err: unknown): boolean {
  const code = (err as { code?: string })?.code;
  return code === 'ER_NO_SUCH_TABLE';
}

/**
 * Проверка базы отдельным соединением: вход, свободна ли база (её не держит другой
 * сервер кабинета), версия данных, права на запись. Данные не меняются: пробная
 * запись делается в транзакции и откатывается.
 */
export async function probeLkoutMysql(uri: string, connect: ProbeConnect): Promise<ProbeResult> {
  const opts = parseMysqlUrl(uri);
  const conn = await connect({ ...opts, socketTimeout: 10_000 });
  try {
    const lockRows = (await conn.query('SELECT IS_USED_LOCK(?) AS holder', [lkoutLockName(opts.database)])) as Array<{ holder?: unknown }>;
    if (lockRows[0]?.holder !== null && lockRows[0]?.holder !== undefined) throw new DbConnectError('busy');

    let version: string | null = null;
    let haveTables = true;
    try {
      const rows = (await conn.query("SELECT value FROM lkout_meta WHERE `key` = 'schema_version'")) as Array<{ value?: string }>;
      version = rows[0]?.value ?? null;
    } catch (err) {
      if (!isNoTable(err)) throw err;
      haveTables = false;
    }
    if (version !== null && version !== LKOUT_SCHEMA_VERSION) throw new DbConnectError('version');

    let users = 0;
    let projects = 0;
    let kv = 0;
    if (haveTables) {
      const counts = (await conn.query(
        "SELECT SUM(collection = 'users') AS users, SUM(collection = 'projects') AS projects, COUNT(*) AS total FROM lkout_records",
      )) as Array<{ users?: unknown; projects?: unknown; total?: unknown }>;
      users = Number(counts[0]?.users ?? 0) || 0;
      projects = Number(counts[0]?.projects ?? 0) || 0;
      const kvRows = (await conn.query('SELECT COUNT(*) AS n FROM lkout_kv')) as Array<{ n?: unknown }>;
      kv = Number(kvRows[0]?.n ?? 0) || 0;
      const total = Number(counts[0]?.total ?? 0) || 0;
      // Права на запись проверяем пробой в транзакции с откатом.
      await conn.query('START TRANSACTION');
      try {
        await conn.query("INSERT INTO lkout_meta (`key`, value) VALUES ('probe', 'probe') ON DUPLICATE KEY UPDATE value = value");
        await conn.query("UPDATE lkout_kv SET updated_at = updated_at WHERE `key` = 'probe'");
        await conn.query("DELETE FROM lkout_records WHERE collection = 'probe' AND id = 'probe'");
      } finally {
        await conn.query('ROLLBACK').catch(() => {});
      }
      if (total === 0 && kv === 0) haveTables = false;
    }

    let lkinTables = false;
    try {
      // Те же таблицы, что пишет мост проводника (storage/lkinExplorerBridge.ts).
      for (const table of ['Project', 'Folder', 'FileNode', 'FileChunk']) await conn.query(`SELECT id FROM ${table} LIMIT 0`);
      lkinTables = true;
    } catch {
      lkinTables = false;
    }
    return { empty: !haveTables, users, projects, lkinTables };
  } finally {
    await conn.end().catch(() => {});
  }
}

export class DbConnectError extends Error {
  constructor(readonly reason: 'busy' | 'version' | 'needsCreate' | 'flush' | 'inProgress') {
    super(reason);
    this.name = 'DbConnectError';
  }
}

/** Понятный текст по ошибке драйвера. Текст исключения наружу не уходит: в нём бывает адрес. */
export function describeMysqlError(err: unknown): string {
  if (err instanceof DbConnectError) {
    switch (err.reason) {
      case 'busy':
        return 'Эту базу уже держит другой запущенный кабинет. Закройте его или выберите другую базу.';
      case 'version':
        return 'В этой базе данные кабинета другой версии. Обновите кабинет или выберите другую базу.';
      case 'needsCreate':
        return 'В этой базе ещё нет данных кабинета.';
      case 'flush':
        return 'Не удалось дописать изменения в текущее хранилище, база не переключена. Перезапустите кабинет.';
      case 'inProgress':
        return 'Уже идёт проверка или переключение базы.';
    }
  }
  const e = (err ?? {}) as { code?: string; errno?: number; message?: string };
  const code = String(e.code ?? '');
  const message = String(e.message ?? '');
  if (code === 'ER_ACCESS_DENIED_ERROR' || code === 'ER_ACCESS_DENIED_NO_PASSWORD_ERROR') return 'Сервер отклонил логин или пароль.';
  if (code === 'ER_DBACCESS_DENIED_ERROR') return 'У этого пользователя нет доступа к указанной базе.';
  if (code === 'ER_BAD_DB_ERROR') return 'Такой базы на сервере нет. Проверьте имя базы или создайте её.';
  if (['ER_TABLEACCESS_DENIED_ERROR', 'ER_COLUMNACCESS_DENIED_ERROR', 'ER_SPECIFIC_ACCESS_DENIED_ERROR', 'ER_CANT_CREATE_TABLE'].includes(code)) {
    return 'Не хватает прав: пользователю базы нужны SELECT, INSERT, UPDATE, DELETE и CREATE на эту базу.';
  }
  if (code === 'ER_NO_SUCH_TABLE') return 'В базе неполный набор таблиц кабинета (lkout_*). Проверьте базу с администратором.';
  if (/RSA public key/i.test(message)) {
    return 'Сервер MySQL 8 не пускает этого пользователя без шифрования: добавьте к адресу ?ssl=true или попросите администратора базы включить для пользователя mysql_native_password.';
  }
  if (/ssl|tls|certificate|self[- ]signed|handshake/i.test(message) || /SSL|TLS/.test(code)) {
    return 'Не удалось установить шифрованное соединение. Проверьте сертификат сервера базы или уберите ?ssl=true, если сеть доверенная.';
  }
  if (/advisory lock/i.test(message)) return describeMysqlError(new DbConnectError('busy'));
  if (['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'ETIMEDOUT', 'EHOSTUNREACH', 'ENETUNREACH', 'ER_CONNECTION_TIMEOUT', 'ER_GET_CONNECTION_TIMEOUT', 'ER_SOCKET_TIMEOUT', 'ER_SOCKET_UNEXPECTED_CLOSE'].includes(code) || /ECONNREFUSED|ENOTFOUND|timeout/i.test(message)) {
    return 'Нет связи с сервером базы. Проверьте адрес и порт и что сервер доступен с этого компьютера.';
  }
  return 'Не удалось подключиться. Проверьте адрес, права пользователя, шифрование и доступность базы.';
}

// ---------- «Запомнить на этом компьютере» (Windows) ----------

/** Шифрование данными текущего пользователя Windows (DPAPI), как в apps/lkin/scripts/lkin-start.cjs. */
export function windowsDpapiProtect(input: Buffer): Buffer {
  const script =
    'Add-Type -AssemblyName System.Security; $ErrorActionPreference="Stop";' +
    '$b=[Convert]::FromBase64String([Console]::In.ReadToEnd());' +
    '$v=[Security.Cryptography.ProtectedData]::Protect($b,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser);' +
    '[Console]::Write([Convert]::ToBase64String($v))';
  const ps = process.env.SystemRoot
    ? path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    : 'powershell.exe';
  const r = spawnSync(ps, ['-NoProfile', '-NonInteractive', '-Command', script], {
    windowsHide: true,
    input: input.toString('base64'),
    timeout: 12_000,
  });
  if (r.status !== 0 || !r.stdout?.length) throw new Error('Не удалось зашифровать адрес базы средствами Windows.');
  // Файл хранит те же байты, что пишет запускалка LK-in, и читается resolveMysqlConnectionUrl.
  return Buffer.from(r.stdout.toString().trim(), 'base64');
}

/** Запоминание доступно там, где адрес можно зашифровать для текущего пользователя (Windows). */
export function canRememberConnection(platform = process.platform): boolean {
  return platform === 'win32';
}

/** Атомарно пишет зашифрованный адрес в <папка данных>/connection.dpapi. */
export function saveRememberedConnection(dataDir: string, uri: string, protect: (b: Buffer) => Buffer = windowsDpapiProtect): void {
  const file = path.join(dataDir, 'connection.dpapi');
  const next = `${file}.${randomUUID()}`;
  try {
    fs.writeFileSync(next, protect(Buffer.from(uri, 'utf8')), { flag: 'wx', mode: 0o600 });
    fs.renameSync(next, file);
  } finally {
    fs.rmSync(next, { force: true });
  }
}

// ---------- переключение ----------

export interface DbSwitchHost {
  /** Остановить запись (изменяющие запросы отвечают 503) или вернуть её. */
  pause(paused: boolean): void;
  /** Дописать несохранённое в текущее хранилище. */
  flush(): Promise<void>;
  current(): LkoutStorage;
  create(uri: string): LkoutStorage;
  /** Снимок для пустой базы (служебная запись ВЕЗА). */
  bootstrap(): PersistedSnapshot;
  /** Подменить хранилище и состояние в памяти. Синхронно: между шагами нет await. */
  install(next: LkoutStorage, snapshot: PersistedSnapshot, uri: string): void;
  log(line: string): void;
}

export interface DbSwitchResult {
  target: string;
  created: boolean;
  users: number;
  projects: number;
}

/**
 * Переключение на новую базу. Новое хранилище открывается и читается до того,
 * как трогается текущее; при любой ошибке текущее остаётся рабочим.
 */
export async function switchToMysql(uri: string, opts: { create: boolean }, host: DbSwitchHost): Promise<DbSwitchResult> {
  const target = mysqlTarget(uri);
  host.pause(true);
  let next: LkoutStorage | null = null;
  try {
    try {
      await host.flush();
    } catch (err) {
      host.log(`[База] Перед переключением не удалось дописать текущее хранилище: ${err instanceof Error ? err.name : 'ошибка'}`);
      throw new DbConnectError('flush');
    }
    next = host.create(uri);
    await next.init();
    let snapshot = await next.load();
    let created = false;
    if (!snapshot) {
      if (!opts.create) throw new DbConnectError('needsCreate');
      snapshot = host.bootstrap();
      await next.save(snapshot);
      created = true;
    }
    const old = host.current();
    host.install(next, snapshot, uri);
    next = null;
    await old.close().catch(() => {});
    host.log(`[База] Кабинет переключён на MySQL ${target}${created ? ' (данные кабинета созданы)' : ''}.`);
    return {
      target,
      created,
      users: snapshot.db.users.length,
      projects: snapshot.db.projects.length,
    };
  } finally {
    if (next) await next.close().catch(() => {});
    host.pause(false);
  }
}
