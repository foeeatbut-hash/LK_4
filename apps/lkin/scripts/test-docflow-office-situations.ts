/**
 * Ситуации панели «Офис» из макета OfficeScenarios, доделанные во втором круге
 * (notes/V1.md, раздел 1 «Не внесено»; notes/G1.md):
 *  1. «Начать ревизию B» — буква на кнопке и копия файла A в новый файл B
 *     (план создания файлов «из прежней ревизии»);
 *  2. выгрузка с ревизией в имени «<шифр>_<ревизия>»;
 *  3. подбор скопировали в новый проект — документ не копируется молча;
 *  4. данные поменялись после выпуска — «есть изменения для ревизии B»;
 *  5. бланк старого вида — предложение перевести на шаблон;
 *  и блокировка «На проверку» при замечаниях без ответа (макет Docflow).
 * Настоящая SQLite и настоящий express, как в test-docflow-create-files.
 *
 * Запуск: npx tsx scripts/test-docflow-office-situations.ts
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import express from 'express';
import { bootstrapLocalDatabase } from '../server/databaseBootstrap.js';
import { setBroadcaster, setPrisma } from '../server/context.js';
import { registerProjectFolderBindingRoutes } from '../server/routes/projectFolderBindings.js';
import { registerDocflowCreateFileRoutes } from '../server/routes/docflowCreateFiles.js';
import { registerVdrRoutes } from '../server/routes/vdr.js';
import { registerBuilderRoutes } from '../server/routes/builder.js';
import { registerDocflowRoutes } from '../server/routes/docflow.js';
import { blankEngineOf } from '../src/lib/blankTemplateXlsx.js';
import { copyDocQuestion, COPY_DOC_OPTIONS } from '../src/components/builder/copyList.js';
import { pathKeyOf } from '../server/docflowLinks.js';
import { nextWorkingRevision, DEFAULT_REVISION_RULES, normalizeRevisionRules } from '../shared/docflow/revisions.js';
import { exportFileName } from '../shared/docflow/archive.js';
import { pendingChangesNote } from '../src/components/docflow/useIssuedChanges.js';
import { laterAnswer, unanswered } from '../src/components/vdr/RemarksSheet.js';

const require = createRequire(import.meta.url);
const { PrismaClient } = require('../prisma-clients/client-sqlite');
const { PrismaBetterSqlite3 } = require('@prisma/adapter-better-sqlite3');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flux-docflow-office-situations-'));
const file = path.join(dir, 'fixture.sqlite');
const db = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: `file:${file}` }) });
let passed = 0;
const check = (name: string, value: unknown, detail?: unknown) => { assert.ok(value, `${name}${detail === undefined ? '' : `: ${JSON.stringify(detail)}`}`); passed++; console.log(`✓ ${name}`); };
const WORK = 'a'.repeat(64);
const SHA_A = 'e'.repeat(64);

async function main() {
  // ── 1. Буква на кнопке «Начать ревизию …» — тот же расчёт, что у сервера ──
  const rules = DEFAULT_REVISION_RULES;
  check('после A — B', nextWorkingRevision(rules, 'A') === 'B');
  check('после H — J (I пропускается)', nextWorkingRevision(rules, 'H') === 'J');
  check('после N — P (O пропускается)', nextWorkingRevision(rules, 'N') === 'P');
  check('после Z — первая цифровая', nextWorkingRevision(rules, 'Z') === '0');
  check('после цифровой — следующая цифра', nextWorkingRevision(rules, '3') === '4');
  check('«утвердить» после буквы — цифровая', nextWorkingRevision(rules, 'C', true) === '0');
  check('русская «А» читается как латинская A', nextWorkingRevision(rules, 'А') === 'B');
  check('кириллица не из схемы — следующей нет', nextWorkingRevision(rules, 'Б') === null);
  check('своя схема проекта учитывается', nextWorkingRevision(normalizeRevisionRules({ letters: 'ACE' }), 'A') === 'C');

  // ── 2. Имя выгрузки «<шифр>_<ревизия>» ──
  check('выгрузка: шифр_ревизия и расширение файла', exportFileName('3700-B01-E02-001', 'B', '3700-B01-E02-001_B.docx') === '3700-B01-E02-001_B.docx');
  check('выгрузка PDF: «<шифр>_<ревизия>.pdf»', exportFileName('3700-B01-E02-001', 'A', 'x.docx', 'pdf') === '3700-B01-E02-001_A.pdf');
  check('выгрузка: файл без ревизии в имени получает её', exportFileName('3700-B01-E02-001', 'C', 'Бланк.xlsx') === '3700-B01-E02-001_C.xlsx');
  check('выгрузка: запрещённые знаки шифра заменены', exportFileName('a/b:c', 'A', 'f.xlsx') === 'a-b-c_A.xlsx');
  check('выгрузка без шифра — имя файла', exportFileName('', 'A', 'Бланк.xlsx') === 'Бланк_A.xlsx');

  // ── 4. Пометка «есть изменения для ревизии B» ──
  check('изменений нет — пометки нет', pendingChangesNote('A', 'B', 0) === '' && pendingChangesNote('A', 'B', null) === '');
  check('изменения есть — «есть изменения для ревизии B»', /^Есть изменения для ревизии B: .*после выпуска A \(2\)/.test(pendingChangesNote('A', 'B', 2)), pendingChangesNote('A', 'B', 2));
  check('выпущенный файл не меняется — так и сказано', /Выпущенный файл не меняется/.test(pendingChangesNote('A', 'B', 1)));

  // ── 5. Бланк старого вида: генератор ведомости ──
  check('новая ведомость — по шаблону', blankEngineOf({}, false) === 'template');
  check('выпущенная без выбора — старого вида (прежний генератор)', blankEngineOf({}, true) === 'legacy');
  check('прежняя галочка в браузере для новой ведомости', blankEngineOf({}, false, true) === 'legacy');
  check('«Перевести на шаблон» запомнен у ведомости — сильнее выпусков и галочки', blankEngineOf({ blankEngine: 'template' }, true, true) === 'template');
  check('выбор «старым генератором» у ведомости', blankEngineOf({ blankEngine: 'legacy' }, false) === 'legacy');
  check('неизвестное значение не принимается', blankEngineOf({ blankEngine: 'x' }, false) === 'template');

  // ── Сервер ──
  const app = express(); app.use(express.json());
  app.use((req: any, _res, next) => {
    const id = String(req.headers['x-user'] || 'admin');
    req.authUser = id === 'admin' ? { id, role: 'ADMIN' } : { id, role: 'USER', permissions: JSON.stringify({ 'builder.edit': { enabled: true, until: null } }) };
    next();
  });
  registerProjectFolderBindingRoutes(app, { mayManage: async () => true });
  registerDocflowCreateFileRoutes(app);
  registerVdrRoutes(app as any, { chunkBytes: async () => 1024 });
  registerBuilderRoutes(app as any);
  registerDocflowRoutes(app as any);
  const server = await new Promise<any>(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const send = async (method: string, url: string, body?: any, user = 'admin') => {
    const response = await fetch(base + url, { method, headers: { 'content-type': 'application/json', 'x-user': user }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: response.status, body: await response.json().catch(() => ({})) as any };
  };
  const endpoint = '/api/docflow/create-files';
  try {
    await bootstrapLocalDatabase(file, db, fs.readFileSync('prisma/schema.prisma', 'utf8'), () => {});
    setPrisma(db); setBroadcaster(() => {});
    await db.user.create({ data: { id: 'admin', symbol: 'admin', name: 'Анна Админ', password: 'x', role: 'ADMIN' } });
    await db.project.create({ data: { id: 'a', name: 'А' } });
    await db.docRegister.create({ data: { id: 'reg-a', projectId: 'a', name: 'А', poNumber: '3700' } });
    await db.docflowSettings.create({ data: { projectId: 'a', config: JSON.stringify({ vdrTypes: [{ code: 'E02', titleRu: 'Вид', titleEn: '', template: 'templates/fixture.xlsx' }] }) } });
    const bind = await send('POST', '/api/explorer/project-bindings', { expectedRevision: 0, operation: { kind: 'upsert', binding: { locationKey: WORK, projectId: 'a', label: 'Рабочая', purpose: 'work', locator: { folderKey: WORK, anchors: [{ key: WORK, relativePath: '' }] } } } });
    check('рабочая папка проекта привязана', bind.status === 200, bind.body);

    // Строка «rev-b»: ревизия A выпущена с файлом, начата ревизия B (файла у B ещё нет)
    await db.docRegisterItem.create({ data: { id: 'rev-b', projectId: 'a', registerId: 'reg-a', contractorNo: '3700-B01-E02-001', vdrCode: 'E02', revision: 'B', status: 'DRAFT' } });
    await db.docFileLink.create({ data: { id: 'link-a', itemId: 'rev-b', projectId: 'a', revision: 'A', role: 'file', folderKey: WORK, relativePath: 'E02/3700-B01-E02-001_A.docx', fileName: '3700-B01-E02-001_A.docx', pathKey: pathKeyOf(WORK, 'E02/3700-B01-E02-001_A.docx'), sha256: SHA_A, size: 10 } });
    await db.docRegisterItemRevision.create({ data: { id: 'issue-a', itemId: 'rev-b', revision: 'A', reason: 'IFR', linkId: 'link-a', sha256: SHA_A, issuedKey: 'rev-b:A', authorId: 'admin' } });
    // Строка «fresh»: ничего не выпускалось
    await db.docRegisterItem.create({ data: { id: 'fresh', projectId: 'a', registerId: 'reg-a', contractorNo: '3700-B01-E02-002', vdrCode: 'E02', revision: 'A', status: 'DRAFT' } });

    const plain = await send('POST', `${endpoint}/plan`, { projectId: 'a', itemIds: ['rev-b'], format: 'docx' });
    check('без выбора — по шаблону, как раньше', plain.status === 200 && !plain.body.rows[0].source && plain.body.rows[0].template === 'templates/fixture.xlsx', plain.body);
    const copy = await send('POST', `${endpoint}/plan`, { projectId: 'a', itemIds: ['rev-b', 'fresh'], format: 'docx', fromRevision: true });
    const rowB = copy.body.rows?.find((r: any) => r.itemId === 'rev-b');
    const rowFresh = copy.body.rows?.find((r: any) => r.itemId === 'fresh');
    check('«из прежней ревизии»: источник — выпущенный файл A', copy.status === 200 && rowB?.source?.revision === 'A' && rowB.source.fileName === '3700-B01-E02-001_A.docx' && rowB.source.sha256 === SHA_A && rowB.source.binding?.locationKey === WORK, copy.body);
    check('новый файл — ревизия B по маске, расширение исходного файла', rowB?.fileName === '3700-B01-E02-001_B.docx' && rowB.relativePath === 'E02/3700-B01-E02-001_B.docx' && rowB.format === 'docx' && rowB.template === '' && rowB.revision === 'B');
    check('строка без выпущенного файла получает шаблон', rowFresh && !rowFresh.source && rowFresh.template === 'templates/fixture.xlsx' && rowFresh.fileName.endsWith('_A.xlsx'));
    check('неверный выбор источника отклоняется', (await send('POST', `${endpoint}/plan`, { projectId: 'a', itemIds: ['rev-b'], fromRevision: 'yes' })).status === 400);

    const claim = await send('POST', `${endpoint}/claim`, { projectId: 'a', planId: copy.body.id, files: [{ itemId: 'fresh', sha256: 'c'.repeat(64), size: 5 }, { itemId: 'rev-b', sha256: SHA_A, size: 10 }] });
    check('резерв копии принят', claim.status === 200, claim.body);
    const done = await send('POST', `${endpoint}/complete`, { projectId: 'a', planId: copy.body.id });
    const linkB = await db.docFileLink.findFirst({ where: { itemId: 'rev-b', revision: 'B', unlinkedAt: null } });
    check('файл B связан со строкой, отпечаток — выпущенного A', done.status === 200 && linkB?.fileName === '3700-B01-E02-001_B.docx' && linkB.sha256 === SHA_A, done.body);
    const linkA = await db.docFileLink.findUnique({ where: { id: 'link-a' } });
    check('связь файла A не тронута', !linkA.unlinkedAt && linkA.relativePath === 'E02/3700-B01-E02-001_A.docx');

    // Файл A потерян — копировать неоткуда: понятный отказ, а не пустой файл
    await db.docRegisterItem.create({ data: { id: 'lost', projectId: 'a', registerId: 'reg-a', contractorNo: '3700-B01-E02-003', vdrCode: 'E02', revision: 'B', status: 'DRAFT' } });
    await db.docFileLink.create({ data: { id: 'link-lost', itemId: 'lost', projectId: 'a', revision: 'A', role: 'file', folderKey: WORK, relativePath: 'E02/3700-B01-E02-003_A.docx', fileName: '3700-B01-E02-003_A.docx', pathKey: pathKeyOf(WORK, 'E02/3700-B01-E02-003_A.docx'), sha256: SHA_A, size: 10, lostAt: new Date() } });
    await db.docRegisterItemRevision.create({ data: { id: 'issue-lost', itemId: 'lost', revision: 'A', reason: 'IFR', linkId: 'link-lost', sha256: SHA_A, issuedKey: 'lost:A' } });
    const lost = await send('POST', `${endpoint}/plan`, { projectId: 'a', itemIds: ['lost'], fromRevision: true });
    check('файл A не найден — 409 с подсказкой про «Архив ревизий»', lost.status === 409 && /Архива ревизий/.test(lost.body.error || ''), lost.body);

    // ── Замечания без ответа держат «На проверку» (макет Docflow, лист замечаний) ──
    check('«Ответим позже» — ответ с причиной, замечание без ответа — нет', laterAnswer(' ждём завод ') === 'Ответим позже: ждём завод'
      && unanswered({ status: 'OPEN', answer: '' }) && !unanswered({ status: 'OPEN', answer: laterAnswer('ждём') }) && !unanswered({ status: 'ACCEPTED', answer: '' }));
    await db.docRegisterItem.create({ data: { id: 'chk', projectId: 'a', registerId: 'reg-a', contractorNo: '3700-B01-E02-010', vdrCode: 'E02', revision: 'B', status: 'DRAFT' } });
    const stamp = async () => (await db.docRegisterItem.findUnique({ where: { id: 'chk' } })).updatedAt.toISOString();
    const r1 = await send('POST', '/api/vdr/items/chk/remarks', { sheet: '1', text: 'Уточните класс фильтра' });
    check('замечание внесено', r1.status === 200 || r1.status === 201, r1.body);
    const blocked = await send('PUT', '/api/vdr/items/chk', { status: 'CHECK', expectedUpdatedAt: await stamp() });
    check('с замечанием без ответа «На проверку» — 409 с причиной', blocked.status === 409 && blocked.body.unanswered === 1 && /Ответим позже/.test(blocked.body.error || ''), blocked.body);
    check('статус не поменялся', (await db.docRegisterItem.findUnique({ where: { id: 'chk' } })).status === 'DRAFT');
    check('другие статусы не держатся', (await send('PUT', '/api/vdr/items/chk', { status: 'READY', expectedUpdatedAt: await stamp() })).status === 200);
    const remark = await db.docRemark.findFirst({ where: { itemId: 'chk' } });
    const later = await send('PUT', `/api/vdr/items/chk/remarks/${remark.id}`, { answer: laterAnswer('ждём данные завода'), status: 'OPEN', expectedVersion: remark.editVersion });
    check('«Ответим позже» записан, замечание открыто', later.status === 200 && (await db.docRemark.findUnique({ where: { id: remark.id } })).status === 'OPEN', later.body);
    const allowed = await send('PUT', '/api/vdr/items/chk', { status: 'CHECK', expectedUpdatedAt: await stamp() });
    check('после ответа «На проверку» проходит', allowed.status === 200 && allowed.body.item?.status === 'CHECK', allowed.body);

    // ── 3. Подбор скопировали в новый проект: документ не копируется молча ──
    await db.project.create({ data: { id: 'b', name: 'Новый проект' } });
    await db.project.create({ data: { id: 'closed', name: 'Закрытый' } });
    await db.projectMember.create({ data: { projectId: 'closed', userId: 'someone' } });
    const listRes = await send('POST', '/api/builder/lists', { projectId: 'a', classId: 'cls-valve', name: 'П1', header: { docNo: 'Б-1' } });
    const listId = listRes.body.list?.id;
    check('ведомость создана', listRes.status === 200 && !!listId, listRes.body);
    const applied = await send('POST', `/api/builder/lists/${listId}/apply`, { title: 'Позиции', upserts: [
      { classId: 'cls-valve', tags: ['V-01'], qty: 2, values: {}, designation: 'КШ-1', status: 'issued', sort: 1 },
      { classId: 'cls-valve', tags: ['V-02'], qty: 3, values: {}, designation: 'КШ-2', status: 'draft', sort: 2 },
    ] });
    check('позиции записаны', applied.status === 200 && applied.body.items?.length === 2, applied.body);
    await db.selectionIssue.create({ data: { listId, projectId: 'a', rev: 'A', date: '2026-12-20', reason: 'x' } });
    // W1: у позиции связь с тегом проекта А (как после «Теги проекта») — в копию она не переходит
    const linkedItem = applied.body.items[0];
    await db.selectionItem.update({ where: { id: linkedItem.id }, data: { dataJson: JSON.stringify({ ...JSON.parse((await db.selectionItem.findUnique({ where: { id: linkedItem.id } })).dataJson), tagIds: { 'V-01': 'tag-of-a' } }) } });
    const bound = await send('POST', '/api/docflow/bindings', { projectId: 'a', program: 'builder', objectId: listId, docType: 'B01', objectLabel: 'П1', registerId: 'reg-a', titleRu: 'Бланк П1' });
    check('у ведомости есть документ в проекте А', bound.status === 200, bound.body);
    const rowsBefore = await db.docRegisterItem.count();
    const copied = await send('POST', `/api/builder/lists/${listId}/copy`, { projectId: 'b' });
    const newId = copied.body.list?.id;
    check('копия создана в новом проекте', copied.status === 200 && copied.body.list?.projectId === 'b' && newId !== listId, copied.body);
    check('ответ называет документ исходной — окну есть о чём спросить', copied.body.sourceDocs?.length === 1 && copied.body.sourceDocs[0].docType === 'B01' && copied.body.sourceDocs[0].revision === 'A', copied.body.sourceDocs);
    check('документ не скопирован молча: строк ДО и привязок у копии нет', await db.docRegisterItem.count() === rowsBefore && await db.docObjectBinding.count({ where: { objectId: newId } }) === 0);
    const newItems = await db.selectionItem.findMany({ where: { listId: newId } });
    check('позиции скопированы, «выпущено» не переносится', newItems.length === 2 && newItems.every((i: any) => i.projectId === 'b' && i.status !== 'issued'));
    check('W1: связи с тегами проекта А в копию не переходят (теги — текстом)', newItems.every((i: any) => JSON.parse(i.dataJson).tagIds === undefined) && newItems.some((i: any) => JSON.parse(i.dataJson).tags?.includes('V-01')), newItems.map((i: any) => i.dataJson));
    const newList = await db.selectionList.findUnique({ where: { id: newId } });
    const newHeader = JSON.parse(newList.headerJson);
    check('реквизиты: объект — новый проект, бланк остаётся старого вида', newHeader.object === 'Новый проект' && newHeader.docNo === 'Б-1' && newHeader.blankEngine === 'legacy', newHeader);
    check('выпуски не копируются', await db.selectionIssue.count({ where: { listId: newId } }) === 0);
    const created = await send('POST', '/api/docflow/bindings', { projectId: 'b', program: 'builder', objectId: newId, docType: 'B01', objectLabel: 'П1', registerId: 'reg-b-missing', titleRu: 'П1' });
    check('«Создать новый документ» без реестра нового проекта — понятный отказ', created.status === 422, created.body);
    await db.docRegister.create({ data: { id: 'reg-b', projectId: 'b', name: 'ВДР', poNumber: '3800' } });
    const created2 = await send('POST', '/api/docflow/bindings', { projectId: 'b', program: 'builder', objectId: newId, docType: 'B01', objectLabel: 'П1', registerId: 'reg-b', titleRu: 'П1' });
    check('«Создать новый документ»: своя строка в новом проекте, ревизия A', created2.status === 200 && created2.body.binding?.item?.revision === 'A' && created2.body.binding.itemId !== bound.body.binding.itemId, created2.body);
    check('вопрос окна: «Создать новый документ» или «Без документа»', COPY_DOC_OPTIONS.map((o) => o.value).join() === 'new,none' && /Без документа/.test(COPY_DOC_OPTIONS[1].label)
      && /3700-B01|Бланк П1/.test(copyDocQuestion(copied.body.sourceDocs)) && copyDocQuestion([]) === '');
    check('нет доступа к проекту назначения — 403', (await send('POST', `/api/builder/lists/${listId}/copy`, { projectId: 'closed' }, 'outsider')).status === 403);
    check('проект не выбран — 400, нет проекта — 404', (await send('POST', `/api/builder/lists/${listId}/copy`, {})).status === 400 && (await send('POST', `/api/builder/lists/${listId}/copy`, { projectId: 'nope' })).status === 404);
  } finally {
    server.close();
    await db.$disconnect();
    fs.rmSync(dir, { recursive: true, force: true });
  }
  console.log(`Ситуации панели «Офис»: ${passed} проверок прошли`);
}

main().catch((e) => { console.error(e); process.exit(1); });
