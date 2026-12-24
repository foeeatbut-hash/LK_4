/**
 * Версии в общей базе. Новых таблиц нет: описание — строка AppUpdate, архивы — куски в
 * AppUpdateChunk (в поле version — хеш части), указатель и состояние ПК — AppSetting.
 *
 * Состояние `lkin` в AppUpdate отличает эти строки от выпусков старого Flux (файл exe):
 * прежние программы на той же базе их не предлагают.
 */
import crypto from 'node:crypto';
import { chunkSizeFor, CHUNK_MAX } from '../limits.js';
import { getDialect } from '../ddl.js';
import { HEAD_ID, KEY_ID, LIST_INDEX, LOCK_ID, PC_PREFIX, ReleaseError, type LayerRef, type Signed } from './types.js';

export type Db = any;
const STATE = 'lkin';
const layerKey = (sha: string) => `layer:${sha}`;
export const sha256 = (data: Buffer) => crypto.createHash('sha256').update(data).digest('hex');

/**
 * Повтор при обрыве связи: от секунды до полуминуты между попытками. Ошибки, которые повтор
 * не исправит (нет прав, нет таблицы), выходят сразу.
 */
export async function retrying<T>(work: () => Promise<T>, attempts = 6): Promise<T> {
  for (let i = 1; ; i++) {
    try { return await work(); }
    catch (e: any) {
      const text = `${e?.code || ''} ${e?.message || ''} ${e?.cause?.message || ''} ${e?.meta?.driverAdapterError?.message || ''}`;
      if (i >= attempts || (e instanceof ReleaseError && !e.retry) || /P2002|P2021|P2022|denied|doesn't exist|syntax/i.test(text)) throw e;
      await new Promise((r) => setTimeout(r, Math.min(30000, 1000 * 2 ** (i - 1))));
    }
  }
}

async function readSetting(db: Db, id: string): Promise<string | null> {
  return (await db.appSetting.findUnique({ where: { id }, select: { value: true } }))?.value ?? null;
}
/** Номер строки задан нами: ключ (key, userId = NULL) в MySQL повторы не запрещает, а первичный — да. */
async function writeSetting(db: Db, id: string, value: string): Promise<void> {
  await db.appSetting.upsert({ where: { id }, create: { id, key: id, userId: null, value }, update: { value } });
}

const parseSigned = (raw: string | null): Signed | null => {
  if (!raw) return null;
  try { const s = JSON.parse(raw); return typeof s.payload === 'string' && typeof s.signature === 'string' ? s : null; } catch { return null; }
};
export const readHead = async (db: Db): Promise<{ raw: string | null; signed: Signed | null }> => {
  const raw = await readSetting(db, HEAD_ID);
  return { raw, signed: parseSigned(raw) };
};
/** Заменить указатель, только если его никто не сменил с тех пор, как мы его прочитали. */
export async function swapHead(db: Db, before: string | null, next: Signed): Promise<boolean> {
  const value = JSON.stringify(next);
  if (before === null) {
    try { await db.appSetting.create({ data: { id: HEAD_ID, key: HEAD_ID, userId: null, value } }); return true; }
    catch (e: any) { if (e?.code === 'P2002') return false; throw e; }
  }
  return (await db.appSetting.updateMany({ where: { id: HEAD_ID, value: before }, data: { value } })).count === 1;
}

export const readPublicKey = (db: Db) => readSetting(db, KEY_ID);
export const writePublicKey = (db: Db, key: string) => writeSetting(db, KEY_ID, key);

export interface ReleaseRow { id: string; version: string; createdAt: Date; fileUrl: string; signature: string }
const rowFields = { id: true, version: true, createdAt: true, fileUrl: true, signature: true };
export const listReleases = (db: Db): Promise<ReleaseRow[]> =>
  db.appUpdate.findMany({ where: { state: STATE }, select: rowFields, orderBy: { createdAt: 'desc' }, take: 50 });
export const readRelease = (db: Db, id: string): Promise<ReleaseRow | null> =>
  db.appUpdate.findFirst({ where: { id, state: STATE }, select: rowFields });
export async function writeRelease(db: Db, id: string, build: number, signed: Signed, changelog: string, size: number): Promise<void> {
  await db.appUpdate.create({ data: {
    id, version: `lkin-${build}`, changelog, fileUrl: signed.payload, signature: signed.signature, state: STATE,
    generation: id, size: Math.min(size, 0x7fffffff), sha256: sha256(Buffer.from(signed.payload)), chunkCount: 0,
  } });
}
export const deleteRelease = (db: Db, id: string) => db.appUpdate.deleteMany({ where: { id, state: STATE } });

export async function chunkSize(db: Db): Promise<number> {
  if (getDialect() !== 'mysql') return CHUNK_MAX;
  const rows: any = await db.$queryRawUnsafe('SELECT @@max_allowed_packet AS n');
  return chunkSizeFor(Number(rows?.[0]?.n || 0));
}

const chunkWhere = (sha: string, idx: number) => ({ version_idx: { version: layerKey(sha), idx } });
export async function readChunk(db: Db, sha: string, idx: number): Promise<Buffer | null> {
  const row = await db.appUpdateChunk.findUnique({ where: chunkWhere(sha, idx), select: { data: true } });
  return row ? Buffer.from(row.data) : null;
}
export async function writeChunk(db: Db, sha: string, idx: number, data: Buffer): Promise<void> {
  // Ответ мог потеряться при обрыве уже после записи: повтор той же записи — не ошибка
  await db.appUpdateChunk.upsert({ where: chunkWhere(sha, idx), create: { version: layerKey(sha), idx, data }, update: { data } });
}
/**
 * Хеши кусков, которые уже лежат в базе, считает сама база: чтобы продолжить прерванную
 * выкладку, не нужно качать всё обратно.
 */
export async function storedHashes(db: Db, sha: string): Promise<Map<number, string>> {
  const out = new Map<number, string>();
  if (getDialect() === 'mysql') {
    const rows: any[] = await db.$queryRawUnsafe('SELECT `idx` AS n, LOWER(SHA2(`data`, 256)) AS h FROM `AppUpdateChunk` WHERE `version` = ?', layerKey(sha));
    for (const r of rows) out.set(Number(r.n), Buffer.isBuffer(r.h) ? r.h.toString() : String(r.h));
    return out;
  }
  const rows: { idx: number }[] = await db.appUpdateChunk.findMany({ where: { version: layerKey(sha) }, select: { idx: true } });
  for (const { idx } of rows) { const data = await readChunk(db, sha, idx); if (data) out.set(idx, sha256(data)); }
  return out;
}
/** Список хешей кусков: по 32 байта на кусок, одной строкой рядом с ними. */
export async function readChunkList(db: Db, layer: LayerRef): Promise<string[]> {
  const raw = await readChunk(db, layer.sha, LIST_INDEX);
  if (!raw || raw.length !== layer.chunks * 32 || sha256(raw) !== layer.list) throw new ReleaseError('Файлы версии в базе повреждены или выложены не до конца. Попросите администратора выложить версию ещё раз.', 'damaged');
  return Array.from({ length: layer.chunks }, (_, i) => raw.subarray(i * 32, i * 32 + 32).toString('hex'));
}
export async function dropUnusedLayers(db: Db, keep: Set<string>): Promise<number> {
  const rows: { version: string }[] = await db.appUpdateChunk.findMany({ where: { version: { startsWith: 'layer:' } }, distinct: ['version'], select: { version: true } });
  let dropped = 0;
  for (const { version } of rows) if (!keep.has(version.slice(6))) { await db.appUpdateChunk.deleteMany({ where: { version } }); dropped++; }
  return dropped;
}

/**
 * Замок выкладки: вторая выкладка с другого компьютера убрала бы «лишние» куски первой.
 * Замок живёт две минуты без отметки: выключенный компьютер не запирает выкладку навсегда.
 */
const LOCK_MS = 2 * 60 * 1000;
export async function takeLock(db: Db, who: string): Promise<{ beat: () => Promise<void>; free: () => Promise<void> }> {
  const token = crypto.randomUUID();
  let mine = JSON.stringify({ token, who, at: Date.now() });
  const busy = (raw: string) => { try { const l = JSON.parse(raw); return Date.now() - Number(l.at) < LOCK_MS ? String(l.who || 'другой администратор') : ''; } catch { return ''; } };
  const now = await readSetting(db, LOCK_ID);
  const holder = now ? busy(now) : '';
  let got = false;
  if (holder) throw new ReleaseError(`Сейчас версию выкладывает ${holder}. Дождитесь конца.`, 'locked');
  if (now === null) {
    try { await db.appSetting.create({ data: { id: LOCK_ID, key: LOCK_ID, userId: null, value: mine } }); got = true; }
    catch (e: any) { if (e?.code !== 'P2002') throw e; }
  } else got = (await db.appSetting.updateMany({ where: { id: LOCK_ID, value: now }, data: { value: mine } })).count === 1;
  if (!got) throw new ReleaseError('Версию в эту минуту начал выкладывать другой администратор.', 'locked');
  return {
    beat: async () => {
      const next = JSON.stringify({ token, who, at: Date.now() });
      if ((await db.appSetting.updateMany({ where: { id: LOCK_ID, value: mine }, data: { value: next } })).count !== 1) throw new ReleaseError('Выкладку перехватил другой компьютер: связь пропадала дольше двух минут. Начните заново.', 'locked');
      mine = next;
    },
    free: async () => { await db.appSetting.deleteMany({ where: { id: LOCK_ID, value: mine } }); },
  };
}

/** Строка о рабочем месте: какая версия стоит и что с обновлением. */
export interface PcReport { name: string; user: string; build: number; version: string; phase: string; error: string; at: string }
export const reportPc = (db: Db, id: string, report: PcReport) => writeSetting(db, PC_PREFIX + id, JSON.stringify(report));
export async function listPcs(db: Db): Promise<(PcReport & { id: string })[]> {
  const rows: { id: string; value: string }[] = await db.appSetting.findMany({ where: { id: { startsWith: PC_PREFIX } }, select: { id: true, value: true }, take: 1000 });
  return rows.flatMap((r) => { try { return [{ ...JSON.parse(r.value), id: r.id.slice(PC_PREFIX.length) }]; } catch { return []; } })
    .sort((a, b) => String(a.name).localeCompare(String(b.name), 'ru'));
}
