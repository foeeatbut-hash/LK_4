import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { spawn, type ChildProcess } from 'node:child_process';
import WebSocket from 'ws';
import { io as ioClient, type Socket } from 'socket.io-client';
import { parseBridgeMessage, formatE3Header } from '../e3/protocol.js';

const Database = createRequire(import.meta.url)('better-sqlite3');
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
let ok = 0;
const check = (label: string, cond: unknown, detail?: unknown) => {
  assert.ok(cond, `${label}${detail === undefined ? '' : `: ${JSON.stringify(detail)}`}`);
  ok++;
  console.log(`  ✓ ${label}`);
};

async function freePort(): Promise<number> {
  const s = net.createServer();
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  const port = (s.address() as net.AddressInfo).port;
  await new Promise<void>((r) => s.close(() => r()));
  return port;
}

async function connectBridge(wsBase: string, token: string, ip: string, machine: string) {
  const ws = new WebSocket(`${wsBase}/api/e3/bridge`, { headers: { Authorization: `Bridge ${token}`, 'X-Forwarded-For': ip } });
  const received: any[] = [];
  const closed = new Promise<number>((r) => ws.once('close', (code) => r(code)));
  await new Promise<void>((r, j) => { ws.once('open', () => r()); ws.once('error', j); });
  ws.on('message', (d) => { try { received.push(JSON.parse(d.toString('utf8'))); } catch {} });
  const send = (obj: unknown) => ws.send(JSON.stringify(obj));
  send({ t: 'hello', bridgeVersion: '0.1', machine, user: 'u1', e3: { instances: [{ version: '2023', project: 'П1', sheet: '12' }] } });
  await wait(80);
  return { ws, received, closed, send };
}

function waitEvt(sock: Socket, ev: string, pred: (p: any) => boolean, ms = 4000): Promise<any> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => { sock.off(ev, fn); reject(new Error(`Таймаут ${ev}`)); }, ms);
    const fn = (p: any) => { if (!pred(p)) return; clearTimeout(t); sock.off(ev, fn); resolve(p); };
    sock.on(ev, fn);
  });
}

