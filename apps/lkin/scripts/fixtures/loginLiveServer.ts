/**
 * Настоящий server.ts на одноразовой базе для проверок входа.
 *
 * Без настроек — временная SQLite. С LKIN_TEST_MYSQL=mysql://…@127.0.0.1:порт/пустая_база —
 * MySQL: таблицы ставит deploy/mariadb/lk4-new.sql, а сервер ходит к базе через
 * посредника, которого можно «выдернуть» (cutDatabase). Чужой адрес не принимается.
 */
import { fork, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
export const MYSQL = process.env.LKIN_TEST_MYSQL || '';

const freePort = () => new Promise<number>((resolve) => {
  const probe = net.createServer();
  probe.listen(0, '127.0.0.1', () => { const { port } = probe.address() as net.AddressInfo; probe.close(() => resolve(port)); });
});

export interface LiveServer {
  base: string; dir: string; log: () => string;
  query: (sql: string, values?: unknown[]) => Promise<any[]>;
  cutDatabase: () => void; restoreDatabase: () => Promise<void>;
  stop: () => Promise<void>;
}

/** Очищает и заполняет таблицами тестовую базу MySQL: только на этой же машине */
async function prepareMysql(url: URL): Promise<void> {
  if (!['127.0.0.1', 'localhost'].includes(url.hostname) || !/test/i.test(url.pathname)) throw new Error('LKIN_TEST_MYSQL: только 127.0.0.1 и база со словом test в имени');
  const connection = await require('mariadb').createConnection({ host: url.hostname, port: Number(url.port), user: url.username, password: url.password, multipleStatements: true });
  const name = url.pathname.slice(1).replace(/`/g, '');
  await connection.query(`DROP DATABASE IF EXISTS \`${name}\`; CREATE DATABASE \`${name}\` CHARACTER SET utf8mb4; USE \`${name}\`;`);
  await connection.query(fs.readFileSync(path.resolve(__dirname, '../../../../deploy/mariadb/lk4-new.sql'), 'utf8'));
  await connection.end();
}

export async function startServer(options: { workplace?: boolean; ui?: boolean; env?: Record<string, string>; database?: string } = {}): Promise<LiveServer> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lkin-login-'));
  const port = await freePort();
  const env: Record<string, string | undefined> = {
    ...process.env, LKIN_DATA_DIR: dir, HOME: dir, PORT: String(port), FLUX_LISTEN_HOST: '127.0.0.1', DATABASE_URL: '', LKIN_DB: 'sqlite',
    DISABLE_HMR: 'true', ...(options.ui ? {} : { FLUX_API_ONLY: '1' }), ...(options.workplace ? { LKIN_SETTINGS_ID: 'test-workplace' } : {}), ...options.env,
  };
  let proxy: net.Server | null = null; let proxyPort = 0;
  const live = new Set<net.Socket>();
  const target = MYSQL ? new URL(MYSQL) : null;
  if (target && options.database) target.pathname = `/${options.database}`;
  const listen = () => new Promise<void>((resolve) => {
    proxy = net.createServer((client) => {
      const upstream = net.connect(Number(target!.port), target!.hostname);
      for (const socket of [client, upstream]) { live.add(socket); socket.on('close', () => { live.delete(socket); client.destroy(); upstream.destroy(); }); socket.on('error', () => {}); }
      client.pipe(upstream); upstream.pipe(client);
    }).listen(proxyPort, '127.0.0.1', () => { proxyPort = (proxy!.address() as net.AddressInfo).port; resolve(); });
  });
  if (target) {
    await prepareMysql(target);
    await listen();
    const through = new URL(target.href); through.port = String(proxyPort);
    env.LKIN_DB = 'mysql'; env.DATABASE_URL = through.href;
  }
  const child: ChildProcess = fork('server.ts', [], { env: env as any, execArgv: ['--import', 'tsx'], stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  let output = '';
  child.stdout!.on('data', (d) => { output += d; }); child.stderr!.on('data', (d) => { output += d; });
  const base = `http://127.0.0.1:${port}`;
  const stop = async () => {
    if (child.exitCode === null) { const gone = new Promise((r) => child.once('exit', r)); child.kill('SIGKILL'); await gone; }
    proxy?.close(); for (const socket of live) socket.destroy();
    fs.rmSync(dir, { recursive: true, force: true });
  };
  const deadline = Date.now() + 90000;
  for (;;) {
    if (child.exitCode !== null) throw new Error(`Сервер завершился: ${output.slice(-1500)}`);
    // Сервер отвечает раньше, чем готова база: ждём именно её
    try { if ((await (await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(1500) })).json()).database?.state === 'ready') break; } catch { /* поднимается */ }
    if (Date.now() > deadline) { await stop(); throw new Error(`Сервер не поднялся: ${output.slice(-1500)}`); }
    await new Promise((r) => setTimeout(r, 150));
  }
  const query = async (sql: string, values: unknown[] = []) => {
    if (target) {
      const connection = await require('mariadb').createConnection({ host: target.hostname, port: Number(target.port), user: target.username, password: target.password, database: target.pathname.slice(1) });
      try { return await connection.query(sql, values); } finally { await connection.end(); }
    }
    const db = new (require('better-sqlite3'))(path.join(dir, 'database.sqlite'));
    try { const s = db.prepare(sql); return s.reader ? s.all(...values) : [s.run(...values)]; } finally { db.close(); }
  };
  return {
    base, dir, query, stop, log: () => output,
    cutDatabase: () => { proxy?.close(); for (const socket of live) socket.destroy(); },
    restoreDatabase: listen,
  };
}
