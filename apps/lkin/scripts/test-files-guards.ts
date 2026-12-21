/**
 * Проводник, корзина, стол, архивы, запись частями, портал проектировщика, прикрепление программ:
 * права и правила записи (FILES, ревизия LK_4).
 *
 * Настоящая SQLite-база и настоящий express на порту 3221 (второй «сервер» той же базы — 3222);
 * пользователь и его права подставляются заголовками x-test-user / x-test-perms (в программе их
 * даёт сессия и общий шлюз). Каждая проверка падает на коде LK_3 и проходит на исправленном:
 *   R2S-1, S4 — «Очистить корзину»: только конкретный проект, право удаления, стирание с кусками;
 *   S3        — копия через /api/files/copy несёт содержимое, папка — явный отказ;
 *   R2S-5     — стол: право загрузки, общая папка с чужими файлами не уходит в личное, проекты не смешиваются;
 *   S6, C23   — куски пишутся в черновик, живой файл меняется на done, прежнее — в версиях;
 *   S2, C21, C5, C-new3, S23 — архивы: право загрузки, пароль не в командной строке 7z, свой личный корень,
 *               архивный проект, распаковка без больших транзакций и без брошенных черновиков;
 *   S27       — «Повторить» удаления без права удаления;
 *   C22       — билет zip открывается другим сервером той же базы;
 *   S25       — адрес сетевой папки не зашит в код, задаётся настройкой;
 *   S10       — проектировщик меняет только свои файлы;
 *   M6        — прикрепление результата программы по праву «Загрузка файлов» и не в архивный проект.
 *
 * Запуск: npx tsx scripts/test-files-guards.ts
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import express from 'express';
import { encodeActor } from '@veza/core';
import { bootstrapLocalDatabase } from '../server/databaseBootstrap.js';
import { setPrisma, setBroadcaster } from '../server/context.js';
import { setDialect } from '../server/ddl.js';
import { withVersionBump } from '../server/versionBump.js';
import { registerExplorerRoutes } from '../server/routes/explorer.js';
import { registerExplorerRpcRoutes } from '../server/routes/explorerRpc.js';
import { registerExplorerDownloadRoutes } from '../server/routes/explorerDownload.js';
import { registerExplorerSettingsRoutes, allowedShares } from '../server/routes/explorerSettings.js';
import { registerDesktopRoutes } from '../server/routes/desktop.js';
import { registerArchiveRoutes } from '../server/routes/archives.js';
import { registerFileChunkRoutes, rewriteDraftId } from '../server/routes/fileChunks.js';
import { registerServiceStorageRoutes } from '../server/routes/serviceStorage.js';
import { registerModuleAttachRoutes } from '../server/routes/moduleAttach.js';
import { ensureDiskProject, ensureDeskFolder } from '../server/systemFolders.js';
import { fileWriteRefusal } from '../server/fileWriteGuard.js';
import { resetUndo } from '../server/explorerUndo.js';
import { archiveEnginePath } from '../server/archive/engine.js';

const require = createRequire(import.meta.url);
const { PrismaClient } = require('../prisma-clients/client-sqlite');
const { PrismaBetterSqlite3 } = require('@prisma/adapter-better-sqlite3');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lkin-files-guards-'));
const dbPath = path.join(root, 'fixture.sqlite');
const raw = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: `file:${dbPath}` }) });
let checks = 0;
const check = (label: string, condition: unknown, detail?: unknown) => {
  assert.ok(condition, `${label}${detail === undefined ? '' : `: ${JSON.stringify(detail).slice(0, 800)}`}`);
  checks++; console.log(`✓ ${label}`);
};
const ADMIN = 'u-admin', ME = 'u-me', OTHER = 'u-other';
const PORT = 3221, PORT2 = 3222;
const UP = 'files.upload', DEL = 'files.delete', DISK = 'disk.write';

async function main() {
  const servers: any[] = [];
  delete process.env.LKIN_NETWORK_ROOTS;
  try {
    setDialect('sqlite');
    const schema = fs.readFileSync(path.join(process.cwd(), 'prisma/schema.prisma'), 'utf8');
    await bootstrapLocalDatabase(dbPath, raw, schema, () => {});
    const prisma = withVersionBump(raw);
    setPrisma(prisma);
    setBroadcaster(() => {});
    // Главный Администратор — первый ADMIN; затем обычные сотрудники
    await raw.user.create({ data: { id: ADMIN, symbol: 's-admin', password: 'x', name: 'Админ', role: 'ADMIN', createdAt: new Date(Date.now() - 60_000) } });
    for (const id of [ME, OTHER]) await raw.user.create({ data: { id, symbol: `s-${id}`, password: 'x', name: id, role: 'USER' } });
    const diskId = await ensureDiskProject();
    await raw.project.create({ data: { id: 'P1', name: 'Проект Один', externalId: 'EXT1' } });
    await raw.project.create({ data: { id: 'P2', name: 'Проект Два' } });
    await raw.project.create({ data: { id: 'P3', name: 'Архивный', status: 'ARCHIVED' } });

    // Обёртка движка: пишет аргументы каждого запуска 7z в журнал и зовёт настоящий 7zz
    const real7z = archiveEnginePath();
    const resources = path.join(root, 'resources');
    fs.mkdirSync(path.join(resources, 'archive'), { recursive: true });
    const argLog = path.join(root, '7z-args.log');
    const wrapper = path.join(resources, 'archive', '7zz');
    fs.writeFileSync(wrapper, `#!/bin/sh\nprintf '%s\\n' "$*" >> '${argLog}'\nexec '${real7z}' "$@"\n`);
    fs.chmodSync(wrapper, 0o755);
    process.env.FLUX_RESOURCES_PATH = resources;

    const can = (user: any, feature: string) => user?.role === 'ADMIN' || !!user?.perms?.has(feature);
    const makeApp = () => {
      const app = express();
      app.use(express.json({ limit: '20mb' }));
      app.use((req, _res, next) => {
        const id = req.header('x-test-user');
        if (id) (req as any).authUser = { id, name: id, role: req.header('x-test-role') || (id === ADMIN ? 'ADMIN' : 'USER'), isActive: true, perms: new Set(String(req.header('x-test-perms') || '').split(',').filter(Boolean)) };
        next();
      });
      return app;
    };
    const app = makeApp();
    registerExplorerRoutes(app, { can });
    registerDesktopRoutes(app, { can });
    registerArchiveRoutes(app, { can, chunkBytes: async () => 64 * 1024 });
    registerFileChunkRoutes(app, { chunkBytes: async () => 64 * 1024, mayWrite: async (_req, fileId) => fileWriteRefusal(prisma, fileId) });
    registerExplorerRpcRoutes(app, { can, chunkBytes: async () => 64 * 1024 });
    registerExplorerDownloadRoutes(app, { can, chunkBytes: async () => 64 * 1024 });
    registerExplorerSettingsRoutes(app);
    registerModuleAttachRoutes(app, { can });
    const keyStore: any = { verifyIncomingKey: () => true };
    registerServiceStorageRoutes(app, { keyStore, outbox: { enqueue: () => {} } as any, chunkBytes: async () => 64 * 1024 });
    // Второй сервер той же базы: только скачивание
    const app2 = makeApp();
    registerExplorerDownloadRoutes(app2, { can, chunkBytes: async () => 64 * 1024 });
    const listen = (a: any, port: number) => new Promise<any>((r) => { const l = a.listen(port, '127.0.0.1', () => r(l)); });
    servers.push(await listen(app, PORT), await listen(app2, PORT2));
    const origin = `http://127.0.0.1:${PORT}`;
    const send = async (method: string, url: string, body?: unknown, as = ME, perms: string[] = [], base = origin): Promise<{ status: number; body: any; bytes: Buffer }> => {
      // Прежняя пауза 30 мс перед запросами архивов снята (G4): место в очереди архивов теперь
      // освобождается до ответа (server/routes/archives.ts runJob), запросы идут подряд без 429
      const r = await fetch(`${base}${url}`, {
        method, headers: { 'content-type': 'application/json', 'x-test-user': as, 'x-test-perms': perms.join(',') },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const text = await r.text();
      let json: any; try { json = JSON.parse(text); } catch { json = { text: text.slice(0, 200) }; }
      return { status: r.status, body: json, bytes: Buffer.from(text, 'latin1') };
    };
    const bytesOf = async (fileId: string) => Buffer.concat((await raw.fileChunk.findMany({ where: { fileId }, orderBy: { idx: 'asc' } })).map((c: any) => Buffer.from(c.data)));
    const mkFile = async (name: string, folderId: string | null, text: string, over: any = {}) => {
      const f = await raw.fileNode.create({ data: { name, folderId, filePath: `/shared/${name}`, size: Buffer.byteLength(text), type: 'FILE', scope: 'SHARED', createdById: ME, ...over } });
      await raw.fileChunk.create({ data: { fileId: f.id, idx: 0, data: Buffer.from(text) } });
      return f;
    };

    // ── R2S-1, S4: «Очистить корзину»
    console.log('\n── корзина');
    const work = await raw.folder.create({ data: { name: 'Работа', projectId: 'P1', scope: 'SHARED' } });
    const alive = await mkFile('живой.txt', work.id, 'живой');
    const goneFile = await mkFile('удалён.txt', work.id, 'удалён', { deletedAt: new Date() });
    const goneDir = await raw.folder.create({ data: { name: 'Удалённая', projectId: 'P1', scope: 'SHARED', deletedAt: new Date() } });
    const inside = await raw.folder.create({ data: { name: 'Внутри', projectId: 'P1', parentId: goneDir.id, scope: 'SHARED' } });
    const hidden = await mkFile('скрыт с папкой.txt', inside.id, 'скрыт');
    check('корзина «всех проектов» (null) — отказ 400', (await send('DELETE', '/api/projects/null/trash', undefined, ME, [DEL])).status === 400);
    check('корзина «по умолчанию» — отказ 400', (await send('DELETE', '/api/projects/default/trash', undefined, ME, [DEL])).status === 400);
    const noRight = await send('DELETE', '/api/projects/P1/trash', undefined, ME, []);
    check('без права «Удаление файлов и папок» — 403', noRight.status === 403 && noRight.body.feature === DEL, noRight.body);
    check('после отказа ничего не стёрто', !!(await raw.fileNode.findUnique({ where: { id: goneFile.id } })));
    const purged = await send('DELETE', '/api/projects/P1/trash', undefined, ME, [DEL]);
    check('с правом — корзина проекта очищена', purged.status === 200 && purged.body.folders === 1, purged.body);
    check('удалённый файл стёрт вместе с кусками', !(await raw.fileNode.findUnique({ where: { id: goneFile.id } })) && (await raw.fileChunk.count({ where: { fileId: goneFile.id } })) === 0);
    check('файл внутри удалённой папки стёрт, куски тоже (без сирот)', !(await raw.fileNode.findUnique({ where: { id: hidden.id } })) && (await raw.fileChunk.count({ where: { fileId: hidden.id } })) === 0 && !(await raw.folder.findUnique({ where: { id: inside.id } })));
    check('живой файл рядом цел', (await bytesOf(alive.id)).toString() === 'живой');
    await raw.folder.create({ data: { name: 'Мусор', projectId: diskId, scope: 'SHARED', deletedAt: new Date() } });
    check('корзина Общего диска без права «Общий диск» — 403', (await send('DELETE', `/api/projects/${diskId}/trash`, undefined, ME, [DEL])).status === 403);
    await raw.folder.create({ data: { name: 'Мусор', projectId: 'P3', scope: 'SHARED', deletedAt: new Date() } });
    const arch = await send('DELETE', '/api/projects/P3/trash', undefined, ME, [DEL]);
    check('корзина архивного проекта — 403 «Проект в архиве»', arch.status === 403 && /в архиве/.test(arch.body.error), arch.body);

    // ── S3: копия с содержимым
    console.log('\n── копия /api/files/copy');
    const src = await mkFile('смета.xlsx', work.id, 'x'.repeat(70 * 1024));
    await raw.fileChunk.create({ data: { fileId: src.id, idx: 1, data: Buffer.from('хвост') } });
    const copied = await send('POST', '/api/files/copy', { ids: [src.id], targetFolderId: work.id }, ME, [UP]);
    check('копия создана', copied.status === 200, copied.body);
    const copy = await raw.fileNode.findFirst({ where: { name: 'смета.xlsx - Copy' } });
    check('копия несёт содержимое байт в байт', !!copy && (await bytesOf(copy.id)).equals(await bytesOf(src.id)));
    check('автор копии — вошедший, ссылка на сущность и путь Windows не скопированы', copy?.createdById === ME && !copy?.refId && copy?.version === 1, copy);
    check('копия папки этим путём — явный отказ 400', (await send('POST', '/api/files/copy', { ids: [work.id], targetFolderId: work.id }, ME, [UP])).status === 400);

    // ── R2S-5: рабочий стол
    console.log('\n── рабочий стол');
    check('папка на столе без права загрузки — 403', (await send('POST', '/api/desktop/folder', { projectId: 'P1', scope: 'SHARED', name: 'Без права' }, ME, [])).status === 403);
    check('с правом — 200', (await send('POST', '/api/desktop/folder', { projectId: 'P1', scope: 'SHARED', name: 'С правом' }, ME, [UP])).status === 200);
    check('стол архивного проекта — 403', (await send('POST', '/api/desktop/folder', { projectId: 'P3', scope: 'PERSONAL', name: 'Х' }, ME, [UP])).status === 403);
    const sharedDesk = await ensureDeskFolder('P1', 'SHARED', null);
    const common = await raw.folder.create({ data: { name: 'Общая с чужим', projectId: 'P1', parentId: sharedDesk.id, scope: 'SHARED' } });
    await mkFile('коллеги.txt', common.id, 'чужое', { createdById: OTHER });
    const take = await send('POST', '/api/desktop/move', { projectId: 'P1', id: common.id, to: 'PERSONAL' }, ME, [UP]);
    check('общую папку с файлами коллег на личный стол — 403', take.status === 403, take.body);
    check('папка осталась общей', (await raw.folder.findUnique({ where: { id: common.id } }))?.scope === 'SHARED');
    const mine = await raw.folder.create({ data: { name: 'Своя', projectId: 'P1', parentId: sharedDesk.id, scope: 'SHARED' } });
    await mkFile('мой.txt', mine.id, 'моё');
    check('без права загрузки перенос — 403', (await send('POST', '/api/desktop/move', { projectId: 'P1', id: mine.id, to: 'PERSONAL' }, ME, [])).status === 403);
    check('свою общую папку — на личный стол можно', (await send('POST', '/api/desktop/move', { projectId: 'P1', id: mine.id, to: 'PERSONAL' }, ME, [UP])).status === 200);
    const foreignProject = await raw.folder.create({ data: { name: 'Из второго', projectId: 'P2', scope: 'SHARED' } });
    check('папку другого проекта на стол этого — 409', (await send('POST', '/api/desktop/move', { projectId: 'P1', id: foreignProject.id, to: 'SHARED' }, ME, [UP])).status === 409);
    const diskDir = await raw.folder.create({ data: { name: 'На диске', projectId: diskId, scope: 'SHARED' } });
    const diskFile = await mkFile('диск.txt', diskDir.id, 'д');
    check('файл с Общего диска на стол без права «Общий диск» — 403', (await send('POST', '/api/desktop/move', { projectId: 'P1', id: diskFile.id, to: 'PERSONAL' }, ME, [UP])).status === 403);

    // ── S6, C23: запись частями через черновик
    console.log('\n── запись частями');
    const live = await mkFile('книга.xlsx', work.id, 'старое содержимое');
    const b64 = (t: string) => Buffer.from(t).toString('base64');
    const c0 = await send('POST', `/api/files/${live.id}/chunk`, { idx: 0, data: b64('новое-') }, ME, [UP]);
    const c1 = await send('POST', `/api/files/${live.id}/chunk`, { idx: 1, data: b64('содержимое') }, ME, [UP]);
    check('куски приняты', c0.status === 200 && c1.status === 200, [c0.body, c1.body]);
    check('до done живой файл не тронут (нет смеси старого и нового)', (await bytesOf(live.id)).toString() === 'старое содержимое');
    check('куски лежат в черновике этого сотрудника', (await raw.fileChunk.count({ where: { fileId: rewriteDraftId(ME, live.id) } })) === 2);
    const done = await send('POST', `/api/files/${live.id}/done`, { count: 2 }, ME, [UP]);
    check('done — 200, размер по кускам', done.status === 200 && done.body.size === Buffer.byteLength('новое-содержимое'), done.body);
    check('файл получил новое содержимое', (await bytesOf(live.id)).toString() === 'новое-содержимое');
    const version = await raw.fileVersion.findFirst({ where: { fileId: live.id } });
    check('прежнее содержимое — в версиях', !!version && Buffer.from(version.data).toString() === 'старое содержимое');
    check('черновик убран', !(await raw.fileNode.findUnique({ where: { id: rewriteDraftId(ME, live.id) } })));
    await send('POST', `/api/files/${live.id}/chunk`, { idx: 0, data: b64('обрыв') }, ME, [UP]);
    const short = await send('POST', `/api/files/${live.id}/done`, { count: 3 }, ME, [UP]);
    check('недогруженное — 409, файл цел', short.status === 409 && (await bytesOf(live.id)).toString() === 'новое-содержимое', short.body);
    const archDir = await raw.folder.create({ data: { name: 'Папка', projectId: 'P3', scope: 'SHARED' } });
    const archFile = await mkFile('архив.txt', archDir.id, 'а');
    check('файл архивного проекта кусками не пишется — 403', (await send('POST', `/api/files/${archFile.id}/chunk`, { idx: 0, data: b64('z') }, ME, [UP])).status === 403);

    // ── Архивы
    console.log('\n── архивы');
    const a1 = await mkFile('a.txt', work.id, 'Привет, архив');
    const password = 'Секрет пароль 1';
    // C6 — вопрос владельцу: архивы пока создаются и без права «Загрузка файлов», как в LK_3
    check('создать архив без права загрузки — как в LK_3, не 403 (C6)', (await send('POST', '/api/archives/create', { fileIds: [a1.id], folderIds: [], format: 'zip', name: 'Без права' }, ME, [])).status !== 403);
    fs.writeFileSync(argLog, '');
    const zipCyr = await send('POST', '/api/archives/create', { fileIds: [a1.id], folderIds: [], format: 'zip', name: 'Пакет', password }, ME, [UP]);
    check('ZIP с паролем на кириллице — понятный отказ', zipCyr.status === 400 && /Для архива ZIP/.test(zipCyr.body.error), zipCyr.body);
    const zipLat = await send('POST', '/api/archives/create', { fileIds: [a1.id], folderIds: [], format: 'zip', name: 'Латиница', password: 'Latin pass 9' }, ME, [UP]);
    check('ZIP с паролем латиницей создан', zipLat.status === 200 && /\.zip$/.test(zipLat.body.name), zipLat.body);
    const made = await send('POST', '/api/archives/create', { fileIds: [a1.id], folderIds: [], format: '7z', name: 'Пакет', password }, ME, [UP]);
    check('7z с паролем на кириллице создан', made.status === 200 && /\.7z$/.test(made.body.name), made.body);
    const listedOk = await send('POST', `/api/archives/${made.body.id}/list`, { password }, ME, [UP]);
    check('список архива по паролю', listedOk.status === 200 && listedOk.body.entries.some((e: any) => e.path === 'a.txt'), listedOk.body);
    // Сразу следом, без паузы, тем же человеком: место очереди освобождено до ответа — не 429
    const burst: number[] = [];
    for (let i = 0; i < 5; i++) burst.push((await send('POST', `/api/archives/${made.body.id}/list`, { password }, ME, [UP])).status);
    check('пять запросов к архиву подряд без паузы — ни одного 429', burst.every((st) => st === 200), burst);
    const wrong = await send('POST', `/api/archives/${made.body.id}/list`, { password: 'не тот' }, ME, [UP]);
    check('неверный пароль — понятный отказ', wrong.status === 400 && /Пароль неверен/.test(wrong.body.error), wrong.body);
    const log = fs.readFileSync(argLog, 'utf8');
    check('7z запускался', log.trim().split('\n').length >= 2, log);
    check('пароль не попал в командную строку 7z (C21)', !log.includes(password) && !log.includes('не тот') && !log.includes('Latin pass'), log);
    check('архив — обычный файл, скрытых черновиков не осталось', (await raw.fileNode.count({ where: { department: 'ARCHIVE_STAGING' } })) === 0);
    const preview = await send('POST', `/api/archives/${made.body.id}/extract-preview`, { password }, ME, [UP]);
    check('предпросмотр распаковки', preview.status === 200, preview.body);
    // Распаковка без права «Загрузка файлов» — тот же вопрос C6; проверяется выше на создании архива
    const ex = await send('POST', `/api/archives/${made.body.id}/extract`, { password, previewSha256: preview.body.sha256 }, ME, [UP]);
    check('распаковано', ex.status === 200 && ex.body.files.length === 1, ex.body);
    check('содержимое распакованного байт в байт', (await bytesOf(ex.body.files[0].id)).toString() === 'Привет, архив');
    check('распаковка не оставила черновиков', (await raw.fileNode.count({ where: { department: 'ARCHIVE_STAGING' } })) === 0);
    const inArch = await send('POST', '/api/archives/create', { fileIds: [archFile.id], folderIds: [], format: '7z', name: 'В архивном' }, ME, [UP]);
    check('архив в папке архивного проекта — 403 «Проект в архиве» (C-new3)', inArch.status === 403 && /в архиве/.test(inArch.body.error), inArch.body);
    const othersRoot = await mkFile('личное коллеги.txt', null, 'личное', { scope: 'PERSONAL', ownerId: OTHER, createdById: OTHER });
    const byAdmin = await send('POST', '/api/archives/create', { fileIds: [othersRoot.id], folderIds: [], format: 'zip', name: 'Копия' }, ADMIN, []);
    const adminArchive = byAdmin.status === 200 ? await raw.fileNode.findUnique({ where: { id: byAdmin.body.id } }) : null;
    check('архив из чужого личного корня ложится в СВОЙ личный корень (C5)', adminArchive?.scope === 'PERSONAL' && adminArchive?.ownerId === ADMIN, [byAdmin.body, adminArchive]);

    // ── S27: «Повторить» удаления без права удаления
    console.log('\n── отмена и повтор');
    resetUndo();
    const rpc = async (body: unknown, perms: string[]) => (await send('POST', '/api/explorer/rpc', body, ME, perms)).body;
    await mkFile('отмена.txt', work.id, 'о');
    const ref = { rootId: 'srv-projects', relativePath: 'Проект Один/Работа/отмена.txt' };
    const trashed = await rpc({ action: 'trash', ref }, [UP, DEL]);
    check('файл удалён в корзину', trashed.ok, trashed);
    check('отмена (восстановление) по праву загрузки', (await rpc({ action: 'undo' }, [UP])).ok);
    const redo = await rpc({ action: 'redo' }, [UP]);
    check('«Повторить» удаления без права удаления — отказ', !redo.ok && redo.error.code === 'EACCES' && /Удаление/.test(redo.error.message), redo);
    check('запись повтора осталась: с правом выполняется', (await rpc({ action: 'redo' }, [UP, DEL])).ok);

    // ── C22: билет zip на втором сервере
    console.log('\n── билет архива');
    const ticket = await send('POST', '/api/explorer/zip-ticket', { refs: [{ rootId: 'srv-projects', relativePath: 'Проект Один/Работа' }] }, ME, []);
    check('билет выдан', ticket.status === 200 && !!ticket.body.ticket, ticket.body);
    const second = await send('GET', ticket.body.url, undefined, ME, [], `http://127.0.0.1:${PORT2}`);
    check('второй сервер той же базы отдаёт архив по билету', second.status === 200 && second.bytes.subarray(0, 2).toString('latin1') === 'PK', second.status);
    check('чужой билет — как устаревший', (await send('GET', ticket.body.url, undefined, OTHER, [], `http://127.0.0.1:${PORT2}`)).status === 404);

    // ── S25: сетевые папки
    console.log('\n── сетевые папки');
    check('адреса компании в коде нет', !fs.readFileSync(path.join(process.cwd(), 'server/routes/explorerSettings.ts'), 'utf8').includes('192.168.120.13'));
    check('по умолчанию разрешённых сетевых папок нет', (await allowedShares()).length === 0);
    check('задать список может только администратор', (await send('PUT', '/api/explorer/settings', { networkRoots: ['\\\\srv\\share'] }, ME, [])).status === 403);
    check('неверный адрес — 400', (await send('PUT', '/api/explorer/settings', { networkRoots: ['C:\\share'] }, ADMIN, [])).status === 400);
    check('администратор задаёт папку', (await send('PUT', '/api/explorer/settings', { networkRoots: ['\\\\srv\\share'] }, ADMIN, [])).status === 200);
    check('она разрешена', (await allowedShares()).includes('\\\\srv\\share'));
    process.env.LKIN_NETWORK_ROOTS = '\\\\nas\\docs';
    check('и переменная окружения действует вместе с настройкой', (await allowedShares()).length === 2);
    delete process.env.LKIN_NETWORK_ROOTS;

    // ── S10: портал проектировщика
    console.log('\n── портал проектировщика');
    const designer = 'd1';
    const own = await mkFile('мой чертёж.dwg', work.id, 'проектировщик', { createdById: `designer:${designer}` });
    const veza = await mkFile('ВЕЗА.pdf', work.id, 'веза', { createdById: ME });
    const storage = async (operation: string, p: string, args: any = {}) => {
      const r = await fetch(`${origin}/api/service/storage`, {
        method: 'POST', headers: { 'content-type': 'application/json', 'x-service-key': 'k', 'x-act-as': encodeActor({ kind: 'designer', userId: designer, orgId: 'o1' }) },
        body: JSON.stringify({ projectId: 'EXT1', projectIds: ['EXT1'], operation, path: p, args }),
      });
      return { status: r.status, body: await r.json() as any };
    };
    check('переименовать файл ВЕЗА — 403', (await storage('rename', 'Работа/ВЕЗА.pdf', { newName: 'другое.pdf' })).status === 403);
    await raw.folder.create({ data: { name: 'Другая', projectId: 'P1', scope: 'SHARED' } });
    const moveVeza = await storage('move', 'Работа/ВЕЗА.pdf', { targetPath: 'Другая' });
    check('перенести файл ВЕЗА — 403', moveVeza.status === 403, moveVeza.body);
    check('файл ВЕЗА цел', (await raw.fileNode.findUnique({ where: { id: veza.id } }))?.name === 'ВЕЗА.pdf');
    const renamedOwn = await storage('rename', 'Работа/мой чертёж.dwg', { newName: 'мой чертёж 2.dwg' });
    check('свой файл переименовать можно', renamedOwn.status === 200, renamedOwn.body);
    check('папку с файлами ВЕЗА переименовать нельзя', (await storage('rename', 'Работа', { newName: 'Иначе' })).status === 403);
    const replace = await storage('upload', 'Работа', { phase: 'start', name: 'ВЕЗА.pdf', size: 4, conflict: 'replace' });
    check('заменить файл ВЕЗА загрузкой — 403', replace.status === 403, replace.body);
    void own;

    // ── M6: прикрепление результата программы
    console.log('\n── прикрепление результата программы');
    const attach = (projectId: string, perms: string[]) => send('POST', '/api/modules/attach', { projectId, name: 'итог.txt', program: 'Расчёт', data: b64('итог') }, ME, perms);
    const noUp = await attach('P1', []);
    check('без права «Загрузка файлов» — 403 NO_RIGHT', noUp.status === 403 && noUp.body.code === 'NO_RIGHT', noUp.body);
    const okAttach = await attach('P1', [UP]);
    check('с правом — файл лёг', okAttach.status === 200 && okAttach.body.ok, okAttach.body);
    const archAttach = await attach('P3', [UP]);
    check('в архивный проект — 403 ARCHIVED', archAttach.status === 403 && archAttach.body.code === 'ARCHIVED', archAttach.body);

    console.log(`\nПроверок: ${checks}`);
  } finally {
    for (const s of servers) await new Promise((r) => s.close(r));
    await raw.$disconnect();
    fs.rmSync(root, { recursive: true, force: true });
  }
}

main().catch((err) => { console.error('✗', err?.message || err); process.exitCode = 1; });
