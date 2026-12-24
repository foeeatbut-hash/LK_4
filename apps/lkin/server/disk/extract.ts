/** «Извлечь всё»: архив раскрывается в новую папку рядом. Архив — чужие данные: имена проверяются до распаковки. */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { WindowsFileRef } from '../../filesystem/contracts.js';
import { listArchive, run7zBounded } from '../archive/engine.js';
import { checkArchiveLimits } from '../archive/safety.js';
import { diskBin } from './bin.js';
import { placeDisk } from './change.js';
import { DiskError } from './errors.js';
import { locateRef } from './resolve.js';

const LIMITS = { bytes: 8 * 1024 ** 3, entries: 50_000, timeoutMs: 30 * 60_000 };
export const ARCHIVE_NAME = /\.(zip|7z|rar|tar|gz|tgz|bz2|xz|cab|iso)$/iu;

export async function extractDisk(ref: WindowsFileRef, parent: WindowsFileRef, signal: AbortSignal): Promise<{ ref: WindowsFileRef; name: string }> {
  const at = await locateRef(ref);
  if (!ARCHIVE_NAME.test(at.name) || !(await fs.stat(at.path)).isFile()) throw new DiskError('EINVAL', 'Извлечь можно только архив.');
  try {
    const entries = await listArchive(at.path);
    if (entries.some((entry) => entry.encrypted)) throw new DiskError('EPASSWORD', 'Архив закрыт паролем. Откройте его в «Архиваторе».');
    checkArchiveLimits(entries, LIMITS.entries, LIMITS.bytes);
  } catch (cause: any) { throw cause instanceof DiskError ? cause : new DiskError('EARCHIVE', cause?.message || 'Архив не читается.'); }
  if (signal.aborted) throw new DiskError('ABORTED', 'Действие остановлено.');
  const name = at.name.replace(/(\.tar)?\.[^.]+$/iu, '') || 'Архив';
  // Пишем в соседнюю временную папку и ставим её на место одним переименованием: недораспакованного в списке не бывает
  const { ref: made } = await placeDisk(parent, name, 'free', diskBin, async (temp) => {
    await fs.mkdir(temp);
    try { await run7zBounded(['x', '-bd', '-y', `-o${temp}`, '--', at.path], temp, LIMITS); }
    catch (cause: any) { throw new DiskError('EARCHIVE', String(cause?.message || 'Архив не распаковался.').replace('512 МБ', '8 ГБ')); }
    if (signal.aborted) throw new DiskError('ABORTED', 'Действие остановлено.');
    return true;
  });
  return { ref: made, name: path.basename(at.name) };
}
