import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createServer } from 'node:http';
import type { EventEnvelope } from '@veza/core';
import { CATALOG_SNAPSHOT, PROGRAMS, resultHash, snapshotHash, type CatalogSnapshot } from '@veza/selection';
import { createServiceKeyStore, requireService } from './service/keys';
import { createServiceClient } from './service/client';
import { CatalogSyncService, reconcilePositionWithCatalog, type ReconcilePositionRecord } from './catalogSync';

test('R18: синхронизация по catalog.published, 304 и работа офлайн на последнем снимке', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lkout-cat-'));
  const keyStore = createServiceKeyStore(dir);
  const v2: CatalogSnapshot = { ...CATALOG_SNAPSHOT, edition: 'ред. 27.11.2026 №2', editions: { ...CATALOG_SNAPSHOT.editions, 'air-valve': 'ВЕЗА «Воздушные клапаны», ред. 27.11.2026 №2' } };
  const v2Hash = snapshotHash(v2);
  let lastStatus = 0;

  const lkin = createServer((req, res) => {
    if (!requireService('lkout_to_lkin', keyStore, req, res)) return;
    if (new URL(req.url ?? '/', 'http://127.0.0.1').searchParams.get('have') === v2Hash) {
      lastStatus = 304; res.writeHead(304); res.end(); return;
    }
    lastStatus = 200;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, edition: v2.edition, hash: v2Hash, builtAt: '2026-11-27T10:00:00.000Z', snapshot: v2 }));
  });
  await new Promise<void>((r) => lkin.listen(0, '127.0.0.1', r));
  const port = (lkin.address() as { port: number }).port;

  try {
    const client = createServiceClient(`http://127.0.0.1:${port}`, 'lkout_to_lkin', keyStore);
    const sync = new CatalogSyncService({ dataDir: dir, client, log: () => {} });
    assert.equal(sync.getState().source, 'fallback');

    const env: EventEnvelope = {
      id: 'evt_cat_1', source: 'lkin',
      event: { type: 'catalog.published' as never, actor: { id: 'u1', role: 'coordinator' }, at: '2026-11-27T10:00:00.000Z', projectId: '', subject: { kind: 'project', id: v2Hash }, visibility: 'all', payload: { edition: v2.edition, hash: v2Hash } },
    };
    assert.equal(await sync.handleEvent(env), true);
    assert.equal(sync.getState().hash, v2Hash);
    assert.equal(lastStatus, 200);

    assert.equal(await sync.syncNow(), false);
    assert.equal(lastStatus, 304);

    await new Promise<void>((r) => lkin.close(() => r()));
    const offline = new CatalogSyncService({ dataDir: dir, client, log: () => {} });
    assert.equal(await offline.syncNow(), false);
    assert.equal(offline.getState().hash, v2Hash);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('каталог: LK-in ещё не поднялся — служба повторяет сама, а не ждёт час', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lkout-cat-'));
  let calls = 0;
  const client = { serviceCall: async () => { calls += 1; if (calls < 3) throw new Error('fetch failed'); return { ok: false, status: 304 }; } };
  const sync = new CatalogSyncService({ dataDir: dir, client: client as never, retryMs: 10, log: () => {} });
  try {
    assert.equal(await sync.syncNow(), false);
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(calls, 1, 'разовый вызов без запущенной службы повторов не оставляет');
    sync.start();
    for (let i = 0; i < 100 && calls < 3; i += 1) await new Promise((r) => setTimeout(r, 10));
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(calls, 3, 'после удачного ответа повторы прекращаются');
  } finally {
    sync.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('R18: правила позиций (неотправленная, отправленная, принятая, снята с каталога)', () => {
  const input = { airflowM3h: 5000, pressurePa: 200 };
  const v1 = PROGRAMS['air-valve'].select(input, CATALOG_SNAPSHOT).variants[0]!;
  const h1 = resultHash(input, v1);
  const nextSnap: CatalogSnapshot = { ...CATALOG_SNAPSHOT, edition: 'ред. 27.11.2026 №3', editions: { ...CATALOG_SNAPSHOT.editions, 'air-valve': 'ВЕЗА «Воздушные клапаны», ред. 27.11.2026 №3' } };

  const mk = (id: string, extra?: Partial<ReconcilePositionRecord>): ReconcilePositionRecord => ({
    id, projectId: 'p1', systemTag: 'П1', kind: 'valve', model: v1.designation, series: v1.series, selectionId: v1.modelId,
    params: [], qty: 1, unit: 'шт', supplier: 'ВЕЗА', state: 'selected', catalogVersion: v1.catalogEdition,
    resultHash: h1, programId: 'air-valve', programInput: input, accessories: [], docs: [], ...extra,
  });

  const draft = mk('p-draft');
  reconcilePositionWithCatalog(draft, undefined, nextSnap);
  assert.equal(draft.catalogNotice, 'Каталог обновлён: вариант изменился');
  assert.equal(draft.previousVariantModel, v1.designation);
  assert.notEqual(draft.resultHash, h1);

  const sent = mk('p-sent', { requestId: 'r-1' });
  reconcilePositionWithCatalog(sent, { id: 'r-1', status: 'submitted' }, nextSnap);
  assert.equal(sent.resultHash, h1);
  assert.equal(sent.catalogNotice, 'Есть новая редакция каталога');

  const ok = mk('p-ok', { verification: 'verified', requestId: 'r-2' });
  reconcilePositionWithCatalog(ok, { id: 'r-2', status: 'closed' }, nextSnap);
  assert.equal(ok.resultHash, h1);
  assert.equal(ok.catalogNotice, undefined);

  const removed: CatalogSnapshot = { ...nextSnap, valves: { ...nextSnap.valves, families: nextSnap.valves.families.filter((f) => f.kind !== 'air') } };
  const gone = mk('p-gone');
  reconcilePositionWithCatalog(gone, undefined, removed);
  assert.equal(gone.state, 'stale');
  assert.equal(gone.staleReason, 'Снята с каталога');
});
