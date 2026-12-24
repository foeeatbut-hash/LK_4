/**
 * Архив одной части программы: оглавление, затем содержимое файлов подряд, всё сжато gzip.
 *
 *   [4 байта: длина оглавления][оглавление JSON][файл 1][файл 2]…
 *
 * Свой формат, а не ZIP, ради двух вещей: одинаковые файлы дают байт в байт одинаковый архив
 * (по хешу видно, что часть не изменилась), а при распаковке каждый файл сверяется с хешем
 * из оглавления. Пишем и читаем потоком: части бывают по несколько сотен мегабайт.
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { pipeline } from 'node:stream/promises';
import { ReleaseError } from './types.js';

export interface PackFile { path: string; size: number; sha: string; exec?: 1 }
export interface PackIndex {
  /** Папки части, которые подключаются к версии ссылкой. Пусто — файлы кладутся в саму версию */
  mounts: string[];
  /** Ссылки внутри программы: [где, на что], например клиент базы внутри node_modules */
  links: [string, string][];
  files: PackFile[];
}
export interface PackSource { path: string; from: string }

const MAX_INDEX = 64 * 1024 * 1024;
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i;

/** Путь из архива: только вниз от папки и только такой, какой примет Windows. */
export function safePath(rel: string): string {
  const parts = typeof rel === 'string' ? rel.split('/') : [];
  if (!parts.length || parts.some((p) => !p || p === '.' || p === '..' || /[\\:*?"<>|\x00-\x1f]/.test(p) || /[. ]$/.test(p) || RESERVED.test(p)))
    throw new ReleaseError(`Недопустимый путь в архиве версии: ${String(rel).slice(0, 120)}`, 'path');
  return rel;
}

async function fileHash(file: string): Promise<{ sha: string; size: number }> {
  const hash = crypto.createHash('sha256');
  let size = 0;
  for await (const chunk of fs.createReadStream(file)) { hash.update(chunk as Buffer); size += (chunk as Buffer).length; }
  return { sha: hash.digest('hex'), size };
}

/** Обработать список в несколько потоков: файлов десятки тысяч, и по одному это минуты. */
export async function pool<T>(items: readonly T[], width: number, work: (item: T, index: number) => Promise<void>): Promise<void> {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(width, items.length) }, async () => {
    while (next < items.length) { const i = next++; await work(items[i], i); }
  }));
}

export async function writePack(target: string, sources: PackSource[], extra: Pick<PackIndex, 'mounts' | 'links'>): Promise<{ sha: string; size: number; unpacked: number }> {
  const sorted = [...sources].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const files: PackFile[] = new Array(sorted.length);
  await pool(sorted, 16, async (s, i) => {
    const { sha, size } = await fileHash(s.from);
    files[i] = { path: safePath(s.path), size, sha, ...(process.platform !== 'win32' && (await fsp.stat(s.from)).mode & 0o100 ? { exec: 1 as const } : {}) };
  });
  const index = Buffer.from(JSON.stringify({ mounts: [...extra.mounts].sort(), links: extra.links, files } satisfies PackIndex), 'utf8');
  const head = Buffer.alloc(4); head.writeUInt32BE(index.length);
  const hash = crypto.createHash('sha256');
  let size = 0;
  async function* content() {
    yield head; yield index;
    for (let i = 0; i < sorted.length; i++) {
      let read = 0;
      for await (const chunk of fs.createReadStream(sorted[i].from, { highWaterMark: 256 * 1024 })) { read += (chunk as Buffer).length; yield chunk as Buffer; }
      if (read !== files[i].size) throw new ReleaseError(`Файл изменился во время подготовки: ${sorted[i].path}. Повторите.`, 'changed');
    }
  }
  await pipeline(content, zlib.createGzip({ level: 6 }), async function* (source) {
    for await (const chunk of source) { hash.update(chunk as Buffer); size += (chunk as Buffer).length; yield chunk; }
  }, fs.createWriteStream(target));
  return { sha: hash.digest('hex'), size, unpacked: files.reduce((sum, f) => sum + f.size, 0) };
}

