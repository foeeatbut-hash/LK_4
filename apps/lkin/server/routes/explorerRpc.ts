/**
 * Проводник на серверном хранилище: `POST /api/explorer/rpc`.
 *
 * Интерфейс Проводника говорит с «мостом» запросами `WindowsFilesRequest`
 * (filesystem/contracts.ts). В браузере моста нет, поэтому те же запросы идут
 * сюда и выполняются на таблицах Folder / FileNode / FileChunk — тех же, что
 * читают маршруты /api/folders и /api/files. Так серверное хранилище остаётся
 * одним: что положили через Проводник, видно остальным окнам, и наоборот.
 *
 * Места («корни») сотрудника — серверные папки, а не диски компьютера:
 *   srv-projects  «Проекты»       — по папке на проект («<код> <название>»), внутри папки по шаблону;
 *   srv-personal  «Мои файлы»     — личный корень сотрудника, чужой его не видит;
 *   srv-shared    «Общие»         — корень общего диска (запись по праву disk.write);
 *   srv-catalog   «Каталог ВЕЗА»  — документы и вложения каталога, только чтение.
 * Корзина — не место, а отдельный вид (recycleBin): 30 дней, потом очистка по сроку.
 * Путь внутри места — имена папок через «/»; номера в путь не попадают,
 * потому что интерфейс показывает путь человеку.
 *
 * Правила доступа не переписаны, а взяты из server/fileAccess.ts: кто вошёл —
 * только из сессии (authUser), скрытый проект и чужое личное для него «не
 * найдены». CSRF и вход проверяет общий слой /api в server.ts.
 */
import type { Express, Request, Response } from 'express';
import { createHash } from 'node:crypto';
import { broadcast, getPrisma } from '../context.js';
import { ensureDiskProject, ensureDiskRoot } from '../systemFolders.js';
import {
  canAccessFolder, canReadFile, canWriteFile, getMainAdminId, hiddenFromDesigner, hiddenProjectIds, personalScopeWhere,
} from '../fileAccess.js';
import { fileBytes } from './fileChunks.js';
import { ensureOfficeRevisionTable, immutableOfficeFileError, isIssuedOfficeFile } from '../officeRevisions.js';
import { isArchivedProject, isExternalDesigner, isInternalFolderName, projectFolderName } from '../explorerNames.js';
import { eraseFile, eraseFolderTree, trashedAncestors } from '../projectFolders.js';
import { saveVersionBefore, trimVersions, ensureVersionTable } from '../fileVersions.js';
import { catalogEntries, catalogRead, CATALOG_SECTIONS, type CatalogEntry } from '../explorerCatalog.js';
import { moveUndo, rememberUndo, takeUndo, undoStateOf } from '../explorerUndo.js';
import { ARCHIVED_PROJECT_TEXT, hasFeature } from '../fileWriteGuard.js';
import { permRuleFor } from '../permRoutes.js';
import type { WindowsFileEntry, WindowsFileRef, WindowsFilesRequest, WindowsRoot } from '../../filesystem/contracts.js';

export interface ExplorerRpcDeps {
  can: (user: any, feature: string) => boolean;
  /** То же, но как считает общий шлюз (должность + личное) — для второй защиты */
  may?: (user: any, feature: string) => Promise<boolean>;
  /** Размер куска под предел пакета базы — тот же, что у загрузки кусками */
  chunkBytes: () => Promise<number>;
  /** Откуда читать документы каталога (public/catalog-documents); без этого в «Каталоге ВЕЗА» только вложения */
  catalogDocsDirs?: () => string[];
}

