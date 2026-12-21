import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { encodeActor, type DomainEvent, type EventEnvelope } from '@veza/core';
import { createServiceKeyStore, IdempotencyCache, requireService } from './service/keys';
import { createServiceClient, PeerHealthMonitor } from './service/client';
import { ServiceOutbox } from './service/outbox';
import { ServiceInbox } from './service/inbox';

function readJsonBody(req: IncomingMessage): Promise<any> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      try {
        resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {});
      } catch (e) {
        reject(e);
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

function listenOnFreePort(server: Server): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') return reject(new Error('Нет порта'));
      resolve(addr.port);
    });
  });
}

function closeServer(server: Server): Promise<void> {
  return new Promise((resolve) => server.close(() => resolve()));
}

function makeEvent(projectId: string, type: DomainEvent['type'] = 'request.submitted'): DomainEvent {
  return {
    type,
    actor: { id: 'u-1', role: 'designer' },
    at: '2026-11-27T10:00:00.000Z',
    projectId,
    subject: { kind: 'request', id: 'req_1' },
    visibility: 'all',
  };
}

test('R01: отказы по ключу, адресу и x-act-as; ротация previous/previousUntil; идемпотентность и повторы', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lkout-svc-'));
  const keysFile = path.join(dir, 'service-keys.json');
  const currentKey = 'cur_key_0123456789abcdef0123456789abcdef';
  const prevKey = 'prev_key_0123456789abcdef0123456789abcde';
  const untilIso = '2026-11-27T12:00:00.000Z';
  fs.writeFileSync(
    keysFile,
    JSON.stringify({
      lkoutToLkin: { current: currentKey, previous: prevKey, previousUntil: untilIso },
      lkinToLkout: { current: 'other_dir_key_0123456789abcdef0123456789' },
    }),
    'utf8',
  );

  const keyStore = createServiceKeyStore(dir, keysFile);
  const idem = new IdempotencyCache();
  let peersEnv: string | undefined = undefined;
  let nowOverride: number | undefined = Date.parse('2026-11-27T11:00:00.000Z');
  let counter = 0;
  let flakyFailures = 2;
  const seenReqIds: string[] = [];

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (url.pathname === '/api/service/health') {
      sendJson(res, 200, { ok: true, version: 'test-1' });
      return;
    }
    if (url.pathname === '/api/service/flaky') {
      const verified = requireService('lkout_to_lkin', keyStore, req, res, { peersEnv, nowMs: nowOverride });
      if (!verified) return;
      seenReqIds.push(verified.requestId);
      if (flakyFailures > 0) {
        flakyFailures--;
        sendJson(res, 503, { ok: false, code: 'TEMP', message: 'Временно недоступно' });
        return;
      }
      sendJson(res, 200, { ok: true, recovered: true });
      return;
    }
    const verified = requireService('lkout_to_lkin', keyStore, req, res, { peersEnv, nowMs: nowOverride });
    if (!verified) return;
    const cacheKey = verified.requestId ? `${req.method}:${url.pathname}:${verified.requestId}` : '';
    if (cacheKey) {
      const cached = idem.get(cacheKey);
      if (cached) {
        sendJson(res, cached.status, cached.body);
        return;
      }
    }
    counter += 1;
    const body = { ok: true, count: counter, actor: verified.actor };
    if (cacheKey) idem.set(cacheKey, 200, body);
    sendJson(res, 200, body);
  });

  const port = await listenOnFreePort(server);
  const base = `http://127.0.0.1:${port}`;
  const actor = { kind: 'designer', userId: 'u-1', orgId: 'org-1' } as const;

  try {
    // 1. Health без ключа
    const health = await fetch(`${base}/api/service/health`);
    assert.equal(health.status, 200);
    const healthText = await health.text();
    assert.equal(healthText.includes(currentKey), false);
    assert.equal(healthText.includes(prevKey), false);

    // 2. Без ключа -> 401 SERVICE_KEY
    const noKey = await fetch(`${base}/api/service/ping`, {
      method: 'POST',
      headers: { 'x-act-as': encodeActor(actor) },
    });
    assert.equal(noKey.status, 401);
    assert.equal((await noKey.json()).code, 'SERVICE_KEY');

    // 3. Чужой ключ -> 401 SERVICE_KEY
    const badKey = await fetch(`${base}/api/service/ping`, {
      method: 'POST',
      headers: { 'x-service-key': 'wrong_key', 'x-act-as': encodeActor(actor) },
    });
    assert.equal(badKey.status, 401);
    assert.equal((await badKey.json()).code, 'SERVICE_KEY');

    // 4. Чужой адрес -> 403 SERVICE_PEER
    peersEnv = '10.20.30.40/32';
    const badPeer = await fetch(`${base}/api/service/ping`, {
      method: 'POST',
      headers: { 'x-service-key': currentKey, 'x-act-as': encodeActor(actor) },
    });
    assert.equal(badPeer.status, 403);
    assert.equal((await badPeer.json()).code, 'SERVICE_PEER');
    peersEnv = undefined;

    // 5. Битый x-act-as -> 400 ACTOR
    const badActor = await fetch(`${base}/api/service/ping`, {
      method: 'POST',
      headers: { 'x-service-key': currentKey, 'x-act-as': 'broken!!!' },
    });
    assert.equal(badActor.status, 400);
    assert.equal((await badActor.json()).code, 'ACTOR');

    // 6. Ротация ключа: previous работает до previousUntil и не работает после
    const prevOk = await fetch(`${base}/api/service/ping`, {
      method: 'POST',
      headers: { 'x-service-key': prevKey, 'x-act-as': encodeActor(actor), 'x-request-id': 'req-prev-1' },
    });
    assert.equal(prevOk.status, 200);
    nowOverride = Date.parse('2026-11-27T12:00:01.000Z');
    const prevExpired = await fetch(`${base}/api/service/ping`, {
      method: 'POST',
      headers: { 'x-service-key': prevKey, 'x-act-as': encodeActor(actor), 'x-request-id': 'req-prev-2' },
    });
    assert.equal(prevExpired.status, 401);
    assert.equal((await prevExpired.json()).code, 'SERVICE_KEY');

    // 7. Идемпотентность по x-request-id
    const client = createServiceClient(base, 'lkout_to_lkin', keyStore);
    const r1 = await client.serviceCall<{ ok: boolean; count: number }>('/api/service/ping', {}, actor, {
      requestId: 'idem-fixed-1',
    });
    const r2 = await client.serviceCall<{ ok: boolean; count: number }>('/api/service/ping', {}, actor, {
      requestId: 'idem-fixed-1',
    });
    assert.equal(r1.status, 200);
    assert.equal(r2.status, 200);
    assert.equal(r1.data.count, r2.data.count);

    // 8. Повтор при 503 с одинаковым x-request-id во всех попытках
    const flaky = await client.serviceCall<{ ok: boolean; recovered: boolean }>('/api/service/flaky', {}, actor, {
      retryDelaysMs: [10, 10, 10],
    });
    assert.equal(flaky.status, 200);
    assert.equal(flaky.data.recovered, true);
    assert.equal(seenReqIds.length, 3);
    assert.equal(new Set(seenReqIds).size, 1);

    // 9. Монитор доступности peerOnline
    const monitor = new PeerHealthMonitor(base);
    const st = await monitor.checkOnce();
    assert.equal(st.peerOnline, true);
    assert.equal(st.peerVersion, 'test-1');
  } finally {
    await closeServer(server);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('R01: доставка после выключения получателя ровно один раз и порядок событий одного проекта', async () => {
  const senderDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lkout-sender-'));
  const receiverDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lkout-receiver-'));
  const sharedKeysFile = path.join(senderDir, 'service-keys.json');
  const senderKeys = createServiceKeyStore(senderDir, sharedKeysFile);
  const receiverKeys = createServiceKeyStore(receiverDir, sharedKeysFile);

  const applied: Array<{ projectId: string; seq?: number; id: string }> = [];
  const inbox = new ServiceInbox({
    dataDir: receiverDir,
    holdMs: 80,
    onEvent(env) {
      applied.push({ projectId: env.event.projectId, seq: env.seq, id: env.id });
    },
  });

  function buildReceiver(): Server {
    return createServer(async (req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      if (url.pathname === '/api/service/events' && req.method === 'POST') {
        const verified = requireService('lkout_to_lkin', receiverKeys, req, res);
        if (!verified) return;
        const body = (await readJsonBody(req)) as { events: EventEnvelope[] };
        const acceptedIds = await inbox.receive(body.events, verified.actor);
        sendJson(res, 200, { ok: true, acceptedIds });
        return;
      }
      sendJson(res, 404, { ok: false, code: 'NOT_FOUND', message: 'Не найдено' });
    });
  }

  // Сначала узнаём свободный порт и сразу закрываем сервер (получатель выключен).
  const probe = buildReceiver();
  const port = await listenOnFreePort(probe);
  await closeServer(probe);

  const base = `http://127.0.0.1:${port}`;
  const client = createServiceClient(base, 'lkout_to_lkin', senderKeys);
  const outbox = new ServiceOutbox({
    source: 'lkout',
    dataDir: senderDir,
    client,
    retryDelayMs: () => 5,
  });

  try {
    const rec = outbox.enqueue(makeEvent('prj_1', 'request.submitted'), 1_000);
    assert.ok(rec);
    // Получатель выключен — попытка не проходит, событие остаётся в очереди.
    const failedRun = await outbox.flush(1_000);
    assert.equal(failedRun.delivered, 0);
    assert.equal(outbox.pendingCount(), 1);

    // Включаем получателя на том же порту и повторяем отправку.
    const receiver = buildReceiver();
    await new Promise<void>((resolve, reject) => {
      receiver.once('error', reject);
      receiver.listen(port, '127.0.0.1', () => resolve());
    });

    try {
      const okRun = await outbox.flush(1_020);
      assert.equal(okRun.delivered, 1);
      assert.equal(outbox.pendingCount(), 0);
      assert.equal(applied.length, 1);
      assert.equal(applied[0].id, rec.id);

      // Повторная отправка того же события не обрабатывается второй раз.
      const dup = await client.serviceCall<{ ok: boolean; acceptedIds: string[] }>(
        '/api/service/events',
        { events: [rec.event] },
        { kind: 'system' },
      );
      assert.equal(dup.status, 200);
      assert.deepEqual(dup.data.acceptedIds, [rec.id]);
      assert.equal(applied.length, 1);

      // Порядок в рамках проекта prj_2: сначала приходит seq=2, затем seq=1 -> применяются [1, 2].
      const e1: EventEnvelope = { id: 'evt_ord_1', source: 'lkout', event: makeEvent('prj_2', 'request.submitted'), seq: 1 };
      const e2: EventEnvelope = { id: 'evt_ord_2', source: 'lkout', event: makeEvent('prj_2', 'request.accepted'), seq: 2 };
      await client.serviceCall('/api/service/events', { events: [e2] }, { kind: 'system' });
      assert.equal(applied.filter((x) => x.projectId === 'prj_2').length, 0);
      await client.serviceCall('/api/service/events', { events: [e1] }, { kind: 'system' });
      assert.deepEqual(
        applied.filter((x) => x.projectId === 'prj_2').map((x) => x.seq),
        [1, 2],
      );

      // Если предшественник так и не пришёл, событие применяется после истечения окна ожидания.
      const e4: EventEnvelope = { id: 'evt_ord_4', source: 'lkout', event: makeEvent('prj_2', 'request.closed'), seq: 4 };
      await client.serviceCall('/api/service/events', { events: [e4] }, { kind: 'system' });
      assert.equal(applied.some((x) => x.id === 'evt_ord_4'), false);
      await new Promise((r) => setTimeout(r, 120));
      await inbox.drainExpired(Date.now());
      assert.equal(applied.some((x) => x.id === 'evt_ord_4'), true);
    } finally {
      await closeServer(receiver);
    }
  } finally {
    outbox.stop();
    inbox.stop();
    fs.rmSync(senderDir, { recursive: true, force: true });
    fs.rmSync(receiverDir, { recursive: true, force: true });
  }
});
