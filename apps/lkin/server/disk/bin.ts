/** Корзина: в Windows — настоящая, вне Windows (проверки) — папка с описью. */
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { WindowsRecycleBin } from '../../filesystem/contracts.js';
import { DiskError } from './errors.js';
import { renameSafely, type Bin } from './change.js';
import { isNetworkPath, rootById } from './places.js';
import { shell, shellHost } from './shell.js';

/** Отказ одного объекта не мешает остальным: каждый назван отдельно */
export interface BinOutcome { done: number; failed: { id: string; name: string; code: string; message: string }[] }
export interface DiskBin extends Bin {
  list: (owner: number) => Promise<WindowsRecycleBin>;
  bringBack: (owner: number, ids: string[]) => Promise<BinOutcome>;
  purge: (owner: number, ids: string[]) => Promise<BinOutcome>;
  empty: () => Promise<void>;
}

const windowsBin: DiskBin = {
  trash: async (filename) => { await shellHost.call('trash', { path: filename }, 10 * 60_000); },
  restore: (filename, after) => shell.restoreFromTrash({ path: filename, deletedAfter: after, size: null, name: path.basename(filename) }),
  list: (owner) => shell.recycleBin(owner),
  bringBack: (owner, ids) => shell.recycleBinRestore(owner, ids),
  purge: (owner, ids) => shell.recycleBinPurge(owner, ids),
  empty: async () => { await shell.recycleBinEmpty(); },
};

interface Row { id: string; from: string; at: number; directory: boolean; size: number }
const folder = () => process.env.LKIN_TEST_BIN_DIR || path.join(os.tmpdir(), 'lkin-test-bin');
const rows = async (): Promise<Row[]> => { try { return JSON.parse(await fs.readFile(path.join(folder(), 'index.json'), 'utf8')); } catch { return []; } };
const save = async (list: Row[]) => { await fs.mkdir(folder(), { recursive: true }); await fs.writeFile(path.join(folder(), 'index.json'), JSON.stringify(list)); };
const back = async (row: Row) => {
  if (await fs.lstat(row.from).then(() => true, () => false)) throw new DiskError('EEXIST', `На прежнем месте уже есть «${path.basename(row.from)}». Переименуйте его и повторите.`);
  await fs.mkdir(path.dirname(row.from), { recursive: true });
  await renameSafely(path.join(folder(), row.id), row.from);
  await save((await rows()).filter((x) => x.id !== row.id));
};
const each = async (ids: string[], work: (row: Row) => Promise<void>): Promise<BinOutcome> => {
  const out: BinOutcome = { done: 0, failed: [] };
  for (const [index, row] of (await pick(ids)).entries()) {
    try { await work(row); out.done++; }
    catch (error: any) { out.failed.push({ id: ids[index], name: path.basename(row.from), code: error?.code || 'EUNKNOWN', message: error?.message || 'Не вышло.' }); }
  }
  return out;
};
const pick = async (ids: string[]) => { const list = await rows(); return ids.map((id) => { const row = list.find((x) => x.id === id); if (!row) throw new DiskError('BIN_EXPIRED', 'Список корзины устарел. Обновите его.'); return row; }); };
const testBin: DiskBin = {
  trash: async (filename) => {
    // Пробный диск N — сетевой: у настоящих сетевых папок корзины нет
    const net = await rootById('drive-n').then((root) => root.path, () => '');
    if (net && filename.startsWith(net + path.sep) || await isNetworkPath(filename)) throw new DiskError('NATIVE_NO_RECYCLE_BIN', NO_BIN);
    const stat = await fs.lstat(filename), row = { id: randomUUID(), from: filename, at: Date.now(), directory: stat.isDirectory(), size: stat.size };
    await fs.mkdir(folder(), { recursive: true });
    await fs.rename(filename, path.join(folder(), row.id));
    await save([...await rows(), row]);
  },
  restore: async (filename, after) => {
    const row = (await rows()).filter((x) => x.from === filename && x.at >= after).sort((a, b) => a.at - b.at)[0];
    if (!row) throw new DiskError('ENOENT', 'В корзине этого объекта уже нет.');
    await back(row);
  },
  list: async () => ({ supported: true, items: (await rows()).map((x) => ({ id: x.id, name: path.basename(x.from), location: path.dirname(x.from), deletedAt: new Date(x.at).toISOString(), size: x.directory ? null : x.size, kind: x.directory ? 'directory' as const : 'file' as const })) }),
  bringBack: (_owner, ids) => each(ids, back),
  purge: (_owner, ids) => each(ids, async (row) => { await fs.rm(path.join(folder(), row.id), { recursive: true, force: true }); await save((await rows()).filter((x) => x.id !== row.id)); }),
  empty: async () => { await fs.rm(folder(), { recursive: true, force: true }); },
};
export const NO_BIN = 'Для этого места у Windows нет корзины. Удалить можно только навсегда.';
export const diskBin: DiskBin = process.platform === 'win32' ? windowsBin : testBin;
