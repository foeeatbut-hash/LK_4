/**
 * Папки проектов в Проводнике: шаблон, заведение, архив, удаление, срок корзины.
 *
 * Папка проекта в Проводнике — сам проект («Проекты/<код> <название>»), а её
 * подпапки по шаблону — обычные Folder проекта. Поэтому переименование проекта
 * переименовывает папку само, без второй записи, которая могла бы разойтись с
 * первой. Здесь — то, что само не получается: создать подпапки при создании
 * проекта, довести их у старых проектов, не потерять файлы при удалении проекта
 * и стереть корзину по сроку.
 */
import { createHash } from 'node:crypto';
import { DEFAULT_FOLDER_TEMPLATE, isInternalFolderName, normalizeTemplate, projectFolderName, type FolderTemplateItem } from './explorerNames.js';

/** Сколько дней удалённое лежит в корзине */
export const TRASH_DAYS = 30;

const settingId = (key: string) => `explorer-${createHash('sha256').update(key).digest('hex')}`;

async function readSetting(db: any, key: string): Promise<any> {
  const row = await db.appSetting.findUnique({ where: { id: settingId(key) } });
  if (!row) return undefined;
  try { return JSON.parse(row.value); } catch { return undefined; }
}
async function writeSetting(db: any, key: string, value: unknown): Promise<void> {
  const text = JSON.stringify(value);
  await db.appSetting.upsert({ where: { id: settingId(key) }, create: { id: settingId(key), key, value: text }, update: { value: text } });
}

// ── Шаблон и предел загрузки (общие настройки) ─────────────────────────

const TEMPLATE_KEY = 'explorer_project_template';
const UPLOAD_LIMIT_KEY = 'explorer_upload_max_bytes';
/** Размер файла в базе — целое на 31 разряд: 2 ГБ без одного байта. Больше записать нечем */
export const MAX_FILE_SIZE = 2 ** 31 - 1;
export const DEFAULT_UPLOAD_MAX_BYTES = MAX_FILE_SIZE;

export async function getFolderTemplate(db: any): Promise<FolderTemplateItem[]> {
  const stored = await readSetting(db, TEMPLATE_KEY);
  const { items, error } = normalizeTemplate(stored ?? DEFAULT_FOLDER_TEMPLATE);
  return error || !items.length ? [...DEFAULT_FOLDER_TEMPLATE] : items;
}

export async function setFolderTemplate(db: any, raw: unknown): Promise<{ items: FolderTemplateItem[]; error?: string }> {
  const result = normalizeTemplate(raw);
  if (!result.error) await writeSetting(db, TEMPLATE_KEY, result.items);
  return result;
}

export async function getUploadLimit(db: any): Promise<number> {
  const stored = Number(await readSetting(db, UPLOAD_LIMIT_KEY));
  return Number.isFinite(stored) && stored > 0 ? Math.min(MAX_FILE_SIZE, Math.floor(stored)) : DEFAULT_UPLOAD_MAX_BYTES;
}
export async function setUploadLimit(db: any, bytes: number): Promise<string> {
  if (!Number.isFinite(bytes) || bytes < 1024 * 1024 || bytes > MAX_FILE_SIZE + 1) return 'Предел — от 1 МБ до 2 ГБ';
  await writeSetting(db, UPLOAD_LIMIT_KEY, Math.min(MAX_FILE_SIZE, Math.floor(bytes)));
  return '';
}

// ── Заведение папок ───────────────────────────────────────────────────────

const doneKey = (projectId: string) => `explorer_project_folders:${projectId}`;

/**
 * Подпапки проекта по шаблону. Повторный вызов безопасен: пока проект не
 * «доведён», недостающие папки создаются; после — меняется только внутренняя,
 * которая обязана быть всегда. Иначе удалённую человеком папку «07 Переписка»
 * сервер воскрешал бы при каждом запуске.
 */
export async function ensureProjectFolders(db: any, projectId: string): Promise<number> {
  const project = await db.project.findUnique({ where: { id: projectId } });
  if (!project || project.system) return 0;
  const template = await getFolderTemplate(db);
  const done = await readSetting(db, doneKey(projectId));
  const existing = await db.folder.findMany({ where: { projectId, parentId: null }, select: { name: true } });
  const have = new Set(existing.map((f: any) => String(f.name).normalize('NFC').toLowerCase()));
  let made = 0;
  for (const item of template) {
    if (done && !item.internal) continue;
    if (item.internal ? existing.some((f: any) => isInternalFolderName(f.name)) : have.has(item.name.normalize('NFC').toLowerCase())) continue;
    // Внутреннюю папку нельзя переименовать, удалить и перенести: на ней держится скрытие от проектировщика
    await db.folder.create({ data: { name: item.name, projectId, parentId: null, scope: 'SHARED', ownerId: null, system: !!item.internal } });
    made++;
  }
  if (!done) await writeSetting(db, doneKey(projectId), { at: new Date().toISOString() });
  return made;
}

/** «Довести папки» для всех проектов; вызывается при старте сервера */
export async function ensureAllProjectFolders(db: any): Promise<{ projects: number; folders: number }> {
  const projects = await db.project.findMany({ where: { system: false }, select: { id: true } });
  let folders = 0;
  for (const p of projects) folders += await ensureProjectFolders(db, p.id);
  return { projects: projects.length, folders };
}

// ── Удаление проекта: папку — в корзину ───────────────────────────────────

