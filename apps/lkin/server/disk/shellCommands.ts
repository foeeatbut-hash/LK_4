import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  WindowsCloudRoots, WindowsFileRef, WindowsOpenWithHandler, WindowsQuickAccessList, WindowsRecycleBin, WindowsRecycleItem, WindowsShellMenu,
  WindowsShellMenuItem, WindowsThumbnail,
} from '../../filesystem/contracts.js';
import { DiskError } from './errors.js';
import { OpaqueIds } from './opaque.js';

/** Что командам нужно от проводника: перевести адрес в путь и обратно. */
export interface ShellPlaces {
  refForShellPath: (path: string) => Promise<WindowsFileRef | null>;
  filename: (ref: WindowsFileRef) => Promise<string>;
}

/** Что нужно от нативного помощника. Настоящая реализация — NativeShellHost; проверки подставляют свою. */
export interface NativeShellCaller { call(command: string, args?: Record<string, unknown>, timeoutMs?: number, signal?: AbortSignal): Promise<any> }

const PNG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const THUMB_SIZES = [16, 24, 32, 48, 64, 96, 128, 192, 256, 384, 512];
const THUMB_CACHE_BYTES = 24 * 1024 * 1024;
const NOT_WINDOWS = 'Эта возможность доступна только в Windows.';

const text = (value: unknown, max = 1024): string | null => typeof value === 'string' && value.length <= max && !/[\u0000-\u001f]/u.test(value) ? value : null;
/** Адрес, который помощник Windows вправе назвать: буква диска или UNC. Всё остальное отбрасывается. */
const windowsPath = (value: unknown): string | null => {
  const item = text(value, 32_767);
  return item && (/^[A-Za-z]:\\/u.test(item) || /^\\\\[^\\]+\\[^\\]+/u.test(item)) ? item : null;
};
/** Картинка от помощника попадает в интерфейс как data URL: сперва проверяется, что это PNG и не гигантский. */
function pngUrl(base64: unknown): string | null {
  if (typeof base64 !== 'string' || base64.length > 4_000_000 || !/^[A-Za-z0-9+/]+={0,2}$/u.test(base64)) return null;
  return Buffer.from(base64.slice(0, 16), 'base64').subarray(0, 8).equals(PNG) ? `data:image/png;base64,${base64}` : null;
}

/**
 * Команды Windows, которые renderer видит как capability, а не как путь:
 * Быстрый доступ, облачные корни, миниатюры, «Открыть с помощью», классическое
 * меню, корзина. Пути приходят от Оболочки и остаются в main; наружу выходят
 * capability на корни и непрозрачные идентификаторы.
 */
const BIN_REFUSALS: Record<string, string> = {
  OCCUPIED: 'На прежнем месте уже есть объект с таким именем. Переименуйте его и повторите.',
  GONE: 'В корзине его уже нет.',
  DENIED: 'Windows не разрешает это действие. Проверьте права на папку.',
  BUSY: 'Объект занят другой программой, или его диск недоступен. Повторите позже.',
  FAILED: 'Windows не выполнила действие. Объект остался в корзине.',
};

export class ShellCommands {
  private thumbs = new Map<string, { value: WindowsThumbnail | null; bytes: number }>();
  private thumbBytes = 0;
  private flying = new Map<string, { promise: Promise<WindowsThumbnail | null>; controller: AbortController; subscribers: Map<AbortSignal, () => void>; unabortable: number }>();
  private ids = new OpaqueIds<string>();
  private platform: string; private accept: (value: unknown) => string | null;
  /** acceptPath — для проверок: на Linux путей с буквой диска не существует, и настоящий разбор адресов Windows выкинул бы все строки. */
  constructor(private service: ShellPlaces, private host: NativeShellCaller, options: { platform?: string; acceptPath?: (value: unknown) => string | null } = {}, private detailsHost: NativeShellCaller = host) {
    this.platform = options.platform ?? process.platform; this.accept = options.acceptPath ?? windowsPath;
  }
  private get windows() { return this.platform === 'win32'; }
  closeOwner(owner: number) { this.ids.closeOwner(owner); }

