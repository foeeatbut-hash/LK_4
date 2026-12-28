/**
 * Рабочий стол: что на нём лежит и где именно.
 *
 * Три вида значков, и различие принципиальное:
 *
 *   — ФАЙЛЫ и ПАПКИ — это настоящий рабочий стол Windows, личный и общий. Своего
 *     хранилища у стола нет: создали, переименовали или убрали здесь — то же
 *     произошло в Windows, и наоборот. Доступ к диску даёт «Проводник»
 *     (windowsFilesRequest), стол только показывает;
 *   — ПРОГРАММЫ LK-in и корзина — не файлы, а настройка сотрудника;
 *   — МЕСТА значков, закреплённое в «Пуске» и на панели, вид стола — тоже его
 *     настройка. Она лежит в общей базе (часть `desk`, src/lib/shell.ts) и едет
 *     за человеком на другой компьютер.
 */
import { create } from 'zustand';
import { arrange, layout, place, withApps, BIN_ID, type Cell, type DeskItem, type SortBy } from '../lib/desktop';
import { deskFile, deskFiles, deskId, deskRoots, trimCells, type DeskFile } from '../lib/deskFiles';
import { DeskPatches, keepSame, windowsCells } from '../lib/deskMirror';
import { deskMetric, DESK_DEFAULT, DESK_SCALES, type DeskScale } from '../lib/metrics';
import { moveInList } from '../lib/startMenu';
import { isRemovedHref, resolveSectionPath } from '../lib/sectionAliases';
import { isFileToolPath } from '../lib/fileToolSections';
import { legacyValue, shell } from '../lib/shell';
import { windowsFilesRequest, type WindowsDeskPlaces, type WindowsFileEntry, type WindowsRecycleBin, type WindowsRoot } from '../lib/windowsFiles';
import './shellBinding';

/** Закреплено в «Пуске» у нового сотрудника */
const DEFAULT_APPS = ['/explorer', '/registry', '/equipment'];
/** На панели задач */
const DEFAULT_BAR = ['/registry', '/equipment', '/explorer'];
/** Значками на столе, рядом с файлами */
const DEFAULT_ICONS = ['/explorer', '/registry', '/equipment', '/catalog'];
const VIEWS = ['icons', 'list'] as const;

/** Настройка стола, как она лежит в базе */
interface DeskPrefs {
  apps: string[]; bar: string[]; icons: string[];
  cells: Record<string, Cell>;
  sortBy: SortBy; scale: DeskScale; view: (typeof VIEWS)[number];
}

const paths = (value: unknown, fallback: string[]): string[] => {
  if (!Array.isArray(value)) return fallback;
  // Закреплённое сотрудник расставлял руками — переименование программы не
  // должно стирать его набор: старый путь переводим, а не выбрасываем
  return [...new Set(value.filter((p) => typeof p === 'string').map(resolveSectionPath).filter((p) => !isFileToolPath(p) && !isRemovedHref(p)))];
};
const cellsOf = (value: any): Record<string, Cell> => Object.fromEntries(Object.entries(value && typeof value === 'object' ? value : {})
  .filter(([, c]: any) => Number.isInteger(c?.col) && Number.isInteger(c?.row) && c.col >= 0 && c.row >= 0)) as Record<string, Cell>;

function readPrefs(value: any): DeskPrefs {
  return {
    apps: paths(value?.apps, DEFAULT_APPS), bar: paths(value?.bar, DEFAULT_BAR), icons: paths(value?.icons, DEFAULT_ICONS),
    cells: cellsOf(value?.cells),
    sortBy: ['name', 'kind', 'date'].includes(value?.sortBy) ? value.sortBy : 'name',
    scale: DESK_SCALES.some((s) => s.id === value?.scale) ? value.scale : DESK_DEFAULT,
    view: value?.view === 'list' ? 'list' : 'icons',
  };
}

type Size = { w: number; h: number };

interface DesktopState extends DeskPrefs {
  items: DeskFile[];
  selected: string[];
  /** Первое чтение ещё идёт: пустой стол показывать рано */
  loading: boolean;
  error: string;
  /** Папка личного стола; null — стол Windows недоступен */
  root: WindowsRoot | null;
  /** Папки, за которыми следим */
  roots: string[];
  /** Сколько лежит в корзине Windows — числом на значке */
  trashCount: number;
  /** Где значки стоят в Windows: место для тех, кого в LK-in не двигали */
  windows: Record<string, Cell>;

