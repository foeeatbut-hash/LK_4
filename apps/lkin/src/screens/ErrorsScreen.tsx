/**
 * «Ошибки»: всё, что пошло не так у сотрудников, по разделам программ.
 * Устройство — docs/methodology/03-programs/errors.md.
 */
import React from 'react';
import { useSearchParams } from 'react-router-dom';
import { ChevronLeft, Settings2 } from 'lucide-react';
import { KIND_TITLES, LOG_KINDS, PROBLEM_KINDS, STATUS_TITLES, type LogKind } from '../../shared/errorLog/model';
import { errorsApi, type LogRow, type Problem, type Summary } from '../components/errors/api';
import EntryView, { useEntry } from '../components/errors/EntryView';
import { allSections, asText, lasted, titleOf, TONES, when } from '../components/errors/format';
import ProblemCard, { CopyButton } from '../components/errors/ProblemCard';
import SettingsDialog from '../components/errors/SettingsDialog';
import { Btn, Empty, FilterSeg, IconBtn, Input, SectionHead, Select, Status, Tabs, Toolbar } from '../components/ui';

type Tab = 'open' | 'solved' | 'logs';
type Kind = LogKind | 'all';
const KIND_MANY: Record<LogKind, string> = { bug: 'Ошибки', freeze: 'Фризы', lag: 'Лаги', refusal: 'Отказы', report: 'Сообщения', action: 'Действия', service: 'Служебные' };

/** Список, который дочитывается кнопкой и обновляется сам, не теряя уже показанного */
function useList<T extends { id: string }>(key: string, load: (last: T | undefined, count: number) => Promise<{ rows: T[]; more: boolean }>, version: number) {
  const [state, setState] = React.useState<{ key: string; rows: T[]; more: boolean; failure: string }>({ key: '', rows: [], more: false, failure: '' });
  const turn = React.useRef(0);
  const get = React.useCallback(async (mode: 'first' | 'more') => {
    const mine = ++turn.current;
    try {
      const rows = mode === 'more' ? state.rows : [];
      const page = await load(rows.at(-1), rows.length);
      if (mine !== turn.current) return;
      const known = new Set(rows.map((r) => r.id));
      setState({ key, rows: [...rows, ...page.rows.filter((r) => !known.has(r.id))], more: page.more, failure: '' });
    } catch (e: any) { if (mine === turn.current) setState((s) => ({ ...s, key, rows: s.key === key ? s.rows : [], failure: e.message })); }
  }, [key, load, state.rows]);
  const latest = React.useRef(get); latest.current = get;
  React.useEffect(() => { const t = setTimeout(() => void latest.current('first'), 150); return () => clearTimeout(t); }, [key, version]);
  return { rows: state.key === key ? state.rows : null, more: state.more, failure: state.failure, next: () => void get('more') };
}

