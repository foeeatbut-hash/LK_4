import { isDiskRoot, type WindowsFileRef } from '../../lib/windowsFiles';

/** Ctrl всегда копирует, Shift всегда переносит. */
export interface DropKeys { copy: boolean; move: boolean }

/** Диск или сетевой ресурс, на котором лежит путь: «c:», «\\\\сервер\\папка». */
export function volumeOf(path: string): string {
  const share = /^\\\\[^\\]+\\[^\\]+/u.exec(path);
  return (share?.[0] ?? /^[a-z]:/iu.exec(path)?.[0] ?? '').toLowerCase();
}

/**
 * Перенос или копия — как в Windows: внутри одного диска перетаскивание переносит,
 * между дисками и между компьютером и папками программы — копирует.
 * «Рабочий стол» и «Документы» — разные места, но чаще всего один диск, поэтому нужны настоящие пути.
 */
export function clipboardAction(ref: WindowsFileRef, parent: WindowsFileRef, keys: DropKeys, paths?: [string, string]): 'copy' | 'move' {
  if (keys.copy) return 'copy';
  if (keys.move || ref.rootId === parent.rootId) return 'move';
  return paths && volumeOf(paths[0]) && volumeOf(paths[0]) === volumeOf(paths[1]) ? 'move' : 'copy';
}
/** Одним местом ответ не решить: нужны пути */
export const needsPaths = (ref: WindowsFileRef, parent: WindowsFileRef, keys: DropKeys): boolean =>
  !keys.copy && !keys.move && ref.rootId !== parent.rootId && isDiskRoot(ref.rootId) && isDiskRoot(parent.rootId);
