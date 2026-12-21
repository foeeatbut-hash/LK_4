import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Client } from 'pg';
import { createEmptyDbState } from '../src/api/mockDb';
import { createJsonStorage } from './storage/json';
import { createPostgresStorage } from './storage/postgres';
import { migrateJsonToPostgres } from './storage/migrate';
import { parseMysqlUrl, resolveMysqlConnectionUrl } from './storage/mysql';
import { mapLkoutFolderToLkin } from './storage/lkinExplorerBridge';

const ROOT = path.resolve(import.meta.dirname, '..');
const PG_BASE_URL = process.env.LKOUT_TEST_PG?.trim() ?? '';

function replaceDbName(urlStr: string, dbName: string): string {
  const u = new URL(urlStr);
  u.pathname = `/${dbName}`;
  return u.toString();
}

async function withTempPgDb<T>(fn: (dbUrl: string) => Promise<T>): Promise<T> {
  const dbName = `lk_test_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
  const adminUrl = replaceDbName(PG_BASE_URL, 'postgres');
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`CREATE DATABASE "${dbName}"`);
  try {
    return await fn(replaceDbName(PG_BASE_URL, dbName));
  } finally {
    await admin
      .query(
        `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
        [dbName],
      )
      .catch(() => {});
    await admin.query(`DROP DATABASE IF EXISTS "${dbName}"`).catch(() => {});
    await admin.end().catch(() => {});
  }
}

