/**
 * Установка версии рядом с работающей: скачать части, проверить, распаковать, собрать папку.
 *
 * Работающая программа при этом не трогается, поэтому занятые файлы Windows не мешают, а
 * оборваться можно на любом шаге: недокачанное продолжится, недособранное удалится.
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { checkUnpacked, INDEX_FILE, unpack, type PackIndex } from './pack.js';
import { downloadsDir, layerDir, layersDir, READY_FILE, releasesDir, removeDir, renameRetry, versionApp, versionDir, versionsDir } from './local.js';
import { readChunk, readChunkList, retrying, sha256, type Db } from './store.js';
import { ReleaseError, type LayerRef, type ReleaseManifest, type Signed } from './types.js';

export type Progress = (done: number, total: number) => void;
export const archivePath = (sha: string) => path.join(downloadsDir(), `${sha}.pack`);
const exists = (p: string) => fs.existsSync(p);

/** Скачать архив части. Уже лежащее на диске сверяется с хешами кусков и заново не качается. */
export async function download(db: Db, layer: LayerRef, onBytes: (n: number) => void): Promise<void> {
  const target = archivePath(layer.sha), part = `${target}.part`;
  if (exists(target)) { onBytes(layer.size); return; }
  await fsp.mkdir(downloadsDir(), { recursive: true });
  const list = await retrying(() => readChunkList(db, layer));
  const file = await fsp.open(part, fs.constants.O_RDWR | fs.constants.O_CREAT, 0o600);
  const whole = crypto.createHash('sha256');
  try {
    let idx = 0;
    const buffer = Buffer.alloc(layer.chunkSize);
    const lengthOf = (i: number) => Math.min(layer.chunkSize, layer.size - i * layer.chunkSize);
    for (; idx < layer.chunks; idx++) {
      const { bytesRead } = await file.read(buffer, 0, lengthOf(idx), idx * layer.chunkSize);
      const have = buffer.subarray(0, bytesRead);
      if (bytesRead !== lengthOf(idx) || sha256(have) !== list[idx]) break;
      whole.update(have); onBytes(bytesRead);
    }
    for (; idx < layer.chunks; idx++) {
      const data = await retrying(async () => {
        const got = await readChunk(db, layer.sha, idx);
        // Кусок могли в эту минуту перезаписывать: даём несколько попыток, потом говорим о порче
        if (!got || got.length !== lengthOf(idx) || sha256(got) !== list[idx]) throw new ReleaseError('Файлы версии в базе повреждены. Попросите администратора выложить версию ещё раз.', 'damaged', true);
        return got;
      }, 4);
      let at = 0;
      while (at < data.length) at += (await file.write(data, at, data.length - at, idx * layer.chunkSize + at)).bytesWritten;
      whole.update(data); onBytes(data.length);
    }
    await file.truncate(layer.size);
    await file.sync();
  } finally { await file.close(); }
  if (whole.digest('hex') !== layer.sha) { await fsp.rm(part, { force: true }); throw new ReleaseError('Скачанный файл не совпал с подписанным. Скачиваем заново.', 'hash'); }
  await renameRetry(part, target);
}

async function assertSpace(need: number): Promise<void> {
  let free: number;
  try { const s = await fsp.statfs(releasesDir()); free = s.bavail * s.bsize; } catch { return; }
  if (free < need) throw new ReleaseError(`Для новой версии не хватает места на диске: нужно ${Math.ceil(need / 1048576)} МБ, свободно ${Math.floor(free / 1048576)} МБ.`, 'space');
}

/** Часть, которой не хватает хотя бы одного файла (антивирус, чистка диска), ставится заново. */
async function layerReady(sha: string): Promise<boolean> {
  if (!exists(path.join(layerDir(sha), INDEX_FILE))) return false;
  if (!(await checkUnpacked(layerDir(sha))).length) return true;
  await removeDir(layerDir(sha));
  return false;
}

export async function isInstalled(m: ReleaseManifest): Promise<boolean> {
  if (!exists(path.join(versionDir(m.id), READY_FILE))) return false;
  if ((await checkUnpacked(versionApp(m.id))).length) return false;
  for (const l of m.layers) if (l.name !== 'app' && !await layerReady(l.sha)) return false;
  return true;
}

