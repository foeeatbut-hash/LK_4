/** Одна запись целиком: что случилось, откуда и куда шло, шаги, запрос, стек */
import React from 'react';
import { ArrowRight } from 'lucide-react';
import { KIND_TITLES, type LogStep } from '../../../shared/errorLog/model';
import { SectionTitle, Status } from '../ui';
import { errorsApi, type LogFull } from './api';
import { explainLog, lasted, pathOf, STEP_WORDS, titleOf, TONES, when } from './format';

const Text = ({ children, label }: { children: string; label: string }) => (
  <pre tabIndex={0} aria-label={label} className="max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-md bg-slate-100 dark:bg-slate-900 p-2 text-xs leading-5 text-slate-700 dark:text-slate-300 select-text">{children}</pre>
);

function Steps({ steps }: { steps: LogStep[] }) {
  return (
    <ol className="text-xs leading-5 select-text" aria-label="Шаги">
      {steps.map((s, i) => (
        <li key={i} className={`grid grid-cols-[64px_60px_minmax(0,1fr)_auto] gap-2 py-0.5 ${s.failed ? 'text-rose-700 dark:text-rose-400' : 'text-slate-700 dark:text-slate-300'}`}>
          <span className="text-right tabular-nums text-slate-500 dark:text-slate-400">{s.t < 0 ? '−' : '+'}{lasted(Math.abs(s.t))}</span>
          <span className="text-slate-500 dark:text-slate-400">{STEP_WORDS[s.what] || ''}</span>
          <span className="min-w-0 break-words">{s.text}</span>
          <span className="tabular-nums text-slate-500 dark:text-slate-400">{s.ms ? lasted(s.ms) : ''}</span>
        </li>
      ))}
    </ol>
  );
}

const Facts = ({ rows }: { rows: Array<[string, React.ReactNode]> }) => (
  <dl className="grid grid-cols-[120px_minmax(0,1fr)] gap-x-3 gap-y-1 text-xs leading-5 select-text">
    {rows.filter(([, v]) => v !== '' && v !== 0 && v != null).map(([k, v]) => (
      <React.Fragment key={k}><dt className="text-slate-500 dark:text-slate-400">{k}</dt><dd className="min-w-0 break-words text-slate-800 dark:text-slate-100">{v}</dd></React.Fragment>
    ))}
  </dl>
);

export function useEntry(id: string): { log: LogFull | null; linked: LogFull[]; failure: string } {
  const [state, setState] = React.useState<{ log: LogFull | null; linked: LogFull[]; failure: string }>({ log: null, linked: [], failure: '' });
  React.useEffect(() => {
    let live = true;
    setState((s) => ({ ...s, failure: '' }));
    if (id) errorsApi.log(id).then((r) => { if (live) setState({ ...r, failure: '' }); }, (e) => { if (live) setState({ log: null, linked: [], failure: e.message }); });
    return () => { live = false; };
  }, [id]);
  return state;
}

export default function EntryView({ log, linked }: { log: LogFull; linked: LogFull[] }) {
  const d = log.details;
  const why = explainLog(log);
  const path = pathOf(log);
  const showsWhy = !['action', 'service'].includes(log.kind);
  return (
    <div data-error-entry={log.id}>
      {showsWhy && (
        <div className="mt-3 text-sm leading-5 text-slate-800 dark:text-slate-100 select-text">
          <p>{why.what}</p>
          <p className="mt-1 text-slate-500 dark:text-slate-400">Проверить: {why.check}</p>
        </div>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-700 dark:text-slate-300 select-text" aria-label="Откуда и куда">
        {path.map((p, i) => <React.Fragment key={i}>{i > 0 && <ArrowRight className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden />}<span className="min-w-0 break-words">{p}</span></React.Fragment>)}
      </div>
      <SectionTitle>Где и когда</SectionTitle>
      <Facts rows={[
        ['Время', when(log.at, true)], ['Сотрудник', log.userName || 'не вошёл'], ['Компьютер', log.computer], ['Версия', log.version],
        ['Записал', log.source === 'server' ? 'сервер программы' : 'окно программы'], ['Ответ сервера', log.status], ['Код', log.code],
        ['Длилось', log.durationMs ? lasted(log.durationMs) : ''], ['Повторов подряд', log.repeats > 1 ? log.repeats : ''],
        ...Object.entries(d.state || {}).map(([k, v]) => [k, String(v)] as [string, string]),
      ]} />
      {d.note && <p className="mt-2 text-xs leading-5 text-slate-500 dark:text-slate-400">{d.note}</p>}
      {d.message && <><SectionTitle>{log.kind === 'report' ? 'Слова сотрудника' : 'Текст ошибки'}</SectionTitle><Text label="Текст ошибки">{d.message}</Text></>}
      {!!d.slow?.length && <><SectionTitle>Что заняло время</SectionTitle><Facts rows={d.slow.map((s, i) => [lasted(s.ms), <span key={i}>{s.name}</span>])} /></>}
      {!!d.steps?.length && <><SectionTitle>{log.source === 'server' ? 'Шаги на сервере' : 'Шаги перед этим'}</SectionTitle><Steps steps={d.steps} /></>}
      {d.request && (d.request.query || d.request.body) ? <><SectionTitle>Что отправили</SectionTitle><Text label="Что отправили">{JSON.stringify({ ...(d.request.query ? { адрес: d.request.query } : {}), ...(d.request.body ? { тело: d.request.body } : {}) }, null, 2)}</Text></> : null}
      {d.stack && <><SectionTitle>Место в коде</SectionTitle><Text label="Место в коде">{d.stack}</Text></>}
      {linked.map((l) => (
        <details key={l.id} className="mt-4">
          <summary className="cursor-pointer text-xs text-slate-700 dark:text-slate-300"><Status tone={TONES[l.kind]}>{KIND_TITLES[l.kind]}</Status> тем же действием, {titleOf(l.section)}: {l.title}</summary>
          <EntryView log={l} linked={[]} />
        </details>
      ))}
    </div>
  );
}
