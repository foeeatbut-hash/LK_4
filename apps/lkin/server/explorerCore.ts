/**
 * Основа Проводника на серверном хранилище: места, путь → запись, права, имена.
 *
 * Отсюда берут правила все маршруты Проводника (explorerRpc, загрузка,
 * скачивание) и действия (explorerChange, explorerBin, explorerSearch). Кто
 * вошёл — только из сессии; скрытый проект и чужое личное «не найдены».
 *
 * Две вещи, на которых держится надёжность:
 *
 *  • Записи берутся «лёгкими», без содержимого. Раньше каждый поиск по пути
 *    читал файлы папки целиком, вместе со строкой content, и папка на тысячи
 *    файлов открывалась минутами.
 *  • Имя в папке занимает тот, кто держит её замок (withParent): серверов
 *    столько же, сколько компьютеров, и без замка в базе двое создавали два
 *    файла с одним именем, а действие доставалось не тому.
 */
import type { WindowsFileEntry, WindowsFileRef, WindowsRoot } from '../filesystem/contracts.js';
import { getPrisma } from './context.js';
import { getDialect } from './ddl.js';
import { DESK_FOLDER, DISK_ROOT_FOLDER, ensureDiskProject, ensureDiskRoot } from './systemFolders.js';
import { canAccessFolder, canReadFile, canWriteFile, getMainAdminId, hiddenProjectIds, personalScopeWhere } from './fileAccess.js';
import { isExternalDesigner, isInternalFolderName, projectFolderName } from './explorerNames.js';
import { catalogEntries, CATALOG_SECTIONS, type CatalogEntry } from './explorerCatalog.js';
import { ARCHIVED_PROJECT_TEXT, hasFeature, UPLOAD_RIGHT_TEXT } from './fileWriteGuard.js';
import { announceFiles } from './explorerEvents.js';
import { freeNameIn, nameKey, nameProblem, sameName, tidyName } from './fileNames.js';

export { sameName };

