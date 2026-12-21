// Проверки хранилища, почты, выгрузок и файлового прокси: то, что ломалось бы только на реальных данных.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import { Readable } from 'node:stream';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createJsonStorage } from './storage/json';
import { createEmptyDbState } from '../src/api/mockDb';
import { MailOutbox } from './mail/outbox';
import { handleProjectFilesRpc, type StorageProxyDeps } from './storageProxy';
import { buildPdfBuffer, verifyPdfBuffer } from './docs/pdf';
import { prepareSpecificationForm } from './docs/forms';
import { CatalogSyncService } from './catalogSync';
import { CATALOG_SNAPSHOT, snapshotHash } from '@veza/selection';
import type { EquipmentPosition, HvacProject } from '../src/types/hvac';

const tmp = (name: string) => fs.mkdtempSync(path.join(os.tmpdir(), `lkout-${name}-`));

test('JSON-хранилище: файл закрыт для чужих, повреждённый state.json восстанавливается из копии', async () => {
  const dir = tmp('json');
  const storage = createJsonStorage(dir);
  await storage.init();
  const db = createEmptyDbState();
  db.organizations.push({ id: 'o1', name: 'Бюро', city: 'Москва', isVeza: false });
  await storage.save({ db, events: [], sessions: {} });
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(path.join(dir, 'state.json')).mode & 0o077, 0, 'state.json без прав для группы и остальных');
  }
  // Второе сохранение делает копию первого
  db.organizations.push({ id: 'o2', name: 'Бюро 2', city: 'Казань', isVeza: false });
  await storage.save({ db, events: [], sessions: {} });
  assert.ok(fs.existsSync(path.join(dir, 'state.json.bak')));

  fs.writeFileSync(path.join(dir, 'state.json'), '{"version":1,"db":{', 'utf8');
  const restored = await createJsonStorage(dir).load();
  assert.ok(restored, 'состояние восстановлено из копии');
  assert.equal(restored.db.organizations.length >= 1, true);

  // Неудачная запись не оставляет временных файлов
  const leftovers = fs.readdirSync(dir).filter((f) => f.includes('.tmp.'));
  assert.deepEqual(leftovers, []);
});

test('почта: после отправки коды и ссылки стираются из очереди, старая история вычищается', async () => {
  const dir = tmp('mail');
  const sent: string[] = [];
  const outbox = new MailOutbox({
    dataDir: dir,
    transport: { mode: 'file', async send(m) { sent.push(m.text); }, close() {} },
    log: () => {},
  });
  const t0 = Date.parse('2026-11-30T10:00:00Z');
  outbox.enqueue({ kind: 'reset', mail: { to: 'a@b.ru', subject: 'Сброс', text: 'Ссылка: https://x/reset?token=SECRET' }, nowMs: t0 });
  outbox.enqueue({ kind: 'message', mail: { to: 'a@b.ru', subject: 'Сообщение', text: 'Обычное письмо' }, nowMs: t0 });
  await outbox.flush(t0);
  assert.equal(sent.length, 2);
  let file = fs.readFileSync(path.join(dir, 'mail-outbox.json'), 'utf8');
  assert.ok(!file.includes('SECRET'), 'ссылка сброса не хранится после отправки');
  assert.ok(file.includes('Обычное письмо'), 'обычное письмо остаётся на сутки');

  await outbox.flush(t0 + 25 * 3600_000);
  file = fs.readFileSync(path.join(dir, 'mail-outbox.json'), 'utf8');
  assert.ok(!file.includes('Обычное письмо'), 'через сутки отправленные письма удалены');
  assert.equal(outbox.pendingCount(), 0);
});

test('почта: повреждённая очередь откладывается в сторону, а не стирается', () => {
  const dir = tmp('mailbad');
  fs.writeFileSync(path.join(dir, 'mail-outbox.json'), '{oops', 'utf8');
  new MailOutbox({ dataDir: dir, transport: { mode: 'file', async send() {}, close() {} }, log: () => {} });
  assert.ok(fs.readdirSync(dir).some((f) => f.startsWith('mail-outbox.json.corrupt-')));
});