  /** Адрес папки, которую назвала Windows. */
  private folderRef(folder: string): Promise<WindowsFileRef | null> { return this.service.refForShellPath(folder); }

  async quickAccess(): Promise<WindowsQuickAccessList> {
    if (!this.windows) return { supported: false, items: [], message: NOT_WINDOWS };
    let rows: unknown;
    try { rows = await this.host.call('quick-access'); }
    catch (error: any) { if (error?.code === 'NOT_WINDOWS') return { supported: false, items: [], message: NOT_WINDOWS }; throw error; }
    const items: WindowsQuickAccessList['items'] = [];
    for (const row of Array.isArray(rows) ? rows.slice(0, 200) : []) {
      const folder = this.accept(row?.path), name = text(row?.name, 255);
      if (!folder || !name) continue;
      const ref = await this.folderRef(folder);
      if (ref) items.push({ name, pinned: row.pinned === true, ref });
    }
    return { supported: true, items };
  }
  async pin(ref: WindowsFileRef, pinned: boolean) {
    if (!this.windows) throw new DiskError('NOT_WINDOWS', NOT_WINDOWS);
    if (typeof pinned !== 'boolean') throw new DiskError('INVALID_REQUEST', 'Укажите, закрепить или открепить.');
    const folder = await this.service.filename(ref);
    if (!(await fs.stat(folder)).isDirectory()) throw new DiskError('NOT_DIRECTORY', 'В Быстром доступе закрепляются папки.');
    const result = await this.host.call('quick-pin', { path: folder, pin: pinned });
    // Состояние сообщает сама Windows после действия: «закреплено», только если Быстрый доступ это подтвердил.
    return { pinned: typeof result?.pinned === 'boolean' ? result.pinned : pinned, changed: result?.changed === true };
  }

  async fileProperties(ref: WindowsFileRef, signal?: AbortSignal): Promise<{ author: string; createdAt: string; hidden: boolean }> {
    const filename = await this.service.filename(ref);
    if (!this.windows) { const stat = await fs.stat(filename); return { author: '', createdAt: stat.birthtime.toISOString(), hidden: false }; }
    const raw = await this.detailsHost.call('file-properties', { path: filename }, undefined, signal) as any;
    return { author: text(raw?.author, 2000) || '', createdAt: text(raw?.createdAt, 50) || '', hidden: raw?.hidden === true };
  }

  async cloudRoots(): Promise<WindowsCloudRoots> {
    if (!this.windows) return { supported: false, items: [], message: NOT_WINDOWS };
    const rows = await this.host.call('cloud-roots');
    const items: WindowsCloudRoots['items'] = [];
    for (const row of Array.isArray(rows) ? rows.slice(0, 50) : []) {
      if (row?.provider === 'onedrive'
        || (typeof row?.id === 'string' && /^OneDrive(?:!|$)/iu.test(row.id))
        || (typeof row?.name === 'string' && /^OneDrive(?:\b|\s-)/iu.test(row.name))) continue;
      const folder = this.accept(row?.path), name = text(row?.name, 255), id = text(row?.id, 200);
      if (!folder || !name || !id) continue;
      try {
        const ref = await this.service.refForShellPath(folder);
        if (!ref) continue;
        const network = /^\\\\/u.test(folder);
        items.push({ id, name, provider: row.provider === 'yandex' ? 'yandex' : 'other', icon: pngUrl(row.icon), ref, root: { id: ref.rootId, name, kind: 'custom', available: true, network } });
      } catch { /* папка исчезла или недоступна: корнем не становится */ }
    }
    return { supported: true, items };
  }

