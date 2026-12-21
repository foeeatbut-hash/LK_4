// Сквозная проверка «адрес базы в окне входа»: настоящий процесс кабинета.
// Без базы — защита маршрута, разбор адреса, понятные ошибки, пароль не уходит в ответы и журнал.
// С живой MariaDB/MySQL — переменная LKOUT_TEST_MYSQL (mysql://пользователь:пароль@сервер:порт/любая_база,
// пользователю нужно право создавать базы lkout_t_*): проверка, создание данных, запись, занятость базы.
// Порты 3345–3347 (диапазон исполнителя LKOUT).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import mariadb from 'mariadb';

const ROOT = path.resolve(import.meta.dirname, '..');
const LIVE = process.env.LKOUT_TEST_MYSQL?.trim() ?? '';

interface Running {
  proc: ChildProcess;
  base: string;
  data: string;
  out: () => string;
}
const running: Running[] = [];

async function startServer(port: number, extraEnv: Record<string, string> = {}): Promise<Running> {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'lkout-dbconnect-'));
  const env: Record<string, string | undefined> = {
    ...process.env,
    PORT: String(port),
    LK_DATA_DIR: data,
    LK_HOST: '127.0.0.1',
    LKIN_URL: 'http://127.0.0.1:1',
    SERVICE_KEYS_FILE: path.join(data, 'service-keys.json'),
    ...extraEnv,
  };
  for (const k of ['LKOUT_DB', 'LKOUT_DATABASE_URL', 'DATABASE_URL', 'NODE_ENV', 'TRUST_PROXY', 'LK_TRUST_PROXY', 'LKOUT_DB_SWITCH']) {
    if (!(k in extraEnv)) delete env[k];
  }
  let out = '';
  const proc = spawn(process.execPath, ['--import', 'tsx', path.join(ROOT, 'server/index.ts')], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  proc.stdout?.on('data', (c) => (out += c));
  proc.stderr?.on('data', (c) => (out += c));
  const base = `http://127.0.0.1:${port}`;
  const r: Running = { proc, base, data, out: () => out };
  running.push(r);
  for (let i = 0; i < 150; i++) {
    try {
      const res = await fetch(`${base}/api/health`);
      if (res.ok) return r;
    } catch {
      /* ещё запускается */
    }
    await new Promise((res) => setTimeout(res, 100));
  }
  throw new Error(`Кабинет не запустился:\n${out}`);
}

async function stop(r: Running): Promise<void> {
  if (r.proc.exitCode !== null) return;
  await new Promise<void>((resolve) => {
    r.proc.once('exit', () => resolve());
    r.proc.kill('SIGTERM');
  });
}

async function health(r: Running): Promise<any> {
  return (await fetch(`${r.base}/api/health`)).json();
}

