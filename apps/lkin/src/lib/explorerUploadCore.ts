/**
 * Загрузка файла в Проводник частями с докачкой — ядро без интерфейса.
 *
 * Порядок тот же, что на сервере (server/routes/explorerUpload.ts): start →
 * куски → done. `start` для того же файла (путь, имя, размер, время изменения)
 * возвращает прежнюю загрузку и список уже принятых кусков, поэтому и после
 * обрыва связи, и после перезагрузки страницы шлётся только недостающее.
 * Каждый кусок идёт с контрольной суммой; сеть и ответы 5xx повторяются с
 * нарастающей паузой, отказы по существу (права, предел, архив) — нет.
 *
 * Без React и без браузерных глобалей, кроме fetch/crypto, которые можно
 * подменить: ядро проверяется обычным скриптом на настоящем сервере.
 */
import { bytesToBase64 } from './windowsFiles';

export interface UploadTarget { rootId: string; path: string }
export type ConflictMode = 'ask' | 'replace' | 'keep' | 'skip';

export interface UploadFile { name: string; size: number; lastModified: number; slice: (from: number, to: number) => { arrayBuffer: () => Promise<ArrayBuffer> } }

export type UploadOutcome =
  | { status: 'done'; name: string; replaced: boolean; changes: Array<{ rootId: string; relativePath: string }> }
  | { status: 'skipped'; name: string }
  | { status: 'conflict'; name: string; existing: { size: number; modifiedAt: string } };

export class UploadError extends Error {
  constructor(message: string, public code = 'EIO', public retryable = false) { super(message); }
}

export interface UploadHooks {
  signal?: AbortSignal;
  /** Отправлено байт из всех; вызывается после каждого принятого куска */
  onProgress?: (sent: number, total: number) => void;
  /** Номер загрузки на сервере — по нему её можно отменить */
  onId?: (id: string) => void;
  fetchFn?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  /** Сколько раз повторять кусок при обрыве связи */
  retries?: number;
}

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function sha256Hex(bytes: ArrayBuffer): Promise<string> {
  const subtle = (globalThis as any).crypto?.subtle;
  // Вне защищённого контекста digest недоступен: тогда кусок идёт без суммы, а сервер сверяет размер и число кусков
  if (!subtle) return '';
  try { return Array.from(new Uint8Array(await subtle.digest('SHA-256', bytes)), (b) => b.toString(16).padStart(2, '0')).join(''); } catch { return ''; }
}

export async function uploadChunked(file: UploadFile, target: UploadTarget, conflict: ConflictMode, hooks: UploadHooks = {}): Promise<UploadOutcome> {
  const doFetch = hooks.fetchFn || fetch;
  const sleep = hooks.sleep || wait;
  const retries = hooks.retries ?? 4;
  const aborted = () => { if (hooks.signal?.aborted) throw Object.assign(new Error('Загрузка отменена'), { name: 'AbortError' }); };
  const json = async (res: Response) => { try { return await res.json(); } catch { return {}; } };

  const call = async (method: string, url: string, body?: unknown, headers: Record<string, string> = {}) => {
    aborted();
    return doFetch(url, { method, headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers }, body: body === undefined ? undefined : JSON.stringify(body), signal: hooks.signal });
  };

  const started = await call('POST', '/api/explorer/upload/start', { rootId: target.rootId, path: target.path, name: file.name, size: file.size, lastModified: file.lastModified, conflict });
  const info = await json(started);
  if (started.status === 409 && info.conflict) return { status: 'conflict', name: info.name, existing: info.existing };
  if (!started.ok) throw new UploadError(info.error || 'Сервер не принял файл', info.code || 'EIO', started.status >= 500);
  if (info.skipped) return { status: 'skipped', name: info.name };
  hooks.onId?.(info.id);

  const piece: number = info.chunkBytes;
  const total = Math.ceil(file.size / piece);
  const have = new Set<number>(info.have || []);
  let sent = 0;
  for (const idx of have) sent += Math.min(piece, file.size - idx * piece);
  hooks.onProgress?.(sent, file.size);

  for (let idx = 0; idx < total; idx++) {
    if (have.has(idx)) continue;
    const buffer = await file.slice(idx * piece, Math.min(file.size, (idx + 1) * piece)).arrayBuffer();
    const sum = await sha256Hex(buffer);
    const data = bytesToBase64(new Uint8Array(buffer));
    for (let attempt = 0; ; attempt++) {
      aborted();
      try {
        const res = await call('POST', `/api/explorer/upload/${info.id}/chunk`, { idx, data }, sum ? { 'x-chunk-sha256': sum } : {});
        if (res.ok) break;
        const err = await json(res);
        // 422 — кусок дошёл повреждённым: его честно отправляем ещё раз; 5xx и 429 — сервер занят
        const retryable = res.status >= 500 || res.status === 422 || res.status === 429;
        if (!retryable || attempt >= retries) throw new UploadError(err.error || 'Кусок не принят', err.code || 'EIO', retryable);
      } catch (cause: any) {
        if (cause?.name === 'AbortError') throw cause;
        if (cause instanceof UploadError) { if (!cause.retryable || attempt >= retries) throw cause; }
        else if (attempt >= retries) throw new UploadError('Нет связи с сервером. Загрузка сохранена: выберите этот файл ещё раз, и она продолжится с того же места.', 'ENET', true);
      }
      await sleep(Math.min(8000, 500 * 2 ** attempt));
    }
    sent += buffer.byteLength;
    hooks.onProgress?.(sent, file.size);
  }

  const done = await call('POST', `/api/explorer/upload/${info.id}/done`, { count: total });
  const result = await json(done);
  if (!done.ok) throw new UploadError(result.error || 'Сервер не завершил загрузку', result.code || 'EIO', done.status >= 500);
  return { status: 'done', name: result.name || info.name, replaced: !!result.replaced, changes: result.changes || [] };
}