export interface ExplorerRpcDeps {
  can: (user: any, feature: string) => boolean;
  /** То же, но как считает общий шлюз (должность + личное) — для второй защиты */
  may?: (user: any, feature: string) => Promise<boolean>;
  /** Размер куска под предел пакета базы — тот же, что у загрузки кусками */
  chunkBytes: () => Promise<number>;
  /** Откуда читать документы каталога (public/catalog-documents); без этого в «Каталоге ВЕЗА» только вложения */
  catalogDocsDirs?: () => string[];
  /** Кто сейчас правит файл в редакторе (server/officeRooms.ts); null — никто */
  holderOf?: (fileId: string) => Promise<{ userId: string; name: string } | null>;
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
/** Общий стол проекта в базе зовётся так же, как личный; рядом в одной папке их надо различать */
const SHARED_DESK_TITLE = 'Общий рабочий стол';
export const NO_DISK = 'Диски и папки компьютера в браузере недоступны. Файлы лежат на сервере: «Проекты», «Мои файлы», «Общие».';

export class Refusal extends Error {
  constructor(public code: string, message: string) { super(message); }
}
export const notFound = (what = 'Папка или файл не найдены') => new Refusal('ENOENT', what);
export const CATALOG_READONLY = new Refusal('EACCES', 'Каталог ВЕЗА открыт только для чтения. Скопируйте файл в свою папку, если он нужен для работы.');
const ARCHIVED = new Refusal('EACCES', ARCHIVED_PROJECT_TEXT);

export type Row = any;
export interface Change {
  rootId: string; relativePath: string;
  /** Папка, чей список изменился, и сам файл */
  folderId?: string | null; fileId?: string;
  /** Изменилось личное: чужим окнам об этом не говорим */
  ownerId?: string | null;
}
export interface Ctx {
  user: any; prisma: any; mainAdminId: string | null; hidden: string[]; diskId: string; deps: ExplorerRpcDeps;
  /** Внешний проектировщик: «ВЕЗА (внутреннее)» для него не существует ни в списке, ни в поиске, ни по пути */
  designer: boolean;
  /** Проекты в архиве: их папки только для чтения */
  archived: Set<string>;
  /** Идёт отмена или повтор: само оно в стек отмены не пишется */
  replaying?: boolean;
  /** Что изменилось: уходит окнам других сотрудников и своему окну */
  changes: Change[];
}
/** Что нашлось по пути. `path` — путь с настоящими именами из базы */
export type Node =
  | { t: 'top'; rootId: string; path: '' }
  | { t: 'project'; rootId: string; path: string; project: Row }
  | { t: 'folder'; rootId: string; path: string; folder: Row }
  | { t: 'file'; rootId: string; path: string; file: Row; folder: Row | null }
  /** «Каталог ВЕЗА»: верх (section=null), раздел или файл раздела — не строки базы, а проекция каталога */
  | { t: 'cat'; rootId: string; path: string; section: 'docs' | 'assets' | null; entry?: CatalogEntry };
export interface Parent { projectId: string; folder: Row | null }

/** Всё о файле, кроме содержимого */
export const LIGHT = {
  id: true, version: true, name: true, size: true, type: true, scope: true, ownerId: true, folderId: true, filePath: true,
  createdById: true, updatedById: true, createdAt: true, updatedAt: true, deletedAt: true,
} as const;
/** Файлы, которые видит человек: вложения чата и недописанное лежат в той же таблице */
export const LIVE = { deletedAt: null, type: { not: 'CHAT_FILE' } } as const;

const iso = (value: unknown): string => value ? new Date(value as any).toISOString() : '';
export const isoOf = iso;
export const join = (base: string, name: string) => base ? `${base}/${name}` : name;
export const dirOf = (path: string) => path.split('/').slice(0, -1).join('/');
export const baseOf = (path: string) => path.split('/').pop() || '';

export function cleanName(raw: unknown): string {
  const problem = nameProblem(raw);
  if (problem) throw new Refusal('EINVAL', problem);
  return tidyName(raw);
}

export const folderEntry = (rootId: string, path: string, row: Row): WindowsFileEntry => ({
  name: row.name, relativePath: path, storage: 'windows', kind: 'directory', fileId: row.id, size: 0,
  modifiedAt: iso(row.updatedAt), linked: false, rootId, ...(row.system ? { system: true } : {}),
});
export const fileEntry = (rootId: string, path: string, row: Row): WindowsFileEntry => ({
  name: row.name, relativePath: path, storage: 'windows', kind: 'file', fileId: row.id, size: Number(row.size) || 0,
  modifiedAt: iso(row.updatedAt), createdAt: iso(row.createdAt), linked: false, rootId, ...(row.version ? { version: row.version } : {}),
});
export const catalogFileEntry = (rootId: string, path: string, e: CatalogEntry): WindowsFileEntry => ({
  name: e.name, relativePath: path, storage: 'windows', kind: 'file', fileId: `cat:${e.section}:${e.ref}`, size: e.size,
  modifiedAt: iso(e.modifiedAt), createdAt: iso(e.modifiedAt), linked: false, rootId,
});
export const projectEntry = (rootId: string, p: Row): WindowsFileEntry => ({ ...folderEntry(rootId, p.folderName, { id: p.id, name: p.folderName, updatedAt: p.createdAt }), system: true });
export const rootName = (rootId: string) => ROOTS.find((r) => r.id === rootId)?.name || '';
export const entryOf = (node: Node): WindowsFileEntry => {
  if (node.t === 'file') return fileEntry(node.rootId, node.path, node.file);
  if (node.t === 'folder') return { ...folderEntry(node.rootId, node.path, node.folder), name: node.path ? node.folder.name : rootName(node.rootId) };
  if (node.t === 'project') return projectEntry(node.rootId, node.project);
  if (node.t === 'cat' && node.entry) return catalogFileEntry(node.rootId, node.path, node.entry);
  const id = node.t === 'cat' ? `cat:${node.section || ''}` : node.rootId;
  return folderEntry(node.rootId, node.path, { id, name: baseOf(node.path) || rootName(node.rootId) });
};
/** Номер записи, которой соответствует место */
export const idOf = (node: Node): string => node.t === 'file' ? node.file.id : node.t === 'folder' ? node.folder.id : node.t === 'project' ? node.project.id : '';

// ── Поиск места по пути ───────────────────────────────────────────────────

/** Личный корень сотрудника заводится по требованию: пустой раздел ничего не плодит */
async function ensurePersonalRoot(c: Ctx): Promise<Row> {
  const where = { projectId: c.diskId, name: PERSONAL_NAME, system: true, scope: 'PERSONAL', ownerId: String(c.user.id), parentId: null };
  const find = () => c.prisma.folder.findFirst({ where, orderBy: { id: 'asc' } });
  const found = await find();
  if (found) return found;
  // Два окна открыли «Мои файлы» впервые одновременно: корень должен остаться один
  return c.prisma.$transaction(async (tx: any) => {
    await lockRows(tx, 'Project', [c.diskId]);
    return (await tx.folder.findFirst({ where, orderBy: { id: 'asc' } })) || tx.folder.create({ data: where });
  });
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
    if (taken.has(nameKey(folderName))) folderName = `${folderName} [${p.id}]`;
    taken.add(nameKey(folderName));
    return { ...p, folderName };
  });
  return named.sort((a, b) => a.folderName.localeCompare(b.folderName, 'ru'));
}

