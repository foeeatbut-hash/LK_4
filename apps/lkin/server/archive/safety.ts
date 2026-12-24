/** Archive paths are untrusted names, never host filesystem paths. */
export interface ArchiveEntry {
  path: string;
  size: number;
  directory: boolean;
  encrypted: boolean;
}

const RESERVED = /^(con|prn|aux|nul|conin\$|conout\$|com[1-9¹²³]|lpt[1-9¹²³])$/i;

export function safeArchivePath(raw: string): string {
  if (typeof raw !== 'string' || !raw || raw.length > 1024) throw new Error('Небезопасное имя в архиве');
  const value = raw.replace(/\\/g, '/');
  if (value.startsWith('/') || /^[a-z]:/i.test(value) || value.startsWith('//') || /[\u0000-\u001f\u007f]/.test(value)) {
    throw new Error('Небезопасное имя в архиве');
  }
  const parts = value.split('/');
  if (parts.at(-1) === '') parts.pop();
  if (!parts.length || parts.length > 64 || parts.some((p) => {
    const device = p.split('.')[0].replace(/[ .]+$/g, '');
    return !p || p === '.' || p === '..' || /[<>:"|?*]/.test(p) || p.length > 255 || p.endsWith('.') || p.endsWith(' ') || RESERVED.test(device);
  })) {
    throw new Error('Небезопасное имя в архиве');
  }
  return parts.join('/');
}

/** Больше записей программа не раскрывает нигде; отдельные места ставят предел строже */
export const MAX_LISTED_ENTRIES = 50_000;
const TOO_MANY = 'В архиве слишком много элементов';

/** Parse the stable key/value blocks emitted by 7-Zip `l -slt`. */
export function parse7zListing(text: string, maxEntries = MAX_LISTED_ENTRIES): ArchiveEntry[] {
  const rows: Record<string, string>[] = [];
  let current: Record<string, string> | null = null;
  let listingStarted = false;
  for (const line of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    if (line === '----------') { listingStarted = true; current = {}; rows.push(current); continue; }
    if (listingStarted && !current && line.startsWith('Path = ')) { current = {}; rows.push(current); }
    if (!current) continue;
    // Одна запись сверх предела может описывать сам архив, она отсеется ниже
    if (rows.length > maxEntries + 1) throw new Error(TOO_MANY);
    if (!line.trim()) { current = null; continue; }
    const at = line.indexOf(' = ');
    if (at > 0) current[line.slice(0, at)] = line.slice(at + 3);
  }
  const out: ArchiveEntry[] = [];
  const seen = new Set<string>();
  // Папки всех принятых имён: файл с таким именем невозможен. Разбор остаётся линейным на десятках тысяч записей
  const folders = new Set<string>();
  const files = new Set<string>();
  for (const row of rows) {
    if (!row.Path || row.Path === row.Archive) continue;
    if ('Symbolic Link' in row || 'Hard Link' in row) throw new Error('Архив содержит ссылки; распаковка запрещена');
    const directory = row.Folder === '+' || row.Attributes?.includes('D') === true;
    const path = safeArchivePath(row.Path);
    const key = path.toLocaleLowerCase('en-US');
    if (seen.has(key)) throw new Error('В архиве повторяются имена файлов');
    if (!directory && folders.has(key)) throw new Error('Архив содержит несовместимые пути');
    // Встретилась известная папка — всё, что выше неё, уже проверено
    for (let cut = key.lastIndexOf('/'); cut > 0; cut = key.lastIndexOf('/', cut - 1)) {
      const parent = key.slice(0, cut);
      if (folders.has(parent)) break;
      if (files.has(parent)) throw new Error('Архив содержит несовместимые пути');
      folders.add(parent);
    }
    seen.add(key);
    if (!directory) files.add(key);
    const size = directory ? 0 : Number(row.Size);
    if (!Number.isSafeInteger(size) || size < 0) throw new Error('Повреждённое содержимое архива');
    if (out.length >= maxEntries) throw new Error(TOO_MANY);
    out.push({ path, size, directory, encrypted: row.Encrypted === '+' });
  }
  return out;
}

export function checkArchiveLimits(entries: ArchiveEntry[], maxEntries = 5000, maxOutput = 512 * 1024 * 1024): void {
  if (entries.length > maxEntries) throw new Error(TOO_MANY);
  let total = 0;
  for (const entry of entries) {
    total += entry.size;
    if (total > maxOutput) throw new Error('Распакованный архив превышает предел 512 МБ');
  }
}
