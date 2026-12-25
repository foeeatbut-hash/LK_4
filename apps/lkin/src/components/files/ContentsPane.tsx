import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { ChevronDown, ChevronRight, ChevronUp } from 'lucide-react';
import type { WindowsFileEntry } from '../../lib/windowsFiles';
import ContextMenu from '../ContextMenu';
import { X as T, FONT_STACK } from './explorerTheme';
import { FOLDER_COLUMNS, contentsRows, nextSort, type ContentsRow, type FolderColumn, type FolderLayout, type FolderSort, type FolderView } from './viewModel';
import { displayName } from './entryText';
import { entryMetadataKey, requestSystemProperties, systemPropertiesCache, type SystemProperties } from './thumbnails';
import { fitWidth } from './columnFit';
import EntryItem, { type EntryActions, type EntryDoc } from './EntryItem';
import { entryKey, type useSelection } from './useSelection';

type Selection = ReturnType<typeof useSelection>;
export interface ContentsPaneProps {
  /** Уже упорядоченные (`orderedEntries`) */
  entries: WindowsFileEntry[];
  rootId: string;
  selection: Selection;
  view: FolderView;
  onViewChange: (next: FolderView) => void;
  onOpen: (entry: WindowsFileEntry) => void;
  /** Колёсико по папке: открыть в новой вкладке */
  onOpenAside?: (entry: WindowsFileEntry) => void;
  /** Папку нажали: скорее всего, сейчас откроют, список можно читать заранее */
  onPress?: (entry: WindowsFileEntry) => void;
  onContext: (event: React.MouseEvent, entry: WindowsFileEntry) => void;
  onDragStart?: (event: React.DragEvent, entry: WindowsFileEntry) => void;
  onDrop?: (event: React.DragEvent, entry: WindowsFileEntry) => void;
  /** Второй неторопливый щелчок по имени выделенного файла */
  onRename?: (entry: WindowsFileEntry) => void;
  scrollRef?: React.RefObject<HTMLDivElement>;
  /** Где стояла прокрутка, когда из этой папки ушли */
  initialScroll?: number;
  onScrolled?: (top: number) => void;
  faded?: ReadonlySet<string>;
  /** Документооборот: значения своих столбцов и значок «имя не по маске» (docs/docflow-program.md, 3.2). */
  doc?: EntryDoc;
  editing?: { fileId: string; value: string; onChange: (name: string) => void; onCommit: (left?: boolean, next?: 1 | -1) => void; onCancel: () => void };
}

const GRID_LAYOUTS = new Set<FolderLayout>(['extraLarge', 'large', 'medium', 'small', 'tiles']);
const COLUMN_LABEL = Object.fromEntries(FOLDER_COLUMNS.map((column) => [column.id, column.label])) as Record<FolderColumn, string>;
const SORTABLE: Partial<Record<FolderColumn, FolderSort>> = { name: 'name', modified: 'modified', type: 'type', size: 'size' };
const TILE: Partial<Record<FolderLayout, number>> = { extraLarge: 272, large: 120, medium: 100, small: 220, tiles: 250 };
const ROW: Partial<Record<FolderLayout, number>> = { extraLarge: 308, large: 144, medium: 100, tiles: 68, content: 52 };
const LIST_COLUMN = 240, GROUP = 36, EDGE = 4;
const RENAME_DELAY = 550;

const columnWidth = (view: FolderView, id: FolderColumn) => Math.min(800, Math.max(60, view.widths[id] ?? 140));

function rowsForView(source: ContentsRow[], layout: FolderLayout, columns: number): ContentsRow[][] {
  if (!GRID_LAYOUTS.has(layout)) return source.map((row) => [row]);
  const rows: ContentsRow[][] = [];
  let batch: ContentsRow[] = [];
  const flush = () => { if (batch.length) rows.push(batch); batch = []; };
  for (const row of source) {
    if (row.kind === 'group') { flush(); rows.push([row]); continue; }
    batch.push(row);
    if (batch.length === columns) flush();
  }
  flush();
  return rows;
}

