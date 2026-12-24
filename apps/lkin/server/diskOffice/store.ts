/**
 * Документ на диске компьютера: прочитать, записать, создать, уберечь.
 *
 * Файл принадлежит человеку, а не программе: его открывают Word и Excel,
 * переносят, правят с соседнего компьютера. Поэтому:
 *   - запись идёт в сам файл, а не подменой: у файла остаются его права,
 *     владелец и ссылки, а рядом не мелькает ничего чужого;
 *   - перед записью сверяется хеш: изменённое другим не затирается;
 *   - пока запись идёт, новое содержимое целиком лежит в папке данных LK-in.
 *     Компьютер выключился посередине — при запуске запись доводится до конца;
 *   - прежнее содержимое уходит в «прежние версии» там же, в папке данных;
 *   - правки, которые записать не вышло (файл занят Word, сеть пропала), тоже
 *     ложатся туда и предлагаются при следующем открытии.
 * Рядом с файлами человека программа ничего лишнего не создаёт.
 */
import { createHash, randomUUID } from 'node:crypto';
import { constants, type Stats } from 'node:fs';
import { copyFile, mkdir, open, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { hostname } from 'node:os';
import { basename, dirname, extname, join } from 'node:path';
import { appDataDir } from '../dataDir.js';
import { DiskError } from './resolve.js';

export const sha256 = (b: Uint8Array): string => createHash('sha256').update(b).digest('hex');
/** Больше редакторы в браузере не поднимают: лучше сказать сразу, чем повесить окно */
export const MAX_BYTES = 256 * 1024 * 1024;
const KEEP_VERSIONS = 20;
const KEEP_VERSIONS_BYTES = 512 * 1024 * 1024;
const AUTOSAVE_VERSION_MS = 10 * 60_000;
const VERSION_DAYS = 60;

const home = (...p: string[]) => join(appDataDir(), 'office', ...p);
const keyOf = (path: string) => createHash('sha1').update(process.platform === 'win32' ? path.toLowerCase() : path).digest('hex');
export const workDir = () => home('work');

// ── Ошибки диска словами ────────────────────────────────────────────────────

const BUSY = new Set(['EBUSY', 'ETXTBSY']);
export function diskFailure(e: any): DiskError {
  if (e instanceof DiskError) return e;
  const code = String(e?.code || '');
  if (code === 'ENOENT' || code === 'ENOTDIR') return new DiskError(404, 'NOT_FOUND', 'Файла на месте нет: его перенесли, переименовали или удалили, либо сетевая папка недоступна');
  if (BUSY.has(code)) return new DiskError(423, 'BUSY', 'Файл открыт в другой программе');
  if (code === 'EACCES' || code === 'EPERM' || code === 'EROFS') return new DiskError(403, 'DENIED', 'Windows не даёт изменить этот файл: он только для чтения или нет прав на папку');
  if (code === 'ENOSPC' || code === 'EDQUOT') return new DiskError(507, 'NO_SPACE', 'На диске не осталось места');
  if (['ENETUNREACH', 'EHOSTDOWN', 'EHOSTUNREACH', 'ETIMEDOUT', 'EIO', 'UNKNOWN', 'ENXIO', 'ENODEV', 'EPIPE'].includes(code)) return new DiskError(503, 'UNREACHABLE', 'Диск или сетевая папка не отвечает');
  return new DiskError(500, code || 'FAILED', 'Не удалось выполнить действие с файлом');
}

// ── Целый ли файл ───────────────────────────────────────────────────────────

export type DiskKind = 'docs' | 'sheets' | 'pdf' | 'text';
export function kindOf(name: string): DiskKind | null {
  const e = extname(name).toLowerCase();
  if (e === '.docx') return 'docs';
  if (e === '.xlsx' || e === '.xlsm') return 'sheets';
  if (e === '.pdf') return 'pdf';
  if (['.md', '.markdown', '.txt'].includes(e)) return 'text';
  return null;
}

/** Оглавление zip: имена частей или null, если архив оборван */
function zipNames(b: Buffer): string[] | null {
  if (b.length < 22 || b.readUInt32LE(0) !== 0x04034b50) return null;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 22 - 0xffff); i--) {
    if (b.readUInt32LE(i) !== 0x06054b50) continue;
    const count = b.readUInt16LE(i + 10);
    let at = b.readUInt32LE(i + 16);
    // zip64 у офисных файлов не встречается меньше 4 ГБ; если вдруг — судить не берёмся
    if (at === 0xffffffff || count === 0xffff) return [];
    const names: string[] = [];
    for (let n = 0; n < count; n++) {
      if (at + 46 > b.length || b.readUInt32LE(at) !== 0x02014b50) return null;
      const len = b.readUInt16LE(at + 28);
      names.push(b.toString('utf8', at + 46, at + 46 + len));
      at += 46 + len + b.readUInt16LE(at + 30) + b.readUInt16LE(at + 32);
    }
    return names;
  }
  return null;
}

