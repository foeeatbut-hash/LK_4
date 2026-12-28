/**
 * Файлы JSON из E3: куда их положить и что в списке тегов.
 *
 * Один файл ложится туда же, куда любая выгрузка (officeFiles.ts). Несколько — в новую папку там же: иначе
 * два десятка установок рассыпались бы по рабочему столу.
 */
import type { TagModel } from '../../shared/tags/model';
import { createDiskFile, currentDiskFolder, folderTitle } from './diskOffice';
import { saveNewFile } from './officeFiles';
import { windowsFilesRequest, type WindowsFileEntry, type WindowsFileRef } from './windowsFiles';

export interface OutFile { id: string; name: string; text: string }
/** `saved` — id записанных файлов: при ошибке посередине видно, что уже лежит на диске */
export interface SavedSet { saved: string[]; said: string; error?: string }

const DESKTOP: WindowsFileRef = { rootId: 'desktop', relativePath: '' };
const bytes = (text: string) => new TextEncoder().encode(text);
const clean = (name: string) => name.replace(/[\\/:*?"<>|]+/g, '_').trim();

async function newFolder(name: string): Promise<{ ref: WindowsFileRef; note: string }> {
  const open = currentDiskFolder();
  let why = '';
  for (const parent of open ? [open, DESKTOP] : [DESKTOP]) {
    const made = await windowsFilesRequest<WindowsFileEntry>({ action: 'createDraftFolder', parent, name });
    if (made.ok) return { ref: { rootId: parent.rootId, relativePath: made.data.relativePath }, note: why ? `В открытую папку записать не удалось: ${why}` : '' };
    why = (made as { error: { message: string } }).error.message;
  }
  throw new Error(why || 'Не удалось создать папку для файлов');
}

export async function saveSet(files: OutFile[], folderName: string): Promise<SavedSet> {
  if (files.length === 1) return { saved: [files[0].id], said: (await saveNewFile(bytes(files[0].text), files[0].name)).said };
  const folder = await newFolder(clean(folderName));
  const saved: string[] = [];
  const where = folderTitle(folder.ref);
  try {
    for (const f of files) { await createDiskFile(bytes(f.text), f.name, folder.ref); saved.push(f.id); }
  } catch (e) {
    return { saved, said: `Сохранено файлов: ${saved.length} из ${files.length}, папка: ${where}`, error: (e as Error).message };
  }
  return { saved, said: `Сохранено файлов: ${saved.length}, папка: ${where}${folder.note ? `. ${folder.note}` : ''}` };
}

/** Все действующие теги проекта с названием, типом и маркой. Снятые в файл не идут, черновики помечены */
export const tagListText = (m: TagModel): string => JSON.stringify(tagListRows(m).map((r) => ({
  tag: m.main(r), companyTag: m.solo ? null : m.own(r.code), parent: m.value(r, 'parent') || null, name: m.name(r), type: m.value(r, 'type'), brand: r.brand, spec: r.spec, draft: r.state === 'draft',
})), null, 2);
export const tagListRows = (m: TagModel) => m.rows.filter((r) => r.state !== 'void').sort((a, b) => (a.code < b.code ? -1 : 1));
export const tagListName = (m: TagModel): string => `Теги${m.prefix ? ` ${m.prefix.slice(0, -1)}` : ''}.json`;
