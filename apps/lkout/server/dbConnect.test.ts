// Подключение к MySQL/MariaDB из окна входа (server/dbConnect.ts): чистая логика с подменами.
// Живая база — в dbConnectHttp.test.ts (переменная LKOUT_TEST_MYSQL).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { IncomingMessage } from 'node:http';
import { createEmptyDbState } from '../src/api/mockDb';
import {
  DbConnectError,
  dbSwitchAvailability,
  describeMysqlError,
  localSwitchRequestError,
  mysqlTarget,
  normalizeMysqlUri,
  probeLkoutMysql,
  saveRememberedConnection,
  switchToMysql,
  type DbSwitchHost,
} from './dbConnect';
import type { LkoutStorage, PersistedSnapshot } from './storage/types';
import { lkoutLockName } from './storage/mysql';

test('dbConnect: включено только для кабинета на своём компьютере', () => {
  const base = { env: {}, host: '127.0.0.1', trustProxy: false, dbKind: '' };
  assert.equal(dbSwitchAvailability(base).enabled, true);
  assert.equal(dbSwitchAvailability({ ...base, host: 'localhost', dbKind: 'json' }).enabled, true);
  assert.equal(dbSwitchAvailability({ ...base, host: '0.0.0.0' }).enabled, false, 'открыт в сеть');
  assert.equal(dbSwitchAvailability({ ...base, host: '10.0.0.5' }).enabled, false);
  assert.equal(dbSwitchAvailability({ ...base, trustProxy: true }).enabled, false, 'за прокси');
  assert.equal(dbSwitchAvailability({ ...base, dbKind: 'mysql' }).enabled, false, 'база задана администратором');
  assert.equal(dbSwitchAvailability({ ...base, dbKind: 'postgres' }).enabled, false);
  assert.equal(dbSwitchAvailability({ ...base, env: { LKOUT_DB_SWITCH: '0' } }).enabled, false);
  assert.equal(dbSwitchAvailability({ ...base, env: { NODE_ENV: 'production' } }).enabled, false);
  assert.equal(dbSwitchAvailability({ ...base, env: { NODE_ENV: 'production', LKOUT_DB_SWITCH: '1' } }).enabled, true);
});

function fakeReq(over: { addr?: string; port?: number; headers?: Record<string, string> } = {}): IncomingMessage {
  const port = over.port ?? 3000;
  const headers: Record<string, string> = {
    host: `127.0.0.1:${port}`,
    origin: `http://127.0.0.1:${port}`,
    'sec-fetch-site': 'same-origin',
    'x-lkout-settings': 'tok-1',
    'content-type': 'application/json',
    ...over.headers,
  };
  for (const [k, v] of Object.entries(headers)) if (v === '') delete headers[k];
  return { headers, socket: { remoteAddress: over.addr ?? '127.0.0.1', localPort: port } } as unknown as IncomingMessage;
}

test('dbConnect: запрос принимается только из окна кабинета на этом компьютере', () => {
  assert.equal(localSwitchRequestError(fakeReq(), 'tok-1'), null);
  assert.equal(localSwitchRequestError(fakeReq({ headers: { host: 'localhost:3000', origin: 'http://localhost:3000' } }), 'tok-1'), null);
  assert.equal(localSwitchRequestError(fakeReq({ headers: { 'content-type': 'application/json; charset=utf-8' } }), 'tok-1'), null);
  const bad: Array<[string, IncomingMessage, string]> = [
    ['чужой адрес', fakeReq({ addr: '10.0.0.7' }), 'tok-1'],
    ['чужой Origin', fakeReq({ headers: { origin: 'http://evil.test' } }), 'tok-1'],
    ['нет Origin', fakeReq({ headers: { origin: '' } }), 'tok-1'],
    ['Host сети', fakeReq({ headers: { host: 'lk.example.ru:3000', origin: 'http://lk.example.ru:3000' } }), 'tok-1'],
    ['Host другой порт', fakeReq({ headers: { host: '127.0.0.1:9999', origin: 'http://127.0.0.1:9999' } }), 'tok-1'],
    ['через прокси', fakeReq({ headers: { 'x-forwarded-for': '203.0.113.5' } }), 'tok-1'],
    ['не same-origin', fakeReq({ headers: { 'sec-fetch-site': 'cross-site' } }), 'tok-1'],
    ['неверный токен', fakeReq({ headers: { 'x-lkout-settings': 'tok-0' } }), 'tok-1'],
    ['токена нет у сервера', fakeReq({ headers: { 'x-lkout-settings': '' } }), ''],
    ['не JSON', fakeReq({ headers: { 'content-type': 'text/plain' } }), 'tok-1'],
  ];
  for (const [name, req, token] of bad) assert.ok(localSwitchRequestError(req, token), name);
});

