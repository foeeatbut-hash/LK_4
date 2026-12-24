/**
 * Поиск Проводника по именам: папка со всем, что внутри.
 *
 * Дерево папок читается одним запросом, файлы — пачками с условиями прямо в
 * базе. Прежний обход спрашивал базу по два раза на каждую папку, бросал поиск
 * после пяти тысяч имён и не смотрел на дату и размер.
 *
 * Слова запроса ищутся все, в любом порядке: «расчёт П1» найдёт «П1 расчет
 * воздуховодов.xlsx». «е» и «ё» здесь равны: человек ищет, а не называет.
 * Маска со звёздочкой («*.dwg») сверяется с именем целиком.
 */
import type { WindowsFileEntry, WindowsFilesRequest } from '../filesystem/contracts.js';
import {
  LIGHT, LIVE, childFolders, catalogFileEntry, fileEntry, folderEntry, join, projectEntry, resolve, visibleProjects, type Ctx, type Node, type Row,
} from './explorerCore.js';
import { getDialect } from './ddl.js';
import { personalScopeWhere } from './fileAccess.js';
import { isInternalFolderName } from './explorerNames.js';
import { catalogEntries, CATALOG_SECTIONS } from './explorerCatalog.js';

const MAX_HITS = 500;
/** Дольше человек не ждёт: отдаём найденное и говорим, что искали не везде */
const MAX_MS = 15_000;

const plain = (s: string) => s.normalize('NFC').toLocaleLowerCase('ru').replace(/ё/gu, 'е');

export function nameMatcher(query: string): (name: string) => boolean {
  const q = plain(query.trim());
  if (!q) return () => true;
  if (/[*?]/u.test(q)) {
    const re = new RegExp(`^${q.replace(/[.+^${}()|[\]\\]/gu, '\\$&').replace(/\*+/gu, '.*').replace(/\?/gu, '.')}$`, 'u');
    return (name) => re.test(plain(name));
  }
  const words = q.split(/\s+/u);
  return (name) => { const n = plain(name); return words.every((w) => n.includes(w)); };
}

type Hit = WindowsFileEntry & { parentPath: string };
interface Place { row: Row; path: string }

export async function search(c: Ctx, req: Extract<WindowsFilesRequest, { action: 'search' }>) {
  const started = Date.now();
  const start = await resolve(c, req.ref);
  const f = req.filters || {};
  const matches = nameMatcher(String(req.query || ''));
  const extensions = (f.extensions || []).map((e) => e.toLowerCase().replace(/^\./, ''));
  const maxHits = Math.max(1, Math.min(MAX_HITS, req.limits?.hits || MAX_HITS));
  const from = f.modifiedFrom ? new Date(f.modifiedFrom) : null;
  const to = f.modifiedTo ? new Date(f.modifiedTo) : null;
  const hits: Hit[] = [];
  let scanned = 0;
  let reason: 'complete' | 'limit-hits' | 'limit-time' = 'complete';
  const full = () => { if (hits.length > maxHits) reason = 'limit-hits'; else if (Date.now() - started > MAX_MS) reason = 'limit-time'; return reason !== 'complete'; };

  const fits = (entry: WindowsFileEntry): boolean => {
    if (!matches(entry.name)) return false;
    const at = entry.modifiedAt ? new Date(entry.modifiedAt).getTime() : 0;
    if (from && at < from.getTime()) return false;
    if (to && at > to.getTime()) return false;
    // Размер и расширение бывают только у файла
    if (entry.kind === 'directory') return !extensions.length && f.sizeMin === undefined && f.sizeMax === undefined;
    if (f.sizeMin !== undefined && entry.size < f.sizeMin) return false;
    if (f.sizeMax !== undefined && entry.size > f.sizeMax) return false;
    return !extensions.length || (entry.name.includes('.') && extensions.includes(entry.name.split('.').pop()!.toLowerCase()));
  };
  const take = (entry: WindowsFileEntry, parentPath: string) => { scanned++; if (f.kind !== (entry.kind === 'directory' ? 'file' : 'directory') && fits(entry)) hits.push({ ...entry, parentPath }); };

  if (start.t === 'cat') await searchCatalog(c, start, take);
  else if (start.t !== 'file') {
    const places = await placesUnder(c, start, take);
    if (f.kind !== 'directory') await searchFiles(places);
  }

  async function searchFiles(places: Place[]): Promise<void> {
    // Первое слово отсекает лишнее уже в базе; точную сверку всё равно делает matches.
    // Регистр кириллицы умеет сравнивать только MySQL, остальным базам отдаём всё
    const word = getDialect() === 'mysql' ? String(req.query || '').trim().split(/[\s*?]+/u).sort((a, b) => b.length - a.length)[0] || '' : '';
    const where = {
      ...LIVE,
      ...(word && !/[%_\\ёеЁЕ]/u.test(word) ? { name: { contains: word } } : {}),
      ...(from || to ? { updatedAt: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } } : {}),
      ...(f.sizeMin !== undefined || f.sizeMax !== undefined ? { size: { ...(f.sizeMin !== undefined ? { gte: Math.min(2 ** 31 - 1, f.sizeMin) } : {}), ...(f.sizeMax !== undefined ? { lte: Math.min(2 ** 31 - 1, f.sizeMax) } : {}) } } : {}),
    };
    const byId = new Map(places.map((p) => [p.row.id, p.path]));
    const folderIds = [...byId.keys()];
    for (let i = 0; i < folderIds.length && !full(); i += 300) {
      for (let last = ''; !full();) {
        const rows: Row[] = await c.prisma.fileNode.findMany({
          where: { ...where, folderId: { in: folderIds.slice(i, i + 300) }, ...(last ? { id: { gt: last } } : {}) }, orderBy: { id: 'asc' }, take: 2000, select: LIGHT,
        });
        for (const row of rows) { const parentPath = byId.get(row.folderId)!; take(fileEntry(start.rootId, join(parentPath, row.name), row), parentPath); }
        if (rows.length < 2000) break;
        last = rows[rows.length - 1].id;
      }
    }
  }

  const collator = new Intl.Collator('ru', { numeric: true });
  hits.sort((a, b) => Number(b.kind === 'directory') - Number(a.kind === 'directory') || collator.compare(a.name, b.name) || collator.compare(a.parentPath, b.parentPath));
  return { requestId: req.requestId, hits: hits.slice(0, maxHits), done: true, scanned, elapsedMs: Date.now() - started, reason };
}

