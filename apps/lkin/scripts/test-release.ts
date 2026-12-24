/** Версии программы без сервера и без базы: подпись, архив частей, докачка, указатель, замок. */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lkin-release-'));
process.env.LKIN_RELEASES_DIR = path.join(root, 'program');
let n = 0;
const ok = async (name: string, work: () => unknown) => { await work(); n++; console.log(`✓ ${name}`); };

/** База в памяти: ровно те вызовы Prisma, что нужны store.ts */
function memoryDb() {
  const chunks = new Map<string, Buffer>(), settings = new Map<string, any>();
  const key = (w: any) => `${w.version_idx.version}|${w.version_idx.idx}`;
  const match = (row: any, w: any) => Object.entries(w).every(([k, v]) => row[k] === v);
  return {
    chunks, settings, reads: 0, failAt: -1,
    appUpdateChunk: {
      async findUnique(this: any, { where }: any) { db.reads++; if (db.reads === db.failAt) throw new Error('denied: проверочный обрыв'); const data = chunks.get(key(where)); return data ? { data } : null; },
      async upsert({ where, create }: any) { chunks.set(key(where), Buffer.from(create.data)); },
    },
    appSetting: {
      async findUnique({ where }: any) { return settings.get(where.id) || null; },
      async create({ data }: any) { if (settings.has(data.id)) throw Object.assign(new Error('дубль'), { code: 'P2002' }); settings.set(data.id, { ...data }); },
      async updateMany({ where, data }: any) { const r = settings.get(where.id); if (!r || !match(r, where)) return { count: 0 }; Object.assign(r, data); return { count: 1 }; },
      async deleteMany({ where }: any) { const r = settings.get(where.id); if (r && match(r, where)) settings.delete(where.id); return { count: 1 }; },
    },
  };
}
const db = memoryDb();