async function waitForHttp(base: string): Promise<void> {
  for (let i = 0; i < 100; i++) {
    try {
      await fetch(`${base}/api/service/health`);
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  throw new Error('Сервер LKOUT не ответил вовремя');
}

async function stopProc(proc: ChildProcess): Promise<void> {
  if (proc.exitCode !== null) return;
  await new Promise<void>((resolve) => {
    proc.once('exit', () => resolve());
    proc.kill('SIGTERM');
  });
}

test('R02: JSON-хранилище сохраняет и загружает состояние без currentUserId', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lk-json-store-'));
  try {
    const store = createJsonStorage(dir);
    await store.init();
    assert.equal(await store.load(), null);
    const db = createEmptyDbState();
    db.currentUserId = 'u-temp';
    db.organizations.push({ id: 'org-1', name: 'Бюро 1', city: 'Москва', isVeza: false });
    await store.save({ db, events: [], sessions: { tok1: { userId: 'u1', createdAt: '2026-11-27T00:00:00Z' } } });
    const loaded = await store.load();
    assert.ok(loaded);
    assert.equal(loaded.db.currentUserId, null);
    assert.equal(loaded.db.organizations.length, 1);
    assert.equal(loaded.sessions.tok1.userId, 'u1');
    await store.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test(
  'R02 (PostgreSQL): перенос, перезапуск, advisory lock, 503 STORAGE при обрыве и восстановление',
  { skip: PG_BASE_URL ? false : 'Пропущено: не задана переменная LKOUT_TEST_PG' },
  async () => {
    await withTempPgDb(async (dbUrl) => {
      const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lk-pg-test-'));
      try {
        // 1. Проверка migrateJsonToPostgres и отказа при повторном переносе
        const statePath = path.join(dataDir, 'seed-state.json');
        const seedDb = createEmptyDbState();
        seedDb.organizations.push({ id: 'org-migrated', name: 'Бюро Перенос', city: 'Казань', isVeza: false });
        fs.writeFileSync(
          statePath,
          JSON.stringify({ version: 1, db: seedDb, events: [], sessions: {} }),
          'utf8',
        );

        const mig = await migrateJsonToPostgres(statePath, dbUrl);
        assert.ok(mig.records >= 1);
        await assert.rejects(
          () => migrateJsonToPostgres(statePath, dbUrl),
          /уже есть данные/i,
        );

        // Проверка дельта-сохранения (upsert + delete)
        const directStore = createPostgresStorage({ connectionString: dbUrl });
        await directStore.init();
        const loaded1 = await directStore.load();
        assert.ok(loaded1);
        assert.equal(loaded1.db.organizations[0]?.id, 'org-migrated');
        loaded1.db.organizations.push({ id: 'org-2', name: 'Бюро 2', city: 'Уфа', isVeza: false });
        await directStore.save(loaded1);
        loaded1.db.organizations = loaded1.db.organizations.filter((o) => o.id !== 'org-2');
        await directStore.save(loaded1);
        // Очищаем таблицы перед запуском сервера, чтобы проверить чистую инициализацию bootstrapState()
        await directStore.getPool().query('TRUNCATE lkout.records, lkout.kv');
        await directStore.close();

        // 2. Запуск первого сервера на PostgreSQL и отказ второго по advisory lock
        const port1 = 4100 + Math.floor(Math.random() * 200);
        const base1 = `http://127.0.0.1:${port1}`;
        const srv1 = spawn(process.execPath, ['--import', 'tsx', path.join(ROOT, 'server/index.ts')], {
          cwd: ROOT,
          env: {
            ...process.env,
            PORT: String(port1),
            LK_DATA_DIR: dataDir,
            LKOUT_DB: 'postgres',
            DATABASE_URL: dbUrl,
            LKOUT_SAVE_RETRY_MS: '40',
          },
          stdio: 'pipe',
        });

        try {
          await waitForHttp(base1);

          // Второй экземпляр на ту же базу обязан завершиться с ошибкой
          const port2 = port1 + 1;
          const srv2 = spawn(process.execPath, ['--import', 'tsx', path.join(ROOT, 'server/index.ts')], {
            cwd: ROOT,
            env: {
              ...process.env,
              PORT: String(port2),
              LK_DATA_DIR: dataDir,
              LKOUT_DB: 'postgres',
              DATABASE_URL: dbUrl,
            },
            stdio: 'pipe',
          });
          let srv2Err = '';
          srv2.stderr?.on('data', (d) => {
            srv2Err += d.toString('utf8');
          });
          const exitCode2 = await new Promise<number | null>((resolve) => srv2.once('exit', resolve));
          assert.notEqual(exitCode2, 0);
          assert.match(srv2Err, /занята другим экземпляром|advisory lock/i);

          // 3. Проверка 503 STORAGE при сбое транзакции и восстановления после починки базы
          const pgClient = new Client({ connectionString: dbUrl });
          await pgClient.connect();
          try {
            // Переименовываем таблицу записей, чтобы транзакция сохранения гарантированно падала
            await pgClient.query('ALTER TABLE lkout.records RENAME TO records_offline');

            // Вызываем изменяющий RPC (ошибка сохранения после 5 попыток переведёт сервер в 503 STORAGE)
            const staffKey = fs.readFileSync(path.join(dataDir, 'staff.key'), 'utf8').trim();
            const invRes = await fetch(`${base1}/api/staff/invite`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', 'X-Staff-Key': staffKey },
              body: JSON.stringify({ email: 'outage@test.ru', org: 'Бюро Обрыв' }),
            });
            assert.equal(invRes.status, 200);

            // Ждём 200 мс debounce + 5 попыток по 40 мс
            await new Promise((r) => setTimeout(r, 700));

            // Изменяющий RPC теперь отвечает 503 STORAGE
            const blocked = await fetch(`${base1}/api/rpc/createProject`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ args: [{ name: 'Не должно пройти' }] }),
            });
            assert.equal(blocked.status, 503);
            const blockedJson = (await blocked.json()) as { code?: string };
            assert.equal(blockedJson.code, 'STORAGE');

            // Читающий RPC продолжает работать
            const readable = await fetch(`${base1}/api/rpc/fetchAuthOverview`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ args: [] }),
            });
            assert.equal(readable.status, 200);

            // Возвращаем таблицу на место — сервер восстанавливается сам и сохраняет данные без потерь
            await pgClient.query('ALTER TABLE lkout.records_offline RENAME TO records');
            let recovered = false;
            for (let i = 0; i < 30; i++) {
              await new Promise((r) => setTimeout(r, 100));
              const probe = await fetch(`${base1}/api/rpc/signOut`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ args: [] }),
              });
              if (probe.status !== 503) {
                recovered = true;
                break;
              }
            }
            assert.equal(recovered, true);

            // Убеждаемся, что приглашение, созданное до сбоя, доехало до базы
            const invCount = await pgClient.query<{ cnt: number }>(
              "SELECT COUNT(*)::int AS cnt FROM lkout.records WHERE collection = 'invites'",
            );
            assert.ok((invCount.rows[0]?.cnt ?? 0) >= 1);
          } finally {
            await pgClient.end().catch(() => {});
          }
        } finally {
          await stopProc(srv1);
        }
      } finally {
        fs.rmSync(dataDir, { recursive: true, force: true });
      }
    });
  },
);

