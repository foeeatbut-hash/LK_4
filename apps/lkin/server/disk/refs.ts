/** Чьё это место: этого компьютера или базы. Без обращений к диску — нужно и таблице прав. */
import type { WindowsFileRef } from '../../filesystem/contracts.js';

/** Места в MySQL начинаются на `srv-`, всё остальное — файлы этого компьютера. */
export const isDiskRoot = (rootId: unknown): boolean => typeof rootId === 'string' && !!rootId && !rootId.startsWith('srv-');
export const isDiskRef = (ref: unknown): ref is WindowsFileRef => isDiskRoot((ref as WindowsFileRef | null)?.rootId);

const DISK_TEXT = /^\s*"?(file:\/+)?([a-z]:([\\/]|\s*"?$)|\\\\|%[^%]+%)/iu;
/** Действия без адреса, которые всегда относятся к этому компьютеру */
const LOCAL_ONLY = new Set(['volumes', 'quickAccess', 'quickAccessPin', 'cloudRoots', 'addRoot', 'forgetRoot', 'openRecycleBin', 'shellMenuInvoke', 'shellMenuClose', 'placeIcon', 'deskPlaces', 'undoTrash', 'undoReplace']);
const refsOf = (request: any): unknown[] => [request?.ref, request?.parent, ...(Array.isArray(request?.refs) ? request.refs : [])].filter(Boolean);

/** Запрос касается файлов этого компьютера. */
export function involvesDisk(request: any): boolean {
  if (LOCAL_ONLY.has(request?.action)) return true;
  if (request?.action === 'resolveAddress') return DISK_TEXT.test(String(request.text || ''));
  return refsOf(request).some(isDiskRef);
}
/** Запрос касается файлов программы: тогда нужны её права. */
export const involvesServer = (request: any): boolean => refsOf(request).some((ref) => !isDiskRef(ref)) || !involvesDisk(request);
