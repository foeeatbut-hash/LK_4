import type { Express, Response } from 'express';
import { createHash } from 'node:crypto';
import {
  designerMayAccess,
  isInternalFolderName,
  type StorageErrorCode,
  type StorageResponse,
} from '@veza/core';
import { broadcast, getPrisma } from '../context.js';
import { requireService, type ServiceKeyStore, type ServiceRequest } from '../service/keys.js';
import type { ServiceOutbox } from '../service/outbox.js';
import { fileBytes, fileParts, writeBuffer } from './fileChunks.js';
import { isArchivedProject } from '../explorerNames.js';
import { getFolderTemplate, getUploadLimit } from '../projectFolders.js';
import { ensureVersionTable, MAX_VERSION_BYTES, saveVersionBefore, trimVersions } from '../fileVersions.js';
import { ensureOfficeRevisionTable, isIssuedOfficeFile } from '../officeRevisions.js';
import { writeZip, zipLimitProblem, type ZipItem } from '../zipStream.js';

export interface ServiceStorageDeps {
  keyStore: ServiceKeyStore;
  outbox: ServiceOutbox;
  chunkBytes: () => Promise<number>;
}

type OpName =
  | 'list' | 'read' | 'upload' | 'mkdir' | 'rename' | 'move' | 'trash' | 'versions'
  | 'stat' | 'download' | 'createFolder' | 'delete';

interface ServiceStorageBody {
  designerId?: string;
  projectId?: string;
  projectIds?: string[];
  operation?: OpName;
  path?: string;
  args?: Record<string, unknown>;
}

interface UploadMeta {
  key: string; projectId: string; folderId: string; name: string;
  mode: 'new' | 'replace'; replaceId?: string; piece: number; lastModified: number;
}

const UPLOAD_DEPT = 'SERVICE_UPLOAD';
const FORBIDDEN_RE = /[\\/:*?"<>|]/u;
const BASE64_RE = /^[A-Za-z0-9+/]*={0,2}$/;
const STALE_MS = 24 * 60 * 60 * 1000;
const INLINE_TYPES: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
  webp: 'image/webp', bmp: 'image/bmp', pdf: 'application/pdf',
  txt: 'text/plain; charset=utf-8', csv: 'text/plain; charset=utf-8',
};

class StorageErr extends Error {
  constructor(public code: StorageErrorCode, message: string, public status = 400) {
    super(message);
  }
}

const STATUS_BY_CODE: Record<StorageErrorCode, number> = {
  unauthorized: 401, forbidden: 403, not_found: 404, conflict: 409, invalid_request: 400, internal: 500,
};

const designerKey = (userId: string) => `designer:${userId}`;
const uploadedByOf = (createdById: string | null | undefined): 'designer' | 'veza' =>
  typeof createdById === 'string' && createdById.startsWith('designer:') ? 'designer' : 'veza';
