import { createHash } from 'node:crypto';
import { Client, Pool, type PoolClient } from 'pg';
import { createEmptyDbState, type MockDbState } from '../../src/api/mockDb';
import type { AuditEvent } from '../../src/types/domain';
import {
  KV_DB_KEYS,
  RECORD_COLLECTIONS,
  type LkoutStorage,
  type PersistedSnapshot,
  type RecordCollection,
  type StoredSession,
} from './types';

// Постоянный ключ advisory lock для схемы lkout: не даёт запустить два
// экземпляра LKOUT на одну базу и перетереть кэш памяти друг друга.
export const LKOUT_ADVISORY_LOCK_KEY = 847291041;
export const LKOUT_SCHEMA_VERSION = '1';

function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function recordKey(collection: string, id: string): string {
  return `${collection}\u0000${id}`;
}

export interface PostgresStorageOptions {
  connectionString: string;
  skipAdvisoryLock?: boolean;
  onLockLost?: (reason: string) => void;
}

export async function ensureLkoutSchema(client: Pool | PoolClient | Client): Promise<void> {
  await client.query(`CREATE SCHEMA IF NOT EXISTS lkout`);
  await client.query(`
    CREATE TABLE IF NOT EXISTS lkout.records (
      collection text NOT NULL,
      id text NOT NULL,
      data jsonb NOT NULL,
      updated_at timestamptz NOT NULL,
      PRIMARY KEY (collection, id)
    )
  `);
  await client.query(`
    CREATE TABLE IF NOT EXISTS lkout.kv (
      key text PRIMARY KEY,
      data jsonb NOT NULL,
      updated_at timestamptz NOT NULL
    )
  `);
  await client.query(`
    CREATE TABLE IF NOT EXISTS lkout.meta (
      key text PRIMARY KEY,
      value text NOT NULL
    )
  `);
  await client.query(
    `INSERT INTO lkout.meta (key, value) VALUES ('schema_version', $1)
     ON CONFLICT (key) DO NOTHING`,
    [LKOUT_SCHEMA_VERSION],
  );
}

