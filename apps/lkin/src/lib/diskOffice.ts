/**
 * Настоящие файлы компьютера в Офисе — со стороны окна.
 *
 * Файл назван адресом Проводника { rootId, relativePath }. Новый документ сразу
 * становится обычным файлом на диске: в папке, где человек работает, или на
 * рабочем столе. Его видно в Windows и можно открыть в Word или Excel.
 *
 * Сервер — server/diskOffice/routes.ts.
 */
import { currentWorkFolder } from '../store/workFolderStore';
import type { WindowsFileRef } from '../../filesystem/contracts';
import { blankBytes, BLANK_NAME, type BlankKind } from './blankFiles';
import { extOf } from './fileTypes';
import { useWindowStore } from '../store/windowStore';

export interface DiskFile { ref: WindowsFileRef; name: string }
export interface MadeDiskFile extends DiskFile { sha256: string; size: number; /** Почему файл лёг не туда, куда просили; обычно пусто */ note: string }
export interface DiskRescue { at: number; size: number; why: string }
export interface DiskMeta {
  name: string; kind: string | null; sha256: string; size: number; writable: boolean; reason: string;
  lock: { by: string; program: string; text: string } | null; room: string; rescue: DiskRescue | null;
}
export interface DiskVersion { id: string; at: number; size: number }

/** Отказ сервера: code различает случаи, message показывают человеку как есть */
export class DiskRefusal extends Error {
  constructor(message: string, public code: string, public rescued = false, public currentSha256 = '') { super(message); }
}

const PROGRAMS: Record<string, string> = {
  docx: '/office-doc', xlsx: '/office-sheet', xlsm: '/office-sheet', pdf: '/pdf', md: '/notes', markdown: '/notes', txt: '/notes',
};

const query = (ref: WindowsFileRef): string => `root=${encodeURIComponent(ref.rootId)}&path=${encodeURIComponent(ref.relativePath)}`;

/** Адрес окна редактора для файла на диске. null — в LK-in его открыть нечем, пусть открывает Windows */
export function diskHref(file: DiskFile): string | null {
  // Шаблон бланка открывается тем же редактором, но с панелью параметров
  const program = file.ref.rootId === 'lk-templates' ? '/blank-template' : PROGRAMS[extOf(file.name)];
  return program ? `${program}?${query(file.ref)}` : null;
}

export function diskRefOf(params: URLSearchParams): WindowsFileRef | null {
  const rootId = params.get('root');
  const relativePath = params.get('path');
  return rootId && relativePath ? { rootId, relativePath } : null;
}

export const diskUrl = (action: string, ref: WindowsFileRef, more: Record<string, string> = {}): string =>
  `/api/office/disk/${action}?${query(ref)}${Object.entries(more).map(([k, v]) => `&${k}=${encodeURIComponent(v)}`).join('')}`;

export async function diskCall<T>(action: string, ref: WindowsFileRef, init: RequestInit = {}, more: Record<string, string> = {}): Promise<T> {
  let res: Response;
  try { res = await fetch(diskUrl(action, ref, more), init); }
  catch { throw new DiskRefusal('LK-in на этом компьютере не отвечает', 'OFFLINE'); }
  if (!res.ok) throw await refusal(res);
  return res.json() as Promise<T>;
}
async function refusal(res: Response): Promise<DiskRefusal> {
  const d = await res.json().catch(() => ({}));
  return new DiskRefusal(String(d?.error || `сервер ответил ${res.status}`), String(d?.code || res.status), d?.rescued === true, String(d?.currentSha256 || ''));
}

const bytesInit = (method: string, bytes: BodyInit, headers: Record<string, string> = {}): RequestInit =>
  ({ method, headers: { 'Content-Type': 'application/octet-stream', ...headers }, body: bytes });

export async function readDiskFile(ref: WindowsFileRef): Promise<{ bytes: ArrayBuffer; name: string; sha256: string }> {
  let res: Response;
  try { res = await fetch(diskUrl('open', ref), { cache: 'no-store' }); }
  catch { throw new DiskRefusal('LK-in на этом компьютере не отвечает', 'OFFLINE'); }
  if (!res.ok) throw await refusal(res);
  return { bytes: await res.arrayBuffer(), name: decodeURIComponent(res.headers.get('X-File-Name') || ''), sha256: res.headers.get('X-File-Sha256') || '' };
}

/** clientId — своё окно: собственные отложенные правки ему предлагать не нужно */
export const diskMeta = (ref: WindowsFileRef, clientId = ''): Promise<DiskMeta> => diskCall('meta', ref, { cache: 'no-store' }, { client: clientId });

export const writeDiskFile = (ref: WindowsFileRef, bytes: BodyInit, baseSha: string, o: { auto?: boolean; clientId?: string } = {}): Promise<{ sha256: string; unchanged?: boolean }> =>
  diskCall('content', ref, bytesInit('PUT', bytes, { 'X-Base-Sha256': baseSha, 'X-Client-Id': o.clientId || '', ...(o.auto ? { 'X-Autosave': '1' } : {}) }));