export default function ErrorsScreen() {
  const [params, setParams] = useSearchParams();
  const [tab, setTab] = React.useState<Tab>('open');
  const [section, setSection] = React.useState('');
  const [kind, setKind] = React.useState<Kind>('all');
  const [query, setQuery] = React.useState('');
  const [chosen, setChosen] = React.useState(params.get('id') || '');
  const [summary, setSummary] = React.useState<Summary | null>(null);
  const [version, setVersion] = React.useState(0);
  const [settings, setSettings] = React.useState(false);

  // Пришли по уведомлению: открыть именно эту ошибку, где бы человек ни стоял
  const linked = params.get('id');
  React.useEffect(() => { if (linked) { setTab('open'); setSection(''); setKind('all'); setQuery(''); setChosen(linked); setParams({}, { replace: true }); } }, [linked, setParams]);

  React.useEffect(() => {
    let timer = 0;
    // Записи идут пачками со всех компьютеров: перечитываем не чаще раза в две секунды
    const changed = () => { if (!timer) timer = window.setTimeout(() => { timer = 0; setVersion((n) => n + 1); }, 2000); };
    window.addEventListener('socket:errors:changed', changed);
    window.addEventListener('focus', changed);
    return () => { clearTimeout(timer); window.removeEventListener('socket:errors:changed', changed); window.removeEventListener('focus', changed); };
  }, []);
  React.useEffect(() => { errorsApi.summary().then(setSummary, () => { /* причину назовёт список */ }); }, [version]);

  const pick = (next: Partial<{ tab: Tab; section: string; kind: Kind }>) => {
    if (next.tab) { setTab(next.tab); setKind('all'); }
    if (next.section !== undefined) setSection(next.section);
    if (next.kind) setKind(next.kind);
    setChosen('');
  };
  const count = (s: string, k: Kind) => (summary?.open || []).filter((o) => (!s || o.section === s) && (k === 'all' || o.kind === k)).reduce((n, o) => n + o.count, 0);
  const filter = { section, kind: kind === 'all' ? '' : kind, q: query.trim() };
  const key = JSON.stringify([tab, filter]);
  const refresh = () => setVersion((n) => n + 1);
  const kinds: Kind[] = ['all', ...(tab === 'logs' ? LOG_KINDS : PROBLEM_KINDS)];

  const sections = allSections((summary?.sections || []).map((s) => s.section));
  const list = { filter, listKey: key, version, chosen, onChoose: setChosen };
  return (
    <div className="@container flex h-full min-h-0 flex-col" data-errors>
      <SectionHead title="Ошибки" actions={<IconBtn label="Что и сколько хранить" onClick={() => setSettings(true)}><Settings2 /></IconBtn>}>
        <Tabs<Tab> label="Что показать" value={tab} onChange={(v) => pick({ tab: v })} tabs={[{ value: 'open', label: 'Открытые', count: summary ? count('', 'all') : undefined }, { value: 'solved', label: 'Разобранные' }, { value: 'logs', label: 'Журнал', title: 'Все записи подряд: и сбои, и обычные действия' }]} />
      </SectionHead>
      <Toolbar>
        <Input type="search" aria-label="Поиск" placeholder="Текст, сотрудник, компьютер" className="!w-64" value={query} onChange={(e) => { setQuery(e.target.value); setChosen(''); }} />
        <Select value={section} onChange={(v) => pick({ section: v })} aria-label="Раздел" className="!w-48 @[760px]:!hidden" options={[{ value: '', label: 'Все разделы' }, ...sections.map((s) => ({ value: s, label: titleOf(s) }))]} />
        <FilterSeg<Kind> label="Вид" value={kind} onChange={(v) => pick({ kind: v })} options={kinds.map((k) => ({ value: k, label: k === 'all' ? 'Все' : KIND_MANY[k], ...(tab === 'open' && summary && k !== 'all' ? { count: count(section, k) } : {}) }))} />
        {!!summary?.here.lost && <span className="text-xs text-amber-700 dark:text-amber-300">Не поместилось в очередь этого компьютера: {summary.here.lost}</span>}
      </Toolbar>
      <div className="relative flex min-h-0 flex-1">
        <nav aria-label="Разделы" className="fx-side hidden w-56 shrink-0 overflow-y-auto p-2 @[760px]:block">
          {['', ...sections].map((s) => {
            const n = tab === 'open' ? count(s, 'all') : 0;
            return <button key={s || 'all'} type="button" className="fx-li" aria-current={section === s} data-section={s} onClick={() => pick({ section: s })}><span className="truncate" title={s ? titleOf(s) : undefined}>{s ? titleOf(s) : 'Все разделы'}</span>{n > 0 && <span className="fx-n">{n}</span>}</button>;
          })}
        </nav>
        <div className="min-w-0 flex-1 overflow-y-auto" aria-label="Список">
          {tab === 'logs' ? <Journal {...list} /> : <Problems {...list} solved={tab === 'solved'} />}
        </div>
        <aside aria-label="Подробности" className={`${chosen ? 'absolute inset-0 z-10' : 'hidden'} overflow-y-auto border-l border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-950 @[1000px]:static @[1000px]:block @[1000px]:w-[46%] @[1000px]:shrink-0`}>
          {!chosen ? <Empty title={tab === 'logs' ? 'Выберите запись' : 'Выберите ошибку'} />
            : tab === 'logs' ? <Entry key={chosen} id={chosen} onBack={() => setChosen('')} />
              : <ProblemCard key={chosen} id={chosen} version={version} onChanged={refresh} onBack={() => setChosen('')} />}
        </aside>
      </div>
      {settings && <SettingsDialog onClose={() => setSettings(false)} />}
    </div>
  );
}

interface ListProps { filter: { section: string; kind: string; q: string }; listKey: string; version: number; chosen: string; onChoose: (id: string) => void }