export function createPostgresStorage(options: PostgresStorageOptions): LkoutStorage & {
  getPool(): Pool;
} {
  const pool = new Pool({ connectionString: options.connectionString, connectionTimeoutMillis: 10_000 });
  // Обрыв простаивающего соединения не должен ронять процесс необработанным событием.
  pool.on('error', (err) => {
    console.error('[PostgreSQL] Ошибка соединения из пула:', err.message);
  });
  let lockClient: Client | null = null;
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
        console.error('[PostgreSQL] Не удалось восстановить advisory lock:', err instanceof Error ? err.message : String(err));
        scheduleLockReconnect();
      });
    }, 5_000);
    reconnectTimer.unref();
  }

  function handleLockLost(reason: string): void {
    if (closing) return;
    if (lockClient) {
      const dead = lockClient;
      lockClient = null;
      void dead.end().catch(() => {});
    }
    if (!lockLost) {
      lockLost = true;
      lastRecordHashes.clear();
      lastKvHashes.clear();
      console.error('[PostgreSQL] Потеряно соединение блокировки:', reason);
      options.onLockLost?.(reason);
    }
    scheduleLockReconnect();
  }

  async function acquireAdvisoryLock(): Promise<void> {
    if (options.skipAdvisoryLock || closing) return;
    if (lockClient && !lockLost) return;
    if (lockAcquirePromise) return lockAcquirePromise;

    const wasLost = lockLost;
    lockAcquirePromise = (async () => {
      const client = new Client({ connectionString: options.connectionString });
      try {
        await client.connect();
        if (closing) {
          await client.end().catch(() => {});
          return;
        }
        const lockRes = await client.query<{ locked: boolean }>(
          'SELECT pg_try_advisory_lock($1) AS locked',
          [LKOUT_ADVISORY_LOCK_KEY],
        );
        if (closing) {
          if (lockRes.rows[0]?.locked) {
            await client.query('SELECT pg_advisory_unlock($1)', [LKOUT_ADVISORY_LOCK_KEY]).catch(() => {});
          }
          await client.end().catch(() => {});
          return;
        }
        if (!lockRes.rows[0]?.locked) {
          await client.end().catch(() => {});
          throw new Error('База данных LKOUT уже занята другим экземпляром сервера (advisory lock).');
        }
        lockClient = client;
        lockLost = false;
        if (wasLost) {
          lockReacquired = true;
        }
        client.on('error', (err) => {
          if (lockClient !== client) return;
          handleLockLost(err.message);
        });
        client.on('end', () => {
          if (lockClient !== client) return;
          handleLockLost('соединение закрыто');
        });
      } catch (err) {
        await client.end().catch(() => {});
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
    kind: 'postgres',
    getPool() {
      return pool;
    },
    async init(): Promise<void> {
      if (!options.skipAdvisoryLock) {
        await acquireAdvisoryLock();
      }
      await ensureLkoutSchema(pool);
    },

    async load(): Promise<PersistedSnapshot | null> {
      const [recRes, kvRes] = await Promise.all([
        pool.query<{ collection: string; id: string; data: unknown; updated_at?: string | Date }>(
          'SELECT collection, id, data, updated_at FROM lkout.records ORDER BY collection, id',
        ),
        pool.query<{ key: string; data: unknown; updated_at?: string | Date }>('SELECT key, data, updated_at FROM lkout.kv'),
      ]);

      if (recRes.rows.length === 0 && kvRes.rows.length === 0) {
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
      for (const row of recRes.rows) {
        if (!allowedCollections.has(row.collection)) continue;
        (dbRec[row.collection] as unknown[]).push(row.data);
      }

      let events: AuditEvent[] = [];
      let sessions: Record<string, StoredSession> = {};
      const allowedKv = new Set<string>(KV_DB_KEYS);
      for (const row of kvRes.rows) {
        if (row.key === 'events') {
          events = Array.isArray(row.data) ? (row.data as AuditEvent[]) : [];
        } else if (row.key === 'httpSessions') {
          sessions = (row.data && typeof row.data === 'object' ? row.data : {}) as Record<string, StoredSession>;
        } else if (allowedKv.has(row.key)) {
          dbRec[row.key] = row.data;
        }
      }
      db.currentUserId = null;

      let maxTs = 0;
      for (const row of recRes.rows) {
        const ts = row.updated_at ? Date.parse(String(row.updated_at)) : 0;
        if (Number.isFinite(ts) && ts > maxTs) maxTs = ts;
      }
      for (const row of kvRes.rows) {
        const ts = row.updated_at ? Date.parse(String(row.updated_at)) : 0;
        if (Number.isFinite(ts) && ts > maxTs) maxTs = ts;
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
          const item = recordPayloads.get(k)!;
          upserts.push(item);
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

      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        if (lockReacquired) {
          const tsRes = await client.query<{ max_updated: string | Date | null }>(
            `SELECT GREATEST(
               COALESCE((SELECT MAX(updated_at) FROM lkout.records), 'epoch'::timestamptz),
               COALESCE((SELECT MAX(updated_at) FROM lkout.kv), 'epoch'::timestamptz)
             ) AS max_updated`,
          );
          const dbMaxMs = tsRes.rows[0]?.max_updated ? Date.parse(String(tsRes.rows[0].max_updated)) : 0;
          if (lastSavedAtMs > 0 && Number.isFinite(dbMaxMs) && dbMaxMs > lastSavedAtMs) {
            throw new Error(
              'База данных LKOUT была изменена другим экземпляром во время потери блокировки; запись отменена во избежание перезаписи.',
            );
          }
        }
        const nowIso = new Date().toISOString();

        for (const item of upserts) {
          await client.query(
            `INSERT INTO lkout.records (collection, id, data, updated_at)
             VALUES ($1, $2, $3::jsonb, $4::timestamptz)
             ON CONFLICT (collection, id) DO UPDATE
             SET data = EXCLUDED.data, updated_at = EXCLUDED.updated_at`,
            [item.collection, item.id, item.json, nowIso],
          );
        }

        for (const item of deletes) {
          await client.query(
            `DELETE FROM lkout.records WHERE collection = $1 AND id = $2`,
            [item.collection, item.id],
          );
        }

        for (const item of kvUpserts) {
          await client.query(
            `INSERT INTO lkout.kv (key, data, updated_at)
             VALUES ($1, $2::jsonb, $3::timestamptz)
             ON CONFLICT (key) DO UPDATE
             SET data = EXCLUDED.data, updated_at = EXCLUDED.updated_at`,
            [item.key, item.json, nowIso],
          );
        }

        await client.query('COMMIT');
        lastRecordHashes = recordHashes;
        lastKvHashes = kvHashes;
        lastSavedAtMs = Date.parse(nowIso);
        lockReacquired = false;
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
      } finally {
        client.release();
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
      if (lockClient) {
        const client = lockClient;
        lockClient = null;
        await client.query('SELECT pg_advisory_unlock($1)', [LKOUT_ADVISORY_LOCK_KEY]).catch(() => {});
        await client.end().catch(() => {});
      }
      await pool.end().catch(() => {});
    },
  };
}
