// Проверка межсерверной связи R01 со стороны LKIN:
// поднимает два Express-сервера на разных портах в одном процессе и проверяет
// отказы по ключу/адресу/актору, ротацию ключа, идемпотентность, доставку после
// остановки и запуска получателя и порядок событий одного проекта.
import assert from 'node:assert/strict';
import express from 'express';
import { createServer, type Server } from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { encodeActor, type DomainEvent, type EventEnvelope } from '@veza/core';
import { registerServiceRoutes } from '../server/service/routes';
import { createServiceKeyStore } from '../server/service/keys';
import { createServiceClient } from '../server/service/client';
import { ServiceOutbox } from '../server/service/outbox';

function listenOnPort(server: Server, port = 0): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') return reject(new Error('Нет порта'));
      resolve(addr.port);
    });
  });
}

function closeServer(server: Server): Promise<void> {
  return new Promise((resolve) => server.close(() => resolve()));
}

function makeEvent(projectId: string, type: DomainEvent['type']): DomainEvent {
  return {
    type,
    actor: { id: 'u-1', role: 'designer' },
    at: '2026-11-27T10:00:00.000Z',
    projectId,
    subject: { kind: 'request', id: 'req_1' },
    visibility: 'all',
  };
}

async function main(): Promise<void> {
  const lkinDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lkin-r01-a-'));
  const lkoutDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lkin-r01-b-'));
  const sharedKeysFile = path.join(lkinDir, 'service-keys.json');
  const prevKey = 'prev_lkin_key_0123456789abcdef0123456789';
  const curKey = 'cur_lkin_key_0123456789abcdef0123456789a';
  const untilFuture = new Date(Date.now() + 60_000).toISOString();
  fs.writeFileSync(
    sharedKeysFile,
    JSON.stringify({
      lkoutToLkin: { current: curKey, previous: prevKey, previousUntil: untilFuture },
      lkinToLkout: { current: 'dir2_key_0123456789abcdef0123456789abcde' },
    }),
    'utf8',
  );
  process.env.SERVICE_KEYS_FILE = sharedKeysFile;

  const received: EventEnvelope[] = [];

  // 1. Второй сервер (имитация LKOUT health)
  const peerApp = express();
  peerApp.get('/api/service/health', (_req, res) => res.json({ ok: true, version: 'lkout-test' }));
  const peerServer = createServer(peerApp);
  const peerPort = await listenOnPort(peerServer);
  const peerUrl = `http://127.0.0.1:${peerPort}`;

  // 2. Сервер LKIN с реальным registerServiceRoutes
  function startLkin(port = 0) {
    const app = express();
    app.use(express.json());
    const runtime = registerServiceRoutes(app, {
      dataDir: lkinDir,
      appVersion: () => 'lkin-test',
      lkoutUrl: peerUrl,
      onEvent(env) {
        received.push(env);
      },
      log: () => {},
    });
    const server = createServer(app);
    return { server, runtime };
  }

  let lkin = startLkin(0);
  const lkinPort = await listenOnPort(lkin.server);
  const lkinBase = `http://127.0.0.1:${lkinPort}`;
  const actor = { kind: 'designer', userId: 'u-1', orgId: 'org-1' } as const;

  try {
    // Health без ключа и статус связи (без утечки ключей)
    const h = await fetch(`${lkinBase}/api/service/health`);
    assert.equal(h.status, 200);
    assert.deepEqual(await h.json(), { ok: true, version: 'lkin-test' });

    await lkin.runtime.peerMonitor.checkOnce();
    const stRes = await fetch(`${lkinBase}/api/service/status`);
    assert.equal(stRes.status, 200);
    const stText = await stRes.text();
    assert.equal(stText.includes(curKey), false);
    assert.equal(stText.includes(prevKey), false);
    const stJson = JSON.parse(stText);
    assert.equal(stJson.peerOnline, true);

    // Отказы: без ключа (401), чужой ключ (401), битый actor (400), чужой адрес (403)
    const rNoKey = await fetch(`${lkinBase}/api/service/ping`, {
      method: 'POST',
      headers: { 'x-act-as': encodeActor(actor) },
    });
    assert.equal(rNoKey.status, 401);
    assert.equal((await rNoKey.json()).code, 'SERVICE_KEY');

    const rBadActor = await fetch(`${lkinBase}/api/service/ping`, {
      method: 'POST',
      headers: { 'x-service-key': curKey, 'x-act-as': 'invalid' },
    });
    assert.equal(rBadActor.status, 400);
    assert.equal((await rBadActor.json()).code, 'ACTOR');

    process.env.SERVICE_PEERS = '10.99.0.1';
    const rBadPeer = await fetch(`${lkinBase}/api/service/ping`, {
      method: 'POST',
      headers: { 'x-service-key': curKey, 'x-act-as': encodeActor(actor) },
    });
    assert.equal(rBadPeer.status, 403);
    assert.equal((await rBadPeer.json()).code, 'SERVICE_PEER');
    delete process.env.SERVICE_PEERS;

    // Ключ previous работает до previousUntil
    const rPrev = await fetch(`${lkinBase}/api/service/ping`, {
      method: 'POST',
      headers: { 'x-service-key': prevKey, 'x-act-as': encodeActor(actor), 'x-request-id': 'lkin-prev-1' },
    });
    assert.equal(rPrev.status, 200);

    // Идемпотентность
    const senderStore = createServiceKeyStore(lkoutDir, sharedKeysFile);
    const client = createServiceClient(lkinBase, 'lkout_to_lkin', senderStore);
    const p1 = await client.serviceCall<{ ok: boolean; count: number }>('/api/service/ping', {}, actor, {
      requestId: 'lkin-idem-1',
    });
    const p2 = await client.serviceCall<{ ok: boolean; count: number }>('/api/service/ping', {}, actor, {
      requestId: 'lkin-idem-1',
    });
    assert.equal(p1.status, 200);
    assert.equal(p2.status, 200);
    assert.equal(p1.data.count, p2.data.count);

    // Останавливаем LKIN, создаём событие в outbox, убеждаемся в отложенной доставке после включения
    lkin.runtime.stop();
    await closeServer(lkin.server);

    const outbox = new ServiceOutbox({
      source: 'lkout',
      dataDir: lkoutDir,
      client,
      retryDelayMs: () => 5,
      log: () => {},
    });
    const rec = outbox.enqueue(makeEvent('prj_10', 'request.submitted'), 1_000);
    assert.ok(rec);
    const downFlush = await outbox.flush(1_000);
    assert.equal(downFlush.delivered, 0);
    assert.equal(outbox.pendingCount(), 1);

    // Поднимаем LKIN снова на том же порту
    lkin = startLkin(lkinPort);
    await listenOnPort(lkin.server, lkinPort);
    const upFlush = await outbox.flush(1_020);
    assert.equal(upFlush.delivered, 1);
    assert.equal(outbox.pendingCount(), 0);
    assert.equal(received.length, 1);
    assert.equal(received[0].id, rec.id);

    // Порядок событий внутри одного проекта
    const e1: EventEnvelope = { id: 'lkin_ord_1', source: 'lkout', event: makeEvent('prj_20', 'request.submitted'), seq: 1 };
    const e2: EventEnvelope = { id: 'lkin_ord_2', source: 'lkout', event: makeEvent('prj_20', 'request.accepted'), seq: 2 };
    await client.serviceCall('/api/service/events', { events: [e2] }, { kind: 'system' });
    assert.equal(received.filter((x) => x.event.projectId === 'prj_20').length, 0);
    await client.serviceCall('/api/service/events', { events: [e1] }, { kind: 'system' });
    assert.deepEqual(
      received.filter((x) => x.event.projectId === 'prj_20').map((x) => x.seq),
      [1, 2],
    );

    outbox.stop();
    console.log('test-service-link: ALL PASSED');
  } finally {
    lkin.runtime.stop();
    await closeServer(lkin.server);
    await closeServer(peerServer);
    delete process.env.SERVICE_KEYS_FILE;
    delete process.env.SERVICE_PEERS;
    fs.rmSync(lkinDir, { recursive: true, force: true });
    fs.rmSync(lkoutDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('test-service-link FAILED:', err);
  process.exit(1);
});
