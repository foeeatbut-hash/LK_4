/**
 * POST /api/explorer/rpc — Проводник на серверном хранилище.
 *
 * Настоящая SQLite-база и настоящий express; пользователь подставляется заголовком
 * x-test-user (в программе его даёт сессия). Проверено: корни, список, создание папки,
 * переименование, запись и чтение файла со сверкой, корзина и восстановление, перенос,
 * отказы без прав (чужое личное, скрытый проект, общий диск без права, путь на диск C:\).
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import express from 'express';
import { bootstrapLocalDatabase } from '../server/databaseBootstrap.js';
import { setPrisma, setBroadcaster } from '../server/context.js';
import { setDialect } from '../server/ddl.js';
import { withVersionBump } from '../server/versionBump.js';
import { registerExplorerRpcRoutes } from '../server/routes/explorerRpc.js';
import { registerExplorerRoutes } from '../server/routes/explorer.js';
import { registerFileChunkRoutes } from '../server/routes/fileChunks.js';
import { ensureProjectFolders, ensureAllProjectFolders, getFolderTemplate, setFolderTemplate, purgeExpiredTrash, trashedAncestors, moveProjectFolderToTrash } from '../server/projectFolders.js';
import { DEFAULT_FOLDER_TEMPLATE, INTERNAL_FOLDER_NAME, isInternalFolderName } from '../server/explorerNames.js';
import { fixtureServers, makeFixture } from './mysqlFixture';
import { buildDatabaseClient } from '../server/databaseClient.js';
import { resetUndo } from '../server/explorerUndo.js';
import { ensureDiskRoot } from '../server/systemFolders.js';
import { ensureDiskProject } from '../server/systemFolders.js';

const require = createRequire(import.meta.url);
const { PrismaClient } = require('../prisma-clients/client-sqlite');
const { PrismaBetterSqlite3 } = require('@prisma/adapter-better-sqlite3');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lkin-explorer-rpc-'));
const dbPath = path.join(root, 'fixture.sqlite');
// LKIN_TEST_MYSQL — те же проверки на временной базе MySQL/MariaDB этой машины
const mysql = fixtureServers()[0];
let raw: any, drop: (() => Promise<void>) | null = null;
let checks = 0;
const check = (label: string, condition: unknown, detail?: unknown) => {
  assert.ok(condition, `${label}${detail === undefined ? '' : `: ${JSON.stringify(detail).slice(0, 600)}`}`);
  checks++; console.log(`✓ ${label}`);
};
const ME = 'u-me', OTHER = 'u-other';
const b64 = (text: string) => Buffer.from(text, 'utf8').toString('base64');

async function main() {
  let server: any;
  try {
    if (mysql) {
      const base = await makeFixture(mysql); drop = base.drop;
      await base.exec(fs.readFileSync(path.join(process.cwd(), '../../deploy/mariadb/lk4-new.sql'), 'utf8'));
      raw = buildDatabaseClient('REMOTE', base.url, { load: require, sqliteAdapter: () => null, selectDialect: setDialect });
      console.log(base.label);
    } else {
      setDialect('sqlite');
      raw = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: `file:${dbPath}` }) });
      await bootstrapLocalDatabase(dbPath, raw, fs.readFileSync(path.join(process.cwd(), 'prisma/schema.prisma'), 'utf8'), () => {});
    }
    setPrisma(withVersionBump(raw));
    const broadcasts: any[] = [];
    setBroadcaster((event, payload) => { broadcasts.push({ event, payload }); });
    for (const id of [ME, OTHER]) await raw.user.create({ data: { id, symbol: `s-${id}`, password: 'x', name: id, role: 'USER' } });
    await ensureDiskProject();
    await raw.project.create({ data: { id: 'P1', name: 'Проект Один' } });
    await raw.project.create({ data: { id: 'P2', name: 'Закрытый' } });

    let canDisk = true;
    const app = express();
    app.use(express.json({ limit: '10mb' }));
    app.use((req, _res, next) => { const id = req.header('x-test-user'); if (id) (req as any).authUser = { id, name: id, role: req.header('x-test-role') || 'USER', isActive: true }; next(); });
    const docsDir = path.join(root, 'catalog-documents');
    fs.mkdirSync(docsDir); fs.writeFileSync(path.join(docsDir, 'valves.pdf'), '%PDF-1.4 тест');
    registerExplorerRpcRoutes(app, { can: () => canDisk, chunkBytes: async () => 64 * 1024, catalogDocsDirs: () => [docsDir] });
    registerExplorerRoutes(app, { can: () => true });
    registerFileChunkRoutes(app, { chunkBytes: async () => 64 * 1024, mayWrite: async () => '' });
    server = await new Promise<any>((r) => { const l = app.listen(0, '127.0.0.1', () => r(l)); });
    const origin = `http://127.0.0.1:${server.address().port}`;
    const DESIGNER = 'u-designer';
    await raw.user.create({ data: { id: DESIGNER, symbol: 's-designer', password: 'x', name: 'Проектировщик', role: 'EXTERNAL_DESIGNER' } });
    const rpc = async (body: unknown, as: string | null = ME) => {
      const r = await fetch(`${origin}/api/explorer/rpc`, { method: 'POST', headers: { 'content-type': 'application/json', ...(as ? { 'x-test-user': as } : {}), ...(as === DESIGNER ? { 'x-test-role': 'EXTERNAL_DESIGNER' } : {}) }, body: JSON.stringify(body) });
      return { status: r.status, body: await r.json() as any };
    };
    const ok = async (body: unknown, as: string | null = ME) => { const r = await rpc(body, as); assert.ok(r.body.ok, JSON.stringify(r.body)); return r.body.data; };
    const refused = async (body: unknown, as: string | null = ME) => { const r = await rpc(body, as); return r.body.ok ? null : r.body.error; };
    const P = 'srv-projects', S = 'srv-shared', L = 'srv-personal', K = 'srv-catalog';
    const get = async (url: string, as: string = ME) => fetch(`${origin}${url}`, { headers: { 'x-test-user': as, ...(as === DESIGNER ? { 'x-test-role': 'EXTERNAL_DESIGNER' } : {}) } });

    console.log('\n── корни и список');
    check('без сессии — 401', (await rpc({ action: 'roots' }, null)).status === 401);
    const roots = await ok({ action: 'roots' });
    check('четыре серверных корня', roots.map((r: any) => r.name).join() === 'Проекты,Мои файлы,Общие,Каталог ВЕЗА' && roots[3].readOnly === true, roots);
    check('дисков и облаков нет', (await ok({ action: 'volumes' })).length === 0 && !(await ok({ action: 'cloudRoots' })).supported);
    const top = await ok({ action: 'list', ref: { rootId: P, relativePath: '' } });
    check('список проектов', top.entries.map((e: any) => e.name).join() === 'Закрытый,Проект Один', top);

    console.log('\n── папки');
    const made = await ok({ action: 'mkdir', parent: { rootId: P, relativePath: 'Проект Один' }, name: '01 Исходные данные' });
    check('папка создана в проекте', made.relativePath === 'Проект Один/01 Исходные данные' && made.kind === 'directory', made);
    check('повтор имени (без регистра) — EEXIST', (await refused({ action: 'mkdir', parent: { rootId: P, relativePath: 'Проект Один' }, name: '01 исходные данные' }))?.code === 'EEXIST');
    check('имя со слэшем — отказ', (await refused({ action: 'mkdir', parent: { rootId: S, relativePath: '' }, name: 'a/b' }))?.code === 'EINVAL');
    check('папку в «Проектах» не создать', (await refused({ action: 'mkdir', parent: { rootId: P, relativePath: '' }, name: 'X' }))?.code === 'EINVAL');
    const ren = await ok({ action: 'rename', ref: { rootId: P, relativePath: 'Проект Один/01 Исходные данные' }, name: '01 Данные' });
    check('переименование', ren.ref.relativePath === 'Проект Один/01 Данные', ren);
    check('проект не переименовать', !!(await refused({ action: 'rename', ref: { rootId: P, relativePath: 'Проект Один' }, name: 'Z' })));

    console.log('\n── файлы');
    const dir = { rootId: P, relativePath: 'Проект Один/01 Данные' };
    const text = 'Привет, LKIN';
    const pub = await ok({ action: 'publish', parent: dir, name: 'a.txt', base64: b64(text), draftId: 'x' });
    check('файл записан', pub.file.size === Buffer.byteLength(text), pub);
    check('повтор publish — EEXIST', (await refused({ action: 'publish', parent: dir, name: 'a.txt', base64: b64('z'), draftId: 'y' }))?.code === 'EEXIST');
    const got = await ok({ action: 'read', ref: pub.ref });
    check('чтение возвращает те же байты', Buffer.from(got.base64, 'base64').toString('utf8') === text && got.sha256.length === 64);
    check('файл в корне проекта нельзя', !!(await refused({ action: 'publish', parent: { rootId: P, relativePath: 'Проект Один' }, name: 'r.txt', base64: b64('1'), draftId: 'z' })));
    const w = await ok({ action: 'write', ref: pub.ref, base64: b64('новое'), baseSha256: got.sha256 });
    check('запись со сверкой', Buffer.from(w.base64, 'base64').toString() === 'новое');
    check('устаревшая сверка — CONFLICT', (await refused({ action: 'write', ref: pub.ref, base64: b64('чужое'), baseSha256: got.sha256 }))?.code === 'CONFLICT');
    const listed = await ok({ action: 'list', ref: dir });
    check('список папки содержит файл', listed.entries.length === 1 && listed.entries[0].kind === 'file', listed);
    check('другим окнам ушло событие', broadcasts.some((b) => b.event === 'explorer:changed' && b.payload.rootId === P));

    console.log('\n── перенос, корзина');
    await ok({ action: 'mkdir', parent: { rootId: S, relativePath: '' }, name: 'Склад' });
    const moved = await ok({ action: 'move', ref: pub.ref, parent: { rootId: S, relativePath: 'Склад' }, name: 'a.txt' });
    check('перенос файла на общий диск', moved.ref.relativePath === 'Склад/a.txt');
    await ok({ action: 'trash', ref: moved.ref });
    check('в корзине файл виден', (await ok({ action: 'recycleBin' })).items.some((i: any) => i.name === 'a.txt'));
    check('из списка пропал', (await ok({ action: 'list', ref: { rootId: S, relativePath: 'Склад' } })).entries.length === 0);
    const item = (await ok({ action: 'recycleBin' })).items.find((i: any) => i.name === 'a.txt');
    await ok({ action: 'recycleBinRestore', ids: [item.id] });
    check('восстановлен', (await ok({ action: 'list', ref: { rootId: S, relativePath: 'Склад' } })).entries.length === 1);
    const found = await ok({ action: 'search', ref: { rootId: S, relativePath: '' }, requestId: 'r', query: 'a.t' });
    check('поиск находит по имени', found.hits.length === 1 && found.done);

    console.log('\n── папка проекта по шаблону');
    resetUndo();
    const made1 = await ensureProjectFolders(raw, 'P1');
    check('у существующего проекта заведены подпапки по шаблону (в т.ч. внутренняя)', made1 >= 7, made1);
    await ensureAllProjectFolders(raw);
    check('повтор «довести» ничего не плодит', (await ensureProjectFolders(raw, 'P1')) === 0 && (await ensureAllProjectFolders(raw)).folders === 0);
    await raw.project.create({ data: { id: 'P3', name: 'Котельная', code: 'К-12' } });
    check('для нового проекта — 8 папок', (await ensureProjectFolders(raw, 'P3')) === DEFAULT_FOLDER_TEMPLATE.length);
    const topList = await ok({ action: 'list', ref: { rootId: P, relativePath: '' } });
    check('папка проекта называется «<код> <название>»', topList.entries.some((e: any) => e.name === 'К-12 Котельная'), topList.entries.map((e: any) => e.name));
    const sub = await ok({ action: 'list', ref: { rootId: P, relativePath: 'К-12 Котельная' } });
    check('внутри — подпапки по шаблону из плана', sub.entries.map((e: any) => e.name).join() === ['01 Исходные данные', '02 Расчёты', '03 Подбор', '04 ХОВС и спецификация', '05 Чертежи и BIM', '06 КП и заявки', '07 Переписка', INTERNAL_FOLDER_NAME].sort((a, b) => a.localeCompare(b, 'ru')).join(), sub.entries.map((e: any) => e.name));
    check('внутреннюю папку не переименовать и не удалить', !!(await refused({ action: 'rename', ref: { rootId: P, relativePath: `К-12 Котельная/${INTERNAL_FOLDER_NAME}` }, name: 'Открытая' })) && !!(await refused({ action: 'trash', ref: { rootId: P, relativePath: `К-12 Котельная/${INTERNAL_FOLDER_NAME}` } })));
    await ok({ action: 'trash', ref: { rootId: P, relativePath: 'К-12 Котельная/07 Переписка' } });
    await ensureProjectFolders(raw, 'P3');
    check('удалённая человеком папка не воскресает при «довести»', !(await ok({ action: 'list', ref: { rootId: P, relativePath: 'К-12 Котельная' } })).entries.some((e: any) => e.name === '07 Переписка'));
    check('шаблон правится: пустое имя и слэш — отказ, внутренняя папка добавляется сама', !!(await setFolderTemplate(raw, ['A/B'])).error && (await setFolderTemplate(raw, ['Один', 'Два'])).items.some((i) => i.internal));
    await raw.project.create({ data: { id: 'P4', name: 'По новому шаблону' } });
    await ensureProjectFolders(raw, 'P4');
    check('новый шаблон действует на новые проекты', (await ok({ action: 'list', ref: { rootId: P, relativePath: 'По новому шаблону' } })).entries.map((e: any) => e.name).sort().join() === ['Один', 'Два', INTERNAL_FOLDER_NAME].sort().join());
    await setFolderTemplate(raw, DEFAULT_FOLDER_TEMPLATE);

    console.log('\n── переименование и архив проекта');
    await raw.project.update({ where: { id: 'P3' }, data: { name: 'Котельная №2' } });
    check('переименование проекта переименовывает папку', (await ok({ action: 'list', ref: { rootId: P, relativePath: 'К-12 Котельная №2' } })).entries.length >= 7 && !!(await refused({ action: 'list', ref: { rootId: P, relativePath: 'К-12 Котельная' } })));
    const D3 = { rootId: P, relativePath: 'К-12 Котельная №2/02 Расчёты' };
    const f3 = await ok({ action: 'publish', parent: D3, name: 'расчёт.txt', base64: b64('v1'), draftId: 'x' });
    await raw.project.update({ where: { id: 'P3' }, data: { status: 'ARCHIVED' } });
    check('архив: список читается', (await ok({ action: 'list', ref: D3 })).entries.length === 1);
    check('архив: запись, создание, удаление, перенос — EACCES', (await Promise.all([
      refused({ action: 'write', ref: f3.ref, base64: b64('v2') }), refused({ action: 'mkdir', parent: D3, name: 'Нельзя' }),
      refused({ action: 'trash', ref: f3.ref }), refused({ action: 'rename', ref: f3.ref, name: 'x.txt' }),
      refused({ action: 'move', ref: f3.ref, parent: { rootId: S, relativePath: '' }, name: 'x.txt' }),
    ])).every((e) => e?.code === 'EACCES'));
    check('архив: копировать из него можно', !!(await ok({ action: 'copy', ref: f3.ref, parent: { rootId: S, relativePath: 'Склад' }, name: 'копия.txt' })));
    await raw.project.update({ where: { id: 'P3' }, data: { status: 'ACTIVE' } });

    console.log('\n── версии при перезаписи');
    const g3 = await ok({ action: 'read', ref: f3.ref });
    await ok({ action: 'write', ref: f3.ref, base64: b64('v2'), baseSha256: g3.sha256 });
    const g4 = await ok({ action: 'read', ref: f3.ref });
    await ok({ action: 'write', ref: f3.ref, base64: b64('v3'), baseSha256: g4.sha256 });
    await ok({ action: 'write', ref: f3.ref, base64: b64('v3'), baseSha256: (await ok({ action: 'read', ref: f3.ref })).sha256 });
    const versions = await raw.fileVersion.findMany({ where: { fileId: f3.file.fileId }, orderBy: { version: 'asc' } });
    check('каждая перезапись кладёт прежнее содержимое в FileVersion (одинаковое содержимое — нет)', versions.length === 2 && Buffer.from(versions[0].data).toString() === 'v1' && Buffer.from(versions[1].data).toString() === 'v2', versions.map((v: any) => Buffer.from(v.data).toString()));

    console.log('\n── «ВЕЗА (внутреннее)» и внешний проектировщик');
    const INT = { rootId: P, relativePath: `К-12 Котельная №2/${INTERNAL_FOLDER_NAME}` };
    await ok({ action: 'publish', parent: INT, name: 'маржа.txt', base64: b64('секрет'), draftId: 'x' });
    const deep = await ok({ action: 'mkdir', parent: INT, name: 'Вложенная' });
    await ok({ action: 'publish', parent: { rootId: P, relativePath: `К-12 Котельная №2/${INTERNAL_FOLDER_NAME}/Вложенная` }, name: 'глубоко.txt', base64: b64('секрет2'), draftId: 'x' });
    const projFolder = { rootId: P, relativePath: 'К-12 Котельная №2' };
    check('сотрудник ВЕЗА видит внутреннюю папку', (await ok({ action: 'list', ref: projFolder })).entries.some((e: any) => isInternalFolderName(e.name)));
    check('список: проектировщик не видит', !(await ok({ action: 'list', ref: projFolder }, DESIGNER)).entries.some((e: any) => isInternalFolderName(e.name)));
    check('дерево: проектировщик не видит', !(await ok({ action: 'children', ref: projFolder, peek: true }, DESIGNER)).folders.some((e: any) => isInternalFolderName(e.name)));
    check('прямой путь, в т.ч. другой регистр и глубже — не найдено', (await Promise.all([
      refused({ action: 'list', ref: INT }, DESIGNER), refused({ action: 'stat', ref: INT }, DESIGNER),
      refused({ action: 'list', ref: { rootId: P, relativePath: `К-12 Котельная №2/${INTERNAL_FOLDER_NAME}/Вложенная` } }, DESIGNER),
      refused({ action: 'read', ref: { rootId: P, relativePath: `К-12 Котельная №2/${INTERNAL_FOLDER_NAME}/маржа.txt` } }, DESIGNER),
      refused({ action: 'read', ref: { rootId: P, relativePath: 'К-12 Котельная №2/веза  (Внутреннее)/маржа.txt' } }, DESIGNER),
    ])).every((e) => e?.code === 'ENOENT'));
    const sr = await ok({ action: 'search', ref: { rootId: P, relativePath: '' }, requestId: 'q', query: 'секрет' }, DESIGNER);
    const sr2 = await ok({ action: 'search', ref: { rootId: P, relativePath: '' }, requestId: 'q2', query: 'маржа' }, DESIGNER);
    const sr3 = await ok({ action: 'search', ref: { rootId: P, relativePath: '' }, requestId: 'q3', query: 'веза' }, DESIGNER);
    check('поиск: ни файлов, ни самой папки', sr.hits.length === 0 && sr2.hits.length === 0 && sr3.hits.length === 0, [sr, sr2, sr3].map((r) => r.hits.map((h: any) => h.name)));
    check('поиск у сотрудника ВЕЗА находит', (await ok({ action: 'search', ref: { rootId: P, relativePath: '' }, requestId: 'q4', query: 'маржа' })).hits.length === 1);
    const secretFile = await raw.fileNode.findFirst({ where: { name: 'глубоко.txt' } });
    const secretDir = await raw.folder.findFirst({ where: { name: 'Вложенная' } });
    const topSecret = await raw.folder.findFirst({ where: { name: INTERNAL_FOLDER_NAME, projectId: 'P3' } });
    check('по номеру: /api/files/:id, /raw — 404', (await get(`/api/files/${secretFile.id}`, DESIGNER)).status === 404 && (await get(`/api/files/${secretFile.id}/raw`, DESIGNER)).status === 404 && (await get(`/api/files/${secretFile.id}/raw`)).status === 200);
    const treeD = await (await get('/api/projects/P3/folders', DESIGNER)).json() as any;
    check('старый список папок: внутренней нет, вложенной нет, файлов оттуда нет', !treeD.folders.some((f: any) => f.id === topSecret.id || f.id === secretDir.id) && !JSON.stringify(treeD).includes('глубоко'), treeD.folders.map((f: any) => f.name));
    check('он же у сотрудника ВЕЗА полон', (await (await get('/api/projects/P3/folders')).json() as any).folders.some((f: any) => f.id === secretDir.id));
    // корзина
    await ok({ action: 'trash', ref: { rootId: P, relativePath: `К-12 Котельная №2/${INTERNAL_FOLDER_NAME}/маржа.txt` } });
    await ok({ action: 'trash', ref: { rootId: P, relativePath: `К-12 Котельная №2/${INTERNAL_FOLDER_NAME}/Вложенная` } });
    const binD = (await ok({ action: 'recycleBin' }, DESIGNER)).items;
    check('корзина: проектировщик не видит удалённого из «внутреннего»', !binD.some((i: any) => ['маржа.txt', 'Вложенная'].includes(i.name)), binD);
    check('корзина сотрудника ВЕЗА видит', (await ok({ action: 'recycleBin' })).items.some((i: any) => i.name === 'маржа.txt'));
    const itemD = (await ok({ action: 'recycleBin' })).items.find((i: any) => i.name === 'Вложенная');
    check('и восстановить по номеру из корзины нельзя', (await refused({ action: 'recycleBinRestore', ids: [itemD.id] }, DESIGNER))?.code === 'ENOENT');
    await ok({ action: 'recycleBinRestore', ids: [itemD.id] });
    const sockets = broadcasts.filter((b) => b.event === 'explorer:changed' && JSON.stringify(b.payload).includes('маржа'));
    check('событие по сокету не называет внутренние имена', sockets.length === 0 && !broadcasts.some((b) => b.event === 'explorer:changed' && /веза \(внутреннее\)/i.test(b.payload.relativePath)));

    console.log('\n── удаление проекта и корзина по сроку');
    await raw.project.create({ data: { id: 'P5', name: 'Под снос', code: 'С-1' } });
    await ensureProjectFolders(raw, 'P5');
    const d5 = { rootId: P, relativePath: 'С-1 Под снос/01 Исходные данные' };
    await ok({ action: 'publish', parent: d5, name: 'важное.txt', base64: b64('не потерять'), draftId: 'x' });
    const disk = await ensureDiskRoot();
    await raw.$transaction(async (tx: any) => { await moveProjectFolderToTrash(tx, 'P5', ME, { projectId: disk.projectId, rootId: disk.id }); });
    await raw.project.delete({ where: { id: 'P5' } });
    const bin5 = (await ok({ action: 'recycleBin' })).items.find((i: any) => i.name === 'С-1 Под снос');
    check('удаление проекта: папка в корзине, а не стёрта', !!bin5 && bin5.kind === 'directory', bin5);
    await ok({ action: 'recycleBinRestore', ids: [bin5.id] });
    check('из корзины возвращается в «Общие» вместе с подпапками', (await ok({ action: 'list', ref: { rootId: S, relativePath: 'С-1 Под снос' } })).entries.length >= 7);
    const restored = await ok({ action: 'read', ref: { rootId: S, relativePath: 'С-1 Под снос/01 Исходные данные/важное.txt' } });
    check('содержимое цело', Buffer.from(restored.base64, 'base64').toString() === 'не потерять');
    // папка в корзине уровнем выше: файл «восстановился» бы в невидимое место и стёрся вместе с ней
    const upper = await raw.folder.create({ data: { name: 'Верхняя', projectId: disk.projectId, parentId: disk.id, scope: 'SHARED' } });
    const inner = await raw.folder.create({ data: { name: 'Вложенная', projectId: disk.projectId, parentId: upper.id, scope: 'SHARED' } });
    const lost = await raw.fileNode.create({ data: { name: 'важный.txt', folderId: inner.id, type: 'TXT', filePath: '', size: 1, scope: 'SHARED', deletedAt: new Date() } });
    await raw.folder.update({ where: { id: upper.id }, data: { deletedAt: new Date() } });
    const denied = await refused({ action: 'recycleBinRestore', ids: [`f:${lost.id}`] });
    check('файл под удалённой папкой не «восстанавливается» в невидимое место', /Верхняя/.test(denied?.message || ''), denied);
    check('путь к корзине виден через уровень', (await trashedAncestors(raw, inner.id)).map((f) => f.name).join() === 'Верхняя');
    check('папка под удалённой папкой тоже', !!(await raw.folder.update({ where: { id: inner.id }, data: { deletedAt: new Date() } })) && !!(await refused({ action: 'recycleBinRestore', ids: [`d:${inner.id}`] })));
    check('восстановление по номеру файла возвращает и папки выше', (await fetch(`${origin}/api/files/${lost.id}/restore`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-test-user': ME }, body: '{}' })).status === 200 && !(await trashedAncestors(raw, inner.id)).length);
    // срок корзины
    const oldFile = await ok({ action: 'publish', parent: { rootId: S, relativePath: 'Склад' }, name: 'старьё.txt', base64: b64('x'), draftId: 'x' });
    const youngFile = await ok({ action: 'publish', parent: { rootId: S, relativePath: 'Склад' }, name: 'свежее.txt', base64: b64('y'), draftId: 'x' });
    await ok({ action: 'trash', ref: oldFile.ref }); await ok({ action: 'trash', ref: youngFile.ref });
    await raw.fileNode.update({ where: { id: oldFile.file.fileId }, data: { deletedAt: new Date(Date.now() - 31 * 86_400_000) } });
    await raw.fileVersion.create({ data: { id: 'v-old', fileId: oldFile.file.fileId, version: 1, size: 1, data: Buffer.from('x') } });
    const purged = await purgeExpiredTrash(raw);
    check('очистка по сроку: старше 30 дней стирается вместе с кусками и версиями, свежее остаётся', purged.files >= 1 && !(await raw.fileNode.findUnique({ where: { id: oldFile.file.fileId } })) && (await raw.fileChunk.count({ where: { fileId: oldFile.file.fileId } })) === 0 && (await raw.fileVersion.count({ where: { fileId: oldFile.file.fileId } })) === 0 && !!(await raw.fileNode.findUnique({ where: { id: youngFile.file.fileId } })), purged);
    await raw.folder.update({ where: { id: topSecret.id }, data: { deletedAt: null } });

    console.log('\n── «Каталог ВЕЗА» только чтение');
    const kTop = await ok({ action: 'list', ref: { rootId: K, relativePath: '' } });
    check('в каталоге два раздела', kTop.entries.map((e: any) => e.name).join() === 'Документы каталога,Вложения каталога', kTop.entries);
    const kDocs = await ok({ action: 'list', ref: { rootId: K, relativePath: 'Документы каталога' } });
    check('документы каталога читаются из папки', kDocs.entries.length === 1 && kDocs.entries[0].name === 'valves.pdf', kDocs);
    const kRead = await ok({ action: 'read', ref: { rootId: K, relativePath: 'Документы каталога/valves.pdf' } });
    check('содержимое документа', Buffer.from(kRead.base64, 'base64').toString().startsWith('%PDF-1.4'));
    const KV = { rootId: K, relativePath: 'Документы каталога' };
    check('в каталоге нельзя ничего менять: создать, записать, переименовать, удалить, перенести', (await Promise.all([
      refused({ action: 'mkdir', parent: KV, name: 'X' }), refused({ action: 'publish', parent: KV, name: 'x.txt', base64: b64('1'), draftId: 'x' }),
      refused({ action: 'write', ref: { rootId: K, relativePath: 'Документы каталога/valves.pdf' }, base64: b64('1') }),
      refused({ action: 'rename', ref: { rootId: K, relativePath: 'Документы каталога/valves.pdf' }, name: 'z.pdf' }),
      refused({ action: 'trash', ref: { rootId: K, relativePath: 'Документы каталога/valves.pdf' } }), refused({ action: 'permanentDelete', ref: { rootId: K, relativePath: 'Документы каталога/valves.pdf' } }),
      refused({ action: 'move', ref: { rootId: K, relativePath: 'Документы каталога/valves.pdf' }, parent: { rootId: S, relativePath: '' }, name: 'v.pdf' }),
      refused({ action: 'copy', ref: { rootId: S, relativePath: 'Склад/a.txt' }, parent: KV, name: 'a.txt' }),
    ])).every((e) => e?.code === 'EACCES'));
    const cp = await ok({ action: 'copy', ref: { rootId: K, relativePath: 'Документы каталога/valves.pdf' }, parent: { rootId: S, relativePath: 'Склад' }, name: 'valves.pdf' });
    check('копия файла из каталога в свою папку — можно', cp.ref.relativePath === 'Склад/valves.pdf');
    check('поиск находит документ каталога', (await ok({ action: 'search', ref: { rootId: K, relativePath: '' }, requestId: 'k', query: 'valves' })).hits.length === 1);

    console.log('\n── отмена Ctrl+Z');
    resetUndo();
    await ok({ action: 'mkdir', parent: { rootId: S, relativePath: '' }, name: 'Отмена' });
    const u1 = await ok({ action: 'publish', parent: { rootId: S, relativePath: 'Отмена' }, name: 'один.txt', base64: b64('1'), draftId: 'x' });
    check('пока действий нет — нечего отменять', (await ok({ action: 'undoState' })).undo === null);
    const r1 = await ok({ action: 'rename', ref: u1.ref, name: 'два.txt' });
    check('после переименования есть что отменить', (await ok({ action: 'undoState' })).undo?.label.includes('Переименование'));
    await ok({ action: 'undo' });
    check('отмена переименования возвращает имя', (await ok({ action: 'list', ref: { rootId: S, relativePath: 'Отмена' } })).entries[0].name === 'один.txt');
    check('и появился «повтор»', !!(await ok({ action: 'undoState' })).redo);
    await ok({ action: 'redo' });
    check('повтор переименует снова', (await ok({ action: 'list', ref: { rootId: S, relativePath: 'Отмена' } })).entries[0].name === 'два.txt');
    await ok({ action: 'undo' });
    await ok({ action: 'mkdir', parent: { rootId: S, relativePath: '' }, name: 'Куда' });
    await ok({ action: 'move', ref: { rootId: S, relativePath: 'Отмена/один.txt' }, parent: { rootId: S, relativePath: 'Куда' }, name: 'один.txt' });
    await ok({ action: 'undo' });
    check('отмена переноса возвращает файл', (await ok({ action: 'list', ref: { rootId: S, relativePath: 'Отмена' } })).entries.some((e: any) => e.name === 'один.txt') && (await ok({ action: 'list', ref: { rootId: S, relativePath: 'Куда' } })).entries.length === 0);
    await ok({ action: 'trash', ref: { rootId: S, relativePath: 'Отмена/один.txt' } });
    check('в корзине', (await ok({ action: 'list', ref: { rootId: S, relativePath: 'Отмена' } })).entries.length === 0);
    await ok({ action: 'undo' });
    check('отмена удаления достаёт из корзины', (await ok({ action: 'list', ref: { rootId: S, relativePath: 'Отмена' } })).entries.some((e: any) => e.name === 'один.txt'));
    check('у другого сотрудника свой стек: ему нечего отменять', (await refused({ action: 'undo' }, OTHER))?.code === 'ENOENT');
    await ok({ action: 'rename', ref: { rootId: S, relativePath: 'Отмена/один.txt' }, name: 'три.txt' });
    check('новое действие сбрасывает повтор', (await ok({ action: 'undoState' })).redo === null);

    console.log('\n── отказы без прав');
    await ok({ action: 'mkdir', parent: { rootId: L, relativePath: '' }, name: 'Секрет' });
    check('чужое личное — не найдено', (await refused({ action: 'list', ref: { rootId: L, relativePath: 'Секрет' } }, OTHER))?.code === 'ENOENT');
    check('у другого свой пустой личный корень', (await ok({ action: 'list', ref: { rootId: L, relativePath: '' } }, OTHER)).entries.length === 0);
    canDisk = false;
    check('общий диск без права — EACCES', (await refused({ action: 'mkdir', parent: { rootId: S, relativePath: '' }, name: 'Нельзя' }))?.code === 'EACCES');
    check('личное без права диска доступно', !!(await ok({ action: 'mkdir', parent: { rootId: L, relativePath: '' }, name: 'Своё' })));
    canDisk = true;
    check('путь на диск C:\\ — понятная ошибка', (await refused({ action: 'resolveAddress', text: 'C:\\Users' }))?.code === 'EOUTSIDE');
    check('корень вне сервера — EOUTSIDE', (await refused({ action: 'list', ref: { rootId: 'C', relativePath: '' } }))?.code === 'EOUTSIDE');
    check('действие компьютера — UNSUPPORTED', (await refused({ action: 'shellMenu', refs: [] }))?.code === 'UNSUPPORTED');
    console.log(`\nПроверок: ${checks}`);
  } finally {
    server?.close(); await raw?.$disconnect().catch(() => {}); await drop?.();
    fs.rmSync(root, { recursive: true, force: true });
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