test('dbConnect: адрес проверяется строго, наружу — только сервер:порт/база', () => {
  const uri = 'mysql://lk%40app:p%40ss%3Aw@db.local:3307/Flux?ssl=true';
  assert.equal(normalizeMysqlUri(`  ${uri} `), uri);
  assert.equal(mysqlTarget(uri), 'db.local:3307/Flux');
  assert.equal(mysqlTarget('mariadb://u:p@[::1]/lk'), '[::1]:3306/lk');
  assert.ok(!mysqlTarget(uri).includes('p@ss'));
  for (const raw of [
    '',
    42,
    'postgresql://u:p@db/x',
    'mysql://db.local/Flux',
    'mysql://u@db.local/Flux',
    'mysql://u:p@db.local/',
    'mysql://u:p@db.local/Flux?initSql=DROP%20TABLE',
    'mysql://u:p@db.local/Flux?socketPath=/tmp/x',
    'mysql://u:p@db.local/Flux?ssl=skip',
    'mysql://u:p%@db.local/Flux',
    'mysql://u:p@db.local/Flux#x',
    'mysql://u:p@db\\local/Flux',
    'mysql://u:p@db.local:70000/Flux',
    `mysql://u:p@db.local/${'a'.repeat(5000)}`,
  ]) {
    assert.throws(() => normalizeMysqlUri(raw), Error, String(raw).slice(0, 60));
  }
});

test('dbConnect: понятные тексты ошибок без адреса и пароля', () => {
  const cases: Array<[unknown, RegExp]> = [
    [{ code: 'ER_ACCESS_DENIED_ERROR', message: "Access denied for user 'a'@'h' (using password: YES)" }, /логин или пароль/],
    [{ code: 'ER_BAD_DB_ERROR' }, /Такой базы/],
    [{ code: 'ER_DBACCESS_DENIED_ERROR' }, /нет доступа/],
    [{ code: 'ER_TABLEACCESS_DENIED_ERROR' }, /SELECT, INSERT, UPDATE, DELETE и CREATE/],
    [{ code: 'ER_NO_SUCH_TABLE' }, /неполный набор таблиц/],
    [{ code: 'ECONNREFUSED' }, /Нет связи/],
    [{ code: 'ER_CONNECTION_TIMEOUT' }, /Нет связи/],
    [{ message: 'RSA public key is not available client side' }, /ssl=true/],
    [{ code: 'HANDSHAKE_SSL_ERROR', message: 'self-signed certificate' }, /шифрованное/],
    [new Error('База данных LKOUT уже занята другим экземпляром сервера (advisory lock).'), /держит другой/],
    [new DbConnectError('busy'), /держит другой/],
    [new DbConnectError('version'), /другой версии/],
    [new DbConnectError('flush'), /не переключена/],
    [{ code: 'ER_WHATEVER', message: 'mysql://u:secret@h/db broke' }, /Не удалось подключиться/],
  ];
  for (const [err, re] of cases) {
    const text = describeMysqlError(err);
    assert.match(text, re);
    assert.ok(!text.includes('secret') && !text.includes('mysql://'));
  }
});

type Handler = (sql: string, values?: unknown[]) => unknown;
function fakeConnect(handler: Handler, log: string[]) {
  return async () => ({
    async query(sql: string, values?: unknown[]) {
      log.push(sql.replace(/\s+/g, ' ').trim());
      return handler(sql, values);
    },
    async end() {
      log.push('END');
    },
  });
}
const noTable = () => {
  throw Object.assign(new Error('no table'), { code: 'ER_NO_SUCH_TABLE' });
};
const URI = 'mysql://lkapp:pw@127.0.0.1:3306/lk';

test('dbConnect: проверка пустой базы ничего не пишет и сообщает «нет данных кабинета»', async () => {
  const log: string[] = [];
  const result = await probeLkoutMysql(URI, fakeConnect((sql) => {
    if (sql.includes('IS_USED_LOCK')) return [{ holder: null }];
    if (sql.includes('lkout_meta')) return noTable();
    if (/FROM (Project|Folder|FileNode|FileChunk) LIMIT 0/.test(sql)) return [];
    throw new Error(`неожиданный запрос: ${sql}`);
  }, log));
  assert.deepEqual(result, { empty: true, users: 0, projects: 0, lkinTables: true });
  assert.ok(!log.some((q) => /^(INSERT|UPDATE|DELETE|CREATE|DROP)/.test(q)), 'без записи');
  assert.equal(log.at(-1), 'END', 'соединение закрыто');
});

