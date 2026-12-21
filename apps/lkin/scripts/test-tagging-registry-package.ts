/**
 * Пакет реестра проектировщика (specs/tagging-design-part2.md, «Пакет импорта: реестры, ревизии,
 * права, история, откат»; задание G3) на отдельной SQLite-базе с настоящими маршрутами:
 *
 *  1) реестр — поток ревизий: rev A → rev B, «без изменений / новый / переименован / снят / нет пары»,
 *     полный и частичный, ревизия старше применённой, та же буква — другой файл, не та маска;
 *  2) осторожное снятие 5 % / 20 %, «Ждёт XML», «два реестра — один тег»;
 *  3) блокировка на реестр, «Продолжить за него» через 8 часов, снятие администратором;
 *  4) снимок «до» на сервере, откат по порядку, комментарий, изменённые после применения, к переизданию;
 *  5) решения «Принять / Другая позиция / Не наше / Вопрос», «Создать кандидата», «откуда тег»;
 *  6) «Запрос проектировщику» в Excel и возврат ответов; правило четырёх глаз для АЭС;
 *  7) старый пакет (до ревизий) открывается и откатывается как раньше.
 *
 * Запуск: npx tsx scripts/test-tagging-registry-package.ts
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
import {
  answerOf, classifyRow, compareRevision, maskFromTags, maskShare, revisionFromFileName, scopeFromFileName, shapeOf, withdrawPolicy,
} from '../src/tagging/internal/index.js';

const require = createRequire(import.meta.url);
const { PrismaClient } = require('../prisma-clients/client-sqlite');
const { PrismaBetterSqlite3 } = require('@prisma/adapter-better-sqlite3');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'flux-tag-package-'));
const dbPath = path.join(root, 'fixture.sqlite');
const raw = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: `file:${dbPath}` }) });
const db = withVersionBump(raw);
let checks = 0;
const check = (label: string, condition: unknown, detail?: unknown) => {
  assert.ok(condition, `${label}${detail === undefined ? '' : `: ${JSON.stringify(detail).slice(0, 1200)}`}`);
  checks++;
  console.log(`✓ ${label}`);
};
const perms = (list: string[]) => JSON.stringify(Object.fromEntries(list.map((p) => [p, { enabled: true, until: null }])));
const USERS: Record<string, any> = {
  admin: { id: 'u-admin', name: 'Админ', role: 'ADMIN', isActive: true },
  eng1: { id: 'u1', name: 'Инженер 1', role: 'ENGINEER', isActive: true, permissions: perms(['tagging.view', 'tagging.edit']) },
  eng2: { id: 'u2', name: 'Ведущий 2', role: 'ENGINEER', isActive: true, permissions: perms(['tagging.view', 'tagging.edit', 'tagging.migrate', 'tagging.scheme']) },
  eng3: { id: 'u3', name: 'Инженер 3', role: 'ENGINEER', isActive: true, permissions: perms(['tagging.view', 'tagging.edit']) },
  viewer: { id: 'u4', name: 'Зритель', role: 'ENGINEER', isActive: true, permissions: perms(['tagging.view']) },
};
const HEAD = ['Тег', 'Наименование', 'Тег поставщика'];
const xlsx = (rows: string[][]) => {
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Перечень оборудования'], HEAD, ...rows]), 'Реестр');
  return Buffer.from(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' })).toString('base64');
};

function pure() {
  console.log('── чистые правила пакета');
  check('ревизия из имени файла: revB, ред2, rev.C1; нет — пусто', revisionFromFileName('Реестр_ОВ_revB.xlsx') === 'B' && revisionFromFileName('KKS_ОВ_ред2.xlsx') === '2' && revisionFromFileName('Реестр rev. C1.xlsx') === 'C1' && revisionFromFileName('Перечень.xlsx') === '');
  check('объём из имени: «частичный» — partial, иначе full', scopeFromFileName('Реестр_частичный_revC.xlsx') === 'partial' && scopeFromFileName('Реестр_revC.xlsx') === 'full');
  check('порядок ревизий: A < B < Z < AA; буквы раньше цифр', compareRevision('A', 'B') < 0 && compareRevision('Z', 'AA') < 0 && compareRevision('B', '0') < 0 && compareRevision('C', 'B') > 0 && compareRevision('', 'B') === 0);
  check('форма тега: буква — A, цифра — 9', shapeOf('10SAT60AH001_KN01') === '99AAA99AA999_AA99');
  const shapes = maskFromTags(['10SAT60AH001', '10SAT60AH001_KN01', '10SAT60AH002_KT10']);
  check('маска по образцу и доля строк по ней', shapes.length === 2 && maskShare(['10SAT60AH003_KA10', 'AHU-001'], shapes) === 0.5);
  check('снятие: полный, 4 % — по умолчанию «Снять»; 6 % — «Оставить до ответа»; 21 % — стоп', withdrawPolicy({ scope: 'full', withdrawn: 4, owned: 100 }).defaultDecision === 'withdraw' && withdrawPolicy({ scope: 'full', withdrawn: 6, owned: 100 }).defaultDecision === 'keep' && withdrawPolicy({ scope: 'full', withdrawn: 21, owned: 100 }).stop && !withdrawPolicy({ scope: 'partial', withdrawn: 50, owned: 100 }).stop);
  check('частичный объём — всегда «Оставить до ответа»', withdrawPolicy({ scope: 'partial', withdrawn: 1, owned: 100 }).defaultDecision === 'keep');
  check('ответ из «Запроса»: согласен / исправим / не согласен', answerOf('согласен') === 'agree' && answerOf('Исправим в следующей ревизии') === 'next-rev' && answerOf('не согласен') === 'disagree' && answerOf('') === '');
  check('строка: тот же тег у той же позиции — без изменений', classifyRow({ rule: 'anchor-project', positionId: 'p', registryId: 'r', holder: { positionId: 'p', registryId: 'r' }, tag: 'X' }).change === 'same');
  check('строка: тот же тег из другого реестра — второй источник', classifyRow({ rule: 'anchor-project', positionId: 'p', registryId: 'r2', holder: { positionId: 'p', registryId: 'r' }, tag: 'X' }).change === 'second-source');
  check('строка: у позиции другой тег — переименован, жёлтый', (() => { const c = classifyRow({ rule: 'anchor-vendor', positionId: 'p', registryId: 'r', currentTag: 'OLD', tag: 'NEW' }); return c.change === 'renamed' && c.color === 'yellow'; })());
  check('строка: дубль в файле — спорный', classifyRow({ skip: 'dup', rule: 'dup', positionId: null, registryId: 'r', tag: 'X' }).change === 'disputed');
}

async function main() {
  pure();
  let server: any;
  try {
    const schema = fs.readFileSync(path.join(process.cwd(), 'prisma/schema.prisma'), 'utf8');
    await bootstrapLocalDatabase(dbPath, raw, schema, () => {});
    setPrisma(db);
    setBroadcaster(() => {});
    await raw.project.create({ data: { id: 'p1', name: 'Атом', code: '25017' } });
    await raw.project.create({ data: { id: 'p2', name: 'Завод', code: '30001' } });
    const app = express();
    app.use(express.json({ limit: '30mb' }));
    app.use((req, _res, next) => { (req as any).authUser = USERS[String(req.headers['x-user'] || 'admin')]; next(); });
    registerTaggingRoutes(app);
    server = await new Promise<any>((resolve) => { const l = app.listen(0, '127.0.0.1', () => resolve(l)); });
    const origin = `http://127.0.0.1:${server.address().port}`;
    const sendTo = (project: string) => async (who: string, method: string, url: string, body?: unknown) => {
      const r = await fetch(`${origin}/api/projects/${project}/tagging/lk${url}`, { method, headers: { 'content-type': 'application/json', 'x-user': who }, body: body === undefined ? undefined : JSON.stringify(body) });
      const text = await r.text();
      let json: any = null;
      try { json = JSON.parse(text); } catch { json = { text }; }
      return { status: r.status, body: json };
    };
    const send = sendTo('p1');
    const pos = async (b: any) => { const r = await send('eng1', 'POST', '/positions', b); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body.position; };
    // Позиции: две установки, вентилятор, фильтр, клапан
    const u1 = await pos({ level: 'unit', name: 'П1' });
    const v11 = await pos({ level: 'aggregate', classCode: 'V', parentId: u1.id, name: 'Вентилятор' });
    const f11 = await pos({ level: 'aggregate', classCode: 'F', parentId: u1.id, name: 'Фильтр' });
    const k11 = await pos({ level: 'aggregate', classCode: 'K', parentId: u1.id, name: 'Клапан' });
    const u2 = await pos({ level: 'unit', name: 'П2' });
    const v21 = await pos({ level: 'aggregate', classCode: 'V', parentId: u2.id, name: 'Вентилятор' });
    const f21 = await pos({ level: 'aggregate', classCode: 'F', parentId: u2.id, name: 'Фильтр' });
    const tagOf = async (id: string) => (await raw.tagPosition.findUnique({ where: { id } })).projectTag;
    const revA: string[][] = [
      ['10SAT60AH001', 'Установка П1', '25017-U001'], ['10SAT60AH001_KN01', 'Вентилятор', 'U001-V01'], ['10SAT60AH001_KT10', 'Фильтр', 'U001-F01'],
      ['10SAT60AH001_KA10', 'Клапан', 'U001-K01'], ['10SAT60AH002', 'Установка П2', '25017-U002'], ['10SAT60AH002_KN01', 'Вентилятор', 'U002-V01'], ['10SAT60AH002_KT10', 'Фильтр', 'U002-F01'],
    ];

    console.log('── 1) реестры и rev A');
    const noReg = await send('viewer', 'POST', '/registries', { name: 'Реестр ОВ' });
    check('завести реестр без права правки — 403', noReg.status === 403, noReg);
    const ov = (await send('eng1', 'POST', '/registries', { name: 'Реестр ОВ', designer: 'Атомпроект', discipline: 'ОВ' })).body.registry;
    const kip = (await send('eng1', 'POST', '/registries', { name: 'Реестр КИП', designer: 'Атомпроект', discipline: 'КИП' })).body.registry;
    check('два реестра заведены (ОВ и КИП)', ov?.id && kip?.id);
    const fileA = xlsx(revA);
    const prev = await send('eng1', 'POST', '/import/preview', { fileName: 'Реестр_ОВ_revA.xlsx', contentBase64: fileA, registryId: ov.id });
    check('шаги 1–3: ревизия и объём из имени, столбцы угаданы, разобрано 7 из 7', prev.status === 200 && prev.body.revision === 'A' && prev.body.scope === 'full' && prev.body.parsed === 7 && prev.body.columns.some((c: any) => c.field === 'tag'), prev.body);
    const pa = await send('eng1', 'POST', '/import/plan', { fileName: 'Реестр_ОВ_revA.xlsx', contentBase64: fileA, registryId: ov.id });
    const ba = pa.body.batch;
    check('план rev A: реестр, ревизия A, полный, маска v1 заведена из реестра, 7 зелёных якорей', pa.status === 200 && ba.registry.name === 'Реестр ОВ' && ba.revision === 'A' && ba.scope === 'full' && ba.summary.maskVersion === 1 && pa.body.rows.filter((r: any) => r.color === 'green').length === 7 && ba.remaining === 7, pa.body);
    const g = await send('eng1', 'POST', `/import/${ba.id}/decide`, { acceptGreen: true });
    check('«Принять зелёные» — 7 пар, осталось решить 0', g.body.batch.remaining === 0 && g.body.rows.every((r: any) => r.decision === 'accepted'), g.body.batch);
    const ap1 = await send('eng1', 'POST', `/import/${ba.id}/apply`, {});
    check('применить — только «Миграция тегов» (403)', ap1.status === 403, ap1);
    const ap = await send('eng2', 'POST', `/import/${ba.id}/apply`, { comment: 'первая ревизия' });
    const dA = await raw.tagDesignation.findMany({ where: { projectId: 'p1', scheme: 'PROJECT', status: 'confirmed' } });
    const bA = await raw.tagImportBatch.findUnique({ where: { id: ba.id } });
    check('rev A применён: обозначения знают реестр и строку, снимок «до» в пакете', ap.status === 200 && dA.length === 7 && dA.every((d: any) => d.registryId === ov.id && d.importRowId) && !!bA.snapshotJson && JSON.parse(bA.snapshotJson).positions.length === 7 && bA.appliedByName === 'Ведущий 2', { ap: ap.body, n: dA.length });
    const o1 = await send('eng1', 'GET', `/positions/${v11.id}/project-tag-origin`);
    check('значок «i»: реестр, ревизия, файл, строка, кто принял и применил', o1.body.current?.registry === 'Реестр ОВ' && o1.body.current.revision === 'A' && o1.body.current.rowNo === 4 && o1.body.current.decidedByName === 'Инженер 1' && o1.body.current.appliedByName === 'Ведущий 2' && o1.body.current.batchNo === 1, o1.body);
    const again = await send('eng1', 'POST', '/import/plan', { fileName: 'Реестр_ОВ_revA.xlsx', contentBase64: fileA, registryId: ov.id });
    check('тот же файл: «уже применён в пакете №1», строки без изменений серые, решать нечего', again.body.batch.summary.alreadyApplied?.no === 1 && again.body.rows.every((r: any) => r.change === 'same' && r.color === 'gray') && again.body.batch.remaining === 0, again.body.batch.summary);
    await send('eng1', 'POST', `/import/${again.body.batch.id}/cancel`, {});

    console.log('── 3) блокировка на реестр');
    const revB = [
      revA[0], ['10SAT60AH001_KN02', 'Вентилятор', 'U001-V01'], revA[2], revA[3], revA[4], revA[5],
      ['10SAT60AH001_KD10', 'Шумоглушитель', ''], ['10SAT60AA101', 'Насос', ''],
    ];
    const fileB = xlsx(revB);
    const pb = await send('eng1', 'POST', '/import/plan', { fileName: 'Реестр_ОВ_revB.xlsx', contentBase64: fileB, registryId: ov.id });
    const bb = pb.body.batch;
    check('план rev B принадлежит Инженеру 1', pb.status === 200 && bb.lock?.holderName === 'Инженер 1', bb);
    const lockPlan = await send('eng3', 'POST', '/import/plan', { fileName: 'Реестр_ОВ_revB.xlsx', contentBase64: fileB, registryId: ov.id });
    check('второй пакет того же реестра — 409 «ведёт Инженер 1»', lockPlan.status === 409 && lockPlan.body.lockedBy === 'Инженер 1' && lockPlan.body.code === 'IMPORT_LOCKED', lockPlan);
    const lockDecide = await send('eng3', 'POST', `/import/${bb.id}/decide`, { acceptGreen: true });
    check('чужой пакет — только смотреть: решение 423', lockDecide.status === 423 && /можно только смотреть/.test(lockDecide.body.error), lockDecide);
    const fileK = xlsx([['10SAT60AH001', 'Установка П1', '25017-U001']]);
    const pk = await send('eng3', 'POST', '/import/plan', { fileName: 'Реестр_КИП_revA_частичный.xlsx', contentBase64: fileK, registryId: kip.id });
    check('другой реестр (КИП) ведётся параллельно; тот же тег у той же позиции — второй источник', pk.status === 200 && pk.body.rows[0].change === 'second-source' && pk.body.rows[0].decision === 'accepted', pk.body);
    const tk0 = await send('eng3', 'POST', `/import/${bb.id}/takeover`, {});
    check('«Продолжить за него» раньше 8 часов — 423', tk0.status === 423, tk0);
    await raw.tagImportBatch.update({ where: { id: bb.id }, data: { lastActionAt: new Date(Date.now() - 9 * 3600 * 1000) } });
    const tk1 = await send('eng3', 'POST', `/import/${bb.id}/takeover`, {});
    check('через 8 часов без действий — пакет переходит к Инженеру 3', tk1.status === 200 && tk1.body.batch.lock.holderName === 'Инженер 3', tk1.body.batch);
    const was1 = await send('eng1', 'POST', `/import/${bb.id}/decide`, { acceptGreen: true });
    check('прежний владелец теперь только смотрит (423)', was1.status === 423, was1);
    const rel0 = await send('eng1', 'POST', `/import/${bb.id}/takeover`, { release: true });
    const rel = await send('admin', 'POST', `/import/${bb.id}/takeover`, { release: true });
    check('снять блокировку раньше — только администратор (403 → 200)', rel0.status === 403 && rel.status === 200, { rel0, rel: rel.status });
    const tk2 = await send('eng1', 'POST', `/import/${bb.id}/takeover`, {});
    const jr = (await send('eng1', 'GET', '/journal')).body.history;
    check('после снятия блокировки Инженер 1 продолжает; журнал: «продолжил за него», «снял блокировку»', tk2.body.batch.lock.holderName === 'Инженер 1' && jr.some((h: any) => h.kind === 'lk.import-takeover') && jr.some((h: any) => h.kind === 'lk.import-unlock'), tk2.body.batch);

    const fx2 = await pos({ level: 'aggregate', classCode: 'F', parentId: u1.id, name: 'Фильтр 2' });
    await pos({ level: 'aggregate', classCode: 'F', parentId: u1.id, name: 'Фильтр 3' });
    await send('eng1', 'DELETE', `/positions/${fx2.id}`);
    const cmp = await send('eng1', 'POST', '/compact', { unitNo: 1, apply: true });
    check('пакет держит свои установки: уплотнение номеров в U001 ждёт пакета (409)', cmp.status === 409 && /пакет реестра/.test(cmp.body.error), cmp);

    console.log('── 1, 2, 5) rev B: что поменялось и решения');
    const rows = tk2.body.rows;
    const byTag = (t: string) => rows.find((r: any) => r.tag === t);
    const wd = rows.find((r: any) => r.change === 'withdrawn');
    check('rev B против rev A: 5 без изменений, 1 переименован, 2 без пары, 1 снят', rows.filter((r: any) => r.change === 'same').length === 5 && byTag('10SAT60AH001_KN02').change === 'renamed' && byTag('10SAT60AH001_KD10').change === 'nopair' && wd?.tag === '10SAT60AH002_KT10', rows.map((r: any) => [r.tag, r.change, r.decision]));
    check('снимается 1 из 7 (14 % > 5 %) — по умолчанию «Оставить до ответа», стопа нет', wd.decision === 'keep' && !tk2.body.batch.summary.stop && tk2.body.batch.summary.withdraw.count === 1, tk2.body.batch.summary);
    const ren = byTag('10SAT60AH001_KN02');
    const other = await send('eng1', 'POST', `/import/${bb.id}/decide`, { rows: [{ id: ren.id, decision: 'accepted', positionId: k11.id }] });
    check('«Другая позиция» с другим кодом без причины — 422', other.status === 422 && /нужна причина/.test(other.body.error), other);
    const badW = await send('eng1', 'POST', `/import/${bb.id}/decide`, { rows: [{ id: ren.id, decision: 'withdraw' }] });
    check('«Снять» — только для снятого тега (422)', badW.status === 422, badW);
    const noOwner = await send('eng1', 'POST', `/import/${bb.id}/decide`, { rows: [{ id: byTag('10SAT60AH001_KD10').id, decision: 'create' }] });
    check('«Создать кандидата» без владельца и кода — 422', noOwner.status === 422, noOwner);
    const dec = await send('eng1', 'POST', `/import/${bb.id}/decide`, { rows: [
      { id: ren.id, decision: 'accepted' },
      { id: byTag('10SAT60AH001_KD10').id, decision: 'create', ownerId: u1.id, classCode: 'G' },
      { id: byTag('10SAT60AA101').id, decision: 'foreign', reason: 'насос — не наша поставка' },
      { id: wd.id, decision: 'withdraw' },
    ] });
    check('решения записаны: Принять, Создать кандидата, Не наше, Снять; осталось 0', dec.status === 200 && dec.body.batch.remaining === 0, dec.body.batch ?? dec.body);
    const pre = await send('eng1', 'GET', `/import/${bb.id}/preview-apply`);
    check('шаг 5: переименований 1, снятий 1, кандидатов 1, вне поставки 1', pre.body.counts.renamed === 1 && pre.body.counts.withdrawn === 1 && pre.body.counts.created === 1 && pre.body.counts.foreign === 1, pre.body);
    const apB = await send('eng2', 'POST', `/import/${bb.id}/apply`, {});
    const cand = await raw.tagPosition.findFirst({ where: { projectId: 'p1', source: 'registry' } });
    const oldV = await raw.tagDesignation.findFirst({ where: { positionId: v11.id, valueNorm: '10SAT60AH001_KN01' } });
    const wdD = await raw.tagDesignation.findFirst({ where: { positionId: f21.id, valueNorm: '10SAT60AH002_KT10' } });
    check('rev B применён: новый тег основной, прежний — «заменён»; снятый — withdrawn, основным снова внутренний', apB.status === 200 && (await tagOf(v11.id)) === '10SAT60AH001_KN02' && oldV.status === 'superseded' && wdD.status === 'withdrawn' && (await tagOf(f21.id)) === '', { apB: apB.body, oldV: oldV?.status, wd: wdD?.status });
    check('кандидат «по реестру»: черновик у U001 с проектным тегом', cand && cand.status === 'draft' && cand.code === 'U001-G01' && cand.projectTag === '10SAT60AH001_KD10', cand);
    const o2 = await send('eng1', 'GET', `/positions/${v11.id}/project-tag-origin`);
    check('«i» после rev B: сейчас rev B, ниже — цепочка прежних значений', o2.body.current?.revision === 'B' && o2.body.chain.some((c: any) => c.value === '10SAT60AH001_KN01' && c.status === 'superseded'), o2.body);

    console.log('── 1) ревизия старше, та же буква, слишком много снятий, частичный');
    const fileA2 = xlsx([...revA, ['10SAT60AH001_KP01', 'Шумоглушитель', '']]);
    const old = await send('eng1', 'POST', '/import/plan', { fileName: 'Реестр_ОВ_revA.xlsx', contentBase64: fileA2, registryId: ov.id });
    check('ревизия A старше применённой B — отказ и что откатить', old.status === 409 && old.body.code === 'REVISION_OLDER' && old.body.rollbackChain.length === 1 && old.body.rollbackChain[0].revision === 'B', old);
    const fileB2 = xlsx([...revB, ['10SAT60AH001_KP01', 'Шумоглушитель', '']]);
    const sl = await send('eng1', 'POST', '/import/plan', { fileName: 'Реестр_ОВ_revB.xlsx', contentBase64: fileB2, registryId: ov.id });
    check('та же буква B, другое содержимое — стоп с обязательным комментарием', sl.status === 200 && sl.body.batch.summary.stop?.kind === 'same-letter', sl.body.batch.summary);
    const slDec = await send('eng1', 'POST', `/import/${sl.body.batch.id}/decide`, { acceptGreen: true });
    const slC0 = await send('eng1', 'POST', `/import/${sl.body.batch.id}/continue`, { comment: '' });
    const slC = await send('eng1', 'POST', `/import/${sl.body.batch.id}/continue`, { comment: 'проектировщик переслал исправленный файл под той же буквой' });
    check('до комментария решений нет (409), без текста — 422, с текстом — дальше', slDec.status === 409 && slC0.status === 422 && slC.status === 200 && !slC.body.batch.summary.stop, { slDec: slDec.status, slC0: slC0.status });
    check('«Не наше» запомнилось: насос в следующем файле — сразу вне поставки', slC.body.rows.find((r: any) => r.tag === '10SAT60AA101')?.change === 'foreign', slC.body.rows.map((r: any) => [r.tag, r.change]));
    await send('eng1', 'POST', `/import/${sl.body.batch.id}/cancel`, {});
    const fileC1 = xlsx([revA[0], ['10SAT60AH001_KN02', 'Вентилятор', 'U001-V01']]);
    const many = await send('eng1', 'POST', '/import/plan', { fileName: 'Реестр_ОВ_revC.xlsx', contentBase64: fileC1, registryId: ov.id });
    check('полный реестр снимает больше 20 % — стоп «файл не тот или неполный»', many.body.batch.summary.stop?.kind === 'withdraw' && many.body.batch.summary.withdraw.share > 0.2, many.body.batch.summary);
    await send('eng1', 'POST', `/import/${many.body.batch.id}/cancel`, {});
    const part = await send('eng1', 'POST', '/import/plan', { fileName: 'Реестр_ОВ_revC_частичный.xlsx', contentBase64: fileC1, registryId: ov.id });
    const partW = part.body.rows.filter((r: any) => r.change === 'withdrawn');
    check('частичный (только U001): U002 не снимается; снятое в U001 — «Оставить до ответа»', part.body.batch.scope === 'partial' && !part.body.batch.summary.stop && partW.every((r: any) => r.decision === 'keep' && r.position?.unitNo === 1) && !partW.some((r: any) => /AH002/.test(r.tag)), partW.map((r: any) => r.tag));
    await send('eng1', 'POST', `/import/${part.body.batch.id}/cancel`, {});

    console.log('── 2) два реестра — один тег');
    const pkView = await send('eng3', 'GET', `/import/${pk.body.batch.id}`);
    const two = await send('eng3', 'POST', `/import/${pk.body.batch.id}/decide`, { rows: [{ id: pkView.body.rows[0].id, decision: 'accepted', positionId: u2.id, reason: 'другая установка' }] });
    check('тег ОВ на другой позиции из реестра КИП — «спорный: два источника» (422)', two.status === 422 && /два источника/.test(two.body.error), two);
    const apK = await send('eng2', 'POST', `/import/${pk.body.batch.id}/apply`, {});
    const dU1 = await raw.tagDesignation.findFirst({ where: { positionId: u1.id, status: 'confirmed' } });
    check('реестр КИП подтвердил тег ОВ: у обозначения второй источник, владелец — ОВ', apK.status === 200 && dU1.registryId === ov.id && JSON.parse(dU1.sourcesJson).some((s: any) => s.registryId === kip.id), { apK: apK.body, d: dU1 });

    console.log('── 6) «Запрос проектировщику» и ответы');
    const fileC = xlsx([revA[0], ['10SAT60AH001_KN02', 'Вентилятор', 'U001-V01'], revA[2], revA[3], ['10SAT60AH001_KD10', 'Шумоглушитель', ''], revA[4], revA[5], ['10SAT60AH002_KT10', 'Фильтр', 'U002-F01'], ['10SAT60AH001_KP01', 'Шумоглушитель 2', '']]);
    const pc = await send('eng1', 'POST', '/import/plan', { fileName: 'Реестр_ОВ_revC.xlsx', contentBase64: fileC, registryId: ov.id });
    const rc = (t: string) => pc.body.rows.find((r: any) => r.tag === t);
    check('rev C: тег фильтру П2 вернулся (новый), KP01 без пары', rc('10SAT60AH002_KT10')?.change === 'new' && rc('10SAT60AH001_KP01')?.change === 'nopair', pc.body.rows.map((r: any) => [r.tag, r.change]));
    await send('eng1', 'POST', `/import/${pc.body.batch.id}/decide`, { rows: [
      { id: rc('10SAT60AH002_KT10').id, decision: 'question', question: 'Тег фильтра П2 снимали в rev B, вернули в rev C — это он?' },
      { id: rc('10SAT60AH001_KP01').id, decision: 'question', question: 'Второго шумоглушителя у нас нет: это тот же KD10?' },
    ] });
    const qx = await send('eng1', 'POST', `/import/${pc.body.batch.id}/questions`, {});
    const req = await raw.tagIssueBatch.findFirst({ where: { projectId: 'p1', kind: 'request' } });
    check('«Запрос» выгружен: 2 вопроса, выдача записана (kind request), внутренние теги заморожены', qx.status === 200 && qx.body.questions === 2 && req && (await raw.tagPosition.findUnique({ where: { id: f21.id } })).issuedAt, qx.body.error || { q: qx.body.questions });
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(Buffer.from(qx.body.contentBase64, 'base64') as any);
    const wq = wb.getWorksheet('Вопросы')!;
    const hidden = wq.getColumn(1).hidden;
    const dv = wq.getCell('J2').dataValidation;
    check('лист «Вопросы»: скрытый ключ, «Ответ» со списком; лист «Без проектного тега»; цен нет', hidden && dv?.type === 'list' && /согласен/.test(String(dv.formulae?.[0])) && !!wb.getWorksheet('Без проектного тега') && !JSON.stringify(wq.getSheetValues()).match(/цен|стоимост/i), { hidden, dv });
    for (let i = 2; i <= wq.rowCount; i++) {
      const tag = String(wq.getCell(`B${i}`).value);
      wq.getCell(`J${i}`).value = tag === '10SAT60AH002_KT10' ? 'согласен' : 'исправим в следующей ревизии';
      wq.getCell(`K${i}`).value = 'ответ проектировщика';
    }
    const back = Buffer.from(await wb.xlsx.writeBuffer()).toString('base64');
    const ans = await send('eng1', 'POST', '/import/answers', { fileName: 'Запрос — ответ.xlsx', contentBase64: back });
    check('возврат «Запроса»: строки узнаны по ключу, «согласен» — принятая пара', ans.status === 200 && ans.body.answered === 2 && ans.body.agreed === 1 && ans.body.view.rows.find((r: any) => r.tag === '10SAT60AH002_KT10').decision === 'accepted', ans.body.error || { a: ans.body.answered, g: ans.body.agreed });
    const apC = await send('eng2', 'POST', `/import/${pc.body.batch.id}/apply`, {});
    check('rev C применён: фильтр П2 снова с проектным тегом', apC.status === 200 && (await tagOf(f21.id)) === '10SAT60AH002_KT10', apC.body);

    console.log('── 6) «обещано в rev C», четыре глаза для АЭС');
    await raw.tagSettings.upsert({ where: { projectId: 'p1' }, create: { projectId: 'p1', nuclear: true }, update: { nuclear: true } });
    await raw.tagPosition.update({ where: { id: k11.id }, data: { attrsJson: JSON.stringify({ safetyClass: '2' }) } });
    const fileD = xlsx([revA[0], ['10SAT60AH001_KN02', 'Вентилятор', 'U001-V01'], revA[2], ['10SAT60AH001_KA11', 'Клапан', 'U001-K01'], ['10SAT60AH001_KD10', 'Шумоглушитель', ''], revA[4], revA[5], ['10SAT60AH002_KT10', 'Фильтр', 'U002-F01'], ['10SAT60AH001_KP01', 'Шумоглушитель 2', '']]);
    const pd = await send('eng2', 'POST', '/import/plan', { fileName: 'Реестр_ОВ_revD.xlsx', contentBase64: fileD, registryId: ov.id });
    const rd = (t: string) => pd.body.rows.find((r: any) => r.tag === t);
    check('rev D: обещанное в rev C не исправлено — вопрос снова открыт с пометкой', rd('10SAT60AH001_KP01')?.decision === 'question' && /Обещано в rev C/.test(rd('10SAT60AH001_KP01').question), rd('10SAT60AH001_KP01'));
    const kr = rd('10SAT60AH001_KA11');
    check('клапан АЭС переименован: строка с отметкой АЭС, массово не принимается', kr?.change === 'renamed' && kr.nuclear, kr);
    const noWhy = await send('eng2', 'POST', `/import/${pd.body.batch.id}/decide`, { rows: [{ id: kr.id, decision: 'accepted' }] });
    await send('eng2', 'POST', `/import/${pd.body.batch.id}/decide`, { rows: [{ id: kr.id, decision: 'accepted', reason: 'сверено с перечнем АЭС, канал 1' }] });
    const fe = await send('eng2', 'POST', `/import/${pd.body.batch.id}/apply`, {});
    check('позиция АЭС — только с комментарием; проект АЭС: подтверждавший не применяет (четыре глаза)', noWhy.status === 422 && fe.status === 403 && /четырёх глаз/.test(fe.body.error), { noWhy: noWhy.status, fe });
    const apD = await send('admin', 'POST', `/import/${pd.body.batch.id}/apply`, {});
    check('другой человек применил пакет АЭС', apD.status === 200 && (await tagOf(k11.id)) === '10SAT60AH001_KA11', apD.body);
    await raw.tagSettings.update({ where: { projectId: 'p1' }, data: { nuclear: false } });

    console.log('── 4) откат: по порядку, комментарий, изменённые после, к переизданию');
    const rbC = await send('eng2', 'POST', `/import/${pc.body.batch.id}/rollback`, { comment: 'не тот' });
    check('откат не по порядку — 409 (сначала rev D)', rbC.status === 409 && /обратном порядке/.test(rbC.body.error), rbC);
    const kp = await send('eng1', 'POST', '/issue', { kind: 'kp', target: 'Заказчик', drafts: 'mark' });
    check('после rev D выдано КП; кандидат «по реестру» (не утверждён) в КП не попал', kp.status === 200 && !(await raw.tagIssue.findFirst({ where: { batchId: kp.body.batch.id, positionId: cand.id } })), kp.body);
    // вентилятор после rev D переименовали вручную (другим путём) — откат rev B тронет его только явным решением
    await raw.tagPosition.update({ where: { id: v11.id }, data: { projectTag: '10SAT60AH001_KN02X' } });
    const plan = await send('eng2', 'GET', `/import/${pd.body.batch.id}/rollback-plan`);
    check('«было → станет»: клапан KA11 → KA10; выдачи после пакета видны', plan.body.rows.some((r: any) => r.positionId === k11.id && r.now === '10SAT60AH001_KA11' && r.will === '10SAT60AH001_KA10') && plan.body.issuedAfter.length === 1, plan.body);
    const rb0 = await send('eng2', 'POST', `/import/${pd.body.batch.id}/rollback`, { confirm: true });
    const rb1 = await send('eng2', 'POST', `/import/${pd.body.batch.id}/rollback`, { comment: 'клапан не меняли' });
    const rb2 = await send('eng2', 'POST', `/import/${pd.body.batch.id}/rollback`, { comment: 'клапан не меняли', confirm: true });
    const kpBatch = await raw.tagIssueBatch.findUnique({ where: { id: kp.body.batch.id } });
    check('откат: без комментария 422; после выдачи — подтверждение (409), затем откат; КП — к переизданию', rb0.status === 422 && rb1.status === 409 && rb1.body.code === 'ISSUED_AFTER' && rb2.status === 200 && (await tagOf(k11.id)) === '10SAT60AH001_KA10' && kpBatch.reissue && /откачен/.test(kpBatch.reissueNote), { rb2: rb2.body, kp: kpBatch });
    const plC = await send('eng2', 'GET', `/import/${pc.body.batch.id}/rollback-plan`);
    check('позиция, изменённая после применения, — отдельным списком', plC.body.changedAfter.length === 0 || plC.body.changedAfter.every((r: any) => r.positionId), plC.body);
    await raw.tagPosition.update({ where: { id: f21.id }, data: { projectTag: '10SAT60AH002_KT10X' } });
    const plC2 = await send('eng2', 'GET', `/import/${pc.body.batch.id}/rollback-plan`);
    const rbC1 = await send('eng2', 'POST', `/import/${pc.body.batch.id}/rollback`, { comment: 'вернёмся к rev B', confirm: true });
    check('откат rev C без явного решения не трогает позицию, изменённую после применения', plC2.body.changedAfter.some((r: any) => r.positionId === f21.id) && rbC1.status === 200 && rbC1.body.skipped.includes(f21.id) && (await tagOf(f21.id)) === '10SAT60AH002_KT10X', { pl: plC2.body.changedAfter, rb: rbC1.body });
    const rbB = await send('eng2', 'POST', `/import/${bb.id}/rollback`, { comment: 'вернёмся к rev A', confirm: true, includeChanged: [v11.id] });
    const candAfter = await raw.tagPosition.findUnique({ where: { id: cand.id } });
    check('откат rev B: вентилятор снова KN01 (изменённый — по явному решению), кандидат по реестру — void, не удалён', rbB.status === 200 && (await tagOf(v11.id)) === '10SAT60AH001_KN01' && candAfter?.status === 'void', { rbB: rbB.body, cand: candAfter?.status });
    const hist = (await send('eng1', 'GET', '/journal')).body.history;
    check('в журнале откат с комментарием', hist.some((h: any) => h.kind === 'lk.import-rolledback' && /вернёмся к rev A/.test(h.reason)));
    const reB = await send('eng1', 'POST', '/import/plan', { fileName: 'Реестр_ОВ_revB.xlsx', contentBase64: fileB, registryId: ov.id });
    const rb = (t: string) => reB.body.rows.find((r: any) => r.tag === t);
    check('тот же файл после отката открывается с прежними решениями', rb('10SAT60AH001_KN02')?.decision === 'accepted' && rb('10SAT60AH001_KD10')?.decision === 'create' && rb('10SAT60AH001_KD10')?.ownerId === u1.id, reB.body.rows.map((r: any) => [r.tag, r.decision]));
    await send('eng1', 'POST', `/import/${reB.body.batch.id}/cancel`, {});

    console.log('── 2) «Ждёт XML» и 1) «не та маска» (второй проект)');
    const send2 = sendTo('p2');
    const w = await send2('eng1', 'POST', '/import/plan', { fileName: 'Реестр_revA.xlsx', contentBase64: xlsx([['30SAT01AH001', 'Установка', '30001-U001'], ['30SAT01AH001_KN01', 'Вентилятор', 'U001-V01']]) });
    check('позиций ещё нет — пакет «Ждёт XML», маска заведена, строки сохранены', w.status === 200 && w.body.batch.status === 'waiting-xml' && w.body.batch.summary.maskVersion === 1 && w.body.rows.length === 2, w.body.batch);
    const wd0 = await send2('eng1', 'POST', `/import/${w.body.batch.id}/decide`, { acceptGreen: true });
    check('пока ждёт XML — решений нет (409)', wd0.status === 409, wd0);
    const pu = (await send2('eng1', 'POST', '/positions', { level: 'unit', name: 'П1' })).body.position;
    await send2('eng1', 'POST', '/positions', { level: 'aggregate', classCode: 'V', parentId: pu.id, name: 'Вентилятор' });
    const wl = await send2('eng1', 'GET', '/import');
    check('после XML LKIN спрашивает «Есть реестр rev A, сопоставить?»', wl.body.waiting.length === 1 && wl.body.waiting[0].canMatch && wl.body.waiting[0].revision === 'A', wl.body.waiting);
    const wm = await send2('eng1', 'POST', `/import/${w.body.batch.id}/rematch`, {});
    check('сопоставлено: пакет в работе, 2 зелёных якоря', wm.status === 200 && wm.body.batch.status === 'planned' && wm.body.rows.filter((r: any) => r.color === 'green').length === 2, wm.body);
    await send2('eng1', 'POST', `/import/${w.body.batch.id}/cancel`, {});
    const badFile = xlsx([['AHU-001', 'Установка', ''], ['AHU-001-FAN-01', 'Вентилятор', ''], ['AHU-001-FLT-01', 'Фильтр', ''], ['AHU-002', 'Установка', ''], ['AHU-002-FAN-01', 'Вентилятор', ''], ['AHU-002-FLT-01', 'Фильтр', '']]);
    const mk = await send2('eng1', 'POST', '/import/plan', { fileName: 'Реестр_revB.xlsx', contentBase64: badFile });
    check('меньше 80 % строк по маске — стоп с выбором', mk.body.batch.summary.stop?.kind === 'mask' && mk.body.batch.summary.lowParse, mk.body.batch.summary);
    const mkC = await send2('eng1', 'POST', `/import/${mk.body.batch.id}/continue`, { comment: 'всё равно' });
    const mk403 = await send2('eng1', 'POST', '/masks', { batchId: mk.body.batch.id, note: 'новая маска' });
    const mk200 = await send2('eng2', 'POST', '/masks', { batchId: mk.body.batch.id, note: 'проектировщик сменил маску' });
    check('«сменилась маска»: комментарием стоп не снять; новую версию заводит право «Схемы и справочники»', mkC.status === 409 && mk403.status === 403 && mk200.status === 200 && mk200.body.mask.version === 2 && mk200.body.view === null, { mkC: mkC.status, mk403: mk403.status, mk200: mk200.body });
    const mkR = await send2('eng1', 'POST', `/import/${mk.body.batch.id}/rematch`, { maskChanged: true });
    check('разбор заново по маске v2: стопа нет, автоподтверждения нет (зелёных нет)', mkR.status === 200 && !mkR.body.batch.summary.stop && mkR.body.batch.maskVersion === 2 && !mkR.body.rows.some((r: any) => r.color === 'green'), mkR.body.batch.summary);
    await send2('eng1', 'POST', `/import/${mk.body.batch.id}/cancel`, {});

    console.log('── 7) старый пакет (до ревизий) открывается и откатывается как раньше');
    const legacyId = 'legacy-1';
    await raw.tagImportBatch.create({ data: { id: legacyId, projectId: 'p2', fileName: 'старый.xlsx', sha256: 'x', status: 'applied', summaryJson: JSON.stringify({ rows: 1, superseded: [] }), createdById: 'u1', createdByName: 'Инженер 1', appliedById: 'u2', appliedAt: new Date() } });
    await raw.tagImportRow.create({ data: { batchId: legacyId, rowNo: 3, rawValue: '30SAT01AH001', valueNorm: '30SAT01AH001', positionId: pu.id, color: 'green', decision: 'accepted', rule: 'anchor-vendor' } });
    await raw.tagDesignation.create({ data: { projectId: 'p2', positionId: pu.id, scheme: 'PROJECT', value: '30SAT01AH001', valueNorm: '30SAT01AH001', status: 'confirmed', uniqueKey: 'P:30SAT01AH001', batchId: legacyId } });
    await raw.tagPosition.update({ where: { id: pu.id }, data: { projectTag: '30SAT01AH001' } });
    const lv = await send2('eng1', 'GET', `/import/${legacyId}`);
    const ll = await send2('eng1', 'GET', '/import');
    check('старый пакет открывается: строки, решение «Принять», без реестра', lv.status === 200 && lv.body.batch.registry === null && lv.body.rows[0].decision === 'accepted' && ll.body.batches.some((b: any) => b.id === legacyId), lv.body);
    const lr = await send2('eng2', 'POST', `/import/${legacyId}/rollback`, { comment: 'проверка старого пакета' });
    check('старый пакет откатывается по-старому (без снимка)', lr.status === 200 && lr.body.removed === 1 && !(await raw.tagPosition.findUnique({ where: { id: pu.id } })).projectTag, lr.body);

    const vw = await send('viewer', 'POST', `/import/${bb.id}/decide`, { acceptGreen: true });
    check('без права правки решений нет (403)', vw.status === 403, vw);

    console.log(`\nВСЕ ПРОВЕРКИ ПРОЙДЕНЫ (${checks})`);
  } finally {
    if (server) await new Promise<void>((r) => server.close(() => r()));
    await raw.$disconnect().catch(() => {});
    fs.rmSync(root, { recursive: true, force: true });
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