/** '' — файл цел; иначе что с ним, словами */
export function damageOf(name: string, b: Buffer): '' | 'damaged' | 'encrypted' {
  const kind = kindOf(name);
  if (kind === 'docs' || kind === 'sheets') {
    // Составной файл OLE под именем .docx/.xlsx: книга или документ с паролем
    if (b.length > 8 && b.readUInt32BE(0) === 0xd0cf11e0) return 'encrypted';
    const names = zipNames(b);
    if (!names) return 'damaged';
    if (names.length && !names.some((n) => /^\/?\[Content_Types\]\.xml$/i.test(n))) return 'damaged';
    return '';
  }
  if (kind === 'pdf') return b.subarray(0, 1024).includes('%PDF-') ? '' : 'damaged';
  return '';
}

/**
 * Оборвана ли запись посередине: каждый байт файла — либо уже новый, либо ещё
 * прежний, либо нулевой (место выделено, но не записано). Файл, который правил
 * кто-то другой, так совпасть не может.
 */
export function tornBetween(now: Buffer, before: Buffer, after: Buffer): boolean {
  if (now.length > Math.max(before.length, after.length)) return false;
  for (let i = 0; i < now.length; i++) if (now[i] !== after[i] && now[i] !== before[i] && now[i] !== 0) return false;
  return true;
}

// ── Кто держит файл вне LK-in ───────────────────────────────────────────────

/** Имя файла-пометки, которую Word и Excel кладут рядом с открытым документом */
export function ownerNames(name: string): string[] {
  const base = name.slice(0, name.length - extname(name).length);
  const cut = base.length >= 8 ? 2 : base.length === 7 ? 1 : 0;
  return Array.from(new Set([`~$${name.slice(cut)}`, `~$${name}`]));
}

function ownerUser(b: Buffer): string {
  // Пометка Office: длина, имя в кодировке Windows, затем с 54-го байта то же в UTF-16
  if (b.length >= 56) {
    const n = b.readUInt16LE(54) & 0xff;
    if (n > 0 && n <= 54 && 56 + n * 2 <= b.length) {
      const s = b.toString('utf16le', 56, 56 + n * 2).replace(/\u0000/g, '').trim();
      if (s && !/[\u0001-\u001f\ufffd]/.test(s)) return s;
    }
  }
  return '';
}

export interface OutsideLock { by: string; program: string }

/**
 * Открыт ли файл в Word или Excel. На Windows решает сама Windows: занятый файл
 * не даётся на запись, а пометка рядом лишь подсказывает имя (после сбоя Word
 * она остаётся лежать, и верить ей одной нельзя).
 */
export async function outsideLock(path: string, opts: { platform?: string } = {}): Promise<OutsideLock | null> {
  const program = kindOf(path) === 'sheets' ? 'Excel' : kindOf(path) === 'docs' ? 'Word' : 'другой программе';
  let busy = false;
  if ((opts.platform || process.platform) === 'win32') {
    try { const h = await open(path, constants.O_RDWR); await h.close(); return null; }
    catch (e: any) { if (!BUSY.has(e?.code)) return null; busy = true; }
  }
  if (program !== 'другой программе') {
    for (const n of ownerNames(basename(path))) {
      try { return { by: ownerUser(await readFile(join(dirname(path), n))), program }; }
      catch (e: any) { if (BUSY.has(e?.code)) return { by: '', program }; }
    }
  }
  return busy ? { by: '', program } : null;
}

// ── Чтение ──────────────────────────────────────────────────────────────────

async function fileStat(path: string): Promise<Stats> {
  const s = await stat(path);
  if (!s.isFile()) throw new DiskError(404, 'NOT_FILE', 'Это не файл');
  return s;
}

export async function readDisk(path: string): Promise<Buffer> {
  try {
    const s = await fileStat(path);
    if (s.size > MAX_BYTES) throw new DiskError(413, 'TOO_LARGE', `Файл слишком большой для редактора: ${Math.round(s.size / 1048576)} МБ, предел ${MAX_BYTES / 1048576} МБ`);
    return await readFile(path);
  } catch (e) { throw diskFailure(e); }
}