function Row({ on, title, onClick, children, side, tone, word }: { on: boolean; title: string; onClick: () => void; children: React.ReactNode; side: React.ReactNode; tone: 'rose' | 'amber' | 'sky' | 'slate'; word: string }) {
  return (
    <button type="button" aria-current={on} onClick={onClick} className={`fx-hov ${on ? 'fx-sel' : ''} grid w-full cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 border-b border-slate-200 px-4 py-2 text-left dark:border-slate-800`}>
      <span className="line-clamp-2 break-words text-[13px] leading-5 text-slate-900 dark:text-slate-100" title={title}>{title}</span>
      <span className="text-right text-xs leading-5 font-normal tabular-nums text-slate-500 dark:text-slate-400">{side}</span>
      <span className="col-span-2 mt-0.5 flex min-w-0 items-center gap-1.5 text-xs leading-4 font-normal text-slate-500 dark:text-slate-400"><Status tone={tone}>{word}</Status><span className="min-w-0 truncate">{children}</span></span>
    </button>
  );
}

const Tail = ({ failure, rows, more, next, empty }: { failure: string; rows: unknown[] | null; more: boolean; next: () => void; empty: React.ReactNode }) => (
  <>
    {failure && <p role="alert" className="fx-error px-4 py-2">{failure}</p>}
    {!rows && !failure && <p className="p-4 text-xs text-slate-500">Загрузка…</p>}
    {rows && !rows.length && !failure && empty}
    {!!rows?.length && more && <div className="p-3 text-center"><Btn onClick={next}>Показать ещё</Btn></div>}
  </>
);

function Problems({ filter, listKey, version, chosen, onChoose, solved }: ListProps & { solved: boolean }) {
  const load = React.useCallback(async (_last: Problem | undefined, skip: number) => { const r = await errorsApi.problems({ ...filter, solved: solved ? '1' : '', skip }); return { rows: r.groups, more: r.more }; }, [listKey]);
  const { rows, more, failure, next } = useList<Problem>(listKey, load, version);
  return (
    <>
      {rows?.map((p) => (
        <Row key={p.id} on={p.id === chosen} title={p.title} onClick={() => onChoose(p.id)} tone={TONES[p.kind]} word={KIND_TITLES[p.kind]}
          side={<>{p.count > 1 && <span className="mr-2">× {p.count}</span>}{when(p.lastAt)}</>}>
          {[p.status === 'new' ? '' : STATUS_TITLES[p.status], titleOf(p.section), p.lastUser, p.lastComputer, p.maxMs ? lasted(p.maxMs) : ''].filter(Boolean).join(' · ')}
        </Row>
      ))}
      <Tail failure={failure} rows={rows} more={more} next={next} empty={<Empty title={filter.q || filter.section || filter.kind ? 'Ничего не найдено' : solved ? 'Разобранных ошибок нет' : 'Открытых ошибок нет'} />} />
    </>
  );
}

function Journal({ filter, listKey, version, chosen, onChoose }: ListProps) {
  const load = React.useCallback(async (last: LogRow | undefined) => { const r = await errorsApi.logs({ ...filter, before: last?.at, beforeId: last?.id }); return { rows: r.logs, more: r.more }; }, [listKey]);
  const { rows, more, failure, next } = useList<LogRow>(listKey, load, version);
  return (
    <>
      {rows?.map((l) => (
        <Row key={l.id} on={l.id === chosen} title={l.title} onClick={() => onChoose(l.id)} tone={TONES[l.kind]} word={KIND_TITLES[l.kind]} side={<>{l.repeats > 1 && <span className="mr-2">× {l.repeats}</span>}{when(l.at, true)}</>}>
          {[titleOf(l.section), l.userName, l.computer, l.route, l.durationMs ? lasted(l.durationMs) : ''].filter(Boolean).join(' · ')}
        </Row>
      ))}
      <Tail failure={failure} rows={rows} more={more} next={next} empty={<Empty title="Записей нет" />} />
    </>
  );
}

function Entry({ id, onBack }: { id: string; onBack: () => void }) {
  const { log, linked, failure } = useEntry(id);
  if (failure) return <p role="alert" className="fx-error p-4">{failure}</p>;
  if (!log) return <p className="p-4 text-xs text-slate-500">Загрузка…</p>;
  return (
    <div className="p-4">
      <div className="flex items-start gap-2">
        <IconBtn label="К списку" onClick={onBack} className="@[1000px]:hidden"><ChevronLeft /></IconBtn>
        <h2 className="min-w-0 flex-1 break-words text-[15px] font-semibold leading-5 text-slate-900 dark:text-slate-100 select-text">{log.title}</h2>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-slate-500 dark:text-slate-400"><Status tone={TONES[log.kind]}>{KIND_TITLES[log.kind]}</Status><span>{titleOf(log.section)}</span></div>
      <div className="mt-3"><CopyButton text={() => asText(log, linked)} /></div>
      <EntryView log={log} linked={linked} />
    </div>
  );
}