  /** Миниатюра файла. Размер округляется вверх до ступени, чтобы кэш не множился на каждый пиксель. */
  async thumbnail(ref: WindowsFileRef, requested: unknown, thumbOnly: boolean, signal?: AbortSignal): Promise<WindowsThumbnail | null> {
    if (!this.windows) throw new DiskError('NOT_WINDOWS', NOT_WINDOWS);
    if (typeof requested !== 'number' || !Number.isFinite(requested) || requested < 1) throw new DiskError('INVALID_REQUEST', 'Укажите размер миниатюры.');
    const size = THUMB_SIZES.find(step => step >= requested) ?? THUMB_SIZES[THUMB_SIZES.length - 1];
    const filename = await this.service.filename(ref);
    const stat = await fs.stat(filename);
    // Правка файла меняет дату и размер, и старая миниатюра перестаёт находиться — отдельной сверки не нужно.
    const key = `${filename}|${size}|${thumbOnly}|${stat.mtimeMs}|${stat.size}`;
    const hit = this.thumbs.get(key);
    if (hit) { this.thumbs.delete(key); this.thumbs.set(key, hit); return hit.value; }
    const running = this.flying.get(key);
    if (signal?.aborted) throw new DiskError('NATIVE_CANCELLED', 'Запрос устарел и отменён.');
    if (running) { this.subscribeThumbnail(running, signal); return running.promise; }
    const controller = new AbortController();
    const work = (async () => {
      const raw = await this.detailsHost.call('thumbnail', { path: filename, size, thumbOnly }, 20_000, controller.signal);
      const url = raw && pngUrl(raw.base64);
      const width = Number(raw?.width), height = Number(raw?.height);
      const value = url && Number.isInteger(width) && Number.isInteger(height) && width > 0 && height > 0 ? { dataUrl: url, width, height, thumbnail: raw.thumbnail === true } : null;
      const bytes = value ? value.dataUrl.length : 64;
      this.thumbs.set(key, { value, bytes }); this.thumbBytes += bytes;
      for (const [oldKey, old] of this.thumbs) { if (this.thumbBytes <= THUMB_CACHE_BYTES) break; this.thumbs.delete(oldKey); this.thumbBytes -= old.bytes; }
      return value;
    })();
    const flight = { promise: work, controller, subscribers: new Map<AbortSignal, () => void>(), unabortable: 0 };
    this.flying.set(key, flight);
    this.subscribeThumbnail(flight, signal);
    const cleanup = () => {
      for (const [subscriber, release] of flight.subscribers) { subscriber.removeEventListener('abort', release); }
      flight.subscribers.clear();
      if (this.flying.get(key) === flight) this.flying.delete(key);
    };
    void work.then(cleanup, cleanup);
    return work;
  }

  private subscribeThumbnail(flight: { controller: AbortController; subscribers: Map<AbortSignal, () => void>; unabortable: number }, signal?: AbortSignal) {
    if (!signal) { flight.unabortable++; return; }
    if (signal.aborted || flight.subscribers.has(signal)) return;
    const release = () => {
      signal.removeEventListener('abort', release); flight.subscribers.delete(signal);
      if (!flight.subscribers.size && !flight.unabortable) flight.controller.abort();
    };
    flight.subscribers.set(signal, release); signal.addEventListener('abort', release, { once: true });
  }

  async placeIcon(place: string, size: number): Promise<WindowsThumbnail | null> {
    const paths: Record<string, string> = {
      home: '::{679f85cb-0220-4080-b29b-5540cc05aab6}',
      computer: '::{20D04FE0-3AEA-1069-A2D8-08002B30309D}',
      network: '::{F02C1A0D-BE21-4350-88B0-7367FC96EF3C}',
    };
    if (!Object.hasOwn(paths, place) || !Number.isInteger(size) || size < 16 || size > 512) throw new DiskError('INVALID_REQUEST', 'Некорректный значок места.');
    if (!this.windows) return null;
    const raw = await this.host.call('thumbnail', { path: paths[place], size, thumbOnly: false }, 20_000);
    const url = raw && pngUrl(raw.base64);
    return url && Number.isInteger(raw.width) && Number.isInteger(raw.height) && raw.width > 0 && raw.height > 0 ? { dataUrl: url, width: raw.width, height: raw.height, thumbnail: false } : null;
  }
  async openWithList(owner: number, ref: WindowsFileRef): Promise<WindowsOpenWithHandler[]> {
    if (!this.windows) throw new DiskError('NOT_WINDOWS', NOT_WINDOWS);
    const filename = await this.service.filename(ref);
    if (!(await fs.stat(filename)).isFile()) return [];
    const rows = await this.host.call('open-with-list', { path: filename });
    const clean = (Array.isArray(rows) ? rows.slice(0, 64) : []).filter(row => text(row?.name, 2048) && text(row?.title, 255));
    // Настоящее имя программы (оно может содержать путь к exe) остаётся в main; интерфейс получает случайный номер.
    const ids = this.ids.replace(owner, 'openwith', clean.map(row => `${filename}\n${row.name}`));
    return clean.map((row, index) => ({ id: ids[index], name: row.title, recommended: row.recommended === true, icon: pngUrl(row.icon) }));
  }
  async openWith(owner: number, ref: WindowsFileRef, handlerId: unknown) {
    if (!this.windows) throw new DiskError('NOT_WINDOWS', NOT_WINDOWS);
    const filename = await this.service.filename(ref);
    const stored = this.ids.get(owner, 'openwith', handlerId);
    const [forFile, name] = stored ? stored.split('\n') : [];
    // Идентификатор выдан для другого файла — значит, список устарел.
    if (!stored || forFile !== filename) throw new DiskError('HANDLER_EXPIRED', 'Список программ устарел. Откройте меню «Открыть с помощью» снова.');
    await this.host.call('open-with', { path: filename, name });
    return { opened: true };
  }