/** Читает ровно столько, сколько просят, из потока произвольных кусков. */
class Reader {
  private rest: Buffer = Buffer.alloc(0);
  private readonly source: AsyncIterator<Buffer>;
  constructor(source: AsyncIterable<Buffer>) { this.source = source[Symbol.asyncIterator](); }
  private async more(): Promise<Buffer> {
    if (this.rest.length) { const r = this.rest; this.rest = Buffer.alloc(0); return r; }
    const { value, done } = await this.source.next();
    if (done) throw new ReleaseError('Архив версии оборван.', 'truncated');
    return value;
  }
  async take(size: number, sink: (part: Buffer) => Promise<unknown> | void): Promise<void> {
    while (size > 0) {
      const part = await this.more();
      const use = part.length > size ? part.subarray(0, size) : part;
      if (part.length > size) this.rest = part.subarray(size);
      size -= use.length;
      await sink(use);
    }
  }
  async bytes(size: number): Promise<Buffer> { const parts: Buffer[] = []; await this.take(size, (p) => { parts.push(p); }); return Buffer.concat(parts); }
  async ended(): Promise<boolean> { return !this.rest.length && !!(await this.source.next()).done; }
}

/** Оглавление кладётся рядом с распакованным: по нему проверяют установленное. */
export const INDEX_FILE = '.index.json';

export async function unpack(archive: string, dir: string): Promise<PackIndex> {
  const raw = fs.createReadStream(archive, { highWaterMark: 1024 * 1024 }), gunzip = zlib.createGunzip();
  raw.on('error', (e) => gunzip.destroy(e));
  // Незакрытый файл Windows не даст удалить, а битый архив надо убрать сразу
  try { return await unpackStream(raw.pipe(gunzip), dir); }
  finally { gunzip.destroy(); if (!raw.closed) await new Promise<void>((done) => { raw.once('close', () => done()); raw.destroy(); }); }
}

async function unpackStream(gunzip: zlib.Gunzip, dir: string): Promise<PackIndex> {
  const reader = new Reader(gunzip as AsyncIterable<Buffer>);
  const length = (await reader.bytes(4)).readUInt32BE();
  if (length > MAX_INDEX) throw new ReleaseError('Архив версии повреждён.', 'index');
  const index = JSON.parse((await reader.bytes(length)).toString('utf8')) as PackIndex;
  index.mounts.forEach(safePath);
  index.links.forEach(([a, b]) => { safePath(a); safePath(b); });
  const made = new Set<string>();
  await fsp.mkdir(dir, { recursive: true });
  for (const f of index.files) {
    const target = path.join(dir, ...safePath(f.path).split('/'));
    const parent = path.dirname(target);
    if (!made.has(parent)) { await fsp.mkdir(parent, { recursive: true }); made.add(parent); }
    const hash = crypto.createHash('sha256');
    const file = await fsp.open(target, 'wx', f.exec ? 0o755 : 0o644);
    try { await reader.take(f.size, async (part) => { hash.update(part); await file.writeFile(part); }); }
    finally { await file.close(); }
    if (hash.digest('hex') !== f.sha) throw new ReleaseError(`Файл в архиве версии повреждён: ${f.path}`, 'file');
  }
  if (!await reader.ended()) throw new ReleaseError('В архиве версии лишние данные.', 'extra');
  await fsp.writeFile(path.join(dir, INDEX_FILE), JSON.stringify(index));
  return index;
}

/** Все ли файлы на месте. `full` перечитывает содержимое, иначе сверяется размер. */
export async function checkUnpacked(dir: string, full = false): Promise<string[]> {
  let index: PackIndex;
  try { index = JSON.parse(await fsp.readFile(path.join(dir, INDEX_FILE), 'utf8')); } catch { return [INDEX_FILE]; }
  const bad: string[] = [];
  await pool(index.files, 32, async (f) => {
    const file = path.join(dir, ...f.path.split('/'));
    try { if (full ? (await fileHash(file)).sha !== f.sha : (await fsp.stat(file)).size !== f.size) bad.push(f.path); }
    catch { bad.push(f.path); }
  });
  return bad;
}
