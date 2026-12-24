/**
 * Весь путь версии на временной базе: администратор выкладывает, портабл сотрудника скачивает,
 * обновляется, возвращается, переживает неудачную версию и подмену в базе.
 *
 *   LKIN_TEST_DATABASE_URL  пустая ВРЕМЕННАЯ база MySQL/MariaDB с таблицами deploy/mariadb/lk4-new.sql
 *   LKIN_TEST_PORTABLE      папка, собранная `npm run portable -- <папка>`
 *   LKIN_ALLOW_NO_OFFICE=1  если редакторы Офиса на этой машине не собраны
 */
import assert from 'node:assert/strict';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const url = process.env.LKIN_TEST_DATABASE_URL || '', portable = process.env.LKIN_TEST_PORTABLE || '';
if (!url || !portable) { console.error('Нужны LKIN_TEST_DATABASE_URL и LKIN_TEST_PORTABLE — см. начало файла'); process.exit(2); }
// Набор пишет и портит строки: общая база отдела здесь недопустима
if (!['127.0.0.1', 'localhost'].includes(new URL(url).hostname)) { console.error('Только база на этой же машине'); process.exit(2); }

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lkin живая проверка '));
let home = path.join(root, 'LK-in');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const PASSWORD = 'пароль ключа для проверки';
let n = 0;
const step = async (name: string, work: () => Promise<unknown>) => { const at = Date.now(); await work(); n++; console.log(`✓ ${name} (${((Date.now() - at) / 1000).toFixed(1)} с)`); };

async function call(port: number, token: string, method: string, route: string, body?: unknown): Promise<{ status: number; data: any }> {
  const r = await fetch(`http://127.0.0.1:${port}${route}`, { method, headers: { Origin: `http://127.0.0.1:${port}`, 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(30000) });
  return { status: r.status, data: await r.json().catch(() => null) };
}
async function until<T>(what: string, work: () => Promise<T | null | false | undefined>, ms = 90000): Promise<T> {
  let last: unknown;
  for (const end = Date.now() + ms; Date.now() < end; await sleep(250)) { try { const v = await work(); if (v) return v; } catch (e) { last = e; } }
  throw new Error(`Не дождались: ${what}${last ? ` (${(last as Error).message})` : ''}`);
}
async function login(port: number, symbol = 'test.owner'): Promise<string> {
  return until('вход', async () => { const r = await call(port, '', 'POST', '/api/login', { symbol, password: 'Test-Profile-2026' }); return r.data?.token || r.data?.user?.token || r.data?.authToken; }, 30000);
}
const freePort = () => new Promise<number>((r) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address() as net.AddressInfo; s.close(() => r(port)); }); });

const env: NodeJS.ProcessEnv = { ...process.env, LKIN_TEST_PROFILES: '1', FLUX_LISTEN_HOST: '127.0.0.1', LKIN_NO_WINDOW: '1', LKIN_UPDATE_POLL_MS: '1000', LKIN_UPDATE_ALONE_MS: '1500', LKIN_START_MS: '40000', NODE_ENV: '' };
let admin: ChildProcess | null = null;
const cmd = (action: string) => {
  const p = path.join(home, 'program'), node = path.join(p, 'layers', fs.readFileSync(path.join(p, 'runtime.txt'), 'utf8'), process.platform === 'win32' ? 'node.exe' : 'node');
  const r = spawnSync(node, [path.join(p, 'versions', fs.readFileSync(path.join(p, 'version.txt'), 'utf8'), 'apps', 'lkin', 'scripts', 'lkin-portable.cjs'), action], { env, encoding: 'utf8', timeout: 120000 });
  return { code: r.status, out: r.stdout + r.stderr };
};
const local = (name: string) => JSON.parse(fs.readFileSync(path.join(home, 'program', name), 'utf8'));

