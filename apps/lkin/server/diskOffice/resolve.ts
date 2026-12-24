/**
 * Настоящий путь файла по его адресу { rootId, relativePath }.
 *
 * Корни (рабочий стол, документы, диски, сетевые папки) принадлежат Проводнику:
 * его server/disk/resolve.ts подключается вызовом useDiskResolver. До него
 * работает простая замена: папки человека в его профиле Windows.
 *
 * Правило одно для обоих: за корень выйти нельзя, даже через «..» и ссылки.
 */
import { homedir } from 'node:os';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { access, constants, realpath, stat } from 'node:fs/promises';
import type { WindowsFileRef } from '../../filesystem/contracts';

export interface DiskPlace { absolutePath: string; name: string; writable: boolean; reason: string; network?: boolean }
export type DiskResolver = (ref: WindowsFileRef) => Promise<DiskPlace>;

export class DiskError extends Error {
  constructor(public status: number, public code: string, message: string, public extra: Record<string, unknown> = {}) { super(message); }
}

function roots(): Record<string, string> {
  // LKIN_DISK_ROOTS — только для проверок: свои корни вместо папок человека
  if (process.env.LKIN_DISK_ROOTS) { try { return JSON.parse(process.env.LKIN_DISK_ROOTS); } catch { return {}; } }
  const home = homedir();
  return { desktop: join(home, 'Desktop'), documents: join(home, 'Documents'), downloads: join(home, 'Downloads') };
}

const inside = (root: string, path: string): boolean => {
  const r = relative(root, path);
  return !r || (r !== '..' && !r.startsWith(`..${sep}`) && !isAbsolute(r));
};

const homeResolver: DiskResolver = async (ref) => {
  const root = roots()[String(ref?.rootId || '')];
  if (!root) throw new DiskError(404, 'NO_ROOT', 'Эта папка сейчас недоступна');
  const path = resolve(root, String(ref.relativePath || '').replace(/[\\/]+/g, sep));
  if (!inside(root, path)) throw new DiskError(404, 'NOT_FOUND', 'Файл не найден');
  // Ссылка внутри папки не должна уводить наружу. Самого файла может ещё не быть
  const [realRoot, real] = await Promise.all([realpath(root).catch(() => root), realpath(path).catch(() => '')]);
  if (real && !inside(realRoot, real)) throw new DiskError(404, 'NOT_FOUND', 'Файл не найден');
  let writable = true;
  try { await stat(path); await access(path, constants.W_OK); }
  catch (e: any) { if (e?.code !== 'ENOENT') writable = false; }
  return {
    absolutePath: path, name: path.split(sep).pop() || '', writable,
    reason: writable ? '' : 'Файл только для чтения', network: path.startsWith('\\\\'),
  };
};

let current: DiskResolver = homeResolver;
export function useDiskResolver(fn: DiskResolver): void { current = fn; }
export const resolveDisk: DiskResolver = (ref) => {
  if (!ref || typeof ref.rootId !== 'string' || typeof ref.relativePath !== 'string' || ref.relativePath.includes('\u0000')) {
    throw new DiskError(400, 'BAD_REF', 'Не указан файл');
  }
  return current(ref);
};
