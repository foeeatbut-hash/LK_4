import React from 'react';
import { isProgramRoot, type WindowsFileEntry } from '../../lib/windowsFiles';
import { explorerIconSize } from '../../lib/metrics';
import { X as T } from './explorerTheme';
import { columnSize, displayName, entryTip, formatDate, humanSize, typeName } from './entryText';
import { Thumbnail, type SystemProperties } from './thumbnails';
import { entryKey } from './useSelection';
import type { FolderColumn, FolderLayout } from './viewModel';

/**
 * Один файл или папка во всех видах. Перерисовывается, только когда меняется он
 * сам: выделение одной строки не должно трогать соседние, иначе стрелки и рамка
 * идут рывками.
 *
 * Мышь ведёт себя как в Windows: имя выделяется уже при нажатии и за него
 * тащат файл; пустое место строки выделяет при отпускании, а от него тянется рамка.
 */
export interface EntryActions {
  press: (event: React.PointerEvent, entry: WindowsFileEntry, onName: boolean) => void;
  click: (event: React.MouseEvent, entry: WindowsFileEntry, onName: boolean) => void;
  check: (entry: WindowsFileEntry) => void;
  open: (entry: WindowsFileEntry) => void;
  openAside: (entry: WindowsFileEntry) => void;
  context: (event: React.MouseEvent, entry: WindowsFileEntry) => void;
  drag: (event: React.DragEvent, entry: WindowsFileEntry) => void;
  drop: (event: React.DragEvent, entry: WindowsFileEntry) => void;
  rename: (name: string) => void;
  /** `left` — щёлкнули мимо; `next` — Tab: следующий или предыдущий файл */
  commit: (left: boolean, next?: 1 | -1) => void;
  cancel: () => void;
}
export interface EntryDoc { cell: (entry: WindowsFileEntry, column: FolderColumn) => React.ReactNode; badge: (entry: WindowsFileEntry) => React.ReactNode }
interface Props {
  entry: WindowsFileEntry; rootId: string; layout: FolderLayout; columns: FolderColumn[]; extensions: boolean; checkboxes: boolean;
  selected: boolean; focused: boolean;
  /** Вырезан и ждёт вставки: бледный, как в Windows */
  faded: boolean;
  /** Новое имя, если его сейчас правят */
  editing?: string; doc?: EntryDoc; system?: SystemProperties | null; act: React.MutableRefObject<EntryActions>;
}

const onName = (event: React.SyntheticEvent) => !!(event.target as HTMLElement).closest('[data-entry-name]');

function NameField({ value, act, centered }: { value: string; act: Props['act']; centered: boolean }) {
  return <input autoFocus aria-label="Новое имя" value={value} spellCheck={false}
    onFocus={(e) => { const dot = value.lastIndexOf('.'); e.currentTarget.setSelectionRange(0, dot > 0 ? dot : value.length); }}
    onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()} onContextMenu={(e) => e.stopPropagation()}
    onChange={(e) => act.current.rename(e.target.value)}
    onKeyDown={(e) => {
      e.stopPropagation();
      // preventDefault: иначе тот же Enter нажмёт кнопку открывшегося вопроса
      if (e.key === 'Enter') { e.preventDefault(); act.current.commit(false); }
      else if (e.key === 'Tab') { e.preventDefault(); act.current.commit(false, e.shiftKey ? -1 : 1); }
      else if (e.key === 'Escape') act.current.cancel();
    }}
    onBlur={() => act.current.commit(true)}
    className={`h-[22px] w-full min-w-0 border border-[#0067c0] bg-white px-1 text-xs text-[#1b1b1b] outline-none dark:border-[#4cc2ff] dark:bg-[#383838] dark:text-white ${centered ? 'text-center' : ''}`} />;
}

