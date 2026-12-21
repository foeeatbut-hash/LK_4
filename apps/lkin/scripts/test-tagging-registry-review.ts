/**
 * Проверка второго круга (W1) по пакету реестра проектировщика — то, чего не ловил
 * test-tagging-registry-package.ts:
 *
 *  1) позиция, у которой пакет одного реестра забрал тег (перенос), меняет версию: пакет другого
 *     реестра, рассчитанный раньше, при применении видит изменение (BULK_CONFLICT), а не пишет
 *     решение, принятое по устаревшей картине;
 *  2) возврат «Запроса» не отменяет молча открытый пакет того же реестра (в том числе свой):
 *     ответы записаны, согласованные пары ждут; после отмены пакета тот же файл принимается;
 *  3) чужой незаконченный пакет: ни ответы, ни выгрузка «Запроса» (выдача, заморозка номеров)
 *     его строк не меняют — 423.
 *
 * Запуск: npx tsx scripts/test-tagging-registry-review.ts
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import express from 'express';
import * as XLSX from 'xlsx';
import ExcelJS from 'exceljs';
import { bootstrapLocalDatabase } from '../server/databaseBootstrap.js';
import { setPrisma, setBroadcaster } from '../server/context.js';
import { withVersionBump } from '../server/versionBump.js';
import { registerTaggingRoutes } from '../server/routes/tagging.js';

const require = createRequire(import.meta.url);
const { PrismaClient } = require('../prisma-clients/client-sqlite');
const { PrismaBetterSqlite3 } = require('@prisma/adapter-better-sqlite3');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'flux-tag-review-'));
const dbPath = path.join(root, 'fixture.sqlite');
const raw = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: `file:${dbPath}` }) });
const db = withVersionBump(raw);
let checks = 0;
const check = (label: string, condition: unknown, detail?: unknown) => {
  assert.ok(condition, `${label}${detail === undefined ? '' : `: ${JSON.stringify(detail).slice(0, 1500)}`}`);
  checks++;
  console.log(`✓ ${label}`);
};
const perms = (list: string[]) => JSON.stringify(Object.fromEntries(list.map((p) => [p, { enabled: true, until: null }])));
const USERS: Record<string, any> = {
  admin: { id: 'u-admin', name: 'Админ', role: 'ADMIN', isActive: true },
  eng1: { id: 'u1', name: 'Инженер 1', role: 'ENGINEER', isActive: true, permissions: perms(['tagging.view', 'tagging.edit']) },
  lead: { id: 'u2', name: 'Ведущий', role: 'ENGINEER', isActive: true, permissions: perms(['tagging.view', 'tagging.edit', 'tagging.migrate', 'tagging.scheme']) },
  eng3: { id: 'u3', name: 'Инженер 3', role: 'ENGINEER', isActive: true, permissions: perms(['tagging.view', 'tagging.edit']) },
};
const xlsx = (rows: string[][]) => {
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Перечень'], ['Тег', 'Наименование', 'Тег поставщика'], ...rows]), 'Реестр');
  return Buffer.from(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' })).toString('base64');
};

async function main() {
  let server: any;
  try {
    await bootstrapLocalDatabase(dbPath, raw, fs.readFileSync(path.join(process.cwd(), 'prisma/schema.prisma'), 'utf8'), () => {});
    setPrisma(db);
    setBroadcaster(() => {});
    await raw.project.create({ data: { id: 'p1', name: 'Атом', code: '25017' } });
    const app = express();
    app.use(express.json({ limit: '30mb' }));
    app.use((req, _res, next) => { (req as any).authUser = USERS[String(req.headers['x-user'] || 'admin')]; next(); });
    registerTaggingRoutes(app);
    server = await new Promise<any>((resolve) => { const l = app.listen(0, '127.0.0.1', () => resolve(l)); });
    const origin = `http://127.0.0.1:${server.address().port}`;
    const send = async (who: string, method: string, url: string, body?: unknown) => {
      const r = await fetch(`${origin}/api/projects/p1/tagging/lk${url}`, { method, headers: { 'content-type': 'application/json', 'x-user': who }, body: body === undefined ? undefined : JSON.stringify(body) });
      const text = await r.text();
      let json: any = null;
      try { json = JSON.parse(text); } catch { json = { text }; }
      return { status: r.status, body: json };
    };
    const pos = async (b: any) => { const r = await send('eng1', 'POST', '/positions', b); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body.position; };
    const u1 = await pos({ level: 'unit', name: 'П1' });
    const v = await pos({ level: 'aggregate', classCode: 'V', parentId: u1.id, name: 'Вентилятор' });
    const f = await pos({ level: 'aggregate', classCode: 'F', parentId: u1.id, name: 'Фильтр' });
    const tagOf = async (id: string) => (await raw.tagPosition.findUnique({ where: { id } })).projectTag;
    const revOf = async (id: string) => (await raw.tagPosition.findUnique({ where: { id } })).rev;
    const ov = (await send('eng1', 'POST', '/registries', { name: 'Реестр ОВ' })).body.registry;
    const kip = (await send('eng1', 'POST', '/registries', { name: 'Реестр КИП' })).body.registry;

    console.log('── ОВ rev A');
    const revA = [['10SAT60AH001', 'Установка П1', '25017-U001'], ['10SAT60AH001_KN01', 'Вентилятор', 'U001-V01'], ['10SAT60AH001_KT10', 'Фильтр', 'U001-F01']];
    const pa = await send('eng1', 'POST', '/import/plan', { fileName: 'Реестр_ОВ_revA.xlsx', contentBase64: xlsx(revA), registryId: ov.id });
    await send('eng1', 'POST', `/import/${pa.body.batch.id}/decide`, { acceptGreen: true });
    const apA = await send('lead', 'POST', `/import/${pa.body.batch.id}/apply`, { comment: 'rev A' });
    check('rev A применён: у фильтра тег KT10', apA.status === 200 && (await tagOf(f.id)) === '10SAT60AH001_KT10', apA.body);

    console.log('── 1) перенос тега в одном реестре меняет версию позиции для пакета другого');
    // Реестр КИП (частичный, по U001) переименовывает фильтр — пакет рассчитан, но ещё не применён
    const pk = await send('eng3', 'POST', '/import/plan', { fileName: 'Реестр_КИП_revA_частичный.xlsx', contentBase64: xlsx([['10SAT60AH001_KT99', 'Фильтр', 'U001-F01']]), registryId: kip.id, scope: 'partial', scopeUnits: [1] });
    const kRow = pk.body.rows?.find((r: any) => r.tag === '10SAT60AH001_KT99');
    check('пакет КИП: фильтр «переименован» (сейчас KT10)', pk.status === 200 && kRow?.positionId === f.id && kRow.change === 'renamed' && kRow.currentTag === '10SAT60AH001_KT10', pk.body.rows || pk.body);
    await send('eng3', 'POST', `/import/${pk.body.batch.id}/decide`, { rows: [{ id: kRow.id, decision: 'accepted' }] });
    // Реестр ОВ rev B: тег KT10 переходит к вентилятору (перенос) — фильтр теряет тег
    const fRev = await revOf(f.id);
    const pb = await send('eng1', 'POST', '/import/plan', { fileName: 'Реестр_ОВ_revB.xlsx', contentBase64: xlsx([revA[0], ['10SAT60AH001_KT10', 'Вентилятор', 'U001-V01']]), registryId: ov.id });
    const moved = pb.body.rows?.find((r: any) => r.tag === '10SAT60AH001_KT10');
    check('ОВ rev B: строка KT10 (сейчас у фильтра)', moved?.positionId === f.id, pb.body.rows || pb.body);
    await send('eng1', 'POST', `/import/${pb.body.batch.id}/continue`, { comment: 'вентилятор получил тег фильтра, KN01 снят' });
    // «Другая позиция»: проектировщик перенёс KT10 на вентилятор (другой код — с причиной)
    const dm = await send('eng1', 'POST', `/import/${pb.body.batch.id}/decide`, { rows: [{ id: moved.id, decision: 'accepted', positionId: v.id, reason: 'перенос по письму' }] });
    check('«Другая позиция» — пара KT10 → вентилятор', dm.status === 200 && dm.body.rows.find((r: any) => r.id === moved.id)?.positionId === v.id, dm.body);
    const apB = await send('lead', 'POST', `/import/${pb.body.batch.id}/apply`, {});
    check('ОВ rev B применён: KT10 у вентилятора, у фильтра тега нет, версия фильтра выросла', apB.status === 200 && (await tagOf(v.id)) === '10SAT60AH001_KT10' && !(await tagOf(f.id)) && (await revOf(f.id)) > fRev, { ap: apB.body, rev: [fRev, await revOf(f.id)] });
    const apK = await send('lead', 'POST', `/import/${pk.body.batch.id}/apply`, {});
    check('пакет КИП, рассчитанный до переноса, не применяется молча: 409 «Пересчитать»', apK.status === 409 && apK.body.code === 'BULK_CONFLICT' && apK.body.conflicts?.some((c: any) => c.positionId === f.id), apK);
    check('после отказа у фильтра по-прежнему нет тега (ничего не записано)', !(await tagOf(f.id)));
    const rc = await send('eng3', 'POST', `/import/${pk.body.batch.id}/recalc`, {});
    check('«Пересчитать»: строка фильтра снова ждёт решения (тег позиции поменялся)', rc.status === 200 && rc.body.rows.find((r: any) => r.id === kRow.id)?.decision === 'proposed', rc.body);
    await send('eng3', 'POST', `/import/${pk.body.batch.id}/cancel`, {});

    console.log('── 2) возврат «Запроса» не отменяет открытый пакет того же реестра');
    const pc = await send('eng1', 'POST', '/import/plan', { fileName: 'Реестр_ОВ_revC.xlsx', contentBase64: xlsx([revA[0], ['10SAT60AH001_KT10', 'Вентилятор', 'U001-V01'], ['10SAT60AH001_KT20', 'Фильтр', 'U001-F01']]), registryId: ov.id });
    const qRow = pc.body.rows?.find((r: any) => r.tag === '10SAT60AH001_KT20');
    check('rev C: у фильтра новый тег KT20', pc.status === 200 && qRow?.positionId === f.id, pc.body.rows || pc.body);
    await send('eng1', 'POST', `/import/${pc.body.batch.id}/decide`, { rows: [{ id: qRow.id, decision: 'question', question: 'KT20 — это фильтр П1?' }] });

    console.log('── 3) чужой незаконченный пакет: выгрузка «Запроса» и ответы — 423');
    const requestsBefore = await raw.tagIssueBatch.count({ where: { projectId: 'p1', kind: 'request' } });
    const qForeign = await send('eng3', 'POST', `/import/${pc.body.batch.id}/questions`, {});
    check('«Запрос» по чужому пакету — 423, выдачи нет, строка не помечена «отправлено»', qForeign.status === 423 && (await raw.tagIssueBatch.count({ where: { projectId: 'p1', kind: 'request' } })) === requestsBefore && (await raw.tagImportRow.findUnique({ where: { id: qRow.id } })).questionState === 'open', qForeign);
    const qx = await send('eng1', 'POST', `/import/${pc.body.batch.id}/questions`, {});
    check('свой пакет — «Запрос» выгружен', qx.status === 200 && qx.body.questions === 1, qx.body.error);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(Buffer.from(qx.body.contentBase64, 'base64') as any);
    const wq = wb.getWorksheet('Вопросы')!;
    wq.getCell('J2').value = 'согласен';
    const answersFile = Buffer.from(await wb.xlsx.writeBuffer()).toString('base64');
    const ansForeign = await send('eng3', 'POST', '/import/answers', { fileName: 'ответ.xlsx', contentBase64: answersFile });
    check('ответы по чужому незаконченному пакету — 423, ответ не записан', ansForeign.status === 423 && !(await raw.tagImportRow.findUnique({ where: { id: qRow.id } })).answer, ansForeign);
    const apC = await send('lead', 'POST', `/import/${pc.body.batch.id}/apply`, {});
    check('rev C применён без вопроса: у фильтра тега нет', apC.status === 200 && !(await tagOf(f.id)), apC.body);
    // Инженер 1 уже начал rev D того же реестра и принял в нём решения
    const pd = await send('eng1', 'POST', '/import/plan', { fileName: 'Реестр_ОВ_revD.xlsx', contentBase64: xlsx([revA[0], ['10SAT60AH001_KT10', 'Вентилятор', 'U001-V01'], ['10SAT60AH001_KT30', 'Фильтр', 'U001-F01']]), registryId: ov.id });
    const dRow = pd.body.rows?.find((r: any) => r.tag === '10SAT60AH001_KT30');
    await send('eng1', 'POST', `/import/${pd.body.batch.id}/decide`, { rows: [{ id: dRow.id, decision: 'accepted' }] });
    const ans1 = await send('eng1', 'POST', '/import/answers', { fileName: 'ответ.xlsx', contentBase64: answersFile });
    const dAfter = await raw.tagImportBatch.findUnique({ where: { id: pd.body.batch.id } });
    check('ответы при открытом своём rev D: 409, rev D не отменён, его решения целы', ans1.status === 409 && /rev D/.test(ans1.body.error) && dAfter.status === 'planned' && (await raw.tagImportRow.findUnique({ where: { id: dRow.id } })).decision === 'accepted', { ans1, status: dAfter.status });
    check('ответ проектировщика при этом записан (вопрос закрыт)', (await raw.tagImportRow.findUnique({ where: { id: qRow.id } })).answer === 'agree');
    await send('eng1', 'POST', `/import/${pd.body.batch.id}/cancel`, {});
    const ans2 = await send('eng1', 'POST', '/import/answers', { fileName: 'ответ.xlsx', contentBase64: answersFile });
    const nb = ans2.body.batchId ? await raw.tagImportRow.findFirst({ where: { batchId: ans2.body.batchId } }) : null;
    check('после отмены rev D тот же файл ответов принят: новый пакет, версия позиции — нынешняя', ans2.status === 200 && ans2.body.agreed === 1 && nb?.decision === 'accepted' && nb.positionRev === (await revOf(f.id)) && nb.currentTag === '', { body: ans2.body.error || ans2.body.agreed, nb });
    const apAns = await send('lead', 'POST', `/import/${ans2.body.batchId}/apply`, {});
    check('пакет ответов применён: у фильтра KT20', apAns.status === 200 && (await tagOf(f.id)) === '10SAT60AH001_KT20', apAns.body);

    // X1: «Отменить» не перезаписывает пакет, который «Применить» успел записать раньше. На SQLite запросы
    // идут по очереди, поэтому гонку изображает база, где пакет уже применён к моменту записи отмены
    {
      const { cancelBatch } = await import('../server/tagRegistryImport.js');
      const writes: any[] = [];
      const racy = {
        tagImportBatch: {
          findUnique: async () => ({ id: 'race', projectId: 'p-race', status: 'planned', fileName: 'r.xlsx', holderId: 'eng1', holderName: 'Инженер' }),
          update: async (a: any) => { writes.push(a); return a; },
          updateMany: async (a: any) => { writes.push(a); return { count: a.where?.status ? 0 : 1 }; },
        },
      };
      const err = await cancelBatch(racy, 'p-race', 'race', { id: 'eng1', name: 'Инженер' } as any).then(() => null, (e: any) => e);
      check('X1: отмена пакета, который только что применили, — 409, статус «применён» не перезаписан', err?.status === 409 && writes.every((w) => w.where?.status), { err: err?.message, writes });
    }

    console.log(`\nВСЕ ПРОВЕРКИ ПРОЙДЕНЫ (${checks})`);
  } finally {
    if (server) await new Promise<void>((r) => server.close(() => r()));
    await raw.$disconnect().catch(() => {});
    fs.rmSync(root, { recursive: true, force: true });
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
