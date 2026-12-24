/**
 * Корзина Проводника: 30 дней удалённое можно вернуть, потом его стирает уборка.
 *
 * Каждый объект обрабатывается сам по себе: отказ по одному не обрывает
 * остальные, а человек получает список того, что не вышло, и почему.
 */
import {
  LIVE, Refusal, claimName, isoOf, mayWriteHere, nameTaken, notFound, withParent, type Ctx, type Parent, type Row, visibleProjects,
} from './explorerCore.js';
import { announceFiles } from './explorerEvents.js';
import { canAccessFolder, canWriteFile, hiddenFromDesigner, personalScopeWhere } from './fileAccess.js';
import { eraseFile, eraseFolderTree, trashedAncestors } from './projectFolders.js';

/** Сколько показываем в окне; очистка берёт всё */
const SHOWN = 2000;

const FILE_FIELDS = { id: true, name: true, size: true, folderId: true, deletedAt: true, scope: true, ownerId: true } as const;

/** Путь прежнего места словами: «Проект / 02 Расчёты / Воздуховоды» */
async function pathsOf(c: Ctx, folderIds: Array<string | null>): Promise<Map<string, string>> {
  const known = new Map<string, Row>();
  let level = [...new Set(folderIds.filter((id): id is string => !!id))];
  while (level.length) {
    const next = new Set<string>();
    for (let i = 0; i < level.length; i += 400) {
      const rows: Row[] = await c.prisma.folder.findMany({ where: { id: { in: level.slice(i, i + 400) } }, select: { id: true, name: true, parentId: true, projectId: true, scope: true, system: true } });
      for (const r of rows) { known.set(r.id, r); if (r.parentId && !known.has(r.parentId)) next.add(r.parentId); }
    }
    level = [...next].filter((id) => !known.has(id));
  }
  const projects = new Map((await visibleProjects(c)).map((p) => [p.id, p.folderName]));
  const out = new Map<string, string>();
  for (const id of known.keys()) {
    const names: string[] = [];
    let row: Row | undefined = known.get(id);
    let top: Row | undefined;
    for (let depth = 0; row && depth < 100; depth++) { top = row; names.unshift(row.name); row = row.parentId ? known.get(row.parentId) : undefined; }
    if (top?.projectId === c.diskId) { if (top.system) names.shift(); names.unshift(top.scope === 'PERSONAL' ? 'Мои файлы' : 'Общие'); }
    else names.unshift(projects.get(top?.projectId) || 'Проект');
    out.set(id, names.join(' / '));
  }
  return out;
}

export async function recycleItems(c: Ctx, skip = 0, take = SHOWN) {
  const scope = personalScopeWhere(c.user, c.mainAdminId);
  const inProject = c.hidden.length ? { projectId: { notIn: c.hidden } } : {};
  let folders: Row[] = await c.prisma.folder.findMany({
    where: { deletedAt: { not: null }, system: false, ...inProject, AND: [scope, { OR: [{ parentId: null }, { parent: { deletedAt: null } }] }] },
    include: { project: { select: { name: true } } }, orderBy: [{ deletedAt: 'desc' }, { id: 'asc' }], skip, take,
  });
  let files: Row[] = await c.prisma.fileNode.findMany({
    where: { ...LIVE, deletedAt: { not: null }, folder: { deletedAt: null, ...inProject }, ...scope },
    select: FILE_FIELDS, orderBy: [{ deletedAt: 'desc' }, { id: 'asc' }], skip, take,
  });
  if (c.designer) {
    // Проектировщику «внутреннее» не показывается и в корзине: проверка идёт по предкам, а не по имени
    const hidden = new Map<string, boolean>();
    const isHidden = async (id: string) => { if (!hidden.has(id)) hidden.set(id, await hiddenFromDesigner(c.prisma, c.user, id)); return hidden.get(id)!; };
    const keepFolders: Row[] = []; const keepFiles: Row[] = [];
    for (const f of folders) if (!(await isHidden(f.id))) keepFolders.push(f);
    for (const f of files) if (!(await isHidden(f.folderId))) keepFiles.push(f);
    folders = keepFolders; files = keepFiles;
  }
  const paths = await pathsOf(c, [...folders.map((f) => f.parentId), ...files.map((f) => f.folderId)]);
  return [
    ...folders.map((f) => ({ id: `d:${f.id}`, name: f.name, location: paths.get(f.parentId) || f.project?.name || '', deletedAt: isoOf(f.deletedAt) || null, size: null, kind: 'directory' as const })),
    ...files.map((f) => ({ id: `f:${f.id}`, name: f.name, location: paths.get(f.folderId) || '', deletedAt: isoOf(f.deletedAt) || null, size: Number(f.size) || 0, kind: 'file' as const })),
  ].sort((a, b) => String(b.deletedAt).localeCompare(String(a.deletedAt)));
}

