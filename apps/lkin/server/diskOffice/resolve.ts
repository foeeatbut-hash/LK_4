/**
 * Настоящий путь файла по его адресу { rootId, relativePath } — для Офиса.
 *
 * Места компьютера (стол, документы, диски, сеть) знает Проводник
 * (server/disk). Здесь его ответ только переводится в вид, нужный редакторам:
 * отказ получает номер ответа, а про сетевой файл сказано отдельно.
 */
import type { WindowsFileRef } from '../../filesystem/contracts';
import { DiskError as PlaceError } from '../disk/errors.js';
import { isDiskRef, locateRef, resolveDiskRef } from '../disk/resolve.js';

export interface DiskPlace {
  absolutePath: string; name: string; writable: boolean; reason: string; network: boolean;
  /** Файл живёт не на диске, а в базе: на диске его рабочая копия (шаблоны бланков, server/blank/place.ts) */
  keeper?: { room: string; save: (bytes: Buffer, baseSha: string) => Promise<void> };
}
/** Чужой раздел со своими файлами: корень адреса → как найти место. Человек нужен, чтобы проверить его права */
type Keeper = (ref: WindowsFileRef, user: any) => Promise<DiskPlace>;
const keepers = new Map<string, Keeper>();
export const keepFiles = (rootId: string, find: Keeper): void => { keepers.set(rootId, find); };
export const isKept = (ref: WindowsFileRef): boolean => keepers.has(ref?.rootId);

export class DiskError extends Error {
  constructor(public status: number, public code: string, message: string, public extra: Record<string, unknown> = {}) { super(message); }
}

const STATUS: Record<string, number> = { ENOENT: 404, NOT_WINDOWS: 404, EACCES: 403, EPERM: 403, ENETUNREACH: 503, EHOSTUNREACH: 503, EBUSY: 423, EINVAL: 400 };
/** Отказы, на которые окно отвечает «файла сейчас нет», а не ошибкой */
const OURS: Record<string, string> = { ENOENT: 'NO_ROOT', NOT_WINDOWS: 'NO_ROOT', ENETUNREACH: 'UNREACHABLE', EHOSTUNREACH: 'UNREACHABLE' };

export async function resolveDisk(ref: WindowsFileRef, user?: any): Promise<DiskPlace> {
  const keeper = ref && keepers.get(ref.rootId);
  if (keeper) return keeper(ref, user);
  if (!isDiskRef(ref) || typeof ref.relativePath !== 'string') throw new DiskError(400, 'BAD_REF', 'Не указан файл');
  try {
    const [place, at] = await Promise.all([resolveDiskRef(ref), locateRef(ref)]);
    return {
      absolutePath: place.absolutePath, name: place.name, network: at.root.network,
      // Файла ещё нет — это не запрет: его как раз собираются создать или вернуть на место
      writable: place.writable || !place.exists, reason: place.exists ? place.reason : '',
    };
  } catch (e) {
    if (e instanceof PlaceError) throw new DiskError(STATUS[e.code] || 400, OURS[e.code] || e.code, e.message);
    throw e;
  }
}