/**
 * Перед удалением проекта его папки переезжают под одну удалённую папку
 * общего диска «<код> <название>». Удаление проекта стирает всё, что висит на
 * его номере (server/projectDelete.ts), поэтому файлы надо вывести из-под
 * номера заранее; из корзины их потом можно восстановить в «Общие».
 */
export async function moveProjectFolderToTrash(tx: any, projectId: string, userId: string, disk: { projectId: string; rootId: string }): Promise<boolean> {
  const project = await tx.project.findUnique({ where: { id: projectId } });
  if (!project || project.system) return false;
  const top = await tx.folder.findMany({ where: { projectId, parentId: null } });
  if (!top.length) return false;
  const holder = await tx.folder.create({
    data: {
      name: projectFolderName(project), projectId: disk.projectId, parentId: disk.rootId, scope: 'SHARED', ownerId: null,
      deletedAt: new Date(), deletedById: userId || null,
    },
  });
  const retarget = async (id: string): Promise<void> => {
    await tx.folder.update({ where: { id }, data: { projectId: disk.projectId, system: false } });
    for (const child of await tx.folder.findMany({ where: { parentId: id }, select: { id: true } })) await retarget(child.id);
  };
  for (const folder of top) {
    await tx.folder.update({ where: { id: folder.id }, data: { parentId: holder.id } });
    await retarget(folder.id);
  }
  // Внутренняя папка в корзине уже не «системная»: иначе её нельзя было бы ни восстановить, ни очистить
  return true;
}

// ── Восстановление ─────────────────────────────────────────────────────────

/**
 * Папки в корзине на пути от места вверх, начиная с него самого. Вложенные
 * папки своей пометки не несут, поэтому смотреть одного родителя мало: файл,
 * «восстановленный» внутрь удалённой папки, не виден и стирается вместе с ней.
 */
export async function trashedAncestors(db: any, folderId: string | null | undefined): Promise<Array<{ id: string; name: string }>> {
  const out: Array<{ id: string; name: string }> = [];
  const seen = new Set<string>();
  let id = folderId || null;
  while (id && !seen.has(id)) {
    seen.add(id);
    const folder: any = await db.folder.findUnique({ where: { id }, select: { id: true, name: true, parentId: true, deletedAt: true } });
    if (!folder) break;
    if (folder.deletedAt) out.push({ id: folder.id, name: folder.name });
    id = folder.parentId;
  }
  return out;
}

// ── Стирание ──────────────────────────────────────────────────────────────

async function dropFiles(db: any, fileIds: string[]): Promise<void> {
  if (!fileIds.length) return;
  for (let i = 0; i < fileIds.length; i += 400) {
    const part = fileIds.slice(i, i + 400);
    // Таблицы версий и пометок бывают не заведены на старой базе — это не причина не стирать файл
    for (const model of ['fileChunk', 'fileVersion', 'pdfMarkup']) {
      try { await db[model].deleteMany({ where: { fileId: { in: part } } }); } catch { /* таблицы может не быть */ }
    }
    await db.fileNode.deleteMany({ where: { id: { in: part } } });
  }
}

/** Папка со всем поддеревом: куски, версии, файлы, папки — явно, каскад на SQLite не включён */
export async function eraseFolderTree(db: any, folderId: string): Promise<void> {
  const ids: string[] = [];
  let level = [folderId];
  while (level.length) {
    ids.push(...level);
    const next: string[] = [];
    for (let i = 0; i < level.length; i += 400) {
      const rows = await db.folder.findMany({ where: { parentId: { in: level.slice(i, i + 400) } }, select: { id: true } });
      next.push(...rows.map((r: any) => r.id));
    }
    level = next;
  }
  for (let i = 0; i < ids.length; i += 400) {
    const files = await db.fileNode.findMany({ where: { folderId: { in: ids.slice(i, i + 400) } }, select: { id: true } });
    await dropFiles(db, files.map((f: any) => f.id));
  }
  for (let i = ids.length; i > 0; i -= 400) await db.folder.deleteMany({ where: { id: { in: ids.slice(Math.max(0, i - 400), i) } } });
}

export async function eraseFile(db: any, fileId: string): Promise<void> { await dropFiles(db, [fileId]); }

/** Корзина по сроку: всё, что удалено раньше чем `days` дней назад, стирается совсем */
export async function purgeExpiredTrash(db: any, days = TRASH_DAYS, now = Date.now()): Promise<{ folders: number; files: number }> {
  const before = new Date(now - days * 86_400_000);
  let folders = 0; let files = 0;
  const oldFolders = await db.folder.findMany({ where: { deletedAt: { not: null, lt: before }, system: false }, select: { id: true, parentId: true } });
  const doomed = new Set<string>(oldFolders.map((f: any) => f.id));
  // Вложенное в уже стираемую папку уйдёт вместе с ней; остальное стираем отдельно
  for (const f of oldFolders) {
    if (f.parentId && doomed.has(f.parentId)) continue;
    await eraseFolderTree(db, f.id); folders++;
  }
  const oldFiles = await db.fileNode.findMany({ where: { deletedAt: { not: null, lt: before }, type: { not: 'CHAT_FILE' } }, select: { id: true } });
  for (let i = 0; i < oldFiles.length; i += 400) {
    const part = oldFiles.slice(i, i + 400).map((f: any) => f.id);
    const alive = await db.fileNode.findMany({ where: { id: { in: part } }, select: { id: true } });
    await dropFiles(db, alive.map((f: any) => f.id)); files += alive.length;
  }
  return { folders, files };
}
