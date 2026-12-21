import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { createServer } from 'node:http';
import { encodeActor } from '@veza/core';
import { createServiceKeyStore } from '../server/service/keys';
import { createCatalogSnapshotManager, MAX_STORED_SNAPSHOTS, registerCatalogSnapshotRoutes } from '../server/catalogSnapshot';

async function main() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lkin-snap-'));
  const enqueued: unknown[] = [];
  const outbox = { enqueue: (e: unknown) => { enqueued.push(e); return null; }, flush: async () => ({ delivered: 1, failed: 0 }) };
  const manager = createCatalogSnapshotManager({ dataDir: dir, outbox, log: () => {} });
  const records = {
    families: [{ id: 'veza-kedr', code: 'KEDR', title: { ru: 'КЕДР' }, kind: 'air', shapes: ['rect' as const], rules: [{ then: { range: { param: 'H', min: 200, max: 1000 } } }] }],
    components: [{ code: 'NM24', kind: 'actuator', facts: { torqueNm: 10, voltage: 24, springReturn: false } }],
  };

  for (let i = 1; i <= 12; i++) manager.publish(records, i, 'u-pub', new Date(Date.UTC(2026, 10, i)));
  assert.equal(manager.listHistory().length, MAX_STORED_SNAPSHOTS);
  assert.equal(fs.readdirSync(path.join(dir, 'catalog-snapshots')).filter((f) => f !== 'index.json').length, MAX_STORED_SNAPSHOTS);
  assert.equal(enqueued.length, 12);

  const latest = manager.getLatest()!;
  assert.match(latest.edition, /№12$/);

  const keyStore = createServiceKeyStore(dir);
  const app = express();
  registerCatalogSnapshotRoutes(app, { keyStore, manager });
  const srv = createServer(app);
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const port = (srv.address() as { port: number }).port;
  const headers = { 'x-service-key': keyStore.getOutgoingKey('lkout_to_lkin'), 'x-act-as': encodeActor({ kind: 'system' }), 'x-request-id': 'snap-1' };

  try {
    assert.equal((await fetch(`http://127.0.0.1:${port}/api/service/catalog/snapshot`)).status, 401);
    const r200 = await fetch(`http://127.0.0.1:${port}/api/service/catalog/snapshot`, { headers });
    assert.equal(r200.status, 200);
    assert.equal(((await r200.json()) as { hash: string }).hash, latest.hash);
    assert.equal((await fetch(`http://127.0.0.1:${port}/api/service/catalog/snapshot?have=${latest.hash}`, { headers })).status, 304);
    console.log('TEST_CATALOG_SNAPSHOT_ALL_PASSED');
  } finally {
    await new Promise<void>((r) => srv.close(() => r()));
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
