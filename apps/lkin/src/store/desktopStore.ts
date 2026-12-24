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
import { arrange, layout, place, withApps, type Cell, type DeskItem, type SortBy } from '../lib/desktop';
import { deskFiles, deskId, deskRoots, trimCells, type DeskFile } from '../lib/deskFiles';
import { deskMetric, DESK_DEFAULT, DESK_SCALES, type DeskScale } from '../lib/metrics';
import { moveInList } from '../lib/startMenu';
import { resolveSectionPath } from '../lib/sectionAliases';
import { isFileToolPath } from '../lib/fileToolSections';
import { legacyValue, shell } from '../lib/shell';
import { windowsFilesRequest, type WindowsFileEntry, type WindowsRecycleBin, type WindowsRoot } from '../lib/windowsFiles';
import './shellBinding';

/** Закреплено в «Пуске» у нового сотрудника */
const DEFAULT_APPS = ['/explorer', '/registry', '/equipment'];
/** На панели задач */
const DEFAULT_BAR = ['/registry', '/equipment', '/explorer', '/mail'];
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
  return [...new Set(value.filter((p) => typeof p === 'string').map(resolveSectionPath).filter((p) => !isFileToolPath(p)))];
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

  load: () => Promise<void>;
  countTrash: () => Promise<void>;
  select: (ids: string[]) => void;
  setCells: (moves: Record<string, Cell>, area: Size) => void;
  arrangeBy: (by: SortBy, area: Size) => void;
  setScale: (scale: DeskScale) => void;
  setView: (view: DeskPrefs['view']) => void;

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

  // Изменения приходят пачками: копирование папки — десятки событий. Чтение
  // всегда одно, а просьба, пришедшая во время него, повторит его один раз
  let reading: Promise<void> | null = null;
  let again = false;
  const read = async () => {
    try {
      const roots = await windowsFilesRequest<WindowsRoot[]>({ action: 'roots' });
      if ('error' in roots) throw say(roots);
      const desks = deskRoots(roots.data).filter((d) => d.root.available);
      const own = desks.find((d) => !d.shared)?.root || null;
      const lists = await Promise.all(desks.map(async (d) => {
        try { return { ...d, entries: await listAll(d.root.id) }; }
        // Общий стол бывает закрыт политикой: свой из-за этого не прячем
        catch (cause) { if (!d.shared) throw cause; return { ...d, entries: [] }; }
      }));
      const items = deskFiles(lists);
      const here = new Set([...items.map((i) => i.id), ...all().map((i) => i.id)]);
      set({
        items, root: own, roots: desks.map((d) => d.root.id), loading: false,
        selected: get().selected.filter((id) => here.has(id)),
        error: own ? '' : 'Рабочий стол Windows этого компьютера недоступен.',
      });
    } catch (cause: any) {
      // Прежний список остаётся на экране: стол без связи не пуст, а неизвестен
      set({ loading: false, error: cause?.message || 'Не удалось прочитать рабочий стол Windows.' });
    }
  };

  return {
    ...readPrefs(null),
    items: [], selected: [], loading: true, error: '', root: null, roots: [], trashCount: 0,

    load: () => {
      if (reading) { again = true; return reading; }
      reading = (async () => {
        do { again = false; await read(); } while (again);
      })().finally(() => { reading = null; });
      return reading;
    },

    countTrash: async () => {
      const bin = await windowsFilesRequest<WindowsRecycleBin>({ action: 'recycleBin' });
      if (!('error' in bin) && bin.data?.supported) set({ trashCount: bin.data.items?.length || 0 });
    },

    select: (ids) => set({ selected: ids }),

    setCells: (moves, area) => {
      const { cells, scale } = get();
      let next = cells;
      for (const [id, cell] of Object.entries(moves)) {
        const placed = layout(all(), next, area, deskMetric(scale)).cells;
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
      const done = await windowsFilesRequest({ action: 'rename', ref: item.ref, name });
      if ('error' in done) { await get().load(); throw say(done); }
      // Место — у значка, а не у имени: переименованный остаётся где стоял
      const { cells } = get();
      const to = deskId(name, item.shared);
      if (cells[id] && to !== id) { const { [id]: cell, ...rest } = cells; save({ cells: { ...rest, [to]: cell } }); }
      if (get().selected.includes(id)) set({ selected: [to] });
      await get().load();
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
