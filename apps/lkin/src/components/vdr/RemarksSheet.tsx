import React from 'react';
import { docflowCall } from '../../lib/docflowApi';
import { saveBytes, reportSaveError } from '../../lib/saveToWindows';
import { toLatinRevision } from '../../../shared/docflow/revisions';
import { useModalStore } from '../../store/modalStore';

/** Замечание строки (server/docflowRemarks.ts). */
export interface Remark {
  id: string; number: number; revision: string; returnLinkId: string | null; sheet: string; text: string; answer: string;
  status: 'OPEN' | 'ACCEPTED' | 'REJECTED' | 'FIXED'; fixedIn: string; author: string; createdAt: string; version: number;
}

export const REMARK_STATUS: Record<Remark['status'], string> = { OPEN: 'Открыто', ACCEPTED: 'Принято', REJECTED: 'Отклонено', FIXED: 'Исправлено' };

const day = (iso: string) => (iso ? new Date(iso).toLocaleDateString('ru-RU') : '');
const inputCls = 'w-full px-2 py-1 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md text-slate-800 dark:text-white focus:outline-none focus:border-emerald-500';

/** Ответ «Ответим позже» с причиной (макет Docflow): такое замечание не держит отправку на проверку. */
export const LATER_PREFIX = 'Ответим позже';
export const laterAnswer = (reason: string) => `${LATER_PREFIX}: ${reason.trim()}`;
/** Открытое замечание без ответа: пока такие есть, документ не отправляют на проверку (server/routes/vdr.ts). */
export const unanswered = (r: Pick<Remark, 'status' | 'answer'>) => r.status === 'OPEN' && !String(r.answer || '').trim();

export function stateText(r: Pick<Remark, 'status' | 'fixedIn'>): string {
  return r.status === 'FIXED' ? `Исправлено в ${r.fixedIn}` : REMARK_STATUS[r.status];
}

/**
 * Разбор замечаний, вставленных столбиком при назначении возврата: строка —
 * замечание; «лист: текст» или «лист<Tab>текст» даёт лист. Пустые строки — нет.
 */
export function parseRemarkLines(text: string): Array<{ sheet: string; text: string }> {
  return text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).map((line) => {
    const m = /^([^:\t]{1,20})(?::|\t)\s*(.+)$/.exec(line);
    return m && /\d/.test(m[1]) ? { sheet: m[1].trim(), text: m[2].trim() } : { sheet: '', text: line };
  });
}

/**
 * Лист замечаний строки (решение владельца 20.12.2026, п. 7): номер, лист или
 * место, замечание заказчика, наш ответ и состояние. Добавить, ответить,
 * отметить «принято / отклонено / исправлено в ревизии X», выгрузить ответы.
 */
