/**
 * «Ошибки» на двух компьютерах с одной базой: запись со своего сервера видна у соседа,
 * обрыв связи и убитая программа ничего не теряют, пароля базы в записях нет.
 *
 * Запуск: LKIN_TEST_MYSQL="mysql://…@127.0.0.1:3401" npx tsx scripts/test-errors-live.ts
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { io as connectSocket } from 'socket.io-client';
import { fixtureServers, makeFixture, skipWithoutMysql } from './mysqlFixture';

let failed = 0; let total = 0;
const check = (name: string, ok: boolean, got?: unknown) => { total++; if (!ok) { failed++; console.error(`  ✗ ${name}${got === undefined ? '' : ` — ${JSON.stringify(got, (_k, v) => (typeof v === 'bigint' ? Number(v) : v))?.slice(0, 700)}`}`); } };
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async <T>(probe: () => Promise<T | false | null | undefined>, ms = 15_000): Promise<T | null> => { const end = Date.now() + ms; for (;;) { const got = await probe().catch(() => null); if (got) return got as T; if (Date.now() > end) return null; await wait(200); } };
const freePort = () => new Promise<number>((resolve) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address() as net.AddressInfo; s.close(() => resolve(port)); }); });

async function cable(target: number) {
  const open = new Set<net.Socket>(); let cut = false;
  const server = net.createServer((a) => {
    if (cut) { a.destroy(); return; }
    const b = net.connect(target, '127.0.0.1');
    for (const s of [a, b]) { open.add(s); s.on('error', () => {}); s.on('close', () => { open.delete(s); a.destroy(); b.destroy(); }); }
    a.pipe(b); b.pipe(a);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return { port: (server.address() as net.AddressInfo).port, cut: () => { cut = true; for (const s of open) s.destroy(); }, restore: () => { cut = false; }, close: () => { for (const s of open) s.destroy(); server.close(); } };
}

class Computer {
  child!: ChildProcess; port = 0; token = ''; log = '';
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lkin-errors-live-'));
  async start(url: string) {
    this.port = await freePort();
    const env: NodeJS.ProcessEnv = { ...process.env, LKIN_DB: 'mysql', DATABASE_URL: url, LKIN_DATA_DIR: this.dir, PORT: String(this.port), FLUX_LISTEN_HOST: '127.0.0.1', FLUX_API_ONLY: '1', LKOUT_URL: 'http://127.0.0.1:9', LKIN_TEST_PROFILES: '0' };
    delete env.LKIN_DATABASE_URL; delete env.LKIN_SETTINGS_ID;
    this.child = spawn(process.execPath, ['--import', 'tsx', 'server.ts'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    for (const s of [this.child.stdout!, this.child.stderr!]) s.on('data', (d) => { this.log += d; });
    return until(async () => { const h: any = await (await fetch(`http://127.0.0.1:${this.port}/api/health`)).json(); return h?.ok !== false && h; }, 60_000);
  }
  async kill() { const gone = new Promise((r) => this.child.once('exit', r)); this.child.kill('SIGKILL'); await gone; }
  async api(method: string, url: string, body?: unknown, headers: Record<string, string> = {}) {
    const res = await fetch(`http://127.0.0.1:${this.port}${url}`, { method, headers: { 'Content-Type': 'application/json', ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}), ...headers }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(60_000) });
    const text = await res.text(); let json: any = null; try { json = JSON.parse(text); } catch { /* не JSON */ }
    return { status: res.status, json, text };
  }
}
const from = (s: string, w: string, a: string) => ({ 'X-LK-From': encodeURIComponent(JSON.stringify({ s, w, a, t: 200 })) });
const entry = (over: object) => ({ id: randomUUID(), at: new Date().toISOString(), kind: 'bug', level: 'error', section: 'equipment', title: 'Проба', details: { message: 'Проба', stack: 'Error\n    at saveUnit (Equipment.js:1:2)' }, ...over });

