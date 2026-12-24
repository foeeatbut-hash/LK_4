/**
 * Скачивание из Проводника: файл как есть, папка или выделение — zip потоком.
 *
 * Одни и те же правила, что у списка (resolve из explorerRpc.ts): чужое
 * личное, закрытый проект и «ВЕЗА (внутреннее)» для проектировщика «не
 * найдены» и здесь, поэтому скачать то, что не видно в окне, нельзя ни по
 * пути, ни составив выделение вручную. Предпросмотр берёт те же байты с
 * inline=1; опасные для встроенного показа типы (SVG, HTML) всегда уходят
 * вложением и с песочницей.
 *
 * Архив — два шага: «билет» (список выбранного проверяется и запоминается в
 * базе на две минуты за этим сотрудником) и обычная ссылка на скачивание, которую
 * браузер ведёт сам: без загрузки архива в память страницы и без ограничения
 * длины адреса на большом выделении.
 */
import type { Express, Request, Response } from 'express';
import { randomUUID } from 'node:crypto';
import { fileParts, writeBuffer } from './fileChunks.js';
import { writeZip, zipLimitProblem, type ZipItem } from '../zipStream.js';
import { CATALOG_SECTIONS, catalogEntries, catalogRead } from '../explorerCatalog.js';
import {
  Refusal, buildCtx, childFiles, childFolders, join, resolve, type Ctx, type ExplorerRpcDeps, type Node,
} from '../explorerCore.js';

const STATUS: Record<string, number> = { ENOENT: 404, EACCES: 403, EBUSY: 423, EEXIST: 409, EINVAL: 400, E2BIG: 413, EOUTSIDE: 400 };
const MAX_ENTRIES = 20_000;
const MAX_DEPTH = 40;
const TICKET_MS = 2 * 60 * 1000;

const INLINE_TYPES: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp',
  pdf: 'application/pdf', txt: 'text/plain; charset=utf-8', md: 'text/plain; charset=utf-8', csv: 'text/plain; charset=utf-8',
  json: 'text/plain; charset=utf-8', xml: 'text/plain; charset=utf-8', log: 'text/plain; charset=utf-8',
};
const extOf = (name: string) => (name.includes('.') ? name.split('.').pop()!.toLowerCase() : '');

function fail(res: Response, err: any) {
  if (res.headersSent) { res.destroy(); return; }
  if (err instanceof Refusal) return res.status(STATUS[err.code] || 400).json({ error: err.message, code: err.code });
  console.warn('[explorer/download]', err?.message);
  return res.status(500).json({ error: 'Не удалось выполнить скачивание. Повторите позже.', code: 'EIO' });
}

