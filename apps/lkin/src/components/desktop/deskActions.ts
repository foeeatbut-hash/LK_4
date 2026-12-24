/**
 * Создать, убрать и перенести файлы на столе.
 *
 * Правила создания и переноса — те же, что в «Проводнике» (files/createEntry,
 * files/fileOps): стол только подставляет свою папку и после перечитывает себя.
 */
import { itemIdOf, useDesktopStore } from '../../store/desktopStore';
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
    const now = new Date().toISOString();
    get().put({ name: made.name, relativePath: made.ref.relativePath, rootId: made.ref.rootId, storage: 'windows', kind: 'file', linked: false, fileId: '', size: made.size, modifiedAt: now }, made.ref.rootId);
    return { id: deskId(made.name, false), name: made.name, ref: made.ref, note: made.note };
  }
  const name = freeName(finalName(kind, DEFAULT_NAME[kind]), ownNames());
  const made = await createEntry(windowsFilesRequest, { place: 'windows', kind, parent: { rootId: root.id, relativePath: '' }, name });
  if (!isCreated(made)) throw new Error('message' in made ? made.message : 'Не удалось создать');
  // Имя мог занять кто-то в этот же миг: берём то, под которым файл лёг на самом деле
  const ref = made.ref || { rootId: root.id, relativePath: name };
  if (made.entry) get().put(made.entry, root.id); else await get().load(root.id);
  const real = ref.relativePath.split('/').pop() || name;
  return { id: deskId(real, false), name: real, ref, note: '' };
}

/**
 * Убрать в корзину Windows. `noBin` — где корзины нет (сетевая папка, флешка):
 * эти файлы на месте, и удалить их насовсем можно только с отдельного согласия.
 */
export async function removeFromDesk(ids: string[], forever = false): Promise<OpResult & { noBin: string[] }> {
  const result = { done: 0, failed: [] as OpResult['failed'], noBin: [] as string[] };
  // Значки пропадают сразу: корзина Windows отвечает не мгновенно, а первая просьба к ней занимает секунды
  const items = get().items.filter((i) => ids.includes(i.id)).map((item) => ({ item, patch: get().hide([item.id]) }));
  for (const { item, patch } of items) {
    // Под тем же именем мог оказаться другой файл — служба сверит номер. Содержимое не читаем: файл бывает и на гигабайты
    const done = await windowsFilesRequest({ action: forever ? 'permanentDelete' : 'trash', ref: item.ref, itemId: itemIdOf(item.entry) });
    if ('error' in done) patch.undo(); else patch.done();
    if (!('error' in done)) result.done++;
    else if (!forever && /NO_RECYCLE_BIN$/.test(done.error.code)) result.noBin.push(item.id);
    else result.failed.push({ name: item.name, message: done.error.message });
  }
  void get().countTrash();
  return result;
}

/** Перенести на стол или в папку на столе */
export async function bringToDesk(items: ClipItem[], cut: boolean, into?: WindowsFileRef): Promise<OpResult> {
  const { root } = get();
  const parent = into || (root ? { rootId: root.id, relativePath: '' } : null);
  if (!parent) throw new Error(NO_DESK);
  // Уехавшее в папку пропадает со стола сразу; что Windows не перенесла, встаёт обратно
  const leaving = cut && into ? items.flatMap(({ ref }) => get().items.filter((i) => i.ref.rootId === ref.rootId && i.ref.relativePath === ref.relativePath))
    .map((item) => ({ item, patch: get().hide([item.id]) })) : [];
  const result = await pasteClip(windowsFilesRequest, { items, cut }, parent, into ? [] : ownNames());
  for (const { item, patch } of leaving) if (result.failed.some((f) => f.name === item.entry.name)) patch.undo(); else patch.done();
  await get().load();
  return result;
}
