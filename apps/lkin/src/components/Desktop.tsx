/**
 * Рабочий стол: значки под окнами.
 *
 * Файлы и папки здесь — настоящий рабочий стол Windows этого компьютера, личный
 * и общий: что создано или убрано на столе LK-in, то создано и убрано в Windows,
 * и наоборот. Рядом стоят программы LK-in и корзина.
 *
 * Что лежит на столе — src/store/desktopStore.ts, действия над файлами —
 * desktop/useDeskFiles.ts, раскладку по клеткам считает src/lib/desktop.ts.
 * Здесь только показ, мышь и клавиши.
 */
import React from 'react';
import { keepStanding, otherwise, useDesktopStore } from '../store/desktopStore';
import { useShellReady } from '../store/shellBinding';
import { useUploadStore } from '../store/uploadStore';
import { useAppContext } from '../store/policyStore';
import { sectionAccess } from '../lib/appPolicy';
import { SECTIONS, sectionForPath } from '../workspace/sections';
import { cellToXY, layout, sortItems, withApps, xyToCell, BIN_ID, type Cell, type DeskItem } from '../lib/desktop';
import { deskMetric } from '../lib/metrics';
import { clickSelection, neighbour } from '../lib/deskSelection';
import { collectDropped, hasOsFiles } from '../lib/explorerUploadCore';
import { onWindowsFilesChanged, windowsFilesRequest } from '../lib/windowsFiles';
import { getClip, subscribeClip } from './files/fileOps';
import type { CreateKind } from './files/createEntry';
import ContextMenu from './ContextMenu';
import DeskIcon, { titleOf, type DeskIconActions } from './desktop/DeskIcon';
import DeskList from './desktop/DeskList';
import { deskMenu, iconMenu } from './desktop/deskMenus';
import { isDeskFile, useDeskFiles } from './desktop/useDeskFiles';

/** Перенос файлов между столом и окнами «Проводника»: один формат в обе стороны */
const FILES_MIME = 'application/x-flux-entries';
/** Откуда начали тянуть — чтобы по столу ехала вся группа, сохраняя расстояния */
const DESK_MIME = 'application/x-lk-desk';