test('dbConnect: проверка базы с данными — пробная запись откатывается, счёт пользователей и проектов', async () => {
  const log: string[] = [];
  const result = await probeLkoutMysql(URI, fakeConnect((sql) => {
    if (sql.includes('IS_USED_LOCK')) return [{ holder: null }];
    if (sql.includes("WHERE `key` = 'schema_version'")) return [{ value: '1' }];
    if (sql.includes('FROM lkout_records')) return [{ users: 3n, projects: 2n, total: 9n }];
    if (sql.includes('FROM lkout_kv')) return [{ n: 4n }];
    if (/^(START|INSERT|UPDATE|DELETE|ROLLBACK)/.test(sql.trim())) return { affectedRows: 0 };
    if (sql.includes('FROM Project')) return noTable();
    throw new Error(`неожиданный запрос: ${sql}`);
  }, log));
  assert.deepEqual(result, { empty: false, users: 3, projects: 2, lkinTables: false });
  const start = log.indexOf('START TRANSACTION');
  const rollback = log.indexOf('ROLLBACK');
  assert.ok(start >= 0 && rollback > start, 'пробная запись внутри транзакции с откатом');
  assert.ok(!log.includes('COMMIT'));
});

test('dbConnect: занятая другим кабинетом база и чужая версия данных отклоняются', async () => {
  await assert.rejects(
    probeLkoutMysql(URI, fakeConnect((sql) => (sql.includes('IS_USED_LOCK') ? [{ holder: 17n }] : []), [])),
    (err: unknown) => err instanceof DbConnectError && err.reason === 'busy',
  );
  await assert.rejects(
    probeLkoutMysql(URI, fakeConnect((sql) => {
      if (sql.includes('IS_USED_LOCK')) return [{ holder: null }];
      if (sql.includes('schema_version')) return [{ value: '2' }];
      return [];
    }, [])),
    (err: unknown) => err instanceof DbConnectError && err.reason === 'version',
  );
  // Нет прав на запись: ошибка драйвера доходит до понятного текста.
  const log: string[] = [];
  await assert.rejects(
    probeLkoutMysql(URI, fakeConnect((sql) => {
      if (sql.includes('IS_USED_LOCK')) return [{ holder: null }];
      if (sql.includes('schema_version')) return [{ value: '1' }];
      if (sql.includes('FROM lkout_records')) return [{ users: 1, projects: 0, total: 1 }];
      if (sql.includes('FROM lkout_kv')) return [{ n: 1 }];
      if (sql.startsWith('INSERT')) throw Object.assign(new Error('denied'), { code: 'ER_TABLEACCESS_DENIED_ERROR' });
      return [];
    }, log)),
    (err: unknown) => /Не хватает прав/.test(describeMysqlError(err)),
  );
  assert.ok(log.includes('ROLLBACK') && log.at(-1) === 'END');
});

function snapshotWith(users: number): PersistedSnapshot {
  const db = createEmptyDbState();
  for (let i = 0; i < users; i++) db.users.push({ id: `u${i}` } as never);
  return { db, events: [], sessions: {} };
}

function fakeStorage(name: string, opts: { snapshot?: PersistedSnapshot | null; failInit?: boolean; failSave?: boolean }, log: string[]): LkoutStorage {
  return {
    kind: name === 'json' ? 'json' : 'mysql',
    async init() {
      log.push(`${name}.init`);
      if (opts.failInit) throw Object.assign(new Error('denied'), { code: 'ER_ACCESS_DENIED_ERROR' });
    },
    async load() {
      log.push(`${name}.load`);
      return opts.snapshot ?? null;
    },
    async save() {
      log.push(`${name}.save`);
      if (opts.failSave) throw new Error('save failed');
    },
    async close() {
      log.push(`${name}.close`);
    },
  };
}

function fakeHost(current: LkoutStorage, next: LkoutStorage, log: string[], over: Partial<DbSwitchHost> = {}) {
  const state = { storage: current, paused: [] as boolean[], installed: null as PersistedSnapshot | null, url: '' };
  const host: DbSwitchHost = {
    pause: (p) => state.paused.push(p),
    flush: () => current.save({} as PersistedSnapshot),
    current: () => state.storage,
    create: () => next,
    bootstrap: () => snapshotWith(1),
    install: (s, snap, url) => {
      log.push('install');
      state.storage = s;
      state.installed = snap;
      state.url = url;
    },
    log: () => {},
    ...over,
  };
  return { host, state };
}

