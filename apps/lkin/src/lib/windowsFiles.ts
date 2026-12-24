import type { WindowsFileRef, WindowsFilesChanged, WindowsFilesRequest, WindowsFilesResponse, WindowsSearchEvent } from '../../filesystem/contracts';

export type { WindowsFileRef, WindowsFileEntry, WindowsFileContent, WindowsFileHistory, WindowsRoot, WindowsVolume, WindowsKnownFolder, WindowsFilesRequest, WindowsFilesResponse, WindowsFilesChanged, WindowsDeskPlaces, WindowsEquipmentSourcePick, WindowsEquipmentSourceFolderPick, ImportedFileBytes, ImportedFileRef, PortableFolderLocator, SelectionProvenance } from '../../filesystem/contracts';
// Команды Проводника Windows 11 (этап A моста): поиск, дерево, миниатюры, меню Windows, корзина, отмена, план публикации.
export type {
  WindowsFileChoice, WindowsPublishChoices, WindowsPublishPlan, WindowsPublishPlanItem,
  WindowsSearchFilters, WindowsSearchLimits, WindowsSearchHit, WindowsSearchEvent, WindowsSearchStop, WindowsFolderNode,
  WindowsQuickAccessItem, WindowsQuickAccessList, WindowsCloudRoot, WindowsCloudRoots, WindowsThumbnail, WindowsOpenWithHandler,
  WindowsShellMenu, WindowsShellMenuItem, WindowsRecycleBin, WindowsRecycleItem, WindowsImportResult, WindowsImportCollision,
  WindowsUndoState, WindowsUndoLabel, WindowsUndoResult, WindowsExplorerRequest, WindowsLocationKeys,
} from '../../filesystem/contracts';

type WindowsFilesBridge = {
  getIcon?: (ref: WindowsFileRef) => Promise<string | null>;
  /** Отмена передаётся данными (cancelId): AbortSignal через contextBridge не проходит. */
  invoke: (request: WindowsFilesRequest, options?: { cancelId?: string }) => Promise<WindowsFilesResponse>;
  cancel?: (cancelId: string) => void;
  onChanged: (callback: (change: import('../../filesystem/contracts').WindowsFilesChanged) => void) => () => void;
  /** Старые сборки моста этих двух методов не имеют: вызов обязан пережить их отсутствие. */
  onSearch?: (callback: (event: import('../../filesystem/contracts').WindowsSearchEvent) => void) => () => void;
  takeDrop?: () => { ticket: string; names: string[] } | null;
};

function bridge(): WindowsFilesBridge | null {
  return typeof window !== 'undefined' ? (window as Window & { electron?: { windowsFiles?: WindowsFilesBridge } }).electron?.windowsFiles || null : null;
}

