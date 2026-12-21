/**
 * Удаление проекта уносит и таблицы, добавленные в LK_4 (документооборот: история
 * статуса, замечания, привязки документов; внутренний реестр тегов и тегирование),
 * а чужой проект и библиотечные записи (projectId = null) не трогает.
 *
 * Мутация, которой набор проверен: убрать из server/projectDelete.ts любую из строк
 * whereIfTable для этих таблиц — набор падает (строки проекта A остаются).
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { bootstrapLocalDatabase } from '../server/databaseBootstrap.js';
import { setDialect } from '../server/ddl.js';
import { setPrisma } from '../server/context.js';
import { deleteProjectData } from '../server/projectDelete.js';

const require = createRequire(import.meta.url);
const { PrismaClient } = require('../prisma-clients/client-sqlite');
const { PrismaBetterSqlite3 } = require('@prisma/adapter-better-sqlite3');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flux-project-delete-new-'));
const dbPath = path.join(dir, 'fixture.sqlite');
const prisma = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: `file:${dbPath}` }) });
let checks = 0;
const check = (label: string, ok: unknown, detail?: unknown) => { assert.ok(ok, `${label}${detail === undefined ? '' : `: ${JSON.stringify(detail)}`}`); checks++; console.log(`✓ ${label}`); };

const MODELS = ['docRegisterItemEvent', 'docRemark', 'docObjectBinding', 'docflowKitRow', 'docflowPlan', 'tagPosition', 'tagDesignation', 'tagIssueBatch', 'tagIssue', 'tagAck', 'tagImportBatch', 'tagImportRow', 'tagScheme', 'tagSchemeVersion', 'tagDict', 'tagDictItem', 'tagSettings', 'tagCounter', 'tagHistory'];

async function seed(p: string, t: string) {
  await prisma.project.create({ data: { id: p, name: `P ${t}`, code: t } });
  await prisma.docRegisterItemEvent.create({ data: { itemId: `${t}-item`, projectId: p } });
  await prisma.docRemark.create({ data: { itemId: `${t}-item`, projectId: p, number: 1 } });
  await prisma.docObjectBinding.create({ data: { projectId: p, program: 'tags', objectId: `${t}-obj`, itemId: `${t}-item` } });
  await prisma.docflowKitRow.create({ data: { projectId: p, unit: 'U1', scopeId: `${t}-scope`, docType: 'OV', itemId: `${t}-item`, cipher: `${t}-OV` } as any });
  await prisma.docflowPlan.create({ data: { projectId: p, actorId: 'u-1', kind: 'issue', payload: '{}', expiresAt: new Date(Date.now() + 60_000) } as any });
  const pos = await prisma.tagPosition.create({ data: { projectId: p, level: 'unit', unitNo: 1, code: `U001-${t}`, codeKey: `U001-${t}` } });
  await prisma.tagDesignation.create({ data: { projectId: p, positionId: pos.id, scheme: 'INTERNAL', value: `U001-${t}`, valueNorm: `U001-${t}` } });
  const ib = await prisma.tagIssueBatch.create({ data: { projectId: p, kind: 'kp' } });
  await prisma.tagIssue.create({ data: { batchId: ib.id, projectId: p, positionId: pos.id, code: `U001-${t}` } });
  await prisma.tagAck.create({ data: { projectId: p, checkCode: 'c', fingerprint: 'f', comment: 'ok' } });
  const imp = await prisma.tagImportBatch.create({ data: { projectId: p } });
  await prisma.tagImportRow.create({ data: { batchId: imp.id, rowNo: 1 } });
  const sch = await prisma.tagScheme.create({ data: { projectId: p, code: `S-${t}`, name: `S ${t}` } as any });
  await prisma.tagSchemeVersion.create({ data: { schemeId: sch.id, version: '1' } as any });
  const dict = await prisma.tagDict.create({ data: { projectId: p, code: `D-${t}`, name: `D ${t}` } as any });
  await prisma.tagDictItem.create({ data: { dictId: dict.id, code: 'X' } as any });
  await prisma.tagSettings.create({ data: { projectId: p } as any });
  await prisma.tagCounter.create({ data: { projectId: p, scopeKey: 'k' } as any });
  await prisma.tagHistory.create({ data: { projectId: p, itemId: `${t}-ti`, kind: 'create' } as any });
}
const counts = async () => Object.fromEntries(await Promise.all(MODELS.map(async m => [m, await (prisma as any)[m].count()])));

async function main() {
  setDialect('sqlite');
  const schema = fs.readFileSync(path.join(process.cwd(), 'prisma/schema.prisma'), 'utf8');
  await bootstrapLocalDatabase(dbPath, prisma, schema, () => {}); setPrisma(prisma);
  await seed('p-b', 'B');
  // Библиотечные схема и справочник (projectId = null) — общие, удаление проекта их не трогает
  const lib = await prisma.tagScheme.create({ data: { projectId: null, code: 'LIB', name: 'Library' } as any });
  const libDict = await prisma.tagDict.create({ data: { projectId: null, code: 'LIBD', name: 'Library dict' } as any });
  const baseline = await counts();
  await seed('p-a', 'A');
  const seeded = await counts();
  check('проект A записан во все новые таблицы', MODELS.every(m => seeded[m] > baseline[m]), MODELS.filter(m => !(seeded[m] > baseline[m])));
  await prisma.$transaction((tx: any) => deleteProjectData(tx, 'p-a'));
  const after = await counts();
  check('после удаления A в каждой новой таблице столько строк, сколько было до него', MODELS.every(m => after[m] === baseline[m]), Object.fromEntries(MODELS.filter(m => after[m] !== baseline[m]).map(m => [m, [baseline[m], after[m]]])));
  check('проект B и библиотека целы', (await prisma.tagPosition.count({ where: { projectId: 'p-b' } })) === 1
    && (await prisma.tagScheme.count({ where: { id: lib.id } })) === 1 && (await prisma.tagDict.count({ where: { id: libDict.id } })) === 1
    && (await prisma.docRemark.count({ where: { projectId: 'p-b' } })) === 1);
  console.log(`\nВсе проверки пройдены (${checks})`);
}
main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(async () => { await prisma.$disconnect(); fs.rmSync(dir, { recursive: true, force: true }); });