test('MySQL parseMysqlUrl: валидирует mysql://, mariadb://, ssl и запрещённые параметры', () => {
  const basic = parseMysqlUrl('mysql://veza_user:s3cr%40t@10.0.0.5:3307/Flux');
  assert.equal(basic.host, '10.0.0.5');
  assert.equal(basic.port, 3307);
  assert.equal(basic.user, 'veza_user');
  assert.equal(basic.password, 's3cr@t');
  assert.equal(basic.database, 'Flux');
  assert.equal(basic.ssl, false);
  assert.equal(basic.connectTimeout, 8000);
  assert.equal(basic.permitLocalInfile, false);
  assert.equal(basic.permitRedirect, false);
  assert.equal(basic.allowPublicKeyRetrieval, false);
  assert.equal(basic.charset, 'utf8mb4');

  const withSsl = parseMysqlUrl('mariadb://Flux:pass123@db.local/Flux?ssl=true');
  assert.equal(withSsl.port, 3306);
  assert.deepEqual(withSsl.ssl, { rejectUnauthorized: true });

  const sslFalse = parseMysqlUrl('mysql://Flux:pass123@db.local/Flux?ssl=false');
  assert.equal(sslFalse.ssl, false);

  assert.throws(() => parseMysqlUrl('postgresql://u:p@localhost:5432/db'), /mysql:\/\/ или mariadb:\/\//i);
  assert.throws(() => parseMysqlUrl('mysql://localhost:3306/db'), /пользователь и пароль/i);
  assert.throws(() => parseMysqlUrl('mysql://u:p@localhost:3306/'), /имя базы данных/i);
  assert.throws(() => parseMysqlUrl('mysql://u:p@localhost:3306/db?initSql=SELECT+1'), /Недопустимый параметр/i);
  assert.throws(() => parseMysqlUrl('mysql://u:p@localhost:3306/db?ssl=skip'), /Недопустимый параметр/i);
  assert.throws(() => parseMysqlUrl('mysql://u:p@localhost:3306/db\n'), /недопустимые символы/i);
});

test('MySQL resolveMysqlConnectionUrl: читает LKOUT_DATABASE_URL / DATABASE_URL и игнорирует postgres', () => {
  const prevLkout = process.env.LKOUT_DATABASE_URL;
  const prevDb = process.env.DATABASE_URL;
  const prevLkDir = process.env.LK_DATA_DIR;
  const prevLkinDir = process.env.LKIN_DATA_DIR;
  try {
    process.env.LKOUT_DATABASE_URL = 'mysql://Flux:secret@127.0.0.1:3306/Flux';
    process.env.DATABASE_URL = 'postgresql://pg:pg@127.0.0.1:5432/pg';
    assert.equal(resolveMysqlConnectionUrl(), 'mysql://Flux:secret@127.0.0.1:3306/Flux');

    delete process.env.LKOUT_DATABASE_URL;
    process.env.DATABASE_URL = 'mariadb://Flux:secret@127.0.0.1:3306/Flux?ssl=true';
    assert.equal(resolveMysqlConnectionUrl(), 'mariadb://Flux:secret@127.0.0.1:3306/Flux?ssl=true');

    process.env.LKOUT_DATABASE_URL = 'mysql://Flux:secret@127.0.0.1:3306/Flux?initSql=DROP';
    assert.equal(resolveMysqlConnectionUrl(), null);

    process.env.LKOUT_DATABASE_URL = 'postgresql://pg:pg@127.0.0.1:5432/pg';
    delete process.env.DATABASE_URL;
    // Если на Windows есть локальный connection.dpapi, он может вернуть валидный mysql:// URL; иначе null.
    const resolved = resolveMysqlConnectionUrl();
    assert.ok(resolved === null || /^(mysql|mariadb):\/\//i.test(resolved));
  } finally {
    if (prevLkout === undefined) delete process.env.LKOUT_DATABASE_URL;
    else process.env.LKOUT_DATABASE_URL = prevLkout;
    if (prevDb === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = prevDb;
    if (prevLkDir === undefined) delete process.env.LK_DATA_DIR;
    else process.env.LK_DATA_DIR = prevLkDir;
    if (prevLkinDir === undefined) delete process.env.LKIN_DATA_DIR;
    else process.env.LKIN_DATA_DIR = prevLkinDir;
  }
});

test('LKIN Explorer bridge: маппинг папок LKOUT -> LKIN и блокировка внутренней папки', () => {
  assert.equal(mapLkoutFolderToLkin('01_initial_data'), '01 Исходные данные');
  assert.equal(mapLkoutFolderToLkin('02_calc_selection'), '02 Расчёты и подбор');
  assert.equal(mapLkoutFolderToLkin('05_requests_kp'), '06 КП и заявки');
  assert.equal(mapLkoutFolderToLkin('07_correspondence'), '07 Переписка');
  assert.equal(mapLkoutFolderToLkin(undefined), '06 КП и заявки');
  assert.equal(mapLkoutFolderToLkin('ВЕЗА (внутреннее)'), '06 КП и заявки');
  assert.equal(mapLkoutFolderToLkin('Чертежи ОВ'), 'Чертежи ОВ');
});