/** Номера корзины проверяются так же, как пути: чужое и скрытое — «не найдено» */
async function recycleTarget(c: Ctx, id: string): Promise<{ file?: Row; folder?: Row; home?: Row }> {
  const [kind, rowId] = [id.slice(0, 2), id.slice(2)];
  const gone = notFound('Этого объекта в корзине уже нет: его вернули или стёрли.');
  if (kind === 'f:') {
    const file = await c.prisma.fileNode.findUnique({ where: { id: rowId }, select: { ...FILE_FIELDS, type: true, createdById: true } });
    if (!file?.deletedAt || !(await canWriteFile(c.prisma, c.user, { ...file, deletedAt: null }))) throw gone;
    const home = file.folderId ? await c.prisma.folder.findUnique({ where: { id: file.folderId } }) : null;
    if (!home || !(await canAccessFolder(c.prisma, c.user, home.id))) throw gone;
    mayWriteHere(c, home.projectId, home.scope);
    return { file, home };
  }
  const folder = kind === 'd:' ? await c.prisma.folder.findUnique({ where: { id: rowId } }) : null;
  if (!folder?.deletedAt || folder.system || !(await canAccessFolder(c.prisma, c.user, folder.id))) throw gone;
  mayWriteHere(c, folder.projectId, folder.scope);
  return { folder };
}

interface Outcome { done: number; failed: Array<{ id: string; name: string; message: string }>; renamed: Array<{ from: string; to: string }> }

/** Пройти по объектам: отказ запоминается, остальные идут дальше. Не вышло ничего — это отказ целиком */
async function each(ids: string[], work: (id: string, out: Outcome) => Promise<void>): Promise<Outcome> {
  const out: Outcome = { done: 0, failed: [], renamed: [] };
  let first: Refusal | null = null;
  for (const id of ids) {
    try { await work(id, out); out.done++; }
    catch (err) {
      if (!(err instanceof Refusal)) throw err;
      first ||= err;
      out.failed.push({ id, name: '', message: err.message });
    }
  }
  if (first && !out.done) throw first;
  return out;
}

export async function recycleRestore(c: Ctx, ids: string[]): Promise<Outcome> {
  const touched: Array<{ folderId: string | null; fileId?: string; ownerId: string | null }> = [];
  const out = await each(ids, async (id, result) => {
    const { file, folder, home } = await recycleTarget(c, id);
    const row = (file || folder)!;
    const parentId: string | null = file ? file.folderId : folder!.parentId;
    const inBin = await trashedAncestors(c.prisma, parentId);
    if (inBin.length) throw new Refusal('EINVAL', `Сначала восстановите папку «${inBin[inBin.length - 1].name}», в которой лежал${file ? ' файл' : 'а эта папка'}.`);
    const parentRow = home || (parentId ? await c.prisma.folder.findUnique({ where: { id: parentId } }) : null);
    const parent: Parent = { projectId: parentRow?.projectId || folder!.projectId, folder: parentRow };
    const name = await withParent(c, parent, async (inside) => {
      // Пока объект лежал в корзине, его имя могли занять: возвращается рядом, под свободным
      const free = await nameTaken(inside, parent, row.name) ? await claimName(inside, parent, row.name, 'free') : row.name;
      const table = file ? inside.prisma.fileNode : inside.prisma.folder;
      const back = await table.updateMany({ where: { id: row.id, deletedAt: { not: null } }, data: { deletedAt: null, deletedById: null, name: free } });
      if (!back.count) throw notFound('Этого объекта в корзине уже нет: его вернули или стёрли.');
      return free;
    });
    if (name !== row.name) result.renamed.push({ from: row.name, to: name });
    touched.push({ folderId: parentId, ...(file ? { fileId: file.id } : {}), ownerId: row.scope === 'PERSONAL' ? row.ownerId : null });
  });
  // Своё окно перечитает всё, что открыто; остальным хватит номеров папок
  c.changes.push({ rootId: '*', relativePath: '', ownerId: String(c.user.id) });
  for (const t of touched) announceFiles({ folderIds: [t.folderId], fileIds: [t.fileId], ownerId: t.ownerId, by: String(c.user.id) });
  return out;
}

export async function recyclePurge(c: Ctx, ids: string[]): Promise<Outcome> {
  return each(ids, async (id) => {
    const { file, folder } = await recycleTarget(c, id);
    if (file) await eraseFile(c.prisma, file.id); else await eraseFolderTree(c.prisma, folder!.id);
  });
}

/** «Очистить корзину»: всё, что человек в ней видит, порциями; что стереть нельзя — остаётся и называется */
export async function recycleEmpty(c: Ctx): Promise<Outcome> {
  const total: Outcome = { done: 0, failed: [], renamed: [] };
  const stuck = new Set<string>();
  for (;;) {
    const batch = (await recycleItems(c, 0, 500 + stuck.size)).filter((i) => !stuck.has(i.id));
    if (!batch.length) break;
    const names = new Map(batch.map((i) => [i.id, i.name]));
    for (const item of batch) {
      try { await recyclePurge(c, [item.id]); total.done++; }
      catch (err) {
        if (!(err instanceof Refusal)) throw err;
        stuck.add(item.id);
        // Коллега стёр или вернул то же самое раньше нас — это не отказ
        if (err.code !== 'ENOENT') total.failed.push({ id: item.id, name: names.get(item.id) || '', message: err.message });
      }
    }
  }
  return total;
}