export const PROJECTS_ROOT = 'srv-projects';
export const SHARED_ROOT = 'srv-shared';
export const PERSONAL_ROOT = 'srv-personal';
export const CATALOG_ROOT = 'srv-catalog';
export const ROOTS: WindowsRoot[] = [
  { id: PROJECTS_ROOT, name: 'Проекты', kind: 'documents', available: true },
  { id: PERSONAL_ROOT, name: 'Мои файлы', kind: 'documents', available: true },
  { id: SHARED_ROOT, name: 'Общие', kind: 'documents', available: true },
  { id: CATALOG_ROOT, name: 'Каталог ВЕЗА', kind: 'documents', available: true, readOnly: true },
];
/** Имя личной папки в базе. Осталось прежним: переименование ради подписи потеряло бы у людей их файлы */
const PERSONAL_NAME = 'Личные';
/** Файл, который отдаём одним ответом JSON; больше — потоком через /api/files/:id/raw */
const MAX_READ_BYTES = 32 * 1024 * 1024;
const FORBIDDEN_NAME = /[\\/:*?"<>|]/u;
const DRIVE_PATH = /^\s*"?([a-zA-Z]:([\\/]|$)|\\\\)/u;
const NO_DISK = 'Диски и папки компьютера в браузере недоступны. Файлы лежат на сервере: «Проекты», «Мои файлы», «Общие».';

export class Refusal extends Error {
  constructor(public code: string, message: string) { super(message); }
}
const notFound = (what = 'Папка или файл не найдены') => new Refusal('ENOENT', what);
export const CATALOG_READONLY = new Refusal('EACCES', 'Каталог ВЕЗА открыт только для чтения. Скопируйте файл в свою папку, если он нужен для работы.');
const ARCHIVED = new Refusal('EACCES', ARCHIVED_PROJECT_TEXT);

export type Row = Record<string, any>;
export interface Ctx {
  user: any; prisma: any; mainAdminId: string | null; hidden: string[]; diskId: string; deps: ExplorerRpcDeps;
  /** Внешний проектировщик: «ВЕЗА (внутреннее)» для него не существует ни в списке, ни в поиске, ни по пути */
  designer: boolean;
  /** Проекты в архиве: их папки только для чтения */
  archived: Set<string>;
  /** Идёт отмена или повтор: само оно в стек отмены не пишется */
  replaying?: boolean;
  /** Что изменилось: уходит окнам других сотрудников и своему окну */
  changes: Array<{ rootId: string; relativePath: string }>;
}
/** Что нашлось по пути. `path` — путь с настоящими именами из базы */
export type Node =
  | { t: 'top'; rootId: string; path: '' }
  | { t: 'project'; rootId: string; path: string; project: Row }
  | { t: 'folder'; rootId: string; path: string; folder: Row }
  | { t: 'file'; rootId: string; path: string; file: Row; folder: Row | null }
  /** «Каталог ВЕЗА»: верх (section=null), раздел или файл раздела — не строки базы, а проекция каталога */
  | { t: 'cat'; rootId: string; path: string; section: 'docs' | 'assets' | null; entry?: CatalogEntry };

const iso = (value: unknown): string => value ? new Date(value as any).toISOString() : '';
export const join = (base: string, name: string) => base ? `${base}/${name}` : name;
export const sameName = (a: string, b: string) => a.localeCompare(b, 'ru', { sensitivity: 'base' }) === 0;
const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

export function cleanName(raw: unknown): string {
  const name = String(raw ?? '').trim();
  if (!name || name === '.' || name === '..' || name.length > 255 || FORBIDDEN_NAME.test(name)) {
    throw new Refusal('EINVAL', 'Укажите имя без символов \\ / : * ? " < > |');
  }
  return name;
}

const folderEntry = (rootId: string, path: string, row: Row): WindowsFileEntry => ({
  name: row.name, relativePath: path, storage: 'windows', kind: 'directory', fileId: row.id, size: 0,
  modifiedAt: iso(row.updatedAt), linked: false, rootId,
});
export const fileEntry = (rootId: string, path: string, row: Row): WindowsFileEntry => ({
  name: row.name, relativePath: path, storage: 'windows', kind: 'file', fileId: row.id, size: Number(row.size) || 0,
  modifiedAt: iso(row.updatedAt), createdAt: iso(row.createdAt), linked: false, rootId,
});
export const catalogFileEntry = (rootId: string, path: string, e: CatalogEntry): WindowsFileEntry => ({
  name: e.name, relativePath: path, storage: 'windows', kind: 'file', fileId: `cat:${e.section}:${e.ref}`, size: e.size,
  modifiedAt: iso(e.modifiedAt), createdAt: iso(e.modifiedAt), linked: false, rootId,
});
const entryOf = (node: Node): WindowsFileEntry => {
  if (node.t === 'file') return fileEntry(node.rootId, node.path, node.file);
  if (node.t === 'folder') return folderEntry(node.rootId, node.path, node.folder);
  if (node.t === 'project') return folderEntry(node.rootId, node.path, { ...node.project, name: node.project.folderName, updatedAt: node.project.createdAt });
  if (node.t === 'cat') return node.entry ? catalogFileEntry(node.rootId, node.path, node.entry) : { ...folderEntry(node.rootId, node.path, { id: `cat:${node.section || ''}`, name: node.path.split('/').pop() || '' }), name: node.path.split('/').pop() || ROOTS.find((r) => r.id === node.rootId)?.name || '' };
  return { name: ROOTS.find((r) => r.id === node.rootId)?.name || '', relativePath: '', storage: 'windows', kind: 'directory', fileId: node.rootId, size: 0, modifiedAt: '', linked: false, rootId: node.rootId };
};

// ── Поиск места по пути ───────────────────────────────────────────────────

/** Личный корень сотрудника заводится по требованию: пустой раздел ничего не плодит */
async function ensurePersonalRoot(c: Ctx): Promise<Row> {
  const where = { projectId: c.diskId, name: PERSONAL_NAME, system: true, scope: 'PERSONAL', ownerId: String(c.user.id), parentId: null };
  return (await c.prisma.folder.findFirst({ where })) || c.prisma.folder.create({ data: where });
}

/**
 * Проекты, чьи папки человек видит, с именем папки «<код> <название>».
 * Переименование проекта меняет это имя само: отдельной записи о папке нет.
 * Одинаковые имена у двух проектов различаются номером проекта, иначе вторая
 * папка была бы недостижима по пути.
 */
export async function visibleProjects(c: Ctx): Promise<Row[]> {
  const rows: Row[] = await c.prisma.project.findMany({
    where: { system: false, ...(c.hidden.length ? { id: { notIn: c.hidden } } : {}) }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  const taken = new Set<string>();
  const named = rows.map((p) => {
    let folderName = projectFolderName(p as { code?: string; name: string });
    if (taken.has(folderName.toLocaleLowerCase('ru'))) folderName = `${folderName} [${p.id}]`;
    taken.add(folderName.toLocaleLowerCase('ru'));
    return { ...p, folderName };
  });
  return named.sort((a, b) => a.folderName.localeCompare(b.folderName, 'ru'));
}

/** Живые подпапки: личное чужое в выборку не попадает, как и в списке старого Проводника */
export async function childFolders(c: Ctx, projectId: string, parentId: string | null): Promise<Row[]> {
  const rows: Row[] = await c.prisma.folder.findMany({
    where: { projectId, parentId, deletedAt: null, ...personalScopeWhere(c.user, c.mainAdminId) },
    orderBy: { name: 'asc' },
  });
  return c.designer ? rows.filter((f) => !isInternalFolderName(f.name)) : rows;
}
export const childFiles = (c: Ctx, folderId: string): Promise<Row[]> => c.prisma.fileNode.findMany({
  where: { folderId, deletedAt: null, type: { not: 'CHAT_FILE' } }, orderBy: { name: 'asc' },
});

export async function resolve(c: Ctx, ref: WindowsFileRef): Promise<Node> {
  const rootId = String(ref?.rootId || '');
  if (!ROOTS.some((r) => r.id === rootId)) throw new Refusal('EOUTSIDE', NO_DISK);
  const segments = String(ref.relativePath || '').split('/').filter(Boolean);
  if (segments.some((s) => s === '.' || s === '..')) throw notFound();
  if (rootId === CATALOG_ROOT) return resolveCatalog(c, segments);
  let node: Node;
  if (rootId === PROJECTS_ROOT) {
    if (!segments.length) return { t: 'top', rootId, path: '' };
    const project = (await visibleProjects(c)).find((p) => sameName(p.folderName, segments[0]));
    if (!project) throw notFound();
    node = { t: 'project', rootId, path: project.folderName, project };
    segments.shift();
  } else {
    const folder = rootId === SHARED_ROOT ? await ensureDiskRoot() : await ensurePersonalRoot(c);
    node = { t: 'folder', rootId, path: '', folder };
  }
  for (let i = 0; i < segments.length; i++) {
    if (node.t === 'file') throw notFound();
    const projectId = node.t === 'project' ? node.project.id : node.folder.projectId;
    const parentId = node.t === 'project' ? null : node.folder.id;
    const folder = (await childFolders(c, projectId, parentId)).find((f) => sameName(f.name, segments[i]));
    if (folder) { node = { t: 'folder', rootId, path: join(node.path, folder.name), folder }; continue; }
    if (i === segments.length - 1 && node.t === 'folder') {
      const file = (await childFiles(c, node.folder.id)).find((f) => sameName(f.name, segments[i]));
      if (file) { node = { t: 'file', rootId, path: join(node.path, file.name), file, folder: node.folder }; continue; }
    }
    throw notFound();
  }
  if (node.t === 'folder' && !(await canAccessFolder(c.prisma, c.user, node.folder.id))) throw notFound();
  if (node.t === 'file' && !(await canReadFile(c.prisma, c.user, node.file))) throw notFound();
  return node;
}

async function resolveCatalog(c: Ctx, segments: string[]): Promise<Node> {
  if (!segments.length) return { t: 'cat', rootId: CATALOG_ROOT, path: '', section: null };
  const section = CATALOG_SECTIONS.find((s) => sameName(s.name, segments[0]));
  if (!section) throw notFound();
  if (segments.length === 1) return { t: 'cat', rootId: CATALOG_ROOT, path: section.name, section: section.key };
  if (segments.length > 2) throw notFound();
  const entry = (await catalogEntries(c.prisma, section.key, c.deps.catalogDocsDirs?.() || [])).find((e) => sameName(e.name, segments[1]));
  if (!entry) throw notFound();
  return { t: 'cat', rootId: CATALOG_ROOT, path: join(section.name, entry.name), section: section.key, entry };
}

/** Папка для нового содержимого: корень проекта и «Проекты» своих файлов не держат */
export const asContainer = (node: Node, forFile: boolean): { projectId: string; folder: Row | null } => {
  if (node.t === 'folder') return { projectId: node.folder.projectId, folder: node.folder };
  if (node.t === 'project' && !forFile) return { projectId: node.project.id, folder: null };
  if (node.t === 'project') throw new Refusal('EINVAL', 'Файлы кладутся в папки проекта. Сначала создайте папку внутри проекта.');
  if (node.t === 'cat') throw CATALOG_READONLY;
  throw new Refusal('EINVAL', node.t === 'top' ? 'Здесь создаются только проекты — в разделе проектов, а не в Проводнике.' : 'Это не папка.');
};

/** Запись на общий диск — по праву «Общий диск» (то же правило, что deniedOnDisk в explorer.ts); личное и проекты — без него */
function mayWriteHere(c: Ctx, projectId: string, scope: string | null | undefined): void {
  if (c.archived.has(projectId)) throw ARCHIVED;
  if (projectId === c.diskId && scope !== 'PERSONAL' && !c.deps.can(c.user, 'disk.write')) {
    throw new Refusal('EACCES', 'Общий диск открыт всем на чтение, а класть и удалять на нём — по праву «Общий диск». Его выдаёт администратор.');
  }
}

async function projectOfNode(c: Ctx, node: Node): Promise<{ projectId: string; scope: string | null }> {
  if (node.t === 'cat') throw CATALOG_READONLY;
  if (node.t === 'project') return { projectId: node.project.id, scope: 'SHARED' };
  if (node.t === 'folder') return { projectId: node.folder.projectId, scope: node.folder.scope };
  if (node.t === 'file') return { projectId: node.folder?.projectId || '', scope: node.file.scope };
  return { projectId: '', scope: null };
}

export async function mayWriteNode(c: Ctx, node: Node): Promise<void> {
  const { projectId, scope } = await projectOfNode(c, node);
  mayWriteHere(c, projectId, scope);
  if (node.t === 'file' && !(await canWriteFile(c.prisma, c.user, node.file))) throw notFound();
}

/** Имя занято? Сравнение без регистра, как в Windows */
export async function nameTaken(c: Ctx, parent: { projectId: string; folder: Row | null }, name: string, exceptId = ''): Promise<boolean> {
  const folders = await childFolders(c, parent.projectId, parent.folder?.id ?? null);
  const files = parent.folder ? await childFiles(c, parent.folder.id) : [];
  return [...folders, ...files].some((row) => row.id !== exceptId && sameName(row.name, name));
}

export async function freeName(c: Ctx, parent: { projectId: string; folder: Row | null }, name: string): Promise<string> {
  if (!(await nameTaken(c, parent, name))) return name;
  const dot = name.lastIndexOf('.');
  const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
  for (let i = 2; i < 1000; i++) if (!(await nameTaken(c, parent, `${stem} (${i})${ext}`))) return `${stem} (${i})${ext}`;
  throw new Refusal('EEXIST', 'Не удалось подобрать свободное имя.');
}

export const changed = (c: Ctx, rootId: string, relativePath: string) => { c.changes.push({ rootId, relativePath }); };

// ── Содержимое файлов ─────────────────────────────────────────────────────

function decodeBase64(value: unknown): Buffer {
  const text = String(value ?? '');
  // Buffer.from молча принимает мусор; строгая проверка не даёт записать обрезок
  if (text.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(text)) throw new Refusal('EINVAL', 'Содержимое передано в неверной кодировке.');
  return Buffer.from(text, 'base64');
}

async function storeChunks(c: Ctx, tx: any, fileId: string, bytes: Buffer): Promise<void> {
  const size = Math.max(64 * 1024, await c.deps.chunkBytes());
  await tx.fileChunk.deleteMany({ where: { fileId } });
  for (let idx = 0, from = 0; from < bytes.length; idx++, from += size) {
    await tx.fileChunk.create({ data: { fileId, idx, data: bytes.subarray(from, from + size) } });
  }
}

export async function createFile(c: Ctx, parent: Row, name: string, bytes: Buffer): Promise<Row> {
  return c.prisma.$transaction(async (tx: any) => {
    const file = await tx.fileNode.create({
      data: {
        name, filePath: `/explorer/${name}`, size: bytes.length, type: 'FILE', department: 'Unassigned', folderId: parent.id,
        scope: parent.scope === 'PERSONAL' ? 'PERSONAL' : 'SHARED', ownerId: parent.scope === 'PERSONAL' ? parent.ownerId : null,
        createdById: String(c.user.id), updatedById: String(c.user.id),
      },
    });
    await storeChunks(c, tx, file.id, bytes);
    return file;
  }, { timeout: 120_000, maxWait: 10_000 });
}

async function contentOf(node: Node & { t: 'file' }): Promise<{ entry: WindowsFileEntry; bytes: Buffer }> {
  const bytes = await fileBytes(node.file);
  return { entry: fileEntry(node.rootId, node.path, node.file), bytes };
}

// ── Обход поддерева (перенос, копирование, поиск) ─────────────────────────

/** Лежит ли `candidateId` внутри `rootId` — чтобы не перенести папку саму в себя */
async function insideFolder(c: Ctx, candidateId: string | null, rootId: string): Promise<boolean> {
  const seen = new Set<string>();
  let cur = candidateId;
  while (cur && !seen.has(cur)) {
    if (cur === rootId) return true;
    seen.add(cur);
    cur = (await c.prisma.folder.findUnique({ where: { id: cur }, select: { parentId: true } }))?.parentId || null;
  }
  return false;
}

/** Проект и раздел переезжают вместе с папкой — у вложенных они наследуются */
async function retarget(c: Ctx, folderId: string, projectId: string, scope: string, ownerId: string | null): Promise<void> {
  await c.prisma.folder.update({ where: { id: folderId }, data: { projectId, scope, ownerId } });
  await c.prisma.fileNode.updateMany({ where: { folderId }, data: { scope, ownerId } });
  for (const child of await c.prisma.folder.findMany({ where: { parentId: folderId }, select: { id: true } })) {
    await retarget(c, child.id, projectId, scope, ownerId);
  }
}

async function copyFolder(c: Ctx, src: Row, target: { projectId: string; folder: Row | null }, name: string): Promise<Row> {
  const scope = target.folder?.scope === 'PERSONAL' ? 'PERSONAL' : 'SHARED';
  const made = await c.prisma.folder.create({
    data: { name, projectId: target.projectId, parentId: target.folder?.id ?? null, scope, ownerId: scope === 'PERSONAL' ? target.folder!.ownerId : null },
  });
  for (const file of await childFiles(c, src.id)) await createFile(c, made, file.name, await fileBytes(file));
  for (const sub of await c.prisma.folder.findMany({ where: { parentId: src.id, deletedAt: null } })) {
    await copyFolder(c, sub, { projectId: target.projectId, folder: made }, sub.name);
  }
  return made;
}

async function purgeFolder(c: Ctx, id: string): Promise<void> {
  // Каскад на SQLite через драйвер не включён: куски и версии стираются явно, а не «само»
  await eraseFolderTree(c.prisma, id);
}

// ── Действия ──────────────────────────────────────────────────────────────

async function catalogChildren(c: Ctx, node: Extract<Node, { t: 'cat' }>): Promise<WindowsFileEntry[]> {
  if (node.entry) throw new Refusal('ENOTDIR', 'Это файл, а не папка.');
  if (!node.section) return CATALOG_SECTIONS.map((s) => folderEntry(node.rootId, s.name, { id: `cat:${s.key}`, name: s.name }));
  const entries = await catalogEntries(c.prisma, node.section, c.deps.catalogDocsDirs?.() || []);
  return entries.map((e) => catalogFileEntry(node.rootId, join(node.path, e.name), e));
}

async function list(c: Ctx, req: Extract<WindowsFilesRequest, { action: 'list' }>) {
  const node = await resolve(c, req.ref);
  let entries: WindowsFileEntry[];
  if (node.t === 'cat') {
    entries = await catalogChildren(c, node);
  } else if (node.t === 'top') {
    entries = (await visibleProjects(c)).map((p) => folderEntry(node.rootId, p.folderName, { ...p, name: p.folderName, updatedAt: p.createdAt }));
  } else if (node.t === 'file') {
    throw new Refusal('ENOTDIR', 'Это файл, а не папка.');
  } else {
    const projectId = node.t === 'project' ? node.project.id : node.folder.projectId;
    const folders = await childFolders(c, projectId, node.t === 'project' ? null : node.folder.id);
    const files = node.t === 'folder' ? await childFiles(c, node.folder.id) : [];
    entries = [
      ...folders.map((f) => folderEntry(node.rootId, join(node.path, f.name), f)),
      ...files.map((f) => fileEntry(node.rootId, join(node.path, f.name), f)),
    ];
  }
  const offset = Math.max(0, Number(req.offset) || 0);
  const limit = Math.max(1, Math.min(1000, Number(req.limit) || 200));
  const page = entries.slice(offset, offset + limit);
  return {
    root: ROOTS.find((r) => r.id === node.rootId), entries: page,
    nextOffset: offset + limit < entries.length ? offset + limit : null, truncated: false, unreadableCount: 0,
  };
}

async function children(c: Ctx, req: Extract<WindowsFilesRequest, { action: 'children' }>) {
  const node = await resolve(c, req.ref);
  if (node.t === 'file') return { folders: [], truncated: false };
  if (node.t === 'cat') {
    const folders = node.section || node.entry ? [] : CATALOG_SECTIONS.map((s) => ({ name: s.name, relativePath: s.name, storage: 'windows' as const, ...(req.peek ? { hasChildren: false } : {}) }));
    return { folders, truncated: false };
  }
  let rows: Array<{ name: string; path: string; id: string; projectId: string }>;
  if (node.t === 'top') rows = (await visibleProjects(c)).map((p) => ({ name: p.folderName, path: p.folderName, id: '', projectId: p.id }));
  else {
    const projectId = node.t === 'project' ? node.project.id : node.folder.projectId;
    rows = (await childFolders(c, projectId, node.t === 'project' ? null : node.folder.id)).map((f) => ({ name: f.name, path: join(node.path, f.name), id: f.id, projectId }));
  }
  const folders = [];
  for (const row of rows.slice(0, 500)) {
    // Стрелка у папки нужна, только если внутри есть папки
    const hasChildren = req.peek
      ? !!(await c.prisma.folder.findFirst({ where: { projectId: row.projectId, parentId: row.id || null, deletedAt: null, ...personalScopeWhere(c.user, c.mainAdminId) }, select: { id: true } }))
      : undefined;
    folders.push({ name: row.name, relativePath: row.path, storage: 'windows' as const, ...(hasChildren === undefined ? {} : { hasChildren }) });
  }
  return { folders, truncated: rows.length > 500 };
}

async function read(c: Ctx, ref: WindowsFileRef) {
  const node = await resolve(c, ref);
  if (node.t === 'cat' && node.entry) {
    if (node.entry.size > MAX_READ_BYTES) throw new Refusal('E2BIG', 'Файл слишком большой, чтобы открыть его в окне. Скачайте его.');
    const bytes = await catalogRead(c.prisma, node.entry);
    return { ...catalogFileEntry(node.rootId, node.path, node.entry), size: bytes.length, base64: bytes.toString('base64'), sha256: sha256(bytes) };
  }
  if (node.t !== 'file') throw new Refusal('EISDIR', 'Это папка, а не файл.');
  if (Number(node.file.size) > MAX_READ_BYTES) throw new Refusal('E2BIG', 'Файл слишком большой, чтобы открыть его в окне. Скачайте его.');
  const { entry, bytes } = await contentOf(node);
  return { ...entry, size: bytes.length, base64: bytes.toString('base64'), sha256: sha256(bytes) };
}

/** Картинки крупнее этого миниатюрой не показываются: она едет строкой в ответе, а значок формата ничем не хуже */
const THUMB_MAX_BYTES = 2 * 1024 * 1024;
const THUMB_TYPES: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp' };

/**
 * Миниатюра для вида «значки»: сама картинка, уменьшает её окно. Без отдельного
 * уменьшения на сервере (нет зависимости, которая это умеет), поэтому только
 * для небольших файлов. Права те же, что у чтения: resolve не отдаст закрытого.
 */
async function thumbnail(c: Ctx, ref: WindowsFileRef) {
  const node = await resolve(c, ref);
  if (node.t !== 'file') throw new Refusal('EINVAL', 'Миниатюра есть только у файла.');
  const type = THUMB_TYPES[(node.file.name.split('.').pop() || '').toLowerCase()];
  if (!type || Number(node.file.size) > THUMB_MAX_BYTES) return { dataUrl: '', width: 0, height: 0, thumbnail: false };
  const bytes = await fileBytes(node.file);
  return { dataUrl: `data:${type};base64,${bytes.toString('base64')}`, width: 0, height: 0, thumbnail: true };
}

async function write(c: Ctx, req: Extract<WindowsFilesRequest, { action: 'write' }>) {
  const node = await resolve(c, req.ref);
  if (node.t === 'cat') throw CATALOG_READONLY;
  if (node.t !== 'file') throw new Refusal('EISDIR', 'Это папка, а не файл.');
  await mayWriteNode(c, node);
  await ensureOfficeRevisionTable();
  if (await isIssuedOfficeFile(c.prisma, node.file.id)) throw new Refusal('EACCES', immutableOfficeFileError().message);
  const bytes = decodeBase64(req.base64);
  // Сверка с тем, что человек видел: чужую правку молча затирать нельзя
  const before = await fileBytes(node.file);
  const current = sha256(before);
  if (req.baseSha256 && req.baseSha256 !== current) {
    throw new Refusal('CONFLICT', 'Файл изменили, пока вы его правили. Откройте его заново и повторите правку.');
  }
  const why = await ensureVersionTable();
  if (why) throw new Refusal('EIO', `Не удалось подготовить хранилище версий: ${why}`);
  // Прежнее содержимое — в версии в той же транзакции: перезапись без отката была бы потерей файла
  const saved = await c.prisma.$transaction(async (tx: any) => {
    if (sha256(bytes) !== current) await saveVersionBefore(tx, { fileId: node.file.id, before, beforeSha: current, userId: String(c.user.id) });
    await storeChunks(c, tx, node.file.id, bytes);
    return tx.fileNode.update({ where: { id: node.file.id }, data: { size: bytes.length, content: null, updatedById: String(c.user.id) } });
  }, { timeout: 120_000, maxWait: 10_000 });
  await trimVersions(c.prisma, node.file.id);
  changed(c, node.rootId, node.path);
  return { ...fileEntry(node.rootId, node.path, saved), base64: bytes.toString('base64'), sha256: sha256(bytes) };
}

async function makeFile(c: Ctx, parentRef: WindowsFileRef, rawName: string, base64: string, occupied: 'refuse' | 'free') {
  const parentNode = await resolve(c, parentRef);
  const target = asContainer(parentNode, true);
  await mayWriteNode(c, parentNode);
  let name = cleanName(rawName);
  if (await nameTaken(c, target, name)) {
    if (occupied === 'refuse') throw new Refusal('EEXIST', `«${name}» уже есть в этой папке.`);
    name = await freeName(c, target, name);
  }
  const file = await createFile(c, target.folder!, name, decodeBase64(base64));
  const path = join(parentNode.path, name);
  changed(c, parentNode.rootId, path);
  const entry = fileEntry(parentNode.rootId, path, file);
  return { ref: { rootId: parentNode.rootId, relativePath: path }, file: entry };
}

async function mkdir(c: Ctx, req: Extract<WindowsFilesRequest, { action: 'mkdir' }>) {
  const parentNode = await resolve(c, req.parent);
  const target = asContainer(parentNode, false);
  await mayWriteNode(c, parentNode);
  const name = cleanName(req.name);
  if (await nameTaken(c, target, name)) throw new Refusal('EEXIST', `«${name}» уже есть в этой папке.`);
  const scope = target.folder?.scope === 'PERSONAL' ? 'PERSONAL' : 'SHARED';
  const folder = await c.prisma.folder.create({
    data: { name, projectId: target.projectId, parentId: target.folder?.id ?? null, scope, ownerId: scope === 'PERSONAL' ? target.folder!.ownerId : null },
  });
  const path = join(parentNode.path, name);
  changed(c, parentNode.rootId, path);
  return folderEntry(parentNode.rootId, path, folder);
}

async function rename(c: Ctx, req: Extract<WindowsFilesRequest, { action: 'rename' }>) {
  const node = await resolve(c, req.ref);
  if (node.t === 'cat') throw CATALOG_READONLY;
  if (node.t === 'top' || node.t === 'project' || (node.t === 'folder' && (node.folder.system || !node.path))) {
    throw new Refusal('EACCES', node.t === 'project' ? 'Папка проекта называется по проекту: переименуйте проект в программе «Проекты».' : 'Это системное место — его нельзя переименовать.');
  }
  await mayWriteNode(c, node);
  const name = cleanName(req.name);
  const parentPath = node.path.split('/').slice(0, -1).join('/');
  const parent = await resolve(c, { rootId: node.rootId, relativePath: parentPath });
  if (await nameTaken(c, asContainer(parent, node.t === 'file'), name, node.t === 'file' ? node.file.id : node.folder.id)) {
    throw new Refusal('EEXIST', `«${name}» уже есть в этой папке.`);
  }
  const path = join(parentPath, name);
  const updated = node.t === 'file'
    ? await c.prisma.fileNode.update({ where: { id: node.file.id }, data: { name, updatedById: String(c.user.id) } })
    : await c.prisma.folder.update({ where: { id: node.folder.id }, data: { name } });
  changed(c, node.rootId, node.path); changed(c, node.rootId, path);
  const oldName = node.path.split('/').pop() || '';
  if (!c.replaying) rememberUndo(String(c.user.id), `Переименование «${oldName}»`,
    { action: 'rename', ref: { rootId: node.rootId, relativePath: node.path }, name } as any,
    { action: 'rename', ref: { rootId: node.rootId, relativePath: path }, name: oldName } as any);
  return { ref: { rootId: node.rootId, relativePath: path }, entry: node.t === 'file' ? fileEntry(node.rootId, path, updated) : folderEntry(node.rootId, path, updated) };
}

async function moveOrCopy(c: Ctx, req: Extract<WindowsFilesRequest, { action: 'move' | 'copy' }>) {
  const node = await resolve(c, req.ref);
  if (node.t === 'cat') {
    // Из каталога можно только копировать файл: сам каталог не меняется
    if (req.action === 'move' || !node.entry) throw CATALOG_READONLY;
    const parentNode = await resolve(c, req.parent);
    const target = asContainer(parentNode, true);
    await mayWriteNode(c, parentNode);
    const name = await freeName(c, target, cleanName(req.name || node.entry.name));
    await createFile(c, target.folder!, name, await catalogRead(c.prisma, node.entry));
    const path = join(parentNode.path, name);
    changed(c, parentNode.rootId, path);
    return { ref: { rootId: parentNode.rootId, relativePath: path } };
  }
  if (node.t === 'top' || node.t === 'project' || (node.t === 'folder' && (node.folder.system || !node.path))) {
    throw new Refusal('EACCES', 'Это системное место — его нельзя перенести или скопировать.');
  }
  const parentNode = await resolve(c, req.parent);
  const target = asContainer(parentNode, node.t === 'file');
  const moving = req.action === 'move';
  if (moving) await mayWriteNode(c, node);
  await mayWriteNode(c, parentNode);
  const name = cleanName(req.name || (node.t === 'file' ? node.file.name : node.folder.name));
  const selfId = node.t === 'file' ? node.file.id : node.folder.id;
  if (node.t === 'folder' && await insideFolder(c, target.folder?.id ?? null, node.folder.id)) {
    throw new Refusal('EINVAL', 'Папку нельзя поместить саму в себя.');
  }
  if (await nameTaken(c, target, name, moving ? selfId : '')) throw new Refusal('EEXIST', `«${name}» уже есть в этой папке.`);
  const scope = target.folder?.scope === 'PERSONAL' ? 'PERSONAL' : 'SHARED';
  const ownerId = scope === 'PERSONAL' ? target.folder!.ownerId : null;
  const path = join(parentNode.path, name);
  if (node.t === 'file') {
    if (moving) {
      await c.prisma.fileNode.update({ where: { id: node.file.id }, data: { folderId: target.folder!.id, name, scope, ownerId, updatedById: String(c.user.id) } });
    } else {
      await createFile(c, target.folder!, name, await fileBytes(node.file));
    }
  } else if (moving) {
    await c.prisma.folder.update({ where: { id: node.folder.id }, data: { parentId: target.folder?.id ?? null, name } });
    await retarget(c, node.folder.id, target.projectId, scope, ownerId);
  } else {
    await copyFolder(c, node.folder, target, name);
  }
  if (moving) changed(c, node.rootId, node.path);
  changed(c, parentNode.rootId, path);
  if (moving && !c.replaying) {
    const oldParent = node.path.split('/').slice(0, -1).join('/');
    const oldName = node.path.split('/').pop() || '';
    rememberUndo(String(c.user.id), `Перенос «${oldName}»`,
      { action: 'move', ref: { rootId: node.rootId, relativePath: node.path }, parent: { rootId: parentNode.rootId, relativePath: parentNode.path }, name } as any,
      { action: 'move', ref: { rootId: parentNode.rootId, relativePath: path }, parent: { rootId: node.rootId, relativePath: oldParent }, name: oldName } as any);
  }
  return { ref: { rootId: parentNode.rootId, relativePath: path } };
}

async function trash(c: Ctx, ref: WindowsFileRef, permanent: boolean) {
  const node = await resolve(c, ref);
  if (node.t === 'cat') throw CATALOG_READONLY;
  if (node.t === 'top' || node.t === 'project' || (node.t === 'folder' && (node.folder.system || !node.path))) {
    throw new Refusal('EACCES', 'Это системное место — его нельзя удалить.');
  }
  await mayWriteNode(c, node);
  const recycleId = node.t === 'file' ? `f:${node.file.id}` : `d:${node.folder.id}`;
  if (permanent) {
    if (node.t === 'file') await eraseFile(c.prisma, node.file.id);
    else await purgeFolder(c, node.folder.id);
  } else {
    const data = { deletedAt: new Date(), deletedById: String(c.user.id) };
    if (node.t === 'file') await c.prisma.fileNode.update({ where: { id: node.file.id }, data });
    else await c.prisma.folder.update({ where: { id: node.folder.id }, data });
    if (!c.replaying) rememberUndo(String(c.user.id), `Удаление «${node.path.split('/').pop()}»`,
      { action: 'trash', ref: { rootId: node.rootId, relativePath: node.path } } as any,
      { action: 'recycleBinRestore', ids: [recycleId], returnTo: { rootId: node.rootId, relativePath: node.path } } as any);
  }
  changed(c, node.rootId, node.path);
  return { recycleId };
}

// ── Корзина ───────────────────────────────────────────────────────────────

async function recycleItems(c: Ctx) {
  const scope = personalScopeWhere(c.user, c.mainAdminId);
  const inProject = c.hidden.length ? { projectId: { notIn: c.hidden } } : {};
  const folders = await c.prisma.folder.findMany({
    where: { deletedAt: { not: null }, system: false, ...scope, ...inProject, OR: [{ parentId: null }, { parent: { deletedAt: null } }] },
    include: { parent: { select: { name: true } }, project: { select: { name: true } } }, orderBy: { deletedAt: 'desc' }, take: 500,
  });
  const files = await c.prisma.fileNode.findMany({
    where: { deletedAt: { not: null }, type: { not: 'CHAT_FILE' }, folder: { deletedAt: null, ...inProject }, ...scope },
    include: { folder: { select: { name: true } } }, orderBy: { deletedAt: 'desc' }, take: 500,
  });
  if (c.designer) {
    // Проектировщику «внутреннее» не показывается и в корзине: проверка идёт по предкам, а не по имени
    const keepFolders: Row[] = []; const keepFiles: Row[] = [];
    for (const f of folders) if (!(await hiddenFromDesigner(c.prisma, c.user, f.id))) keepFolders.push(f);
    for (const f of files) if (!(await hiddenFromDesigner(c.prisma, c.user, f.folderId))) keepFiles.push(f);
    folders.length = 0; folders.push(...keepFolders); files.length = 0; files.push(...keepFiles);
  }
  return [
    ...folders.map((f: Row) => ({ id: `d:${f.id}`, name: f.name, location: f.parent?.name || f.project?.name || '', deletedAt: iso(f.deletedAt) || null, size: null, kind: 'directory' as const })),
    ...files.map((f: Row) => ({ id: `f:${f.id}`, name: f.name, location: f.folder?.name || '', deletedAt: iso(f.deletedAt) || null, size: Number(f.size) || 0, kind: 'file' as const })),
  ];
}

/** Номера корзины проверяются так же, как пути: чужое и скрытое — «не найдено» */
async function recycleTarget(c: Ctx, id: string): Promise<{ file?: Row; folder?: Row }> {
  const [kind, rowId] = [id.slice(0, 2), id.slice(2)];
  if (kind === 'f:') {
    const file = await c.prisma.fileNode.findUnique({ where: { id: rowId } });
    if (!file?.deletedAt || !(await canWriteFile(c.prisma, c.user, { ...file, deletedAt: null }))) throw notFound();
    const folder = file.folderId ? await c.prisma.folder.findUnique({ where: { id: file.folderId } }) : null;
    if (!folder || !(await canAccessFolder(c.prisma, c.user, folder.id))) throw notFound();
    mayWriteHere(c, folder.projectId, folder.scope);
    return { file };
  }
  const folder = kind === 'd:' ? await c.prisma.folder.findUnique({ where: { id: rowId } }) : null;
  if (!folder?.deletedAt || folder.system || !(await canAccessFolder(c.prisma, c.user, folder.id))) throw notFound();
  mayWriteHere(c, folder.projectId, folder.scope);
  return { folder };
}

async function recycleRestore(c: Ctx, ids: string[]) {
  for (const id of ids) {
    const { file, folder } = await recycleTarget(c, id);
    if (file) {
      const parent = await c.prisma.folder.findUnique({ where: { id: file.folderId } });
      const inBin = await trashedAncestors(c.prisma, file.folderId);
      if (inBin.length) throw new Refusal('EINVAL', `Сначала восстановите папку «${inBin[inBin.length - 1].name}», в которой лежал файл.`);
      const name = await freeName(c, { projectId: parent.projectId, folder: parent }, file.name);
      await c.prisma.fileNode.update({ where: { id: file.id }, data: { deletedAt: null, deletedById: null, name } });
    } else {
      const parent = folder!.parentId ? await c.prisma.folder.findUnique({ where: { id: folder!.parentId } }) : null;
      const inBin = await trashedAncestors(c.prisma, folder!.parentId);
      if (inBin.length) throw new Refusal('EINVAL', `Сначала восстановите папку «${inBin[inBin.length - 1].name}», в которой лежала эта папка.`);
      const name = await freeName(c, { projectId: folder!.projectId, folder: parent }, folder!.name);
      await c.prisma.folder.update({ where: { id: folder!.id }, data: { deletedAt: null, deletedById: null, name } });
    }
  }
  c.changes.push({ rootId: PROJECTS_ROOT, relativePath: '' }, { rootId: SHARED_ROOT, relativePath: '' });
  return {};
}

async function recyclePurge(c: Ctx, ids: string[]) {
  for (const id of ids) {
    const { file, folder } = await recycleTarget(c, id);
    if (file) await eraseFile(c.prisma, file.id); else await purgeFolder(c, folder!.id);
  }
  return {};
}

// ── Поиск по именам ───────────────────────────────────────────────────────

async function search(c: Ctx, req: Extract<WindowsFilesRequest, { action: 'search' }>) {
  const started = Date.now();
  const start = await resolve(c, req.ref);
  const query = String(req.query || '').trim().toLocaleLowerCase('ru');
  const extensions = (req.filters?.extensions || []).map((e) => e.toLowerCase());
  const maxHits = Math.min(500, req.limits?.hits || 200);
  const hits: any[] = [];
  let scanned = 0;
  const visit = async (node: Node, depth: number): Promise<void> => {
    if (node.t === 'cat') {
      if (node.entry || hits.length >= maxHits) return;
      const subs = node.section ? [] : CATALOG_SECTIONS.map((s) => ({ s, path: s.name }));
      for (const sub of subs) {
        if (req.filters?.kind !== 'file' && (!query || sub.s.name.toLocaleLowerCase('ru').includes(query))) hits.push({ ...folderEntry(node.rootId, sub.path, { id: `cat:${sub.s.key}`, name: sub.s.name }), parentPath: node.path });
        await visit({ t: 'cat', rootId: node.rootId, path: sub.path, section: sub.s.key }, depth + 1);
      }
      if (node.section && req.filters?.kind !== 'directory') {
        for (const e of await catalogEntries(c.prisma, node.section, c.deps.catalogDocsDirs?.() || [])) {
          const ext = e.name.includes('.') ? e.name.split('.').pop()!.toLowerCase() : '';
          if ((!query || e.name.toLocaleLowerCase('ru').includes(query)) && (!extensions.length || extensions.includes(ext))) hits.push({ ...catalogFileEntry(node.rootId, join(node.path, e.name), e), parentPath: node.path });
        }
      }
      return;
    }
    if (node.t === 'file' || hits.length >= maxHits || scanned > 5000 || depth > 12) return;
    const projectId = node.t === 'project' ? node.project.id : node.t === 'folder' ? node.folder.projectId : '';
    const subs = node.t === 'top'
      ? (await visibleProjects(c)).map((p) => ({ path: p.folderName, entry: folderEntry(node.rootId, p.folderName, { ...p, name: p.folderName, updatedAt: p.createdAt }), next: { t: 'project', rootId: node.rootId, path: p.folderName, project: p } as Node }))
      : (await childFolders(c, projectId, node.t === 'project' ? null : node.folder.id)).map((f) => ({ path: join(node.path, f.name), entry: folderEntry(node.rootId, join(node.path, f.name), f), next: { t: 'folder', rootId: node.rootId, path: join(node.path, f.name), folder: f } as Node }));
    const files = node.t === 'folder' ? await childFiles(c, node.folder.id) : [];
    scanned += subs.length + files.length;
    const parentPath = node.path;
    if (req.filters?.kind !== 'file') for (const s of subs) if (!query || s.entry.name.toLocaleLowerCase('ru').includes(query)) hits.push({ ...s.entry, parentPath });
    if (req.filters?.kind !== 'directory') {
      for (const f of files) {
        const ext = f.name.includes('.') ? f.name.split('.').pop()!.toLowerCase() : '';
        if ((!query || f.name.toLocaleLowerCase('ru').includes(query)) && (!extensions.length || extensions.includes(ext))) hits.push({ ...fileEntry(node.rootId, join(node.path, f.name), f), parentPath });
      }
    }
    for (const s of subs) await visit(s.next, depth + 1);
  };
  await visit(start, 0);
  return {
    requestId: req.requestId, hits: hits.slice(0, maxHits), done: true, scanned, elapsedMs: Date.now() - started,
    reason: hits.length >= maxHits ? 'limit-hits' : 'complete',
  };
}

function resolveAddress(c: Ctx, text: string) {
  if (DRIVE_PATH.test(text)) throw new Refusal('EOUTSIDE', NO_DISK);
  const parts = text.trim().replace(/^"(.*)"$/, '$1').split(/[\\/]+/).filter(Boolean);
  const root = ROOTS.find((r) => sameName(r.name, parts[0] || ''));
  return root ? { rootId: root.id, relativePath: parts.slice(1).join('/') } : null;
}

/** Отмена и повтор: обратная команда проходит обычный путь со всеми проверками прав */
async function runUndo(c: Ctx, kind: 'undo' | 'redo') {
  const userId = String(c.user.id);
  const record = takeUndo(userId, kind);
  if (!record) throw new Refusal('ENOENT', kind === 'undo' ? 'Отменять нечего.' : 'Повторять нечего.');
  try {
    const replay = kind === 'undo' ? record.inverse : record.forward;
    // Право — по действию, которое выполняется, а не по слову «undo»/«redo» (S27): шлюз
    // пускает отмену по «Загрузке файлов», а внутри может оказаться удаление в корзину,
    // для которого нужно «Удаление файлов и папок». Таблица прав та же, что у шлюза
    const rule = permRuleFor('POST', '/api/explorer/rpc', replay);
    for (const need of rule ? [rule, ...(rule.also || [])] : []) {
      if (!(await hasFeature(c.deps, c.user, need.perm))) throw new Refusal('EACCES', `Недостаточно прав: «${need.title}». Обратитесь к администратору.`);
    }
    await handle({ ...c, replaying: true }, replay);
  } catch (err) {
    // Запись возвращаем: отказ из-за чужой блокировки или сети не должен стирать историю
    if (err instanceof Refusal && err.code === 'ENOENT') throw new Refusal('ENOENT', 'Отменить не удалось: файл или папку с тех пор изменили.');
    moveUndo(userId, kind === 'undo' ? 'redo' : 'undo', record);
    throw err;
  }
  moveUndo(userId, kind, record);
  return { label: record.label, state: undoStateOf(userId) };
}

async function handle(c: Ctx, request: WindowsFilesRequest): Promise<unknown> {
  const req = request as any;
  switch (request.action) {
    case 'roots': return ROOTS;
    case 'volumes': case 'draftTrash': return [];
    case 'cloudRoots': return { supported: false, items: [] };
    case 'quickAccess': return { supported: false, items: [] };
    case 'draftsList': return { entries: [], total: 0, nextOffset: null, unreadableCount: 0 };
    case 'addRoot': return { canceled: true };
    case 'undoState': return undoStateOf(String(c.user.id));
    case 'undo': case 'redo': return runUndo(c, request.action);
    case 'watch': case 'unwatch': case 'searchCancel': case 'syncLinkLocks': case 'releaseLinkLocks': return {};
    case 'list': return list(c, req);
    case 'children': return children(c, req);
    case 'stat': return entryOf(await resolve(c, req.ref));
    case 'thumbnail': return thumbnail(c, req.ref);
    case 'read': return read(c, req.ref);
    case 'fileHash': { const { sha256: hash } = await read(c, req.ref); return { sha256: hash }; }
    case 'write': return write(c, req);
    case 'publish': return makeFile(c, req.parent, req.name, req.base64, 'refuse');
    case 'createDraft': return makeFile(c, req.parent, req.name, req.base64, 'free');
    // Черновиков на сервере нет: файл создан сразу, «публикация» ничего не меняет
    case 'publishDraft': return { ref: req.ref, file: entryOf(await resolve(c, req.ref)) };
    case 'publishDraftTree': return { ref: req.ref, complete: true, published: 0, failed: [] };
    case 'createDraftFolder': case 'mkdir': { const entry = await mkdir(c, req); return { ref: { rootId: entry.rootId, relativePath: entry.relativePath }, file: entry, ...entry }; }
    case 'rename': return rename(c, req);
    case 'move': case 'copy': return moveOrCopy(c, req);
    case 'trash': return trash(c, req.ref, false);
    case 'permanentDelete': return trash(c, req.ref, true);
    case 'recycleBin': return { supported: true, items: await recycleItems(c) };
    case 'recycleBinRestore': return recycleRestore(c, Array.isArray(req.ids) ? req.ids.map(String) : []);
    case 'recycleBinPurge': return recyclePurge(c, Array.isArray(req.ids) ? req.ids.map(String) : []);
    case 'recycleBinEmpty': return recyclePurge(c, (await recycleItems(c)).map((i) => i.id));
    case 'search': return search(c, req);
    case 'resolveAddress': return resolveAddress(c, String(req.text || ''));
    case 'copyPath': return (req.refs as WindowsFileRef[]).map((r) => [ROOTS.find((x) => x.id === r.rootId)?.name || '', ...String(r.relativePath).split('/').filter(Boolean)].join('\\'));
    default:
      throw new Refusal('UNSUPPORTED', 'Это действие работает только с папками компьютера и недоступно для файлов на сервере.');
  }
}

/** Контекст запроса: кто действует и что ему видно. Один на все маршруты Проводника */
export async function buildCtx(user: any, deps: ExplorerRpcDeps): Promise<Ctx> {
  const prisma = getPrisma();
  return {
    user, prisma, deps, changes: [], mainAdminId: await getMainAdminId(prisma),
    hidden: await hiddenProjectIds(prisma, user), diskId: await ensureDiskProject(),
    designer: isExternalDesigner(user),
    archived: new Set((await prisma.project.findMany({ where: { status: 'ARCHIVED' }, select: { id: true } })).map((p: any) => p.id)),
  };
}

/**
 * Другим окнам — только общее: личный путь у каждого свой, и чужому окну он
 * ничего не говорит. Событие уходит всем подключённым, поэтому путь внутри
 * «ВЕЗА (внутреннее)» обрезается до папки выше: проектировщик по сокету не
 * должен узнать имена того, что ему закрыто.
 */
export function announceChanges(c: Ctx): void {
  for (const change of c.changes) {
    if (change.rootId === PERSONAL_ROOT) continue;
    const parts = change.relativePath.split('/');
    const cut = parts.findIndex(isInternalFolderName);
    const relativePath = cut >= 0 ? parts.slice(0, cut).join('/') : change.relativePath;
    broadcast('explorer:changed', { rootId: change.rootId, relativePath, rescan: true, by: String(c.user.id) });
  }
}

export function registerExplorerRpcRoutes(app: Express, deps: ExplorerRpcDeps): void {
  app.post('/api/explorer/rpc', async (req: Request, res: Response) => {
    // Кто действует — только из сессии: тело запроса сотрудника не называет
    const user = (req as any).authUser;
    if (!user?.id) return res.status(401).json({ ok: false, error: { code: 'EAUTH', message: 'Требуется вход в систему' } });
    const request = req.body as WindowsFilesRequest;
    if (!request || typeof request !== 'object' || typeof (request as any).action !== 'string') {
      return res.status(400).json({ ok: false, error: { code: 'EINVAL', message: 'Не указано действие' } });
    }
    try {
      const c = await buildCtx(user, deps);
      const data = await handle(c, request);
      announceChanges(c);
      res.json({ ok: true, data, changes: c.changes });
    } catch (err: any) {
      res.locals.refused = true;
      if (err instanceof Refusal) return res.json({ ok: false, error: { code: err.code, message: err.message } });
      console.warn('[explorer/rpc]', (request as any).action, err?.message);
      res.status(500).json({ ok: false, error: { code: 'EIO', message: 'Не удалось выполнить действие на сервере. Повторите позже.' } });
    }
  });
}
