import React from 'react';
import { docflowCall } from '../../lib/docflowApi';

/** Запись ленты строки: смена статуса или выпуск ревизии (server/docflowHistory.ts). */
export interface HistoryEntry {
  id: string; kind: 'status' | 'issue'; at: string; actor: string; revision: string;
  from?: string; to?: string; source?: string;
  reason?: string; date?: string; description?: string; archivePath?: string; staleNote?: string; undone?: boolean;
}

const SOURCE: Record<string, string> = {
  edit: 'вручную', issue: 'выпуск', 'issue-undo': 'отмена выпуска', return: 'возврат с кодом', 'next-revision': 'следующая ревизия',
};

const when = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : `${d.toLocaleDateString('ru-RU')} ${d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}`;
};

export function useItemHistory(itemId: string) {
  const [history, setHistory] = React.useState<HistoryEntry[]>([]);
  const [error, setError] = React.useState('');
  const load = React.useCallback(async () => {
    if (!itemId) { setHistory([]); return; }
    const answer = await docflowCall<{ history: HistoryEntry[] }>('GET', `/api/vdr/items/${encodeURIComponent(itemId)}/history`);
    if (answer.ok) { setHistory(answer.data.history || []); setError(''); } else setError(answer.data.error || 'История не загрузилась');
  }, [itemId]);
  React.useEffect(() => { void load(); }, [load]);
  React.useEffect(() => {
    const onChanged = () => { void load(); };
    window.addEventListener('socket:vdr:changed', onChanged);
    return () => window.removeEventListener('socket:vdr:changed', onChanged);
  }, [load]);
  return { history, error, reload: load };
}

/**
 * История строки рядом с историей выпусков (решения владельца 20.12.2026, п. 4–6):
 * кто, когда и как сменил статус; выпуски ревизий с причиной, отметкой о
 * несвежих данных и архивной копией. «В архив» — для выпуска без копии.
 */
export default function ItemHistory({ history, error, statusLabel, onArchive, archiving }: {
  history: HistoryEntry[]; error?: string; statusLabel: (code: string) => string;
  /** Положить копию выпущенной ревизии в «Архив ревизий»; нет — кнопки нет. */
  onArchive?: (entry: HistoryEntry) => void; archiving?: string;
}) {
  if (error) return <p role="alert" className="text-xs text-rose-600 dark:text-rose-400">{error}</p>;
  if (!history.length) return <p className="text-xs text-slate-400">Статус не менялся, ревизии не выпускались.</p>;
  return (
    <ol data-item-history className="border border-slate-200 dark:border-slate-800 rounded-lg divide-y divide-slate-100 dark:divide-slate-800">
      {history.map((h) => (
        <li key={`${h.kind}:${h.id}`} className="px-3 py-1.5 text-xs">
          <div className="flex items-baseline gap-2 min-w-0">
            <span className="w-7 shrink-0 font-medium text-emerald-600">{h.revision}</span>
            <span className="shrink-0 tabular-nums text-slate-400">{when(h.at)}</span>
            {h.kind === 'status' ? (
              <span className="min-w-0 flex-1 text-slate-700 dark:text-slate-300">
                {statusLabel(h.from || '') || '—'} → <b className="font-medium">{statusLabel(h.to || '')}</b>
                <span className="text-slate-400"> · {SOURCE[h.source || ''] || h.source}{h.actor ? ` · ${h.actor}` : ''}</span>
              </span>
            ) : (
              <span className={`min-w-0 flex-1 ${h.undone ? 'line-through text-slate-400' : 'text-slate-700 dark:text-slate-300'}`}>
                Выпуск{h.reason ? ` (${h.reason})` : ''}{h.date ? ` от ${new Date(`${h.date}T12:00:00Z`).toLocaleDateString('ru-RU')}` : ''}
                <span className="text-slate-400">{h.actor ? ` · ${h.actor}` : ''}{h.undone ? ' · отменён' : ''}</span>
              </span>
            )}
          </div>
          {h.kind === 'issue' && !h.undone && (h.description || h.staleNote || h.archivePath || onArchive) && (
            <div className="pl-9 mt-0.5 space-y-0.5 text-slate-500 dark:text-slate-400">
              {h.description && <div className="break-words">{h.description}</div>}
              {h.staleNote && <div className="text-amber-700 dark:text-amber-400">{h.staleNote}</div>}
              {h.archivePath
                ? <div className="break-all" title="Копия выпущенного файла в рабочей папке проекта">В архиве: {h.archivePath}</div>
                : onArchive && <button type="button" className="fx-btn fx-btn-sm" disabled={!!archiving} onClick={() => onArchive(h)}>{archiving === h.id ? 'Кладу в архив…' : 'В архив ревизий'}</button>}
            </div>
          )}
        </li>
      ))}
    </ol>
  );
}
