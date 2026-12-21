/**
 * Проводник на сервере: загрузка частями с докачкой, скачивание и архив zip.
 *
 * Настоящие SQLite и express. Проверено: докачка после обрыва (повторный start
 * возвращает принятые куски), отмена, предел размера, конфликт имён (спросить,
 * заменить с версией, оставить оба, пропустить), порча куска, чужая загрузка,
 * архив проекта и «Каталога ВЕЗА», «внутреннее» для проектировщика, и главное —
 * архив открывается стандартным `unzip -t`, а распакованное совпадает с исходным.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import express from 'express';
import { bootstrapLocalDatabase } from '../server/databaseBootstrap.js';
import { setPrisma, setBroadcaster } from '../server/context.js';
import { setDialect } from '../server/ddl.js';
import { withVersionBump } from '../server/versionBump.js';
import { registerExplorerRpcRoutes } from '../server/routes/explorerRpc.js';
import { registerExplorerUploadRoutes } from '../server/routes/explorerUpload.js';
import { registerExplorerDownloadRoutes } from '../server/routes/explorerDownload.js';
import { registerExplorerSettingsRoutes } from '../server/routes/explorerSettings.js';
import { registerFileChunkRoutes } from '../server/routes/fileChunks.js';
import { ensureProjectFolders, setUploadLimit } from '../server/projectFolders.js';
import { INTERNAL_FOLDER_NAME } from '../server/explorerNames.js';
import { permRuleFor } from '../server/permRoutes.js';
import { ensureDiskProject } from '../server/systemFolders.js';

const require = createRequire(import.meta.url);
const { PrismaClient } = require('../prisma-clients/client-sqlite');
const { PrismaBetterSqlite3 } = require('@prisma/adapter-better-sqlite3');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lkin-explorer-transfer-'));
const dbPath = path.join(root, 'fixture.sqlite');
const raw = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: `file:${dbPath}` }) });
let checks = 0;
const check = (label: string, condition: unknown, detail?: unknown) => {
  assert.ok(condition, `${label}${detail === undefined ? '' : `: ${JSON.stringify(detail).slice(0, 600)}`}`);
  checks++; console.log(`✓ ${label}`);
};
const ME = 'u-me', OTHER = 'u-other', DESIGNER = 'u-designer';
const PIECE = 64 * 1024;
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');

async function main() {
  let server: any;
  try {
    setDialect('sqlite');
    const schema = fs.readFileSync(path.join(process.cwd(), 'prisma/schema.prisma'), 'utf8');
    await bootstrapLocalDatabase(dbPath, raw, schema, () => {});
    setPrisma(withVersionBump(raw));
    setBroadcaster(() => {});
    for (const [id, role] of [[ME, 'USER'], [OTHER, 'USER'], [DESIGNER, 'EXTERNAL_DESIGNER']]) await raw.user.create({ data: { id, symbol: `s-${id}`, password: 'x', name: id, role } });
    await ensureDiskProject();
    await raw.project.create({ data: { id: 'P1', name: 'Насосная', code: 'Н-1' } });
    await ensureProjectFolders(raw, 'P1');
    const docsDir = path.join(root, 'catalog-documents'); fs.mkdirSync(docsDir);
    const catalogPdf = Buffer.from('%PDF-1.4\n% каталог\n');
    fs.writeFileSync(path.join(docsDir, 'valves.pdf'), catalogPdf);

    const app = express();
    app.use(express.json({ limit: '10mb' }));
    app.use((req, _res, next) => { const id = req.header('x-test-user'); if (id) (req as any).authUser = { id, name: id, role: id === DESIGNER ? 'EXTERNAL_DESIGNER' : 'USER', isActive: true }; next(); });
    const deps = { can: () => true, chunkBytes: async () => PIECE, catalogDocsDirs: () => [docsDir] };
    registerExplorerRpcRoutes(app, deps); registerExplorerUploadRoutes(app, deps); registerExplorerDownloadRoutes(app, deps); registerExplorerSettingsRoutes(app);
    registerFileChunkRoutes(app, { chunkBytes: async () => PIECE, mayWrite: async () => '' });
    server = await new Promise<any>((r) => { const l = app.listen(0, '127.0.0.1', () => r(l)); });
    const origin = `http://127.0.0.1:${server.address().port}`;
    const call = async (method: string, url: string, body?: unknown, as: string | null = ME, headers: Record<string, string> = {}) => {
      const r = await fetch(`${origin}${url}`, { method, headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(as ? { 'x-test-user': as } : {}), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
      const ct = r.headers.get('content-type') || '';
      return { status: r.status, body: ct.includes('json') ? await r.json() as any : null, res: r };
    };
    const rpc = async (body: unknown, as: string | null = ME) => (await call('POST', '/api/explorer/rpc', body, as)).body;
    const P = 'srv-projects', S = 'srv-shared', K = 'srv-catalog';
    const DIR = 'Н-1 Насосная/01 Исходные данные';

    /** Отправить куски файла из списка номеров */
    const sendChunks = async (id: string, data: Buffer, idxs: number[], as = ME) => {
      for (const i of idxs) {
        const piece = data.subarray(i * PIECE, (i + 1) * PIECE);
        const r = await call('POST', `/api/explorer/upload/${id}/chunk`, { idx: i, data: piece.toString('base64') }, as, { 'x-chunk-sha256': sha(piece) });
        assert.equal(r.status, 200, JSON.stringify(r.body));
      }
    };
    const start = (name: string, data: Buffer, over: Record<string, unknown> = {}, as = ME) =>
      call('POST', '/api/explorer/upload/start', { rootId: P, path: DIR, name, size: data.length, lastModified: 1700000000000, conflict: 'ask', ...over }, as);

    console.log('\n── загрузка частями и докачка');
    const big = randomBytes(PIECE * 4 + 1234); // 5 кусков, последний неполный
    const s1 = await start('схема.bin', big);
    check('start: загрузка начата, кусков принято нет', s1.status === 200 && s1.body.have.length === 0 && s1.body.chunkBytes === PIECE, s1.body);
    check('пока не доехало, файла в папке нет', (await rpc({ action: 'list', ref: { rootId: P, relativePath: DIR } })).data.entries.length === 0);
    await sendChunks(s1.body.id, big, [0, 2]); // связь оборвалась на трёх кусках из пяти
    const early = await call('POST', `/api/explorer/upload/${s1.body.id}/done`, { count: 5 });
    check('done раньше времени — 409 с числом кусков', early.status === 409 && /получено 2 из 5/.test(early.body.error), early.body);
    const s1b = await start('схема.bin', big); // страницу перезагрузили, файл выбрали снова
    check('докачка: тот же start возвращает прежнюю загрузку и принятые куски', s1b.body.id === s1.body.id && s1b.body.resumed === true && s1b.body.have.join() === '0,2', s1b.body);
    const listed = await call('GET', '/api/explorer/uploads');
    check('список незавершённых для окна после перезагрузки', listed.body.uploads.length === 1 && listed.body.uploads[0].have.join() === '0,2' && listed.body.uploads[0].name === 'схема.bin', listed.body);
    await sendChunks(s1.body.id, big, [1, 3, 4]);
    const d1 = await call('POST', `/api/explorer/upload/${s1.body.id}/done`, { count: 5 });
    check('done: файл создан', d1.status === 200 && d1.body.name === 'схема.bin' && d1.body.size === big.length, d1.body);
    const back = await call('GET', `/api/explorer/download?rootId=${P}&path=${encodeURIComponent(`${DIR}/схема.bin`)}`);
    const backBytes = Buffer.from(await back.res.arrayBuffer());
    check('скачанное совпадает с загруженным байт в байт', backBytes.equals(big) && /attachment/.test(back.res.headers.get('content-disposition') || ''));
    check('повтор done после потерянного ответа — тот же успех', (await call('POST', `/api/explorer/upload/${s1.body.id}/done`, { count: 5 })).body.already === true);
    check('у файла нет «хвоста» от загрузки: список незавершённых пуст', (await call('GET', '/api/explorer/uploads')).body.uploads.length === 0);

    console.log('\n── отказы при загрузке');
    const small = Buffer.from('привет');
    const sBad = await start('битый.txt', small);
    const bad = await call('POST', `/api/explorer/upload/${sBad.body.id}/chunk`, { idx: 0, data: small.toString('base64') }, ME, { 'x-chunk-sha256': 'deadbeef' });
    check('порча куска — 422', bad.status === 422);
    check('неверный номер и пустой кусок — 400', (await call('POST', `/api/explorer/upload/${sBad.body.id}/chunk`, { idx: 9, data: 'AAAA' })).status === 400 && (await call('POST', `/api/explorer/upload/${sBad.body.id}/chunk`, { idx: 0, data: '' })).status === 400);
    check('кусок не того размера — 400', (await call('POST', `/api/explorer/upload/${sBad.body.id}/chunk`, { idx: 0, data: Buffer.from('мало').toString('base64') })).status === 400);
    check('чужая загрузка — 404 для другого сотрудника', (await call('POST', `/api/explorer/upload/${sBad.body.id}/chunk`, { idx: 0, data: small.toString('base64') }, OTHER)).status === 404 && (await call('DELETE', `/api/explorer/upload/${sBad.body.id}`, undefined, OTHER)).status === 404);
    await sendChunks(sBad.body.id, small, [0]);
    const cancel = await call('DELETE', `/api/explorer/upload/${sBad.body.id}`);
    check('отмена: загрузка и куски стёрты', cancel.status === 200 && (await raw.fileChunk.count({ where: { fileId: sBad.body.id } })) === 0 && !(await raw.fileNode.findUnique({ where: { id: sBad.body.id } })));
    check('после отмены файла нет, докачивать нечего', (await call('GET', `/api/explorer/upload/${sBad.body.id}`)).status === 404 && !(await rpc({ action: 'list', ref: { rootId: P, relativePath: DIR } })).data.entries.some((e: any) => e.name === 'битый.txt'));
    check('предел по умолчанию — 2 ГБ; больше — 413', (await call('GET', '/api/explorer/settings')).body.uploadMaxBytes === 2 * 1024 ** 3 && (await call('POST', '/api/explorer/upload/start', { rootId: P, path: DIR, name: 'огромный.iso', size: 2 * 1024 ** 3 + 1 })).status === 413);
    check('предел — настройка администратора: обычному сотруднику нельзя', (await call('PUT', '/api/explorer/settings', { uploadMaxBytes: 5e6 })).status === 403);
    check('и ниже 1 МБ нельзя', !!(await setUploadLimit(raw, 100)));
    await setUploadLimit(raw, 1024 * 1024);
    const over = await start('мегабайт.bin', Buffer.alloc(1024 * 1024 + 1));
    check('настроенный предел действует (1 МБ)', over.status === 413 && /предела/.test(over.body.error), over.body);
    await setUploadLimit(raw, 2 * 1024 ** 3);
    check('в «Каталог ВЕЗА» грузить нельзя', (await call('POST', '/api/explorer/upload/start', { rootId: K, path: 'Документы каталога', name: 'x.pdf', size: 3 })).status === 403);
    check('в корень «Проектов» нельзя', (await call('POST', '/api/explorer/upload/start', { rootId: P, path: '', name: 'x.pdf', size: 3 })).status === 400);
    check('проектировщик не грузит во «внутреннее»', (await call('POST', '/api/explorer/upload/start', { rootId: P, path: `Н-1 Насосная/${INTERNAL_FOLDER_NAME}`, name: 'x.pdf', size: 3 }, DESIGNER)).status === 404);
    await raw.project.update({ where: { id: 'P1' }, data: { status: 'ARCHIVED' } });
    check('в архивный проект грузить нельзя', (await start('архив.txt', small)).status === 403);
    await raw.project.update({ where: { id: 'P1' }, data: { status: 'ACTIVE' } });
    check('права функций: start, chunk, done требуют files.upload; rpc — по действию', permRuleFor('POST', '/api/explorer/upload/start')?.perm === 'files.upload' && permRuleFor('PUT', '/api/explorer/upload/x/chunk')?.perm === 'files.upload'
      && permRuleFor('POST', '/api/explorer/rpc', { action: 'mkdir' })?.perm === 'files.upload' && permRuleFor('POST', '/api/explorer/rpc', { action: 'trash' })?.perm === 'files.delete'
      && permRuleFor('POST', '/api/explorer/rpc', { action: 'list' }) === null && permRuleFor('GET', '/api/explorer/download') === null);

    console.log('\n── конфликт имён');
    const v1 = Buffer.from('версия один');
    const first = await start('конфликт.txt', v1, { lastModified: 1 });
    await sendChunks(first.body.id, v1, [0]); await call('POST', `/api/explorer/upload/${first.body.id}/done`, { count: 1 });
    const v2 = Buffer.from('версия два, подлиннее');
    const ask = await start('Конфликт.TXT', v2, { lastModified: 2 });
    check('имя занято (без учёта регистра) — 409 «спросить»', ask.status === 409 && ask.body.conflict === true && ask.body.existing.size === v1.length, ask.body);
    const skip = await start('конфликт.txt', v2, { lastModified: 2, conflict: 'skip' });
    check('«пропустить» — ничего не создаётся', skip.body.skipped === true && (await raw.fileNode.count({ where: { department: 'EXPLORER_UPLOAD' } })) === 0);
    const keep = await start('конфликт.txt', v2, { lastModified: 2, conflict: 'keep' });
    check('«оставить оба» — свободное имя', keep.body.name === 'конфликт (2).txt', keep.body);
    await sendChunks(keep.body.id, v2, [0]); await call('POST', `/api/explorer/upload/${keep.body.id}/done`, { count: 1 });
    const rep = await start('конфликт.txt', v2, { lastModified: 3, conflict: 'replace' });
    check('«заменить» — та же запись', rep.status === 200 && rep.body.replace === true);
    await sendChunks(rep.body.id, v2, [0]);
    const repDone = await call('POST', `/api/explorer/upload/${rep.body.id}/done`, { count: 1 });
    const dirList = (await rpc({ action: 'list', ref: { rootId: P, relativePath: DIR } })).data.entries.map((e: any) => e.name);
    check('после замены: два файла «конфликт» и «конфликт (2)» (старый не размножился)', repDone.status === 200 && repDone.body.replaced === true && dirList.filter((n: string) => n.startsWith('конфликт')).length === 2, dirList);
    const replacedRead = await rpc({ action: 'read', ref: { rootId: P, relativePath: `${DIR}/конфликт.txt` } });
    check('содержимое заменено', Buffer.from(replacedRead.data.base64, 'base64').toString() === 'версия два, подлиннее');
    const fileRow = await raw.fileNode.findFirst({ where: { name: 'конфликт.txt' } });
    const vers = await raw.fileVersion.findMany({ where: { fileId: fileRow.id } });
    check('прежнее содержимое осталось версией', vers.length === 1 && Buffer.from(vers[0].data).toString() === 'версия один', vers.length);
    check('лишних кусков и скрытых записей не осталось', (await raw.fileChunk.count({ where: { fileId: fileRow.id } })) === 1 && (await raw.fileNode.count({ where: { type: 'CHAT_FILE' } })) === 0);

    console.log('\n── скачивание и показ в окне');
    const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
    await rpc({ action: 'publish', parent: { rootId: P, relativePath: DIR }, name: 'схема.png', base64: png.toString('base64'), draftId: 'x' });
    await rpc({ action: 'publish', parent: { rootId: P, relativePath: DIR }, name: 'опасный.svg', base64: Buffer.from('<svg onload="alert(1)"/>').toString('base64'), draftId: 'x' });
    const inl = await call('GET', `/api/explorer/download?rootId=${P}&path=${encodeURIComponent(`${DIR}/схема.png`)}&inline=1`);
    check('картинка: показ в окне, с песочницей и без угадывания типа', inl.res.headers.get('content-type') === 'image/png' && /^inline/.test(inl.res.headers.get('content-disposition') || '') && /sandbox/.test(inl.res.headers.get('content-security-policy') || '') && inl.res.headers.get('x-content-type-options') === 'nosniff');
    const svg = await call('GET', `/api/explorer/download?rootId=${P}&path=${encodeURIComponent(`${DIR}/опасный.svg`)}&inline=1`);
    check('SVG показывать в окне нельзя — только вложением', svg.res.headers.get('content-type') === 'application/octet-stream' && /^attachment/.test(svg.res.headers.get('content-disposition') || ''));
    const etag = inl.res.headers.get('etag')!;
    check('повторный показ — 304 по ETag (миниатюры не качаются заново)', (await call('GET', `/api/explorer/download?rootId=${P}&path=${encodeURIComponent(`${DIR}/схема.png`)}&inline=1`, undefined, ME, { 'if-none-match': etag })).status === 304);
    check('скачивание папки обычным способом — отказ с подсказкой про архив', (await call('GET', `/api/explorer/download?rootId=${P}&path=${encodeURIComponent(DIR)}`)).status === 400);
    check('без входа — 401', (await call('GET', `/api/explorer/download?rootId=${P}&path=x`, undefined, null)).status === 401);
    const kdl = await call('GET', `/api/explorer/download?rootId=${K}&path=${encodeURIComponent('Документы каталога/valves.pdf')}&inline=1`);
    check('документ каталога открывается как PDF', kdl.res.headers.get('content-type') === 'application/pdf' && Buffer.from(await kdl.res.arrayBuffer()).equals(catalogPdf));

    console.log('\n── архив zip');
    await rpc({ action: 'mkdir', parent: { rootId: P, relativePath: 'Н-1 Насосная/02 Расчёты' }, name: 'Пустая папка' });
    await rpc({ action: 'mkdir', parent: { rootId: P, relativePath: 'Н-1 Насосная/02 Расчёты' }, name: 'Вложенная' });
    const nested = randomBytes(PIECE * 2 + 5);
    await rpc({ action: 'publish', parent: { rootId: P, relativePath: 'Н-1 Насосная/02 Расчёты/Вложенная' }, name: 'Расчёт №1 (итог).bin', base64: nested.toString('base64'), draftId: 'x' });
    await rpc({ action: 'publish', parent: { rootId: P, relativePath: 'Н-1 Насосная/02 Расчёты' }, name: 'пусто.txt', base64: '', draftId: 'x' });
    await rpc({ action: 'publish', parent: { rootId: P, relativePath: `Н-1 Насосная/${INTERNAL_FOLDER_NAME}` }, name: 'маржа.txt', base64: Buffer.from('секрет').toString('base64'), draftId: 'x' });
    const zipTo = async (refs: any[], as = ME, name = 'a.zip') => {
      const t = await call('POST', '/api/explorer/zip-ticket', { refs }, as);
      if (t.status !== 200) return { ticket: t, file: '' };
      const r = await call('GET', t.body.url, undefined, as);
      const file = path.join(root, name);
      fs.writeFileSync(file, Buffer.from(await r.res.arrayBuffer()));
      return { ticket: t, file, res: r.res };
    };
    const z1 = await zipTo([{ rootId: P, relativePath: 'Н-1 Насосная' }], ME, 'проект.zip');
    check('билет: имя архива по папке, число записей', z1.ticket.body.name === 'Н-1 Насосная.zip' && z1.ticket.body.entries > 10, z1.ticket.body);
    check('имя архива в заголовке: ASCII-запасное и настоящее UTF-8', /^attachment; filename="[^"]+\.zip"; filename\*=UTF-8''%D0%9D-1%20%D0%9D%D0%B0%D1%81%D0%BE%D1%81%D0%BD%D0%B0%D1%8F\.zip$/.test(z1.res!.headers.get('content-disposition') || ''), z1.res!.headers.get('content-disposition'));
    const test1 = execFileSync('unzip', ['-t', z1.file], { encoding: 'utf8' });
    check('unzip -t: архив целый, ошибок нет', /No errors detected/.test(test1) && !/bad CRC|warning|mismatch/i.test(test1), test1.slice(-300));
    const unpack = path.join(root, 'unpacked'); fs.mkdirSync(unpack);
    execFileSync('unzip', ['-q', '-O', 'UTF-8', z1.file, '-d', unpack], { encoding: 'utf8' });
    const at = (p: string) => path.join(unpack, 'Н-1 Насосная', ...p.split('/'));
    check('распакованное совпадает: кириллица в именах, содержимое, пустой файл, пустая папка', fs.readFileSync(at('02 Расчёты/Вложенная/Расчёт №1 (итог).bin')).equals(nested)
      && fs.readFileSync(at('01 Исходные данные/схема.bin')).equals(big) && fs.statSync(at('02 Расчёты/пусто.txt')).size === 0 && fs.statSync(at('02 Расчёты/Пустая папка')).isDirectory());
    check('«ВЕЗА (внутреннее)» у сотрудника ВЕЗА в архиве есть', fs.existsSync(at(`${INTERNAL_FOLDER_NAME}/маржа.txt`)));
    const zd = await zipTo([{ rootId: P, relativePath: 'Н-1 Насосная' }], DESIGNER, 'проектировщик.zip');
    const listD = execFileSync('unzip', ['-Z1', zd.file], { encoding: 'utf8' });
    check('у проектировщика в архиве нет ни «внутреннего», ни его содержимого', !/ВЕЗА|маржа/.test(listD) && /схема\.bin/.test(listD) && /No errors/.test(execFileSync('unzip', ['-t', zd.file], { encoding: 'utf8' })), listD.split('\n').slice(0, 5));
    check('и по явному пути во «внутреннее» билет не выдаётся', (await call('POST', '/api/explorer/zip-ticket', { refs: [{ rootId: P, relativePath: `Н-1 Насосная/${INTERNAL_FOLDER_NAME}` }] }, DESIGNER)).status === 404);
    const zs = await zipTo([{ rootId: P, relativePath: `${DIR}/схема.bin` }, { rootId: P, relativePath: `${DIR}/схема.png` }, { rootId: P, relativePath: 'Н-1 Насосная/02 Расчёты/Вложенная' }], ME, 'выделение.zip');
    check('выделение из файлов и папки одним архивом', zs.ticket.body.name === 'Файлы.zip' && /No errors/.test(execFileSync('unzip', ['-t', zs.file], { encoding: 'utf8' })) && execFileSync('unzip', ['-Z1', zs.file], { encoding: 'utf8' }).split('\n').includes('схема.png'));
    const zk = await zipTo([{ rootId: K, relativePath: '' }], ME, 'каталог.zip');
    check('«Каталог ВЕЗА» целиком — тоже архив', /No errors/.test(execFileSync('unzip', ['-t', zk.file], { encoding: 'utf8' })) && /valves\.pdf/.test(execFileSync('unzip', ['-Z1', zk.file], { encoding: 'utf8' })));
    check('целый раздел «Проекты» архивом не скачивается', (await call('POST', '/api/explorer/zip-ticket', { refs: [{ rootId: P, relativePath: '' }] })).status === 400);
    const t2 = await call('POST', '/api/explorer/zip-ticket', { refs: [{ rootId: P, relativePath: DIR }] });
    check('билет чужого сотрудника не работает', (await call('GET', t2.body.url, undefined, OTHER)).status === 404);
    check('без выбранного — 400', (await call('POST', '/api/explorer/zip-ticket', { refs: [] })).status === 400);
    console.log(`\nПроверок: ${checks}`);
  } finally {
    server?.close(); await raw.$disconnect().catch(() => {});
    fs.rmSync(root, { recursive: true, force: true });
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
