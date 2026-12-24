/**
 * Создание объекта в открытой папке: только имя, расширение, байты и вызов
 * сервера, без React. Одно на Проводник и рабочий стол, чтобы наборы и имена
 * не разошлись; меню и окно имени — в `CreatePanel.tsx`.
 */
import { blankBytes } from '../../lib/blankFiles';
import { zip } from '../../../feedback/zip';
import { bytesToBase64, type WindowsFileEntry, type WindowsFileRef, type WindowsFilesRequest, type WindowsFilesResponse } from '../../lib/windowsFiles';

/** Осталось от прежних черновиков: оба значения создают настоящий файл в папке. */
export type CreatePlace = 'windows' | 'flux';
/** Что создаём */
export type CreateKind = 'folder' | 'doc' | 'sheet' | 'text' | 'archive';

export const CREATE_KINDS: { kind: CreateKind; label: string }[] = [
  { kind: 'folder', label: 'Папку' },
  { kind: 'doc', label: 'Документ Word' },
  { kind: 'sheet', label: 'Книгу Excel' },
  { kind: 'text', label: 'Текстовый файл' },
  { kind: 'archive', label: 'Архив ZIP' },
];

/** Имена по умолчанию — как в Windows: «Новая папка», «Новый документ…». */
export const DEFAULT_NAME: Record<CreateKind, string> = {
  folder: 'Новая папка',
  doc: 'Новый документ.docx',
  sheet: 'Новая таблица.xlsx',
  text: 'Новый текстовый документ.txt',
  archive: 'Новый архив.zip',
};

const EXTENSION: Record<CreateKind, string> = { folder: '', doc: '.docx', sheet: '.xlsx', text: '.txt', archive: '.zip' };

export type BridgeRequest = <T = unknown>(request: WindowsFilesRequest, options?: { signal?: AbortSignal }) => Promise<WindowsFilesResponse<T>>;

/** Текст ошибки для человека или null, если имя годится. */
export function validateName(raw: string): string | null {
  const name = raw.trim();
  // Те же запрещённые знаки, что у имён файлов Windows: мост всё равно откажет,
  // но лучше сказать это до обращения к нему
  return !name || /[\\/:*?"<>|]/u.test(name) ? 'Укажите имя без символов \\/ : * ? " < > |' : null;
}

/** Имя с расширением вида: «Отчёт» → «Отчёт.docx»; уже с расширением не трогаем. */
export function finalName(kind: CreateKind, raw: string): string {
  const name = raw.trim();
  const extension = EXTENSION[kind];
  return extension && !name.toLowerCase().endsWith(extension) ? `${name}${extension}` : name;
}

/** Пустое содержимое нового файла; для папки байтов нет. */
export async function createBytes(kind: Exclude<CreateKind, 'folder'>): Promise<Uint8Array> {
  if (kind === 'doc' || kind === 'sheet') return blankBytes(kind);
  // Пустой ZIP — только запись конца каталога, но настоящий: открывается и Windows
  return kind === 'archive' ? zip([]) : new TextEncoder().encode('');
}

export type CreateOutcome =
  | { ok: true; place: CreatePlace; kind: CreateKind; name: string; ref?: WindowsFileRef; entry?: WindowsFileEntry }
  | { ok: false; message: string };

export type Created = Extract<CreateOutcome, { ok: true }>;
// Проверка типом-стражем: у проекта нет strict, и обычное сравнение `ok` не сужает объединение
export const isCreated = (outcome: CreateOutcome): outcome is Created => outcome.ok === true;

/**
 * Создать объект: он сразу настоящий и сразу в той папке, где работают, временных
 * файлов нет. Занятое имя сервер не трогает, а берёт следующее свободное
 * («Новая папка (2)»), поэтому имя в ответе может отличаться от просимого.
 */
export async function createEntry(
  request: BridgeRequest,
  { place, kind, parent, name }: { place: CreatePlace; kind: CreateKind; parent: WindowsFileRef; name: string },
): Promise<CreateOutcome> {
  const wanted = kind === 'folder' ? name.trim() : finalName(kind, name);
  try {
    const made = await request<{ ref?: WindowsFileRef; file?: WindowsFileEntry }>(kind === 'folder'
      ? { action: 'createDraftFolder', parent, name: wanted }
      : { action: 'createDraft', parent, name: wanted, base64: bytesToBase64(await createBytes(kind)) });
    if ('error' in made) return { ok: false, message: made.error.message };
    if (!made.data?.ref) return { ok: false, message: 'Сервер не подтвердил создание. Обновите папку и проверьте, появился ли объект.' };
    const real = made.data.file?.name || made.data.ref.relativePath.split('/').pop() || wanted;
    return { ok: true, place, kind, name: real, ref: made.data.ref, entry: made.data.file };
  } catch (cause: any) {
    return { ok: false, message: cause?.message || 'Не удалось создать файл' };
  }
}

/** Что сказать человеку об удаче. `where` — «на рабочем столе Windows», «в Windows». */
export function createdMessage(outcome: Created, where = 'в Windows'): string {
  return outcome.kind === 'folder' ? `Папка создана ${where}` : `Файл создан ${where}`;
}

/** Заголовок окна имени */
export const createTitle = (kind: CreateKind): string => kind === 'folder' ? 'Новая папка' : kind === 'archive' ? 'Новый архив' : 'Новый файл';
