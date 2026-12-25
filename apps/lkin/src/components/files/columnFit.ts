import type { WindowsFileEntry } from '../../lib/windowsFiles';
import { columnSize, displayName, formatDate, typeName } from './entryText';
import { FONT_STACK } from './explorerTheme';
import type { SystemProperties } from './thumbnails';
import type { FolderColumn, FolderView } from './viewModel';

/** Сколько самых длинных строк измерить: длина в буквах и ширина на экране почти совпадают, а мерить тысячи незачем */
const SAMPLE = 60;
let pen: CanvasRenderingContext2D | null = null;

/** Ширина столбца по содержимому — двойной щелчок по границе, как в Windows. */
export function fitWidth(entries: WindowsFileEntry[], column: FolderColumn, view: FolderView, header: string, system: (entry: WindowsFileEntry) => SystemProperties | null | undefined): number {
  const text = (entry: WindowsFileEntry): string => {
    switch (column) {
      case 'name': return displayName(entry, view.extensions);
      case 'modified': return formatDate(entry.modifiedAt);
      case 'type': return typeName(entry);
      case 'size': return entry.kind === 'directory' ? '' : columnSize(entry.size);
      case 'created': return formatDate(entry.createdAt || system(entry)?.createdAt);
      case 'author': return entry.author || system(entry)?.author || '';
      case 'project': return entry.projectNames?.join(', ') || '';
      default: return '0'.repeat(16);
    }
  };
  pen ??= document.createElement('canvas').getContext('2d');
  if (!pen) return view.widths[column] ?? 140;
  pen.font = `12px ${FONT_STACK}`;
  const longest = [...new Set(entries.map(text))].sort((a, b) => b.length - a.length).slice(0, SAMPLE);
  const width = Math.max(...[header, ...longest].map((value) => pen!.measureText(value).width));
  // Поля ячейки, у имени ещё значок
  return Math.min(800, Math.max(60, Math.ceil(width) + 20 + (column === 'name' ? 24 : 0)));
}
