/**
 * Выкладка версии: собрать, нарезать на части, проверить запуском, положить в базу, подписать,
 * переставить указатель. Указатель переставляется последним: до этого сотрудники новой версии
 * не видят, и оборванная выкладка им не мешает. Повторная выкладка продолжает с того же места.
 */
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { planLayers, type LayerPlan } from './layout.js';
import { writePack } from './pack.js';
import { archivePath, cleanup, install } from './install.js';
import { downloadsDir, layerDir, readLocal, releasesDir, removeDir, renameRetry, versionDir, writeLocal } from './local.js';
import { chunkSize, deleteRelease, dropUnusedLayers, listReleases, readHead, readRelease, retrying, sha256, storedHashes, swapHead, takeLock, writeChunk, writePublicKey, writeRelease, type Db } from './store.js';
import { CHUNK_MAX } from '../limits.js';
import { sign, verify, type SigningKey } from './signing.js';
import { smokeTest } from './smoke.js';
import { LIST_INDEX, MAX_CHANGELOG, parseHead, parseManifest, ReleaseError, type LayerRef, type ReleaseHead, type ReleaseManifest } from './types.js';

export type PublishStage = 'building' | 'packing' | 'testing' | 'uploading' | 'signing' | 'done';
export interface PublishInput {
  key: SigningKey; author: string; changelog: string; mandatory: boolean;
  version: string; schema: number; app: string;
  on: (stage: PublishStage, done?: number, total?: number) => void;
}
/** Сколько прежних версий держать в базе: на любую из них можно вернуть отдел */
const KEEP_RELEASES = 5;

/** Сборка в отдельную папку: `dist` работающей программы не трогается. */
export async function build(app: string, out: string): Promise<void> {
  await removeDir(out);
  const bundle = (from: string, to: string) => ['node_modules/esbuild/bin/esbuild', from, '--bundle', '--platform=node', '--format=cjs', '--packages=external', `--outfile=${path.join(out, to)}`];
  const steps: [string, string[]][] = [
    ['страницы программы', ['node_modules/vite/bin/vite.js', 'build', '--outDir', out, '--emptyOutDir']],
    ['сервер', bundle('server.ts', 'server.cjs')],
    ['разбор XML', bundle('server/equipmentXmlWorker.ts', '.equipment-xml-worker.cjs')],
  ];
  for (const [what, [script, ...args]] of steps) await new Promise<void>((resolve, reject) => {
    let tail = '';
    // На Linux esbuild ставит вместо сценария двоичный файл: запускается сам, без node
    const native = isNative(path.join(app, script));
    const child = spawn(native ? path.join(app, script) : process.execPath, native ? args : [script, ...args],
      { cwd: app, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, NODE_ENV: 'production', DATABASE_URL: '' } });
    for (const s of [child.stdout, child.stderr]) s.on('data', (d) => { tail = (tail + d).slice(-3000); });
    child.once('error', reject);
    child.once('exit', (code) => (code === 0 ? resolve() : reject(new ReleaseError(`Не собирается: ${what}.\n${tail.trim().split('\n').slice(-8).join('\n')}`, 'build'))));
  });
}
function isNative(file: string): boolean {
  const head = Buffer.alloc(4), fd = fs.openSync(file, 'r');
  try { fs.readSync(fd, head, 0, 4, 0); return head.equals(Buffer.from([0x7f, 0x45, 0x4c, 0x46])) || head.readUInt32LE() === 0xfeedfacf; } finally { fs.closeSync(fd); }
}

/** Отпечаток части по именам, размерам и времени файлов: неизменные сотни мегабайт заново не сжимаются. */
async function stamp(plan: LayerPlan): Promise<string> {
  const hash = crypto.createHash('sha256').update(JSON.stringify([process.version, plan.name, [...plan.mounts].sort(), plan.links]));
  for (const f of [...plan.files].sort((a, b) => (a.path < b.path ? -1 : 1))) { const s = await fsp.stat(f.from); hash.update(`${f.path}\0${s.size}\0${Math.floor(s.mtimeMs)}\n`); }
  return hash.digest('hex');
}
type Cache = Record<string, { stamp: string; layer: LayerRef }>;

/** Все ли куски части лежат в базе целыми */
async function stored(db: Db, l: LayerRef): Promise<boolean> {
  const have = await storedHashes(db, l.sha);
  if (have.get(LIST_INDEX) !== l.list || have.size !== l.chunks + 1) return false;
  const list = Buffer.concat(Array.from({ length: l.chunks }, (_, i) => Buffer.from(have.get(i) || '', 'hex')));
  return sha256(list) === l.list;
}