export default function ContentsPane({ entries, rootId, selection, view, onViewChange, onOpen, onOpenAside, onPress, onContext, onDragStart, onDrop, onRename, scrollRef, initialScroll = 0, onScrolled, faded, editing, doc }: ContentsPaneProps) {
  const pane = useRef<HTMLElement>(null);
  const headerRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ width: 800, height: 500 });
  const [columnMenu, setColumnMenu] = useState<{ x: number; y: number; column: FolderColumn; full?: boolean } | null>(null);
  const [columnOver, setColumnOver] = useState<FolderColumn | null>(null);
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const [band, setBand] = useState<{ x: number; y: number; width: number; height: number } | null>(null);
  const typed = useRef<{ text: string; timer?: ReturnType<typeof setTimeout> }>({ text: '' });

  useLayoutEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    const measure = () => setSize((old) => old.width === element.clientWidth && old.height === element.clientHeight ? old : { width: element.clientWidth, height: element.clientHeight });
    const observer = new ResizeObserver(measure);
    observer.observe(element); measure();
    if (initialScroll) element.scrollTop = initialScroll;
    return () => { observer.disconnect(); clearTimeout(typed.current.timer); };
  }, []);

  const grid = GRID_LAYOUTS.has(view.layout), list = view.layout === 'list';
  const lineHeight = view.compact ? 24 : 32;
  const gridColumns = grid ? Math.max(1, Math.floor((size.width - EDGE * 2) / TILE[view.layout]!)) : 1;
  const source = useMemo(() => contentsRows(entries.filter((entry) => view.hidden || !entry.hidden), view, closed), [entries, view.hidden, view.group, closed]);
  const ordered = useMemo(() => source.flatMap((row) => row.kind === 'entry' ? [row.entry] : []), [source]);
  const rowsPerColumn = Math.max(1, Math.floor(size.height / lineHeight));
  const listColumns = useMemo(() => {
    if (!list) return [];
    const columns: ContentsRow[][] = [];
    for (let offset = 0; offset < source.length; offset += rowsPerColumn) columns.push(source.slice(offset, offset + rowsPerColumn));
    return columns;
  }, [source, list, rowsPerColumn]);
  const rows = useMemo(() => list ? [] : rowsForView(source, view.layout, gridColumns), [source, view.layout, gridColumns]);
  const heightOf = (index: number) => rows[index]?.[0]?.kind === 'group' ? GROUP : ROW[view.layout] ?? lineHeight;
  const virtualizer = useVirtualizer({ count: rows.length, getScrollElement: () => containerRef.current, estimateSize: heightOf, overscan: grid && view.layout !== 'small' ? 3 : 12, initialOffset: initialScroll });
  const listVirtualizer = useVirtualizer({ count: listColumns.length, getScrollElement: () => containerRef.current, horizontal: true, estimateSize: () => LIST_COLUMN, overscan: 2 });
  // Высоты заданы видом, а не измерены: сменился вид или группировка — пересчитать
  useLayoutEffect(() => { virtualizer.measure(); }, [rows, view.layout, view.compact]);
  const visible = list ? listVirtualizer.getVirtualItems() : virtualizer.getVirtualItems();
  const columns = view.columns;

  // ── Свойства Windows для видимых строк ──
  const [systemValues, setSystemValues] = useState<Record<string, SystemProperties | null>>({});
  const systemRef = useRef(systemValues); systemRef.current = systemValues;
  const wantsSystem = view.layout === 'details' && columns.some((column) => column === 'created' || column === 'author');
  useEffect(() => {
    if (!wantsSystem) return;
    const controllers: AbortController[] = [];
    for (const virtualRow of visible) for (const item of rows[virtualRow.index] || []) {
      if (item.kind !== 'entry') continue;
      const entry = item.entry, key = entryMetadataKey(rootId, entry);
      if (systemPropertiesCache.has(key) || systemRef.current[key] !== undefined || (entry.author && entry.createdAt)) continue;
      const controller = new AbortController(); controllers.push(controller);
      void requestSystemProperties(key, { rootId: entry.rootId || rootId, relativePath: entry.relativePath, ...(entry.draftId ? { draftId: entry.draftId } : {}) }, controller.signal)
        .then((properties) => { if (!controller.signal.aborted) setSystemValues((current) => current[key] === properties ? current : { ...current, [key]: properties }); });
    }
    return () => controllers.forEach((controller) => controller.abort());
  }, [wantsSystem, visible, rows, rootId]);
  const systemOf = (entry: WindowsFileEntry) => { if (!wantsSystem) return undefined; const key = entryMetadataKey(rootId, entry); return systemPropertiesCache.get(key) ?? systemValues[key]; };

  // ── Рамка ──
  const pressed = useRef<{ key: string; chosen: boolean; sole: boolean } | null>(null);
  const slow = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const frame = useRef<{ x: number; y: number; clientX: number; clientY: number; base: string[]; active: boolean; pointer: number; raf: number } | null>(null);
  /** Что под рамкой — по расчёту, а не по разметке: строк за краем экрана в разметке нет */
  const under = (box: { x: number; y: number; width: number; height: number }): string[] => {
    const right = box.x + box.width, bottom = box.y + box.height, keys: string[] = [];
    const take = (row: ContentsRow | undefined) => { if (row?.kind === 'entry') keys.push(row.key); };
    if (list) {
      for (let c = Math.max(0, Math.floor(box.x / LIST_COLUMN)); c < listColumns.length && c * LIST_COLUMN < right; c++) for (let r = Math.max(0, Math.floor(box.y / lineHeight)); r < listColumns[c].length && r * lineHeight < bottom; r++) take(listColumns[c][r]);
      return keys;
    }
    const total = view.layout === 'details' ? EDGE + columns.reduce((sum, id) => sum + columnWidth(view, id), 0) : Infinity;
    if (!grid && box.x > total) return keys;
    const cell = (size.width - EDGE * 2) / gridColumns;
    for (let index = 0, top = 0; index < rows.length && top < bottom; index++) {
      const height = heightOf(index);
      if (top + height > box.y) { if (!grid) take(rows[index][0]); else rows[index].forEach((row, at) => { if (EDGE + (at + 1) * cell > box.x && EDGE + at * cell < right) take(row); }); }
      top += height;
    }
    return keys;
  };
  const underRef = useRef(under); underRef.current = under;
  const stretch = useCallback(() => {
    const start = frame.current, element = containerRef.current;
    if (!start?.active || !element) return;
    const edge = element.getBoundingClientRect();
    // У края список едет сам, чем дальше за край, тем быстрее
    const push = (at: number, from: number, to: number) => at < from ? (at - from) / 4 : at > to ? (at - to) / 4 : 0;
    element.scrollTop += push(start.clientY, edge.top + 8, edge.top + element.clientHeight - 8); element.scrollLeft += push(start.clientX, edge.left, edge.left + element.clientWidth);
    const x = Math.max(0, start.clientX - edge.left + element.scrollLeft), y = Math.max(0, Math.min(element.scrollHeight, start.clientY - edge.top + element.scrollTop));
    const box = { x: Math.min(start.x, x), y: Math.min(start.y, y), width: Math.abs(x - start.x), height: Math.abs(y - start.y) };
    setBand((old) => old && old.x === box.x && old.y === box.y && old.width === box.width && old.height === box.height ? old : box);
    selection.set([...new Set([...start.base, ...underRef.current(box)])]);
    start.raf = requestAnimationFrame(stretch);
  }, [selection.set]);
  useEffect(() => () => cancelAnimationFrame(frame.current?.raf ?? 0), []);
  const beginBand = (event: React.PointerEvent) => {
    const element = containerRef.current!, edge = element.getBoundingClientRect();
    // Полоса прокрутки — не место для рамки
    if (event.clientX > edge.left + element.clientWidth || event.clientY > edge.top + element.clientHeight) return;
    frame.current = { x: event.clientX - edge.left + element.scrollLeft, y: event.clientY - edge.top + element.scrollTop, clientX: event.clientX, clientY: event.clientY, base: event.ctrlKey || event.metaKey || event.shiftKey ? selection.ids : [], active: false, pointer: event.pointerId, raf: 0 };
  };
  const moveBand = (event: React.PointerEvent<HTMLDivElement>) => {
    const start = frame.current;
    if (!start || start.pointer !== event.pointerId) return;
    if (!start.active && Math.hypot(event.clientX - start.clientX, event.clientY - start.clientY) < 4) return;
    start.clientX = event.clientX; start.clientY = event.clientY;
    if (!start.active) { start.active = true; event.currentTarget.setPointerCapture(event.pointerId); stretch(); }
  };
  const endBand = () => { if (!frame.current) return; cancelAnimationFrame(frame.current.raf); frame.current = null; setBand(null); };

  // ── Мышь по файлам ──
  const focusList = () => containerRef.current?.focus({ preventScroll: true });
  const act = useRef<EntryActions>(null!);
  act.current = {
    press: (event, entry, onName) => {
      clearTimeout(slow.current);
      if (event.button !== 0) return;
      focusList();
      const chosen = selection.isSelected(entry), plain = !event.ctrlKey && !event.metaKey && !event.shiftKey;
      pressed.current = { key: entryKey(entry), chosen: false, sole: chosen && selection.ids.length === 1 };
      if (entry.kind === 'directory') onPress?.(entry);
      if (!onName && !chosen) { event.stopPropagation(); beginBand(event); return; }
      event.stopPropagation();
      if (plain && !chosen) { selection.click(entry, {}); pressed.current.chosen = true; }
    },
    click: (event, entry, onName) => {
      const at = pressed.current; pressed.current = null;
      if (at?.key === entryKey(entry) && at.chosen) return;
      const plain = !event.ctrlKey && !event.metaKey && !event.shiftKey;
      selection.click(entry, { ctrl: event.ctrlKey || event.metaKey, shift: event.shiftKey });
      if (plain && onName && at?.sole && event.detail === 1 && onRename) slow.current = setTimeout(() => onRename(entry), RENAME_DELAY);
    },
    check: (entry) => selection.click(entry, { ctrl: true }),
    open: (entry) => { clearTimeout(slow.current); onOpen(entry); },
    openAside: (entry) => onOpenAside?.(entry),
    context: (event, entry) => { clearTimeout(slow.current); onContext(event, entry); },
    drag: (event, entry) => { clearTimeout(slow.current); if (onDragStart) onDragStart(event, entry); else event.preventDefault(); },
    drop: (event, entry) => onDrop?.(event, entry),
    rename: (name) => editing?.onChange(name),
    commit: (left, next) => editing?.onCommit(left, next),
    cancel: () => editing?.onCancel(),
  };
  useEffect(() => () => clearTimeout(slow.current), []);

  // ── Набор букв ──
  const onKeyDown = (event: React.KeyboardEvent) => {
    clearTimeout(slow.current);
    if (event.defaultPrevented || (event.target as HTMLElement).closest('input,textarea,select,[contenteditable="true"]')) return;
    if (event.key.length !== 1 || event.ctrlKey || event.metaKey || event.altKey || (event.key === ' ' && !typed.current.text)) return;
    const letter = event.key.toLocaleLowerCase('ru');
    // Одна и та же буква подряд ходит по всем именам на неё, как в Windows
    const same = !!typed.current.text && [...typed.current.text].every((c) => c === letter);
    typed.current.text += letter;
    clearTimeout(typed.current.timer); typed.current.timer = setTimeout(() => { typed.current.text = ''; }, 1000);
    const needle = same ? letter : typed.current.text;
    const at = selection.focused ? ordered.indexOf(selection.focused) : -1;
    const from = needle.length === 1 ? at + 1 : Math.max(0, at);
    for (let step = 0; step < ordered.length; step++) {
      const entry = ordered[(from + step) % ordered.length];
      if (!displayName(entry, view.extensions).toLocaleLowerCase('ru').startsWith(needle)) continue;
      event.preventDefault(); event.stopPropagation(); selection.only(entry); return;
    }
  };

  // ── Показать текущий файл ──
  const revealed = useRef('');
  const focusedId = selection.focused ? entryKey(selection.focused) : undefined;
  useEffect(() => {
    if (!focusedId) { revealed.current = ''; return; }
    if (frame.current?.active) return;
    // Обновление списка сохраняет прокрутку: показываем фокус только при смене выбора или вида.
    const key = JSON.stringify([focusedId, selection.focusRequest, view.layout, view.group, view.sort, view.descending]);
    if (revealed.current === key) return;
    revealed.current = key;
    const has = (row: ContentsRow[]) => row.some((item) => item.kind === 'entry' && item.key === focusedId);
    const index = list ? listColumns.findIndex(has) : rows.findIndex(has);
    if (index >= 0) (list ? listVirtualizer : virtualizer).scrollToIndex(index, { align: 'auto' });
  }, [focusedId, selection.focusRequest, rows, listColumns, view.layout, view.group, view.sort, view.descending]);

  // ── Столбцы ──
  const setWidths = (widths: Record<string, number>) => onViewChange({ ...view, widths: { ...view.widths, ...widths } });
  const fit = (ids: FolderColumn[]) => setWidths(Object.fromEntries(ids.map((id) => [id, fitWidth(ordered, id, view, COLUMN_LABEL[id], (entry) => systemOf(entry))])));
  /** Пока границу тянут, меняется одна переменная стиля; вид папки записывается, когда отпустили */
  const resizeColumn = (event: React.PointerEvent<HTMLElement>, column: FolderColumn) => {
    if (event.button !== 0) return;
    event.preventDefault(); event.stopPropagation();
    const handle = event.currentTarget, from = event.clientX, start = columnWidth(view, column); let width = start;
    handle.setPointerCapture(event.pointerId);
    const move = (e: PointerEvent) => { width = Math.min(800, Math.max(60, start + e.clientX - from)); pane.current?.style.setProperty(`--col-${column}`, `${width}px`); };
    const up = () => { handle.removeEventListener('pointermove', move); handle.removeEventListener('pointerup', up); handle.removeEventListener('pointercancel', up); if (width !== start) setWidths({ [column]: width }); };
    handle.addEventListener('pointermove', move); handle.addEventListener('pointerup', up); handle.addEventListener('pointercancel', up);
  };
  const placeColumn = (column: FolderColumn, before: FolderColumn) => {
    if (column === before || column === 'name' || before === 'name') return;
    const rest = columns.filter((id) => id !== column), from = columns.indexOf(column), to = columns.indexOf(before);
    rest.splice(rest.indexOf(before) + (from < to ? 1 : 0), 0, column);
    onViewChange({ ...view, columns: rest });
  };
  const moveColumn = (column: FolderColumn, way: -1 | 1) => { const target = columns[columns.indexOf(column) + way]; if (target) placeColumn(column, target); };
  const toggleColumn = (column: FolderColumn) => { if (column !== 'name') onViewChange({ ...view, columns: columns.includes(column) ? columns.filter((id) => id !== column) : [...columns, column] }); };
  const widthVars = Object.fromEntries(columns.map((id) => [`--col-${id}`, `${columnWidth(view, id)}px`])) as React.CSSProperties;
  const totalWidth = `calc(${columns.map((id) => `var(--col-${id})`).join(' + ')} + ${view.checkboxes ? 24 : 0}px)`;

  const groupHeader = (row: Extract<ContentsRow, { kind: 'group' }>) => <button type="button" aria-expanded={!closed.has(row.label)} tabIndex={-1} onPointerDown={(event) => event.stopPropagation()}
    onClick={() => setClosed((old) => { const next = new Set(old); if (!next.delete(row.label)) next.add(row.label); return next; })}
    className={`flex h-full w-full min-w-0 items-center gap-1 rounded px-1 pt-1 text-left text-[13px] ${T.paneHover}`}>
    {closed.has(row.label) ? <ChevronRight size={12} className="shrink-0" /> : <ChevronDown size={12} className="shrink-0" />}<span className="truncate" role="heading" aria-level={3}>{row.label} ({row.count})</span>
  </button>;
  const item = (entry: WindowsFileEntry) => {
    const key = entryKey(entry);
    return <EntryItem key={key} entry={entry} rootId={rootId} layout={view.layout} columns={columns} extensions={view.extensions} checkboxes={view.checkboxes} selected={selection.isSelected(entry)} focused={focusedId === key}
      faded={!!faded?.has(`${entry.rootId || rootId}\0${entry.relativePath}`)} editing={editing?.fileId === entry.fileId ? editing.value : undefined} doc={doc} system={systemOf(entry)} act={act} />;
  };

  return <section ref={pane} tabIndex={-1} className={`flex min-h-0 min-w-0 flex-1 flex-col outline-none ${T.pane} ${T.text}`} style={{ fontFamily: FONT_STACK, ...widthVars }} onKeyDown={onKeyDown}>
    {view.layout === 'details' && <div ref={headerRef} role="row" className={`flex h-[30px] shrink-0 overflow-hidden text-xs ${T.muted}`} style={{ paddingLeft: EDGE + (view.checkboxes ? 24 : 0) }}>
      {columns.map((column) => {
        const sort = SORTABLE[column], sorted = sort && view.sort === sort;
        return <div key={column} role="columnheader" aria-sort={sorted ? view.descending ? 'descending' : 'ascending' : undefined} data-column-header className={`relative flex h-full shrink-0 ${columnOver === column ? T.paneSelected : ''}`} style={{ width: `var(--col-${column})` }}
          draggable={column !== 'name'} onDragStart={(event) => { event.dataTransfer.setData('application/x-lkin-column', column); event.dataTransfer.effectAllowed = 'move'; }}
          onDragOver={(event) => { if (column !== 'name' && event.dataTransfer.types.includes('application/x-lkin-column')) { event.preventDefault(); event.stopPropagation(); setColumnOver(column); } }} onDragLeave={() => setColumnOver(null)}
          onDrop={(event) => { setColumnOver(null); const moved = event.dataTransfer.getData('application/x-lkin-column') as FolderColumn; if (moved) { event.preventDefault(); event.stopPropagation(); placeColumn(moved, column); } }}
          onContextMenu={(event) => { event.preventDefault(); event.stopPropagation(); setColumnMenu({ x: event.clientX, y: event.clientY, column }); }}>
          <button type="button" tabIndex={-1} disabled={!sort} className={`relative min-w-0 flex-1 truncate px-2 text-left ${sort ? T.columnHover : 'cursor-default'}`} onClick={() => { if (sort) onViewChange(nextSort(view, sort)); }}>
            {sorted && <span aria-hidden className="absolute inset-x-0 top-0 flex justify-center">{view.descending ? <ChevronDown size={10} /> : <ChevronUp size={10} />}</span>}{COLUMN_LABEL[column]}
          </button>
          <span role="separator" aria-orientation="vertical" aria-label={`Ширина столбца ${COLUMN_LABEL[column]}`} title="Потяните, чтобы изменить ширину. Двойной щелчок подгонит её по содержимому" className="group/edge absolute -right-1 top-0 z-10 flex h-full w-2 cursor-col-resize justify-center" onPointerDown={(event) => resizeColumn(event, column)} onDoubleClick={(event) => { event.stopPropagation(); fit([column]); }}>
            <span className={`h-full w-px ${T.groupLine} group-hover/edge:bg-[#0067c0] dark:group-hover/edge:bg-[#4cc2ff]`} />
          </span>
        </div>;
      })}
      {/* Запас на полосу прокрутки списка: без него последний столбец разошёлся бы с шапкой */}
      <span className="w-6 shrink-0" />
    </div>}
    <div ref={(node) => { containerRef.current = node; if (scrollRef) (scrollRef as React.MutableRefObject<HTMLDivElement | null>).current = node; }} tabIndex={0} role="grid" aria-multiselectable aria-label="Содержимое папки" className={`fx-explorer-scroll relative min-h-0 flex-1 overflow-auto outline-none focus-visible:outline-none ${list ? 'overflow-y-hidden' : ''}`}
      onScroll={(event) => { if (headerRef.current) headerRef.current.scrollLeft = event.currentTarget.scrollLeft; onScrolled?.(event.currentTarget.scrollTop); }}
      onPointerDown={(event) => { if (event.button !== 0) return; clearTimeout(slow.current); if (!event.ctrlKey && !event.metaKey && !event.shiftKey) selection.clear(); beginBand(event); }}
      onPointerMove={moveBand} onPointerUp={endBand} onPointerCancel={endBand}>
      {list ? <div className="relative h-full" style={{ width: listVirtualizer.getTotalSize(), minWidth: '100%' }}>
        {visible.map((column) => <div key={column.key} data-virtual-column={column.index} data-entries-grid data-entry-flow="column-major" data-flow-row-count={rowsPerColumn} className="absolute top-0 h-full px-0.5" style={{ width: LIST_COLUMN, transform: `translateX(${column.start}px)` }}>
          {(listColumns[column.index] || []).map((row) => <div key={row.key} style={{ height: lineHeight }}>{row.kind === 'group' ? groupHeader(row) : item(row.entry)}</div>)}
        </div>)}
      </div> : <div className="relative min-w-full" style={{ height: virtualizer.getTotalSize(), ...(view.layout === 'details' ? { width: `calc(${totalWidth} + ${EDGE * 2}px)` } : {}) }}>
        {visible.map((virtualRow) => {
          const row = rows[virtualRow.index] || [], first = row[0];
          if (!first) return null;
          return <div key={first.key} data-virtual-row={virtualRow.index} className="absolute left-0 top-0" style={{ left: EDGE, right: EDGE, height: virtualRow.size, transform: `translateY(${virtualRow.start}px)`, contain: 'layout style' }}>
            {first.kind === 'group' ? groupHeader(first)
              : grid ? <div data-entries-grid className="grid h-full" style={{ gridTemplateColumns: `repeat(${gridColumns}, minmax(0, 1fr))` }}>{row.map((part) => part.kind === 'entry' && <div key={part.key} className="min-w-0 p-px" style={{ height: virtualRow.size }}>{item(part.entry)}</div>)}</div>
                : <div className="h-full py-px" style={view.layout === 'details' ? { width: totalWidth } : undefined}>{item(first.entry)}</div>}
          </div>;
        })}
      </div>}
      {band && <div aria-hidden data-rubber-band className="pointer-events-none absolute z-20 border border-[#0067c0] bg-[#0067c0]/20 dark:border-[#4cc2ff] dark:bg-[#4cc2ff]/15" style={{ left: band.x, top: band.y, width: band.width, height: band.height }} />}
    </div>
    {columnMenu && !columnMenu.full && <ContextMenu x={columnMenu.x} y={columnMenu.y} onClose={() => setColumnMenu((old) => old?.full ? old : null)} items={[
      { label: 'Ширина столбца по содержимому', onClick: () => fit([columnMenu.column]) },
      { label: 'Ширина всех столбцов по содержимому', onClick: () => fit(columns) },
      ...FOLDER_COLUMNS.filter(({ id }) => ['name', 'modified', 'type', 'size', 'created', 'author'].includes(id) || columns.includes(id)).map(({ id, label }, index) => ({ label, checked: columns.includes(id), disabled: id === 'name', separated: index === 0, onClick: () => toggleColumn(id) })),
      { label: 'Подробнее…', separated: true, onClick: () => setColumnMenu({ ...columnMenu, full: true }) },
    ]} />}
    {columnMenu?.full && <div role="dialog" aria-label="Столбцы и порядок" className={`fixed z-[120] w-64 rounded-lg p-2 shadow-[0_6px_24px_rgba(0,0,0,0.16)] ${T.menu} ${T.text}`} style={{ left: Math.min(columnMenu.x, window.innerWidth - 268), top: Math.min(columnMenu.y, window.innerHeight - 500) }}>
      <div className={`mb-1 px-2 text-xs font-semibold ${T.muted}`}>Столбцы таблицы</div>
      {FOLDER_COLUMNS.map(({ id, label }) => <div key={id} className="flex h-8 items-center gap-2 px-2 text-xs">
        <label className="flex min-w-0 flex-1 items-center gap-2"><input type="checkbox" checked={columns.includes(id)} disabled={id === 'name'} onChange={() => toggleColumn(id)} /><span className="truncate">{label}</span></label>
        {columns.includes(id) && <><button type="button" aria-label={`Переместить ${label} влево`} onClick={() => moveColumn(id, -1)} className="rounded px-1 hover:bg-black/10 dark:hover:bg-white/10">←</button><button type="button" aria-label={`Переместить ${label} вправо`} onClick={() => moveColumn(id, 1)} className="rounded px-1 hover:bg-black/10 dark:hover:bg-white/10">→</button></>}
      </div>)}
      <button type="button" onClick={() => setColumnMenu(null)} className={`mt-1 h-7 w-full rounded text-xs ${T.iconButton}`}>Готово</button>
    </div>}
  </section>;
}