/** Как выключение питания: оболочка и сервер из проверяемой папки исчезают без предупреждения. */
function killAll() {
  let pids: number[];
  if (process.platform === 'win32') {
    const all = JSON.parse(spawnSync('powershell', ['-NoProfile', '-Command', "Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Select-Object ProcessId,ExecutablePath | ConvertTo-Json -Compress"], { encoding: 'utf8' }).stdout);
    // PowerShell портит русские буквы в пути: узнаём папку по её случайному окончанию
    pids = [all].flat().filter((p: any) => String(p.ExecutablePath).includes(root.slice(-6))).map((p: any) => p.ProcessId);
  } else {
    pids = fs.readdirSync('/proc').map(Number).filter((p) => { try { return fs.readlinkSync(`/proc/${p}/exe`).startsWith(home); } catch { return false; } });
  }
  assert.ok(pids.length >= 2, `найдено процессов: ${pids.length}`);
  for (const p of pids) try { process.kill(p, 'SIGKILL'); } catch { /* уже завершился */ }
}

async function main() {
  const { PrismaMariaDb } = require('@prisma/adapter-mariadb');
  const { PrismaClient } = require(path.resolve('prisma-clients/client-mysql'));
  const u = new URL(url);
  const db = new PrismaClient({ adapter: new PrismaMariaDb({ host: u.hostname, port: Number(u.port || 3306), user: decodeURIComponent(u.username), password: decodeURIComponent(u.password), database: u.pathname.slice(1) }) });
  assert.equal(await db.appUpdate.count(), 0, 'База не пустая: в ней уже есть версии');

  const adminPort = await freePort();
  const log = fs.openSync(path.join(root, 'admin.log'), 'w');
  admin = spawn(process.execPath, ['--import', 'tsx', 'server.ts'], { env: { ...env, DATABASE_URL: url, LKIN_DB: 'mysql', PORT: String(adminPort), LKIN_PORT: String(adminPort), LKIN_DATA_DIR: path.join(root, 'admin-data'), LKIN_RELEASES_DIR: process.env.LKIN_TEST_RELEASES || path.join(root, 'admin-releases'), DISABLE_HMR: 'true' }, stdio: ['ignore', log, log] });
  await until('сервер администратора', async () => (await call(adminPort, '', 'GET', '/api/health')).data?.ok);
  const boss = await login(adminPort);
  const A = (name: string, body: object = {}, token = boss) => call(adminPort, token, 'POST', `/api/releases/${name}`, body);
  const view = async () => (await call(adminPort, boss, 'GET', '/api/releases/admin')).data;
  const publish = async (changelog: string, mandatory = false) => {
    const r = await A('publish', { changelog, mandatory, password: PASSWORD });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const job = await until('выкладка', async () => { const { job } = await view(); return ['done', 'failed'].includes(job?.stage) && job; }, 240000);
    assert.equal(job.stage, 'done', job.error);
    return (await view()).releases[0];
  };

  await step('выложить версию без права, без ключа и с неверным паролем нельзя', async () => {
    const engineer = await login(adminPort, 'test.engineer');
    assert.equal((await A('publish', { changelog: 'x', password: PASSWORD }, engineer)).status, 403);
    assert.equal((await A('key-create', { password: PASSWORD }, engineer)).status, 403);
    assert.equal((await A('publish', { changelog: 'x', password: PASSWORD })).status, 409);
    assert.equal((await A('key-create', { password: PASSWORD })).status, 200);
    assert.match((await A('publish', { changelog: 'x', password: 'неверный пароль' })).data.error, /не подошёл/);
    const foreign = await fetch(`http://127.0.0.1:${adminPort}/api/releases/check`, { method: 'POST', headers: { Origin: 'http://evil.example', 'Content-Type': 'application/json', Authorization: `Bearer ${boss}` }, body: '{}' });
    assert.equal(foreign.status, 403);
  });

  let admins: [string, string][] = [];
  await step('портабл запускается из папки с русским именем и пробелом', async () => {
    await fs.promises.cp(portable, home, { recursive: true }); // не cpSync: см. copyTree в lkin-portable.cjs
    const made = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/first-admins.ts', home, '2'], { encoding: 'utf8' });
    assert.equal(made.status, 0, made.stderr); admins = made.stdout.trim().split('\n').map((l) => l.trim().split(/\s+/) as [string, string]);
    assert.ok(!fs.readFileSync(path.join(home, 'program', 'first-admins.json'), 'utf8').includes(admins[0][1]));
    const r = cmd('start'); assert.equal(r.code, 0, r.out);
  });
  await step('адрес базы вводится в окне входа, дальше программа помнит его сама', async () => {
    const p = JSON.parse(fs.readFileSync(path.join(home, 'data', 'port.json'), 'utf8')).port as number;
    const health = (await call(p, '', 'GET', '/api/health')).data; assert.equal(health.database.state, 'not_configured');
    const r = await fetch(`http://127.0.0.1:${p}/api/login/database`, { method: 'POST', headers: { Origin: `http://127.0.0.1:${p}`, 'Content-Type': 'application/json', 'X-Lkin-Settings': health.instance }, body: JSON.stringify({ uri: url, remember: true }) });
    const data = await r.json(); assert.equal(r.status, 200, JSON.stringify(data)); assert.equal(data.saved, true);
    assert.ok(!fs.readFileSync(path.join(home, 'program', 'active.json'), 'utf8').includes('mysql://'));
  });
  const port = () => JSON.parse(fs.readFileSync(path.join(home, 'data', 'port.json'), 'utf8')).port as number;
  let staff = await login(port());
  const S = async () => { const r = await call(port(), staff, 'GET', '/api/releases/state'); if (r.status === 401) staff = await login(port()); return r.data; };
  const W = (name: string, body: object = {}) => call(port(), staff, 'POST', `/api/releases/${name}`, body);
  const builds = async (build: number) => until(`работает выпуск ${build}`, async () => { const s = await S(); return s?.current?.build === build && s; });

  await step('готовые администраторы появились в базе и входят своими паролями', async () => {
    const p = JSON.parse(fs.readFileSync(path.join(home, 'data', 'port.json'), 'utf8')).port as number;
    for (const [symbol, password] of admins) {
      const r = await call(p, '', 'POST', '/api/login', { symbol, password });
      assert.equal(r.status, 200, JSON.stringify(r.data)); assert.equal(r.data.user.role, 'ADMIN');
    }
    assert.equal((await call(p, '', 'POST', '/api/login', { symbol: admins[0][0], password: admins[1][1] })).status, 401);
  });
  await step('второй запуск той же папки не поднимает вторую программу', async () => {
    const before = local('active.json').id, p = port(); assert.equal(cmd('start').code, 0); assert.equal(port(), p); assert.equal(local('active.json').id, before);
  });
  let first: any, second: any;
  await step('администратор выкладывает выпуск 1', async () => { first = await publish('Первая выкладка'); assert.equal(first.build, 1); assert.ok(first.signed); });
  await step('чужому ключу программа не верит, пока не введён код', async () => {
    await until('запрос кода', async () => (await S()).phase === 'untrusted');
    assert.equal((await W('accept', { code: 'AAAA-AAAA-AAAA-AAAA' })).status, 409);
    assert.equal((await W('accept', { code: (await view()).key.code })).status, 200);
  });
  await step('сотрудник получает выпуск 1 и переходит на него', async () => {
    const s = await until('готовность', async () => { const x = await S(); return x.phase === 'ready' && x; });
    assert.equal(s.next.changelog, 'Первая выкладка');
    assert.equal((await W('apply', { id: 'другая' })).status, 409);
    assert.equal((await W('apply', { id: s.next.id })).status, 200);
    await builds(1); assert.equal(local('active.json').state, 'ok');
  });
  await step('выпуск 2 не перекладывает неизменные части', async () => {
    const before = await db.appUpdateChunk.findMany({ distinct: ['version'], select: { version: true } });
    second = await publish('Вторая выкладка');
    const after = await db.appUpdateChunk.findMany({ distinct: ['version'], select: { version: true } });
    assert.equal(second.build, 2); assert.ok(after.length - before.length <= 1, `новых частей: ${after.length - before.length}`);
  });
  await step('испорченная на диске версия не запускается — возвращается прежняя и больше не предлагается', async () => {
    const s = await until('готовность', async () => { const x = await S(); return x.phase === 'ready' && x.next.build === 2 && x; });
    fs.writeFileSync(path.join(home, 'program', 'versions', s.next.id, 'apps', 'lkin', 'dist', 'server.cjs'), 'throw new Error("проверка")');
    assert.equal((await W('apply', { id: s.next.id })).status, 200);
    const after = await until('возврат', async () => { const x = await S(); return x?.phase === 'held' && x; });
    assert.equal(after.current.build, 1); assert.equal(after.last.ok, false); assert.match(after.error, /Не запустилась/);
  });
  await step('повторить: испорченные файлы ставятся заново, выпуск 2 работает', async () => {
    void W('retry').catch(() => {});
    const s = await until('готовность', async () => { const x = await S(); return x.phase === 'ready' && x; });
    await W('apply', { id: s.next.id }); await builds(2);
  });
  await step('сотрудник возвращается к выпуску 1 командой BACK, выпуск 2 сам не ставится', async () => {
    // BACK.cmd работает и тогда, когда страница не открывается
    const r = cmd('back'); assert.equal(r.code, 0, r.out);
    await builds(1); await until('отложена', async () => (await S()).phase === 'held'); await sleep(2500); assert.equal((await S()).current.build, 1);
  });
  await step('снова на выпуск 2, затем администратор обязательно возвращает всех на 1', async () => {
    const s = await until('предложение', async () => { const x = await S(); if (x.phase === 'held') void W('retry').catch(() => {}); return x.phase === 'ready' && x; });
    await W('apply', { id: s.next.id }); await builds(2);
    assert.equal((await A('point', { id: first.id, mandatory: true, password: 'не тот пароль' })).status, 409);
    assert.equal((await A('point', { id: first.id, mandatory: true, password: PASSWORD })).status, 200);
    await builds(1); // окон нет, поэтому обязательная версия ставится сама
  });
  await step('администратор видит, у кого какая версия', async () => {
    const pc = await until('отметка ПК', async () => (await view()).pcs.find((p: any) => p.build === 1));
    assert.equal(pc.phase, 'current');
  });
  await step('подмена в базе: старый указатель, чужая подпись, испорченный файл — не ставятся', async () => {
    const row = () => db.appSetting.findUnique({ where: { id: 'lk.update.head' } }), good = (await row()).value;
    const set = (value: string) => db.appSetting.update({ where: { id: 'lk.update.head' }, data: { value } });
    const signed = JSON.parse(good), body = JSON.parse(signed.payload);
    await set(JSON.stringify({ ...signed, payload: JSON.stringify({ ...body, seq: body.seq + 1, releaseId: second.id, build: 2 }) }));
    await until('отказ', async () => /Подпись/.test((await S()).error)); assert.equal((await S()).current.build, 1);
    const seen = local('seen.json'), [target] = Object.keys(seen); fs.writeFileSync(path.join(home, 'program', 'seen.json'), JSON.stringify({ [target]: seen[target] + 5 }));
    await set(good); await until('отказ от старой записи', async () => /старая запись/.test((await S()).error));
    fs.writeFileSync(path.join(home, 'program', 'seen.json'), JSON.stringify(seen));
    assert.equal((await A('point', { id: second.id, password: PASSWORD })).status, 200);
    await until('готовность', async () => (await S()).phase === 'ready');
  });
  await step('выключение посреди замены: программа поднимается и помнит, на чём остановилась', async () => {
    const s = await S(); await W('apply', { id: s.next.id });
    await until('пробный запуск', async () => local('active.json').state === 'trial', 10000);
    killAll();
    const r = cmd('start'); assert.equal(r.code, 0, r.out);
    await builds(2); assert.equal(local('active.json').state, 'ok');
  });
  await step('папку перенесли: программа работает на новом месте', async () => {
    assert.equal(cmd('stop').code, 0);
    const moved = path.join(root, 'Новое место', 'LK-in'); fs.mkdirSync(path.dirname(moved)); 
    // Сразу после остановки папку секунду-другую может держать антивирус: человек в этом случае повторит
    for (let i = 0; ; i++) { try { fs.renameSync(home, moved); break; } catch (e) { if (i >= 20) throw e; await sleep(500); } }
    home = moved;
    const r = cmd('start'); assert.equal(r.code, 0, r.out); await builds(2);
  });
  assert.equal(cmd('stop').code, 0);
  await db.$disconnect();
}
const finish = (code: number) => {
  try { cmd('stop'); } catch { /* не запускался */ }
  admin?.kill('SIGKILL');
  if (code) console.log(`Следы: ${root}`); else fs.rmSync(root, { recursive: true, force: true });
  process.exit(code);
};
main().then(() => { console.log(`\nПуть версии: ${n} шагов прошли`); finish(0); }, (e) => { fs.writeSync(2, `✗ ${e?.stack || e}\n`); finish(1); });
