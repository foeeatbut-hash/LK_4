/**
 * Загрузка частями на стороне окна: ядро (src/lib/explorerUploadCore.ts) и очередь
 * (src/store/uploadStore.ts) против настоящего сервера. Проверено: обрыв связи на куске и докачка
 * без повторной отправки принятого, повтор при кратком обрыве, отмена, перетаскивание папок
 * (вложенные и пустые создаются заранее), вопрос при совпадении имён и «для всех».
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import express from 'express';
import { bootstrapLocalDatabase } from '../server/databaseBootstrap.js';
import { setPrisma, setBroadcaster } from '../server/context.js';
import { setDialect } from '../server/ddl.js';
import { withVersionBump } from '../server/versionBump.js';
import { registerExplorerRpcRoutes } from '../server/routes/explorerRpc.js';
import { registerExplorerUploadRoutes } from '../server/routes/explorerUpload.js';
import { ensureProjectFolders } from '../server/projectFolders.js';
import { ensureDiskProject } from '../server/systemFolders.js';
import { cancelUpload, pendingUploads, uploadChunked, UploadError } from '../src/lib/explorerUploadCore.js';
import { useUploadStore } from '../src/store/uploadStore.js';

const require = createRequire(import.meta.url);
const { PrismaClient } = require('../prisma-clients/client-sqlite');
const { PrismaBetterSqlite3 } = require('@prisma/adapter-better-sqlite3');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lkin-upload-client-'));
const dbPath = path.join(root, 'fixture.sqlite');
const raw = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: `file:${dbPath}` }) });
let checks = 0;
const check = (label: string, condition: unknown, detail?: unknown) => {
  assert.ok(condition, `${label}${detail === undefined ? '' : `: ${JSON.stringify(detail).slice(0, 500)}`}`);
  checks++; console.log(`✓ ${label}`);
};
const PIECE = 64 * 1024;
const file = (name: string, bytes: Buffer, lastModified = 1700000000000) => new File([bytes], name, { lastModified });

async function main() {
  let server: any;
  const realFetch = globalThis.fetch;
  try {
    setDialect('sqlite');
    const schema = fs.readFileSync(path.join(process.cwd(), 'prisma/schema.prisma'), 'utf8');
    await bootstrapLocalDatabase(dbPath, raw, schema, () => {});
    setPrisma(withVersionBump(raw));
    setBroadcaster(() => {});
    await raw.user.create({ data: { id: 'u-me', symbol: 's-me', password: 'x', name: 'me', role: 'USER' } });
    await ensureDiskProject();
    await raw.project.create({ data: { id: 'P1', name: 'Цех', code: 'Ц-1' } });
    await ensureProjectFolders(raw, 'P1');
    const app = express();
    app.use(express.json({ limit: '10mb' }));
    app.use((req, _res, next) => { (req as any).authUser = { id: 'u-me', name: 'me', role: 'USER', isActive: true }; next(); });
    const deps = { can: () => true, chunkBytes: async () => PIECE };
    registerExplorerRpcRoutes(app, deps); registerExplorerUploadRoutes(app, deps);
    server = await new Promise<any>((r) => { const l = app.listen(0, '127.0.0.1', () => r(l)); });
    const origin = `http://127.0.0.1:${server.address().port}`;
    // Адреса окна относительные — в Node подставляем сервер; счётчики и сбои вставляются обёрткой
    let posted: number[] = [];
    let failOn: ((idx: number, attempt: number) => 'drop' | null) | null = null;
    const attempts = new Map<number, number>();
    const net: typeof fetch = async (input: any, init: any = {}) => {
      const url = String(input);
      const m = /\/chunk$/.exec(url);
      if (m) {
        const idx = JSON.parse(init.body).idx;
        const n = (attempts.get(idx) || 0) + 1; attempts.set(idx, n);
        if (failOn?.(idx, n) === 'drop') throw new TypeError('fetch failed');
        posted.push(idx);
      }
      return realFetch(url.startsWith('/') ? origin + url : url, init);
    };
    globalThis.fetch = net;
    const DIR = { rootId: 'srv-projects', path: 'Ц-1 Цех/01 Исходные данные' };
    const rpc = async (body: unknown) => (await (await realFetch(`${origin}/api/explorer/rpc`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json()) as any;
    const noSleep = async () => undefined;

    console.log('\n── обрыв и докачка');
    const big = randomBytes(PIECE * 5 + 100); // 6 кусков
    failOn = (idx) => (idx >= 3 ? 'drop' : null); // связь пропала на четвёртом куске и не вернулась
    let broken: any = null;
    await uploadChunked(file('большой.bin', big), DIR, 'ask', { retries: 1, sleep: noSleep }).catch((e) => { broken = e; });
    check('нет связи: ошибка с понятным текстом, а не молчание', broken instanceof UploadError && broken.code === 'ENET' && /продолжится с того же места/.test(broken.message), broken?.message);
    check('на сервере остались три принятых куска, файла в папке нет', (await rpc({ action: 'list', ref: { rootId: DIR.rootId, relativePath: DIR.path } })).data.entries.length === 0 && (await pendingUploads())[0]?.have.join() === '0,1,2');
    posted = []; failOn = null; attempts.clear();
    const progress: number[] = [];
    const resumed = await uploadChunked(file('большой.bin', big), DIR, 'ask', { onProgress: (sent) => progress.push(sent), sleep: noSleep });
    check('докачка: отправлены только недостающие куски 3, 4, 5', posted.join() === '3,4,5', posted);
    check('ход начинается с уже принятого, а не с нуля', progress[0] === PIECE * 3 && progress[progress.length - 1] === big.length, progress);
    check('файл собран верно', resumed.status === 'done' && createHash('sha256').update(Buffer.from((await rpc({ action: 'read', ref: { rootId: DIR.rootId, relativePath: `${DIR.path}/большой.bin` } })).data.base64, 'base64')).digest('hex') === createHash('sha256').update(big).digest('hex'));

    console.log('\n── краткий обрыв и отмена');
    posted = []; attempts.clear();
    failOn = (idx, attempt) => (idx === 1 && attempt <= 2 ? 'drop' : null);
    const mid = randomBytes(PIECE * 3);
    const flaky = await uploadChunked(file('нестабильный.bin', mid), DIR, 'ask', { sleep: noSleep });
    check('краткий обрыв пережит повторами внутри одного вызова', flaky.status === 'done' && attempts.get(1) === 3, [...attempts]);
    failOn = null;
    const controller = new AbortController();
    const cancelled = await uploadChunked(file('отмена.bin', randomBytes(PIECE * 4)), DIR, 'ask', { signal: controller.signal, onId: (id) => { void id; }, onProgress: (sent) => { if (sent >= PIECE) controller.abort(); }, sleep: noSleep }).catch((e) => e);
    check('отмена прерывает загрузку', cancelled?.name === 'AbortError');
    const left = (await pendingUploads()).find((p) => p.name === 'отмена.bin')!;
    await cancelUpload(left.id);
    check('отмена на сервере стирает куски', !(await pendingUploads()).some((p) => p.name === 'отмена.bin') && !(await rpc({ action: 'list', ref: { rootId: DIR.rootId, relativePath: DIR.path } })).data.entries.some((e: any) => e.name === 'отмена.bin'));
    const refused = await uploadChunked(file('в корень.bin', Buffer.from('x')), { rootId: 'srv-projects', path: '' }, 'ask').catch((e) => e);
    check('отказ по существу не повторяется и приходит текстом сервера', refused instanceof UploadError && refused.code === 'EINVAL' && !refused.retryable, refused?.message);

    console.log('\n── очередь: папки и конфликты');
    const store = useUploadStore;
    const idle = async () => { for (let i = 0; i < 400; i++) { const s = store.getState(); if (!s.conflict && s.items.every((it) => !['queued', 'uploading'].includes(it.status))) return; await new Promise((r) => setTimeout(r, 25)); } throw new Error('очередь не успокоилась'); };
    const waitConflict = async () => { for (let i = 0; i < 400 && !store.getState().conflict; i++) await new Promise((r) => setTimeout(r, 25)); return store.getState().conflict; };
    await store.getState().enqueueDropped({
      files: [{ file: file('чертёж.dwg', Buffer.from('dwg-1')), dirs: ['Выгрузка', 'Вложенная'] }, { file: file('список.txt', Buffer.from('список')), dirs: ['Выгрузка'] }, { file: file('один.txt', Buffer.from('один')), dirs: [] }],
      emptyDirs: [['Пустая']],
    }, DIR);
    await idle();
    const lvl1 = (await rpc({ action: 'list', ref: { rootId: DIR.rootId, relativePath: DIR.path } })).data.entries.map((e: any) => e.name);
    const lvl2 = (await rpc({ action: 'list', ref: { rootId: DIR.rootId, relativePath: `${DIR.path}/Выгрузка` } })).data.entries.map((e: any) => e.name);
    const lvl3 = (await rpc({ action: 'list', ref: { rootId: DIR.rootId, relativePath: `${DIR.path}/Выгрузка/Вложенная` } })).data.entries.map((e: any) => e.name);
    check('перетащенная папка воссоздана: вложенные, пустая и файлы по местам', lvl1.includes('Выгрузка') && lvl1.includes('Пустая') && lvl1.includes('один.txt') && lvl2.join() === 'Вложенная,список.txt' && lvl3.join() === 'чертёж.dwg', { lvl1, lvl2, lvl3 });
    check('все пункты очереди «готово»', store.getState().items.every((i) => i.status === 'done'), store.getState().items.map((i) => i.status));
    store.getState().clearFinished();

    // тот же файл (иные байты и дата) второй раз: спрашивает, «оставить оба» с «для всех»
    store.getState().enqueue([{ file: file('один.txt', Buffer.from('один-новый'), 1), target: DIR }, { file: file('список.txt', Buffer.from('список-новый'), 2), target: { rootId: DIR.rootId, path: `${DIR.path}/Выгрузка` } }]);
    const q1 = await waitConflict();
    check('при совпадении имени очередь ждёт ответа человека', q1?.name === 'один.txt' && q1.existingSize === 8, q1);
    store.getState().resolveConflict('keep', true);
    await idle();
    const after = (await rpc({ action: 'list', ref: { rootId: DIR.rootId, relativePath: DIR.path } })).data.entries.map((e: any) => e.name);
    const afterSub = (await rpc({ action: 'list', ref: { rootId: DIR.rootId, relativePath: `${DIR.path}/Выгрузка` } })).data.entries.map((e: any) => e.name);
    check('«оставить оба» для всех: новые имена с номером, прежние на месте', after.includes('один (2).txt') && after.includes('один.txt') && afterSub.includes('список (2).txt'), { after, afterSub });
    store.getState().clearFinished();
    store.getState().enqueue([{ file: file('один.txt', Buffer.from('один-третий'), 3), target: DIR }]);
    await waitConflict();
    store.getState().resolveConflict('replace', false);
    await idle();
    const replaced = await rpc({ action: 'read', ref: { rootId: DIR.rootId, relativePath: `${DIR.path}/один.txt` } });
    const row = await raw.fileNode.findFirst({ where: { name: 'один.txt' } });
    check('«заменить»: содержимое новое, старое осталось версией', Buffer.from(replaced.data.base64, 'base64').toString() === 'один-третий' && (await raw.fileVersion.count({ where: { fileId: row.id } })) === 1);
    store.getState().clearFinished();
    store.getState().enqueue([{ file: file('один.txt', Buffer.from('четвёртый'), 4), target: DIR }]);
    await waitConflict();
    store.getState().resolveConflict('skip', false);
    await idle();
    check('«пропустить»: файл не тронут', Buffer.from((await rpc({ action: 'read', ref: { rootId: DIR.rootId, relativePath: `${DIR.path}/один.txt` } })).data.base64, 'base64').toString() === 'один-третий' && store.getState().items.at(-1)?.status === 'skipped');
    store.getState().clearFinished();
    store.getState().enqueue([{ file: file('в очереди.bin', randomBytes(PIECE * 3), 5), target: DIR }, { file: file('второй в очереди.bin', randomBytes(PIECE), 6), target: DIR }]);
    const queued = store.getState().items.find((i) => i.name === 'второй в очереди.bin')!;
    store.getState().cancel(queued.id);
    await idle();
    check('отмена файла из очереди: он не создаётся, остальные грузятся', !(await rpc({ action: 'list', ref: { rootId: DIR.rootId, relativePath: DIR.path } })).data.entries.some((e: any) => e.name === 'второй в очереди.bin') && store.getState().items.find((i) => i.name === 'в очереди.bin')?.status === 'done');
    console.log(`\nПроверок: ${checks}`);
  } finally {
    globalThis.fetch = realFetch;
    server?.close(); await raw.$disconnect().catch(() => {});
    fs.rmSync(root, { recursive: true, force: true });
  }
}
main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
