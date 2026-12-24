/**
 * Адрес файла компьютера ↔ путь Windows. Единственное место, где они переводятся.
 *
 * Окно знает только `{ rootId, relativePath }`; путь остаётся на сервере. Имена
 * звеньев проверены (names.ts), поэтому «..» или устройство вроде CON в путь не
 * попадут, и за место адрес не выпускает.
 */
import { constants, promises as fs } from 'node:fs';
import path from 'node:path';
import type { WindowsFileRef } from '../../filesystem/contracts.js';
import { DiskError, asDiskError } from './errors.js';
import { segments } from './names.js';
export { isDiskRef, isDiskRoot } from './refs.js';
import { requireReachable, rootById, type DiskRoot } from './places.js';

export interface Located { root: DiskRoot; relativePath: string; path: string; name: string }
export async function locateRef(ref: WindowsFileRef): Promise<Located> {
  const root = await rootById(ref?.rootId);
  const parts = segments(ref.relativePath);
  await requireReachable(root);
  return { root, relativePath: parts.join('/'), path: path.join(root.path, ...parts), name: parts[parts.length - 1] || root.name };
}

export interface ResolvedDiskRef {
  absolutePath: string; name: string; exists: boolean; directory: boolean;
  /** Можно ли писать. Права папки Windows называет только при самой записи, поэтому `true` — «отказа пока нет». */
  writable: boolean;
  /** Почему нельзя писать или открыть, словами для человека; пусто, если можно. */
  reason: string;
}

/** Для соседних программ (Офис, рабочий стол): где лежит файл и можно ли в него писать. Отказ — DiskError со словами. */
export async function resolveDiskRef(ref: WindowsFileRef): Promise<ResolvedDiskRef> {
  const at = await locateRef(ref);
  const base = { absolutePath: at.path, name: at.name };
  try {
    const stat = await fs.stat(at.path);
    const denied = await fs.access(at.path, constants.W_OK).then(() => false, () => true);
    const directory = stat.isDirectory();
    return { ...base, exists: true, directory, writable: !denied, reason: !denied ? '' : directory ? 'В эту папку нельзя записывать: Windows не даёт прав.' : 'Файл открыт только для чтения.' };
  } catch (cause: any) {
    if (cause?.code !== 'ENOENT') throw asDiskError(cause);
    return { ...base, exists: false, directory: false, writable: false, reason: 'Файл не найден: его могли перенести или удалить.' };
  }
}