test('dbConnect: переключение — новое хранилище открыто и прочитано до подмены, старое закрыто после', async () => {
  const log: string[] = [];
  const old = fakeStorage('json', {}, log);
  const next = fakeStorage('mysql', { snapshot: snapshotWith(4) }, log);
  const { host, state } = fakeHost(old, next, log);
  const result = await switchToMysql(URI, { create: false }, host);
  assert.deepEqual(log, ['json.save', 'mysql.init', 'mysql.load', 'install', 'json.close']);
  assert.deepEqual(state.paused, [true, false], 'запись закрыта на время переключения и открыта после');
  assert.equal(state.storage, next);
  assert.equal(state.url, URI);
  assert.deepEqual(result, { target: '127.0.0.1:3306/lk', created: false, users: 4, projects: 0 });
});

test('dbConnect: пустая база без подтверждения не трогается; с подтверждением создаются данные кабинета', async () => {
  const log: string[] = [];
  const old = fakeStorage('json', {}, log);
  const next = fakeStorage('mysql', { snapshot: null }, log);
  const { host, state } = fakeHost(old, next, log);
  await assert.rejects(switchToMysql(URI, { create: false }, host), (e: unknown) => e instanceof DbConnectError && e.reason === 'needsCreate');
  assert.equal(state.storage, old, 'текущее хранилище осталось');
  assert.ok(!log.includes('mysql.save') && !log.includes('json.close') && log.includes('mysql.close'));
  assert.deepEqual(state.paused, [true, false]);

  log.length = 0;
  const r = await switchToMysql(URI, { create: true }, host);
  assert.deepEqual(log, ['json.save', 'mysql.init', 'mysql.load', 'mysql.save', 'install', 'json.close']);
  assert.equal(r.created, true);
  assert.equal(state.installed?.db.users.length, 1);
});

test('dbConnect: при ошибке новой базы или дозаписи текущей переключения нет, текущее хранилище работает', async () => {
  const log: string[] = [];
  const old = fakeStorage('json', {}, log);
  const broken = fakeStorage('mysql', { failInit: true }, log);
  const a = fakeHost(old, broken, log);
  await assert.rejects(switchToMysql(URI, { create: true }, a.host), /denied/);
  assert.equal(a.state.storage, old);
  assert.ok(!log.includes('install') && !log.includes('json.close') && log.includes('mysql.close'));
  assert.deepEqual(a.state.paused, [true, false]);

  const log2: string[] = [];
  const oldBroken = fakeStorage('json', { failSave: true }, log2);
  const next = fakeStorage('mysql', { snapshot: snapshotWith(1) }, log2);
  const b = fakeHost(oldBroken, next, log2);
  await assert.rejects(switchToMysql(URI, { create: false }, b.host), (e: unknown) => e instanceof DbConnectError && e.reason === 'flush');
  assert.deepEqual(log2, ['json.save'], 'новая база даже не открывалась');
  assert.equal(b.state.storage, oldBroken);
});

test('dbConnect: «Запомнить» пишет только зашифрованный адрес и атомарно', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lkout-remember-'));
  try {
    saveRememberedConnection(dir, URI, (b) => Buffer.from(`ENC(${b.toString('base64')})`));
    const file = path.join(dir, 'connection.dpapi');
    const body = fs.readFileSync(file, 'utf8');
    assert.ok(!body.includes('lkapp:pw'), 'открытого адреса в файле нет');
    assert.equal(body, `ENC(${Buffer.from(URI).toString('base64')})`);
    assert.deepEqual(fs.readdirSync(dir), ['connection.dpapi'], 'временных файлов не осталось');
    if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o077, 0, 'файл только для владельца');
    assert.throws(() => saveRememberedConnection(dir, URI, () => {
      throw new Error('нет DPAPI');
    }));
    assert.equal(fs.readFileSync(file, 'utf8'), body, 'при сбое прежний файл цел');
    assert.deepEqual(fs.readdirSync(dir), ['connection.dpapi']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('MySQL: блокировка кабинета — своя для каждой базы, имя не длиннее 64 знаков', () => {
  assert.equal(lkoutLockName('Flux'), 'veza_lkout_storage_lock:Flux');
  assert.notEqual(lkoutLockName('Flux'), lkoutLockName('Flux_test'));
  const long = lkoutLockName('б'.repeat(64));
  assert.ok(long.length <= 64);
  assert.notEqual(long, lkoutLockName('в'.repeat(64)));
});