async function pack(db: Db | null, plan: LayerPlan, cache: Cache, chunk: number): Promise<{ layer: LayerRef; list: Buffer | null }> {
  const mark = await stamp(plan), known = cache[plan.name];
  if (known?.stamp === mark && fs.existsSync(layerDir(known.layer.sha)) && (!db || await stored(db, known.layer))) return { layer: known.layer, list: null };
  const temp = path.join(downloadsDir(), `${plan.name}.tmp`);
  const made = await writePack(temp, plan.files, plan);
  await renameRetry(temp, archivePath(made.sha));
  const hashes: Buffer[] = [];
  for await (const part of parts(archivePath(made.sha), chunk)) hashes.push(crypto.createHash('sha256').update(part).digest());
  const list = Buffer.concat(hashes);
  const layer: LayerRef = { name: plan.name, ...made, chunkSize: chunk, chunks: hashes.length, list: sha256(list) };
  cache[plan.name] = { stamp: mark, layer };
  return { layer, list };
}
async function* parts(file: string, size: number): AsyncGenerator<Buffer> {
  const f = await fsp.open(file, 'r');
  try {
    const { size: total } = await f.stat();
    for (let at = 0; at < total; at += size) {
      const data = Buffer.alloc(Math.min(size, total - at));
      let got = 0;
      while (got < data.length) { const { bytesRead } = await f.read(data, got, data.length - got, at + got); if (!bytesRead) throw new ReleaseError('Архив изменился во время отправки.', 'changed'); got += bytesRead; }
      yield data;
    }
  } finally { await f.close(); }
}

type Packed = { layer: LayerRef; list: Buffer | null }[];
/** Собрать программу и нарезать её на части. `db` = null — для папки портабла, без выкладки. */
async function prepare(db: Db | null, app: string, on: PublishInput['on']): Promise<Packed> {
  await fsp.mkdir(downloadsDir(), { recursive: true });
  const dist = path.join(releasesDir(), 'build');
  try {
    on('building');
    await build(app, dist);
    on('packing');
    const plans = await planLayers(app, dist), chunk = db ? await chunkSize(db) : CHUNK_MAX, cache = readLocal<Cache>('pack-cache.json') || {};
    const packed: Packed = [];
    for (const [i, plan] of plans.entries()) { on('packing', i, plans.length); packed.push(await pack(db, plan, cache, chunk)); }
    writeLocal('pack-cache.json', cache);
    return packed;
  } finally { await removeDir(dist).catch(() => {}); }
}
const describe = (packed: Packed, info: Pick<ReleaseManifest, 'build' | 'version' | 'schema' | 'author' | 'changelog'>): ReleaseManifest => ({
  v: 1, id: crypto.randomUUID(), ...info, platform: `${process.platform}-${process.arch}`, node: process.version,
  createdAt: new Date().toISOString(), layers: packed.map((p) => p.layer),
});
async function dropDownloads(): Promise<void> {
  for (const f of await fsp.readdir(downloadsDir()).catch(() => [] as string[])) await fsp.rm(path.join(downloadsDir(), f), { force: true }).catch(() => {});
}

/** Поставить собранное так же, как у сотрудника, и запустить. Не поднялось — следов не оставляем. */
async function tryOut(m: ReleaseManifest): Promise<void> {
  await install(null, m, null);
  try { await smokeTest(m); } catch (e) { await removeDir(versionDir(m.id)).catch(() => {}); throw e; }
}

/** Собрать и проверить версию на этом компьютере, никуда не выкладывая. Возвращает её номер. */
export async function buildLocal(app: string, version: string, schema: number, on: PublishInput['on']): Promise<ReleaseManifest> {
  try {
    const m = describe(await prepare(null, app, on), { build: 0, version, schema, author: '', changelog: '' });
    on('testing');
    await tryOut(m);
    return m;
  } finally { await dropDownloads(); }
}