async function main() {
  check('протокол и шапка', parseBridgeMessage('bad') === null && formatE3Header(null).kind === 'no-bridge');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lkin-r23-'));
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const wsBase = `ws://127.0.0.1:${port}`;
  let child: ChildProcess | null = null;
  let s1: Socket | null = null;
  let s2: Socket | null = null;

  try {
    child = spawn(process.execPath, ['--import', 'tsx', 'server.ts'], {
      env: { ...process.env, LKIN_DATA_DIR: dir, PORT: String(port), DATABASE_URL: '', FLUX_LISTEN_HOST: '127.0.0.1', FLUX_API_ONLY: '1' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const until = Date.now() + 60_000;
    for (;;) {
      if (child.exitCode !== null) throw new Error(`Сервер упал (${child.exitCode})`);
      try { if ((await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(1000) })).ok) break; } catch {}
      if (Date.now() > until) throw new Error('Сервер не поднялся');
      await wait(200);
    }

    const db = new Database(path.join(dir, 'database.sqlite'));
    const pass = 'r23-pass-1';
    const salt = crypto.randomBytes(16);
    const hash = `scrypt$${salt.toString('hex')}$${crypto.scryptSync(pass, salt, 64).toString('hex')}`;
    const ins = db.prepare('INSERT INTO "User" (id, symbol, name, password, role, permissions) VALUES (?, ?, ?, ?, ?, ?)');
    ins.run('u1', 'u1', 'Иванов', hash, 'ENGINEER_VENT', '{}');
    ins.run('u2', 'u2', 'Петров', hash, 'ENGINEER_VENT', '{}');
    db.close();

    const api = async (tok: string | null, method: string, url: string, body?: unknown, ip?: string) => {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (tok) headers.Authorization = `Bearer ${tok}`;
      if (ip) headers['X-Forwarded-For'] = ip;
      const r = await fetch(`${base}${url}`, { method, headers, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
      return { status: r.status, json: await r.json().catch(() => ({})) };
    };
    const t1 = (await api(null, 'POST', '/api/login', { symbol: 'u1', password: pass })).json.token as string;
    const t2 = (await api(null, 'POST', '/api/login', { symbol: 'u2', password: pass })).json.token as string;

    s1 = ioClient(base, { auth: { token: t1 }, transports: ['websocket'] });
    s2 = ioClient(base, { auth: { token: t2 }, transports: ['websocket'] });
    await Promise.all([new Promise<void>((r) => s1!.once('connect', () => r())), new Promise<void>((r) => s2!.once('connect', () => r()))]);

    const c1 = (await api(t1, 'POST', '/api/e3/pair-code', {})).json.code;
    const p1 = (await api(null, 'POST', '/api/e3/pair', { code: c1, machine: 'ПК-123' })).json;
    check('токен 32 байта и одноразовый код', /^[0-9a-f]{64}$/.test(p1.token) && (await api(null, 'POST', '/api/e3/pair', { code: c1, machine: 'ПК-123' })).status === 400);

    const t0 = Date.now();
    const b1 = await connectBridge(wsBase, p1.token, '10.0.0.11', 'ПК-123');
    b1.ws.on('message', (d) => {
      const m = JSON.parse(d.toString('utf8'));
      if (m.t === 'cmd' && m.name === 'status') b1.send({ t: 'result', id: m.id, ok: true, data: { instances: [{ version: '2023', project: 'П1', sheet: '12' }] } });
    });
    const st = await api(t1, 'POST', '/api/e3/cmd', { name: 'status' }, '10.0.0.11');
    const stRes = await waitEvt(s1, 'e3:result', (p) => p.id === st.json.id);
    check('hello + status <= 2s', stRes.ok === true && Date.now() - t0 <= 2000, stRes);

    const alien = await api(t2, 'POST', '/api/e3/cmd', { name: 'status', machine: 'ПК-123' }, '10.0.0.11');
    check('чужой мост недоступен', alien.status === 503 && alien.json.code === 'NO_BRIDGE');

    const c2 = (await api(t1, 'POST', '/api/e3/pair-code', {})).json.code;
    const p2 = (await api(null, 'POST', '/api/e3/pair', { code: c2, machine: 'ПК-456' })).json;
    const b2 = await connectBridge(wsBase, p2.token, '10.0.0.22', 'ПК-456');
    b2.ws.on('message', (d) => {
      const m = JSON.parse(d.toString('utf8'));
      if (m.t === 'cmd' && m.name === 'status') b2.send({ t: 'result', id: m.id, ok: true, data: { instances: [{ version: '2024' }] } });
    });
    const byIp = await api(t1, 'POST', '/api/e3/cmd', { name: 'status' }, '10.0.0.22');
    check('выбор моста по IP', byIp.status === 200 && byIp.json.machine === 'ПК-456');
    await waitEvt(s1, 'e3:result', (p) => p.id === byIp.json.id);
    const amb = await api(t1, 'POST', '/api/e3/cmd', { name: 'status' }, '10.0.0.99');
    check('CHOOSE_MACHINE', amb.status === 409 && amb.json.code === 'CHOOSE_MACHINE');

    const ids: string[] = [];
    for (let i = 0; i < 6; i++) ids.push((await api(t1, 'POST', '/api/e3/cmd', { name: 'listParts', machine: 'ПК-456', timeoutMs: 1200 })).json.id);
    check('QUEUE_FULL', (await api(t1, 'POST', '/api/e3/cmd', { name: 'listParts', machine: 'ПК-456' })).json.code === 'QUEUE_FULL');
    const cWait = waitEvt(s1, 'e3:result', (p) => p.id === ids[5]);
    await api(t1, 'POST', `/api/e3/cmd/${ids[5]}/cancel`, {});
    check('отмена команды из очереди', (await cWait).code === 'CANCELLED');

    const rev = await api(t1, 'DELETE', `/api/e3/bridges/${p1.tokenId}`);
    check('отзыв токена закрывает WS', rev.status === 200 && (await b1.closed) === 4003);
    b2.ws.close();
    console.log(`TEST_E3_BRIDGE_ALL_PASSED (${ok} checks)`);
  } finally {
    s1?.close(); s2?.close();
    if (child && child.exitCode === null) child.kill();
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
