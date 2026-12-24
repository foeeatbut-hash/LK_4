/**
 * Тот же стол, только списком: имя, тип, размер, когда изменён — колонки
 * «Проводника», чтобы один файл не был описан в двух местах по-разному.
 */
import React from 'react';
import { Users } from 'lucide-react';
import { isSystemKind, sortItems, type DeskItem, type SortBy } from '../../lib/desktop';
import type { DeskFile } from '../../lib/deskFiles';
import { typeLabel } from '../../lib/fileTypes';
import { formatSize } from '../explorer/FileItems';
import { titleOf } from './DeskIcon';

const when = (v: DeskItem['updatedAt']): string => {
  if (!v) return '—';
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: '2-digit' });
};

const COLS: { key: SortBy | null; title: string; cls: string }[] = [
  { key: 'name', title: 'Имя', cls: 'text-left' },
  { key: 'kind', title: 'Тип', cls: 'text-left' },
  { key: null, title: 'Размер', cls: 'text-right' },
  { key: 'date', title: 'Изменён', cls: 'text-right' },
];

export default function DeskList({
  items, selected, sortBy, onSort, onSelect, onOpen, onMenu,
}: {
  items: DeskItem[];
  selected: string[];
  sortBy: SortBy;
  onSort: (by: SortBy) => void;
  onSelect: (e: React.PointerEvent, item: DeskItem) => void;
  onOpen: (item: DeskItem) => void;
  onMenu: (e: React.MouseEvent, item: DeskItem) => void;
}) {
  const rows = React.useMemo(() => sortItems(items, sortBy), [items, sortBy]);

  return (
    <div className="absolute inset-0 overflow-auto p-2">
      <table className="w-full text-sm border-separate border-spacing-0">
        <thead className="sticky top-0 z-10">
          <tr>
            {COLS.map((c) => (
              <th
                key={c.title}
                onClick={() => c.key && onSort(c.key)}
                className={`${c.cls} px-2.5 py-1.5 text-2xs font-semibold whitespace-nowrap
                            bg-slate-100/95 dark:bg-dark-bg/95
                            border-b border-slate-200 dark:border-dark-border
                            ${c.key ? 'cursor-pointer text-slate-500 hover:text-slate-800 dark:hover:text-white' : 'text-slate-400'}`}
              >
                {c.title}{c.key && sortBy === c.key ? ' ↓' : ''}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((item) => {
            const sys = isSystemKind(item.kind);
            const isSel = selected.includes(item.id);
            return (
              <tr
                key={item.id}
                onPointerDown={(e) => { e.stopPropagation(); onSelect(e, item); }}
                onDoubleClick={() => onOpen(item)}
                onContextMenu={(e) => onMenu(e, item)}
                className={`cursor-default ${
                  isSel ? 'fx-sel' : 'fx-hov'
                }`}
              >
                <td className="px-2.5 py-1.5 border-b border-slate-200/70 dark:border-dark-border/70">
                  <span className="flex items-center gap-1.5 min-w-0">
                    <span className="truncate text-slate-800 dark:text-slate-150">{titleOf(item)}</span>
                    {item.shared && !sys && (
                      <Users aria-label="Лежит на общем столе" className="w-3 h-3 shrink-0 text-sky-600" />
                    )}
                  </span>
                </td>
                <td className="px-2.5 py-1.5 border-b border-slate-200/70 dark:border-dark-border/70 text-2xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
                  {item.kind === 'app' ? 'Программа LK-in' : sys ? '' : item.kind === 'folder' ? 'Папка' : typeLabel((item as Partial<DeskFile>).entry?.name || item.name)}
                </td>
                <td className="px-2.5 py-1.5 border-b border-slate-200/70 dark:border-dark-border/70 text-2xs text-slate-500 dark:text-slate-400 whitespace-nowrap text-right tabular-nums">
                  {item.kind === 'file' ? formatSize(item.size || 0) : ''}
                </td>
                <td className="px-2.5 py-1.5 border-b border-slate-200/70 dark:border-dark-border/70 text-right text-2xs tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                  {sys ? '' : when(item.updatedAt)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