/** Имя для заголовка: ASCII-запасное (старые браузеры и прокси) и настоящее в UTF-8 (RFC 5987) */
const contentName = (name: string) => {
  const ascii = name.replace(/[^\x20-\x7e]|["\\]/g, '_');
  return `filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name).replace(/['()]/g, escape)}`;
};

/** Содержимое узла-файла потоком кусков */
function readerOf(c: Ctx, node: Extract<Node, { t: 'file' | 'cat' }>): () => AsyncIterable<Buffer> {
  if (node.t === 'file') return () => fileParts(node.file);
  return async function* () { yield await catalogRead(c.prisma, node.entry!); };
}

/** Что войдёт в архив: файлы и папки поддерева с путями относительно выбранного */
async function collect(c: Ctx, node: Node, prefix: string, items: ZipItem[], depth = 0): Promise<void> {
  if (items.length > MAX_ENTRIES) throw new Refusal('E2BIG', `В выделении больше ${MAX_ENTRIES} файлов и папок: скачайте частями.`);
  if (depth > MAX_DEPTH) throw new Refusal('EINVAL', 'Слишком глубокая вложенность папок.');
  if (node.t === 'file') {
    items.push({ name: prefix, modified: new Date(node.file.updatedAt), size: Number(node.file.size) || 0, read: readerOf(c, node) });
    return;
  }
  if (node.t === 'cat') {
    if (node.entry) { items.push({ name: prefix, modified: node.entry.modifiedAt, size: node.entry.size, read: readerOf(c, node) }); return; }
    if (!node.section) {
      for (const s of CATALOG_SECTIONS) await collect(c, { t: 'cat', rootId: node.rootId, path: s.name, section: s.key }, `${prefix}${s.name}/`, items, depth + 1);
      return;
    }
    items.push({ name: `${prefix}`, modified: new Date(), });
    for (const e of await catalogEntries(c.prisma, node.section, c.deps.catalogDocsDirs?.() || [])) {
      items.push({ name: `${prefix}${e.name}`, modified: e.modifiedAt, size: e.size, read: async function* () { yield await catalogRead(c.prisma, e); } });
    }
    return;
  }
  if (node.t === 'top') throw new Refusal('EINVAL', 'Выберите папку или файлы: целый раздел одним архивом не скачивается.');
  const projectId = node.t === 'project' ? node.project.id : node.folder.projectId;
  const parentId = node.t === 'project' ? null : node.folder.id;
  items.push({ name: prefix, modified: new Date(node.t === 'project' ? node.project.createdAt : node.folder.updatedAt) });
  for (const f of await childFolders(c, projectId, parentId)) {
    await collect(c, { t: 'folder', rootId: node.rootId, path: join(node.path, f.name), folder: f }, `${prefix}${f.name}/`, items, depth + 1);
  }
  if (node.t === 'folder') {
    for (const f of await childFiles(c, node.folder.id)) {
      await collect(c, { t: 'file', rootId: node.rootId, path: join(node.path, f.name), file: f, folder: node.folder }, `${prefix}${f.name}`, items, depth + 1);
    }
  }
}

const leaf = (node: Node): string =>
  node.t === 'project' ? node.project.folderName : node.t === 'file' ? node.file.name : node.t === 'folder' ? node.folder.name
    : node.t === 'cat' ? (node.entry?.name || node.path.split('/').pop() || 'Каталог ВЕЗА') : 'Файлы';

/** Список записей архива по выбранному: одно имя на верхнем уровне, повтор получает « (2)» */
export async function zipItemsFor(c: Ctx, refs: Array<{ rootId: string; relativePath: string }>): Promise<{ items: ZipItem[]; name: string }> {
  if (!refs.length) throw new Refusal('EINVAL', 'Ничего не выбрано.');
  if (refs.length > 500) throw new Refusal('E2BIG', 'Выбрано больше 500 элементов: скачайте частями.');
  const items: ZipItem[] = [];
  const used = new Set<string>();
  let first = '';
  for (const ref of refs) {
    const node = await resolve(c, ref);
    let name = leaf(node);
    first ||= name;
    for (let n = 2; used.has(name.toLocaleLowerCase('ru')); n++) name = `${leaf(node).replace(/(\.[^.]+)?$/, ` (${n})$1`)}`;
    used.add(name.toLocaleLowerCase('ru'));
    await collect(c, node, node.t === 'file' || (node.t === 'cat' && node.entry) ? name : `${name}/`, items);
  }
  const archive = refs.length === 1 && items.length && items[0].name.endsWith('/') ? first : 'Файлы';
  return { items, name: `${archive.replace(/[\\/:*?"<>|]/g, '_')}.zip` };
}

/**
 * Билеты на архив — в базе, а не в памяти процесса (C22): серверов на одной базе
 * бывает несколько, и билет, выданный одним, должен открываться на другом. Строка
 * настроек сотрудника `explorer_zip_ticket:<номер>`; просроченные стираются при
 * выдаче следующего билета.
 */
const TICKET_KEY = 'explorer_zip_ticket:';
type Ticket = { refs: Array<{ rootId: string; relativePath: string }>; until: number };

async function saveTicket(prisma: any, userId: string, ticket: Ticket): Promise<string> {
  await prisma.appSetting.deleteMany({ where: { key: { startsWith: TICKET_KEY }, updatedAt: { lt: new Date(Date.now() - TICKET_MS) } } }).catch(() => {});
  const id = randomUUID();
  await prisma.appSetting.create({ data: { key: `${TICKET_KEY}${id}`, userId, value: JSON.stringify(ticket) } });
  return id;
}

async function readTicket(prisma: any, userId: string, id: string): Promise<Ticket | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const row = await prisma.appSetting.findFirst({ where: { key: `${TICKET_KEY}${id}`, userId } });
  if (!row) return null;
  try {
    const t = JSON.parse(row.value) as Ticket;
    return Array.isArray(t?.refs) && Number(t.until) >= Date.now() ? t : null;
  } catch { return null; }
}

export function registerExplorerDownloadRoutes(app: Express, deps: ExplorerRpcDeps): void {

  /** Файл: обычное скачивание или (inline=1) показ в окне */
  app.get('/api/explorer/download', async (req: Request, res: Response) => {
    const user = (req as any).authUser;
    if (!user?.id) return res.status(401).json({ error: 'Требуется вход в систему' });
    try {
      const c = await buildCtx(user, deps);
      const node = await resolve(c, { rootId: String(req.query.rootId || ''), relativePath: String(req.query.path || '') });
      if (node.t !== 'file' && !(node.t === 'cat' && node.entry)) throw new Refusal('EINVAL', 'Это папка: для неё есть скачивание архивом.');
      const name = node.t === 'file' ? node.file.name : node.entry!.name;
      const modified = new Date(node.t === 'file' ? node.file.updatedAt : node.entry!.modifiedAt);
      const size = node.t === 'file' ? Number(node.file.size) || 0 : node.entry!.size;
      const etag = `"${node.t === 'file' ? node.file.id : node.entry!.ref}-${size}-${modified.getTime()}"`;
      const inlineType = INLINE_TYPES[extOf(name)];
      const inline = req.query.inline === '1' && !!inlineType;
      res.setHeader('ETag', etag);
      res.setHeader('Cache-Control', 'private, no-cache');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      if (req.headers['if-none-match'] === etag) return res.status(304).end();
      res.setHeader('Content-Type', inline ? inlineType : 'application/octet-stream');
      res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; ${contentName(name)}`);
      // Встроенный показ — только картинки, PDF и простой текст, и без права исполнять что-либо
      if (inline) res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'");
      if (node.t === 'cat') { res.end(await catalogRead(c.prisma, node.entry!)); return; }
      for await (const part of fileParts(node.file)) {
        if (res.destroyed) return;
        await writeBuffer(res, part);
      }
      res.end();
    } catch (err) { fail(res, err); }
  });

  /** Шаг 1 архива: выбранное проверяется сейчас, а скачивается по ссылке-билету */
  app.post('/api/explorer/zip-ticket', async (req: Request, res: Response) => {
    const user = (req as any).authUser;
    if (!user?.id) return res.status(401).json({ error: 'Требуется вход в систему' });
    try {
      const raw = Array.isArray(req.body?.refs) ? req.body.refs : [];
      const refs = raw.map((r: any) => ({ rootId: String(r?.rootId || ''), relativePath: String(r?.relativePath || '') }));
      const c = await buildCtx(user, deps);
      const { items, name } = await zipItemsFor(c, refs);
      const problem = zipLimitProblem(items);
      if (problem) throw new Refusal('E2BIG', problem);
      const id = await saveTicket(c.prisma, String(user.id), { refs, until: Date.now() + TICKET_MS });
      res.json({ ticket: id, name, entries: items.length, url: `/api/explorer/zip/${id}` });
    } catch (err) { fail(res, err); }
  });

  /** Шаг 2: архив потоком. Права проверяются заново — за две минуты их могли отозвать */
  app.get('/api/explorer/zip/:ticket', async (req: Request, res: Response) => {
    const user = (req as any).authUser;
    if (!user?.id) return res.status(401).json({ error: 'Требуется вход в систему' });
    try {
      const c = await buildCtx(user, deps);
      // Чужой билет — как устаревший: номер другого сотрудника ничего не открывает
      const t = await readTicket(c.prisma, String(user.id), String(req.params.ticket));
      if (!t) throw new Refusal('ENOENT', 'Ссылка на архив устарела: нажмите «Скачать» ещё раз.');
      const { items, name } = await zipItemsFor(c, t.refs);
      const problem = zipLimitProblem(items);
      if (problem) throw new Refusal('E2BIG', problem);
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; ${contentName(name)}`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'no-store');
      await writeZip(items, (part) => writeBuffer(res, part), () => !res.destroyed);
      res.end();
    } catch (err) { fail(res, err); }
  });
}
