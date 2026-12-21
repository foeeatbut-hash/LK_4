/**
 * Решения владельца 20.12.2026 на сервере: история смены статуса строки (п. 4),
 * лист замечаний (п. 7) и его учёт в возврате, архив ревизий (п. 8), привязка
 * документа к объекту программы (п. 9, план кода п. 3), выпуск с несвежими
 * данными — предупреждение, а не запрет (п. 13). Настоящая SQLite-база и
 * настоящий express, как в test-docflow-issue.
 *
 * Запуск: npx tsx scripts/test-docflow-history.ts
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import express from 'express';
import { registerVdrRoutes } from '../server/routes/vdr.js';
import { registerDocflowRoutes } from '../server/routes/docflow.js';
import { registerDocflowLinkRoutes } from '../server/routes/docflowLinks.js';
import { registerDocflowIssueRoutes } from '../server/routes/docflowIssue.js';
import { registerProjectFolderBindingRoutes } from '../server/routes/projectFolderBindings.js';
import { vdrPermissionFor } from '../server/vdrPermissions.js';
import { bootstrapLocalDatabase } from '../server/databaseBootstrap.js';
import { setPrisma, setBroadcaster } from '../server/context.js';
import { archivePathOf, isArchivePath, archivePathProblem } from '../shared/docflow/archive.js';
import { reconcile } from '../shared/docflow/reconcile.js';
import { normalizeDocflowConfig } from '../shared/docflow/config.js';

const require = createRequire(import.meta.url);
const { PrismaClient } = require('../prisma-clients/client-sqlite');
const { PrismaBetterSqlite3 } = require('@prisma/adapter-better-sqlite3');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'flux-docflow-history-'));
const dbPath = path.join(temp, 'fixture.sqlite');
const prisma = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: `file:${dbPath}` }) });
let passed = 0;
const check = (label: string, condition: unknown, detail?: unknown) => {
  assert.ok(condition, `${label}${detail === undefined ? '' : `: ${JSON.stringify(detail)}`}`);
  passed++;
};
const sha = (c: string) => c.repeat(64);
const WORK = sha('a'); const RETURNS = sha('b');

async function main() {
  // ── Права: замечания как правка строки, архив как выпуск, привязка как правка ──
  check('замечания читает просмотр, пишет правка строки', vdrPermissionFor('GET', '/api/vdr/items/x/remarks')?.perm === 'docflow.view'
    && vdrPermissionFor('POST', '/api/vdr/items/x/remarks')?.perm === 'docflow.edit' && vdrPermissionFor('PUT', '/api/vdr/items/x/remarks/r')?.perm === 'docflow.edit');
  check('архив ревизии — право выпуска, история — просмотр', vdrPermissionFor('POST', '/api/vdr/items/x/archive')?.perm === 'docflow.issue'
    && vdrPermissionFor('GET', '/api/vdr/items/x/history')?.perm === 'docflow.view');
  check('привязка документа — правка ДО, чтение — просмотр', vdrPermissionFor('POST', '/api/docflow/bindings')?.perm === 'docflow.edit'
    && vdrPermissionFor('GET', '/api/docflow/bindings')?.perm === 'docflow.view');
  check('выпуск через ДО по-прежнему требует docflow.issue (R2S-8 не менялся)', vdrPermissionFor('POST', '/api/docflow/issue/apply')?.perm === 'docflow.issue');

  // ── Чистые правила архива ──
  check('путь копии: Архив ревизий/<шифр>/<имя>', archivePathOf('3700-B01-E02-001', 'x_A.pdf') === 'Архив ревизий/3700-B01-E02-001/x_A.pdf');
  check('запрещённые знаки шифра заменены', archivePathOf('a/b:c', 'x.pdf') === 'Архив ревизий/a-b-c/x.pdf');
  check('признак архива по первой папке, без учёта регистра', isArchivePath('архив РЕВИЗИЙ/x/y.pdf') && !isArchivePath('E02/Архив ревизий/y.pdf'));
  check('копия вне архива или без папки шифра — ошибка', !!archivePathProblem('E02/x.pdf', 'x.pdf') && !!archivePathProblem('Архив ревизий/x.pdf', 'x.pdf') && !archivePathProblem('Архив ревизий/c/x.pdf', 'x.pdf'));
  const recon = reconcile(normalizeDocflowConfig({}), [], [{ folderKey: WORK, relativePath: 'Архив ревизий/c/3700-B01-E02-001_A.pdf', name: '3700-B01-E02-001_A.pdf' }], []);
  check('сверка не считает файлы архива документами без строки', recon.noRow.length === 0 && recon.offMask.length === 0 && recon.ignored === 1, recon);

  const app = express();
  app.use(express.json());
  let actor: any = { id: 'admin', role: 'ADMIN' };
  app.use((req, _res, next) => { (req as any).authUser = actor; next(); });
  registerVdrRoutes(app as any, { chunkBytes: async () => 1024 });
  registerDocflowRoutes(app as any);
  registerDocflowLinkRoutes(app as any);
  registerDocflowIssueRoutes(app as any);
  registerProjectFolderBindingRoutes(app as any, { mayManage: async () => true });
  const server = createServer(app);
  try {
    const schema = fs.readFileSync(path.join(process.cwd(), 'prisma/schema.prisma'), 'utf8');
    await bootstrapLocalDatabase(dbPath, prisma, schema, () => {});
    setPrisma(prisma);
    setBroadcaster(() => {});
    await prisma.user.create({ data: { id: 'admin', symbol: 'admin', name: 'Анна Админ', password: 'x', role: 'ADMIN' } });
    await prisma.project.create({ data: { id: 'p-a', name: 'A' } });
    await prisma.project.create({ data: { id: 'p-b', name: 'B' } });
    await prisma.docRegister.create({ data: { id: 'reg-a', projectId: 'p-a', name: 'ВДР', poNumber: '3700' } });
    await prisma.docRegister.create({ data: { id: 'reg-b', projectId: 'p-b', name: 'ВДР', poNumber: '3700' } });
    const mk = (id: string, no: string, extra: any = {}) => prisma.docRegisterItem.create({ data: { id, registerId: 'reg-a', projectId: 'p-a', contractorNo: no, vdrCode: 'E02', revision: 'A', status: 'DRAFT', titleRu: id, ...extra } });
    await mk('i1', '3700-B01-E02-001'); await mk('i2', '3700-B01-E02-002');
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${(server.address() as any).port}`;
    const send = async (method: string, url: string, body?: any) => {
      const r = await fetch(`${base}${url}`, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
      return { status: r.status, body: await r.json().catch(() => ({})) as any };
    };
    const settings = (await send('GET', '/api/docflow/settings?projectId=p-a')).body;
    check('настройки сохранены', (await send('PUT', '/api/docflow/settings', { projectId: 'p-a', config: { ...settings.config, vdrTypes: [{ code: 'E02', titleRu: 'Общий вид', titleEn: '' }] }, expectedUpdatedAt: null })).status === 200);
    const ledger = async () => (await send('GET', '/api/explorer/project-bindings')).body;
    const upsert = async (binding: any) => send('POST', '/api/explorer/project-bindings', { expectedRevision: (await ledger()).revision, operation: { kind: 'upsert', binding } });
    await upsert({ locationKey: WORK, projectId: 'p-a', label: 'Рабочая', purpose: 'work', locator: { folderKey: WORK, anchors: [{ key: WORK, relativePath: '' }] } });
    await upsert({ locationKey: RETURNS, projectId: 'p-a', label: 'Возвраты', purpose: 'returns' });
    const history = async (id: string) => (await send('GET', `/api/vdr/items/${id}/history`)).body.history as any[];
    const statusEvents = async (id: string) => (await history(id)).filter((h) => h.kind === 'status');

    // ── 1. История смены статуса ──
    const item = (await send('GET', '/api/vdr/items?registerId=reg-a')).body.items.find((x: any) => x.id === 'i1');
    const edit = await send('PUT', '/api/vdr/items/i1', { status: 'READY', expectedUpdatedAt: item.updatedAt });
    check('ручная смена статуса принята', edit.status === 200 && edit.body.item.status === 'READY', edit.body);
    let events = await statusEvents('i1');
    check('в истории: кто, когда, было → стало', events.length === 1 && events[0].from === 'DRAFT' && events[0].to === 'READY' && events[0].actor === 'Анна Админ'
      && events[0].source === 'edit' && !Number.isNaN(Date.parse(events[0].at)), events);
    const same = await send('PUT', '/api/vdr/items/i1', { titleRu: 'Общий вид', expectedUpdatedAt: edit.body.item.updatedAt });
    check('правка без смены статуса в историю статуса не пишется', same.status === 200 && (await statusEvents('i1')).length === 1);
    // V2: старая строка с кириллической ревизией правится, пока ревизию не меняют; новая кириллица — отказ
    await prisma.docRegisterItem.update({ where: { id: 'i2' }, data: { revision: 'Б' } });
    const legacy = await prisma.docRegisterItem.findUnique({ where: { id: 'i2' } });
    const legacyEdit = await send('PUT', '/api/vdr/items/i2', { titleRu: 'Схема', revision: 'Б', expectedUpdatedAt: legacy.updatedAt.toISOString() });
    check('строка со старой ревизией «Б» правится, ревизия не меняется', legacyEdit.status === 200 && legacyEdit.body.item.titleRu === 'Схема' && legacyEdit.body.item.revision === 'Б', legacyEdit.body);
    const legacyBad = await send('PUT', '/api/vdr/items/i2', { revision: 'Г', expectedUpdatedAt: legacyEdit.body.item.updatedAt });
    check('новая кириллическая ревизия — отказ', legacyBad.status === 400 && /латиницей/.test(legacyBad.body.error || ''), legacyBad.body);
    await prisma.docRegisterItem.update({ where: { id: 'i2' }, data: { revision: 'A' } });

    // Выпуск: «Готов» → «Выдан»; несвежие данные — предупреждение, а не запрет
    const link = async (itemId: string, name: string) => (await send('POST', '/api/docflow/links', { itemId, role: 'file', folderKey: WORK, relativePath: `E02/${name}`, fileName: name, sha256: sha('1'), size: 10 })).body.link;
    const l1 = await link('i1', '3700-B01-E02-001_A.pdf');
    check('файл ревизии A связан', !!l1?.id);
    const today = new Date().toISOString().slice(0, 10);
    const planned = await send('POST', '/api/docflow/issue/plan', { projectId: 'p-a', rows: [{ itemId: 'i1', linkId: l1.id, reason: 'IFR', date: today, sha256: sha('1'), stale: 2 }] });
    check('несвежие данные: план проходит, в заметках «Данные изменились: 2»', planned.status === 200 && planned.body.ok === true
      && planned.body.rows[0].notes.some((n: string) => /Данные изменились: 2/.test(n)) && !planned.body.rows[0].problems.length, planned.body);
    const applied = await send('POST', '/api/docflow/issue/apply', { projectId: 'p-a', planId: planned.body.id, hashes: { i1: sha('1') } });
    check('выпуск записан', applied.status === 200 && applied.body.count === 1, applied.body);
    const issued = (await history('i1')).find((h) => h.kind === 'issue');
    check('ревизия помнит, что данные были несвежими', /несвежими/.test(issued?.staleNote || ''), issued);
    events = await statusEvents('i1');
    check('выпуск записал смену «Готов → Выдан»', events[0].from === 'READY' && events[0].to === 'ISSUED' && events[0].source === 'issue' && events[0].revision === 'A', events);
    const undone = await send('POST', '/api/docflow/issue/undo', { projectId: 'p-a', planId: planned.body.id });
    events = await statusEvents('i1');
    check('отмена выпуска записала «Выдан → Готов»', undone.status === 200 && events[0].from === 'ISSUED' && events[0].to === 'READY' && events[0].source === 'issue-undo', events);
    const again = await send('POST', '/api/docflow/issue/plan', { projectId: 'p-a', rows: [{ itemId: 'i1', linkId: l1.id, reason: 'IFR', date: today, sha256: sha('1') }] });
    const reapplied = await send('POST', '/api/docflow/issue/apply', { projectId: 'p-a', planId: again.body.id, hashes: { i1: sha('1') } });
    check('повторный выпуск без несвежих данных', reapplied.status === 200 && !(await history('i1')).find((h) => h.kind === 'issue' && !h.undone)?.staleNote);

    // Возврат с кодом: «Выдан» → «Замечания», и замечания из возврата — в лист той же транзакцией
    const back = await send('POST', '/api/docflow/links', {
      itemId: 'i1', role: 'remarks', toLinkId: l1.id, folderKey: RETURNS, relativePath: 'E02/i1/A/Комментарии.pdf', fileName: 'Комментарии.pdf',
      reviewCode: '2', receivedAt: today, timeZone: 'Asia/Krasnoyarsk', sha256: sha('3'),
      remarks: [{ sheet: '1', text: 'Укажите массу установки' }, { sheet: '2', text: 'Уточните класс фильтра' }],
    });
    check('возврат назначен, два замечания внесены с ним', back.status === 200 && back.body.remarks?.length === 2 && back.body.remarks.every((r: any) => r.returnLinkId === back.body.link.id && r.revision === 'A'), back.body);
    events = await statusEvents('i1');
    check('возврат записал смену статуса по коду', events[0].source === 'return' && events[0].from === 'ISSUED' && events[0].to === back.body.effect?.status, { events, effect: back.body.effect });
    const emptyRemark = await send('POST', '/api/docflow/links', {
      itemId: 'i1', role: 'remarks', toLinkId: l1.id, folderKey: RETURNS, relativePath: 'E02/i1/A/Пусто.pdf', fileName: 'Пусто.pdf', receivedAt: today, sha256: sha('4'), remarks: [{ text: '  ' }],
    });
    check('пустое замечание в возврате — 400, и связь не создана', emptyRemark.status === 400
      && !(await prisma.docFileLink.findFirst({ where: { fileName: 'Пусто.pdf' } })), emptyRemark.body);

    // ── 2. Лист замечаний ──
    const added = await send('POST', '/api/vdr/items/i1/remarks', { sheet: 'Вид спереди', text: 'Нет размеров патрубков' });
    check('замечание вручную: номер следующий, кто внёс, ревизия — выпущенная', added.status === 200 && added.body.remarks[0].number === 3
      && added.body.remarks[0].author === 'Анна Админ' && added.body.remarks[0].revision === 'A' && added.body.remarks[0].status === 'OPEN', added.body);
    let list = (await send('GET', '/api/vdr/items/i1/remarks')).body.remarks;
    check('лист по порядку номеров', list.map((r: any) => r.number).join() === '1,2,3', list);
    const r1 = list[0];
    const answered = await send('PUT', `/api/vdr/items/i1/remarks/${r1.id}`, { answer: 'Масса 1 240 кг добавлена', status: 'ACCEPTED', expectedVersion: r1.version });
    check('ответ и «принято» записаны', answered.status === 200 && answered.body.remark.answer === 'Масса 1 240 кг добавлена' && answered.body.remark.status === 'ACCEPTED' && answered.body.remark.version === r1.version + 1);
    const stale = await send('PUT', `/api/vdr/items/i1/remarks/${r1.id}`, { answer: 'старый ответ', expectedVersion: r1.version });
    check('правка по устаревшей версии — 409 с текущим ответом, ничего не затёрто', stale.status === 409 && stale.body.code === 'VERSION_CONFLICT'
      && stale.body.current.answer === 'Масса 1 240 кг добавлена', stale.body);
    const fixed = await send('PUT', `/api/vdr/items/i1/remarks/${list[1].id}`, { status: 'FIXED', fixedIn: 'Ж', expectedVersion: list[1].version });
    check('«исправлено в ревизии»: кириллица отклоняется', fixed.status === 400, fixed.body);
    // Русская «В» — двойник латинской B: принимается латиницей, как и у ревизии строки
    const fixedB = await send('PUT', `/api/vdr/items/i1/remarks/${list[1].id}`, { status: 'FIXED', fixedIn: 'В', expectedVersion: list[1].version });
    check('«исправлено в ревизии B» записано латиницей', fixedB.status === 200 && fixedB.body.remark.fixedIn === 'B', fixedB.body);
    const reopened = await send('PUT', `/api/vdr/items/i1/remarks/${list[1].id}`, { status: 'OPEN', expectedVersion: fixedB.body.remark.version });
    check('у открытого замечания ревизии исправления нет', reopened.status === 200 && reopened.body.remark.fixedIn === '');
    check('неизвестное состояние — 400', (await send('PUT', `/api/vdr/items/i1/remarks/${list[1].id}`, { status: 'MAYBE', expectedVersion: reopened.body.remark.version })).status === 400);
    check('замечание чужой строки не правится', (await send('PUT', `/api/vdr/items/i2/remarks/${r1.id}`, { answer: 'x', expectedVersion: 2 })).status === 404);
    const plan2 = await send('POST', '/api/docflow/issue/plan', { projectId: 'p-a', rows: [{ itemId: 'i1', linkId: l1.id, reason: 'IFR', date: today, sha256: sha('1') }] });
    check('выпуск показывает, сколько замечаний без ответа (предупреждение)', plan2.body.rows?.[0]?.notes.some((n: string) => /Замечаний без ответа: 2/.test(n)), plan2.body);
    // Одновременно две пачки: номера не повторяются
    const [c1, c2] = await Promise.all([
      send('POST', '/api/vdr/items/i1/remarks', { remarks: [{ text: 'а' }, { text: 'б' }] }),
      send('POST', '/api/vdr/items/i1/remarks', { remarks: [{ text: 'в' }] }),
    ]);
    list = (await send('GET', '/api/vdr/items/i1/remarks')).body.remarks;
    check('одновременная запись не берёт один номер дважды', c1.status === 200 && c2.status === 200 && new Set(list.map((r: any) => r.number)).size === list.length && list.length === 6, list.map((r: any) => r.number));

    // ── 3. Следующая ревизия и архив ──
    const accept = await send('PUT', '/api/vdr/items/i1', { reviewCode: '1', expectedUpdatedAt: (await prisma.docRegisterItem.findUnique({ where: { id: 'i1' } })).updatedAt.toISOString() });
    check('код 1 принят', accept.status === 200, accept.body);
    const record = await prisma.docRegisterItemRevision.findFirst({ where: { itemId: 'i1', issuedKey: { not: null } } });
    const next = await send('POST', '/api/vdr/items/i1/issue-revision', { kind: 'next', expectedRevision: 'A' });
    check('следующая ревизия B открыта', next.status === 200 && next.body.item.revision === 'B', next.body);
    events = await statusEvents('i1');
    check('«Следующая ревизия» записала возврат в работу', events[0].source === 'next-revision' && events[0].to === 'DRAFT' && events[0].revision === 'B', events[0]);
    const arch = (over: any = {}) => send('POST', '/api/vdr/items/i1/archive', { revisionId: record.id, folderKey: WORK, relativePath: 'Архив ревизий/3700-B01-E02-001/3700-B01-E02-001_A.pdf', fileName: '3700-B01-E02-001_A.pdf', sha256: sha('1'), ...over });
    check('копия не того содержимого не записывается', (await arch({ sha256: sha('9') })).status === 422);
    check('копия вне «Архив ревизий» — 400', (await arch({ relativePath: 'E02/3700-B01-E02-001_A.pdf' })).status === 400);
    check('копия в папке возвратов — 422', (await arch({ folderKey: RETURNS })).status === 422);
    check('чужая папка — 422', (await arch({ folderKey: sha('c') })).status === 422);
    const archived = await arch();
    check('архив записан в историю ревизии', archived.status === 200 && archived.body.archive.relativePath.startsWith('Архив ревизий/') && archived.body.repeated === false, archived.body);
    check('повтор с тем же путём — тот же итог', (await arch()).body.repeated === true);
    check('вторая копия по другому пути — 409', (await arch({ relativePath: 'Архив ревизий/x/3700-B01-E02-001_A.pdf' })).status === 409);
    const fileAfter = await prisma.docFileLink.findUnique({ where: { id: l1.id } });
    check('файл ревизии A, его связь и замок остались на месте', fileAfter && !fileAfter.unlinkedAt && fileAfter.locked && fileAfter.relativePath === 'E02/3700-B01-E02-001_A.pdf');
    const issues = (await send('GET', '/api/docflow/links?projectId=p-a')).body.issues;
    check('выпуск в реестре показывает путь архива', issues.some((i: any) => i.archivePath === 'Архив ревизий/3700-B01-E02-001/3700-B01-E02-001_A.pdf'), issues);
    check('архив отменённого выпуска не записывается', (await send('POST', '/api/vdr/items/i1/archive', { revisionId: (await prisma.docRegisterItemRevision.findFirst({ where: { itemId: 'i1', undoneAt: { not: null } } })).id, folderKey: WORK, relativePath: 'Архив ревизий/c/x.pdf', fileName: 'x.pdf', sha256: sha('1') })).status === 422);

    // ── 5. Привязка документа к объекту программы ──
    await prisma.selectionList.create({ data: { id: 'list-1', projectId: 'p-a', classId: 'valve', name: 'Подбор П1' } }).catch(async () => {
      // Набор полей ведомости может отличаться: создаём с минимумом
      await prisma.$executeRawUnsafe(`INSERT INTO "SelectionList" ("id","projectId","classId","name") VALUES ('list-1','p-a','valve','Подбор П1')`);
    });
    const none = await send('GET', '/api/docflow/bindings?projectId=p-a&program=builder&objectId=list-1');
    check('у подбора ещё нет документа', none.status === 200 && none.body.bindings.length === 0);
    const made = await send('POST', '/api/docflow/bindings', { projectId: 'p-a', program: 'builder', objectId: 'list-1', docType: 'E06', objectLabel: 'Бланк-заказ П1', registerId: 'reg-a' });
    check('документ создан: новая строка ДО ревизии A и привязка', made.status === 200 && made.body.binding.item.revision === 'A' && made.body.binding.item.vdrCode === 'E06'
      && made.body.binding.item.title === 'Бланк-заказ П1' && made.body.binding.file === null, made.body);
    check('второй документ того же типа — 409', (await send('POST', '/api/docflow/bindings', { projectId: 'p-a', program: 'builder', objectId: 'list-1', docType: 'E06', registerId: 'reg-a' })).status === 409);
    const second = await send('POST', '/api/docflow/bindings', { projectId: 'p-a', program: 'builder', objectId: 'list-1', docType: 'K32', itemId: 'i2' });
    check('второй документ другого типа — к готовой строке', second.status === 200 && second.body.binding.itemId === 'i2');
    const both = (await send('GET', '/api/docflow/bindings?projectId=p-a&program=builder&objectId=list-1')).body.bindings;
    check('у подбора два документа, у каждого своя строка', both.length === 2 && both[0].itemId !== both[1].itemId, both);
    check('строка другого проекта не привязывается', (await send('POST', '/api/docflow/bindings', { projectId: 'p-b', program: 'docflow', objectId: 'i1', itemId: 'i1' })).status === 404);
    check('реестр другого проекта не годится для новой строки', (await send('POST', '/api/docflow/bindings', { projectId: 'p-a', program: 'tags', objectId: 'project:p-a', docType: 'T01', registerId: 'reg-b' })).status === 422);
    const tags = await send('POST', '/api/docflow/bindings', { projectId: 'p-a', program: 'tags', objectId: 'project:p-a', docType: 'T01', objectLabel: 'Таблица тегов', registerId: 'reg-a' });
    check('таблица тегов проекта привязана', tags.status === 200 && tags.body.binding.program === 'tags');
    const byItem = (await send('GET', `/api/docflow/bindings?projectId=p-a&itemId=i2`)).body.bindings;
    check('по строке ДО видно, к какому объекту она привязана', byItem.length === 1 && byItem[0].objectId === 'list-1');
    const gone = await send('POST', '/api/docflow/bindings/gone', { projectId: 'p-a', program: 'builder', objectId: 'list-1' });
    const afterGone = (await send('GET', '/api/docflow/bindings?projectId=p-a&program=builder&objectId=list-1')).body.bindings;
    check('объект удалён: документы остаются с пометкой', gone.body.marked === 2 && afterGone.length === 2 && afterGone.every((b: any) => b.objectGoneAt)
      && !!(await prisma.docRegisterItem.findUnique({ where: { id: made.body.binding.itemId } })));
    check('неизвестная программа — 400', (await send('GET', '/api/docflow/bindings?projectId=p-a&program=notes&objectId=x')).status === 400);

    // ── Права: без docflow.edit замечания не пишутся, без docflow.issue архив не пишется ──
    await prisma.role.create({ data: { id: 'role-viewer', code: 'VIEWER', name: 'Читатель', permissions: JSON.stringify({ 'docflow.edit': { enabled: false, until: null }, 'docflow.issue': { enabled: false, until: null } }) } });
    await prisma.user.create({ data: { id: 'viewer', symbol: 'viewer', name: 'Читатель', password: 'x', role: 'VIEWER' } });
    await prisma.projectMember.create({ data: { projectId: 'p-a', userId: 'viewer' } });
    actor = { id: 'viewer', role: 'VIEWER' };
    check('без права правки замечание не добавляется', (await send('POST', '/api/vdr/items/i1/remarks', { text: 'x' })).status === 403);
    check('без права выпуска архив не записывается', (await arch()).status === 403);
    check('читать историю и лист можно', (await send('GET', '/api/vdr/items/i1/history')).status === 200 && (await send('GET', '/api/vdr/items/i1/remarks')).status === 200);
    check('без права правки документ к объекту не привязывается', (await send('POST', '/api/docflow/bindings', { projectId: 'p-a', program: 'builder', objectId: 'list-1', docType: 'X1', registerId: 'reg-a' })).status === 403);
    actor = { id: 'admin', role: 'ADMIN' };
  } finally { await new Promise((r) => server.close(r)); await prisma.$disconnect(); fs.rmSync(temp, { recursive: true, force: true }); }
  console.log(`docflow-history: ${passed} проверок прошли`);
}
main().catch((e) => { console.error(e); process.exitCode = 1; });
