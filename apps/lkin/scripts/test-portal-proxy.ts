import assert from 'node:assert/strict';
import express, { type Request } from 'express';
import { createServer, type Server } from 'node:http';
import { Server as SocketIOServer } from 'socket.io';
import { io as createSocketClient, type Socket as ClientSocket } from 'socket.io-client';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { decodeActor, encodeActor, type ActorRef, type EventEnvelope } from '@veza/core';
import { registerServiceRoutes } from '../server/service/routes';
import { createPortalClient } from '../server/portal/client';
import { registerPortalRoutes } from '../server/portal/routes';
import { createPortalEventDispatcher, type PortalChangedPayload } from '../server/portal/events';
import type { PermEntryLike, PortalUserLike } from '../server/portal/permissions';

function listen(server: Server): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') return reject(new Error('Нет порта'));
      resolve(addr.port);
    });
  });
}

function close(server: Server): Promise<void> {
  return new Promise((resolve) => server.close(() => resolve()));
}

async function main(): Promise<void> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lkin-r06-'));
  const keysFile = path.join(dir, 'service-keys.json');
  const lkoutToLkinKey = 'k_out_to_in_0123456789abcdef0123456789abcd';
  const lkinToLkoutKey = 'k_in_to_out_0123456789abcdef0123456789abcd';
  fs.writeFileSync(
    keysFile,
    JSON.stringify({ lkoutToLkin: { current: lkoutToLkinKey }, lkinToLkout: { current: lkinToLkoutKey } }),
    'utf8',
  );
  process.env.SERVICE_KEYS_FILE = keysFile;

  const upstreamCalls: Array<{ method: string; url: string; actor: ActorRef | null; body: unknown }> = [];
  const fakeLkout = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      const body = raw ? JSON.parse(raw) : undefined;
      if (req.url === '/api/service/health') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: true, version: 'fake-lkout' }));
        return;
      }
      assert.equal(req.headers['x-service-key'], lkinToLkoutKey);
      const actor = decodeActor(String(req.headers['x-act-as'] || ''));
      upstreamCalls.push({ method: req.method || 'GET', url: req.url || '', actor, body });

      if (req.url === '/api/staff/requests/req-conflict/accept') {
        res.writeHead(409, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: false, code: 'TRANSITION', message: 'Переход недопустим' }));
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, url: req.url, actor, body }));
    });
  });
  const lkoutPort = await listen(fakeLkout);
  const lkoutUrl = `http://127.0.0.1:${lkoutPort}`;

  const users: Record<string, { user: PortalUserLike; perms: Record<string, PermEntryLike> }> = {
    'u-none': { user: { id: 'u-none', name: 'Без Прав', role: 'USER', isActive: true }, perms: {} },
    'u-eng': {
      user: { id: 'u-eng', name: 'Иванов И.И.', role: 'USER', isActive: true },
      perms: { 'requests.view': { enabled: true }, 'requests.work': { enabled: true } },
    },
    'u-coord': {
      user: { id: 'u-coord', name: 'Петров П.П.', role: 'USER', isActive: true },
      perms: { 'requests.view': { enabled: true }, 'requests.work': { enabled: true }, 'requests.coordinate': { enabled: true } },
    },
    'u-admin': {
      user: { id: 'u-admin', name: 'Админ А.А.', role: 'USER', isActive: true },
      perms: { 'designer_portal.settings': { enabled: true }, 'requests.view': { enabled: true } },
    },
  };

  const notifications: Array<{ userId: string; category: string; title: string; route?: string }> = [];
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    const uid = String(req.headers['x-test-user'] || '');
    if (uid && users[uid]) (req as Request & { authUser?: PortalUserLike }).authUser = users[uid].user;
    next();
  });

  const httpServer = createServer(app);
  const io = new SocketIOServer(httpServer, { cors: { origin: true } });
  io.on('connection', (socket) => {
    const uid = String(socket.handshake.auth?.userId || '');
    if (uid) {
      socket.data.userId = uid;
      socket.join(`user:${uid}`);
    }
  });

  const dispatcher = createPortalEventDispatcher({
    io,
    getAuthUser: async (id) => users[id]?.user ?? null,
    effectivePermsOf: async (u) => users[u.id]?.perms ?? {},
    notify: (userId, category, title, _body, route) => {
      notifications.push({ userId, category, title, route });
    },
  });

  const runtime = registerServiceRoutes(app, {
    dataDir: dir,
    appVersion: () => 'lkin-test',
    lkoutUrl,
    onEvent: (env) => dispatcher.handleEvent(env),
    log: () => {},
  });

  const portalClient = createPortalClient({ baseUrl: lkoutUrl, keyStore: runtime.keyStore, retryDelaysMs: [] });
  registerPortalRoutes(app, { client: portalClient, effectivePermsOf: async (u) => users[u.id]?.perms ?? {} });

  const lkinPort = await listen(httpServer);
  const lkinBase = `http://127.0.0.1:${lkinPort}`;
  let sEng: ClientSocket | null = null;
  let sNone: ClientSocket | null = null;

  try {
    // 1. Без requests.view -> 403, LKOUT не вызывается
    const rNoView = await fetch(`${lkinBase}/api/portal/queue`, { headers: { 'x-test-user': 'u-none' } });
    assert.equal(rNoView.status, 403);
    assert.equal((await rNoView.json()).code, 'FORBIDDEN');
    assert.equal(upstreamCalls.length, 0);

    // 2. Инженер не может assign и PUT settings -> 403, LKOUT не вызывается
    const rEngAssign = await fetch(`${lkinBase}/api/portal/requests/req-1/assign`, {
      method: 'POST',
      headers: { 'x-test-user': 'u-eng', 'content-type': 'application/json' },
      body: JSON.stringify({ staffId: 'u-eng', name: 'Иванов И.И.' }),
    });
    assert.equal(rEngAssign.status, 403);
    const rEngSettings = await fetch(`${lkinBase}/api/portal/settings`, {
      method: 'PUT',
      headers: { 'x-test-user': 'u-eng', 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(rEngSettings.status, 403);
    assert.equal(upstreamCalls.length, 0);

    // 3. Проксирование и x-act-as
    const rQueue = await fetch(`${lkinBase}/api/portal/queue?filter=mine`, { headers: { 'x-test-user': 'u-eng' } });
    assert.equal(rQueue.status, 200);
    const qJson = await rQueue.json();
    assert.equal(qJson.url, '/api/staff/queue?filter=mine');
    assert.equal(qJson.actor.kind, 'staff');
    assert.equal(qJson.actor.staffId, 'u-eng');
    assert.equal(qJson.actor.role, 'engineer');

    // 4. Прозрачный проброс 409 TRANSITION
    const rConf = await fetch(`${lkinBase}/api/portal/requests/req-conflict/accept`, {
      method: 'POST',
      headers: { 'x-test-user': 'u-eng', 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(rConf.status, 409);
    assert.equal((await rConf.json()).code, 'TRANSITION');

    // 5. Координатор assign и админ settings
    const rCoordAssign = await fetch(`${lkinBase}/api/portal/requests/req-1/assign`, {
      method: 'POST',
      headers: { 'x-test-user': 'u-coord', 'content-type': 'application/json' },
      body: JSON.stringify({ staffId: 'u-eng', name: 'Иванов И.И.' }),
    });
    assert.equal(rCoordAssign.status, 200);
    assert.equal((await rCoordAssign.json()).actor.role, 'coordinator');

    const rAdmSet = await fetch(`${lkinBase}/api/portal/settings`, {
      method: 'PUT',
      headers: { 'x-test-user': 'u-admin', 'content-type': 'application/json' },
      body: JSON.stringify({ verification: { mode: 'risk' } }),
    });
    assert.equal(rAdmSet.status, 200);
    assert.equal((await rAdmSet.json()).actor.role, 'admin');

    // 6. Сокеты: portal:changed уходит только тем, у кого requests.view
    sEng = createSocketClient(lkinBase, { auth: { userId: 'u-eng' }, transports: ['websocket'] });
    sNone = createSocketClient(lkinBase, { auth: { userId: 'u-none' }, transports: ['websocket'] });
    await Promise.all([
      new Promise<void>((resolve) => sEng!.once('connect', () => resolve())),
      new Promise<void>((resolve) => sNone!.once('connect', () => resolve())),
    ]);
    const engEvents: PortalChangedPayload[] = [];
    const noneEvents: PortalChangedPayload[] = [];
    sEng.on('portal:changed', (p: PortalChangedPayload) => engEvents.push(p));
    sNone.on('portal:changed', (p: PortalChangedPayload) => noneEvents.push(p));

    const env: EventEnvelope = {
      id: 'ev-r06-1',
      source: 'lkout',
      event: {
        at: new Date().toISOString(),
        type: 'request.submitted',
        actor: { id: 'u-des', role: 'designer' },
        projectId: 'p-42',
        subject: { kind: 'request', id: 'req-42' },
        visibility: 'all',
        payload: { assignedTo: 'u-eng' },
      },
    };
    const evRes = await fetch(`${lkinBase}/api/service/events`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-service-key': lkoutToLkinKey,
        'x-act-as': encodeActor({ kind: 'system' }),
        'x-request-id': 'req-ev-1',
      },
      body: JSON.stringify({ events: [env] }),
    });
    assert.equal(evRes.status, 200);
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(engEvents.length, 1);
    assert.equal(engEvents[0].requestId, 'req-42');
    assert.equal(engEvents[0].kind, 'request.submitted');
    assert.equal(noneEvents.length, 0);
    assert.equal(notifications.length, 1);
    assert.equal(notifications[0].userId, 'u-eng');

    // 7. При выключенном LKOUT -> 503 PORTAL_OFFLINE
    await close(fakeLkout);
    const rOff = await fetch(`${lkinBase}/api/portal/queue`, { headers: { 'x-test-user': 'u-eng' } });
    assert.equal(rOff.status, 503);
    assert.equal((await rOff.json()).code, 'PORTAL_OFFLINE');

    console.log('TEST_PORTAL_PROXY_ALL_PASSED');
  } finally {
    sEng?.disconnect();
    sNone?.disconnect();
    await close(httpServer);
    try { await close(fakeLkout); } catch { /* уже закрыт */ }
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