/** Хеш без лишнего чтения: содержимое перечитывается, только когда файл изменился */
const seen = new Map<string, { mtime: number; size: number; sha: string }>();
function remember(path: string, s: Stats, sha: string) {
  if (seen.size > 500) seen.clear();
  seen.set(path, { mtime: s.mtimeMs, size: s.size, sha });
}
export async function shaOf(path: string): Promise<{ sha256: string; size: number }> {
  try {
    const s = await fileStat(path);
    const known = seen.get(path);
    // Свежезаписанный файл мог измениться дважды за один такт часов диска
    if (known && known.mtime === s.mtimeMs && known.size === s.size && Date.now() - s.mtimeMs > 2500) return { sha256: known.sha, size: s.size };
    const sha = sha256(await readDisk(path));
    remember(path, s, sha);
    return { sha256: sha, size: s.size };
  } catch (e) { throw diskFailure(e); }
}

/**
 * Опознаватель файла для «кто его сейчас правит». В сетевой папке у каждого
 * компьютера своя буква диска, а номер файла на сервере один.
 */
export async function roomKey(path: string, network: boolean): Promise<string> {
  const s = await stat(path, { bigint: true });
  const id = network ? `${s.ino}:${s.birthtimeMs}:${basename(path).toLowerCase()}` : `${hostname()}:${keyOf(path)}`;
  return `disk-${createHash('sha1').update(id).digest('hex')}`;
}

// ── Прежние версии ──────────────────────────────────────────────────────────

export interface DiskVersion { id: string; at: number; size: number }
const VERSION_ID = /^(\d{13})-([0-9a-f]{12})$/;

export async function versionsOf(path: string): Promise<DiskVersion[]> {
  const dir = home('history', keyOf(path));
  const out: DiskVersion[] = [];
  for (const n of await readdir(dir).catch(() => [] as string[])) {
    const m = VERSION_ID.exec(n);
    if (m) out.push({ id: n, at: Number(m[1]), size: (await stat(join(dir, n)).catch(() => null))?.size ?? 0 });
  }
  return out.sort((a, b) => b.at - a.at);
}
export async function versionBytes(path: string, id: string): Promise<Buffer> {
  if (!VERSION_ID.test(id)) throw new DiskError(404, 'NOT_FOUND', 'Прежней версии нет');
  return readFile(join(home('history', keyOf(path)), id)).catch(() => { throw new DiskError(404, 'NOT_FOUND', 'Прежней версии нет'); });
}
async function keepVersion(path: string, before: Buffer, auto: boolean): Promise<void> {
  if (!before.length) return;
  const dir = home('history', keyOf(path));
  await mkdir(dir, { recursive: true });
  const have = await versionsOf(path);
  // Автосохранение пишет часто: одна версия на десять минут правки
  if (auto && have[0] && Date.now() - have[0].at < AUTOSAVE_VERSION_MS) return;
  const tail = sha256(before).slice(0, 12);
  if (have[0]?.id.endsWith(tail)) return;
  await writeFile(join(dir, `${Date.now()}-${tail}`), before);
  let bytes = before.length;
  for (const [i, v] of have.entries()) {
    bytes += v.size;
    if (i + 1 >= KEEP_VERSIONS || bytes > KEEP_VERSIONS_BYTES) await rm(join(dir, v.id), { force: true });
  }
}

// ── Правки, которые не удалось записать ─────────────────────────────────────

/** owner — окно, чьи это правки: его удачная запись их снимает, чужая не трогает */
export interface Rescue { at: number; size: number; sha256: string; why: string; owner: string }
const rescuePath = (path: string) => home('rescue', keyOf(path));

export async function putRescue(path: string, bytes: Buffer, why: string, owner = ''): Promise<void> {
  await mkdir(home('rescue'), { recursive: true });
  // Чужие отложенные правки новыми не затираются: они уходят в прежние версии
  const other = await rescueOf(path);
  if (other && (!owner || other.owner !== owner) && other.sha256 !== sha256(bytes)) await keepVersion(path, await rescueBytes(path), false).catch(() => undefined);
  const p = rescuePath(path);
  const tmp = `${p}.${randomUUID()}`;
  await writeFile(tmp, bytes);
  await rename(tmp, `${p}.bin`);
  await writeFile(`${p}.json`, JSON.stringify({ path, at: Date.now(), size: bytes.length, sha256: sha256(bytes), why, owner }));
}
export async function rescueOf(path: string): Promise<Rescue | null> {
  try { const m = JSON.parse(await readFile(`${rescuePath(path)}.json`, 'utf8')); await stat(`${rescuePath(path)}.bin`); return { at: m.at, size: m.size, sha256: m.sha256, why: String(m.why || ''), owner: String(m.owner || '') }; }
  catch { return null; }
}
export async function rescueBytes(path: string): Promise<Buffer> {
  return readFile(`${rescuePath(path)}.bin`).catch(() => { throw new DiskError(404, 'NOT_FOUND', 'Сохранённых правок нет'); });
}
export async function dropRescue(path: string): Promise<void> {
  await Promise.all(['.json', '.bin'].map((x) => rm(rescuePath(path) + x, { force: true })));
}