export async function publish(db: Db, input: PublishInput): Promise<ReleaseManifest> {
  const changelog = input.changelog.trim();
  if (!changelog) throw new ReleaseError('Напишите, что изменилось: это увидят сотрудники.', 'input');
  if (changelog.length > MAX_CHANGELOG) throw new ReleaseError(`Описание длиннее ${MAX_CHANGELOG} знаков.`, 'input');
  const lock = await takeLock(db, input.author);
  let lost: unknown = null;
  const pulse = setInterval(() => { lock.beat().then(() => { lost = null; }, (e) => { lost = e; }); }, 30000);
  // Потерянный замок останавливает выкладку до следующей записи, обрыв связи — нет: он может пройти
  const holding = () => { if (lost instanceof ReleaseError) throw lost; };
  try {
    const head = await readHead(db);
    const seq = head.signed ? currentHead(head.signed.payload, head.signed.signature, input.key).seq : 0;

    const packed = await prepare(db, input.app, input.on);
    const last = head.signed ? currentHead(head.signed.payload, head.signed.signature, input.key).build : 0;
    const manifest = describe(packed, { build: 1 + (await listReleases(db)).reduce((n, r) => Math.max(n, buildOf(r.version)), Math.max(last, readLocal<{ build: number }>('published.json')?.build || 0)), version: input.version, schema: input.schema, author: input.author, changelog });
    input.on('testing');
    // Архивы понадобятся и для отправки: установка убирает свои копии, поэтому даём ей ссылки
    const keep = packed.filter((p) => p.list).map((p) => p.layer);
    for (const l of keep) await fsp.copyFile(archivePath(l.sha), `${archivePath(l.sha)}.send`, fs.constants.COPYFILE_FICLONE);
    await tryOut(manifest);

    const total = keep.reduce((s, l) => s + l.size, 0);
    let done = 0;
    input.on('uploading', 0, total);
    for (const { layer, list } of packed) if (list) {
      const have = await retrying(() => storedHashes(db, layer.sha));
      let i = 0;
      for await (const part of parts(`${archivePath(layer.sha)}.send`, layer.chunkSize)) {
        const idx = i++;
        if (have.get(idx) !== sha256(part)) { holding(); await retrying(() => writeChunk(db, layer.sha, idx, part)); }
        done += part.length; input.on('uploading', done, total);
      }
      await retrying(() => writeChunk(db, layer.sha, LIST_INDEX, list));
      if (!await retrying(() => stored(db, layer))) throw new ReleaseError('База сохранила файлы версии с ошибкой. Повторите выкладку.', 'damaged');
    }

    input.on('signing');
    holding();
    const payload = JSON.stringify(manifest), signed = { payload, signature: sign('manifest', payload, input.key.privateKey) };
    await writeRelease(db, manifest.id, manifest.build, signed, changelog, total);
    await writePublicKey(db, input.key.publicKey);
    await moveHead(db, head.raw, input.key, { v: 1, seq: seq + 1, releaseId: manifest.id, build: manifest.build, action: 'publish', mandatory: input.mandatory, at: new Date().toISOString(), by: input.author });
    // Эта рабочая копия и есть выложенная версия: обновляться на саму себя ей не нужно
    writeLocal('published.json', { id: manifest.id, build: manifest.build });
    await prune(db, manifest.id, input.key.publicKey).catch(() => {});
    input.on('done');
    return manifest;
  } finally {
    clearInterval(pulse);
    await lock.free().catch(() => {});
    await dropDownloads();
  }
}

const buildOf = (version: string) => Number(/^lkin-(\d+)$/.exec(version)?.[1] || 0);
/** Чужой подписи в указателе не верим, но и номер ниже неё не ставим: рабочие места его уже видели. */
function currentHead(payload: string, signature: string, key: SigningKey): { seq: number; build: number } {
  try {
    const h = parseHead(payload);
    if (verify('head', payload, signature, [key.publicKey]) || h.seq < 1_000_000) return h;
  } catch { /* испорченная запись: начинаем счёт заново */ }
  return { seq: 0, build: 0 };
}
async function moveHead(db: Db, before: string | null, key: SigningKey, head: ReleaseHead): Promise<void> {
  const payload = JSON.stringify(head);
  if (!await swapHead(db, before, { payload, signature: sign('head', payload, key.privateKey) }))
    throw new ReleaseError('Пока шла работа, действующую версию сменил другой администратор. Обновите список и повторите.', 'raced');
}

/** Сделать действующей уже выложенную версию: вернуть отдел назад или снова вперёд. Файлы не перекладываются. */
export async function pointTo(db: Db, id: string, key: SigningKey, by: string, mandatory: boolean): Promise<ReleaseHead> {
  const row = await readRelease(db, id);
  if (!row) throw new ReleaseError('Этой версии в базе уже нет.', 'missing');
  if (!verify('manifest', row.fileUrl, row.signature, [key.publicKey])) throw new ReleaseError('Подпись этой версии не сходится с вашим ключом: делать её действующей нельзя.', 'signature');
  const m = parseManifest(row.fileUrl), head = await readHead(db);
  for (const l of m.layers) if (!await stored(db, l)) throw new ReleaseError('Файлы этой версии в базе неполные.', 'damaged');
  const now = head.signed ? currentHead(head.signed.payload, head.signed.signature, key) : { seq: 0, build: 0 };
  const next: ReleaseHead = { v: 1, seq: now.seq + 1, releaseId: m.id, build: m.build, action: m.build < now.build ? 'rollback' : 'publish', mandatory, at: new Date().toISOString(), by };
  await moveHead(db, head.raw, key, next);
  return next;
}

/** Старые версии и ничьи куски. Части, общие с оставшимися версиями, остаются. */
async function prune(db: Db, current: string, publicKey: string): Promise<void> {
  const rows = await listReleases(db), keep = new Set<string>();
  for (const [i, r] of rows.entries()) {
    if (i >= KEEP_RELEASES && r.id !== current) { await deleteRelease(db, r.id); continue; }
    try { for (const l of parseManifest(r.fileUrl).layers) keep.add(l.sha); } catch { if (!verify('manifest', r.fileUrl, r.signature, [publicKey])) await deleteRelease(db, r.id); }
  }
  await dropUnusedLayers(db, keep);
  await cleanup([current, ...[readLocal<any>('active.json')].flatMap((a) => (a ? [a.id, a.previous?.id] : []))].filter(Boolean));
}