const sameName = (a: string, b: string) => a.localeCompare(b, 'ru', { sensitivity: 'base' }) === 0;
const extOf = (name: string) => (name.includes('.') ? name.split('.').pop()!.toLowerCase() : '');
const contentName = (name: string) => {
  const ascii = name.replace(/[^\x20-\x7e]|["\\]/g, '_');
  return `filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name).replace(/['()]/g, escape)}`;
};

function cleanName(raw: unknown): string {
  const s = String(raw ?? '').trim();
  if (!s || s === '.' || s === '..' || FORBIDDEN_RE.test(s) || s.length > 200) {
    throw new StorageErr('invalid_request', 'Недопустимое имя файла или папки.', 400);
  }
  if (isInternalFolderName(s)) {
    throw new StorageErr('forbidden', 'Доступ к внутренней папке запрещён.', 403);
  }
  return s;
}

function normSubpath(projectId: string, rawPath: string): string {
  const trimmed = rawPath.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (!trimmed || trimmed === projectId) return '';
  return trimmed.startsWith(`${projectId}/`) ? trimmed.slice(projectId.length + 1) : trimmed;
}

function assertPathAccess(projectId: string, subPath: string, allowedIds: readonly string[]): string[] {
  const full = subPath ? `${projectId}/${subPath}` : projectId;
  if (!designerMayAccess(full, allowedIds)) {
    throw new StorageErr('forbidden', 'Доступ к указанному пути запрещён.', 403);
  }
  return subPath ? subPath.split('/').filter(Boolean) : [];
}

function sendOk<T>(res: Response, data: T): void {
  const body: StorageResponse<T> = { ok: true, data };
  res.json(body);
}

function sendErr(res: Response, err: unknown): void {
  if (res.headersSent) { res.destroy(); return; }
  if (err instanceof StorageErr) {
    const body: StorageResponse = { ok: false, error: { code: err.code, message: err.message } };
    res.status(err.status || STATUS_BY_CODE[err.code]).json(body);
    return;
  }
  const msg = err instanceof Error ? err.message : 'Внутренняя ошибка хранилища.';
  res.status(500).json({ ok: false, error: { code: 'internal', message: msg } } satisfies StorageResponse);
}

export function registerServiceStorageRoutes(app: Express, deps: ServiceStorageDeps): void {
  const guard = requireService('lkout_to_lkin', deps.keyStore);

  async function visibleFolders(prisma: any, projectId: string, parentId: string | null): Promise<any[]> {
    const rows: any[] = await prisma.folder.findMany({
      where: { projectId, parentId, deletedAt: null, scope: 'SHARED' },
      orderBy: { name: 'asc' },
    });
    return rows.filter((f) => !isInternalFolderName(f.name));
  }

  async function visibleFiles(prisma: any, folderId: string): Promise<any[]> {
    return prisma.fileNode.findMany({
      where: { folderId, deletedAt: null, scope: 'SHARED', type: { not: 'CHAT_FILE' } },
      orderBy: { name: 'asc' },
    });
  }

  async function assertFolderVisible(prisma: any, projectDbId: string, folderId: string): Promise<any> {
    let curId: string | null = folderId;
    let leaf: any = null;
    for (let depth = 0; curId && depth < 64; depth++) {
      const f = await prisma.folder.findUnique({ where: { id: curId } });
      if (!f || f.deletedAt || f.projectId !== projectDbId || f.scope !== 'SHARED') {
        throw new StorageErr('not_found', 'Папка не найдена.', 404);
      }
      if (isInternalFolderName(f.name)) {
        throw new StorageErr('forbidden', 'Доступ к внутренней папке запрещён.', 403);
      }
      if (!leaf) leaf = f;
      curId = f.parentId;
    }
    if (!leaf) throw new StorageErr('not_found', 'Папка не найдена.', 404);
    return leaf;
  }

  async function resolveByPath(prisma: any, projectDbId: string, segments: string[]): Promise<
    | { kind: 'root' } | { kind: 'folder'; folder: any } | { kind: 'file'; file: any; folder: any }
  > {
    let curFolder: any = null;
    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i];
      if (isInternalFolderName(seg)) throw new StorageErr('forbidden', 'Доступ к внутренней папке запрещён.', 403);
      const folders = await visibleFolders(prisma, projectDbId, curFolder?.id ?? null);
      const hit = folders.find((f) => sameName(f.name, seg));
      if (hit) { curFolder = hit; continue; }
      if (i === segments.length - 1 && curFolder) {
        const files = await visibleFiles(prisma, curFolder.id);
        const file = files.find((f) => sameName(f.name, seg));
        if (file) return { kind: 'file', file, folder: curFolder };
      }
      throw new StorageErr('not_found', 'Файл или папка не найдены.', 404);
    }
    return curFolder ? { kind: 'folder', folder: curFolder } : { kind: 'root' };
  }

  async function resolveFileById(prisma: any, projectDbId: string, fileId: string): Promise<{ file: any; folder: any }> {
    const file = await prisma.fileNode.findUnique({ where: { id: fileId } });
    if (!file || file.deletedAt || file.type === 'CHAT_FILE' || !file.folderId) {
      throw new StorageErr('not_found', 'Файл не найден.', 404);
    }
    const folder = await assertFolderVisible(prisma, projectDbId, file.folderId);
    return { file, folder };
  }

  async function nameTaken(prisma: any, projectDbId: string, folderId: string | null, name: string, exceptId = ''): Promise<boolean> {
    const folders = await visibleFolders(prisma, projectDbId, folderId);
    const files = folderId ? await visibleFiles(prisma, folderId) : [];
    return [...folders, ...files].some((r) => r.id !== exceptId && sameName(r.name, name));
  }

  async function freeName(prisma: any, projectDbId: string, folderId: string | null, name: string): Promise<string> {
    if (!(await nameTaken(prisma, projectDbId, folderId, name))) return name;
    const dot = name.lastIndexOf('.');
    const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
    for (let i = 2; i < 1000; i++) {
      const next = `${stem} (${i})${ext}`;
      if (!(await nameTaken(prisma, projectDbId, folderId, next))) return next;
    }
    throw new StorageErr('conflict', 'Не удалось подобрать свободное имя.', 409);
  }

  /**
   * Проектировщик меняет только своё (S10): удалять ему можно лишь загруженные им
   * файлы, и подменить содержимое, переименовать или унести чужой файл ВЕЗА — то же
   * удаление другими словами. Папку — если она не системная, не папка шаблона
   * проекта (верхний уровень с именем из шаблона) и внутри только его файлы.
   */
  const OWN_ONLY = 'Проектировщик меняет только загруженные им файлы. Файлы ВЕЗА и других участников не заменяются, не переименовываются и не переносятся.';
  async function assertOwnFolder(prisma: any, folder: any, dKey: string): Promise<void> {
    if (folder.system) throw new StorageErr('forbidden', 'Это системная папка — её нельзя переименовать или перенести.', 403);
    if (!folder.parentId) {
      const template = await getFolderTemplate(prisma);
      if (template.some((item: any) => sameName(String(item.name), String(folder.name)))) {
        throw new StorageErr('forbidden', 'Это папка шаблона проекта — её нельзя переименовать или перенести.', 403);
      }
    }
    let level = [folder.id];
    for (let depth = 0; level.length; depth++) {
      if (depth > 64) throw new StorageErr('invalid_request', 'Слишком глубокая вложенность папок.', 400);
      const foreign = await prisma.fileNode.count({ where: { folderId: { in: level }, type: { not: 'CHAT_FILE' }, NOT: { createdById: dKey } } });
      if (foreign) throw new StorageErr('forbidden', OWN_ONLY, 403);
      level = (await prisma.folder.findMany({ where: { parentId: { in: level } }, select: { id: true } })).map((f: any) => f.id);
    }
  }

  function emitFileEvent(type: string, externalProjectId: string, actorUserId: string, subjectId: string, payload: Record<string, unknown>): void {
    broadcast('explorer:changed', { projectId: externalProjectId, type, ...payload });
    deps.outbox.enqueue({
      type: type as import('@veza/core').DomainEvent['type'],
      actor: { id: actorUserId, role: 'designer' },
      at: new Date().toISOString(),
      projectId: externalProjectId,
      subject: { kind: 'file', id: subjectId },
      visibility: 'all',
      payload,
    });
  }

  function formatEntry(row: any, kind: 'folder' | 'file', relPath: string) {
    return {
      id: String(row.id), kind, name: String(row.name), path: relPath,
      size: kind === 'file' ? Number(row.size) || 0 : 0,
      updatedAt: new Date(row.updatedAt || row.createdAt).toISOString(),
      uploadedBy: kind === 'file' ? uploadedByOf(row.createdById) : undefined,
      canDelete: kind === 'file' ? uploadedByOf(row.createdById) === 'designer' : false,
    };
  }

  app.post('/api/service/storage', guard, async (req: ServiceRequest, res: Response) => {
    try {
      const actor = req.serviceActor;
      if (!actor || actor.kind !== 'designer') {
        throw new StorageErr('forbidden', 'Операция доступна только от имени проектировщика.', 403);
      }
      const body = (req.body ?? {}) as ServiceStorageBody;
      const projectId = String(body.projectId ?? '').trim();
      const projectIds = Array.isArray(body.projectIds)
        ? body.projectIds.filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
        : [];
      if (!projectId || !projectIds.includes(projectId)) {
        throw new StorageErr('forbidden', 'Проект недоступен для данного проектировщика.', 403);
      }

      const rawOp = body.operation;
      const op = rawOp === 'download' ? 'read' : rawOp === 'createFolder' ? 'mkdir' : rawOp === 'delete' ? 'trash' : rawOp;
      const args = (body.args && typeof body.args === 'object' ? body.args : {}) as Record<string, unknown>;
      const subPath = normSubpath(projectId, String(body.path ?? ''));
      const segments = assertPathAccess(projectId, subPath, projectIds);

      const prisma = getPrisma();
      const project = await prisma.project.findFirst({ where: { externalId: projectId } });
      if (!project) throw new StorageErr('not_found', 'Папка проекта ещё не создана в LKIN.', 404);

      const isWrite = op === 'upload' || op === 'mkdir' || op === 'rename' || op === 'move' || op === 'trash';
      if (isWrite && isArchivedProject(project)) {
        throw new StorageErr('forbidden', 'Проект в архиве: файлы доступны только для чтения.', 403);
      }
      const dKey = designerKey(actor.userId);

      if (op === 'list') {
        const query = typeof args.query === 'string' ? args.query.trim().toLowerCase() : '';
        if (query) {
          const matches: ReturnType<typeof formatEntry>[] = [];
          const walk = async (parentId: string | null, prefix: string, depth: number): Promise<void> => {
            if (depth > 32 || matches.length >= 200) return;
            for (const f of await visibleFolders(prisma, project.id, parentId)) {
              const p = prefix ? `${prefix}/${f.name}` : f.name;
              if (f.name.toLowerCase().includes(query)) matches.push(formatEntry(f, 'folder', p));
              await walk(f.id, p, depth + 1);
            }
            if (parentId) {
              for (const fl of await visibleFiles(prisma, parentId)) {
                const p = prefix ? `${prefix}/${fl.name}` : fl.name;
                if (fl.name.toLowerCase().includes(query)) matches.push(formatEntry(fl, 'file', p));
              }
            }
          };
          await walk(null, '', 0);
          return sendOk(res, { projectId, path: '', entries: matches });
        }
        const target = args.folderId
          ? { kind: 'folder' as const, folder: await assertFolderVisible(prisma, project.id, String(args.folderId)) }
          : await resolveByPath(prisma, project.id, segments);
        if (target.kind === 'file') throw new StorageErr('invalid_request', 'Указан файл, а не папка.', 400);
        const parentId = target.kind === 'folder' ? target.folder.id : null;
        const prefix = subPath;
        const folders = (await visibleFolders(prisma, project.id, parentId)).map((f) =>
          formatEntry(f, 'folder', prefix ? `${prefix}/${f.name}` : f.name),
        );
        const files = parentId
          ? (await visibleFiles(prisma, parentId)).map((fl) =>
              formatEntry(fl, 'file', prefix ? `${prefix}/${fl.name}` : fl.name),
            )
          : [];
        return sendOk(res, { projectId, path: prefix, entries: [...folders, ...files] });
      }

      if (op === 'stat') {
        const target = args.fileId
          ? { kind: 'file' as const, ...(await resolveFileById(prisma, project.id, String(args.fileId))) }
          : await resolveByPath(prisma, project.id, segments);
        if (target.kind === 'root') return sendOk(res, { id: project.id, kind: 'folder', name: project.name, path: '' });
        return sendOk(res, formatEntry(target.kind === 'file' ? target.file : target.folder, target.kind, subPath));
      }

      if (op === 'read') {
        if (args.zip === true) {
          const target = args.folderId
            ? { kind: 'folder' as const, folder: await assertFolderVisible(prisma, project.id, String(args.folderId)) }
            : await resolveByPath(prisma, project.id, segments);
          if (target.kind === 'file') throw new StorageErr('invalid_request', 'Для одного файла архив не требуется.', 400);
          const items: ZipItem[] = [];
          const collect = async (parentId: string | null, prefix: string, depth: number): Promise<void> => {
            if (depth > 32) throw new StorageErr('invalid_request', 'Слишком глубокая вложенность папок.', 400);
            for (const f of await visibleFolders(prisma, project.id, parentId)) {
              items.push({ name: `${prefix}${f.name}/`, modified: new Date(f.updatedAt || f.createdAt) });
              await collect(f.id, `${prefix}${f.name}/`, depth + 1);
            }
            if (parentId) {
              for (const fl of await visibleFiles(prisma, parentId)) {
                items.push({ name: `${prefix}${fl.name}`, modified: new Date(fl.updatedAt || fl.createdAt), size: Number(fl.size) || 0, read: () => fileParts(fl) });
              }
            }
          };
          const startId = target.kind === 'folder' ? target.folder.id : null;
          const arcName = `${(target.kind === 'folder' ? target.folder.name : project.name).replace(FORBIDDEN_RE, '_')}.zip`;
          await collect(startId, '', 0);
          const problem = zipLimitProblem(items);
          if (problem) throw new StorageErr('invalid_request', problem, 413);
          res.setHeader('Content-Type', 'application/zip');
          res.setHeader('Content-Disposition', `attachment; ${contentName(arcName)}`);
          res.setHeader('X-Content-Type-Options', 'nosniff');
          await writeZip(items, (part) => writeBuffer(res, part));
          res.end();
          return;
        }
        const resolved = args.fileId
          ? await resolveFileById(prisma, project.id, String(args.fileId))
          : await (async () => {
              const t = await resolveByPath(prisma, project.id, segments);
              if (t.kind !== 'file') throw new StorageErr('invalid_request', 'Указана папка, а не файл.', 400);
              return t;
            })();
        const file = resolved.file;
        const inlineType = INLINE_TYPES[extOf(file.name)];
        const inline = args.inline === true && Boolean(inlineType);
        res.setHeader('Content-Type', inline ? inlineType : 'application/octet-stream');
        res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; ${contentName(file.name)}`);
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Cache-Control', 'private, no-cache');
        if (inline) res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'; img-src 'self' data:");
        for await (const part of fileParts(file)) {
          if (res.destroyed) return;
          await writeBuffer(res, part);
        }
        res.end();
        return;
      }

      if (op === 'upload') {
        const phase = String(args.phase ?? '');
        if (phase === 'start') {
          const target = await resolveByPath(prisma, project.id, segments);
          if (target.kind !== 'folder') throw new StorageErr('invalid_request', 'Файлы загружаются в подпапку проекта.', 400);
          const name = cleanName(args.name);
          const size = Number(args.size);
          const lastModified = Number(args.lastModified) || 0;
          const conflict = ['replace', 'keep', 'skip'].includes(String(args.conflict)) ? String(args.conflict) : 'keep';
          if (!Number.isInteger(size) || size < 0) throw new StorageErr('invalid_request', 'Некорректный размер файла.', 400);
          const limit = await getUploadLimit(prisma);
          if (size > limit) throw new StorageErr('invalid_request', 'Файл превышает предел загрузки.', 413);

          const key = createHash('sha1').update([dKey, projectId, target.folder.id, name, size, lastModified].join('|')).digest('hex');
          const openRows: any[] = await prisma.fileNode.findMany({ where: { type: 'CHAT_FILE', department: UPLOAD_DEPT, createdById: dKey } });
          for (const old of openRows) {
            if (Date.now() - new Date(old.createdAt).getTime() > STALE_MS) {
              await prisma.fileChunk.deleteMany({ where: { fileId: old.id } });
              await prisma.fileNode.deleteMany({ where: { id: old.id } });
            } else {
              try {
                const m = JSON.parse(old.origin || '{}') as UploadMeta;
                if (m.key === key) {
                  const have = (await prisma.fileChunk.findMany({ where: { fileId: old.id }, select: { idx: true }, orderBy: { idx: 'asc' } })).map((r: any) => r.idx);
                  return sendOk(res, { uploadId: old.id, name: m.name, chunkBytes: m.piece, have, resumed: true });
                }
              } catch { /* ignore */ }
            }
          }

          let finalName = name;
          let mode: UploadMeta['mode'] = 'new';
          let replaceId: string | undefined;
          const sameFile = (await visibleFiles(prisma, target.folder.id)).find((f) => sameName(f.name, name));
          if (sameFile) {
            if (conflict === 'skip') return sendOk(res, { skipped: true, name: sameFile.name });
            if (conflict === 'replace') {
              if (sameFile.createdById !== dKey) throw new StorageErr('forbidden', `${OWN_ONLY} Выберите «оставить оба».`, 403);
              await ensureOfficeRevisionTable();
              if (await isIssuedOfficeFile(prisma, sameFile.id)) throw new StorageErr('forbidden', 'Утверждённый документ нельзя заменить.', 403);
              mode = 'replace'; replaceId = sameFile.id; finalName = sameFile.name;
            } else {
              finalName = await freeName(prisma, project.id, target.folder.id, name);
            }
          } else if (await nameTaken(prisma, project.id, target.folder.id, name)) {
            finalName = await freeName(prisma, project.id, target.folder.id, name);
          }

          const piece = Math.max(64 * 1024, await deps.chunkBytes());
          const meta: UploadMeta = { key, projectId, folderId: target.folder.id, name: finalName, mode, replaceId, piece, lastModified };
          const node = await prisma.fileNode.create({
            data: { name: finalName, type: 'CHAT_FILE', department: UPLOAD_DEPT, filePath: `/service-upload/${dKey}/${key}`, size, createdById: dKey, content: null, origin: JSON.stringify(meta) },
          });
          return sendOk(res, { uploadId: node.id, name: finalName, chunkBytes: piece, have: [], resumed: false });
        }

        const uploadId = String(args.uploadId ?? '');
        const node = uploadId ? await prisma.fileNode.findUnique({ where: { id: uploadId } }) : null;
        if (!node || node.type !== 'CHAT_FILE' || node.department !== UPLOAD_DEPT || node.createdById !== dKey) {
          throw new StorageErr('not_found', 'Сессия загрузки не найдена.', 404);
        }
        const meta = JSON.parse(node.origin || '{}') as UploadMeta;
        if (meta.projectId !== projectId) throw new StorageErr('forbidden', 'Загрузка относится к другому проекту.', 403);

        if (phase === 'chunk') {
          const total = Math.max(1, Math.ceil(Number(node.size) / meta.piece));
          const idx = Number(args.idx);
          const data = String(args.data ?? '');
          if (!Number.isInteger(idx) || idx < 0 || idx >= total || (Number(node.size) > 0 && (!data || data.length % 4 !== 0 || !BASE64_RE.test(data)))) {
            throw new StorageErr('invalid_request', 'Некорректные данные куска.', 400);
          }
          const bytes = Buffer.from(data, 'base64');
          const expected = Number(node.size) === 0 ? 0 : idx === total - 1 ? Number(node.size) - idx * meta.piece : meta.piece;
          if (bytes.length !== expected) throw new StorageErr('invalid_request', 'Размер куска не совпал.', 400);
          const sha = typeof args.sha256 === 'string' ? args.sha256.trim().toLowerCase() : '';
          if (sha && sha !== createHash('sha256').update(bytes).digest('hex')) throw new StorageErr('conflict', 'Контрольная сумма куска не совпала.', 409);
          await prisma.fileChunk.upsert({ where: { fileId_idx: { fileId: node.id, idx } }, create: { fileId: node.id, idx, data: bytes }, update: { data: bytes } });
          return sendOk(res, { idx, bytes: bytes.length });
        }

        if (phase === 'done') {
          const folder = await assertFolderVisible(prisma, project.id, meta.folderId);
          const total = Number(node.size) === 0 ? 0 : Math.ceil(Number(node.size) / meta.piece);
          // Номера кусков — без содержимого; размер — пачками: все куски разом в памяти до 2–4 ГБ роняли сервер
          const chunks: any[] = await prisma.fileChunk.findMany({ where: { fileId: node.id }, orderBy: { idx: 'asc' }, select: { idx: true } });
          if (chunks.length !== total || chunks.some((c, i) => c.idx !== i)) throw new StorageErr('conflict', 'Файл загружен не полностью.', 409);
          let sum = 0;
          for (let from = 0; from < total; from += 4) {
            const rows: any[] = await prisma.fileChunk.findMany({ where: { fileId: node.id, idx: { gte: from, lt: from + 4 } }, select: { data: true } });
            for (const r of rows) sum += Buffer.from(r.data).length;
          }
          if (sum !== Number(node.size)) throw new StorageErr('conflict', 'Итоговый размер не совпал.', 409);

          let saved: any;
          if (meta.mode === 'replace' && meta.replaceId) {
            const { file: victim } = await resolveFileById(prisma, project.id, meta.replaceId);
            if (victim.createdById !== dKey) throw new StorageErr('forbidden', OWN_ONLY, 403);
            await ensureVersionTable();
            const before = Number(victim.size) <= MAX_VERSION_BYTES ? await fileBytes(victim) : null;
            await prisma.$transaction(async (tx: any) => {
              // «Выпущен ли» и сверка — внутри транзакции (S10, S17): проверка на start
              // была минуты назад, за это время документ могли выпустить или сохранить
              const claim = await tx.fileNode.updateMany({ where: { id: victim.id, updatedAt: victim.updatedAt, deletedAt: null }, data: { updatedAt: new Date(Math.max(Date.now(), new Date(victim.updatedAt).getTime() + 1)) } });
              if (!claim.count) throw new StorageErr('conflict', 'Файл изменили, пока шла загрузка. Загрузите его ещё раз.', 409);
              await ensureOfficeRevisionTable();
              if (await isIssuedOfficeFile(tx, victim.id)) throw new StorageErr('forbidden', 'Утверждённый документ нельзя заменить.', 403);
              if (before) await saveVersionBefore(tx, { fileId: victim.id, before, beforeSha: createHash('sha256').update(before).digest('hex'), userId: dKey });
              await tx.fileChunk.deleteMany({ where: { fileId: victim.id } });
              await tx.fileChunk.updateMany({ where: { fileId: node.id }, data: { fileId: victim.id } });
              saved = await tx.fileNode.update({ where: { id: victim.id }, data: { size: sum, content: null, updatedById: dKey } });
              await tx.fileNode.delete({ where: { id: node.id } });
            });
            await trimVersions(prisma, victim.id);
          } else {
            const finalName = (await nameTaken(prisma, project.id, folder.id, meta.name)) ? await freeName(prisma, project.id, folder.id, meta.name) : meta.name;
            saved = await prisma.fileNode.update({
              where: { id: node.id },
              data: { name: finalName, type: 'FILE', department: 'Unassigned', filePath: `/explorer/${finalName}`, origin: 'lkout', folderId: folder.id, scope: 'SHARED', ownerId: null, updatedById: dKey, content: null },
            });
          }
          const entry = formatEntry(saved, 'file', subPath ? `${subPath}/${saved.name}` : saved.name);
          emitFileEvent('file.uploaded', projectId, actor.userId, saved.id, { fileId: saved.id, name: saved.name, size: sum });
          return sendOk(res, entry);
        }
        throw new StorageErr('invalid_request', 'Ожидается этап start, chunk или done.', 400);
      }

      if (op === 'mkdir') {
        const parent = await resolveByPath(prisma, project.id, segments);
        if (parent.kind === 'file') throw new StorageErr('invalid_request', 'Нельзя создать папку внутри файла.', 400);
        const name = cleanName(args.name);
        const parentId = parent.kind === 'folder' ? parent.folder.id : null;
        if (await nameTaken(prisma, project.id, parentId, name)) throw new StorageErr('conflict', 'Папка или файл с таким именем уже существует.', 409);
        const created = await prisma.folder.create({ data: { name, projectId: project.id, parentId, scope: 'SHARED', ownerId: null } });
        const entry = formatEntry(created, 'folder', subPath ? `${subPath}/${created.name}` : created.name);
        emitFileEvent('file.folder_created', projectId, actor.userId, created.id, { folderId: created.id, name: created.name });
        return sendOk(res, entry);
      }

      if (op === 'rename') {
        const target = args.fileId
          ? { kind: 'file' as const, ...(await resolveFileById(prisma, project.id, String(args.fileId))) }
          : await resolveByPath(prisma, project.id, segments);
        if (target.kind === 'root') throw new StorageErr('forbidden', 'Корень проекта переименовывается в карточке проекта.', 403);
        const nextName = cleanName(args.newName ?? args.name);
        const parentId = target.kind === 'file' ? target.folder.id : target.folder.parentId;
        const selfId = target.kind === 'file' ? target.file.id : target.folder.id;
        if (await nameTaken(prisma, project.id, parentId, nextName, selfId)) throw new StorageErr('conflict', 'Имя уже занято.', 409);
        let updated: any;
        if (target.kind === 'file' && target.file.createdById !== dKey) throw new StorageErr('forbidden', OWN_ONLY, 403);
        if (target.kind === 'folder') await assertOwnFolder(prisma, target.folder, dKey);
        if (target.kind === 'file') {
          await ensureOfficeRevisionTable();
          if (await isIssuedOfficeFile(prisma, target.file.id)) throw new StorageErr('forbidden', 'Утверждённый документ нельзя переименовать.', 403);
          updated = await prisma.fileNode.update({ where: { id: target.file.id }, data: { name: nextName, updatedById: dKey } });
        } else {
          updated = await prisma.folder.update({ where: { id: target.folder.id }, data: { name: nextName } });
        }
        emitFileEvent('file.renamed', projectId, actor.userId, selfId, { id: selfId, kind: target.kind, name: nextName });
        return sendOk(res, formatEntry(updated, target.kind, nextName));
      }

      if (op === 'move') {
        const src = args.fileId
          ? { kind: 'file' as const, ...(await resolveFileById(prisma, project.id, String(args.fileId))) }
          : await resolveByPath(prisma, project.id, segments);
        if (src.kind === 'root') throw new StorageErr('forbidden', 'Корень проекта нельзя переместить.', 403);
        const dstSub = normSubpath(projectId, String(args.targetPath ?? ''));
        const dstSegs = assertPathAccess(projectId, dstSub, projectIds);
        const dst = await resolveByPath(prisma, project.id, dstSegs);
        if (dst.kind === 'file') throw new StorageErr('invalid_request', 'Назначение должно быть папкой.', 400);
        if (src.kind === 'file' && dst.kind === 'root') throw new StorageErr('invalid_request', 'Файл нельзя поместить в корень проекта без подпапки.', 400);
        const dstParentId = dst.kind === 'folder' ? dst.folder.id : null;
        if (src.kind === 'folder') {
          let cur: string | null = dstParentId;
          while (cur) {
            if (cur === src.folder.id) throw new StorageErr('invalid_request', 'Нельзя переместить папку внутрь самой себя.', 400);
            cur = (await prisma.folder.findUnique({ where: { id: cur }, select: { parentId: true } }))?.parentId ?? null;
          }
        }
        if (src.kind === 'file') {
          if (src.file.createdById !== dKey) throw new StorageErr('forbidden', OWN_ONLY, 403);
          await ensureOfficeRevisionTable();
          if (await isIssuedOfficeFile(prisma, src.file.id)) throw new StorageErr('forbidden', 'Утверждённый документ нельзя перенести.', 403);
        } else {
          await assertOwnFolder(prisma, src.folder, dKey);
        }
        const origName = src.kind === 'file' ? src.file.name : src.folder.name;
        const selfId = src.kind === 'file' ? src.file.id : src.folder.id;
        const finalName = (await nameTaken(prisma, project.id, dstParentId, origName, selfId)) ? await freeName(prisma, project.id, dstParentId, origName) : origName;
        const updated = src.kind === 'file'
          ? await prisma.fileNode.update({ where: { id: src.file.id }, data: { folderId: dstParentId!, name: finalName, updatedById: dKey } })
          : await prisma.folder.update({ where: { id: src.folder.id }, data: { parentId: dstParentId, name: finalName } });
        emitFileEvent('file.moved', projectId, actor.userId, selfId, { id: selfId, kind: src.kind, name: finalName, targetPath: dstSub });
        return sendOk(res, formatEntry(updated, src.kind, dstSub ? `${dstSub}/${finalName}` : finalName));
      }

      if (op === 'trash') {
        const target = args.fileId
          ? { kind: 'file' as const, ...(await resolveFileById(prisma, project.id, String(args.fileId))) }
          : await resolveByPath(prisma, project.id, segments);
        if (target.kind !== 'file') throw new StorageErr('forbidden', 'Проектировщик может удалять только загруженные им файлы.', 403);
        if (target.file.createdById !== dKey) throw new StorageErr('forbidden', 'Нельзя удалить файл, загруженный другим пользователем или ВЕЗА.', 403);
        await prisma.fileNode.update({ where: { id: target.file.id }, data: { deletedAt: new Date(), deletedById: dKey } });
        emitFileEvent('file.deleted', projectId, actor.userId, target.file.id, { fileId: target.file.id, name: target.file.name });
        return sendOk(res, { id: target.file.id, deleted: true });
      }

      if (op === 'versions') {
        const resolved = args.fileId
          ? await resolveFileById(prisma, project.id, String(args.fileId))
          : await (async () => {
              const t = await resolveByPath(prisma, project.id, segments);
              if (t.kind !== 'file') throw new StorageErr('invalid_request', 'Указана папка, а не файл.', 400);
              return t;
            })();
        await ensureVersionTable();
        const rows: any[] = await prisma.fileVersion.findMany({
          where: { fileId: resolved.file.id }, orderBy: { version: 'desc' },
          select: { id: true, version: true, size: true, createdAt: true, createdById: true },
        });
        return sendOk(res, {
          fileId: resolved.file.id,
          versions: rows.map((v) => ({ id: v.id, version: v.version, size: Number(v.size) || 0, createdAt: new Date(v.createdAt).toISOString(), uploadedBy: uploadedByOf(v.createdById) })),
        });
      }

      throw new StorageErr('invalid_request', `Неизвестная операция: ${String(rawOp ?? '')}`, 400);
    } catch (err) {
      sendErr(res, err);
    }
  });
}
