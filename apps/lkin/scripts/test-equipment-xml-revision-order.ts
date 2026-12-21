/**
 * Порядок ревизий XML-источника (E18). SQLite, настоящие маршруты.
 *
 * Принята ревизия C. Файл ревизии B (старше по порядку источника) сравнивается,
 * но ответ сразу говорит, что она старше; решение по ней без явного
 * подтверждения — 409 `OLDER_REVISION`, и «последняя ревизия» не уходит назад.
 * С подтверждением — принимается. Ревизия D (новее) идёт как обычно.
 *
 * Запуск: npx tsx scripts/test-equipment-xml-revision-order.ts
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import express from 'express';
import { bootstrapLocalDatabase } from '../server/databaseBootstrap.js';
import { setBroadcaster, setPrisma } from '../server/context.js';
import { registerEquipmentSourceImportRoutes } from '../server/routes/equipmentSourceImport.js';
import { registerEquipmentDocumentBindingRoutes } from '../server/routes/equipmentDocumentBindings.js';
import { registerEquipmentXmlSourceRoutes, olderRevisionNote } from '../server/routes/equipmentXmlSources.js';
import { registerEquipmentDraftRoutes } from '../server/routes/equipmentDraft.js';

const require = createRequire(import.meta.url);
const { PrismaClient } = require('../prisma-clients/client-sqlite');
const { PrismaBetterSqlite3 } = require('@prisma/adapter-better-sqlite3');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'flux-equipment-xml-revision-order-'));
const dbPath = path.join(root, 'fixture.sqlite');
const prisma = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: `file:${dbPath}` }) });
let checks = 0;
const check = (label: string, value: unknown, detail?: unknown) => { assert.ok(value, `${label}${detail === undefined ? '' : `: ${JSON.stringify(detail).slice(0, 500)}`}`); checks++; console.log(`✓ ${label}`); };
const PROJECT = 'rev-order-project';
const TAG = '3700-B01-AS-002A';

const makeBody = (revision: string, value: string) => {
  const xml = `<root><system name="${TAG}" title="${TAG}"><group title="Основные"><param name="Расход установки" unit="м³/ч">${value}</param></group><monoblock name="M1"><block name="B1" title="Вентилятор"><param name="Расход" unit="м³/ч">${value}</param></block></monoblock></system></root>`;
  const bytes = Buffer.from(xml, 'utf8');
  return { projectId: PROJECT, category: 'AHU', tagIdentifier: TAG, fileName: `${TAG}.xml`, revision, size: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'), base64: bytes.toString('base64') };
};

async function main() {
  let server: any;
  try {
    // Чистая логика порядка
    check('B после C — старше', !!olderRevisionNote({ lastImportedRevision: 'C' }, 'B'));
    check('D после C — не старше', olderRevisionNote({ lastImportedRevision: 'C' }, 'D') === '');
    check('та же ревизия (без учёта регистра) — не старше', olderRevisionNote({ lastImportedRevision: 'C' }, 'c') === '');
    check('ревизии нет в порядке — не сравнивается', olderRevisionNote({ lastImportedRevision: 'C' }, '01') === '');
    check('свой порядок источника', !!olderRevisionNote({ lastImportedRevision: '02', revisionOrder: JSON.stringify(['01', '02', '03']) }, '01'));
    check('ничего не принято — не с чем сравнивать', olderRevisionNote({ lastImportedRevision: null }, 'A') === '');

    const schema = fs.readFileSync(path.join(process.cwd(), 'prisma/schema.prisma'), 'utf8');
    await bootstrapLocalDatabase(dbPath, prisma, schema, () => {});
    setPrisma(prisma);
    setBroadcaster(() => {});
    await prisma.project.create({ data: { id: PROJECT, name: 'Revision order fixture' } });
    const app = express(); app.use(express.json({ limit: '24mb' }));
    app.use((req, _res, next) => { (req as any).authUser = { id: 'rev-user', role: 'ADMIN', isActive: true }; next(); });
    registerEquipmentSourceImportRoutes(app);
    registerEquipmentDocumentBindingRoutes(app);
    registerEquipmentXmlSourceRoutes(app);
    registerEquipmentDraftRoutes(app);
    server = await new Promise<any>((resolve, reject) => {
      const tryPort = (port: number) => {
        const s = app.listen(port, '127.0.0.1', () => resolve(s));
        s.on('error', (e: any) => (e.code === 'EADDRINUSE' && port < 3299 ? tryPort(port + 1) : reject(e)));
      };
      tryPort(3290);
    });
    const origin = `http://127.0.0.1:${server.address().port}`;
    const json = async (method: string, url: string, body?: unknown) => {
      const r = await fetch(`${origin}${url}`, { method, headers: { 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      return { status: r.status, body: await r.json().catch(() => ({})) };
    };

    // Принята ревизия C
    const c = makeBody('C', '1200');
    const preview = await json('POST', '/api/equipment/source-import/preview', c);
    assert.equal(preview.status, 200, JSON.stringify(preview.body).slice(0, 400));
    const applied = await json('POST', '/api/equipment/source-import/apply', { ...c, previewToken: preview.body.previewToken });
    assert.equal(applied.status, 200, JSON.stringify(applied.body).slice(0, 400));
    const sourceId = applied.body.source.sourceId as string;
    check('принята ревизия C', (await prisma.equipmentXmlSource.findUnique({ where: { id: sourceId } }))?.lastImportedRevision === 'C');

    // Пришёл файл ревизии B
    const b = makeBody('B', '900');
    const checked = await json('POST', `/api/equipment/projects/${PROJECT}/sources/${sourceId}/check`, b);
    check('проверка старой ревизии сравнивает её', checked.status === 201 && !!checked.body.candidate?.id, checked);
    check('и сразу говорит, что она старше принятой', /старше уже принятой «C»/.test(checked.body.olderRevision || ''), checked.body.olderRevision);
    const cand = checked.body.candidate;
    const decide = (extra: Record<string, unknown> = {}) => json('POST', `/api/equipment/projects/${PROJECT}/sources/${sourceId}/candidates/${cand.id}/decisions`, {
      expectedVersion: cand.expectedVersion, seen: cand.expectedVersions,
      decisions: cand.changes.map((ch: any) => ({ id: ch.id, action: 'accept' })), ...extra,
    });
    const refused = await decide();
    check('решение без подтверждения — 409 OLDER_REVISION', refused.status === 409 && refused.body.code === 'OLDER_REVISION' && /Подтвердите/.test(refused.body.error || ''), refused);
    check('«последняя ревизия» не ушла назад', (await prisma.equipmentXmlSource.findUnique({ where: { id: sourceId } }))?.lastImportedRevision === 'C');
    const confirmed = await decide({ confirmOlderRevision: true });
    check('с подтверждением — принимается', confirmed.status === 200, confirmed);

    // Новая ревизия D после неё — без предупреждений
    const d = makeBody('D', '1500');
    const checkedD = await json('POST', `/api/equipment/projects/${PROJECT}/sources/${sourceId}/check`, d);
    check('ревизия новее — без предупреждения', checkedD.status === 201 && !checkedD.body.olderRevision, checkedD.body);

    console.log(`\nВСЕ ТЕСТЫ ПРОЙДЕНЫ (${checks})`);
  } finally {
    await new Promise<void>(resolve => server ? server.close(() => resolve()) : resolve());
    await prisma.$disconnect();
    fs.rmSync(root, { recursive: true, force: true });
  }
}

main().catch(error => { console.error('✗', error?.message || error); process.exit(1); });
