/**
 * Два компьютера на одной базе MySQL: каждый со своим сервером, как у сотрудников.
 *
 * Поднимаются два настоящих сервера из исходников и временная база. Проверяется то,
 * чего не видно на одном: адрес из окна входа, создание базы двумя сразу, номера без
 * повторов, живые события у соседа, обрыв связи и возврат без перезапуска.
 *
 * Запуск: LKIN_TEST_MYSQL="mysql://…@127.0.0.1:3401" npx tsx scripts/test-mysql-live.ts
 */
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { io as connectSocket, type Socket } from 'socket.io-client';
import { toWire } from '../equipment/units/docs';
import { addUnit, calcUnit } from './equipmentSeed';
import { fixtureServers, makeFixture, skipWithoutMysql } from './mysqlFixture';

let failed = 0; let total = 0;
const check = (name: string, ok: boolean, got?: unknown) => {
  total++;
  if (!ok) { failed++; console.error(`  ✗ ${name}${got === undefined ? '' : ` — ${JSON.stringify(got, (_k, v) => (typeof v === 'bigint' ? Number(v) : v))?.slice(0, 400)}`}`); }
};
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async <T>(probe: () => Promise<T | false | null | undefined>, ms: number): Promise<T | null> => {
  const end = Date.now() + ms;
  for (;;) { const got = await probe().catch(() => null); if (got) return got as T; if (Date.now() > end) return null; await wait(150); }
};
const freePort = () => new Promise<number>((resolve) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address() as net.AddressInfo; s.close(() => resolve(port)); }); });