export default function RemarksSheet({ itemId, revision, canEdit, cipher }: { itemId: string; revision: string; canEdit: boolean; cipher: string }) {
  const [remarks, setRemarks] = React.useState<Remark[]>([]);
  const [error, setError] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [sheet, setSheet] = React.useState('');
  const [text, setText] = React.useState('');
  const [editing, setEditing] = React.useState<string | null>(null);
  const [draft, setDraft] = React.useState<{ answer: string; status: Remark['status']; fixedIn: string }>({ answer: '', status: 'OPEN', fixedIn: '' });
  const load = React.useCallback(async () => {
    const answer = await docflowCall<{ remarks: Remark[] }>('GET', `/api/vdr/items/${encodeURIComponent(itemId)}/remarks`);
    if (answer.ok) setRemarks(answer.data.remarks || []); else setError(answer.data.error || 'Замечания не загрузились');
  }, [itemId]);
  React.useEffect(() => { void load(); }, [load]);
  React.useEffect(() => {
    const onChanged = () => { void load(); };
    window.addEventListener('socket:vdr:changed', onChanged);
    return () => window.removeEventListener('socket:vdr:changed', onChanged);
  }, [load]);

  const add = async () => {
    if (!text.trim()) return;
    setBusy(true); setError('');
    const answer = await docflowCall('POST', `/api/vdr/items/${encodeURIComponent(itemId)}/remarks`, { sheet, text });
    setBusy(false);
    if (!answer.ok) { setError(answer.data.error || 'Замечание не записано'); return; }
    setSheet(''); setText(''); void load();
  };
  const startEdit = (r: Remark) => { setEditing(r.id); setDraft({ answer: r.answer, status: r.status, fixedIn: r.fixedIn || revision }); setError(''); };
  const save = async (r: Remark) => {
    setBusy(true); setError('');
    const answer = await docflowCall<{ remark: Remark; current?: Remark }>('PUT', `/api/vdr/items/${encodeURIComponent(itemId)}/remarks/${encodeURIComponent(r.id)}`, {
      answer: draft.answer, status: draft.status, ...(draft.status === 'FIXED' ? { fixedIn: toLatinRevision(draft.fixedIn) } : {}), expectedVersion: r.version,
    });
    setBusy(false);
    if (answer.ok) { setEditing(null); void load(); return; }
    // Ответ уже изменил коллега: показываем его ответ, набранное остаётся в поле
    if (answer.status === 409 && answer.data.current) {
      setRemarks((list) => list.map((x) => x.id === r.id ? answer.data.current! : x));
      setError(`${answer.data.error} Сейчас: «${answer.data.current.answer || 'ответа нет'}», ${stateText(answer.data.current)}.`);
      return;
    }
    setError(answer.data.error || 'Ответ не записан');
  };
  // «Ответим позже» — ответ с причиной; замечание остаётся открытым
  const later = async (r: Remark) => {
    const reason = await useModalStore.getState().openPrompt('Ответим позже', `Замечание ${r.number}: почему ответ будет позже? Причина видна в листе замечаний и в выгрузке ответов.`, 'Например: ждём данные от завода');
    if (!reason?.trim()) return;
    setBusy(true); setError('');
    const answer = await docflowCall<{ remark: Remark; current?: Remark }>('PUT', `/api/vdr/items/${encodeURIComponent(itemId)}/remarks/${encodeURIComponent(r.id)}`, { answer: laterAnswer(reason), status: 'OPEN', expectedVersion: r.version });
    setBusy(false);
    if (answer.ok) { void load(); return; }
    if (answer.status === 409 && answer.data.current) setRemarks((list) => list.map((x) => x.id === r.id ? answer.data.current! : x));
    setError(answer.data.error || 'Отметка не записана');
  };
  const exportAnswers = async () => {
    try {
      const XLSX: any = await import('xlsx');
      const rows = [['№', 'Лист', 'Замечание заказчика', 'Наш ответ', 'Состояние', 'Ревизия', 'Внёс', 'Дата'],
        ...remarks.map((r) => [r.number, r.sheet, r.text, r.answer, stateText(r), r.revision, r.author, day(r.createdAt)])];
      const book = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), 'Замечания');
      const bytes = new Uint8Array(XLSX.write(book, { type: 'array', bookType: 'xlsx' }));
      reportSaveError(await saveBytes(`${(cipher || 'документ').replace(/[\\/:*?"<>|]+/g, '-')}_ответы.xlsx`, bytes), 'Ответы не выгрузились');
    } catch (e: any) { setError(e?.message || 'Ответы не выгрузились'); }
  };

  const open = remarks.filter(unanswered).length;
  return (
    <div data-remarks-sheet className="space-y-2">
      <div className="flex items-center gap-2 text-xs">
        <span className="text-slate-500 dark:text-slate-400 flex-1">{remarks.length ? `Замечаний: ${remarks.length}, без ответа: ${open}` : 'Замечаний нет.'}</span>
        {remarks.length > 0 && <button type="button" className="fx-btn fx-btn-sm" onClick={exportAnswers}>Выгрузить ответы</button>}
      </div>
      {remarks.length > 0 && (
        <div className="border border-slate-200 dark:border-slate-800 rounded-lg divide-y divide-slate-100 dark:divide-slate-800">
          {remarks.map((r) => (
            <div key={r.id} className="px-3 py-2 text-xs space-y-1">
              <div className="flex items-baseline gap-2">
                <b className="w-6 shrink-0 tabular-nums">{r.number}</b>
                <span className="min-w-0 flex-1 break-words text-slate-800 dark:text-slate-100">{r.text}</span>
                <span className={`shrink-0 ${r.status === 'OPEN' ? 'text-amber-700 dark:text-amber-400' : r.status === 'REJECTED' ? 'text-slate-500 dark:text-slate-400' : 'text-emerald-700 dark:text-emerald-400'}`}>{stateText(r)}</span>
              </div>
              <div className="pl-8 text-slate-500 dark:text-slate-400">
                {[r.sheet && `лист ${r.sheet}`, `к ревизии ${r.revision}`, r.returnLinkId && 'из возврата', r.author, day(r.createdAt)].filter(Boolean).join(' · ')}
              </div>
              {editing === r.id ? (
                <div className="pl-8 space-y-1.5">
                  <textarea aria-label={`Ответ на замечание ${r.number}`} rows={2} value={draft.answer} onChange={(e) => setDraft((d) => ({ ...d, answer: e.target.value }))} className={inputCls} placeholder="Наш ответ" />
                  <div className="flex items-center gap-2">
                    <select aria-label="Состояние замечания" value={draft.status} onChange={(e) => setDraft((d) => ({ ...d, status: e.target.value as Remark['status'] }))} className={`${inputCls} w-auto cursor-pointer`}>
                      {(Object.keys(REMARK_STATUS) as Remark['status'][]).map((s) => <option key={s} value={s}>{REMARK_STATUS[s]}</option>)}
                    </select>
                    {draft.status === 'FIXED' && <input aria-label="Исправлено в ревизии" value={draft.fixedIn} onChange={(e) => setDraft((d) => ({ ...d, fixedIn: e.target.value }))} className={`${inputCls} w-16`} />}
                    <span className="flex-1" />
                    <button type="button" className="fx-btn fx-btn-sm" onClick={() => setEditing(null)}>Отмена</button>
                    <button type="button" className="fx-btn fx-btn-primary fx-btn-sm" disabled={busy} onClick={() => save(r)}>Сохранить</button>
                  </div>
                </div>
              ) : (
                <div className="pl-8 flex items-baseline gap-2">
                  <span className={`min-w-0 flex-1 break-words ${r.answer ? 'text-slate-700 dark:text-slate-300' : 'text-slate-400'}`}>{r.answer || 'ответа нет'}</span>
                  {canEdit && <button type="button" className="fx-btn fx-btn-quiet fx-btn-sm" onClick={() => startEdit(r)}>Ответить</button>}
                  {canEdit && unanswered(r) && <button type="button" data-remark-later className="fx-btn fx-btn-quiet fx-btn-sm" disabled={busy} onClick={() => void later(r)} title="Ответ будет позже: укажите причину. Без ответа документ не отправить на проверку">Ответим позже</button>}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
      {canEdit && (
        <div className="flex items-start gap-2">
          <input aria-label="Лист или место" value={sheet} onChange={(e) => setSheet(e.target.value)} placeholder="Лист" className={`${inputCls} w-16`} />
          <textarea aria-label="Текст замечания" rows={1} value={text} onChange={(e) => setText(e.target.value)} placeholder="Замечание заказчика" className={`${inputCls} flex-1`} />
          <button type="button" className="fx-btn fx-btn-sm" disabled={busy || !text.trim()} onClick={add}>Добавить</button>
        </div>
      )}
      {open > 0 && <p data-remarks-block className="text-xs text-amber-700 dark:text-amber-400">Пока у {open === 1 ? 'замечания' : `${open} замечаний`} нет ответа, документ нельзя отправить на проверку. Можно отметить «Ответим позже» с причиной.</p>}
      {error && <p role="alert" className="text-xs text-rose-600 dark:text-rose-400">{error}</p>}
    </div>
  );
}