/** Записано — отложенное этим же окном больше не нужно */
async function settleRescue(path: string, sha: string, owner: string): Promise<void> {
  const r = await rescueOf(path);
  if (r && (r.sha256 === sha || (owner && r.owner === owner))) await dropRescue(path);
}

// ── Запись ──────────────────────────────────────────────────────────────────

const chains = new Map<string, Promise<unknown>>();
/** Записи в один файл идут по очереди */
export function inTurn<T>(path: string, fn: () => Promise<T>): Promise<T> {
  const k = keyOf(path);
  const next = (chains.get(k) || Promise.resolve()).catch(() => undefined).then(fn);
  chains.set(k, next);
  next.then(() => undefined, () => undefined).then(() => { if (chains.get(k) === next) chains.delete(k); });
  return next;
}

async function overwrite(path: string, bytes: Buffer): Promise<void> {
  const h = await open(path, 'r+');
  try {
    let at = 0;
    while (at < bytes.length) at += (await h.write(bytes, at, Math.min(bytes.length - at, 4 << 20), at)).bytesWritten;
    await h.truncate(bytes.length);
    // Сетевые папки не все умеют сбрасывать буфер: это не повод считать запись неудачной
    await h.sync().catch(() => undefined);
  } finally { await h.close(); }
}

// Описание уходит первым: без него остатки ничего не значат
async function dropJournal(at: string): Promise<void> {
  for (const x of ['.json', '.bin', '.old']) await rm(at + x, { force: true }).catch(() => undefined);
}

/** Записать поверх, имея под рукой и новое, и старое содержимое */
async function safeOverwrite(path: string, bytes: Buffer, before: Buffer): Promise<void> {
  const dir = home('journal');
  await mkdir(dir, { recursive: true });
  const at = join(dir, randomUUID());
  await writeFile(`${at}.bin`, bytes, { flush: true } as any);
  await writeFile(`${at}.old`, before, { flush: true } as any);
  await writeFile(`${at}.json`, JSON.stringify({ path, before: sha256(before), after: sha256(bytes) }), { flush: true } as any);
  let settled = false;
  try {
    try { await overwrite(path, bytes); settled = true; }
    catch (e) {
      // Кончилось место или пропала сеть посередине: вернуть файл как был
      const now = await readFile(path).catch(() => null);
      if (now && now.equals(before)) settled = true;
      else { try { await overwrite(path, before); settled = true; } catch { /* доведёт recoverJournal */ } }
      throw e;
    }
  } finally {
    if (settled) await dropJournal(at);
  }
}

/** Незаконченные записи прошлого запуска: довести или отложить как правки */
export async function recoverJournal(): Promise<number> {
  const dir = home('journal');
  let done = 0;
  const all = await readdir(dir).catch(() => [] as string[]);
  for (const n of all) {
    // Программа закрылась, пока журнал только готовился: сам файл ещё не тронут
    if (!n.endsWith('.json')) { if (!all.includes(n.replace(/\.(bin|old)$/, '.json'))) await rm(join(dir, n), { force: true }).catch(() => undefined); continue; }
    const at = join(dir, n.slice(0, -5));
    try {
      const m = JSON.parse(await readFile(`${at}.json`, 'utf8'));
      const bytes = await readFile(`${at}.bin`);
      if (sha256(bytes) === m.after) {
        await inTurn(m.path, async () => {
          const now = await readFile(m.path); // недоступен — подождёт следующего запуска
          const is = sha256(now);
          if (is === m.after) { /* успело записаться */ }
          else if (is !== m.before && tornBetween(now, await readFile(`${at}.old`), bytes)) { await overwrite(m.path, bytes); done++; }
          else await putRescue(m.path, bytes, 'Программа закрылась во время сохранения');
        });
      }
      await dropJournal(at);
    } catch (e: any) {
      if (e instanceof SyntaxError) await dropJournal(at);
    }
  }
  return done;
}

export interface SaveResult { sha256: string; size: number; unchanged?: boolean }

