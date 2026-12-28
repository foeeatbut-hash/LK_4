/** Карточка: одна ошибка со всеми случаями, состоянием и заметкой */
import React from 'react';
import { ChevronLeft, ChevronRight, Copy } from 'lucide-react';
import { ERROR_STATUSES, KIND_TITLES, STATUS_TITLES, type ErrorStatus } from '../../../shared/errorLog/model';
import { useToastStore } from '../../store/toastStore';
import { Area, Btn, Field, IconBtn, Seg, SectionTitle, Status } from '../ui';
import { errorsApi, type ProblemFull, type Tally } from './api';
import EntryView, { useEntry } from './EntryView';
import { asText, lasted, titleOf, TONES, when } from './format';

const people = (list: Tally[], empty: string) => list.map((t) => `${t.name || empty}${t.count > 1 ? ` (${t.count})` : ''}`).join(', ');

export function CopyButton({ text }: { text: () => string }) {
  const addToast = useToastStore((s) => s.addToast);
  return <Btn onClick={() => { navigator.clipboard.writeText(text()).then(() => addToast('Скопировано', 'success'), () => addToast('Браузер не дал скопировать', 'error')); }}><Copy />Скопировать для разработчика</Btn>;
}

export default function ProblemCard({ id, version, onChanged, onBack }: { id: string; version: number; onChanged: () => void; onBack: () => void }) {
  const [full, setFull] = React.useState<ProblemFull | null>(null);
  const [failure, setFailure] = React.useState('');
  const [at, setAt] = React.useState('');
  const [comment, setComment] = React.useState<string | null>(null);
  const addToast = useToastStore((s) => s.addToast);

  React.useEffect(() => {
    let live = true;
    errorsApi.problem(id).then((p) => { if (!live) return; setFull(p); setFailure(''); setAt((now) => now || p.cases[0]?.id || ''); }, (e) => { if (live) setFailure(e.message); });
    return () => { live = false; };
  }, [id, version]);
  const entry = useEntry(at);

  const change = async (body: { status?: ErrorStatus; comment?: string }) => {
    try {
      const { group } = await errorsApi.change(id, body);
      setFull((f) => f && { ...f, group });
      if (body.comment !== undefined) setComment(null);
      onChanged();
    } catch (e: any) { addToast(e.message, 'error'); }
  };

  if (failure && !full) return <p role="alert" className="fx-error p-4">{failure}</p>;
  if (!full) return <p className="p-4 text-xs text-slate-500">Загрузка…</p>;
  const { group, cases } = full;
  const index = cases.findIndex((c) => c.id === at);
  return (
    <div className="p-4" data-error-card={id}>
      <div className="flex items-start gap-2">
        <IconBtn label="К списку" onClick={onBack} className="@[1000px]:hidden"><ChevronLeft /></IconBtn>
        <h2 className="min-w-0 flex-1 break-words text-[15px] font-semibold leading-5 text-slate-900 dark:text-slate-100 select-text">{group.title}</h2>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-slate-500 dark:text-slate-400">
        <Status tone={TONES[group.kind]}>{KIND_TITLES[group.kind]}</Status>
        <span>{titleOf(group.section)}</span>
        <span>случаев: {group.count}</span>
        {group.maxMs > 0 && <span>самый долгий: {lasted(group.maxMs)}</span>}
        <span>{group.count > 1 ? `впервые: ${when(group.firstAt)}, последний раз: ${when(group.lastAt)}` : when(group.lastAt)}</span>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Seg<ErrorStatus> label="Состояние" value={group.status} options={ERROR_STATUSES.map((value) => ({ value, label: STATUS_TITLES[value] }))} onChange={(status) => void change({ status })} />
        {entry.log && <CopyButton text={() => `${asText(entry.log!, entry.linked)}\n\nВсего случаев: ${group.count}. Сотрудники: ${people(full.people, 'без входа')}. Компьютеры: ${people(full.computers, '?')}. Версии: ${people(full.versions, '?')}.${group.comment ? `\nЗаметка: ${group.comment}` : ''}`} />}
      </div>
      {group.status === 'done' && <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">Исправлена в версии {group.resolvedVersion}. Повторится в ней или новее — снова станет новой.</p>}

      <SectionTitle right={cases.length > 1 && (
        <span className="flex items-center gap-1 text-xs text-slate-500 dark:text-slate-400">
          <IconBtn label="Случай новее" disabled={index <= 0} onClick={() => setAt(cases[index - 1].id)}><ChevronLeft /></IconBtn>
          <span className="tabular-nums">{index + 1} из {cases.length}{group.count > cases.length ? ' последних' : ''}</span>
          <IconBtn label="Случай старше" disabled={index < 0 || index >= cases.length - 1} onClick={() => setAt(cases[index + 1].id)}><ChevronRight /></IconBtn>
        </span>
      )}>Случай</SectionTitle>
      {entry.failure ? <p role="alert" className="fx-error py-2">{entry.failure}</p> : entry.log ? <EntryView log={entry.log} linked={entry.linked} /> : <p className="py-2 text-xs text-slate-500">{at ? 'Загрузка…' : 'Подробности стёрты по сроку хранения.'}</p>}

      <SectionTitle>У кого было</SectionTitle>
      <p className="text-xs leading-5 text-slate-700 dark:text-slate-300 select-text">{people(full.people, 'без входа')}<br />Компьютеры: {people(full.computers, '?')}<br />Версии: {people(full.versions, '?')}</p>

      <SectionTitle>Заметка</SectionTitle>
      <Field label="Причина или что сделано"><Area rows={2} maxLength={4000} value={comment ?? group.comment} onChange={(e) => setComment(e.target.value)} /></Field>
      <div className="mt-2 flex items-center gap-3">
        <Btn disabled={comment === null || comment === group.comment} onClick={() => void change({ comment: comment || '' })}>Сохранить заметку</Btn>
        {group.changedAt && <span className="text-xs text-slate-500 dark:text-slate-400">{group.changedBy}, {when(group.changedAt)}</span>}
      </div>
    </div>
  );
}