/** Идентификатор отмены: crypto.randomUUID есть только в защищённом контексте, поэтому запасной путь через getRandomValues. */
function newCancelId(): string {
  const c = globalThis.crypto;
  if (typeof c?.randomUUID === 'function') return c.randomUUID();
  const b = c.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** Обычный случай: окно работает через свой сервер на этом же компьютере. false — только у старой оболочки Electron. */
export const isServerExplorer = (): boolean => typeof window !== 'undefined' && !bridge();

/** Подписчики изменений в браузере: свои действия приходят из ответа сервера, чужие — событием сокета. */
const browserChangeListeners = new Set<(change: WindowsFilesChanged) => void>();
const browserSearchListeners = new Set<(event: WindowsSearchEvent) => void>();

/** Событие «в этой папке что-то изменилось» (от сокета или от своего действия): окна с этой папкой перечитают список. */
export function emitBrowserFilesChanged(change: WindowsFilesChanged): void {
  for (const listener of [...browserChangeListeners]) { try { listener(change); } catch { /* чужой подписчик не должен ломать остальных */ } }
}

/** Связь с сервером вернулась: пока её не было, события об изменениях терялись, открытые папки перечитываются. */
const reconnectListeners = new Set<() => void>();
export const emitExplorerReconnected = () => { for (const listener of [...reconnectListeners]) listener(); };
export function onExplorerReconnected(callback: () => void): () => void { reconnectListeners.add(callback); return () => { reconnectListeners.delete(callback); }; }

// Раскладка окна Проводника (ширина дерева, вид, вкладки) — привычка человека на этом компьютере, а не данные сервера:
// серверу о ней знать незачем, поэтому хранится в браузере. Недоступное хранилище не ломает окно: всё откроется по умолчанию.
const VIEW_STATE_PREFIX = 'lkin.explorer.view:';
function viewStateRequest(request: WindowsFilesRequest): WindowsFilesResponse | null {
  try {
    if (request.action === 'viewStateGet') {
      const out: Record<string, unknown> = {};
      for (const key of request.keys) { const raw = window.localStorage.getItem(VIEW_STATE_PREFIX + key); if (raw !== null) out[key] = JSON.parse(raw); }
      return { ok: true, data: out };
    }
    if (request.action === 'viewStateSet') {
      for (const [key, value] of Object.entries(request.entries)) window.localStorage.setItem(VIEW_STATE_PREFIX + key, JSON.stringify(value));
      return { ok: true, data: {} };
    }
    if (request.action === 'viewStateDelete') {
      for (const key of request.keys) window.localStorage.removeItem(VIEW_STATE_PREFIX + key);
      return { ok: true, data: {} };
    }
  } catch { return { ok: true, data: {} }; }
  return null;
}

/**
 * Чьё это место. `srv-…` — папки программы в базе, всё остальное — файлы этого компьютера.
 * То же правило на сервере: server/disk/refs.ts.
 */
export const isProgramRoot = (rootId: string | null | undefined): boolean => !!rootId && rootId.startsWith('srv-');
export const isDiskRoot = (rootId: string | null | undefined): boolean => !!rootId && !isProgramRoot(rootId);

/** Номер окна: у каждого окна свои списки корзины и меню Windows, и чужое окно их не сбивает. */
let windowKey = '';
export const explorerClient = () => (windowKey ||= newCancelId());

/** Идущие поиски: «Стоп» обрывает сам запрос, и сервер прекращает обход папок. */
const searches = new Map<string, AbortController>();

function emitSearch(event: WindowsSearchEvent) {
  for (const listener of [...browserSearchListeners]) { try { listener(event); } catch { /* чужой подписчик не должен ломать остальных */ } }
}

/** Поиск по дискам отвечает строками JSON по мере обхода: найденное видно сразу, а не в конце. */
async function readSearch(response: Response): Promise<WindowsSearchEvent | null> {
  const reader = response.body!.getReader(), decoder = new TextDecoder();
  let rest = '', last: WindowsSearchEvent | null = null;
  for (;;) {
    const { done, value } = await reader.read();
    rest += done ? decoder.decode() : decoder.decode(value, { stream: true });
    const lines = rest.split('\n');
    rest = done ? '' : lines.pop()!;
    for (const line of lines) if (line.trim()) { last = JSON.parse(line) as WindowsSearchEvent; emitSearch(last); }
    if (done) return last;
  }
}

/** Запросы Проводника идут на сервер этого компьютера: файлы Windows он открывает сам, папки программы — в базе с проверкой прав. */
async function serverRequest<T>(request: WindowsFilesRequest, signal?: AbortSignal): Promise<WindowsFilesResponse<T>> {
  const local = viewStateRequest(request);
  if (local) return local as WindowsFilesResponse<T>;
  if (request.action === 'searchCancel') { searches.get(request.requestId)?.abort(); return { ok: true, data: {} as T }; }
  const search = request.action === 'search' ? new AbortController() : null;
  if (search && request.action === 'search') searches.set(request.requestId, search);
  try {
    const response = await fetch('/api/explorer/rpc', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Explorer-Client': explorerClient() }, body: JSON.stringify(request), signal: search?.signal ?? signal });
    if (search && response.headers.get('content-type')?.includes('ndjson')) {
      const last = await readSearch(response);
      if (!last?.done) return { ok: false, error: { code: 'EIO', message: 'Поиск оборвался. Показано то, что успели найти.' } };
      return { ok: true, data: last as T };
    }
    const body = await response.json().catch(() => null) as (WindowsFilesResponse<T> & { changes?: Array<{ rootId: string; relativePath: string }> }) | null;
    if (!body || typeof body.ok !== 'boolean') {
      const message = response.status === 413 ? 'Файл слишком большой для передачи одним запросом.' : 'Сервер не ответил на запрос Проводника.';
      return { ok: false, error: { code: `HTTP_${response.status}`, message } };
    }
    if (body.ok) {
      // Своё окно узнаёт об изменении сразу из ответа: сокет приходит остальным
      for (const change of body.changes || []) emitBrowserFilesChanged({ rootId: change.rootId, relativePath: change.relativePath, rescan: true });
      if (search) emitSearch(body.data as WindowsSearchEvent);
      return { ok: true, data: body.data };
    }
    return { ok: false, error: (body as { error: { code: string; message: string } }).error };
  } catch (cause: any) {
    if (cause?.name === 'AbortError') return { ok: false, error: { code: 'ABORTED', message: 'Действие отменено.' } };
    return { ok: false, error: { code: 'BRIDGE_UNAVAILABLE', message: 'Нет связи с сервером. Проверьте соединение и повторите действие.' } };
  } finally { if (request.action === 'search') searches.delete(request.requestId); }
}

/** Электронный мост, если он есть (устаревший путь), иначе — сервер. */
export async function windowsFilesRequest<T = unknown>(request: WindowsFilesRequest, options: { signal?: AbortSignal } = {}): Promise<WindowsFilesResponse<T>> {
  const api = bridge();
  if (!api) return serverRequest<T>(request, options.signal);
  const signal = options.signal;
  // Через мост едет только cloneable-данные: сам сигнал остаётся в странице и превращается в cancel(id).
  const cancelId = signal && api.cancel ? newCancelId() : undefined;
  const abort = () => { if (cancelId) { try { api.cancel?.(cancelId); } catch { /* отмена не должна ломать вызов */ } } };
  try {
    if (signal?.aborted) abort(); else signal?.addEventListener('abort', abort, { once: true });
    return await (cancelId ? api.invoke(request, { cancelId }) : api.invoke(request)) as WindowsFilesResponse<T>;
  }
  catch { return { ok: false, error: { code: 'BRIDGE_UNAVAILABLE', message: 'Связь с Проводником прервалась. Обновите окно и повторите действие.' } }; }
  finally { signal?.removeEventListener('abort', abort); }
}

export function onWindowsFilesChanged(callback: (change: import('../../filesystem/contracts').WindowsFilesChanged) => void): () => void {
  const api = bridge();
  if (api) return api.onChanged(callback);
  browserChangeListeners.add(callback);
  return () => { browserChangeListeners.delete(callback); };
}

/** Страницы поиска приходят событиями, отдельно от ответа на команду search; в браузере событие рождает ответ сервера. */
export function onWindowsFilesSearch(callback: (event: import('../../filesystem/contracts').WindowsSearchEvent) => void): () => void {
  const api = bridge();
  if (api) return api.onSearch?.(callback) || (() => undefined);
  browserSearchListeners.add(callback);
  return () => { browserSearchListeners.delete(callback); };
}

/**
 * Билет последнего настоящего перетаскивания файлов из Проводника Windows.
 * Пути страница не получает: команда importPaths принимает только билет.
 */
export function takeWindowsDrop(): { ticket: string; names: string[] } | null {
  try { return bridge()?.takeDrop?.() ?? null; } catch { return null; }
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunk) binary += String.fromCharCode(...bytes.subarray(offset, Math.min(bytes.length, offset + chunk)));
  return btoa(binary);
}

export function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function fileRefHref(ref: WindowsFileRef, options: { properties?: boolean; folder?: boolean } = {}): string {
  const query = new URLSearchParams({ root: ref.rootId, path: options.properties ? ref.relativePath.split('/').slice(0, -1).join('/') : ref.relativePath });
  if (ref.draftId) query.set(options.properties ? 'targetDraft' : 'draft', ref.draftId);
  if (options.properties) { query.set('properties', '1'); query.set('target', ref.relativePath); }
  return `${options.folder || options.properties ? '/explorer' : '/windows-file'}?${query.toString()}`;
}

export const folderRefHref = (ref: WindowsFileRef) => fileRefHref(ref, { folder: true });
export const windowsPropertiesHref = (ref: WindowsFileRef) => fileRefHref(ref, { properties: true });

export function fileRefFromSearch(search: string): WindowsFileRef | null {
  const query = new URLSearchParams(search);
  const rootId = query.get('root');
  const relativePath = query.get('path');
  if (rootId === null || relativePath === null) return null;
  const draftId = query.get('draft') || undefined;
  return { rootId, relativePath, ...(draftId ? { draftId } : {}) };
}

export const encodeWindowsFileRef = fileRefHref;
export function decodeWindowsFileRef(value: string): WindowsFileRef | null {
  try { return fileRefFromSearch(new URL(value, 'http://flux.invalid').search); } catch { return null; }
}
