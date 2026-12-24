import { Grid2X2, List } from 'lucide-react';
import type { WindowsFileEntry } from '../../lib/windowsFiles';
import type { FolderLayout } from '../files/viewModel';
import { X as T } from '../files/explorerTheme';

export const bytes = (n: number) => n < 1024 ? `${n} Б` : n < 1048576 ? `${(n / 1024).toFixed(0)} КБ` : n < 1073741824 ? `${(n / 1048576).toFixed(1)} МБ` : `${(n / 1073741824).toFixed(1)} ГБ`;

/**
 * Нижняя строка окна. Ход копирования, поиск и предупреждения живут здесь:
 * высота строки постоянна, и появление текста не двигает список.
 */
export default function ExplorerStatus({ count, hidden, selected, progress, onStop, note, onBindingUndo, onLayout }: {
  count: string; hidden: boolean; selected: WindowsFileEntry[];
  progress?: { done: number; total: number; label: string }; onStop?: () => void;
  note: { text: string; error: boolean } | null; onBindingUndo?: () => void; onLayout: (layout: FolderLayout) => void;
}) {
  const link = 'shrink-0 text-sky-700 underline dark:text-sky-300';
  return <footer data-explorer-status className={`flex h-6 shrink-0 items-center gap-3 border-t border-slate-400/20 bg-[#f6f7f9] px-3 text-xs dark:bg-[#1c1c1c] ${T.text}`}>
    {!hidden && <span className="shrink-0">Элементов: {count}</span>}
    {!hidden && selected.length > 0 && <span className="shrink-0">Выбрано: {selected.length}{selected.some((entry) => entry.kind === 'file') ? ` · ${bytes(selected.reduce((n, entry) => n + (entry.kind === 'file' ? entry.size : 0), 0))}` : ''}</span>}
    {progress ? <>
      <span role="status" className="min-w-0 truncate" title={progress.label}>{progress.label}{progress.total > 1 ? ` · ${progress.done + 1} из ${progress.total}` : ''}</span>
      {onStop && <button type="button" className={link} onClick={onStop}>Остановить</button>}
    </> : note && !hidden && <span role={note.error ? 'alert' : 'status'} title={note.text} className={`min-w-0 truncate ${note.error ? 'text-rose-600 dark:text-rose-400' : T.muted}`}>{note.text}</span>}
    <span className="flex-1" />
    {onBindingUndo && <button type="button" className={link} onClick={onBindingUndo}>Отменить привязку папки</button>}
    {!hidden && <><button type="button" title="Таблица" aria-label="Таблица" onClick={() => onLayout('details')}><List size={16} /></button><button type="button" title="Крупные значки" aria-label="Крупные значки" onClick={() => onLayout('large')}><Grid2X2 size={16} /></button></>}
  </footer>;
}
