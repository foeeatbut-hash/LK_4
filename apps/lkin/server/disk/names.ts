/** Имена файлов по правилам Windows: что допустимо и какое имя свободно. */
import { DiskError } from './errors.js';

const MAX = 255;

export function validName(name: unknown): name is string {
  return typeof name === 'string' && !!name && name.length <= MAX && !/[<>:"/\\|?*\u0000-\u001f]/u.test(name)
    && !/[. ]$/u.test(name) && !/^(CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(?:\.|$)/iu.test(name);
}

export function checkName(raw: unknown): string {
  const name = typeof raw === 'string' ? raw.trim() : '';
  if (!name) throw new DiskError('EINVAL', 'Укажите имя.');
  if (name.length > MAX) throw new DiskError('EINVAL', 'Имя длиннее 255 знаков. Сократите его.');
  if (/[<>:"/\\|?*\u0000-\u001f]/u.test(name)) throw new DiskError('EINVAL', 'В имени нельзя использовать знаки \\ / : * ? " < > |');
  if (/[. ]$/u.test(name)) throw new DiskError('EINVAL', 'Имя не может заканчиваться точкой или пробелом.');
  if (!validName(name)) throw new DiskError('EINVAL', `Имя «${name}» занято самой Windows. Выберите другое.`);
  return name;
}

/** Звенья адреса внутри корня. «..» и пустые имена сюда не проходят, поэтому выйти за корень адресом нельзя. */
export function segments(relativePath: unknown): string[] {
  if (relativePath === '') return [];
  if (typeof relativePath !== 'string' || relativePath.length > 32_000) throw new DiskError('EINVAL', 'Адрес файла указан неверно.');
  const parts = relativePath.split('/');
  if (!parts.every(validName)) throw new DiskError('EINVAL', 'Адрес файла указан неверно.');
  return parts;
}

export const joinRel = (folder: string, name: string): string => folder ? `${folder}/${name}` : name;
export const parentRel = (relativePath: string): string => relativePath.split('/').slice(0, -1).join('/');
export const baseRel = (relativePath: string): string => relativePath.split('/').pop() || '';
export const nameKey = (name: string): string => name.normalize('NFC').toLocaleLowerCase('ru');

/** «Отчёт.docx» → «Отчёт (2).docx»; у папки точка в имени расширением не считается. */
export function* freeNames(name: string, directory: boolean): Generator<string> {
  const dot = directory ? -1 : name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name, extension = dot > 0 ? name.slice(dot) : '';
  const numbered = /^(.*) \((\d{1,4})\)$/u.exec(stem);
  const base = numbered ? numbered[1] : stem;
  for (let n = numbered ? Number(numbered[2]) + 1 : 2; n < 10_000; n++) {
    const tail = ` (${n})${extension}`;
    yield base.slice(0, MAX - tail.length) + tail;
  }
}