/** Все видимые папки под местом поиска с их путями; сами папки тоже сверяются с запросом */
async function placesUnder(c: Ctx, start: Exclude<Node, { t: 'cat' | 'file' }>, take: (entry: WindowsFileEntry, parentPath: string) => void): Promise<Place[]> {
  const out: Place[] = [];
  const add = (entries: Place[], parentPath: string) => { for (const p of entries) { take(folderEntry(start.rootId, p.path, p.row), parentPath); } };
  const projects = start.t === 'top' ? await visibleProjects(c) : start.t === 'project' ? [start.project] : [];
  const projectIds = start.t === 'folder' ? [start.folder.projectId] : projects.map((p) => p.id);
  const children = new Map<string, Row[]>();
  for (let i = 0; i < projectIds.length; i += 300) {
    const rows: Row[] = await c.prisma.folder.findMany({
      where: { projectId: { in: projectIds.slice(i, i + 300) }, deletedAt: null, parentId: { not: null }, ...personalScopeWhere(c.user, c.mainAdminId) }, orderBy: { name: 'asc' },
    });
    for (const r of rows) if (!c.designer || !isInternalFolderName(r.name)) children.set(r.parentId, [...(children.get(r.parentId) || []), r]);
  }
  const walk = (queue: Place[]) => {
    const seen = new Set<string>();
    for (let at = 0; at < queue.length; at++) {
      const place = queue[at];
      if (seen.has(place.row.id)) continue;
      seen.add(place.row.id); out.push(place);
      const inside = (children.get(place.row.id) || []).map((row) => ({ row, path: join(place.path, row.name) }));
      add(inside, place.path);
      queue.push(...inside);
    }
  };
  if (start.t === 'folder') { walk([{ row: start.folder, path: start.path }]); return out; }
  for (const p of projects) {
    const path = start.t === 'project' ? start.path : p.folderName;
    if (start.t === 'top') take(projectEntry(start.rootId, p), '');
    const tops = (await childFolders(c, p.id, null)).map((row) => ({ row, path: join(path, row.name) }));
    add(tops, path);
    walk(tops);
  }
  return out;
}

async function searchCatalog(c: Ctx, start: Extract<Node, { t: 'cat' }>, take: (entry: WindowsFileEntry, parentPath: string) => void): Promise<void> {
  if (start.entry) return;
  for (const s of CATALOG_SECTIONS.filter((x) => !start.section || x.key === start.section)) {
    if (!start.section) take(folderEntry(start.rootId, s.name, { id: `cat:${s.key}`, name: s.name }), '');
    for (const e of await catalogEntries(c.prisma, s.key, c.deps.catalogDocsDirs?.() || [])) take(catalogFileEntry(start.rootId, join(s.name, e.name), e), s.name);
  }
}