async function connect(r: Running, body: Record<string, unknown>, over: Record<string, string> = {}): Promise<{ status: number; body: any }> {
  const h = await health(r);
  const res = await fetch(`${r.base}/api/login/database`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: r.base,
      'Sec-Fetch-Site': 'same-origin',
      'X-LKOUT-Settings': h.dbSwitch?.instance ?? '',
      ...over,
    },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

let A: Running;
before(async () => {
  A = await startServer(3345);
});
after(async () => {
  for (const r of running) {
    await stop(r);
    fs.rmSync(r.data, { recursive: true, force: true });
  }
});

const SECRET = 'Very-Secret_pw';

test('окно входа: health отдаёт токен подключения, адреса базы пока нет', async () => {
  const h = await health(A);
  assert.equal(h.storage, 'json');
  assert.equal(typeof h.dbSwitch?.instance, 'string');
  assert.ok(h.dbSwitch.instance.length >= 30);
  assert.equal(h.dbSwitch.target, undefined);
  assert.equal(h.dbSwitch.canRemember, process.platform === 'win32');
});

test('окно входа: без токена, с чужого сайта, через прокси и не JSON — 403', async () => {
  const uri = { uri: `mysql://u:${SECRET}@127.0.0.1:3359/x` };
  const variants: Array<Record<string, string>> = [
    { 'X-LKOUT-Settings': 'wrong-token' },
    { Origin: 'http://evil.test' },
    { 'Sec-Fetch-Site': 'cross-site' },
    { 'X-Forwarded-For': '203.0.113.9' },
    { 'Content-Type': 'text/plain' },
  ];
  for (const over of variants) {
    const r = await connect(A, uri, over);
    assert.equal(r.status, 403, JSON.stringify(over));
    assert.match(r.body.message, /только в кабинете, запущенном на этом компьютере/);
  }
  const get = await fetch(`${A.base}/api/login/database`);
  assert.equal(get.status, 405);
});

test('окно входа: неверный адрес и недоступный сервер — понятные ошибки без пароля', async () => {
  const bad = await connect(A, { uri: `mysql://u:${SECRET}@127.0.0.1:3306/x?initSql=DROP` });
  assert.equal(bad.status, 400);
  assert.match(bad.body.message, /Недопустимый параметр/);
  const pg = await connect(A, { uri: 'postgresql://u:p@db/x' });
  assert.equal(pg.status, 400);
  assert.match(pg.body.message, /mysql:\/\//);
  const down = await connect(A, { uri: `mysql://lkapp:${SECRET}@127.0.0.1:3359/lk` });
  assert.equal(down.status, 400);
  assert.match(down.body.message, /Нет связи с сервером базы/);
  assert.ok(!JSON.stringify(down.body).includes(SECRET));
  await new Promise((r) => setTimeout(r, 200));
  assert.ok(!A.out().includes(SECRET), 'пароль не попал в журнал');
  assert.match(A.out(), /Проверка 127\.0\.0\.1:3359\/lk не прошла/);
  const h = await health(A);
  assert.equal(h.storage, 'json', 'хранилище не сменилось');
});

test('окно входа: с LKOUT_DB_SWITCH=0 подключения нет (404; сервер в сети — см. dbConnect.test.ts)', async () => {
  const off = await startServer(3346, { LKOUT_DB_SWITCH: '0' });
  try {
    const h = await health(off);
    assert.equal(h.dbSwitch, undefined);
    const r = await connect(off, { uri: 'mysql://u:p@127.0.0.1/x' });
    assert.equal(r.status, 404);
    assert.match(off.out(), /из окна входа: выключено — выключено LKOUT_DB_SWITCH=0/);
  } finally {
    await stop(off);
  }
});

function withDb(uri: string, db: string): string {
  const u = new URL(uri);
  u.pathname = `/${db}`;
  return u.toString();
}

test('живая MariaDB/MySQL: пустая база → «создать» → кабинет пишет туда; вторая копия получает «база занята», другая база того же сервера свободна', { skip: !LIVE && 'нет LKOUT_TEST_MYSQL' }, async () => {
  const dbName = `lkout_t_${Date.now()}`;
  const admin = await mariadb.createConnection({ ...connOpts(LIVE), database: undefined });
  await admin.query(`CREATE DATABASE \`${dbName}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
  const uri = withDb(LIVE, dbName);
  let B: Running | null = null;
  try {
    const check = await connect(A, { uri, action: 'check' });
    assert.equal(check.status, 200, JSON.stringify(check.body));
    assert.equal(check.body.applied, false);
    assert.equal(check.body.needsCreate, true);
    const target = check.body.target as string;
    assert.match(target, new RegExp(`/${dbName}$`));
    assert.ok(!JSON.stringify(check.body).includes(new URL(LIVE).password));

    const noConfirm = await connect(A, { uri });
    assert.equal(noConfirm.body.applied, false, 'без подтверждения не создаётся');
    const tablesBefore = await admin.query(`SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = ?`, [dbName]);
    assert.equal(Number(tablesBefore[0].n), 0, 'проверка ничего не создала');

    const oldToken = (await health(A)).dbSwitch.instance;
    const created = await connect(A, { uri, create: true });
    assert.equal(created.status, 200, JSON.stringify(created.body));
    assert.equal(created.body.applied, true);
    assert.equal(created.body.created, true);
    assert.equal(created.body.target, target);

    const h = await health(A);
    assert.equal(h.storage, 'mysql');
    assert.equal(h.dbConnected, true);
    assert.equal(h.dbSwitch.target, target);
    assert.notEqual(h.dbSwitch.instance, oldToken, 'токен сменился');
    const stale = await connect(A, { uri }, { 'X-LKOUT-Settings': oldToken });
    assert.equal(stale.status, 403, 'старый токен не действует');
    const tp = await (await fetch(`${A.base}/api/test-profiles`)).json();
    assert.equal(tp.enabled, false, 'тестовые профили выключены в общей базе');

    const users = await admin.query(`SELECT id FROM \`${dbName}\`.lkout_records WHERE collection = 'users'`);
    assert.deepEqual(users.map((u: { id: string }) => u.id), ['u-system'], 'в базе только служебная запись ВЕЗА');

    // Запись после переключения идёт в MySQL.
    const key = fs.readFileSync(path.join(A.data, 'staff.key'), 'utf8').trim();
    const inv = await fetch(`${A.base}/api/staff/invite`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Staff-Key': key },
      body: JSON.stringify({ email: 'designer@example.test', org: 'Проектная организация', city: 'Красноярск' }),
    });
    assert.equal(inv.status, 200);
    let invites = 0;
    for (let i = 0; i < 30 && invites === 0; i++) {
      await new Promise((r) => setTimeout(r, 100));
      const rows = await admin.query(`SELECT COUNT(*) AS n FROM \`${dbName}\`.lkout_records WHERE collection = 'invites'`);
      invites = Number(rows[0].n);
    }
    assert.equal(invites, 1, 'приглашение записано в MySQL');

    // Повторная вставка того же адреса: кабинет уже на этой базе.
    const again = await connect(A, { uri, action: 'check' });
    assert.equal(again.status, 400);
    assert.match(again.body.message, /уже работает с базой/);

    // Вторая копия кабинета не может взять ту же базу.
    B = await startServer(3347);
    const busy = await connect(B, { uri });
    assert.equal(busy.status, 400);
    assert.match(busy.body.message, /держит другой запущенный кабинет/);
    const wrongPw = new URL(uri);
    wrongPw.password = 'wrong';
    const denied = await connect(B, { uri: wrongPw.toString() });
    assert.equal(denied.status, 400);
    assert.match(denied.body.message, /логин или пароль/);
    assert.equal((await health(B)).storage, 'json');

    // Другая база на том же сервере MySQL свободна: блокировка — на базу, а не на весь сервер.
    await admin.query(`CREATE DATABASE \`${dbName}_b\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    const other = await connect(B, { uri: withDb(LIVE, `${dbName}_b`), create: true });
    assert.equal(other.status, 200, JSON.stringify(other.body));
    assert.equal(other.body.applied, true);
    assert.equal((await health(B)).dbSwitch.target, `${target.split('/')[0]}/${dbName}_b`);

    // После остановки первого кабинета вторая копия подключается и видит те же данные.
    await stop(A);
    const taken = await connect(B, { uri });
    assert.equal(taken.status, 200, JSON.stringify(taken.body));
    assert.equal(taken.body.applied, true);
    assert.equal(taken.body.created, false);
    assert.equal(taken.body.users, 1);
    const pw = new URL(LIVE).password;
    assert.ok(!A.out().includes(pw) && !B.out().includes(pw), 'пароль не попал в журнал');
  } finally {
    if (B) await stop(B);
    await admin.query(`DROP DATABASE IF EXISTS \`${dbName}\``);
    await admin.query(`DROP DATABASE IF EXISTS \`${dbName}_b\``);
    await admin.end();
  }
});

function connOpts(uri: string) {
  const u = new URL(uri);
  return {
    host: u.hostname,
    port: Number(u.port || 3306),
    user: decodeURIComponent(u.username),
    password: decodeURIComponent(u.password),
    database: decodeURIComponent(u.pathname.slice(1)) || undefined,
  };
}
