/**
 * Создать, убрать и перенести файлы на столе.
 *
 * Правила создания и переноса — те же, что в «Проводнике» (files/createEntry,
 * files/fileOps): стол только подставляет свою папку и после перечитывает себя.
 */
import { useDesktopStore } from '../../store/desktopStore';
import { deskId, freeName } from '../../lib/deskFiles';
import { createBlankDiskFile } from '../../lib/diskOffice';
import { windowsFilesRequest, type WindowsFileRef } from '../../lib/windowsFiles';
import { createEntry, isCreated, type CreateKind, DEFAULT_NAME, finalName } from '../files/createEntry';
import { pasteClip, type ClipItem, type OpResult } from '../files/fileOps';

const get = useDesktopStore.getState;
const NO_DESK = 'Рабочий стол Windows этого компьютера недоступен.';
const ownNames = () => get().items.filter((i) => !i.shared).map((i) => i.entry.name);

/** Создать сразу настоящим файлом на столе. Возвращает его адрес */
export async function createHere(kind: CreateKind): Promise<{ id: string; name: string; ref: WindowsFileRef; note: string }> {
  const { root } = get();
  if (!root) throw new Error(NO_DESK);
  if (kind === 'doc' || kind === 'sheet') {
    // Документы создаёт Офис: он же сам подберёт свободное имя
    const made = await createBlankDiskFile(kind, { rootId: root.id, relativePath: '' });
    await get().load();
    return { id: deskId(made.name, false), name: made.name, ref: made.ref, note: made.note };
  }
  const name = freeName(finalName(kind, DEFAULT_NAME[kind]), ownNames());
  const made = await createEntry(windowsFilesRequest, { place: 'windows', kind, parent: { rootId: root.id, relativePath: '' }, name });
  await get().load();
  if (!isCreated(made)) throw new Error('message' in made ? made.message : 'Не удалось создать');
  // Имя мог занять кто-то в этот же миг: берём то, под которым файл лёг на самом деле
  const ref = made.ref || { rootId: root.id, relativePath: name };
  const real = ref.relativePath.split('/').pop() || name;
  return { id: deskId(real, false), name: real, ref, note: '' };
}

/**
 * Убрать в корзину Windows. `noBin` — где корзины нет (сетевая папка, флешка):
 * эти файлы на месте, и удалить их насовсем можно только с отдельного согласия.
 */
export async function removeFromDesk(ids: string[], forever = false): Promise<OpResult & { noBin: string[] }> {
  const result = { done: 0, failed: [] as OpResult['failed'], noBin: [] as string[] };
  for (const item of get().items.filter((i) => ids.includes(i.id))) {
    let hash: string | undefined;
    if (item.entry.kind === 'file') {
      // Файл, который успели изменить, служба не уберёт — и скажет об этом
      const known = await windowsFilesRequest<{ sha256?: string }>({ action: 'fileHash', ref: item.ref });
      if (!('error' in known)) hash = known.data.sha256;
    }
    const done = await windowsFilesRequest({ action: forever ? 'permanentDelete' : 'trash', ref: item.ref, ...(hash ? { baseSha256: hash } : {}) });
    if (!('error' in done)) result.done++;
    else if (!forever && /NO_RECYCLE_BIN$/.test(done.error.code)) result.noBin.push(item.id);
    else result.failed.push({ name: item.name, message: done.error.message });
  }
  await get().load();
  void get().countTrash();
  return result;
}

/** Перенести на стол или в папку на столе */
export async function bringToDesk(items: ClipItem[], cut: boolean, into?: WindowsFileRef): Promise<OpResult> {
  const { root } = get();
  const parent = into || (root ? { rootId: root.id, relativePath: '' } : null);
  if (!parent) throw new Error(NO_DESK);
  const result = await pasteClip(windowsFilesRequest, { items, cut }, parent, into ? [] : ownNames());
  await get().load();
  return result;
}
