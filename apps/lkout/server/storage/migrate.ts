// Перенос файла data/state.json в PostgreSQL (схема lkout) или MySQL/MariaDB.
// Запуск: npm run migrate -- --from data/state.json
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createPostgresStorage } from './postgres';
import { createMysqlStorage, resolveMysqlConnectionUrl } from './mysql';
import type { PersistedSnapshot, StoredSession } from './types';
import type { MockDbState } from '../../src/api/mockDb';
import type { AuditEvent } from '../../src/types/domain';

interface StateFile {
  version?: number;
  db: MockDbState;
  events?: AuditEvent[];
  sessions?: Record<string, StoredSession>;
}

function readStateFile(fromPath: string): StateFile {
  const resolved = path.resolve(fromPath);
  if (!fs.existsSync(resolved)) {
    throw new Error(`Файл источника не найден: ${resolved}`);
  }
  const raw = JSON.parse(fs.readFileSync(resolved, 'utf8')) as StateFile;
  if (!raw?.db) {
    throw new Error('Файл state.json не содержит поля db.');
  }
  return raw;
}

export async function migrateJsonToPostgres(fromPath: string, connectionString: string): Promise<{ records: number }> {
  const raw = readStateFile(fromPath);

  const storage = createPostgresStorage({ connectionString, skipAdvisoryLock: true });
  await storage.init();
  try {
    const countRes = await storage.getPool().query<{ cnt: number }>(
      'SELECT COUNT(*)::int AS cnt FROM lkout.records',
    );
    const existing = countRes.rows[0]?.cnt ?? 0;
    if (existing > 0) {
      throw new Error(`В таблице lkout.records уже есть данные (${existing} записей). Перенос отменён.`);
    }
    const snapshot: PersistedSnapshot = {
      db: { ...raw.db, currentUserId: null },
      events: raw.events ?? [],
      sessions: raw.sessions ?? {},
    };
    await storage.save(snapshot);
    const afterRes = await storage.getPool().query<{ cnt: number }>(
      'SELECT COUNT(*)::int AS cnt FROM lkout.records',
    );
    return { records: afterRes.rows[0]?.cnt ?? 0 };
  } finally {
    await storage.close();
  }
}

export async function migrateJsonToMysql(fromPath: string, connectionString: string): Promise<{ records: number }> {
  const raw = readStateFile(fromPath);

  const storage = createMysqlStorage({ connectionString, skipAdvisoryLock: true });
  await storage.init();
  try {
    const countRows = (await storage.getPool().query(
      'SELECT COUNT(*) AS cnt FROM lkout_records',
    )) as Array<{ cnt?: number | bigint }>;
    const existing = Number(countRows[0]?.cnt ?? 0);
    if (existing > 0) {
      throw new Error(`В таблице lkout_records уже есть данные (${existing} записей). Перенос отменён.`);
    }
    const snapshot: PersistedSnapshot = {
      db: { ...raw.db, currentUserId: null },
      events: raw.events ?? [],
      sessions: raw.sessions ?? {},
    };
    await storage.save(snapshot);
    const afterRows = (await storage.getPool().query(
      'SELECT COUNT(*) AS cnt FROM lkout_records',
    )) as Array<{ cnt?: number | bigint }>;
    return { records: Number(afterRows[0]?.cnt ?? 0) };
  } finally {
    await storage.close();
  }
}

async function runCli(): Promise<void> {
  const args = process.argv.slice(2);
  let fromPath = 'data/state.json';
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--from' && args[i + 1]) {
      fromPath = args[i + 1];
      i++;
    }
  }
  const envUrl = (process.env.LKOUT_DATABASE_URL || process.env.DATABASE_URL)?.trim();
  const databaseUrl = envUrl || (process.env.LKOUT_DB === 'mysql' ? resolveMysqlConnectionUrl() : null);
  if (!databaseUrl) {
    console.error('Не задана переменная окружения LKOUT_DATABASE_URL или DATABASE_URL.');
    process.exit(1);
  }
  if (/^(mysql|mariadb):\/\//i.test(databaseUrl)) {
    const res = await migrateJsonToMysql(fromPath, databaseUrl);
    console.log(`Перенос завершён: загружено записей в lkout_records — ${res.records}.`);
    return;
  }
  const res = await migrateJsonToPostgres(fromPath, databaseUrl);
  console.log(`Перенос завершён: загружено записей в lkout.records — ${res.records}.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  runCli().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