/** Отмена на сервере: куски стираются сразу. Ошибка здесь не важна — незавершённое всё равно уберёт уборка */
export async function cancelUpload(id: string, fetchFn: typeof fetch = fetch): Promise<void> {
  try { await fetchFn(`/api/explorer/upload/${encodeURIComponent(id)}`, { method: 'DELETE' }); } catch { /* уборка по сроку подберёт */ }
}

export interface PendingUpload { id: string; name: string; size: number; rootId: string; path: string; lastModified: number; chunkBytes: number; have: number[] }

export async function pendingUploads(fetchFn: typeof fetch = fetch): Promise<PendingUpload[]> {
  try {
    const res = await fetchFn('/api/explorer/uploads');
    if (!res.ok) return [];
    return ((await res.json()) as { uploads?: PendingUpload[] }).uploads || [];
  } catch { return []; }
}

// ── Что перетащили ────────────────────────────────────────────────────────

export interface DroppedFile { file: File; dirs: string[] }
export interface DroppedSet { files: DroppedFile[]; emptyDirs: string[][] }

const readEntries = (reader: any): Promise<any[]> => new Promise((resolve, reject) => reader.readEntries(resolve, reject));
const fileOf = (entry: any): Promise<File> => new Promise((resolve, reject) => entry.file(resolve, reject));

/**
 * Файлы и папки из перетаскивания. Вызывать СИНХРОННО в обработчике drop:
 * после первого await браузер забирает у события список перетащенного.
 * Папки читаются рекурсивно (webkitGetAsEntry); пустая папка тоже переносится.
 */
export function collectDropped(dt: DataTransfer): Promise<DroppedSet> {
  const roots: any[] = [];
  const plain: File[] = [];
  const items = Array.from(dt.items || []);
  for (const item of items) {
    if (item.kind !== 'file') continue;
    const entry = (item as any).webkitGetAsEntry?.();
    if (entry) roots.push(entry); else { const f = item.getAsFile(); if (f) plain.push(f); }
  }
  if (!items.length) plain.push(...Array.from(dt.files || []));
  const out: DroppedSet = { files: plain.map((file) => ({ file, dirs: [] })), emptyDirs: [] };
  const walk = async (entry: any, dirs: string[]): Promise<void> => {
    if (entry.isFile) { out.files.push({ file: await fileOf(entry), dirs }); return; }
    const here = [...dirs, entry.name];
    const reader = entry.createReader();
    let count = 0;
    // readEntries отдаёт папку порциями (в Chrome по сто записей) до пустого ответа
    for (;;) {
      const batch = await readEntries(reader);
      if (!batch.length) break;
      count += batch.length;
      for (const child of batch) await walk(child, here);
    }
    if (!count) out.emptyDirs.push(here);
  };
  return (async () => { for (const entry of roots) await walk(entry, []); return out; })();
}

/** Есть ли в перетаскивании файлы с компьютера (а не записи самого Проводника) */
export const hasOsFiles = (dt: DataTransfer | null | undefined): boolean => !!dt && Array.from(dt.types || []).includes('Files');
