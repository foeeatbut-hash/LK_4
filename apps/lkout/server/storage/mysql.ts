import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import mariadb, { type Connection, type Pool, type PoolConnection } from 'mariadb';
import { createEmptyDbState } from '../../src/api/mockDb';
import type { AuditEvent } from '../../src/types/domain';
import {
  KV_DB_KEYS,
  RECORD_COLLECTIONS,
  type LkoutStorage,
  type PersistedSnapshot,
  type RecordCollection,
  type StoredSession,
} from './types';

export const LKOUT_MYSQL_ADVISORY_LOCK_NAME = 'veza_lkout_storage_lock';

/**
 * Имя блокировки GET_LOCK действует на весь сервер MySQL, а не на одну базу.
 * Раньше имя было общим, и второй кабинет на другой базе того же сервера получал
 * «база занята». Теперь в имени — база (до 64 знаков; длинное имя — по хешу).
 */
export function lkoutLockName(database: string): string {
  const name = `${LKOUT_MYSQL_ADVISORY_LOCK_NAME}:${database}`;
  return name.length <= 64 ? name : `${LKOUT_MYSQL_ADVISORY_LOCK_NAME}:${sha256(database).slice(0, 32)}`;
}
export const LKOUT_SCHEMA_VERSION = '1';

export interface MysqlConnectionOptions {
  host: string;
  port: number;
  user: string;
  password: string;
  database: string;
  ssl: { rejectUnauthorized: true } | false;
  connectTimeout: number;
  permitLocalInfile: false;
  permitRedirect: false;
  allowPublicKeyRetrieval: false;
  charset: 'utf8mb4';
}

export interface MysqlStorageOptions {
  connectionString: string;
  onLockLost?: (reason: string) => void;
  onLockReacquired?: () => void;
  skipAdvisoryLock?: boolean;
}

function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function recordKey(collection: string, id: string): string {
  return `${collection}\u0000${id}`;
}