export function saveDisk(path: string, bytes: Buffer, baseSha: string, opts: { auto?: boolean; platform?: string; owner?: string } = {}): Promise<SaveResult> {
  return inTurn(path, async () => {
    try {
      if (!bytes.length && kindOf(path) !== 'text') throw new DiskError(400, 'EMPTY', 'Редактор вернул пустой файл. Запись остановлена, прежнее содержимое на месте');
      if (damageOf(path, bytes)) throw new DiskError(400, 'BAD_RESULT', 'Редактор вернул неполный файл. Запись остановлена, прежнее содержимое на месте');
      const before = await readDisk(path);
      const was = sha256(before);
      const next = sha256(bytes);
      if (next === was) { await settleRescue(path, next, opts.owner || ''); return { sha256: next, size: bytes.length, unchanged: true }; }
      if (!baseSha || baseSha !== was) throw new DiskError(409, 'CHANGED', 'Файл изменили в другом месте, пока он был открыт здесь', { currentSha256: was });
      const lock = await outsideLock(path, opts);
      if (lock) throw new DiskError(423, 'BUSY', busyText(lock), { lock });
      await keepVersion(path, before, opts.auto === true).catch(() => undefined);
      await safeOverwrite(path, bytes, before);
      const s = await stat(path);
      remember(path, s, next);
      await settleRescue(path, next, opts.owner || '');
      return { sha256: next, size: bytes.length };
    } catch (e) { throw diskFailure(e); }
  });
}
export const busyText = (l: OutsideLock) => `Файл открыт в ${l.program}${l.by ? ` (${l.by})` : ''}`;

// ── Создание ────────────────────────────────────────────────────────────────

const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i;
/** Имя, которое примет Windows */
export function cleanName(name: string, fallback: string): string {
  let s = String(name || '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/[. ]+$/, '').trim();
  if (!s || !s.slice(0, s.length - extname(s).length).trim()) s = fallback;
  if (RESERVED.test(s)) s = `_${s}`;
  const ext = extname(s);
  return s.slice(0, s.length - ext.length).slice(0, 180 - ext.length) + ext;
}

/** Создать новый файл. Занятое имя становится «Имя (2)», чужое не затирается никогда */
export async function createDisk(dir: string, wanted: string, bytes: Buffer): Promise<{ path: string; name: string; sha256: string; size: number }> {
  const name = cleanName(wanted, 'Новый файл');
  const ext = extname(name);
  const base = name.slice(0, name.length - ext.length);
  try {
    if (!(await stat(dir)).isDirectory()) throw new DiskError(404, 'NOT_FOLDER', 'Папки на месте нет');
    for (let n = 1; n < 1000; n++) {
      const now = n === 1 ? name : `${base} (${n})${ext}`;
      const path = join(dir, now);
      let h;
      try { h = await open(path, 'wx'); }
      catch (e: any) {
        if (e?.code === 'EEXIST' || e?.code === 'EISDIR') continue;
        // Windows отвечает «нет прав» и на имя, занятое папкой
        if (e?.code === 'EPERM' && await stat(path).then(() => true, () => false)) continue;
        throw e;
      }
      try { await h.writeFile(bytes); await h.sync().catch(() => undefined); }
      catch (e) { await h.close().catch(() => undefined); await rm(path, { force: true }).catch(() => undefined); throw e; }
      await h.close();
      return { path, name: now, sha256: sha256(bytes), size: bytes.length };
    }
    throw new DiskError(409, 'NAME', 'Не нашлось свободного имени');
  } catch (e) { throw diskFailure(e); }
}

// ── Уборка ──────────────────────────────────────────────────────────────────

/** При запуске: довести прерванные записи, убрать рабочие копии прошлого запуска и старые версии */
export async function startDiskOffice(): Promise<void> {
  await recoverJournal();
  // Рабочие копии помечены номером процесса: чужой живой сервер свои не теряет
  for (const n of await readdir(workDir()).catch(() => [] as string[])) {
    const pid = Number(n.split('-')[0]);
    let alive = false;
    if (pid && pid !== process.pid) { try { process.kill(pid, 0); alive = true; } catch (e: any) { alive = e?.code === 'EPERM'; } }
    if (!alive && pid !== process.pid) await rm(join(workDir(), n), { recursive: true, force: true }).catch(() => undefined);
  }
  const old = Date.now() - VERSION_DAYS * 86_400_000;
  for (const d of await readdir(home('history')).catch(() => [] as string[])) {
    const dir = home('history', d);
    for (const v of await readdir(dir).catch(() => [] as string[])) if (Number(VERSION_ID.exec(v)?.[1] || 0) < old) await rm(join(dir, v), { force: true }).catch(() => undefined);
    if (!(await readdir(dir).catch(() => ['?'])).length) await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

export async function snapshotFile(from: string, to: string): Promise<void> { await copyFile(from, to); }
