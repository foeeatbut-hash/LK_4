import { createHash, randomUUID } from 'node:crypto';
import mariadb from 'mariadb';
import { parseMysqlUrl } from './mysql';

const CHUNK_BYTES = 512 * 1024;
const DEFAULT_FOLDER_NAME = '06 КП и заявки';
const INTERNAL_FOLDER_LOWER = 'веза (внутреннее)';

const FOLDER_MAP: Record<string, string> = {
  '01_initial_data': '01 Исходные данные',
  '02_calc_selection': '02 Расчёты и подбор',
  '05_requests_kp': '06 КП и заявки',
  '07_correspondence': '07 Переписка',
};

const MIME_BY_EXT: Record<string, string> = {
  pdf: 'application/pdf',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  xls: 'application/vnd.ms-excel',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  doc: 'application/msword',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
  xml: 'application/xml',
  json: 'application/json',
  txt: 'text/plain; charset=utf-8',
  csv: 'text/csv; charset=utf-8',
  zip: 'application/zip',
  dwg: 'application/acad',
};

export interface UploadFileToLkinExplorerOptions {
  projectId: string;
  projectName?: string;
  projectCode?: string;
  orgId?: string;
  orgName?: string;
  folder?: string;
  name: string;
  mime: string;
  bytes: Buffer;
  actor: {
    id: string;
    name: string;
    email?: string;
    orgId?: string;
    orgName?: string;
  };
  lkinUrl?: string;
  serviceKey?: string;
  mysqlUrl?: string;
}

export interface UploadFileToLkinExplorerResult {
  fileId: string;
  storageKey: string;
  folderName: string;
  syncedVia: 'lkin-http' | 'mysql-direct';
}

export function mapLkoutFolderToLkin(folder?: string): string {
  const raw = String(folder ?? '').trim();
  if (!raw) return DEFAULT_FOLDER_NAME;
  if (Object.prototype.hasOwnProperty.call(FOLDER_MAP, raw)) {
    return FOLDER_MAP[raw]!;
  }
  if (raw.toLocaleLowerCase('ru') === INTERNAL_FOLDER_LOWER) {
    return DEFAULT_FOLDER_NAME;
  }
  return raw;
}