const isDesk = (row: Row) => !!row.system && row.name === DESK_FOLDER && !row.parentId;

/**
 * Рабочие столы в корне проекта: личный и общий зовутся в базе одинаково, а
 * Главный Администратор видит ещё и чужие. По пути нужны разные имена, поэтому
 * они отличаются здесь, а запись не трогается: на её имя опирается сам стол.
 */
async function nameDesks(c: Ctx, rows: Row[]): Promise<Row[]> {
  if (!rows.some(isDesk)) return rows;
  const foreign = [...new Set(rows.filter((r) => isDesk(r) && r.scope === 'PERSONAL' && r.ownerId !== String(c.user.id)).map((r) => r.ownerId).filter(Boolean))];
  const people: Row[] = foreign.length ? await c.prisma.user.findMany({ where: { id: { in: foreign } }, select: { id: true, name: true, symbol: true } }) : [];
  const who = new Map(people.map((u) => [u.id, u.name || u.symbol]));
  return rows.map((r) => {
    if (!isDesk(r)) return r;
    if (r.scope !== 'PERSONAL') return { ...r, name: SHARED_DESK_TITLE };
    return r.ownerId === String(c.user.id) ? r : { ...r, name: tidyName(`${DESK_FOLDER} (${String(who.get(r.ownerId) || r.ownerId).replace(/[\\/]/g, ' ')})`) };
  });
}

/** Живые подпапки: личное чужое в выборку не попадает. Рабочие столы — первыми */
export async function childFolders(c: Ctx, projectId: string, parentId: string | null): Promise<Row[]> {
  const rows: Row[] = await c.prisma.folder.findMany({
    where: { projectId, parentId, deletedAt: null, ...personalScopeWhere(c.user, c.mainAdminId) },
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
  });
  const seen = c.designer ? rows.filter((f) => !isInternalFolderName(f.name)) : rows;
  if (parentId) return seen;
  return (await nameDesks(c, seen)).sort((a, b) => Number(isDeskTitle(b)) - Number(isDeskTitle(a)));
}
const isDeskTitle = (r: Row) => !!r.system && (r.name.startsWith(DESK_FOLDER) || r.name === SHARED_DESK_TITLE);

export const childFiles = (c: Ctx, folderId: string, page: { skip?: number; take?: number } = {}): Promise<Row[]> => c.prisma.fileNode.findMany({
  where: { folderId, ...LIVE }, orderBy: [{ name: 'asc' }, { id: 'asc' }], select: LIGHT, ...page,
});

