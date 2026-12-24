/**
 * Один значок рабочего стола: картинка и подпись.
 *
 * Картинки — из Flux и те же, что в Проводнике (FileBadge): один документ обязан
 * выглядеть одинаково там и там, иначе его примут за разные файлы.
 */
import React from 'react';
import { SECTIONS } from '../../workspace/sections';
import FileBadge from '../ui/FileBadge';
import { isSystemKind, type DeskItem } from '../../lib/desktop';
import type { DeskFile } from '../../lib/deskFiles';
import { formatSize } from '../explorer/FileItems';
import { deskMetric, type DeskMetric } from '../../lib/metrics';
import { AppIcon, FileIcon, IconBadges } from '../icons/FluxIcons';

function Glyph({ item, size }: { item: DeskItem; size: number }) {
  if (item.kind === 'app') return <AppIcon path={item.path || ''} size={size} />;
  if (item.kind === 'bin') return <FileIcon kind="bin" size={size} />;
  if (item.kind === 'folder') return <FileIcon kind="folder" size={size} />;
  // Вид файла — по полному имени: у ярлыка подпись расширения не показывает
  return <FileBadge file={(item as Partial<DeskFile>).entry?.name || item.name} size={size} />;
}

export const titleOf = (item: DeskItem): string =>
  item.kind === 'app' ? (SECTIONS.find((s) => s.path === item.path)?.title || item.path || '') : item.name;

/** Подсказка при наведении: полное имя, размер и когда изменён — как в Windows */
export function hintOf(item: DeskItem): string {
  if (isSystemKind(item.kind)) return titleOf(item);
  const when = item.updatedAt ? new Date(item.updatedAt) : null;
  return [
    (item as Partial<DeskFile>).entry?.name || item.name,
    item.kind === 'file' && item.size ? formatSize(item.size) : '',
    when && !Number.isNaN(when.getTime()) ? `изменён ${when.toLocaleString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })}` : '',
    item.shared ? 'общий стол этого компьютера' : '',
  ].filter(Boolean).join('\n');
}

export default function DeskIcon({
  item, x, y, selected, dragged, dropInto, renaming, badge, metric = deskMetric(),
  onRenameChange, onRenameCommit, onRenameCancel, ...rest
}: {
  item: DeskItem;
  x: number; y: number;
  selected: boolean;
  dragged: boolean;
  /** Над папкой или корзиной держат файлы: отпустят — лягут внутрь */
  dropInto?: boolean;
  renaming: string | null;
  /** Размер клетки и значка: крупные, обычные или мелкие */
  metric?: DeskMetric;
  /** Число на значке — сейчас только у корзины */
  badge?: number;
  onRenameChange: (v: string) => void;
  onRenameCommit: () => void;
  onRenameCancel: () => void;
} & Pick<
  React.HTMLAttributes<HTMLDivElement>,
  'onPointerDown' | 'onClick' | 'onDoubleClick' | 'onContextMenu' | 'onDragStart' | 'onDragEnd' | 'onDragOver' | 'onDragLeave' | 'onDrop' | 'draggable'
>) {
  /**
   * Поле переименования само решает, чем кончилось: Enter — сохранить, Escape —
   * отменить. Без этой отметки уход фокуса, который случается сразу после
   * Escape, доводил правку до сохранения — то есть отмена сохраняла.
   */
  const finished = React.useRef(false);
  React.useEffect(() => { if (renaming === null) finished.current = false; }, [renaming]);

  return (
    <div
      {...rest}
      data-desk-item={item.id}
      role="option"
      aria-selected={selected}
      aria-label={titleOf(item)}
      style={{ left: x, top: y, width: metric.w, height: metric.h, zIndex: dragged ? 5 : 1 }}
      title={hintOf(item)}
      className={`absolute flex flex-col items-center gap-1 pt-2 rounded-lg cursor-default
                  ${dragged ? 'opacity-50' : ''} ${dropInto ? 'ring-2 ring-emerald-500' : ''}
                  ${selected ? 'bg-emerald-500/15 ring-1 ring-emerald-500/50' : 'hover:bg-slate-500/10'}`}
    >
      <span className="relative shrink-0 flex">
        <IconBadges shared={item.shared && !isSystemKind(item.kind)} size={metric.icon}>
          <Glyph item={item} size={metric.icon} />
        </IconBadges>


        {badge !== undefined && badge > 0 && (
          <span className="absolute -top-1 -right-1 min-w-4 h-4 px-1 rounded-full bg-slate-600 text-white text-xs font-medium tabular-nums flex items-center justify-center">
            {badge > 99 ? '99+' : badge}
          </span>
        )}
      </span>

      {renaming !== null ? (
        <input
          autoFocus
          aria-label="Имя"
          onFocus={(e) => {
            // Как в Windows: выделено имя без расширения, его и набирают заново
            const dot = item.kind === 'file' ? renaming.lastIndexOf('.') : -1;
            e.target.setSelectionRange(0, dot > 0 ? dot : renaming.length);
          }}
          value={renaming}
          onChange={(e) => onRenameChange(e.target.value)}
          onPointerDown={(e) => e.stopPropagation()}
          onBlur={() => { if (!finished.current) { finished.current = true; onRenameCommit(); } }}
          /* Клавиши поля дальше не идут: иначе Escape, отменяющий переименование,
             доходил до стола и снимал заодно выделение — а значок после отмены
             обязан остаться выбранным, чтобы можно было тут же нажать F2 снова */
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Enter') { finished.current = true; onRenameCommit(); }
            if (e.key === 'Escape') { finished.current = true; onRenameCancel(); }
          }}
          className="w-full text-2xs text-center rounded border border-emerald-500 outline-none px-1
                     bg-white dark:bg-slate-900 text-slate-900 dark:text-white select-text"
        />
      ) : (
        <span
          style={{ fontSize: metric.label }}
          /* Две строки и обрыв: «Ведомость оборудования системы В-1» не должна
             наезжать на соседний значок */
          className={`-mx-1 w-[calc(100%+8px)] shrink-0 text-center leading-tight text-balance line-clamp-2 break-words ${
            selected ? 'text-emerald-900 dark:text-emerald-100' : 'text-slate-700 dark:text-slate-150'
          }`}
        >
          {titleOf(item)}
        </span>
      )}

    </div>
  );
}

