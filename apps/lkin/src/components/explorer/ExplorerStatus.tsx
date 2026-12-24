import { Grid2X2, List } from 'lucide-react';
import type { WindowsFileEntry } from '../../lib/windowsFiles';
import { humanSize } from '../files/entryText';
import type { FolderLayout } from '../files/viewModel';
import { X as T } from '../files/explorerTheme';


/**
 * Нижняя строка окна. Ход копирования, поиск и предупреждения живут здесь:
 * высота строки постоянна, и появление текста не двигает список.
 */
export default function ExplorerStatus({ count, hidden, selected, progress, onStop, note, layout, onBindingUndo, onLayout }: {
  count: string; hidden: boolean; selected: WindowsFileEntry[];
  progress?: { done: number; total: number; label: string }; onStop?: () => void;
  layout?: FolderLayout; note: { text: string; error: boolean } | null; onBindingUndo?: () => void; onLayout: (layout: FolderLayout) => void;
}) {
  const link = 'shrink-0 text-sky-700 underline dark:text-sky-300';
  return <footer data-explorer-status className={`flex h-6 shrink-0 items-center gap-3 border-t border-[#e5e5e5] bg-[#f3f3f3] dark:border-[#2b2b2b] px-3 text-xs dark:bg-[#1c1c1c] ${T.text}`}>
    {!hidden && <span className="shrink-0 border-r border-[#b8b8b8] pr-3 dark:border-[#5a5a5a]">Элементов: {count}</span>}
    {!hidden && selected.length > 0 && <span className="shrink-0">Выбрано: {selected.length}{selected.some((entry) => entry.kind === 'file') ? ` · ${humanSize(selected.reduce((n, entry) => n + (entry.kind === 'file' ? entry.size : 0), 0))}` : ''}</span>}
    {progress ? <>
      <span role="status" className="min-w-0 truncate" title={progress.label}>{progress.label}{progress.total > 1 ? ` · ${progress.done + 1} из ${progress.total}` : ''}</span>
      {onStop && <button type="button" className={link} onClick={onStop}>Остановить</button>}
    </> : note && !hidden && <span role={note.error ? 'alert' : 'status'} title={note.text} className={`min-w-0 truncate ${note.error ? 'text-rose-600 dark:text-rose-400' : T.muted}`}>{note.text}</span>}
    <span className="flex-1" />
    {onBindingUndo && <button type="button" className={link} onClick={onBindingUndo}>Отменить привязку папки</button>}
    {!hidden && <span className="flex gap-0.5"><button type="button" title="Таблица" aria-label="Таблица" aria-pressed={layout === 'details'} onClick={() => onLayout('details')} className={`flex h-5 w-6 items-center justify-center rounded border border-transparent ${T.iconButton} aria-pressed:border-[#0067c0]/50 aria-pressed:bg-[#0067c0]/15 dark:aria-pressed:border-[#4cc2ff]/50`}><List size={14} /></button><button type="button" title="Крупные значки" aria-label="Крупные значки" aria-pressed={layout === 'large'} onClick={() => onLayout('large')} className={`flex h-5 w-6 items-center justify-center rounded border border-transparent ${T.iconButton} aria-pressed:border-[#0067c0]/50 aria-pressed:bg-[#0067c0]/15 dark:aria-pressed:border-[#4cc2ff]/50`}><Grid2X2 size={14} /></button></span>}
  </footer>;
}