  /** Классическое меню Windows для одного или нескольких объектов из одной папки. */
  async shellMenu(owner: number, refs: WindowsFileRef[], extended: boolean): Promise<WindowsShellMenu> {
    if (!this.windows) throw new DiskError('NOT_WINDOWS', NOT_WINDOWS);
    if (!Array.isArray(refs) || !refs.length || refs.length > 100) throw new DiskError('INVALID_REQUEST', 'Выберите от 1 до 100 объектов.');
    const paths = await Promise.all(refs.map(ref => this.service.filename(ref)));
    if (new Set(paths.map(item => path.dirname(item).toLowerCase())).size > 1) throw new DiskError('MENU_MIXED_FOLDERS', 'Классическое меню Windows открывается для объектов одной папки.');
    const menu = await this.host.call('menu-open', { paths, extended: extended === true }, 20_000);
    const token = text(menu?.token, 64);
    if (!token) throw new DiskError('NATIVE_HELPER_FAILED', 'Windows не построила меню.');
    const sanitize = (items: unknown, depth: number): WindowsShellMenuItem[] => (Array.isArray(items) ? items.slice(0, 200) : []).flatMap(item => {
      const label = text(item?.label, 255); const id = Number(item?.id);
      if (label === null || !Number.isInteger(id)) return [];
      const entry: WindowsShellMenuItem = { id, label, enabled: item.enabled === true, ...(item.separator === true ? { separator: true } : {}),
        ...(item.checked === true ? { checked: true } : {}), ...(typeof item.verb === 'string' && /^[A-Za-z0-9_.:-]{1,64}$/u.test(item.verb) ? { verb: item.verb } : {}) };
      if (depth < 3 && Array.isArray(item.submenu)) entry.submenu = sanitize(item.submenu, depth + 1);
      return [entry];
    });
    return { token: this.ids.add(owner, 'menu', token), items: sanitize(menu.items, 0) };
  }
  async shellMenuInvoke(owner: number, token: unknown, commandId: unknown, label: unknown) {
    if (!this.windows) throw new DiskError('NOT_WINDOWS', NOT_WINDOWS);
    const hostToken = this.ids.get(owner, 'menu', token);
    if (!hostToken) throw new DiskError('NATIVE_MENU_EXPIRED', 'Меню устарело. Откройте его снова.');
    if (!Number.isInteger(commandId) || (commandId as number) < 0 || typeof label !== 'string' || label.length > 255) throw new DiskError('INVALID_REQUEST', 'Команда меню указана неверно.');
    await this.host.call('menu-invoke', { token: hostToken, id: commandId, label }, 60_000);
    this.ids.delete(owner, 'menu', token as string);
    return { invoked: true };
  }
  async shellMenuClose(owner: number, token: unknown) {
    if (!this.windows) return { closed: true };
    const hostToken = this.ids.get(owner, 'menu', token);
    if (hostToken) { this.ids.delete(owner, 'menu', token as string); await this.host.call('menu-close', {}).catch(() => undefined); }
    return { closed: true };
  }