/** Файл по имени: сначала точное совпадение, потом без регистра. Папку на тысячи файлов целиком не читаем */
export async function fileByName(c: Ctx, folderId: string, name: string): Promise<Row | null> {
  const orderBy = [{ createdAt: 'asc' }, { id: 'asc' }];
  const near: Row[] = await c.prisma.fileNode.findMany({ where: { folderId, ...LIVE, name }, orderBy, select: LIGHT });
  const hit = near.find((f) => f.name === name) || near.find((f) => sameName(f.name, name));
  // MySQL сравнивает имена без регистра сам; у SQLite и PostgreSQL сверяем список имён
  if (hit || getDialect() === 'mysql') return hit || null;
  const names: Row[] = await c.prisma.fileNode.findMany({ where: { folderId, ...LIVE }, orderBy, select: { id: true, name: true } });
  const id = names.find((f) => sameName(f.name, name))?.id;
  return id ? c.prisma.fileNode.findUnique({ where: { id }, select: LIGHT }) : null;
}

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
    const rows = await childFolders(c, projectId, parentId);
    const folder = rows.find((f) => f.name === segments[i]) || rows.find((f) => sameName(f.name, segments[i]));
    if (folder) { node = { t: 'folder', rootId, path: join(node.path, folder.name), folder }; continue; }
    if (i === segments.length - 1 && node.t === 'folder') {
      const file = await fileByName(c, node.folder.id, segments[i]);
      if (file) { node = { t: 'file', rootId, path: join(node.path, file.name), file, folder: node.folder }; continue; }
    }
    throw notFound();
  }
  if (node.t === 'folder' && !(await canAccessFolder(c.prisma, c.user, node.folder.id))) throw notFound();
  if (node.t === 'file' && !(await canReadFile(c.prisma, c.user, node.file))) throw notFound();
  return node;
}

/**
 * Объект действия: по пути, но именно тот, который человек видел в списке.
 *
 * Путь — это имя, а имя могли за это время отдать другому файлу: коллега
 * переименовал «Расчёт.xlsx» и положил на его место новый. По одному пути
 * удалился бы чужой свежий файл. Поэтому окно присылает и номер строки: тот же
 * номер под новым именем действие находит, а чужой под старым не трогает.
 */