function EntryItem({ entry, rootId, layout, columns, extensions, checkboxes, selected, focused, faded, editing, doc, system, act }: Props) {
  const directory = entry.kind === 'directory';
  const icon = <span className={`flex shrink-0 ${faded || entry.hidden ? 'opacity-50' : ''}`}><Thumbnail entry={entry} rootId={rootId} size={explorerIconSize(layout)} /></span>;
  const label = displayName(entry, extensions);
  const badge = doc?.badge(entry);
  const onlyHere = entry.storage === 'flux' && <span className={`shrink-0 text-xs ${T.faint}`}>Только в Flux</span>;
  const renaming = editing !== undefined;
  /** Значок с именем в одну строку: таблица, список, мелкие значки */
  const line = <span data-entry-name draggable={!renaming} className={`flex min-w-0 max-w-full items-center gap-1.5 ${renaming ? 'w-full' : ''}`}>
    {icon}{renaming ? <NameField value={editing} act={act} centered={false} /> : <span className="min-w-0 truncate">{label}</span>}{badge}{onlyHere}
  </span>;
  const cell = (column: FolderColumn): React.ReactNode => {
    switch (column) {
      case 'name': return line;
      case 'modified': return formatDate(entry.modifiedAt);
      case 'type': return typeName(entry);
      case 'size': return directory || entry.detailsPending ? '' : columnSize(entry.size);
      case 'created': return formatDate(entry.createdAt || system?.createdAt);
      case 'author': return entry.author || system?.author || '';
      case 'storage': return entry.storage === 'flux' ? 'Только в Flux' : isProgramRoot(entry.rootId || rootId) ? 'Программа' : 'Этот компьютер';
      case 'project': return entry.projectNames?.join(', ') || '';
      default: return doc?.cell(entry, column) ?? '';
    }
  };
  const box = checkboxes && <input type="checkbox" tabIndex={-1} aria-label={`Выбрать ${entry.name}`} checked={selected} onPointerDown={(event) => event.stopPropagation()} onClick={(event) => event.stopPropagation()} onDoubleClick={(event) => event.stopPropagation()} onChange={() => act.current.check(entry)}
    className={`h-3.5 w-3.5 shrink-0 accent-[#0067c0] dark:accent-[#4cc2ff] ${selected ? '' : 'opacity-0 group-hover:opacity-100'}`} />;
  const tile = layout === 'extraLarge' || layout === 'large' || layout === 'medium';
  const body = () => {
    if (layout === 'details') return <>{checkboxes && <span className="flex w-6 shrink-0 justify-center">{box}</span>}{columns.map((column) => <div key={column} role="cell" className={`flex h-full shrink-0 items-center overflow-hidden px-2 ${column === 'name' ? '' : T.muted} ${column === 'size' ? 'justify-end tabular-nums' : ''}`} style={{ width: `var(--col-${column})` }}>{column === 'name' ? cell(column) : <span className="truncate">{cell(column)}</span>}</div>)}</>;
    if (layout === 'content') return <>{box}<span data-entry-name draggable={!renaming} className="flex min-w-0 flex-1 items-center gap-3">{icon}<span className="min-w-0 flex-1">{renaming ? <NameField value={editing} act={act} centered={false} /> : <span className="flex items-center gap-1.5 text-[13px]"><span className="truncate">{label}</span>{badge}{onlyHere}</span>}<span className={`block truncate ${T.muted}`}>{directory ? '' : `Тип: ${typeName(entry)}`}</span></span></span>
      <span className={`w-64 shrink-0 ${T.muted}`}><span className="block truncate">Дата изменения: {formatDate(entry.modifiedAt)}</span>{!directory && <span className="block truncate">Размер: {humanSize(entry.size)}</span>}</span></>;
    if (layout === 'tiles') return <>{box}<span data-entry-name draggable={!renaming} className="flex min-w-0 flex-1 items-center gap-2 text-left">{icon}<span className="min-w-0 flex-1 leading-4">{renaming ? <NameField value={editing} act={act} centered={false} /> : <span className="line-clamp-2 break-words">{label}{badge}</span>}<span className={`block truncate ${T.muted}`}>{typeName(entry)}</span>{!directory && <span className={`block truncate ${T.muted}`}>{humanSize(entry.size)}</span>}</span></span></>;
    if (tile) return <>{box && <span className="absolute left-1.5 top-1.5 z-10">{box}</span>}<span data-entry-name draggable={!renaming} className="flex h-full w-full min-w-0 flex-col items-center gap-1 overflow-hidden px-1 pt-2 text-center">{icon}{renaming ? <NameField value={editing} act={act} centered /> : <span className="line-clamp-2 max-w-full break-words leading-4">{label}</span>}{badge}</span></>;
    return <>{box}{line}</>;
  };
  const pad = layout === 'details' ? '' : tile ? '' : layout === 'content' ? 'gap-2 px-3' : 'gap-1.5 px-2';
  return <div role="row" data-entry-key={entryKey(entry)} data-entry-kind={entry.kind} title={renaming ? undefined : entryTip(entry)} aria-selected={selected} data-focused={focused || undefined}
    // За выделенное тащат откуда угодно, за остальное — только за имя
    draggable={selected && !renaming}
    onDragStart={(event) => act.current.drag(event, entry)}
    onDragOver={(event) => { if (directory) { event.preventDefault(); event.currentTarget.dataset.over = ''; } }}
    onDragLeave={(event) => { delete event.currentTarget.dataset.over; }}
    onDrop={(event) => { delete event.currentTarget.dataset.over; if (directory) { event.stopPropagation(); act.current.drop(event, entry); } }}
    onPointerDown={(event) => act.current.press(event, entry, tile || onName(event))}
    onClick={(event) => act.current.click(event, entry, tile || onName(event))}
    onDoubleClick={() => act.current.open(entry)}
    onMouseDown={(event) => { if (event.button === 1) event.preventDefault(); }}
    onAuxClick={(event) => { if (event.button === 1) act.current.openAside(entry); }}
    onContextMenu={(event) => act.current.context(event, entry)}
    className={`group relative flex h-full min-w-0 cursor-default select-none items-center rounded text-xs ${pad} ${T.text} ${T.item}`}>
    {body()}
  </div>;
}
export default React.memo(EntryItem);