  /** Перечитать стол. Папка названа — только её */
  load: (rootId?: string) => Promise<void>;
  /** Сведения о файлах, догнавшие список с медленной сети */
  details: (rootId: string, entries: WindowsFileEntry[]) => void;
  /** Показать созданное, не дожидаясь списка */
  put: (entry: WindowsFileEntry, rootId: string) => string;
  /** Скрыть, пока Windows убирает; `undo` — отказала, значки на месте */
  hide: (ids: string[]) => { done: () => void; undo: () => void };
  readPlaces: () => Promise<void>;
  countTrash: () => Promise<void>;
  select: (ids: string[]) => void;
  setCells: (moves: Record<string, Cell>, area: Size) => void;
  arrangeBy: (by: SortBy, area: Size) => void;
  setScale: (scale: DeskScale) => void;
  setView: (view: DeskPrefs['view']) => void;
  /** Забыть места файлов в LK-in: стоят как в Windows */
  asWindows: () => void;

  pinApp: (path: string) => void;
  unpinApp: (path: string) => void;
  /** Переставить закреплённую программу: перетаскивание плиток в Пуске */
  moveApp: (from: number, to: number) => void;
  pinBar: (path: string) => void;
  unpinBar: (path: string) => void;
  addIcon: (path: string) => void;
  removeIcon: (path: string) => void;

  rename: (id: string, name: string) => Promise<void>;
}

/** Раскладка Windows — своя у каждого компьютера, поэтому помнит её этот браузер, а не общая база */
const PLACES_KEY = 'lkin_desk_windows_places';
function rememberedPlaces(): Record<string, Cell> {
  try { return cellsOf(JSON.parse(localStorage.getItem(PLACES_KEY) || 'null')); } catch { return {}; }
}
/** Номер файла для сверки: под тем же именем мог оказаться другой. У медленной сети его сначала нет */
export const itemIdOf = (entry: WindowsFileEntry): string | undefined => (entry.detailsPending || !entry.fileId || entry.fileId.startsWith('path:') ? undefined : entry.fileId);

/**
 * Где значки стояли только что, если места им никто не назначал. Без этого новый
 * файл с именем на «А» сдвигал бы всех соседей: свободные клетки раздаются по алфавиту.
 */
let standing: Record<string, Cell> = {};
export const keepStanding = (cells: Map<string, Cell>): void => { standing = Object.fromEntries(cells); };
/** Запасные места: сначала как в Windows, потом — где значок уже стоит */
export const otherwise = (windows: Record<string, Cell>): Record<string, Cell>[] => [windows, standing];

const say = (response: { error: { message: string } }): Error => new Error(response.error.message);

async function listAll(rootId: string): Promise<WindowsFileEntry[]> {
  const out: WindowsFileEntry[] = [];
  for (let offset: number | null = 0; offset !== null;) {
    const page = await windowsFilesRequest<{ entries: WindowsFileEntry[]; nextOffset: number | null }>(
      { action: 'list', ref: { rootId, relativePath: '' }, offset, limit: 500 });
    if ('error' in page) throw say(page);
    out.push(...(page.data.entries || []));
    // Страница, которая не продвигает чтение, зациклила бы его навсегда
    offset = page.data.nextOffset !== null && page.data.nextOffset > offset ? page.data.nextOffset : null;
  }
  return out;
}