export async function resolveItem(c: Ctx, ref: WindowsFileRef, itemId?: unknown): Promise<Node> {
  const id = String(itemId ?? '');
  let node: Node | null = null;
  try { node = await resolve(c, ref); } catch (err) { if (!id || !(err instanceof Refusal) || err.code !== 'ENOENT') throw err; }
  if (node && (!id || id.startsWith('cat:') || node.t === 'cat' || node.t === 'top' || idOf(node) === id)) return node;
  const gone = notFound(`«${baseOf(ref.relativePath)}» переименовали, перенесли или удалили. Обновите список.`);
  const parent = await resolve(c, { rootId: ref.rootId, relativePath: dirOf(ref.relativePath) });
  if (parent.t !== 'folder' && parent.t !== 'project') throw gone;
  if (parent.t === 'folder') {
    const file = await c.prisma.fileNode.findFirst({ where: { id, folderId: parent.folder.id, ...LIVE }, select: LIGHT });
    if (file && await canReadFile(c.prisma, c.user, file)) return { t: 'file', rootId: ref.rootId, path: join(parent.path, file.name), file, folder: parent.folder };
  }
  const inside = asContainer(parent, false);
  const folder = (await childFolders(c, inside.projectId, inside.folder?.id ?? null)).find((f) => f.id === id);
  if (!folder || !(await canAccessFolder(c.prisma, c.user, folder.id))) throw gone;
  return { t: 'folder', rootId: ref.rootId, path: join(parent.path, folder.name), folder };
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

/**
 * Где лежит папка или файл с этим номером: ссылка «открыть папку» со стола, из
 * письма, из редактора знает номер, а окно ходит по пути. Невидимое — «не найдено».
 */
export async function locate(c: Ctx, target: { folderId?: unknown; fileId?: unknown }): Promise<{ folder: WindowsFileRef; entry: WindowsFileEntry }> {
  let folderId = String(target.folderId ?? '');
  let fileName = '';
  if (target.fileId) {
    const file = await c.prisma.fileNode.findFirst({ where: { id: String(target.fileId), ...LIVE }, select: LIGHT });
    if (!file?.folderId || !(await canReadFile(c.prisma, c.user, file))) throw notFound('Файл не найден. Возможно, его удалили.');
    folderId = file.folderId; fileName = file.name;
  }
  const gone = notFound('Папка не найдена. Возможно, её удалили.');
  const chain: Row[] = [];
  for (let id: string | null = folderId || null; id && chain.length < 100;) {
    const row: Row | null = await c.prisma.folder.findUnique({ where: { id } });
    if (!row || row.deletedAt) throw gone;
    chain.unshift(row); id = row.parentId;
  }
  if (!chain.length || !(await canAccessFolder(c.prisma, c.user, folderId))) throw gone;
  const top = chain[0];
  let rootId = PROJECTS_ROOT;
  let names: string[];
  if (top.projectId === c.diskId) {
    const shared = top.system && top.name === DISK_ROOT_FOLDER && top.scope !== 'PERSONAL';
    if (!shared && !(top.system && top.name === PERSONAL_NAME && top.ownerId === String(c.user.id))) throw gone;
    rootId = shared ? SHARED_ROOT : PERSONAL_ROOT;
    names = chain.slice(1).map((f) => f.name);
  } else {
    const project = (await visibleProjects(c)).find((p) => p.id === top.projectId);
    if (!project) throw gone;
    names = [project.folderName, (await nameDesks(c, [top]))[0].name, ...chain.slice(1).map((f) => f.name)];
  }
  const folder = { rootId, relativePath: names.join('/') };
  const node = await resolve(c, fileName ? { rootId, relativePath: join(folder.relativePath, fileName) } : folder);
  return { folder, entry: entryOf(node) };
}

// ── Права ─────────────────────────────────────────────────────────────────

/** Папка для нового содержимого: корень проекта и «Проекты» своих файлов не держат */
export const asContainer = (node: Node, forFile: boolean): Parent => {
  if (node.t === 'folder') return { projectId: node.folder.projectId, folder: node.folder };
  if (node.t === 'project' && !forFile) return { projectId: node.project.id, folder: null };
  if (node.t === 'project') throw new Refusal('EINVAL', 'Файлы кладутся в папки проекта. Откройте одну из них или создайте новую.');
  if (node.t === 'cat') throw CATALOG_READONLY;
  throw new Refusal('EINVAL', node.t === 'top' ? 'Здесь создаются только проекты — в разделе проектов, а не в Проводнике.' : 'Это не папка.');
};

/** Запись на общий диск — по праву «Общий диск» (то же правило, что deniedOnDisk в explorer.ts); личное и проекты — без него */
export function mayWriteHere(c: Ctx, projectId: string, scope: string | null | undefined): void {
  if (c.archived.has(projectId)) throw ARCHIVED;
  if (projectId === c.diskId && scope !== 'PERSONAL' && !c.deps.can(c.user, 'disk.write')) {
    throw new Refusal('EACCES', 'Общий диск открыт всем на чтение, а класть и удалять на нём — по праву «Общий диск». Его выдаёт администратор.');
  }
}

async function projectOfNode(node: Node): Promise<{ projectId: string; scope: string | null }> {
  if (node.t === 'cat') throw CATALOG_READONLY;
  if (node.t === 'project') return { projectId: node.project.id, scope: 'SHARED' };
  if (node.t === 'folder') return { projectId: node.folder.projectId, scope: node.folder.scope };
  if (node.t === 'file') return { projectId: node.folder?.projectId || '', scope: node.file.scope };
  return { projectId: '', scope: null };
}

export async function mayWriteNode(c: Ctx, node: Node): Promise<void> {
  const { projectId, scope } = await projectOfNode(node);
  mayWriteHere(c, projectId, scope);
  if (node.t === 'file' && !(await canWriteFile(c.prisma, c.user, node.file))) throw notFound();
}

/**
 * Что можно создать в открытой папке и почему нельзя. Окно узнаёт это вместе
 * со списком и гасит «Создать» и «Вставить» заранее: раньше человек набирал
 * имя, а отказ видел в самом конце.
 */
export async function accessOf(c: Ctx, node: Node): Promise<{ folders: boolean; files: boolean; reason: string }> {
  const no = (reason: string) => ({ folders: false, files: false, reason });
  try {
    if (node.t === 'file') return no('Это файл, а не папка.');
    asContainer(node, false);
    await mayWriteNode(c, node);
    if (!(await hasFeature(c.deps, c.user, 'files.upload'))) return no(UPLOAD_RIGHT_TEXT);
    if (node.t === 'project') return { folders: true, files: false, reason: 'Файлы кладутся в папки проекта. Откройте одну из них или создайте новую.' };
    return { folders: true, files: true, reason: '' };
  } catch (err) {
    if (err instanceof Refusal) return no(err.message);
    throw err;
  }
}

/** Раздел и владелец у нового содержимого — от папки, в которую оно ложится */
export const ownershipIn = (folder: Row | null): { scope: string; ownerId: string | null } =>
  folder?.scope === 'PERSONAL' ? { scope: 'PERSONAL', ownerId: folder.ownerId } : { scope: 'SHARED', ownerId: null };

// ── Имена и замок папки ───────────────────────────────────────────────────

/** Замок строк на время транзакции. SQLite пишет одним соединением, там транзакции и так идут по очереди */
export async function lockRows(tx: any, table: 'Folder' | 'Project', ids: string[]): Promise<void> {
  const dialect = getDialect();
  const wanted = [...new Set(ids.filter(Boolean))].sort();
  if (dialect === 'sqlite' || !wanted.length) return;
  const q = (name: string) => dialect === 'mysql' ? `\`${name}\`` : `"${name}"`;
  const marks = wanted.map((_, i) => dialect === 'mysql' ? '?' : `$${i + 1}`).join(', ');
  await tx.$queryRawUnsafe(`SELECT ${q('id')} FROM ${q(table)} WHERE ${q('id')} IN (${marks}) ORDER BY ${q('id')} FOR UPDATE`, ...wanted);
}

const isDeadlock = (err: any) => err?.code === 'P2034' || /deadlock|lock wait timeout|record has changed since last read|\b1213\b|\b1205\b|\b1020\b/i.test(String(err?.message || ''));

/**
 * Работа под замком папки: пока она идёт, никто другой в этой папке имя не
 * займёт. Внутри `work` база читается только через переданный контекст.
 * Взаимная блокировка двух серверов повторяется сама, человеку о ней не говорим.
 */
export async function withParent<T>(c: Ctx, parent: Parent, work: (inside: Ctx) => Promise<T>, also: { folders?: string[]; projects?: string[] } = {}): Promise<T> {
  const projects = [...(also.projects || []), ...(parent.folder ? [] : [parent.projectId])];
  for (let attempt = 1; ; attempt++) {
    try {
      return await c.prisma.$transaction(async (tx: any) => {
        await lockRows(tx, 'Project', projects);
        await lockRows(tx, 'Folder', [...(parent.folder ? [parent.folder.id] : []), ...(also.folders || [])]);
        if (parent.folder) {
          const alive = await tx.folder.findUnique({ where: { id: parent.folder.id }, select: { deletedAt: true } });
          if (!alive || alive.deletedAt) throw notFound('Папку, в которую вы кладёте, только что удалили.');
        }
        return work({ ...c, prisma: tx });
      }, { timeout: 120_000, maxWait: 15_000 });
    } catch (err) {
      if (attempt >= 4 || !isDeadlock(err)) throw err;
      await new Promise((r) => setTimeout(r, 40 * attempt + Math.random() * 60));
    }
  }
}

/** Занятые имена папки: ключ → номера. Два файла с одним именем могли остаться от прежних версий */
async function takenNames(c: Ctx, parent: Parent): Promise<Map<string, string[]>> {
  const folders = await childFolders(c, parent.projectId, parent.folder?.id ?? null);
  const files: Row[] = parent.folder ? await c.prisma.fileNode.findMany({ where: { folderId: parent.folder.id, ...LIVE }, select: { id: true, name: true } }) : [];
  const out = new Map<string, string[]>();
  for (const row of [...folders, ...files]) out.set(nameKey(row.name), [...(out.get(nameKey(row.name)) || []), row.id]);
  return out;
}

/** Имя занято? Сравнение без регистра, как в Windows */
export async function nameTaken(c: Ctx, parent: Parent, name: string, exceptId = ''): Promise<boolean> {
  // Скрытую папку проектировщик не видит, но занять её имя не должен
  if (c.designer && isInternalFolderName(name)) return true;
  const folders = await childFolders(c, parent.projectId, parent.folder?.id ?? null);
  if (folders.some((f) => f.id !== exceptId && sameName(f.name, name))) return true;
  if (!parent.folder) return false;
  if (getDialect() === 'mysql') {
    const near: Row[] = await c.prisma.fileNode.findMany({ where: { folderId: parent.folder.id, ...LIVE, name }, select: { id: true, name: true } });
    return near.some((f) => f.id !== exceptId && sameName(f.name, name));
  }
  return ((await takenNames(c, parent)).get(nameKey(name)) || []).some((id) => id !== exceptId);
}

export async function freeName(c: Ctx, parent: Parent, name: string): Promise<string> {
  if (!(await nameTaken(c, parent, name))) return name;
  const taken = new Set((await takenNames(c, parent)).keys());
  if (c.designer && isInternalFolderName(name)) taken.add(nameKey(name));
  return freeNameIn(name, taken);
}

export const occupied = (name: string) => new Refusal('EEXIST', `«${name}» уже есть в этой папке.`);

/** Имя для нового места под замком: занято — отказ или следующее свободное */
export async function claimName(c: Ctx, parent: Parent, name: string, ifTaken: 'refuse' | 'free', exceptId = ''): Promise<string> {
  if (!(await nameTaken(c, parent, name, exceptId))) return name;
  if (ifTaken === 'refuse') throw occupied(name);
  return freeName(c, parent, name);
}

/** Отметить изменение в папке `parent`: из этих отметок собираются ответ окну и событие остальным */
export function changed(c: Ctx, rootId: string, relativePath: string, parent?: Row | null, fileId?: string): void {
  c.changes.push({
    rootId, relativePath, folderId: parent?.id ?? null, ...(fileId ? { fileId } : {}),
    ownerId: rootId === PERSONAL_ROOT || parent?.scope === 'PERSONAL' ? parent?.ownerId || String(c.user.id) : null,
  });
}

/** Разослать отмеченное: общее — всем, личное — владельцу */
export function announceChanges(c: Ctx, client = ''): void {
  for (const change of c.changes) {
    announceFiles({ ...change, folderIds: [change.folderId], fileIds: [change.fileId], by: String(c.user.id), client });
  }
}

/** Контекст запроса: кто действует и что ему видно. Один на все маршруты Проводника */
export async function buildCtx(user: any, deps: ExplorerRpcDeps): Promise<Ctx> {
  const prisma = getPrisma();
  const [mainAdminId, hidden, diskId, archived] = await Promise.all([
    getMainAdminId(prisma), hiddenProjectIds(prisma, user), ensureDiskProject(),
    prisma.project.findMany({ where: { status: 'ARCHIVED' }, select: { id: true } }),
  ]);
  return { user, prisma, deps, changes: [], mainAdminId, hidden, diskId, designer: isExternalDesigner(user), archived: new Set(archived.map((p: any) => p.id)) };
}