export default function Desktop(_props: { screenOrigin?: { x: number; y: number } } = {}) {
  const { items, icons, cells, sortBy, scale, view, selected, error, loading, root, roots, trashCount, windows } = useDesktopStore();
  const { load, details, readPlaces, asWindows, countTrash, select, setCells, arrangeBy, setScale, setView } = useDesktopStore.getState();
  const ready = useShellReady((s) => s.ready);
  const files = useDeskFiles();
  const ctx = useAppContext();
  const metric = deskMetric(scale);
  const list = view === 'list';
  const canPaste = React.useSyncExternalStore(subscribeClip, () => !!getClip());

  const ref = React.useRef<HTMLDivElement>(null);
  const pick = React.useRef<HTMLInputElement>(null);
  const [area, setArea] = React.useState({ w: 0, h: 0 });
  const [menu, setMenu] = React.useState<{ x: number; y: number; id: string | null } | null>(null);
  const [renaming, setRenaming] = React.useState<{ id: string; value: string } | null>(null);
  const [band, setBand] = React.useState<{ x1: number; y1: number; x2: number; y2: number } | null>(null);
  const [dragging, setDragging] = React.useState<string[]>([]);
  const [over, setOver] = React.useState<string | null>(null);
  const anchor = React.useRef<string | null>(null);

  // ── Что на столе ─────────────────────────────────────────────────────────
  // Значки не показываем, пока не известно, что лежит на столе: программы заняли бы
  // места файлов и тут же отъехали. Но диск, который молчит, стол не держит
  const [waited, setWaited] = React.useState(false);
  React.useEffect(() => {
    void load().then(() => { void countTrash(); void readPlaces(); });
    const timer = setTimeout(() => setWaited(true), 3_000);
    return () => clearTimeout(timer);
  }, []);

  // Изменения из Windows. Папку слушает «Проводник» и сам собирает события в пачки
  // (server/disk/watch.ts); стол перечитывает изменившуюся папку сразу
  const watched = roots.join('|');
  React.useEffect(() => {
    const refs = watched ? watched.split('|').map((rootId) => ({ rootId, relativePath: '' })) : [];
    for (const at of refs) void windowsFilesRequest({ action: 'watch', ref: at });
    const off = onWindowsFilesChanged((change) => {
      if (!refs.some((r) => r.rootId === change.rootId)) return;
      if (change.entries) { if (!change.relativePath) details(change.rootId, change.entries); return; }
      // Своё действие названо файлом, чужое — папкой; изменения глубже стола на нём не видны
      if (!change.relativePath.includes('/')) void load(change.rootId);
    });
    // Событие можно пропустить: компьютер спал, сеть пропадала. Вернулись к окну — сверяемся
    let asked = Date.now();
    const back = () => { if (Date.now() - asked > 5_000) { asked = Date.now(); void load(); void countTrash(); void readPlaces(); } };
    window.addEventListener('focus', back);
    // Стол недоступен (сетевой профиль, OneDrive ещё не поднялся) — пробуем снова сами
    const retry = refs.length ? null : setInterval(() => { void load(); }, 15_000);
    return () => {
      off(); window.removeEventListener('focus', back);
      if (retry) clearInterval(retry);
      for (const at of refs) void windowsFilesRequest({ action: 'unwatch', ref: at });
    };
  }, [watched]);

  React.useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => { const r = el.getBoundingClientRect(); setArea({ w: Math.round(r.width), h: Math.round(r.height) }); });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Программа, закрытая правом, со стола пропадает так же, как из «Пуска»
  const all = React.useMemo(() => withApps(items, icons.filter((p) => SECTIONS.some((s) => s.path === p)
    && sectionAccess(sectionForPath(p), ctx) === 'open')), [items, icons, ctx]);
  const placed = React.useMemo(() => {
    const out = layout(all, cells, area, metric, otherwise(windows));
    if (area.w > 0 && !loading) keepStanding(out.cells);
    return out;
  }, [all, cells, area, metric, windows, loading]);
  /** Порядок для Shift и клавиш: как видит глаз — столбцами, а списком — строками */
  const order = React.useMemo(() => (list ? sortItems(all, sortBy).map((i) => i.id)
    : [...placed.cells.entries()].sort(([, a], [, b]) => a.col - b.col || a.row - b.row).map(([id]) => id)), [all, list, sortBy, placed]);
  const byId = React.useMemo(() => new Map(all.map((i) => [i.id, i])), [all]);
  // Значок исчез, пока вводили имя, — поле исчезает вместе с ним
  React.useEffect(() => { if (renaming && !byId.has(renaming.id)) setRenaming(null); }, [byId, renaming]);

  const startRename = (item: DeskItem | undefined) => { if (isDeskFile(item)) setRenaming({ id: item.id, value: item.name }); };
  const commitRename = async (item: DeskItem) => {
    const typed = renaming?.value ?? '';
    if (!isDeskFile(item) || !typed.trim()) { setRenaming(null); return; }
    if (await files.rename(item, typed)) { setRenaming(null); ref.current?.focus({ preventScroll: true }); }
  };
  const create = async (kind: CreateKind) => {
    const id = await files.create(kind);
    if (id) startRename(useDesktopStore.getState().items.find((i) => i.id === id));
  };

  // ── Мышь ─────────────────────────────────────────────────────────────────
  const press = (e: React.PointerEvent, item: DeskItem) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    ref.current?.focus({ preventScroll: true });
    // Нажали по уже выделенному без клавиш — может, потянут всю группу; снимем остальное при отпускании
    if (selected.includes(item.id) && !e.ctrlKey && !e.metaKey && !e.shiftKey) return;
    const next = clickSelection({ ids: selected, anchor: anchor.current }, order, item.id, { ctrl: e.ctrlKey || e.metaKey, shift: e.shiftKey });
    anchor.current = next.anchor;
    select(next.ids);
  };
  const release = (e: React.MouseEvent, item: DeskItem) => {
    if (e.ctrlKey || e.metaKey || e.shiftKey || selected.length < 2) return;
    anchor.current = item.id;
    select([item.id]);
  };

  const startBand = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const box = ref.current?.getBoundingClientRect();
    if (!box) return;
    ref.current?.focus({ preventScroll: true });
    const keep = e.ctrlKey || e.metaKey ? selected : [];
    if (!keep.length) select([]);
    if (list) return;
    const x1 = e.clientX - box.left, y1 = e.clientY - box.top;
    let frame = 0, last: PointerEvent;
    // Мышь присылает движений больше, чем кадров на экране: считаем раз в кадр
    const onMove = (ev: PointerEvent) => { last = ev; frame ||= requestAnimationFrame(() => { frame = 0; draw(last); }); };
    const draw = (ev: PointerEvent) => {
      const x2 = ev.clientX - box.left, y2 = ev.clientY - box.top;
      setBand({ x1, y1, x2, y2 });
      const hit = order.filter((id) => {
        const cell = placed.cells.get(id);
        if (!cell) return false;
        const p = cellToXY(cell, metric);
        return p.x < Math.max(x1, x2) && p.x + metric.w > Math.min(x1, x2) && p.y < Math.max(y1, y2) && p.y + metric.h > Math.min(y1, y2);
      });
      const next = [...new Set([...keep, ...hit])], now = useDesktopStore.getState().selected;
      if (next.length !== now.length || next.some((id, index) => id !== now[index])) select(next);
    };
    const done = () => {
      if (frame) { cancelAnimationFrame(frame); draw(last); }
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', done);
      window.removeEventListener('pointercancel', done);
      setBand(null);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', done);
    window.addEventListener('pointercancel', done);
  };

  const cellAt = (e: React.DragEvent, dx = metric.w / 2, dy = metric.h / 2): Cell => {
    const box = ref.current!.getBoundingClientRect();
    return xyToCell(e.clientX - box.left - dx, e.clientY - box.top - dy, area, metric);
  };
  const onDragStart = (e: React.DragEvent, item: DeskItem) => {
    if (renaming) { e.preventDefault(); return; }
    const ids = selected.includes(item.id) ? selected : [item.id];
    const picked = ids.map((id) => byId.get(id)).filter(isDeskFile);
    const box = e.currentTarget.getBoundingClientRect();
    e.dataTransfer.effectAllowed = 'copyMove';
    e.dataTransfer.setData(DESK_MIME, JSON.stringify({ lead: item.id, ids, dx: e.clientX - box.left, dy: e.clientY - box.top }));
    if (picked.length) e.dataTransfer.setData(FILES_MIME, JSON.stringify(picked.map((i) => ({ ref: i.ref, name: i.entry.name, kind: i.entry.kind }))));
    setDragging(ids);
  };

  /** Принять перенос. `into` — значок, на который отпустили: папка или корзина */
  const drop = async (e: React.DragEvent, into?: DeskItem) => {
    e.preventDefault(); e.stopPropagation();
    setOver(null); setDragging([]);
    const read = (mime: string) => { try { return JSON.parse(e.dataTransfer.getData(mime) || 'null'); } catch { return null; } };
    const copy = e.ctrlKey || e.metaKey;
    const parent = isDeskFile(into) && into.kind === 'folder' ? into.ref : undefined;
    const own = read(DESK_MIME) as { lead: string; ids: string[]; dx: number; dy: number } | null;
    const cell = list ? null : cellAt(e, own?.dx, own?.dy);

    if (into?.id === BIN_ID) { if (own) await files.trash(own.ids); return; }
    if (own && !parent && !copy) {
      // Переставили по столу: группа едет целиком, сохраняя расстояния
      const lead = placed.cells.get(own.lead);
      if (!cell || !lead) return;
      setCells(Object.fromEntries(own.ids.flatMap((id) => {
        const at = placed.cells.get(id);
        const to = at && { col: at.col + cell.col - lead.col, row: at.row + cell.row - lead.row };
        return to ? [[id, { col: clamp(to.col, placed.size.cols), row: clamp(to.row, placed.size.rows) }]] : [];
      })), area);
      return;
    }
    const brought = read(FILES_MIME);
    if (Array.isArray(brought) && brought.length) {
      const before = new Set(useDesktopStore.getState().items.map((i) => i.id));
      await files.bring(brought.filter((i: any) => i.name !== (isDeskFile(into) ? into.entry.name : '')), copy, parent);
      if (cell && !parent) settle(before, cell);
      return;
    }
    // Программу принесли из «Пуска»: ставим её в ту клетку, куда отпустили
    const app = (() => { try { return JSON.parse(e.dataTransfer.getData('text/plain') || 'null'); } catch { return null; } })();
    if (app?.type === 'app_pin' && typeof app.path === 'string') {
      useDesktopStore.getState().addIcon(app.path);
      if (cell) setCells({ [`app:${app.path}`]: cell }, area);
      return;
    }
    if (hasOsFiles(e.dataTransfer) && root) {
      const set = await collectDropped(e.dataTransfer);
      // Тот же стол открыт и в Windows: файл, который уже здесь лежит, второй раз не кладём
      const here = useDesktopStore.getState().items;
      const fresh = set.files.filter((f) => parent || f.dirs.length || !here.some((i) => i.entry.name === f.file.name
        && i.entry.size === f.file.size && Math.abs(new Date(i.entry.modifiedAt).getTime() - f.file.lastModified) < 2_000));
      if (!fresh.length && !set.emptyDirs.length) return;
      await useUploadStore.getState().enqueueDropped({ ...set, files: fresh }, { rootId: (parent || { rootId: root.id }).rootId, path: parent?.relativePath || '' });
    }
  };
  /** Новые значки — рядом с местом, куда целились, а не где-нибудь */
  const settle = (before: Set<string>, cell: Cell) => {
    const fresh = useDesktopStore.getState().items.filter((i) => !before.has(i.id));
    if (fresh.length) setCells(Object.fromEntries(fresh.map((i, n) => [i.id, { col: clamp(cell.col, placed.size.cols), row: clamp(cell.row + n, placed.size.rows) }])), area);
  };
  const allowDrop = (e: React.DragEvent) => {
    if (![DESK_MIME, FILES_MIME, 'Files', 'text/plain'].some((t) => e.dataTransfer.types.includes(t))) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = e.ctrlKey || e.dataTransfer.types.includes('Files') ? 'copy' : 'move';
  };

  // ── Клавиши: только когда человек на столе, а не в окне ──────────────────
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.target !== e.currentTarget) return;
    const ctrl = e.ctrlKey || e.metaKey;
    const one = selected.length === 1 ? byId.get(selected[0]) : undefined;
    const run = (act: () => void) => { e.preventDefault(); act(); };
    const go = (id: string | null) => { if (!id) return; if (!e.shiftKey) anchor.current = id; select(e.shiftKey ? [...new Set([...selected, id])] : [id]); };
    if (e.key.startsWith('Arrow') && !ctrl && !e.altKey) {
      const from = selected[selected.length - 1] || null;
      run(() => go(list ? order[Math.min(order.length - 1, Math.max(0, order.indexOf(from || '') + (e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : -1)))]
        : neighbour(placed.cells, from, e.key)));
    } else if (e.key === 'Enter' && e.altKey) { if (isDeskFile(one)) run(() => files.properties(one)); }
    else if (e.key === 'Enter') run(() => selected.forEach((id) => { const item = byId.get(id); if (item) files.open(item); }));
    else if (e.key === 'F2') run(() => startRename(one));
    else if (e.key === 'Delete') run(() => { void files.trash(selected); });
    else if (e.key === 'F5') run(() => { void load(); });
    else if (e.key === 'Escape') select([]);
    else if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) run(() => {
      const box = ref.current!.getBoundingClientRect();
      const cell = one && placed.cells.get(one.id);
      const at = cell ? cellToXY(cell, metric) : { x: 40, y: 40 };
      setMenu({ x: box.left + at.x + metric.w / 2, y: box.top + at.y + metric.h / 2, id: one?.id || null });
    });
    else if (ctrl && !e.altKey && !e.shiftKey) {
      // По клавише, а не по букве: раскладка бывает русской
      if (e.code === 'KeyA') run(() => select(order));
      else if (e.code === 'KeyC') run(() => { void files.take(selected, false); });
      else if (e.code === 'KeyX') run(() => { void files.take(selected, true); });
      else if (e.code === 'KeyV') run(() => { void files.paste(); });
      else if (e.code === 'KeyZ') run(() => { void files.undo(); });
    } else if (e.key.length === 1 && !e.altKey && e.key !== ' ') {
      // Буква — следующий значок на неё, как в Windows
      const letter = e.key.toLowerCase();
      const start = order.indexOf(selected[0] || '') + 1;
      go([...order.slice(start), ...order.slice(0, start)].find((id) => titleOf(byId.get(id)!).toLowerCase().startsWith(letter)) || null);
    }
  };

  const openMenu = (e: React.MouseEvent, item: DeskItem) => {
    e.preventDefault(); e.stopPropagation();
    ref.current?.focus({ preventScroll: true });
    if (!selected.includes(item.id)) { anchor.current = item.id; select([item.id]); }
    setMenu({ x: e.clientX, y: e.clientY, id: item.id });
  };
  // Обработчики для значков одни на всё время: значок перерисовывается, только когда изменился он сам
  const latest = React.useRef<DeskIconActions>(null!);
  latest.current = {
    onRename: (item, value) => setRenaming({ id: item.id, value }),
    onRenameCommit: (item) => { void commitRename(item); },
    onRenameCancel: () => { setRenaming(null); ref.current?.focus({ preventScroll: true }); },
    onDragStart, onDragEnd: () => { setDragging([]); setOver(null); },
    onDragOver: (e, item) => { allowDrop(e); e.stopPropagation(); setOver(item.id); },
    onDragLeave: (item) => setOver((id) => (id === item.id ? null : id)),
    onDrop: (e, item) => { void drop(e, item); },
    onPress: press, onRelease: release, onOpen: files.open, onMenu: openMenu,
  };
  const chosen = React.useMemo(() => new Set(selected), [selected]);
  const dragged = React.useMemo(() => new Set(dragging), [dragging]);

  const target = menu?.id ? byId.get(menu.id) : undefined;
  const menuIds = target && selected.includes(target.id) ? selected.filter((id) => isDeskFile(byId.get(id))) : target ? [target.id] : [];

  return (
    <div
      ref={ref}
      data-flux-desk
      role="listbox"
      aria-label="Рабочий стол"
      aria-multiselectable
      tabIndex={0}
      onKeyDown={onKeyDown}
      onPointerDown={startBand}
      onContextMenu={(e) => { e.preventDefault(); select([]); setMenu({ x: e.clientX, y: e.clientY, id: null }); }}
      onDragOver={allowDrop}
      onDrop={(e) => { void drop(e); }}
      className="absolute inset-0 overflow-hidden select-none outline-none"
    >
      {/* Свои значки человека ещё едут из базы — начальные не показываем: они бы подменились на глазах */}
      {ready && (!loading || waited) && !list && area.w > 0 && all.map((item) => {
        const cell = placed.cells.get(item.id);
        if (!cell) return null;
        const at = cellToXY(cell, metric);
        return (
          <DeskIcon
            key={item.id} item={item} x={at.x} y={at.y} metric={metric}
            selected={chosen.has(item.id)} dragged={dragged.has(item.id)} dropInto={over === item.id}
            badge={item.id === BIN_ID ? trashCount : undefined}
            renaming={renaming?.id === item.id ? renaming.value : null}
            act={latest}
          />
        );
      })}
      {ready && list && (
        <DeskList items={all} selected={selected} sortBy={sortBy} onSort={(by) => arrangeBy(by, area)} onSelect={press} onOpen={files.open} onMenu={openMenu} />
      )}

      {band && (
        <div aria-hidden className="pointer-events-none absolute border border-emerald-500 bg-emerald-500/10"
          style={{ left: Math.min(band.x1, band.x2), top: Math.min(band.y1, band.y2), width: Math.abs(band.x2 - band.x1), height: Math.abs(band.y2 - band.y1) }} />
      )}

      {/* Поверх пустого угла, а не строкой сверху: значки от сообщения не сдвигаются */}
      <div className="pointer-events-none absolute right-3 bottom-3 flex flex-col items-end gap-2">
        {!list && area.w > 0 && placed.overflow.length > 0 && (
          <button type="button" onPointerDown={(e) => e.stopPropagation()} onClick={() => setView('list')} className="fx-btn pointer-events-auto">
            Не поместилось: {placed.overflow.length}. Показать списком
          </button>
        )}
        {error && !loading && (
          <div role="status" className="pointer-events-auto flex items-center gap-3 rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 px-3 py-2 text-xs text-amber-900 dark:text-amber-200">
            {error}
            <button type="button" onPointerDown={(e) => e.stopPropagation()} onClick={() => { void load(); }} className="fx-btn">Повторить</button>
          </div>
        )}
      </div>

      <input ref={pick} type="file" multiple hidden aria-label="Добавить файл на стол" onChange={(e) => {
        if (root) useUploadStore.getState().enqueue(Array.from(e.target.files || []).map((file) => ({ file, target: { rootId: root.id, path: '' } })));
        e.target.value = '';
      }} />

      {menu && (
        <ContextMenu x={menu.x} y={menu.y} onClose={() => setMenu(null)} items={target ? iconMenu(target, menuIds, files, startRename) : deskMenu({
          ready: !!root, canPaste, scale, list, sortBy, files, setScale, setView,
          create: (kind) => { void create(kind); }, upload: () => pick.current?.click(),
          sort: (by) => arrangeBy(by, area), asWindows, reload: () => { void load(); void countTrash(); void readPlaces(); },
        })} />
      )}
    </div>
  );
}

const clamp = (n: number, count: number) => Math.min(count - 1, Math.max(0, n));
