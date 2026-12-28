/**
 * Office: ключ номеров ревизий (docs/roadmap/offline-work.md, 0.2).
 *
 * Настоящая SQLite. Что держим:
 *  • ключ [documentId, revision, status] стоит в базе ровно один раз: его завела автомиграция,
 *    наша догоняющая миграция его не удваивает под другим именем;
 *  • база с повторами: ключ не создаётся, старт не падает, строки не тронуты, отчёт видит группы.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { bootstrapLocalDatabase } from '../server/databaseBootstrap.js';
import { ensureOfficeRevisionKey, findOfficeRevisionDuplicates, officeSha256, reportOfficeRevisionDuplicates } from '../server/officeRevisions.js';
import { resetSchemaPreparations } from '../server/schemaRuntime.js';

const require = createRequire(import.meta.url);
const { PrismaClient } = require('../prisma-clients/client-sqlite');
const { PrismaBetterSqlite3 } = require('@prisma/adapter-better-sqlite3');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'flux-office-revision-key-'));
const dbPath = path.join(temp, 'fixture.sqlite');
const prisma = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: `file:${dbPath}` }) });
const check = (label: string, condition: unknown, detail?: unknown) => {
  assert.ok(condition, `${label}${detail === undefined ? '' : `: ${JSON.stringify(detail)}`}`);
  console.log(`✓ ${label}`);
};
const KEY = 'OfficeDocumentRevision_documentId_revision_status_key';
const bytes = Buffer.from('office revision fixture');
const sha = officeSha256(bytes);

/** Уникальные индексы таблицы ревизий на этих трёх колонках — по любому имени */
const keyIndexes = async (): Promise<string[]> => {
  const out: string[] = [];
  const list: any[] = await prisma.$queryRawUnsafe(`PRAGMA index_list("OfficeDocumentRevision")`);
  for (const row of list.filter((r) => Number(r.unique))) {
    const cols: any[] = await prisma.$queryRawUnsafe(`PRAGMA index_info("${row.name}")`);
    if ([...cols.map((c) => c.name)].sort().join(',') === 'documentId,revision,status') out.push(String(row.name));
  }
  return out;
};
async function main() {
  const schema = fs.readFileSync(path.join(process.cwd(), 'prisma/schema.prisma'), 'utf8');
  const bootLog: string[] = [];
  await bootstrapLocalDatabase(dbPath, prisma, schema, (m) => bootLog.push(m));
  await prisma.user.create({ data: { id: 'u-office', symbol: 'office', password: 'x', name: 'Office Tester', role: 'ADMIN' } });
  await prisma.project.create({ data: { id: 'office-project', name: 'Office test' } });

  try {
    // ── Ключ в базе ──
    check('автомиграция завела ключ [documentId, revision, status]', (await keyIndexes()).includes(KEY), await keyIndexes());
    resetSchemaPreparations();
    await ensureOfficeRevisionKey(prisma, () => {});
    check('ключ в базе один: догоняющая миграция не завела второй под другим именем', (await keyIndexes()).length === 1, await keyIndexes());
    await assert.rejects(
      () => prisma.officeDocumentRevision.createMany({ data: ['a', 'b'].map((id) => ({ id: `dup-${id}`, documentId: 'dup-doc', fileId: `f-${id}`, revision: 1, status: 'DRAFT', sha256: 's', sourceSha: 's', data: bytes })) }),
      (error: any) => error?.code === 'P2002' || /unique/i.test(String(error?.message)));
    check('база сама не пускает две строки с одним [документ, номер, статус]', (await prisma.officeDocumentRevision.count({ where: { documentId: 'dup-doc' } })) === 0);

    // ── База с повторами: ключ не создаётся, старт не падает, строки целы ──
    await prisma.$executeRawUnsafe(`DROP INDEX "${KEY}"`);
    await prisma.$executeRawUnsafe(`CREATE INDEX "OfficeDocumentRevision_document_revision_idx" ON "OfficeDocumentRevision" ("documentId", "revision")`);
    for (const id of ['old-a', 'old-b']) {
      await prisma.officeDocumentRevision.create({ data: { id, documentId: 'old-doc', fileId: `old-${id}`, revision: 3, status: 'ISSUED', sha256: 's', sourceSha: 's', data: bytes } });
    }
    const before = JSON.stringify(await prisma.officeDocumentRevision.findMany({ select: { id: true, documentId: true, revision: true, status: true, fileId: true }, orderBy: { id: 'asc' } }));
    const log: string[] = [];
    resetSchemaPreparations();
    check('на базе с повторами миграция не падает и ключ не создаёт', (await ensureOfficeRevisionKey(prisma, (m) => log.push(m))) === false && (await keyIndexes()).length === 0, log);
    check('в журнал записана причина (повторы), данные не тронуты', log.some((m) => /повтор/i.test(m)) && JSON.stringify(await prisma.officeDocumentRevision.findMany({ select: { id: true, documentId: true, revision: true, status: true, fileId: true }, orderBy: { id: 'asc' } })) === before);
    const startLog: string[] = [];
    await bootstrapLocalDatabase(dbPath, prisma, schema, (m) => startLog.push(m));
    check('старт (автомиграция схемы) на базе с повторами не падает, ключ пропущен с записью в журнал', startLog.some((m) => m.includes(KEY)) && (await keyIndexes()).length === 0, startLog);
    const groups = await findOfficeRevisionDuplicates(prisma);
    check('отчёт о повторах: одна группа old-doc R3 ISSUED из двух строк', groups.length === 1 && groups[0].documentId === 'old-doc' && groups[0].revision === 3 && groups[0].status === 'ISSUED' && groups[0].rows === 2, groups);
    const reportLog: string[] = [];
    check('отчёт при старте пишет число групп', (await reportOfficeRevisionDuplicates(prisma, (m) => reportLog.push(m))) === 1 && /1 групп/.test(reportLog.join()), reportLog);
    check('отчёт и миграция ничего не удалили', (await prisma.officeDocumentRevision.count({ where: { documentId: 'old-doc' } })) === 2);

    // Человек разобрал повторы — следующий старт создаёт ключ один раз
    await prisma.officeDocumentRevision.delete({ where: { id: 'old-b' } });
    resetSchemaPreparations();
    check('после ручной чистки повторов ключ создаётся', (await ensureOfficeRevisionKey(prisma, () => {})) === true && (await keyIndexes()).length === 1);
    await ensureOfficeRevisionKey(prisma, () => {});
    await bootstrapLocalDatabase(dbPath, prisma, schema, () => {});
    check('повторные миграция и автомиграция не удваивают ключ', (await keyIndexes()).length === 1, await keyIndexes());
    const emptyLog: string[] = [];
    check('без повторов отчёт пишет «0 групп»', (await reportOfficeRevisionDuplicates(prisma, (m) => emptyLog.push(m))) === 0 && /0 групп/.test(emptyLog.join()), emptyLog);

    console.log('\nOffice: ключ номеров ревизий — все проверки пройдены');
  } finally {
    await prisma.$disconnect().catch(() => {});
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

main().then(() => process.exit(0)).catch((error) => { console.error(error); process.exit(1); });