async function scenario(server: string) {
  const base = await makeFixture(server);
  const wire = await cable(Number(new URL(base.url).port));
  const viaWire = new URL(base.url); viaWire.port = String(wire.port);
  const secret = decodeURIComponent(new URL(base.url).password);
  const a = new Computer(); const b = new Computer();
  try {
    check('два сервера поднялись', !!(await a.start(viaWire.toString())) && !!(await b.start(base.url)), a.log.slice(-600) + b.log.slice(-600));
    const code = await until(async () => fs.readFileSync(path.join(a.dir, 'owner-setup-code.txt'), 'utf8').trim(), 20_000);
    const owner = await a.api('POST', '/api/owner/setup', { code, symbol: 'boss', name: 'Владелец', password: 'Proverka-2026!' });
    a.token = owner.json?.token || '';
    b.token = (await b.api('POST', '/api/login', { symbol: 'boss', password: 'Proverka-2026!' })).json?.token || '';
    check('вошли на обоих', !!a.token && !!b.token, owner.text);
    const heard: string[] = [];
    const socket = connectSocket(`http://127.0.0.1:${b.port}`, { auth: { token: b.token }, transports: ['websocket'] });
    socket.onAny((name) => heard.push(name));

    // Отказ с путём: из окна, через сервер, до ответа
    const bad = await a.api('POST', '/api/projects', { name: '' }, from('projects', 'Проекты', 'Нажал «Создать»'));
    const refused = await until(async () => (await b.api('GET', '/api/errors/logs?kind=refusal')).json?.logs?.find((l: any) => l.route.includes('/api/projects')));
    check('отказ на первом компьютере виден на втором', bad.status >= 400 && refused?.section === 'projects' && refused.userName === 'Владелец', [bad.text, refused]);
    const full = refused && (await b.api('GET', `/api/errors/logs/${refused.id}`)).json?.log;
    check('видно окно, нажатие, запрос и ответ', full?.details?.from?.action === 'Нажал «Создать»' && full.details.request && full.details.steps?.length >= 1, full);

    const made = await a.api('POST', '/api/projects', { name: 'Объект', code: 'P1' }, from('projects', 'Проекты', 'Нажал «Создать»'));
    const action = made.status < 300 && await until(async () => (await b.api('GET', '/api/errors/logs?kind=action&section=projects')).json?.logs?.[0]);
    const steps = action ? (await b.api('GET', `/api/errors/logs/${(action as any).id}`)).json?.log?.details?.steps : [];
    check('у действия записаны обращения к базе со временем', steps?.some((s: any) => s.what === 'db' && /project/i.test(s.text)), steps);

    // Сбой окна с двух компьютеров — одна строка
    const same = entry({});
    await Promise.all([a.api('POST', '/api/errors/report', { entries: [same, same] }), b.api('POST', '/api/errors/report', { entries: [entry({})] })]);
    const group = await until(async () => (await a.api('GET', '/api/errors/groups?section=equipment')).json?.groups?.find((g: any) => g.count === 2));
    check('одинаковый сбой с двух компьютеров — одна строка, повтор пачки не удвоен', !!group, (await a.api('GET', '/api/errors/groups?section=equipment')).json);
    check('соседнее окно узнаёт сразу', !!(await until(async () => heard.includes('errors:changed'))), heard);
    check('администратор получил уведомление', !!(await until(async () => Number((await base.exec("SELECT COUNT(*) n FROM Notification WHERE category='ОШИБКИ'"))[0].n) > 0)));
    const gid = (group as any)?.id;
    await b.api('POST', `/api/errors/groups/${gid}`, { status: 'done', comment: 'исправил' });
    check('исправленная ушла из открытых', !(await a.api('GET', '/api/errors/groups?section=equipment')).json.groups.some((g: any) => g.id === gid));
    await wait(1100);
    await a.api('POST', '/api/errors/report', { entries: [entry({ at: new Date().toISOString() })] });
    check('повторилась — снова новая, заметка цела', !!(await until(async () => { const g = (await b.api('GET', `/api/errors/groups/${gid}`)).json?.group; return g?.status === 'new' && g.comment === 'исправил' && g.count === 3; })));

    // Обрыв связи: запись ждёт на диске и доезжает даже после убитой программы
    wire.cut();
    await a.api('GET', '/api/projects', undefined, from('projects', 'Проекты', 'Открыл список')).catch(() => null);
    await wait(1200);
    const waiting = fs.readdirSync(path.join(a.dir, 'logs/errors-queue')).map((f) => fs.readFileSync(path.join(a.dir, 'logs/errors-queue', f), 'utf8')).join('');
    check('без базы сбой лежит на диске', /"kind":"bug"/.test(waiting), waiting.slice(-300));
    check('пароля и адреса базы на диске нет', !waiting.includes(secret));
    await a.kill();
    wire.restore();
    check('сервер поднялся заново', !!(await a.start(viaWire.toString())));
    const late = await until(async () => (await b.api('GET', '/api/errors/groups?kind=bug&section=projects')).json?.groups?.[0], 30_000);
    check('сбой времени обрыва дошёл после перезапуска', !!late, (await b.api('GET', '/api/errors/logs?kind=bug')).json?.logs?.map((l: any) => [l.section, l.title]));

    const everything = JSON.stringify(await base.exec('SELECT * FROM ProgramLog')) + JSON.stringify(await base.exec('SELECT * FROM ProgramError'));
    check('в базе нет паролей и ключей', !everything.includes(secret) && !everything.includes('Proverka-2026') && !everything.includes(a.token) && !everything.includes(b.token) && !everything.includes(String(code)));
    const s = await b.api('PUT', '/api/errors/settings', { settings: { everything: false, keep: { actions: 2, slow: 5, problems: 10 } } });
    check('сроки хранения сохраняются', s.json?.settings?.keep?.problems === 10 && (await a.api('GET', '/api/errors/settings')).status !== 500, s.text);
    socket.close();
    if (process.env.SHOW) console.log((await base.exec('SELECT kind, section, title, route, durationMs ms FROM ProgramLog ORDER BY at')).map((r: any) => Object.values(r).join(' | ')).join('\n'));
  } finally {
    a.child?.kill('SIGKILL'); b.child?.kill('SIGKILL'); wire.close(); await wait(300); await base.drop();
    for (const pc of [a, b]) fs.rmSync(pc.dir, { recursive: true, force: true });
  }
}

async function main() {
  if (skipWithoutMysql()) return;
  for (const server of fixtureServers()) await scenario(server);
  console.log(failed ? `Ошибок: ${failed} из ${total}` : `Все проверки пройдены: ${total}`);
  process.exit(failed ? 1 : 0);
}
void main();
