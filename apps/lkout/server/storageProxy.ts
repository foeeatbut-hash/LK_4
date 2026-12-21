import type { IncomingMessage, ServerResponse } from 'node:http';
import { Readable } from 'node:stream';
import { randomUUID } from 'node:crypto';
import {
  encodeActor,
  SERVICE_CALL_TIMEOUT_MS,
  type ActorRef,
  type ServiceHeaders,
  type StorageErrorCode,
  type StorageResponse,
} from '@veza/core';
import type { ServiceClient } from './service/client';
import type { ServiceKeyStore } from './service/keys';
import type { MockDbState } from '../src/api/mockDb';
import type { UserProfile } from '../src/types/domain';

export interface StorageProxyDeps {
  lkinUrl: string;
  serviceClient: ServiceClient;
  serviceKeyStore: ServiceKeyStore;
  getDb: () => MockDbState;
  getSessionUser: (req: IncomingMessage) => { token: string; userId: string } | null;
  isVezaStaff: (user: UserProfile) => boolean;
  readBody: (req: IncomingMessage) => Promise<string>;
  sendJson: (res: ServerResponse, status: number, body: unknown) => void;
}

const RPC_TO_OP: Record<string, { operation: string; phase?: 'start' | 'chunk' | 'done' }> = {
  projectFilesList: { operation: 'list' },
  projectFilesStat: { operation: 'stat' },
  projectFilesMkdir: { operation: 'mkdir' },
  projectFilesRename: { operation: 'rename' },
  projectFilesMove: { operation: 'move' },
  projectFilesTrash: { operation: 'trash' },
  projectFilesVersions: { operation: 'versions' },
  projectFilesUploadStart: { operation: 'upload', phase: 'start' },
  projectFilesUploadChunk: { operation: 'upload', phase: 'chunk' },
  projectFilesUploadDone: { operation: 'upload', phase: 'done' },
};

const READ_OPERATIONS = new Set(['list', 'stat', 'versions']);
const SAFE_INLINE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp', 'application/pdf']);

const UNAVAILABLE_MSG = 'Файлы временно недоступны';
const HTTP_BY_CODE: Record<StorageErrorCode, number> = {
  unauthorized: 401, forbidden: 403, not_found: 404, conflict: 409, invalid_request: 400, internal: 502,
};

export function isProjectFilesRpc(name: string): boolean {
  return Object.prototype.hasOwnProperty.call(RPC_TO_OP, name);
}

function memberProjectIds(db: MockDbState, user: UserProfile): string[] {
  return db.projects
    .filter((p) => p.ownerUserId === user.id || (Array.isArray(p.invitedUserIds) && p.invitedUserIds.includes(user.id)) || (Boolean(p.orgId) && p.orgId === user.orgId))
    .map((p) => p.id);
}

function authDesigner(req: IncomingMessage, res: ServerResponse, deps: StorageProxyDeps): { user: UserProfile; actor: ActorRef; projectIds: string[] } | null {
  const session = deps.getSessionUser(req);
  if (!session) { deps.sendJson(res, 401, { ok: false, code: 'UNAUTHORIZED', message: 'Требуется вход в кабинет.' }); return null; }
  const db = deps.getDb();
  const user = db.users.find((u) => u.id === session.userId);
  if (!user || deps.isVezaStaff(user)) { deps.sendJson(res, 403, { ok: false, code: 'FORBIDDEN', message: 'Доступ запрещён.' }); return null; }
  return { user, actor: { kind: 'designer', userId: user.id, orgId: user.orgId }, projectIds: memberProjectIds(db, user) };
}

export async function handleProjectFilesRpc(req: IncomingMessage, res: ServerResponse, name: string, deps: StorageProxyDeps): Promise<void> {
  if (req.method !== 'POST') { deps.sendJson(res, 405, { ok: false, code: 'VALIDATION', message: 'Нужен POST.' }); return; }
  const auth = authDesigner(req, res, deps);
  if (!auth) return;

  let payload: Record<string, unknown> = {};
  try {
    const raw = await deps.readBody(req);
    const parsed = raw ? (JSON.parse(raw) as { args?: unknown[] }) : {};
    const first = Array.isArray(parsed.args) ? parsed.args[0] : parsed;
    if (first && typeof first === 'object' && !Array.isArray(first)) payload = first as Record<string, unknown>;
  } catch {
    deps.sendJson(res, 400, { ok: false, code: 'VALIDATION', message: 'Неверный формат запроса.' });
    return;
  }

  const projectId = String(payload.projectId ?? '').trim();
  if (!projectId || !auth.projectIds.includes(projectId)) {
    deps.sendJson(res, 403, { ok: false, code: 'FORBIDDEN', message: 'Нет доступа к проекту.' });
    return;
  }

  const spec = RPC_TO_OP[name];
  // Роль «наблюдатель» читает файлы, но не меняет: загрузка, перенос, переименование и удаление закрыты.
  if (!READ_OPERATIONS.has(spec.operation) && auth.user.role === 'designer_viewer') {
    deps.sendJson(res, 403, { ok: false, code: 'FORBIDDEN', message: 'У роли «наблюдатель» файлы доступны только для чтения.' });
    return;
  }
  const { projectId: _pid, path: relPath, ...restArgs } = payload;
  const storageBody = {
    serviceKey: deps.serviceKeyStore.getOutgoingKey('lkout_to_lkin'),
    designerId: auth.user.id, projectId, projectIds: auth.projectIds,
    operation: spec.operation, path: typeof relPath === 'string' ? relPath : '',
    args: spec.phase ? { ...restArgs, phase: spec.phase } : restArgs,
  };

  try {
    const result = await deps.serviceClient.serviceCall<StorageResponse>('/api/service/storage', storageBody, auth.actor, {
      retryDelaysMs: spec.operation === 'list' || spec.operation === 'versions' ? [300, 700] : [],
    });
    const body = result.data;
    if (result.ok && body && body.ok) { deps.sendJson(res, 200, { ok: true, value: body.data }); return; }
    if (result.status >= 500 || !body || typeof body !== 'object') {
      deps.sendJson(res, 503, { ok: false, code: 'LKIN_UNAVAILABLE', message: UNAVAILABLE_MSG });
      return;
    }
    const err = !body.ok ? body.error : { code: 'internal' as StorageErrorCode, message: UNAVAILABLE_MSG };
    deps.sendJson(res, HTTP_BY_CODE[err.code] ?? 400, { ok: false, code: err.code.toUpperCase(), message: err.message });
  } catch {
    deps.sendJson(res, 503, { ok: false, code: 'LKIN_UNAVAILABLE', message: UNAVAILABLE_MSG });
  }
}