function toTimestampMs(value: unknown): number {
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  if (typeof value === 'string' && value.trim()) {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

export function parseMysqlUrl(rawUrl: string): MysqlConnectionOptions {
  if (typeof rawUrl !== 'string') {
    throw new Error('Строка подключения MySQL/MariaDB должна быть строкой.');
  }
  if (/[\u0000-\u001f\u007f]/.test(rawUrl)) {
    throw new Error('\u0421\u0442\u0440\u043e\u043a\u0430 \u043f\u043e\u0434\u043a\u043b\u044e\u0447\u0435\u043d\u0438\u044f MySQL/MariaDB \u0441\u043e\u0434\u0435\u0440\u0436\u0438\u0442 \u043d\u0435\u0434\u043e\u043f\u0443\u0441\u0442\u0438\u043c\u044b\u0435 \u0441\u0438\u043c\u0432\u043e\u043b\u044b.');
  }
  const uri = rawUrl.trim();
  if (!uri || uri.length > 4096) {
    throw new Error('Некорректная строка подключения MySQL/MariaDB.');
  }
  if (/[\u0000-\u0020\u007f]/.test(uri)) {
    throw new Error('Строка подключения MySQL/MariaDB содержит недопустимые символы.');
  }

  let url: URL;
  try {
    url = new URL(uri);
  } catch {
    throw new Error('Не удалось разобрать URL подключения MySQL/MariaDB.');
  }

  if (url.protocol !== 'mysql:' && url.protocol !== 'mariadb:') {
    throw new Error('Ожидается протокол mysql:// или mariadb://.');
  }

  const host = url.hostname.replace(/^\[|\]$/g, '').trim();
  if (!host) {
    throw new Error('В URL MySQL/MariaDB не указан хост.');
  }

  const port = url.port ? Number(url.port) : 3306;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('В URL MySQL/MariaDB указан некорректный порт.');
  }

  if (!url.username || !url.password) {
    throw new Error('В URL MySQL/MariaDB должны быть указаны пользователь и пароль.');
  }

  const user = decodeURIComponent(url.username);
  const password = decodeURIComponent(url.password);
  const database = decodeURIComponent(url.pathname.replace(/^\/+/, ''));

  if (!database || database.includes('/')) {
    throw new Error('В URL MySQL/MariaDB не указано имя базы данных.');
  }

  if (/[\u0000-\u001f\u007f]/.test(user + password + database)) {
    throw new Error('Параметры подключения MySQL/MariaDB содержат недопустимые символы.');
  }

  // Разрешаем только безопасный параметр ssl=true|false (без initSql, socketPath, permitLocalInfile и т.п.).
  for (const [key, value] of url.searchParams) {
    if (key !== 'ssl' || (value !== 'true' && value !== 'false')) {
      throw new Error(`Недопустимый параметр строки подключения MySQL/MariaDB: ${key}`);
    }
  }

  return {
    host,
    port,
    user,
    password,
    database,
    ssl: url.searchParams.get('ssl') === 'true' ? { rejectUnauthorized: true } : false,
    connectTimeout: 8000,
    permitLocalInfile: false,
    permitRedirect: false,
    allowPublicKeyRetrieval: false,
    charset: 'utf8mb4',
  };
}

function unprotectWindowsDpapiFile(filePath: string): string | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    const encrypted = fs.readFileSync(filePath);
    if (!encrypted.length) return null;

    const psExe = process.env.SystemRoot
      ? path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
      : 'powershell.exe';
    const command =
      'Add-Type -AssemblyName System.Security; $ErrorActionPreference="Stop";' +
      '$b=[Convert]::FromBase64String([Console]::In.ReadToEnd());' +
      '$v=[Security.Cryptography.ProtectedData]::Unprotect($b,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser);' +
      '[Console]::Write([Convert]::ToBase64String($v))';

    const out = execFileSync(psExe, ['-NoProfile', '-NonInteractive', '-Command', command], {
      windowsHide: true,
      input: encrypted.toString('base64'),
      encoding: 'utf8',
      timeout: 12_000,
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    const trimmed = out.trim();
    if (!trimmed) return null;
    const decoded = Buffer.from(trimmed, 'base64').toString('utf8').trim();
    if (!/^(mysql|mariadb):\/\//i.test(decoded)) return null;
    parseMysqlUrl(decoded);
    return decoded;
  } catch {
    return null;
  }
}

export function resolveMysqlConnectionUrl(): string | null {
  const envUrl = (process.env.LKOUT_DATABASE_URL || process.env.DATABASE_URL || '').trim();
  if (envUrl && /^(mysql|mariadb):\/\//i.test(envUrl)) {
    try {
      parseMysqlUrl(envUrl);
      return envUrl;
    } catch {
      return null;
    }
  }

  if (process.platform === 'win32') {
    const rawCandidates: string[] = [];
    const lkDataDir = process.env.LK_DATA_DIR?.trim();
    if (lkDataDir) rawCandidates.push(path.join(lkDataDir, 'connection.dpapi'));
    rawCandidates.push('C:\\LK_Cache\\data\\lkout\\connection.dpapi');

    const lkinDataDir = process.env.LKIN_DATA_DIR?.trim();
    if (lkinDataDir) rawCandidates.push(path.join(lkinDataDir, 'connection.dpapi'));
    rawCandidates.push('C:\\LK_Cache\\data\\lkin\\connection.dpapi');

    const seen = new Set<string>();
    for (const candidate of rawCandidates) {
      const key = path.resolve(candidate).toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      const url = unprotectWindowsDpapiFile(candidate);
      if (url) return url;
    }
  }

  return null;
}

export async function ensureLkoutMysqlSchema(client: Pool | PoolConnection | Connection): Promise<void> {
  await client.query(`
    CREATE TABLE IF NOT EXISTS lkout_records (
      collection VARCHAR(64) NOT NULL,
      id VARCHAR(191) NOT NULL,
      data LONGTEXT NOT NULL,
      updated_at DATETIME(3) NOT NULL,
      PRIMARY KEY (collection, id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  await client.query(`
    CREATE TABLE IF NOT EXISTS lkout_kv (
      \`key\` VARCHAR(128) PRIMARY KEY,
      data LONGTEXT NOT NULL,
      updated_at DATETIME(3) NOT NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  await client.query(`
    CREATE TABLE IF NOT EXISTS lkout_meta (
      \`key\` VARCHAR(128) PRIMARY KEY,
      value VARCHAR(255) NOT NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  await client.query(
    `INSERT IGNORE INTO lkout_meta (\`key\`, value) VALUES ('schema_version', ?)`,
    [LKOUT_SCHEMA_VERSION],
  );
}

export function createMysqlStorage(options: MysqlStorageOptions): LkoutStorage & {
  getPool(): Pool;
} {
  const connOpts = parseMysqlUrl(options.connectionString);
  const lockName = lkoutLockName(connOpts.database);
  const pool = mariadb.createPool({
    ...connOpts,
    connectionLimit: 10,
    acquireTimeout: 10_000,
  });

  let lockConn: Connection | null = null;
  let lockLost = false;
  let lockReacquired = false;
  let lockAcquirePromise: Promise<void> | null = null;
  let closing = false;
  let reconnectTimer: NodeJS.Timeout | null = null;
  let lastRecordHashes = new Map<string, string>();
  let lastKvHashes = new Map<string, string>();
  let lastSavedAtMs = 0;

  function scheduleLockReconnect(): void {
    if (closing || options.skipAdvisoryLock || reconnectTimer) return;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      if (closing || !lockLost) return;
      void acquireAdvisoryLock().catch((err) => {
        console.error(
          '[MySQL] Не удалось восстановить advisory lock:',
          err instanceof Error ? err.message : String(err),
        );
        scheduleLockReconnect();
      });
    }, 5_000);
    reconnectTimer.unref();
  }

  function handleLockLost(reason: string): void {
    if (closing) return;
    if (lockConn) {
      const dead = lockConn;
      lockConn = null;
      void dead.end().catch(() => {});
    }
    if (!lockLost) {
      lockLost = true;
      lastRecordHashes.clear();
      lastKvHashes.clear();
      console.error('[MySQL] Потеряно соединение блокировки:', reason);
      options.onLockLost?.(reason);
    }
    scheduleLockReconnect();
  }

  async function acquireAdvisoryLock(): Promise<void> {
    if (options.skipAdvisoryLock || closing) return;
    if (lockConn && !lockLost) return;
    if (lockAcquirePromise) return lockAcquirePromise;

    const wasLost = lockLost;
    lockAcquirePromise = (async () => {
      const conn = await mariadb.createConnection(connOpts);
      try {
        if (closing) {
          await conn.end().catch(() => {});
          return;
        }
        const rows = (await conn.query(
          'SELECT GET_LOCK(?, 0) AS locked',
          [lockName],
        )) as Array<{ locked?: number | bigint | null }>;

        const locked = Number(rows[0]?.locked) === 1;
        if (closing) {
          if (locked) {
            await conn.query('SELECT RELEASE_LOCK(?)', [lockName]).catch(() => {});
          }
          await conn.end().catch(() => {});
          return;
        }
        if (!locked) {
          await conn.end().catch(() => {});
          throw new Error('База данных LKOUT уже занята другим экземпляром сервера (advisory lock).');
        }

        lockConn = conn;
        lockLost = false;
        if (wasLost) {
          lockReacquired = true;
          options.onLockReacquired?.();
        }
        conn.on('error', (err) => {
          if (lockConn !== conn) return;
          handleLockLost(err instanceof Error ? err.message : String(err));
        });
        conn.on('end', () => {
          if (lockConn !== conn) return;
          handleLockLost('соединение закрыто');
        });
      } catch (err) {
        await conn.end().catch(() => {});
        throw err;
      } finally {
        lockAcquirePromise = null;
      }
    })();

    return lockAcquirePromise;
  }

  function buildHashes(snapshot: PersistedSnapshot): {
    recordHashes: Map<string, string>;
    recordPayloads: Map<string, { collection: RecordCollection; id: string; json: string }>;
    kvHashes: Map<string, string>;
    kvPayloads: Map<string, string>;
  } {
    const recordHashes = new Map<string, string>();
    const recordPayloads = new Map<string, { collection: RecordCollection; id: string; json: string }>();
    const dbRec = snapshot.db as unknown as Record<string, unknown>;

    for (const collection of RECORD_COLLECTIONS) {
      const arr = Array.isArray(dbRec[collection]) ? (dbRec[collection] as Array<{ id?: string }>) : [];
      for (const item of arr) {
        const id = String(item?.id ?? '');
        if (!id) continue;
        const json = JSON.stringify(item);
        const k = recordKey(collection, id);
        recordHashes.set(k, sha256(json));
        recordPayloads.set(k, { collection, id, json });
      }
    }

    const kvHashes = new Map<string, string>();
    const kvPayloads = new Map<string, string>();
    for (const key of KV_DB_KEYS) {
      const json = JSON.stringify(dbRec[key] ?? null);
      kvHashes.set(key, sha256(json));
      kvPayloads.set(key, json);
    }
    const eventsJson = JSON.stringify(snapshot.events ?? []);
    kvHashes.set('events', sha256(eventsJson));
    kvPayloads.set('events', eventsJson);

    const sessionsJson = JSON.stringify(snapshot.sessions ?? {});
    kvHashes.set('httpSessions', sha256(sessionsJson));
    kvPayloads.set('httpSessions', sessionsJson);

    return { recordHashes, recordPayloads, kvHashes, kvPayloads };
  }

  return {
    kind: 'mysql',
    getPool() {
      return pool;
    },

    async init(): Promise<void> {
      if (!options.skipAdvisoryLock) {
        await acquireAdvisoryLock();
      }
      await ensureLkoutMysqlSchema(pool);
    },

    async load(): Promise<PersistedSnapshot | null> {
      const [recRows, kvRows] = (await Promise.all([
        pool.query('SELECT collection, id, data, updated_at FROM lkout_records ORDER BY collection, id'),
        pool.query('SELECT `key`, data, updated_at FROM lkout_kv'),
      ])) as [
        Array<{ collection: string; id: string; data: unknown; updated_at?: string | Date }>,
        Array<{ key: string; data: unknown; updated_at?: string | Date }>,
      ];

      if (recRows.length === 0 && kvRows.length === 0) {
        lastRecordHashes = new Map();
        lastKvHashes = new Map();
        return null;
      }

      const db = createEmptyDbState();
      const dbRec = db as unknown as Record<string, unknown>;
      const allowedCollections = new Set<string>(RECORD_COLLECTIONS);
      for (const col of RECORD_COLLECTIONS) {
        dbRec[col] = [];
      }

      for (const row of recRows) {
        if (!allowedCollections.has(row.collection)) continue;
        const parsed = typeof row.data === 'string' ? JSON.parse(row.data) : row.data;
        (dbRec[row.collection] as unknown[]).push(parsed);
      }

      let events: AuditEvent[] = [];
      let sessions: Record<string, StoredSession> = {};
      const allowedKv = new Set<string>(KV_DB_KEYS);
      for (const row of kvRows) {
        const parsed = typeof row.data === 'string' ? JSON.parse(row.data) : row.data;
        if (row.key === 'events') {
          events = Array.isArray(parsed) ? (parsed as AuditEvent[]) : [];
        } else if (row.key === 'httpSessions') {
          sessions = (parsed && typeof parsed === 'object' ? parsed : {}) as Record<string, StoredSession>;
        } else if (allowedKv.has(row.key)) {
          dbRec[row.key] = parsed;
        }
      }
      db.currentUserId = null;

      let maxTs = 0;
      for (const row of recRows) {
        const ts = toTimestampMs(row.updated_at);
        if (ts > maxTs) maxTs = ts;
      }
      for (const row of kvRows) {
        const ts = toTimestampMs(row.updated_at);
        if (ts > maxTs) maxTs = ts;
      }
      lastSavedAtMs = maxTs;

      const snapshot: PersistedSnapshot = { db, events, sessions };
      const built = buildHashes(snapshot);
      lastRecordHashes = built.recordHashes;
      lastKvHashes = built.kvHashes;
      return snapshot;
    },

    async save(snapshot: PersistedSnapshot): Promise<void> {
      if (!options.skipAdvisoryLock && lockLost) {
        await acquireAdvisoryLock();
      }
      const { recordHashes, recordPayloads, kvHashes, kvPayloads } = buildHashes(snapshot);

      const upserts: Array<{ collection: string; id: string; json: string }> = [];
      for (const [k, hash] of recordHashes) {
        if (lastRecordHashes.get(k) !== hash) {
          upserts.push(recordPayloads.get(k)!);
        }
      }
      const deletes: Array<{ collection: string; id: string }> = [];
      for (const k of lastRecordHashes.keys()) {
        if (!recordHashes.has(k)) {
          const sep = k.indexOf('\u0000');
          deletes.push({ collection: k.slice(0, sep), id: k.slice(sep + 1) });
        }
      }
      const kvUpserts: Array<{ key: string; json: string }> = [];
      for (const [k, hash] of kvHashes) {
        if (lastKvHashes.get(k) !== hash) {
          kvUpserts.push({ key: k, json: kvPayloads.get(k)! });
        }
      }

      if (upserts.length === 0 && deletes.length === 0 && kvUpserts.length === 0) {
        return;
      }

      const conn = await pool.getConnection();
      try {
        await conn.beginTransaction();
        if (lockReacquired) {
          const tsRows = (await conn.query(
            `SELECT GREATEST(
              COALESCE((SELECT MAX(updated_at) FROM lkout_records), TIMESTAMP('1970-01-01 00:00:00.000')),
              COALESCE((SELECT MAX(updated_at) FROM lkout_kv), TIMESTAMP('1970-01-01 00:00:00.000'))
            ) AS max_updated`,
          )) as Array<{ max_updated?: string | Date | null }>;
          const dbMaxMs = toTimestampMs(tsRows[0]?.max_updated);
          if (lastSavedAtMs > 0 && dbMaxMs > lastSavedAtMs) {
            throw new Error(
              'База данных LKOUT была изменена другим экземпляром во время потери блокировки; запись отменена во избежание перезаписи.',
            );
          }
        }

        const nowDate = new Date();

        for (const item of upserts) {
          await conn.query(
            `INSERT INTO lkout_records (collection, id, data, updated_at)
             VALUES (?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE data = VALUES(data), updated_at = VALUES(updated_at)`,
            [item.collection, item.id, item.json, nowDate],
          );
        }

        for (const item of deletes) {
          await conn.query(
            `DELETE FROM lkout_records WHERE collection = ? AND id = ?`,
            [item.collection, item.id],
          );
        }

        for (const item of kvUpserts) {
          await conn.query(
            `INSERT INTO lkout_kv (\`key\`, data, updated_at)
             VALUES (?, ?, ?)
             ON DUPLICATE KEY UPDATE data = VALUES(data), updated_at = VALUES(updated_at)`,
            [item.key, item.json, nowDate],
          );
        }

        await conn.commit();
        lastRecordHashes = recordHashes;
        lastKvHashes = kvHashes;
        lastSavedAtMs = nowDate.getTime();
        lockReacquired = false;
      } catch (err) {
        await conn.rollback().catch(() => {});
        throw err;
      } finally {
        conn.release();
      }
    },

    async close(): Promise<void> {
      closing = true;
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      if (lockAcquirePromise) {
        await lockAcquirePromise.catch(() => {});
      }
      if (lockConn) {
        const conn = lockConn;
        lockConn = null;
        await conn.query('SELECT RELEASE_LOCK(?)', [lockName]).catch(() => {});
        await conn.end().catch(() => {});
      }
      await pool.end().catch(() => {});
    },
  };
}