export const useDesktopStore = create<DesktopState>((set, get) => {
  const save = (patch: Partial<DeskPrefs>) => {
    set(patch);
    const { apps, bar, icons, cells, sortBy, scale, view, items } = get();
    shell.save('desk', { apps, bar, icons, sortBy, scale, view, cells: trimCells(cells, items.map((i) => i.id)) });
  };
  const all = (): DeskItem[] => withApps(get().items, get().icons);

  // Списки держим по папкам: изменилась одна — читаем только её
  const lists = new Map<string, { root: WindowsRoot; shared: boolean; entries: WindowsFileEntry[] }>();
  const patches = new DeskPatches();
  const show = (began = 0, more: Partial<DesktopState> = {}) => {
    const items = keepSame(get().items, patches.apply(deskFiles([...lists.values()]), began));
    const here = new Set([...items, ...withApps([], get().icons)].map((i) => i.id));
    const selected = get().selected.every((id) => here.has(id)) ? get().selected : get().selected.filter((id) => here.has(id));
    set({ ...more, items, selected });
  };

  // Чтение всегда одно; просьбы, пришедшие во время него, исполнит одно следующее
  let reading: Promise<void> | null = null;
  let asked: Set<string> | null = null;
  const read = async (only: Set<string>) => {
    const began = patches.begin();
    try {
      // Где лежит стол, Windows спрашиваем при полном чтении: от появления файла папка не переезжает
      if (only.has('') || !lists.size) {
        const roots = await windowsFilesRequest<WindowsRoot[]>({ action: 'roots' });
        if ('error' in roots) throw say(roots);
        const desks = deskRoots(roots.data).filter((d) => d.root.available);
        const ids = new Set(desks.map((d) => d.root.id));
        for (const id of [...lists.keys()]) if (!ids.has(id)) lists.delete(id);
        await Promise.all(desks.map(async (d) => {
          // Общий стол бывает закрыт политикой: свой из-за этого не прячем
          const entries = await listAll(d.root.id).catch((cause) => { if (!d.shared) throw cause; return []; });
          lists.set(d.root.id, { ...d, entries });
        }));
        const own = desks.find((d) => !d.shared)?.root || null;
        show(began, {
          root: own, loading: false, error: own ? '' : 'Рабочий стол Windows этого компьютера недоступен.',
          ...(get().roots.join('|') === [...ids].join('|') ? {} : { roots: [...ids] }),
        });
        return;
      }
      await Promise.all([...only].map(async (id) => { const known = lists.get(id); if (known) lists.set(id, { ...known, entries: await listAll(id) }); }));
      show(began, { error: get().root ? '' : get().error });
    } catch (cause: any) {
      // Прежний список остаётся на экране: стол без связи не пуст, а неизвестен
      set({ loading: false, error: cause?.message || 'Не удалось прочитать рабочий стол Windows.' });
    }
  };

  return {
    ...readPrefs(null),
    items: [], selected: [], loading: true, error: '', root: null, roots: [], trashCount: 0, windows: rememberedPlaces(),

    load: (rootId = '') => {
      (asked ??= new Set()).add(rootId);
      reading ??= (async () => {
        while (asked) { const now = asked; asked = null; await read(now); }
      })().finally(() => { reading = null; });
      return reading;
    },

    details: (rootId, entries) => {
      const known = lists.get(rootId);
      if (!known) return;
      const late = new Map(entries.map((entry) => [entry.name, entry]));
      lists.set(rootId, { ...known, entries: known.entries.map((entry) => late.get(entry.name) || entry) });
      show();
    },

    put: (entry, rootId) => {
      const item = deskFile(entry, rootId, !!lists.get(rootId)?.shared);
      patches.add([{ id: item.id, put: item }], true);
      show();
      return item.id;
    },
    hide: (ids) => {
      const patch = patches.add(ids.map((id) => ({ id, put: null })));
      show();
      return { done: patch.done, undo: () => { patch.undo(); show(); } };
    },

    readPlaces: async () => {
      const answer = await windowsFilesRequest<WindowsDeskPlaces | null>({ action: 'deskPlaces' });
      if ('error' in answer || !answer.data) return;
      const windows = windowsCells(answer.data, (item) => (item.root ? deskId(item.name, item.root === 'publicDesktop')
        : /645FF040/i.test(item.name) ? BIN_ID : null));
      if (JSON.stringify(windows) === JSON.stringify(get().windows)) return;
      set({ windows });
      try { localStorage.setItem(PLACES_KEY, JSON.stringify(windows)); } catch { /* память браузера закрыта: спросим в следующий раз */ }
    },

    countTrash: async () => {
      const bin = await windowsFilesRequest<WindowsRecycleBin>({ action: 'recycleBin' });
      if (!('error' in bin) && bin.data?.supported && bin.data.items?.length !== get().trashCount) set({ trashCount: bin.data.items?.length || 0 });
    },

    select: (ids) => set({ selected: ids }),

    setCells: (moves, area) => {
      const { cells, scale } = get();
      let next = cells;
      for (const [id, cell] of Object.entries(moves)) {
        const placed = layout(all(), next, area, deskMetric(scale), otherwise(get().windows)).cells;
        next = place(next, id, cell, placed);
      }
      save({ cells: next });
    },

    arrangeBy: (by, area) => {
      // Места файлов, которых на этом компьютере нет, не трогаем: их стол не видно
      const here = new Set(all().map((i) => i.id));
      const others = Object.fromEntries(Object.entries(get().cells).filter(([id]) => !here.has(id)));
      save({ cells: { ...others, ...arrange(all(), by, area, deskMetric(get().scale)) }, sortBy: by });
    },
    // Места значков не сбрасываем: клетка остаётся та же, меняется её размер.
    // Что не влезло в новую сетку, разложит layout — и объявит, если стол мал
    setScale: (scale) => save({ scale }),
    setView: (view) => save({ view }),
    asWindows: () => {
      const here = new Set([BIN_ID, ...get().items.map((i) => i.id)]);
      save({ cells: Object.fromEntries(Object.entries(get().cells).filter(([id]) => !here.has(id))) });
      void get().readPlaces();
    },

    pinApp: (path) => { if (!isFileToolPath(path) && !get().apps.includes(path)) save({ apps: [...get().apps, path] }); },
    unpinApp: (path) => save({ apps: get().apps.filter((p) => p !== path) }),
    moveApp: (from, to) => {
      const apps = moveInList(get().apps, from, to);
      if (apps !== get().apps) save({ apps });
    },
    pinBar: (path) => { if (!isFileToolPath(path) && !get().bar.includes(path)) save({ bar: [...get().bar, path] }); },
    unpinBar: (path) => save({ bar: get().bar.filter((p) => p !== path) }),
    addIcon: (path) => { if (!isFileToolPath(path) && !get().icons.includes(path)) save({ icons: [...get().icons, path] }); },
    removeIcon: (path) => save({ icons: get().icons.filter((p) => p !== path) }),

    rename: async (id, name) => {
      const item = get().items.find((i) => i.id === id);
      if (!item || !name || name === item.entry.name) return;
      // Новое имя видно сразу; отказала Windows — вернётся прежнее
      const slash = item.ref.relativePath.lastIndexOf('/') + 1;
      const next = deskFile({ ...item.entry, name, relativePath: item.ref.relativePath.slice(0, slash) + name }, item.ref.rootId, item.shared);
      const patch = patches.add([...(next.id === id ? [] : [{ id, put: null }]), { id: next.id, put: next }]);
      // Место — у значка, а не у имени: переименованный остаётся где стоял
      const cellFrom = get().cells[id], windowsFrom = get().windows[id];
      const move = (from: string, to: string) => {
        if (from === to) return;
        const swap = (cells: Record<string, Cell>, cell: Cell) => { const { [from]: _gone, ...rest } = cells; return { ...rest, [to]: cell }; };
        if (windowsFrom) set({ windows: swap(get().windows, windowsFrom) });
        if (cellFrom) save({ cells: swap(get().cells, cellFrom) });
        if (get().selected.includes(from)) set({ selected: [to] });
      };
      move(id, next.id);
      show();
      const done = await windowsFilesRequest({ action: 'rename', ref: item.ref, itemId: itemIdOf(item.entry), name });
      if ('error' in done) { patch.undo(); move(next.id, id); show(); void get().load(); throw say(done); }
      patch.done();
    },
  };
});

/** Стол прежних версий: что закреплено и как разложено, из памяти этого браузера */
function legacyPrefs(): Partial<Record<keyof DeskPrefs, unknown>> | null {
  const old = (key: string) => legacyValue<any>(shell.user, key);
  const value = {
    apps: old('flux_desk_apps'), bar: old('flux_bar_apps'),
    sortBy: old('flux_desk_sort'), scale: old('flux_desk_scale'), view: old('flux_desk_view'),
  };
  return Object.values(value).some((v) => v !== null) ? value : null;
}

shell.register('desk', {
  conflict: 'merge',
  apply: (value, from) => {
    const legacy = !value && from === 'server' ? legacyPrefs() : null;
    const prefs = readPrefs(value || legacy);
    useDesktopStore.setState(prefs);
    if (legacy) shell.save('desk', prefs);
  },
});