const PROJECT: HvacProject = {
  id: 'p1', code: 'ДЛ-1', name: 'Объект', city: 'Москва', stage: 'Стадия П', gip: 'ГИП',
  winterDesignTempC: -26, deadline: '2026-12-20', curatorName: 'К', systemsSummary: [], description: '',
};

test('PDF: марка без пробелов и очень длинное название объекта не ломают выгрузку', async () => {
  const position: EquipmentPosition = {
    id: 'pos-1', projectId: 'p1', systemTag: 'П1', kind: 'Установка',
    model: 'ВЕРОСА-300-ОЧЕНЬ-ДЛИННОЕ-ОБОЗНАЧЕНИЕ-БЕЗ-ПРОБЕЛОВ-0123456789-0123456789-0123456789',
    series: 'ВЕРОСА', execution: 'Общепромышленное', params: [], qty: 1, unit: 'шт.', supplier: 'ВЕЗА',
    state: 'selected', verification: 'verified', accessories: [], docs: [],
  } as unknown as EquipmentPosition;
  const form = prepareSpecificationForm({ project: { ...PROJECT, name: 'Очень длинное название объекта '.repeat(8) }, positions: [position], revision: 1, dateIso: '2026-11-30' });
  const pdf = await verifyPdfBuffer(await buildPdfBuffer(form));
  assert.ok(pdf.pageCount >= 1);
});

test('файловый прокси: наблюдатель читает, но не загружает и не удаляет', async () => {
  const calls: string[] = [];
  const mkRes = () => {
    const out: { status: number; body: any } = { status: 0, body: null };
    return { out, res: {} as ServerResponse, send: (_r: ServerResponse, status: number, body: unknown) => { out.status = status; out.body = body; } };
  };
  const db = createEmptyDbState();
  db.projects.push({ ...PROJECT, orgId: 'o1' } as never);
  db.users.push({ id: 'u-view', name: 'Н', initials: 'Н', email: 'v@b.ru', role: 'designer_viewer', roleLabel: '', orgId: 'o1', orgName: 'Бюро' } as never);
  const body = JSON.stringify({ args: [{ projectId: 'p1', path: 'a.txt' }] });
  const req = (() => {
    const r = Readable.from([Buffer.from(body)]) as unknown as IncomingMessage;
    r.method = 'POST';
    return r;
  })();
  for (const name of ['projectFilesTrash', 'projectFilesUploadStart', 'projectFilesMkdir']) {
    const { out, res, send } = mkRes();
    const deps = {
      lkinUrl: 'http://127.0.0.1:1',
      serviceClient: { serviceCall: async () => { calls.push(name); return { ok: true, status: 200, data: { ok: true, data: {} } }; } },
      serviceKeyStore: { getOutgoingKey: () => 'k' },
      getDb: () => db,
      getSessionUser: () => ({ token: 't', userId: 'u-view' }),
      isVezaStaff: () => false,
      readBody: async () => body,
      sendJson: send,
    } as unknown as StorageProxyDeps;
    await handleProjectFilesRpc(req, res, name, deps);
    assert.equal(out.status, 403, name);
  }
  assert.deepEqual(calls, [], 'на LKIN запрос не ушёл');
});

test('каталог: снимок с неверной контрольной суммой не принимается', async () => {
  const dir = tmp('cat');
  const bad = { ...CATALOG_SNAPSHOT, edition: 'подмена' };
  const client = {
    serviceCall: async () => ({
      ok: true, status: 200,
      data: { ok: true, edition: bad.edition, hash: snapshotHash(CATALOG_SNAPSHOT), builtAt: '2026-11-30T00:00:00Z', snapshot: bad },
    }),
  };
  const sync = new CatalogSyncService({ dataDir: dir, client: client as never, log: () => {} });
  assert.equal(await sync.syncNow(), false);
  assert.equal(sync.getState().source, 'fallback');
  assert.ok(!fs.existsSync(path.join(dir, 'catalog-snapshot.json')));
});