  /** Корзина Windows. При отказе помощника список не падает ошибкой: интерфейс откроет системную корзину (openRecycleBin). */
  async recycleBin(owner: number): Promise<WindowsRecycleBin> {
    if (!this.windows) return { supported: false, items: [], message: NOT_WINDOWS };
    let rows: unknown;
    try { rows = await this.host.call('bin-list', {}, 30_000); }
    catch (error: any) {
      if (typeof error?.code === 'string' && error.code.startsWith('NATIVE_') || error?.code === 'NOT_WINDOWS') return { supported: false, items: [], message: 'Windows не показала содержимое корзины. Откройте корзину средствами Windows.', fallback: 'openRecycleBin' };
      throw error;
    }
    const clean = (Array.isArray(rows) ? rows.slice(0, 20_000) : []).filter(row => text(row?.key, 4096) && text(row?.name, 512));
    const ids = this.ids.replace(owner, 'bin', clean.map(row => row.key as string));
    const items: WindowsRecycleItem[] = clean.map((row, index) => {
      const time = typeof row.deletedAt === 'string' ? Date.parse(row.deletedAt) : NaN;
      // На части Windows (на CI — Server) имя элемента корзины приходит полным исходным путём,
      // а не именем файла, как в Проводнике: оставляем последнее звено
      const name = String(row.name).split(/[\\/]/u).filter(Boolean).pop() || String(row.name);
      return { id: ids[index], name, location: text(row.location, 4096) ?? '', deletedAt: Number.isFinite(time) ? new Date(time).toISOString() : null,
        size: typeof row.size === 'number' && Number.isSafeInteger(row.size) && row.size >= 0 ? row.size : null, kind: row.directory === true ? 'directory' : 'file' };
    });
    return { supported: true, items };
  }
  private binKeys(owner: number, ids: unknown): string[] {
    if (!Array.isArray(ids) || !ids.length || ids.length > 1000) throw new DiskError('INVALID_REQUEST', 'Выберите объекты корзины.');
    return ids.map(id => { const key = this.ids.get(owner, 'bin', id); if (!key) throw new DiskError('BIN_EXPIRED', 'Список корзины устарел. Обновите его.'); return key; });
  }
  private async binAct(command: 'bin-restore' | 'bin-purge', owner: number, ids: unknown): Promise<{ done: number; failed: { id: string; name: string; code: string; message: string }[] }> {
    if (!this.windows) throw new DiskError('NOT_WINDOWS', NOT_WINDOWS);
    const keys = this.binKeys(owner, ids);
    const answer: any = await this.host.call(command, { keys }, 10 * 60_000);
    return { done: Number(answer?.done) || 0, failed: (Array.isArray(answer?.failed) ? answer.failed : []).map((row: any) => ({
      id: String((ids as string[])[keys.indexOf(row.key)] ?? ''), name: text(row.name, 512) ?? 'Без имени',
      // Слова человеку: что именно помешало этому объекту. EEXIST — как у остальных занятых имён
      code: row.code === 'OCCUPIED' ? 'EEXIST' : String(row.code), message: BIN_REFUSALS[row.code] || BIN_REFUSALS.FAILED })) };
  }
  recycleBinRestore(owner: number, ids: unknown) { return this.binAct('bin-restore', owner, ids); }
  recycleBinPurge(owner: number, ids: unknown) { return this.binAct('bin-purge', owner, ids); }
  async recycleBinEmpty() {
    if (!this.windows) throw new DiskError('NOT_WINDOWS', NOT_WINDOWS);
    return this.host.call('bin-empty', {}, 120_000);
  }
  /** Для отмены удаления: корзина не сообщает номер при удалении, поэтому ищется по исходному месту и времени. */
  async restoreFromTrash(info: { path: string; deletedAfter: number; size: number | null; name: string }): Promise<void> {
    if (!this.windows) throw new DiskError('UNDO_UNAVAILABLE', 'Возврат из корзины Windows возможен только в Windows.');
    await this.host.call('bin-restore-original', { path: info.path, deletedAfter: info.deletedAfter }, 60_000);
  }
}