function sanitizeFileName(raw: string): string {
  const cleaned = String(raw || 'file')
    .replace(/[\\/:*?"<>|]/g, '_')
    .trim();
  if (!cleaned || cleaned === '.' || cleaned === '..') return 'file';
  return cleaned.slice(0, 200);
}

function sameNameRu(a: string, b: string): boolean {
  return a.localeCompare(b, 'ru', { sensitivity: 'base' }) === 0;
}

function pickUniqueName(desired: string, existingNames: string[]): string {
  if (!existingNames.some((n) => sameNameRu(n, desired))) return desired;
  const dot = desired.lastIndexOf('.');
  const [stem, ext] = dot > 0 ? [desired.slice(0, dot), desired.slice(dot)] : [desired, ''];
  for (let i = 2; i < 1000; i++) {
    const candidate = `${stem} (${i})${ext}`;
    if (!existingNames.some((n) => sameNameRu(n, candidate))) return candidate;
  }
  return `${stem} (${Date.now()})${ext}`;
}

function inferMimeFromName(name: string): string {
  const dot = name.lastIndexOf('.');
  if (dot <= 0) return 'application/octet-stream';
  const ext = name.slice(dot + 1).toLowerCase();
  return MIME_BY_EXT[ext] ?? 'application/octet-stream';
}

async function postLkinStorage(
  endpoint: string,
  headers: Record<string, string>,
  body: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const res = await fetch(endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  const json = (await res.json().catch(() => null)) as
    | { ok?: boolean; data?: Record<string, unknown>; error?: { message?: string } }
    | null;
  if (!res.ok || !json?.ok || !json.data) {
    throw new Error(json?.error?.message || `LKIN storage HTTP ${res.status}`);
  }
  return json.data;
}

async function uploadViaLkinHttp(
  opts: UploadFileToLkinExplorerOptions,
  folderName: string,
  safeName: string,
): Promise<UploadFileToLkinExplorerResult> {
  const baseUrl = String(opts.lkinUrl ?? '').trim().replace(/\/+$/, '');
  const serviceKey = String(opts.serviceKey ?? '').trim();
  const endpoint = `${baseUrl}/api/service/storage`;

  const actAs = JSON.stringify({
    kind: 'designer',
    id: opts.actor.id,
    userId: opts.actor.id,
    name: opts.actor.name,
    orgId: opts.actor.orgId,
    orgName: opts.actor.orgName,
  });

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'x-service-key': serviceKey,
    'x-act-as': actAs,
  };

  const baseBody = {
    serviceKey,
    designerId: opts.actor.id,
    projectId: opts.projectId,
    projectIds: [opts.projectId],
    operation: 'upload',
    path: folderName,
  };

  // Phase 1: start
  const startData = await postLkinStorage(endpoint, headers, {
    ...baseBody,
    args: {
      phase: 'start',
      name: safeName,
      size: opts.bytes.length,
      lastModified: Date.now(),
      conflict: 'keep',
    },
  });

  const uploadId = String(startData.uploadId ?? '');
  if (!uploadId) {
    throw new Error('LKIN storage start не вернул uploadId.');
  }

  const chunkSize = Math.max(64 * 1024, Number(startData.chunkBytes) || CHUNK_BYTES);
  const haveSet = new Set<number>(
    Array.isArray(startData.have) ? startData.have.map((x) => Number(x)) : [],
  );

  // Phase 2: chunk (512KB base64 chunks by default)
  const totalChunks = opts.bytes.length === 0 ? 0 : Math.ceil(opts.bytes.length / chunkSize);
  for (let idx = 0; idx < totalChunks; idx++) {
    if (haveSet.has(idx)) continue;
    const start = idx * chunkSize;
    const end = Math.min(opts.bytes.length, start + chunkSize);
    const slice = opts.bytes.subarray(start, end);
    const sha256 = createHash('sha256').update(slice).digest('hex');

    await postLkinStorage(endpoint, headers, {
      ...baseBody,
      args: {
        phase: 'chunk',
        uploadId,
        idx,
        data: slice.toString('base64'),
        sha256,
      },
    });
  }

  // Phase 3: done
  const doneData = await postLkinStorage(endpoint, headers, {
    ...baseBody,
    args: {
      phase: 'done',
      uploadId,
    },
  });

  const fileId = String(doneData.id ?? doneData.fileId ?? '');
  if (!fileId) {
    throw new Error('LKIN storage done не вернул идентификатор файла.');
  }

  return {
    fileId,
    storageKey: `lkin://${opts.projectId}/${fileId}`,
    folderName,
    syncedVia: 'lkin-http',
  };
}

async function uploadViaMysqlDirect(
  opts: UploadFileToLkinExplorerOptions,
  folderName: string,
  safeName: string,
): Promise<UploadFileToLkinExplorerResult> {
  const connOpts = parseMysqlUrl(String(opts.mysqlUrl ?? ''));
  const conn = await mariadb.createConnection(connOpts);

  try {
    // 1. Find or create Project by externalId
    const projRows = (await conn.query(
      'SELECT id FROM Project WHERE externalId = ? AND system = 0 LIMIT 1',
      [opts.projectId],
    )) as Array<{ id: string }>;

    let projectDbId = projRows[0]?.id;
    if (!projectDbId) {
      projectDbId = randomUUID();
      await conn.query(
        `INSERT INTO Project (
          id, version, name, code, customer, contractor, description, info,
          status, system, origin, externalId, externalOrgId, externalOrgName, createdAt
        ) VALUES (?, 1, ?, ?, '', '', '', '', 'ACTIVE', 0, 'designer', ?, ?, ?, NOW(3))`,
        [
          projectDbId,
          opts.projectName || opts.projectId,
          opts.projectCode || '',
          opts.projectId,
          opts.orgId || null,
          opts.orgName || null,
        ],
      );
    }

    // 2. Find or create root SHARED Folder
    const folderRows = (await conn.query(
      `SELECT id FROM Folder
       WHERE projectId = ? AND name = ? AND parentId IS NULL AND scope = 'SHARED' AND deletedAt IS NULL
       LIMIT 1`,
      [projectDbId, folderName],
    )) as Array<{ id: string }>;

    let folderId = folderRows[0]?.id;
    if (!folderId) {
      folderId = randomUUID();
      await conn.query(
        `INSERT INTO Folder (
          id, name, projectId, scope, ownerId, system, parentId, updatedAt, deletedAt, deletedById
        ) VALUES (?, ?, ?, 'SHARED', NULL, 0, NULL, NOW(3), NULL, NULL)`,
        [folderId, folderName, projectDbId],
      );
    }

    // 3. Pick unique filename in that folder
    const existingRows = (await conn.query(
      'SELECT name FROM FileNode WHERE folderId = ? AND deletedAt IS NULL',
      [folderId],
    )) as Array<{ name: string }>;
    const uniqueName = pickUniqueName(
      safeName,
      existingRows.map((r) => String(r.name)),
    );

    // 4. Insert FileNode + FileChunk rows transactionally
    const fileId = randomUUID();
    await conn.beginTransaction();
    try {
      await conn.query(
        `INSERT INTO FileNode (
          id, version, name, filePath, origin, size, type, department,
          statusCode, revision, scope, ownerId, createdAt, updatedAt,
          createdById, updatedById, content, refId, folderId, deletedAt, deletedById
        ) VALUES (?, 1, ?, ?, 'lkout', ?, 'FILE', 'Unassigned', 'D', '1', 'SHARED', NULL, NOW(3), NOW(3), NULL, NULL, NULL, NULL, ?, NULL, NULL)`,
        [fileId, uniqueName, `/explorer/${uniqueName}`, opts.bytes.length, folderId],
      );

      for (let idx = 0, offset = 0; offset < opts.bytes.length; idx++, offset += CHUNK_BYTES) {
        const chunkBuffer = opts.bytes.subarray(offset, Math.min(opts.bytes.length, offset + CHUNK_BYTES));
        await conn.query(
          'INSERT INTO FileChunk (id, fileId, idx, data) VALUES (?, ?, ?, ?)',
          [randomUUID(), fileId, idx, chunkBuffer],
        );
      }

      await conn.commit();
    } catch (err) {
      await conn.rollback().catch(() => {});
      throw err;
    }

    return {
      fileId,
      storageKey: `lkin://${opts.projectId}/${fileId}`,
      folderName,
      syncedVia: 'mysql-direct',
    };
  } finally {
    await conn.end().catch(() => {});
  }
}

export async function uploadFileToLkinExplorer(
  opts: UploadFileToLkinExplorerOptions,
): Promise<UploadFileToLkinExplorerResult> {
  const folderName = mapLkoutFolderToLkin(opts.folder);
  const safeName = sanitizeFileName(opts.name);

  let httpErr: unknown = null;
  if (opts.lkinUrl?.trim() && opts.serviceKey?.trim()) {
    try {
      return await uploadViaLkinHttp(opts, folderName, safeName);
    } catch (err) {
      httpErr = err;
    }
  }

  if (opts.mysqlUrl?.trim()) {
    return await uploadViaMysqlDirect(opts, folderName, safeName);
  }

  if (httpErr instanceof Error) {
    throw httpErr;
  }
  throw new Error('Не удалось загрузить файл в LKIN Explorer: не заданы ни LKIN HTTP, ни MySQL подключение.');
}

export async function readFileFromMysqlExplorer(
  mysqlUrl: string,
  fileId: string,
): Promise<{ name: string; mime: string; bytes: Buffer } | null> {
  const connOpts = parseMysqlUrl(mysqlUrl);
  const conn = await mariadb.createConnection(connOpts);

  try {
    const fileRows = (await conn.query(
      'SELECT id, name, content FROM FileNode WHERE id = ? AND deletedAt IS NULL LIMIT 1',
      [fileId],
    )) as Array<{ id: string; name: string; content: string | null }>;

    const file = fileRows[0];
    if (!file) return null;

    const chunkRows = (await conn.query(
      'SELECT idx, data FROM FileChunk WHERE fileId = ? ORDER BY idx ASC',
      [fileId],
    )) as Array<{ idx: number; data: Buffer | Uint8Array }>;

    let bytes: Buffer;
    if (chunkRows.length > 0) {
      bytes = Buffer.concat(
        chunkRows.map((row) => (Buffer.isBuffer(row.data) ? row.data : Buffer.from(row.data))),
      );
    } else if (typeof file.content === 'string') {
      bytes = Buffer.from(file.content, 'utf8');
    } else {
      bytes = Buffer.alloc(0);
    }

    const name = String(file.name);
    return {
      name,
      mime: inferMimeFromName(name),
      bytes,
    };
  } finally {
    await conn.end().catch(() => {});
  }
}
