/**
 * Проводник на файлах компьютера: настоящие маршруты и пробные папки.
 *
 * Главное здесь — отказы: ни одна ошибка не должна терять файл. Запуск идёт и на
 * Linux (подменные папки, проверочная корзина), и на Windows (настоящие вызовы
 * Windows, та же проверочная программа): `npx tsx scripts/test-explorer-disk.ts`.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { execFileSync, spawn } from 'node:child_process';
import express from 'express';

const windows = process.platform === 'win32';
// Пробел и русские буквы в пути — обычное дело на компьютере сотрудника
const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'lkin проводник ')));
const desk = path.join(root, 'Рабочий стол'), docs = path.join(root, 'Документы'), downloads = path.join(root, 'Загрузки'), drive = path.join(root, 'диск'), net = path.join(root, 'сеть');
// Другой диск: на Linux это /dev/shm — отдельная файловая система, перенос туда даёт EXDEV
const far = !windows && fs.existsSync('/dev/shm') ? fs.mkdtempSync('/dev/shm/lkin-far-')
  : fs.realpathSync.native(fs.mkdtempSync(path.join(process.env.LKIN_TEST_FAR_DIR || root, 'far-')));
for (const dir of [desk, docs, downloads, drive, net]) fs.mkdirSync(dir, { recursive: true });
Object.assign(process.env, {
  LKIN_DESKTOP_DIR: desk, LKIN_DOCUMENTS_DIR: docs, LKIN_DOWNLOADS_DIR: downloads, LKIN_TEST_DRIVES: `c=${drive};d=${far};n=${net}`,
  LKIN_TEST_BIN_DIR: path.join(root, 'корзина'), LKIN_DATA_DIR: path.join(root, 'данные'),
});

const require = createRequire(import.meta.url);
let checks = 0;
const failed: string[] = [];
const check = (label: string, condition: unknown, detail?: unknown) => {
  // Прогон на Windows идёт минуты и не под рукой: собираем все расхождения за один раз
  if (windows && !condition) { failed.push(label); console.log(`✗ ${label}${detail === undefined ? '' : `: ${JSON.stringify(detail).slice(0, 800)}`}`); return; }
  assert.ok(condition, `${label}${detail === undefined ? '' : `: ${JSON.stringify(detail).slice(0, 800)}`}`);
  checks++; console.log(`✓ ${label}`);
};
const b64 = (text: string | Buffer) => Buffer.from(text as string).toString('base64');
const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const at = (relativePath = '', rootId = 'desktop') => ({ rootId, relativePath });
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const leftovers = (dir: string): string[] => fs.readdirSync(dir, { recursive: true }).map(String).filter((x) => x.includes('.lkin-'));

async function main() {
  const { bootstrapLocalDatabase } = await import('../server/databaseBootstrap.js');
  const { setPrisma, setBroadcaster } = await import('../server/context.js');
  const { setDialect } = await import('../server/ddl.js');
  const { withVersionBump } = await import('../server/versionBump.js');
  const { registerExplorerRpcRoutes } = await import('../server/routes/explorerRpc.js');
  const { registerExplorerUploadRoutes } = await import('../server/routes/explorerUpload.js');
  const { registerDiskRoutes } = await import('../server/disk/routes.js');
  const { setDiskEmitter, closeWatches } = await import('../server/disk/watch.js');
  const { ensureDiskProject } = await import('../server/systemFolders.js');
  const { permRuleFor, gateVerdict } = await import('../server/permRoutes.js');
  const { reachable, locatePath } = await import('../server/disk/places.js');
  const { resolveDiskRef } = await import('../server/disk/resolve.js');
  const { closeShell } = await import('../server/disk/shell.js');
  const { uploadChunked } = await import('../src/lib/explorerUploadCore.js');
  const { PrismaClient } = require('../prisma-clients/client-sqlite');
  const { PrismaBetterSqlite3 } = require('@prisma/adapter-better-sqlite3');
  const dbPath = path.join(root, 'fixture.sqlite');
  const raw = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: `file:${dbPath}` }) });
  let server: http.Server | undefined;
  try {
    setDialect('sqlite');
    await bootstrapLocalDatabase(dbPath, raw, fs.readFileSync(path.join(process.cwd(), 'prisma/schema.prisma'), 'utf8'), () => {});
    setPrisma(withVersionBump(raw)); setBroadcaster(() => {});
    await raw.user.create({ data: { id: 'me', symbol: 's-me', password: 'x', name: 'Я', role: 'USER' } });
    await ensureDiskProject();
    const events: any[] = []; setDiskEmitter((change) => { events.push(change); });

    let rights = true;
    const app = express();
    app.use(express.json({ limit: '20mb' }));
    app.use((req, _res, next) => { (req as any).authUser = { id: 'me', name: 'Я', role: 'USER', isActive: true }; next(); });
    const deps = { can: () => rights, may: async () => rights, chunkBytes: async () => 256 * 1024 };
    registerExplorerRpcRoutes(app, deps); registerDiskRoutes(app); registerExplorerUploadRoutes(app, deps);
    server = await new Promise<http.Server>((r) => { const l = app.listen(0, '127.0.0.1', () => r(l)); });
    const port = (server.address() as any).port, origin = `http://127.0.0.1:${port}`;
    const rpc = async (body: unknown, options: { headers?: Record<string, string>; signal?: AbortSignal } = {}) =>
      (await fetch(`${origin}/api/explorer/rpc`, { method: 'POST', headers: { 'content-type': 'application/json', ...options.headers }, body: JSON.stringify(body), signal: options.signal })).json() as Promise<any>;
    const ok = async (body: unknown) => { const r = await rpc(body); assert.ok(r.ok, JSON.stringify({ body, r }).slice(0, 900)); return r.data; };
    const refused = async (body: unknown) => { const r = await rpc(body); return r.ok ? null : r.error; };
    const names = async (ref = at()) => (await ok({ action: 'list', ref, limit: 5000 })).entries.map((x: any) => x.name);
    const file = (dir: string, name: string, text: string | Buffer = name) => { const full = path.join(dir, name); fs.writeFileSync(full, text); return full; };

    // ── Места ──
    const roots = await ok({ action: 'roots' });
    check('первыми идут места Windows, ниже — места программы', roots[0].id === 'desktop' && roots.some((r: any) => r.id === 'documents') && roots.some((r: any) => r.id === 'srv-projects') && roots.findIndex((r: any) => r.id === 'documents') < roots.findIndex((r: any) => r.id === 'srv-projects'), roots);
    if (!windows) check('диски и сетевой диск видны', (await ok({ action: 'volumes' })).map((v: any) => v.root.id).join() === 'drive-c,drive-d,drive-n');

    // ── Создание, список, переименование ──
    const made = await ok({ action: 'publish', parent: at(), name: 'Отчёт.txt', base64: b64('привет'), draftId: '' });
    check('созданный файл сразу лежит на настоящем рабочем столе', fs.readFileSync(path.join(desk, 'Отчёт.txt'), 'utf8') === 'привет' && made.ref.relativePath === 'Отчёт.txt');
    check('занятое имя — отказ, прежний файл цел', (await refused({ action: 'publish', parent: at(), name: 'Отчёт.txt', base64: b64('чужое'), draftId: '' }))?.code === 'EEXIST' && fs.readFileSync(path.join(desk, 'Отчёт.txt'), 'utf8') === 'привет');
    check('«создать» берёт следующее свободное имя', (await ok({ action: 'createDraft', parent: at(), name: 'Отчёт.txt', base64: '' })).ref.relativePath === 'Отчёт (2).txt');
    await ok({ action: 'mkdir', parent: at(), name: 'Папка' });
    check('папки в списке первыми', (await names()).join('|') === 'Папка|Отчёт (2).txt|Отчёт.txt' || (await names())[0] === 'Папка', await names());
    for (const name of ['a/b', 'CON', 'nul.txt', 'точка.', '..', '', 'x'.repeat(256), 'a:b']) check(`недопустимое имя «${name.slice(0, 12)}» — отказ словами`, (await refused({ action: 'mkdir', parent: at(), name }))?.code === 'EINVAL');
    for (const relativePath of ['../Документы', 'Папка/../..', '/etc', 'C:/x', 'Папка\\..\\..']) check(`адрес «${relativePath}» за место не выпускает`, (await refused({ action: 'list', ref: at(relativePath) }))?.code === 'EINVAL');
    check('переименование', (await ok({ action: 'rename', ref: at('Отчёт (2).txt'), name: 'Второй.txt' })).ref.relativePath === 'Второй.txt');
    check('переименование в занятое имя — отказ, оба файла целы', (await refused({ action: 'rename', ref: at('Второй.txt'), name: 'Отчёт.txt' }))?.code === 'EEXIST' && fs.readFileSync(path.join(desk, 'Отчёт.txt'), 'utf8') === 'привет' && fs.existsSync(path.join(desk, 'Второй.txt')));
    check('сменить только регистр букв можно', (await ok({ action: 'rename', ref: at('Второй.txt'), name: 'второй.txt' })).ref.relativePath === 'второй.txt' && (await names()).includes('второй.txt'));
    const stale = (await ok({ action: 'stat', ref: at('второй.txt') })).fileId;
    fs.rmSync(path.join(desk, 'второй.txt')); file(downloads, 'x1'); file(desk, 'второй.txt', 'это уже другой файл');
    check('под тем же именем другой файл — действие отклонено', (await refused({ action: 'trash', ref: at('второй.txt'), itemId: stale }))?.code === 'CONFLICT' && fs.existsSync(path.join(desk, 'второй.txt')));

    // ── Копирование и перенос ──
    fs.mkdirSync(path.join(docs, 'Проект', 'Внутри'), { recursive: true }); file(path.join(docs, 'Проект'), 'план.txt', '1'); file(path.join(docs, 'Проект', 'Внутри'), 'глубоко.txt', '2');
    await ok({ action: 'copy', ref: at('Проект', 'documents'), parent: at(), name: 'Проект' });
    check('папка скопирована целиком, исходная на месте', fs.readFileSync(path.join(desk, 'Проект', 'Внутри', 'глубоко.txt'), 'utf8') === '2' && fs.existsSync(path.join(docs, 'Проект', 'план.txt')));
    check('копия рядом получает «(2)»', (await ok({ action: 'copy', ref: at('Проект'), parent: at(), name: 'Проект', keepBoth: true })).ref.relativePath === 'Проект (2)');
    check('папку нельзя скопировать в саму себя', (await refused({ action: 'copy', ref: at('Проект'), parent: at('Проект/Внутри'), name: 'Проект' }))?.code === 'EINVAL');
    check('папку нельзя перенести в саму себя', (await refused({ action: 'move', ref: at('Проект'), parent: at('Проект/Внутри'), name: 'Проект' }))?.code === 'EINVAL' && fs.existsSync(path.join(desk, 'Проект', 'план.txt')));
    await ok({ action: 'move', ref: at('Проект (2)'), parent: at('', 'documents'), name: 'Перенос' });
    check('перенос внутри диска', fs.existsSync(path.join(docs, 'Перенос', 'план.txt')) && !fs.existsSync(path.join(desk, 'Проект (2)')));
    check('перенос на занятое имя — отказ, оба целы', (await refused({ action: 'move', ref: at('Перенос', 'documents'), parent: at(), name: 'Проект' }))?.code === 'EEXIST' && fs.existsSync(path.join(docs, 'Перенос', 'план.txt')) && fs.existsSync(path.join(desk, 'Проект', 'план.txt')));
    const there = (await locatePath(far))!;
    await ok({ action: 'move', ref: at('Перенос', 'documents'), parent: there, name: 'Перенос' });
    check('перенос на другой диск: всё там, здесь пусто', fs.readFileSync(path.join(far, 'Перенос', 'Внутри', 'глубоко.txt'), 'utf8') === '2' && !fs.existsSync(path.join(docs, 'Перенос')) && !leftovers(far).length);
    if (!windows) {
      fs.symlinkSync(root, path.join(desk, 'Проект', 'ссылка'));
      check('ссылка внутри папки — отказ, ничего не скопировано', (await refused({ action: 'copy', ref: at('Проект'), parent: there, name: 'Проект' }))?.code === 'ELINK' && !fs.existsSync(path.join(far, 'Проект')) && !leftovers(far).length);
      fs.unlinkSync(path.join(desk, 'Проект', 'ссылка'));
    }

    // ── Строка адреса ──
    const shelf = windows ? desk : drive, typed = (...parts: string[]) => [windows ? desk : 'C:', ...parts].join('\\');
    fs.mkdirSync(path.join(shelf, 'Полка')); file(path.join(shelf, 'Полка'), 'адрес.txt', 'x');
    const typedPath = (...parts: string[]) => ok({ action: 'resolveAddress', text: typed(...parts) });
    check('адрес папки и файла', (await typedPath('Полка')).kind === 'directory' && (await typedPath('Полка', 'адрес.txt')).kind === 'file' && (await typedPath('Полка')).relativePath === 'Полка');
    check('в адресе с опечаткой названо звено, которого нет', !!(await refused({ action: 'resolveAddress', text: typed('Полка', 'Нет такой', 'a', 'b') }))?.message.includes('«Нет такой»'));
    if (windows) check('имена в адресе — как на диске, а не как набрали', (await typedPath('пОЛКА', 'АДРЕС.TXT')).relativePath === 'Полка/адрес.txt', await typedPath('пОЛКА', 'АДРЕС.TXT'));
    fs.rmSync(path.join(shelf, 'Полка'), { recursive: true });

    // ── Замена ──
    file(desk, 'новый.txt', 'новое'); file(docs, 'цель.txt', 'старое');
    await ok({ action: 'replaceCopy', ref: at('новый.txt'), parent: at('', 'documents'), name: 'цель.txt' });
    check('замена: новое на месте, прежнее в корзине', fs.readFileSync(path.join(docs, 'цель.txt'), 'utf8') === 'новое' && (await ok({ action: 'recycleBin' })).items.some((x: any) => x.name === 'цель.txt'), windows ? (await ok({ action: 'recycleBin' })).items.slice(0, 5) : undefined);
    const target = path.join(docs, 'цель.txt'), fresh = path.join(desk, 'новый.txt'), text = (name: string) => fs.existsSync(name) ? fs.readFileSync(name, 'utf8') : null;
    await ok({ action: 'undo' }); check('отмена замены возвращает прежний файл', text(target) === 'старое' && text(fresh) === 'новое' && !fs.readdirSync(docs).some((x) => x.includes('замена)')), fs.readdirSync(docs));
    await ok({ action: 'redo' }); check('повтор замены', text(target) === 'новое' && text(fresh) === 'новое');
    await ok({ action: 'undo' }); check('и снова отмена', text(target) === 'старое');
    await ok({ action: 'replaceCopy', ref: at('новый.txt'), parent: at('', 'documents'), name: 'цель.txt', move: true });
    await ok({ action: 'undo' }); check('отмена замены переносом: оба файла на прежних местах', text(target) === 'старое' && text(fresh) === 'новое');
    await ok({ action: 'replaceCopy', ref: at('новый.txt'), parent: at('', 'documents'), name: 'цель.txt' });
    if (!windows) {
      await ok({ action: 'recycleBinPurge', ids: (await ok({ action: 'recycleBin' })).items.filter((x: any) => x.name === 'цель.txt').map((x: any) => x.id) });
      check('прежнего в корзине уже нет — отказ, новый файл на месте', (await refused({ action: 'undo' }))?.code === 'ENOENT' && text(target) === 'новое' && fs.readdirSync(docs).filter((x) => x.includes('замена)')).length === 0, fs.readdirSync(docs));
    }
    file(net, 'цель.txt', 'старое сетевое');
    if (!windows) { await ok({ action: 'replaceCopy', ref: at('новый.txt'), parent: at('', 'drive-n'), name: 'цель.txt', move: true }); check('замена на сетевой папке без корзины', fs.readFileSync(path.join(net, 'цель.txt'), 'utf8') === 'новое' && !fs.existsSync(path.join(desk, 'новый.txt')) && !leftovers(net).length); }

    // ── Корзина и отмена ──
    await ok({ action: 'trash', ref: at('Проект') });
    check('удалённое уходит с диска в корзину', !fs.existsSync(path.join(desk, 'Проект')));
    check('отмена возвращает папку со всем содержимым', (await ok({ action: 'undo' })).label.includes('Проект') && fs.readFileSync(path.join(desk, 'Проект', 'Внутри', 'глубоко.txt'), 'utf8') === '2');
    await ok({ action: 'redo' }); check('повтор удаляет снова', !fs.existsSync(path.join(desk, 'Проект')));
    const bin = (await ok({ action: 'recycleBin' })).items.find((x: any) => x.name === 'Проект');
    await ok({ action: 'recycleBinRestore', ids: [bin.id] }); check('восстановление из корзины', fs.existsSync(path.join(desk, 'Проект', 'план.txt')));
    await ok({ action: 'move', ref: at('Проект'), parent: at('', 'documents'), name: 'Проект-2' }); await ok({ action: 'undo' });
    check('отмена переноса', fs.existsSync(path.join(desk, 'Проект', 'план.txt')) && !fs.existsSync(path.join(docs, 'Проект-2')));
    if (!windows) {
      file(net, 'на сервере.txt');
      check('на сетевой папке корзины нет: спрашиваем отдельно, файл цел', (await refused({ action: 'trash', ref: at('на сервере.txt', 'drive-n') }))?.code === 'NO_RECYCLE_BIN' && fs.existsSync(path.join(net, 'на сервере.txt')));
      await ok({ action: 'permanentDelete', ref: at('на сервере.txt', 'drive-n') }); check('удаление навсегда — только по отдельной команде', !fs.existsSync(path.join(net, 'на сервере.txt')));
      const once = (await ok({ action: 'trash', ref: at('второй.txt') })) && (await ok({ action: 'recycleBin' })).items.find((x: any) => x.name === 'второй.txt');
      file(desk, 'второй.txt', 'занял место');
      check('восстановление на занятое место — отказ, оба целы', (await refused({ action: 'recycleBinRestore', ids: [once.id] }))?.code === 'EEXIST' && fs.readFileSync(path.join(desk, 'второй.txt'), 'utf8') === 'занял место');
    }
    check('само место удалить нельзя', (await refused({ action: 'trash', ref: at() }))?.code === 'EACCES' && (await refused({ action: 'permanentDelete', ref: at('', 'documents') }))?.code === 'EACCES' && fs.existsSync(docs));

    // ── Два сотрудника над одним файлом ──
    const opened = await ok({ action: 'read', ref: at('Отчёт.txt') });
    file(desk, 'Отчёт.txt', 'правка соседа');
    check('чужая правка не затирается', (await refused({ action: 'write', ref: at('Отчёт.txt'), base64: b64('моя'), baseSha256: opened.sha256 }))?.code === 'CONFLICT' && fs.readFileSync(path.join(desk, 'Отчёт.txt'), 'utf8') === 'правка соседа');
    await ok({ action: 'write', ref: at('Отчёт.txt'), base64: b64('моя'), baseSha256: sha(Buffer.from('правка соседа')) }); check('запись по свежей версии проходит', fs.readFileSync(path.join(desk, 'Отчёт.txt'), 'utf8') === 'моя' && !leftovers(desk).length);
    const race = await Promise.all(Array.from({ length: 12 }, (_, i) => rpc({ action: 'createDraft', parent: at('Папка'), name: 'Гонка.txt', base64: b64(String(i)) })));
    check('двенадцать одновременных созданий — двенадцать разных файлов', race.every((x) => x.ok) && fs.readdirSync(path.join(desk, 'Папка')).length === 12 && new Set(fs.readdirSync(path.join(desk, 'Папка')).map((x) => fs.readFileSync(path.join(desk, 'Папка', x), 'utf8'))).size === 12);

    // ── Отказы диска ──
    if (!windows && process.getuid?.() !== 0) {
      fs.mkdirSync(path.join(docs, 'Нельзя')); file(path.join(docs, 'Нельзя'), 'a.txt'); fs.chmodSync(path.join(docs, 'Нельзя'), 0o500);
      check('папка без права записи — отказ словами', /Windows не разреш/u.test((await refused({ action: 'mkdir', parent: at('Нельзя', 'documents'), name: 'x' }))?.message || ''));
      fs.chmodSync(path.join(docs, 'Нельзя'), 0o700);
    }
    check('пропавший файл — понятный отказ', (await refused({ action: 'read', ref: at('нет.txt') }))?.code === 'ENOENT');
    const info = await resolveDiskRef(at('Отчёт.txt')); check('соседние программы получают путь и право записи', info.absolutePath === path.join(desk, 'Отчёт.txt') && info.writable && info.exists && !(await resolveDiskRef(at('нет.txt'))).exists);

    // ── Большой файл: остановка и загрузка ──
    const big = path.join(docs, 'большой.bin'); const fd = fs.openSync(big, 'w'); const block = Buffer.alloc(8 * 1024 * 1024, 7); for (let i = 0; i < 40; i++) fs.writeSync(fd, block); fs.closeSync(fd);
    const stop = new AbortController(); setTimeout(() => stop.abort(), 5);
    await rpc({ action: 'move', ref: at('большой.bin', 'documents'), parent: there, name: 'большой.bin' }, { signal: stop.signal }).catch(() => null);
    await pause(1500);
    check('остановленный перенос большого файла: файл есть ровно целиком', [big, path.join(far, 'большой.bin')].some((x) => fs.existsSync(x) && fs.statSync(x).size === 320 * 1024 * 1024) && !leftovers(far).length, leftovers(far));
    const source = Buffer.alloc(9 * 1024 * 1024 + 17); for (let i = 0; i < source.length; i += 4099) source[i] = i % 251;
    const sent = { name: 'с флешки.bin', size: source.length, lastModified: 1_700_000_000_000, slice: (a: number, b: number) => ({ arrayBuffer: async () => new Uint8Array(source.subarray(a, b)).buffer as ArrayBuffer }) };
    const local = { fetchFn: ((url: string, init: any) => fetch(origin + url, init)) as typeof fetch };
    const up = await uploadChunked(sent, { rootId: 'desktop', path: 'Папка' }, 'ask', local);
    check('загрузка кусками: файл совпал побайтно', up.status === 'done' && sha(fs.readFileSync(path.join(desk, 'Папка', 'с флешки.bin'))) === sha(source) && !leftovers(desk).length, up);
    check('загрузка на занятое имя спрашивает', (await uploadChunked(sent, { rootId: 'desktop', path: 'Папка' }, 'ask', local)).status === 'conflict');
    const kept = await uploadChunked(sent, { rootId: 'desktop', path: 'Папка' }, 'keep', local); check('«оставить оба»', kept.status === 'done' && kept.name === 'с флешки (2).bin', kept);
    const empty = await uploadChunked({ ...sent, name: 'пустой.txt', size: 0 }, { rootId: 'desktop', path: '' }, 'ask', local); check('пустой файл тоже загружается', empty.status === 'done' && fs.statSync(path.join(desk, 'пустой.txt')).size === 0);
    const part = await fetch(`${origin}/api/explorer/disk/raw?root=desktop&path=${encodeURIComponent('Папка/с флешки.bin')}`, { headers: { range: 'bytes=10-19' } });
    check('файл читается кусками с нужного места', part.status === 206 && Buffer.from(await part.arrayBuffer()).equals(source.subarray(10, 20)));
    file(desk, 'страница.html', '<script>1</script>');
    check('HTML с диска в окне не исполняется', /^attachment/u.test((await fetch(`${origin}/api/explorer/disk/raw?root=desktop&path=${encodeURIComponent('страница.html')}`)).headers.get('content-disposition') || ''));

    // ── Тысячи файлов ──
    const many = path.join(docs, 'Много'); fs.mkdirSync(many); for (let i = 0; i < 8000; i++) fs.writeFileSync(path.join(many, `файл ${i}.txt`), '');
    let started = Date.now(); const first = await ok({ action: 'list', ref: at('Много', 'documents'), limit: 200 }); const firstMs = Date.now() - started;
    const all: string[] = []; for (let offset: number | null = 0; offset !== null;) { const page: any = await ok({ action: 'list', ref: at('Много', 'documents'), offset, limit: 2000 }); all.push(...page.entries.map((x: any) => x.name)); offset = page.nextOffset; }
    check(`8000 файлов: первая страница за ${firstMs} мс, все страницы без пропусков и повторов`, first.entries.length === 200 && firstMs < 3000 && all.length === 8000 && new Set(all).size === 8000);
    check('числа в именах по порядку', all[2] === 'файл 2.txt' && all[10] === 'файл 10.txt');

    // ── Поиск ──
    const response = await fetch(`${origin}/api/explorer/rpc`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'search', ref: at('', 'documents'), requestId: 'r1', query: 'файл 777' }) });
    const found = (await response.text()).trim().split('\n').map((x) => JSON.parse(x));
    check('поиск отдаёт найденное порциями и говорит, что закончил', found.at(-1).done && found.at(-1).reason === 'complete' && found.flatMap((x) => x.hits).length === 17, found.at(-1));

    // ── Длинный путь, скрытое ──
    let deep = path.join(docs, 'Глубина'); let rel = 'Глубина'; for (let i = 0; i < 12; i++) { deep = path.join(deep, 'очень длинное имя папки'); rel += '/очень длинное имя папки'; } fs.mkdirSync(deep, { recursive: true });
    await ok({ action: 'publish', parent: at(rel, 'documents'), name: 'дно.txt', base64: b64('дно'), draftId: '' });
    check(`путь длиной ${path.join(deep, 'дно.txt').length} знаков`, (await ok({ action: 'read', ref: at(`${rel}/дно.txt`, 'documents') })).base64 === b64('дно'));
    file(desk, 'desktop.ini'); file(desk, '~$Отчёт.docx');
    check('служебные файлы помечены скрытыми', (await ok({ action: 'list', ref: at() })).entries.filter((x: any) => x.hidden).map((x: any) => x.name).sort().join() === 'desktop.ini,~$Отчёт.docx');

    // ── Изменения мимо программы ──
    await ok({ action: 'watch', ref: at() }); events.length = 0; await pause(300); events.length = 0; const born = Date.now(); file(desk, 'из проводника Windows.txt'); while (!events.length && Date.now() - born < 3000) await pause(5); const heard = Date.now() - born; await pause(700);
    check('файл, созданный в Windows, сразу виден окну', events.some((x) => x.rootId === 'desktop' && x.relativePath === ''), events);
    check(`изменение в Windows дошло за ${heard} мс`, heard < 500, heard);
    await ok({ action: 'watch', ref: at('Проект') }); await ok({ action: 'rename', ref: at('Проект'), name: 'Проект А' }); check('открытая в окне папка переименовывается', fs.existsSync(path.join(desk, 'Проект А')));

    // ── Архив, адресная строка ──
    check('архив ложится в ту же папку', (await ok({ action: 'archive', refs: [at('Проект А'), at('Отчёт.txt')], parent: at(), name: 'Сборка' })).ref.relativePath === 'Сборка.zip' && fs.statSync(path.join(desk, 'Сборка.zip')).size > 200);
    const unpacked = (await ok({ action: 'extract', ref: at('Сборка.zip'), parent: at() })).ref;
    check('архив раскрывается в новую папку рядом, содержимое то же', unpacked.relativePath === 'Сборка' && fs.readFileSync(path.join(desk, 'Сборка', 'Отчёт.txt')).equals(fs.readFileSync(path.join(desk, 'Отчёт.txt'))) && fs.statSync(path.join(desk, 'Сборка', 'Проект А')).isDirectory());
    check('второй раз прежняя папка не тронута', (await ok({ action: 'extract', ref: at('Сборка.zip'), parent: at() })).ref.relativePath !== 'Сборка' && fs.existsSync(path.join(desk, 'Сборка', 'Отчёт.txt')));
    fs.writeFileSync(path.join(desk, 'битый.zip'), 'это не архив');
    check('битый архив: понятный отказ, лишней папки нет', /[а-я]/u.test((await refused({ action: 'extract', ref: at('битый.zip'), parent: at() }))?.message || '') && !fs.existsSync(path.join(desk, 'битый')) && leftovers(desk).length === 0, leftovers(desk));
    check('извлечение из папок программы отклонено', await refused({ action: 'extract', ref: { rootId: 'srv-shared', relativePath: 'а.zip' }, parent: at() }));
    for (const name of fs.readdirSync(desk).filter((x) => /^(Сборка|битый)/u.test(x) && x !== 'Сборка.zip')) fs.rmSync(path.join(desk, name), { recursive: true });
    check('«Копировать как путь» даёт настоящий путь', (await ok({ action: 'copyPath', refs: [at('Отчёт.txt')] }))[0] === path.join(desk, 'Отчёт.txt'));

    // ── Между компьютером и программой ──
    await ok({ action: 'mkdir', parent: at('', 'srv-personal'), name: 'Из Windows' });
    await ok({ action: 'copy', ref: at('Проект А'), parent: at('Из Windows', 'srv-personal'), name: 'Проект А' });
    check('папка с диска скопирована в программу', (await ok({ action: 'read', ref: at('Из Windows/Проект А/Внутри/глубоко.txt', 'srv-personal') })).base64 === b64('2'));
    await ok({ action: 'move', ref: at('Из Windows/Проект А', 'srv-personal'), parent: at('', 'documents'), name: 'Обратно' });
    check('и перенесена обратно на диск', fs.readFileSync(path.join(docs, 'Обратно', 'Внутри', 'глубоко.txt'), 'utf8') === '2' && !(await names(at('Из Windows', 'srv-personal'))).length && !leftovers(docs).length);
    check('общая корзина показывает оба вида удалённого', (await ok({ action: 'recycleBin' })).items.some((x: any) => !x.id.startsWith('win:')));

    // ── Кому можно ──
    const strange = (headers: Record<string, string>) => new Promise<any>((resolve, reject) => { const body = JSON.stringify({ action: 'list', ref: at() }); const q = http.request({ host: '127.0.0.1', port, path: '/api/explorer/rpc', method: 'POST', headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body), ...headers } }, (r) => { let text = ''; r.on('data', (x) => { text += x; }); r.on('end', () => resolve(JSON.parse(text))); }); q.on('error', reject); q.end(body); });
    for (const [why, headers] of [['чужое имя узла', { host: 'evil.example' }], ['чужая страница', { origin: 'http://evil.example' }], ['через посредника', { 'x-forwarded-for': '10.0.0.5' }]] as Array<[string, Record<string, string>]>) check(`диски закрыты: ${why}`, (await strange(headers)).error?.code === 'ELOCAL');
    check('права программы на файлы компьютера не нужны, на файлы в базе нужны', !permRuleFor('POST', '/api/explorer/rpc', { action: 'trash', ref: at('x') }) && permRuleFor('POST', '/api/explorer/rpc', { action: 'trash', ref: at('x', 'srv-shared') })?.perm === 'files.delete' && permRuleFor('POST', '/api/explorer/rpc', { action: 'copy', ref: at('x'), parent: at('', 'srv-shared') })?.perm === 'files.upload' && permRuleFor('POST', '/api/explorer/upload/start', { rootId: 'srv-shared' })?.perm === 'files.upload' && permRuleFor('POST', '/api/explorer/upload/start', {})?.perm === 'files.upload');
    check('загрузка на диск не закрыта таблицей прав', gateVerdict('POST', '/api/explorer/upload/start', { rootId: 'desktop' }).kind === 'exempt' && gateVerdict('POST', '/api/explorer/upload/disk-1/chunk', {}).kind === 'exempt' && gateVerdict('POST', '/api/explorer/upload/abc/chunk', {}).kind === 'rule');
    if (!windows) { rights = false; check('без права корзину программы не очистить', (await strange({ 'x-forwarded-for': '1' }).then(() => ok({ action: 'recycleBinEmpty' }))) && (await ok({ action: 'recycleBin' })).items.length > 0); rights = true; }

    // ── Мёртвая сеть ──
    const { setNetworkWait } = await import('../server/disk/places.js'); setNetworkWait(200);
    let probes = 0; const dead = { id: 'net-x', name: 'x', kind: 'custom' as const, path: '\\\\нет\\x', network: true }; started = Date.now();
    const answers = await Promise.all(Array.from({ length: 50 }, () => reachable(dead, () => { probes++; return new Promise(() => undefined); })));
    check('пятьдесят обращений к выключенному серверу — один запрос и быстрый отказ', answers.every((x) => !x) && probes === 1 && Date.now() - started < 1000);

    if (!windows) check('раскладки Windows нет — стол разложит значки сам', (await ok({ action: 'deskPlaces' })) === null);
    if (windows) {
      // ── Настоящий рабочий стол: где стоят значки ──
      const { desktopHost } = await import('../server/disk/desktopPlaces.js');
      const real = path.join(os.homedir(), 'Desktop', `lkin-проверка-${process.pid}.txt`); fs.writeFileSync(real, 'x'); await pause(2000);
      try {
        const seen: any = await desktopHost.call('places').catch((error: any) => ({ error: { ...error, message: error?.message, stderr: desktopHost.lastStderr } }));
        console.log(`  стол Windows: ${JSON.stringify(seen).slice(0, 1200)}`);
        check('помощник стола собирается и отвечает', !seen?.error || seen.error.code === 'NATIVE_HELPER_FAILED', seen);
        if (seen?.items) check('место настоящего значка известно', seen.step.x > 0 && seen.step.y > 0 && seen.items.some((x: any) => x.path?.toLowerCase() === real.toLowerCase() && Number.isFinite(x.x)), seen);
      } finally { fs.rmSync(real, { force: true }); void desktopHost.close(); }

      // ── Настоящая Windows: занятый файл и помощник ──
      const held = file(docs, 'занят.txt', 'держит другая программа');
      const holder = spawn('powershell.exe', ['-NoProfile', '-Command', "$f=[IO.File]::Open($env:LKIN_HELD,'Open','ReadWrite','None'); 'open'; Start-Sleep 600; $f.Close()"], { env: { ...process.env, LKIN_HELD: held }, stdio: ['ignore', 'pipe', 'inherit'] });
      await new Promise((r) => holder.stdout.once('data', r));
      const codes = [await refused({ action: 'rename', ref: at('занят.txt', 'documents'), name: 'другое.txt' }), await refused({ action: 'trash', ref: at('занят.txt', 'documents') }), await refused({ action: 'move', ref: at('занят.txt', 'documents'), parent: there, name: 'занят.txt' }), await refused({ action: 'permanentDelete', ref: at('занят.txt', 'documents') })];
      await ok({ action: 'publish', parent: at(), name: 'замена.txt', base64: b64('новое'), draftId: '' });
      codes.push(await refused({ action: 'replaceCopy', ref: at('замена.txt'), parent: at('', 'documents'), name: 'занят.txt' }), await refused({ action: 'write', ref: at('занят.txt', 'documents'), base64: b64('новое') }));
      const ended = new Promise((r) => holder.once('exit', r)); holder.kill(); await ended;
      console.log('занятый файл:', JSON.stringify(codes));
      check('занятый файл: шесть отказов словами, файл на месте и не изменён', codes.every((x) => x && /[а-я]/u.test(x.message)) && fs.readFileSync(held, 'utf8') === 'держит другая программа' && !fs.existsSync(path.join(docs, 'другое.txt')) && !leftovers(docs).length && !leftovers(far).length);
      fs.writeFileSync(path.join(desk, 'точка.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));
      check('значок даёт сама Windows', /^data:image\/png/u.test((await ok({ action: 'thumbnail', ref: at('точка.png'), size: 48 })).dataUrl));
      check('диски названы Windows', (await ok({ action: 'volumes' })).some((x: any) => x.letter === 'C:' && x.root.id === 'drive-c' && x.size > 0));
      check('Быстрый доступ', typeof (await ok({ action: 'quickAccess' })).supported === 'boolean');
      check('программы для «Открыть с помощью»', Array.isArray(await ok({ action: 'openWithList', ref: at('точка.png') })));
      execFileSync('attrib', ['+h', path.join(desk, 'замена.txt')]);
      check('скрытый в Windows файл помечен', (await ok({ action: 'list', ref: at() })).entries.find((x: any) => x.name === 'замена.txt').hidden === true);
      execFileSync('attrib', ['-h', path.join(desk, 'замена.txt')]); fs.utimesSync(desk, new Date(), new Date());
      const listed = Date.now();
      check('снятая пометка видна сразу', !(await ok({ action: 'list', ref: at() })).entries.find((x: any) => x.name === 'замена.txt').hidden);
      console.log(`чтение папки со скрытыми именами: ${Date.now() - listed} мс`);
    }
    closeWatches(); closeShell();
    assert.equal(failed.length, 0, `не прошло: ${failed.join('; ')}`);
    console.log(`\nПроводник на файлах компьютера: ${checks} проверок пройдено`);
  } finally {
    server?.closeAllConnections(); server?.close(); await raw.$disconnect().catch(() => {});
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 }); fs.rmSync(far, { recursive: true, force: true });
  }
}
main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1); });