/** Провод до базы, который можно выдернуть */
async function cable(target: number) {
  const open = new Set<net.Socket>();
  let cut = false;
  const server = net.createServer((a) => {
    if (cut) { a.destroy(); return; }
    const b = net.connect(target, '127.0.0.1');
    for (const s of [a, b]) { open.add(s); s.on('error', () => {}); s.on('close', () => { open.delete(s); a.destroy(); b.destroy(); }); }
    a.pipe(b); b.pipe(a);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return {
    port: (server.address() as net.AddressInfo).port,
    cut: () => { cut = true; for (const s of open) s.destroy(); },
    restore: () => { cut = false; },
    close: () => { for (const s of open) s.destroy(); server.close(); },
  };
}

class Computer {
  child!: ChildProcess; port = 0; token = ''; log = '';
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lkin-mysql-live-'));
  constructor(readonly name: string) {}
  async start() {
    this.port = await freePort();
    const env: NodeJS.ProcessEnv = { ...process.env, LKIN_DB: 'mysql', LKIN_DATA_DIR: this.dir, PORT: String(this.port), FLUX_LISTEN_HOST: '127.0.0.1', FLUX_API_ONLY: '1', LKOUT_URL: 'http://127.0.0.1:9', LKIN_TEST_PROFILES: '0' };
    delete env.DATABASE_URL; delete env.LKIN_DATABASE_URL; delete env.LKIN_SETTINGS_ID;
    this.child = spawn(process.execPath, ['--import', 'tsx', 'server.ts'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    for (const s of [this.child.stdout!, this.child.stderr!]) s.on('data', (d) => { this.log += d; });
    return until(() => this.health(), 45_000);
  }
  async stop() { if (this.child?.exitCode !== null) return; const gone = new Promise((r) => this.child.once('exit', r)); this.child.kill('SIGTERM'); await Promise.race([gone, wait(5000)]); this.child.kill('SIGKILL'); }
  async health(): Promise<any> { return (await fetch(`http://127.0.0.1:${this.port}/api/health`, { signal: AbortSignal.timeout(20_000) })).json(); }
  async api(method: string, url: string, body?: unknown, headers: Record<string, string> = {}) {
    const started = Date.now();
    const res = await fetch(`http://127.0.0.1:${this.port}${url}`, {
      method, headers: { 'Content-Type': 'application/json', ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(120_000),
    });
    const text = await res.text();
    let json: any = null; try { json = JSON.parse(text); } catch { /* не JSON */ }
    return { status: res.status, json, text, ms: Date.now() - started };
  }
  async choose(uri: string, extra: any = {}, headers: Record<string, string> = {}) {
    const { instance } = await this.health();
    return this.api('POST', '/api/login/database', { uri, ...extra }, { Origin: `http://127.0.0.1:${this.port}`, 'X-LKIN-Settings': instance, ...headers });
  }
  listen(): Promise<{ socket: Socket; got: Array<[string, any]> }> {
    return new Promise((resolve, reject) => {
      const got: Array<[string, any]> = [];
      const socket = connectSocket(`http://127.0.0.1:${this.port}`, { auth: { token: this.token }, transports: ['websocket'], reconnection: false });
      socket.onAny((event, payload) => got.push([event, payload]));
      socket.on('connect', () => resolve({ socket, got }));
      socket.on('connect_error', reject);
    });
  }
}

async function scenario(server: string) {
  const base = await makeFixture(server); const other = await makeFixture(server);
  console.log(base.label);
  const target = new URL(base.url);
  const wire = await cable(Number(target.port));
  const viaWire = new URL(base.url); viaWire.port = String(wire.port);
  const a = new Computer('А'); const b = new Computer('Б');
  try {
    const [ha, hb] = await Promise.all([a.start(), b.start()]) as any[];
    check('без адреса сервер поднимается и ждёт его', ha?.database?.state === 'not_configured' && hb?.ok === false, ha);
    const early = await a.api('GET', '/api/projects');
    check('без базы остальные запросы сразу получают 503 с кодом', early.status === 503 && early.json?.code === 'DB_NOT_CONFIGURED' && early.ms < 1000, early);
    check('чужая страница базу не сменит', (await a.choose(base.url, {}, { Origin: 'http://evil.example' })).status === 403);
    check('без ключа запуска базу не сменить', (await a.choose(base.url, {}, { 'X-LKIN-Settings': 'x' })).status === 403);
    const wrong = new URL(base.url); wrong.password = 'nevernyi-parol';
    const refused = await a.choose(wrong.toString());
    check('неверный пароль назван, сам он наружу не уходит', refused.status === 400 && refused.json?.code === 'DB_ACCESS' && /пароль/.test(refused.json.error) && !refused.text.includes('nevernyi') && !a.log.includes('nevernyi'), refused);
    const closed = new URL(base.url); closed.port = '9';
    check('закрытый порт назван', /порт/.test((await a.choose(closed.toString())).json?.error || ''));

    const [ca, cb] = await Promise.all([a.choose(viaWire.toString()), b.choose(base.url)]);
    check('двое сразу создают пустую базу', ca.status === 200 && cb.status === 200 && ca.json.needsSetup && ca.json.saved, [ca.text, cb.text]);
    const code = await until(async () => fs.readFileSync(path.join(a.dir, 'owner-setup-code.txt'), 'utf8').trim(), 20_000);
    const owner = await a.api('POST', '/api/owner/setup', { code, symbol: 'boss', name: 'Владелец', password: 'Proverka-2026!' });
    check('владелец создан', owner.status === 200, owner.text);
    a.token = owner.json?.token || '';
    const entered = await b.api('POST', '/api/login', { symbol: 'boss', password: 'Proverka-2026!' });
    b.token = entered.json?.token || '';
    check('он же входит на втором компьютере', !!b.token, entered.text);

    const long = 'Очень длинное название объекта. '.repeat(12).trim();
    const project = await a.api('POST', '/api/projects', { name: long, code: 'P1' });
    const projectId = project.json?.id || project.json?.project?.id;
    check('название длиннее 191 знака сохраняется целиком', project.status < 300 && (await base.exec(`SELECT name FROM Project WHERE id='${projectId}'`))[0]?.name === long, project.text);
    const made = await Promise.all(Array.from({ length: 12 }, (_, i) => (i % 2 ? a : b).api('POST', '/api/projects', { name: `Объект ${i}`, code: `X${i}` })));
    check('проекты, созданные двумя сразу, все на месте', made.every((r) => r.status < 300), made.filter((r) => r.status >= 300).map((r) => r.text));

    const put = (pc: Computer, key: string, ord: number) => pc.api('POST', `/api/projects/${projectId}/equipment/changes`, { changes: toWire([addUnit(key, ord, { m: calcUnit(`П${ord}`) })]) });
    const board = `/api/projects/${projectId}/tag-board`;
    const units = await Promise.all(Array.from({ length: 30 }, (_, i) => put(i % 2 ? a : b, `П${i}`, i)));
    const codes = (await base.exec(`SELECT innerCode FROM Tag WHERE projectId='${projectId}' AND innerCode REGEXP '^U[0-9]{3}$' AND innerCode<>'U000' ORDER BY innerCode`)).map((r: any) => String(r.innerCode));
    check('30 установок с двух компьютеров получили 30 разных тегов подряд', codes.length === 30 && new Set(codes).size === 30 && codes[29] === 'U030', units.filter((r) => r.status >= 300).map((r) => r.text).slice(0, 2).concat(codes.slice(0, 5)));

    const shared = String((await base.exec(`SELECT id FROM Tag WHERE projectId='${projectId}' AND innerCode='U001'`))[0]?.id);
    const said = await Promise.all(Array.from({ length: 12 }, (_, i) => (i % 2 ? a : b).api('POST', `${board}/tags/${encodeURIComponent(shared)}/comments`, { text: `слово ${i}`, act: 'info' })));
    const kept = JSON.parse((await base.exec(`SELECT metadata FROM Tag WHERE id='${shared}'`))[0]?.metadata || '{}').descriptions || [];
    check('одновременные комментарии к одному тегу не затирают друг друга', said.every((r) => r.status < 300) && kept.length === 12, { kept: kept.length, codes: said.map((r) => r.status) });

    await Promise.all(Array.from({ length: 10 }, (_, i) => (i % 2 ? a : b).api('POST', '/api/settings/live_probe', { value: String(i), global: true })));
    const settings = await base.exec("SELECT COUNT(*) AS n FROM AppSetting WHERE `key`='live_probe'");
    check('общая настройка не раздвоилась', Number(settings[0].n) === 1, settings);

    const ear = await b.listen(); const own = await a.listen();
    await wait(1500);
    const op = 'live-probe-1', mine = ([e, p]: [string, any]) => e === 'tags:changed' && p?.by === op;
    await a.api('POST', `${board}/action`, { action: { kind: 'approve', ids: [shared] }, op });
    const heard = await until(async () => ear.got.find(mine), 5000);
    check('изменение видно на соседнем компьютере за секунды', !!heard, ear.got.map(([e]) => e));
    await wait(2500);
    const echoes = (list: Array<[string, any]>) => list.filter(mine).length;
    check('событие приходит один раз: у себя и у соседа', echoes(own.got) === 1 && echoes(ear.got) === 1, [echoes(own.got), echoes(ear.got)]);

    wire.cut();
    const during = await a.api('GET', '/api/projects');
    check('обрыв: запрос получает 503 с кодом, а не 401', during.status === 503 && during.json?.code === 'DB_UNAVAILABLE', during);
    check('обрыв: текста драйвера в ответе нет', !/prisma|sqlstate|127\.0\.0\.1/i.test(during.text), during.text);
    const down = await until(async () => { const h = await a.health(); return h.database.state === 'unavailable' && h; }, 15_000);
    check('обрыв: состояние видно в health', !!down, await a.health());
    const quick = await a.api('GET', '/api/projects');
    check('пока связи нет, отказ мгновенный', quick.status === 503 && quick.ms < 500, quick.ms);
    check('сосед при этом работает', (await b.api('GET', '/api/projects')).status === 200);
    await b.api('POST', `${board}/action`, { action: { kind: 'draft', ids: [shared] }, op: 'live-probe-2' });
    wire.restore();
    const back = await until(async () => (await a.health()).ok, 15_000);
    check('связь вернулась без перезапуска', !!back, a.log.slice(-400));
    check('сеанс человека пережил обрыв', (await a.api('GET', '/api/projects')).status === 200);
    check('пропущенное за время обрыва событие догнало', !!await until(async () => own.got.find(([e, p]) => e === 'tags:changed' && p?.by === 'live-probe-2'), 8000));
    ear.socket.close(); own.socket.close();

    await a.stop(); await a.start();
    const again = await until(async () => (await a.health()).ok, 20_000);
    check('после перезапуска адрес вспомнился сам', !!again, a.log.slice(-400));
    check('пароль базы не попал в журналы', !a.log.includes(decodeURIComponent(target.password) + '@') && !b.log.includes(decodeURIComponent(target.password) + '@'));

    const moved = await b.choose(other.url, { remember: false });
    check('смена базы на ходу', moved.status === 200 && moved.json.needsSetup === true && moved.json.saved === false, moved.text);
    check('сеанс прежней базы в новой не действует', (await b.api('GET', '/api/projects')).status === 401);
    await b.stop(); await b.start();
    check('«не запоминать»: после перезапуска адрес спросят снова', (await b.health()).database.state === 'not_configured');
  } catch (error: any) {
    failed++; console.error('  ✗ сценарий прерван:', error?.stack || error, '\n--- А:', a.log.slice(-1500), '\n--- Б:', b.log.slice(-1500));
  } finally {
    await Promise.all([a.stop(), b.stop()]);
    wire.close();
    await base.drop(); await other.drop();
    for (const c of [a, b]) fs.rmSync(c.dir, { recursive: true, force: true });
  }
}

(async () => {
  if (skipWithoutMysql()) return;
  for (const server of fixtureServers()) await scenario(server);
  console.log(`Проверок: ${total}, провалено: ${failed}`);
  process.exit(failed ? 1 : 0);
})();