/** `db` = null: архивы уже лежат в downloads (пробная установка перед выкладкой). */
export async function install(db: Db | null, m: ReleaseManifest, signed: Signed | null, on: { download?: Progress; stage?: (s: 'downloading' | 'unpacking') => void } = {}): Promise<void> {
  if (m.platform !== `${process.platform}-${process.arch}`) throw new ReleaseError(`Эта версия собрана для другой системы (${m.platform}).`, 'platform');
  if (await isInstalled(m)) return;
  const missing: LayerRef[] = [];
  for (const l of m.layers) if (l.name === 'app' || !await layerReady(l.sha)) missing.push(l);
  await fsp.mkdir(releasesDir(), { recursive: true });
  const total = missing.reduce((s, l) => s + l.size, 0);
  await assertSpace(missing.reduce((s, l) => s + l.unpacked + (exists(archivePath(l.sha)) ? 0 : l.size), 100 * 1048576));

  on.stage?.('downloading');
  let done = 0;
  if (db) for (const l of missing) await download(db, l, (n) => { done += n; on.download?.(done, total); });
  on.stage?.('unpacking');
  await fsp.mkdir(layersDir(), { recursive: true });
  for (const l of missing) if (l.name !== 'app') {
    const next = `${layerDir(l.sha)}.new`;
    await removeDir(next);
    await unpackOrForget(l, next);
    await renameRetry(next, layerDir(l.sha));
    await fsp.rm(archivePath(l.sha), { force: true });
  }
  await compose(m, signed);
}

/** Архив, который не распаковался, убираем: иначе он будет мешать каждой следующей попытке. */
async function unpackOrForget(l: LayerRef, dir: string): Promise<PackIndex> {
  try { return await unpack(archivePath(l.sha), dir); }
  catch (e) { await removeDir(dir); if (e instanceof ReleaseError || /^Z_|header|zlib/i.test(String((e as any)?.code))) await fsp.rm(archivePath(l.sha), { force: true }); throw e; }
}

const shell: { linkLayers(app: string, layers: string, shas: string[]): void } = require('../../scripts/lkin-portable.cjs');
/** Папка версии: свои файлы плюс ссылки на общие части. Ссылки — junction: прав администратора не нужно. */
async function compose(m: ReleaseManifest, signed: Signed | null): Promise<void> {
  const next = `${versionDir(m.id)}.new`, app = path.join(next, 'apps', 'lkin');
  await fsp.mkdir(versionsDir(), { recursive: true });
  await removeDir(next);
  const own = m.layers.find((l) => l.name === 'app')!;
  await unpackOrForget(own, app);
  await removeDir(versionDir(m.id));
  await renameRetry(next, versionDir(m.id));
  // Ссылки на общие части ставит оболочка: она же правит их, когда папку программы перенесли
  shell.linkLayers(versionApp(m.id), layersDir(), m.layers.filter((l) => l.name !== 'app').map((l) => l.sha));
  const runtime = m.layers.find((l) => l.name === 'runtime')!;
  await fsp.writeFile(path.join(versionDir(m.id), READY_FILE), JSON.stringify({ id: m.id, build: m.build, version: m.version, runtime: runtime.sha, layers: m.layers.map((l) => l.sha), manifest: signed }));
  await fsp.rm(archivePath(own.sha), { force: true });
}

/** Лишние версии и части. Что не удалось удалить (файл занят), удалится в следующий раз. */
export async function cleanup(keep: string[]): Promise<void> {
  const list = async (dir: string) => { try { return await fsp.readdir(dir); } catch { return []; } };
  const layers = new Set<string>();
  for (const id of await list(versionsDir())) {
    if (!keep.includes(id)) { await removeDir(versionDir(id)).catch(() => {}); if (!exists(versionDir(id))) continue; }
    try { for (const sha of JSON.parse(await fsp.readFile(path.join(versionDir(id), READY_FILE), 'utf8')).layers) layers.add(sha); } catch { /* недособранная версия частей не держит */ }
  }
  for (const sha of await list(layersDir())) if (!layers.has(sha)) await removeDir(layerDir(sha)).catch(() => {});
  for (const f of await list(downloadsDir())) await fsp.rm(path.join(downloadsDir(), f), { force: true }).catch(() => {});
}