async function main() {
  const { createSigningKey, keyCode, lockKey, sameCode, sign, unlockKey, verify } = await import('../server/release/signing.js');
  const { checkUnpacked, safePath, unpack, writePack } = await import('../server/release/pack.js');
  const { archivePath, download } = await import('../server/release/install.js');
  const { sha256, swapHead, takeLock, writeChunk } = await import('../server/release/store.js');
  const { LIST_INDEX, parseHead, parseManifest } = await import('../server/release/types.js');
  const shell = require('./lkin-portable.cjs');
  const key = createSigningKey(), stranger = createSigningKey();

  await ok('подпись: своя проходит, чужая, испорченная и от другого вида записи — нет', () => {
    const mark = sign('head', 'текст', key.privateKey);
    assert.ok(verify('head', 'текст', mark, [stranger.publicKey, key.publicKey]));
    assert.ok(!verify('head', 'текст', mark, [stranger.publicKey]));
    assert.ok(!verify('head', 'текст', mark, []));
    assert.ok(!verify('head', 'текст ', mark, [key.publicKey]));
    assert.ok(!verify('manifest', 'текст', mark, [key.publicKey]));
    assert.ok(!verify('head', 'текст', '', [key.publicKey]) && !verify('head', 'текст', mark, ['мусор']));
  });
  await ok('ключ: закрыт паролем, код читается без учёта регистра и дефисов', async () => {
    const locked = await lockKey(key, 'длинный пароль');
    assert.ok(!JSON.stringify(locked).includes(key.privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64').slice(20, 60)));
    assert.equal((await unlockKey(locked, 'длинный пароль')).publicKey, key.publicKey);
    await assert.rejects(unlockKey(locked, 'другой пароль!'), /не подошёл/);
    await assert.rejects(unlockKey({ ...locked, publicKey: stranger.publicKey }, 'длинный пароль'), /не подошёл/);
    await assert.rejects(lockKey(key, 'короткий'), /не короче/);
    const code = keyCode(key.publicKey);
    assert.match(code, /^([2-9A-HJ-NP-Z]{4}-){3}[2-9A-HJ-NP-Z]{4}$/);
    assert.ok(sameCode(code.toLowerCase().replace(/-/g, ' '), key.publicKey) && !sameCode(code, stranger.publicKey) && !sameCode('', key.publicKey));
  });
  await ok('пути архива: вверх, на другой диск и имена устройств Windows не проходят', () => {
    for (const bad of ['', '../a', 'a/../b', '/a', 'a//b', 'C:/a', 'a\\b', 'a/con', 'NUL.txt', 'a/b.', 'a/b ', 'a\0b', './a']) assert.throws(() => safePath(bad), /Недопустимый путь/, bad);
    for (const good of ['a', 'dist/Файл с пробелом.pdf', 'node_modules/@scope/x/.bin/y', 'console/a']) assert.equal(safePath(good), good);
  });

  const src = path.join(root, 'src'), files = [['a.txt', 'первый'], ['dir/пустой', ''], ['dir/big.bin', crypto.randomBytes(300_000)]] as const;
  for (const [f, data] of files) { fs.mkdirSync(path.dirname(path.join(src, f)), { recursive: true }); fs.writeFileSync(path.join(src, f), data); }
  const sources = files.map(([f]) => ({ path: f, from: path.join(src, f) }));
  const pack1 = path.join(root, 'one.pack'), made = await writePack(pack1, sources, { mounts: ['dir'], links: [] });
  await ok('архив: одинаковые файлы дают одинаковый архив, порядок и время не важны', async () => {
    fs.utimesSync(path.join(src, 'a.txt'), new Date(0), new Date(0));
    assert.deepEqual(await writePack(path.join(root, 'two.pack'), [...sources].reverse(), { mounts: ['dir'], links: [] }), made);
  });
  await ok('архив: распаковка, проверка размера и содержимого', async () => {
    const out = path.join(root, 'out');
    await unpack(pack1, out);
    for (const [f, data] of files) assert.deepEqual(fs.readFileSync(path.join(out, f)), Buffer.from(data as any));
    assert.deepEqual(await checkUnpacked(out, true), []);
    fs.writeFileSync(path.join(out, 'a.txt'), 'первыи'); fs.rmSync(path.join(out, 'dir/пустой'));
    assert.deepEqual(await checkUnpacked(out), ['dir/пустой']);
    assert.deepEqual((await checkUnpacked(out, true)).sort(), ['a.txt', 'dir/пустой']);
  });
  await ok('архив: обрезанный и испорченный не распаковываются', async () => {
    const raw = fs.readFileSync(pack1), cut = path.join(root, 'cut.pack');
    fs.writeFileSync(cut, raw.subarray(0, raw.length - 1000)); await assert.rejects(unpack(cut, path.join(root, 'cut')));
    const bent = Buffer.from(raw); bent[raw.length >> 1] ^= 1;
    fs.writeFileSync(cut, bent); await assert.rejects(unpack(cut, path.join(root, 'bent')));
  });

  const data = fs.readFileSync(pack1), chunkSize = 40_000;
  const parts = Array.from({ length: Math.ceil(data.length / chunkSize) }, (_, i) => data.subarray(i * chunkSize, (i + 1) * chunkSize));
  const list = Buffer.concat(parts.map((p) => crypto.createHash('sha256').update(p).digest()));
  const layer = { name: 'app' as const, ...made, chunkSize, chunks: parts.length, list: sha256(list) };
  for (const [i, p] of parts.entries()) await writeChunk(db, layer.sha, i, p);
  await writeChunk(db, layer.sha, LIST_INDEX, list);
  await ok('закачка: после обрыва продолжается с места, а не сначала', async () => {
    db.reads = 0; db.failAt = 5; // список, три куска, обрыв
    await assert.rejects(download(db, layer, () => {}), /обрыв/);
    assert.equal(fs.statSync(archivePath(layer.sha) + '.part').size, 3 * chunkSize);
    db.reads = 0; db.failAt = -1;
    let bytes = 0;
    await download(db, layer, (x) => { bytes += x; });
    assert.equal(db.reads, 1 + parts.length - 3); assert.equal(bytes, layer.size);
    assert.equal(sha256(fs.readFileSync(archivePath(layer.sha))), layer.sha);
  });
  await ok('закачка: испорченное на диске перекачивается, подменённый в базе список не принимается', async () => {
    const file = archivePath(layer.sha), bad = Buffer.from(data); bad[chunkSize + 5] ^= 1;
    fs.renameSync(file, file + '.part'); fs.writeFileSync(file + '.part', bad); db.reads = 0;
    await download(db, layer, () => {});
    assert.equal(db.reads, 1 + parts.length - 1); assert.equal(sha256(fs.readFileSync(file)), layer.sha);
    fs.rmSync(file); const saved = db.chunks.get(`layer:${layer.sha}|-1`)!;
    db.chunks.set(`layer:${layer.sha}|-1`, crypto.randomBytes(saved.length));
    await assert.rejects(download(db, layer, () => {}), /повреждены/);
  });

  await ok('указатель меняет только тот, кто видел последний', async () => {
    const a = { payload: 'a', signature: '1' }, b = { payload: 'b', signature: '2' };
    assert.equal(await swapHead(db, null, a), true); assert.equal(await swapHead(db, null, b), false);
    assert.equal(await swapHead(db, JSON.stringify(b), b), false); assert.equal(await swapHead(db, JSON.stringify(a), b), true);
  });
  await ok('замок: второй ждёт, потерявший замок узнаёт об этом, брошенный замок не мешает', async () => {
    const first = await takeLock(db, 'Первый');
    await assert.rejects(takeLock(db, 'Второй'), /Первый/);
    await first.beat();
    const row = db.settings.get('lk.update.lock'); row.value = JSON.stringify({ ...JSON.parse(row.value), at: Date.now() - 300000 });
    const second = await takeLock(db, 'Второй');
    await assert.rejects(first.beat(), /перехватил/);
    await first.free(); await assert.rejects(takeLock(db, 'Третий'), /Второй/);
    await second.free(); await (await takeLock(db, 'Третий')).free();
  });
  await ok('записи из базы: чужая форма не принимается даже с подписью', () => {
    const l = { ...layer, chunks: layer.chunks }, m = { v: 1, id: crypto.randomUUID(), build: 1, version: '1', platform: 'x', node: 'v', schema: 1, createdAt: '', author: '', changelog: '', layers: [l, { ...l, name: 'deps' }, { ...l, name: 'runtime' }] };
    assert.equal(parseManifest(JSON.stringify(m)).build, 1);
    for (const wrong of [{ id: '../x' }, { build: 0 }, { v: 2 }, { layers: [l] }, { layers: [{ ...l, sha: '../../x' }, m.layers[1], m.layers[2]] }, { layers: [{ ...l, chunks: 1 }, m.layers[1], m.layers[2]] }]) assert.throws(() => parseManifest(JSON.stringify({ ...m, ...wrong })));
    assert.throws(() => parseHead(JSON.stringify({ v: 1, seq: 0, releaseId: m.id, build: 1, action: 'publish', mandatory: false })));
  });
  await ok('ссылки версии: ставятся, чинятся после переноса папки и после копирования проводником', () => {
    const layers = path.join(root, 'L1'), app = path.join(root, 'app'), dir = path.join(layers, 'aa');
    fs.mkdirSync(path.join(dir, 'node_modules/x'), { recursive: true }); fs.writeFileSync(path.join(dir, 'node_modules/x/i.js'), '1');
    fs.writeFileSync(path.join(dir, '.index.json'), JSON.stringify({ mounts: ['node_modules/x'], links: [['node_modules/@p/c', 'own/c']], files: [] }));
    fs.mkdirSync(path.join(app, 'own/c'), { recursive: true }); fs.writeFileSync(path.join(app, 'own/c/i.js'), '2');
    const good = (a: string) => fs.readFileSync(path.join(a, 'node_modules/x/i.js'), 'utf8') + fs.readFileSync(path.join(a, 'node_modules/@p/c/i.js'), 'utf8') === '12';
    shell.linkLayers(app, layers, ['aa']); assert.ok(good(app));
    fs.renameSync(layers, path.join(root, 'L2')); fs.renameSync(app, path.join(root, 'app2')); const moved = path.join(root, 'app2');
    assert.throws(() => good(moved));
    shell.linkLayers(moved, path.join(root, 'L2'), ['aa']); assert.ok(good(moved));
    fs.cpSync(moved, path.join(root, 'app3'), { recursive: true, dereference: true });
    shell.linkLayers(path.join(root, 'app3'), path.join(root, 'L2'), ['aa']);
    assert.ok(good(path.join(root, 'app3')) && fs.lstatSync(path.join(root, 'app3/node_modules/x')).isSymbolicLink());
  });
  await ok('рабочая копия: папка с русскими буквами копируется целиком, без ссылок', () => {
    const from = path.join(root, 'Моя папка'), to = path.join(root, 'Рабочая копия');
    fs.mkdirSync(path.join(from, 'внутри/пусто'), { recursive: true }); fs.writeFileSync(path.join(from, 'внутри/файл.txt'), 'да');
    fs.symlinkSync(path.join(from, 'внутри'), path.join(from, 'ссылка'), 'junction');
    shell.copyTree(from, to);
    assert.equal(fs.readFileSync(path.join(to, 'внутри/файл.txt'), 'utf8'), 'да'); assert.ok(fs.existsSync(path.join(to, 'внутри/пусто'))); assert.ok(!fs.existsSync(path.join(to, 'ссылка')));
  });
  await ok('возврат: оболочка записала итог позже первой проверки — версия всё равно отложена', async () => {
    const { ReleaseUpdater } = await import('../server/release/updater.js');
    const { readLocal, writeLocal } = await import('../server/release/local.js');
    const notice = (u: any) => u.noticeFailure(7), last = { id: 'два', build: 2, version: '1', reason: '', at: '1' };
    const u = new ReleaseUpdater({} as any, '1');
    writeLocal('last.json', { ...last, ok: true }); notice(u); assert.equal(readLocal('held.json'), null);
    writeLocal('last.json', { ...last, ok: false, back: true, at: '2' }); notice(u);
    assert.deepEqual(readLocal('held.json'), { id: 'два', seq: 7, reason: 'Вы вернулись к прежней версии.' });
    writeLocal('held.json', null); notice(u); assert.equal(readLocal('held.json'), null); // «Попробовать ещё раз» не отменяется
  });
  await ok('папка: пригодна для работы — с записью и ссылками', () => { assert.equal(shell.usable(root), true); assert.equal(shell.usable(path.join(src, 'a.txt/нет')), false); });
}
main().then(() => { fs.rmSync(root, { recursive: true, force: true }); console.log(`\nВерсии программы: ${n} проверок прошли`); }, (e) => { console.error('✗', e); process.exit(1); });