export async function handleProjectFileStream(req: IncomingMessage, res: ServerResponse, projectId: string, fileId: string, url: URL, deps: StorageProxyDeps): Promise<void> {
  if (req.method !== 'GET') { deps.sendJson(res, 405, { ok: false, code: 'VALIDATION', message: 'Нужен GET.' }); return; }
  const auth = authDesigner(req, res, deps);
  if (!auth) return;
  if (!projectId || !auth.projectIds.includes(projectId)) { deps.sendJson(res, 403, { ok: false, code: 'FORBIDDEN', message: 'Нет доступа к проекту.' }); return; }

  const inline = url.searchParams.get('inline') === '1';
  const zip = url.searchParams.get('zip') === '1' || fileId === 'archive.zip';
  let decodedFileId = '';
  if (!zip) {
    try {
      decodedFileId = decodeURIComponent(fileId);
    } catch {
      deps.sendJson(res, 400, { ok: false, code: 'VALIDATION', message: 'Некорректная кодировка идентификатора файла.' });
      return;
    }
  }
  const relPath = url.searchParams.get('path') ?? '';
  const folderId = url.searchParams.get('folderId') ?? '';
  const headers: Record<string, string> = {
    ...({ 'x-service-key': deps.serviceKeyStore.getOutgoingKey('lkout_to_lkin'), 'x-act-as': encodeActor(auth.actor), 'x-request-id': randomUUID() } satisfies ServiceHeaders),
    'content-type': 'application/json',
  };

  try {
    const upstream = await fetch(`${deps.lkinUrl.replace(/\/+$/, '')}/api/service/storage`, {
      method: 'POST', headers,
      body: JSON.stringify({
        serviceKey: headers['x-service-key'], designerId: auth.user.id, projectId, projectIds: auth.projectIds,
        operation: 'read', path: relPath,
        args: zip ? { zip: true, ...(folderId ? { folderId } : {}) } : { fileId: decodedFileId, inline },
      }),
      signal: AbortSignal.timeout(Math.max(SERVICE_CALL_TIMEOUT_MS, 60_000)),
    });

    if (!upstream.ok || !upstream.body) {
      if (upstream.status >= 500) { deps.sendJson(res, 503, { ok: false, code: 'LKIN_UNAVAILABLE', message: UNAVAILABLE_MSG }); return; }
      const errBody = (await upstream.json().catch(() => null)) as StorageResponse | null;
      deps.sendJson(res, upstream.status, { ok: false, code: 'FILE_ERROR', message: errBody && !errBody.ok ? errBody.error.message : 'Файл не найден.' });
      return;
    }

    const rawContentType = upstream.headers.get('content-type') || 'application/octet-stream';
    const baseMime = rawContentType.split(';')[0].trim().toLowerCase();
    const allowInline = inline && SAFE_INLINE_MIMES.has(baseMime);
    const forwardHeaders: Record<string, string> = {
      'Content-Type': rawContentType,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-cache',
    };
    const disp = upstream.headers.get('content-disposition');
    if (allowInline) {
      forwardHeaders['Content-Disposition'] = disp && /^inline\b/i.test(disp) ? disp : 'inline';
      forwardHeaders['Content-Security-Policy'] = "sandbox; default-src 'none'";
    } else {
      if (disp && /^attachment\b/i.test(disp)) {
        forwardHeaders['Content-Disposition'] = disp;
      } else if (disp && /^inline\b/i.test(disp)) {
        forwardHeaders['Content-Disposition'] = disp.replace(/^inline\b/i, 'attachment');
      } else {
        forwardHeaders['Content-Disposition'] = 'attachment';
      }
      if (inline) {
        forwardHeaders['Content-Security-Policy'] = "sandbox; default-src 'none'";
      } else {
        const csp = upstream.headers.get('content-security-policy');
        if (csp) forwardHeaders['Content-Security-Policy'] = csp;
      }
    }

    res.writeHead(200, forwardHeaders);
    const upstreamStream = Readable.fromWeb(upstream.body as import('node:stream/web').ReadableStream);
    upstreamStream.on('error', () => { if (!res.writableEnded) res.destroy(); });
    res.on('close', () => { if (!res.writableEnded) upstreamStream.destroy(); });
    upstreamStream.pipe(res);
  } catch {
    deps.sendJson(res, 503, { ok: false, code: 'LKIN_UNAVAILABLE', message: UNAVAILABLE_MSG });
  }
}