/** Копия рядом с файлом. Папка закрыта для записи — копия ляжет на рабочий стол, об этом скажет note */
export const copyDiskFile = (ref: WindowsFileRef, name: string, bytes: BodyInit): Promise<MadeDiskFile> =>
  diskCall('copy', ref, bytesInit('POST', bytes), { name });

/** Новый файл на диске. folder — открытая папка; без неё — рабочий стол. Занятое имя становится «Имя (2)» */
export const createDiskFile = (bytes: ArrayBuffer | Uint8Array | Blob, name: string, folder?: WindowsFileRef | null): Promise<MadeDiskFile> =>
  diskCall('new', folder || { rootId: '', relativePath: '' }, bytesInit('POST', bytes instanceof Blob ? bytes : new Blob([bytes as BlobPart])), { name });

export const createBlankDiskFile = async (kind: BlankKind, folder?: WindowsFileRef | null): Promise<MadeDiskFile> =>
  createDiskFile(await blankBytes(kind), BLANK_NAME[kind], folder);

/** «Акт.docx» → «Акт (копия).docx» */
export const withSuffix = (name: string, suffix: string) => name.replace(/(\.[^.]+)?$/, (ext) => ` ${suffix}${ext}`);

export const parentRef = (ref: WindowsFileRef): WindowsFileRef => ({ rootId: ref.rootId, relativePath: ref.relativePath.split('/').slice(0, -1).join('/') });

const ROOTS: Record<string, string> = { desktop: 'Рабочий стол', documents: 'Документы', downloads: 'Загрузки' };
/** Имя папки для человека: «Документы › Отчёты» */
export const folderTitle = (ref: WindowsFileRef): string => [ROOTS[ref.rootId] || ref.rootId, ...ref.relativePath.split('/').filter(Boolean)].join(' › ');

/** Папка, открытая в Проводнике. Места в базе (`srv-…`) — не папка компьютера: тогда рабочий стол */
export const currentDiskFolder = (): WindowsFileRef | null => {
  const work = currentWorkFolder();
  const folder = work && (work.folder ?? work);
  return folder && folder.rootId && !folder.rootId.startsWith('srv-') ? { rootId: folder.rootId, relativePath: folder.relativePath } : null;
};

// ── Текст: кодировка и переводы строк остаются такими, какими были ──────────

export interface TextShape { encoding: 'utf-8' | 'utf-16le' | 'windows-1251'; bom: boolean; crlf: boolean }

let cp1251: Map<string, number> | null = null;
function cp1251Table(): Map<string, number> {
  if (cp1251) return cp1251;
  const decode = new TextDecoder('windows-1251');
  cp1251 = new Map();
  for (let i = 0; i < 256; i++) cp1251.set(decode.decode(new Uint8Array([i])), i);
  return cp1251;
}

export function decodeText(buffer: ArrayBuffer): { text: string; shape: TextShape } {
  const b = new Uint8Array(buffer);
  let text: string;
  let encoding: TextShape['encoding'] = 'utf-8';
  let bom = false;
  if (b[0] === 0xff && b[1] === 0xfe) { encoding = 'utf-16le'; bom = true; text = new TextDecoder('utf-16le').decode(b); }
  else {
    bom = b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf;
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(b); }
    // Не UTF-8 — старый русский Блокнот Windows
    catch { encoding = 'windows-1251'; text = new TextDecoder('windows-1251').decode(b); }
  }
  const crlf = (text.match(/\r\n/g)?.length || 0) * 2 > (text.match(/\n/g)?.length || 0);
  return { text: crlf ? text.replace(/\r\n/g, '\n') : text, shape: { encoding, bom, crlf } };
}

export function encodeText(text: string, shape: TextShape): Uint8Array {
  const s = shape.crlf ? text.replace(/\r?\n/g, '\r\n') : text;
  if (shape.encoding === 'windows-1251') {
    const table = cp1251Table();
    const codes = Array.from(s, (c) => table.get(c));
    if (codes.every((c) => c !== undefined)) return Uint8Array.from(codes as number[]);
    // Появился знак, которого в старой кодировке нет: UTF-8 с пометкой, её понимает и Блокнот
    return new TextEncoder().encode(`\ufeff${s}`);
  }
  if (shape.encoding === 'utf-16le') {
    const out = new Uint8Array(2 + s.length * 2);
    out[0] = 0xff; out[1] = 0xfe;
    for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); out[2 + i * 2] = c & 0xff; out[3 + i * 2] = c >> 8; }
    return out;
  }
  return new TextEncoder().encode(shape.bom ? `\ufeff${s}` : s);
}

/**
 * Показать файл в этом же окне программы. Переход по адресу открыл бы второе
 * окно: у программ с файлами одно окно — один файл.
 */
export function showInWindow(paneId: string, href: string): void {
  const windows = useWindowStore.getState();
  if (paneId.startsWith('win:')) windows.setHref(paneId.slice(4), href);
  else windows.open(href);
}
