/**
 * Сделать документы по шаблону: слева позиции с галочками, справа куда положить, имя файла,
 * вопросы шаблона. Чего не хватает, видно у строки ещё до создания.
 *
 * Документы делаются порциями: видно ход, можно остановить, готовое остаётся.
 */
import React from 'react';
import { ArrowLeft, Eye, FileCheck2, FolderOpen, Pencil, Search } from 'lucide-react';
import type { BlankData, BlankMadeRow, BlankMissing, BlankPlanRow, BlankQuestion, BlankTemplateView } from '../../../office/blank/types';
import { diskHref } from '../../lib/diskOffice';
import { windowsFilesRequest, type WindowsRoot } from '../../lib/windowsFiles';
import { useFluxSaveStore } from '../../store/fluxSaveStore';
import { useToastStore } from '../../store/toastStore';
import { useWindowStore } from '../../store/windowStore';
import { Badge, Btn, Empty, Field, IconBtn, Input, Select, Status, Switch, Toolbar } from '../ui';
import { count, docs, type Answers, type BlanksApi, type OnEmpty } from './api';
import { folderTitle, parentOf, showFolder, startFolder, type Folder } from './folder';
import { openSample, openTemplate } from './openTemplate';
import NameField from './NameField';
import { namesOf } from './names';
import { byTag, findPicks, NOTHING, type Picked } from './pick';
import PositionList, { type PositionColumn } from './PositionList';

const PLAN = 40;
const MAKE = 4;
const EMPTY_WAYS: Array<{ value: OnEmpty; label: string }> = [
  { value: 'stop', label: 'не делать документ и назвать причину' }, { value: 'dash', label: 'поставить прочерк' }, { value: 'line', label: 'оставить линию, чтобы вписать рукой' },
];
const say = (m: BlankMissing[]) => m.map((x) => x.text).join('\n');

export default function FillView({ api, template, data, canEdit, onBack, onDone }: { api: BlanksApi; template: BlankTemplateView; data: BlankData; canEdit: boolean; onBack: () => void; onDone: () => void }) {
  const addToast = useToastStore((s) => s.addToast);
  const names = React.useMemo(() => namesOf(data), [data]);
  const [questions, setQuestions] = React.useState<BlankQuestion[]>([]);
  const [answers, setAnswers] = React.useState<Answers>({});
  const [cls, setCls] = React.useState(() => (data.positions.some((p) => p.cls === template.rules.forClass) ? template.rules.forClass : ''));
  const [query, setQuery] = React.useState('');
  const [only, setOnly] = React.useState(false);
  const [picked, setPicked] = React.useState<Picked>(NOTHING);
  const [folder, setFolder] = React.useState<Folder>(startFolder);
  const [name, setName] = React.useState(template.rules.fileName);
  const [onEmpty, setOnEmpty] = React.useState<OnEmpty>('stop');
  const [plan, setPlan] = React.useState<Map<string, BlankPlanRow>>(new Map());
  const [planning, setPlanning] = React.useState(false);
  const [failure, setFailure] = React.useState('');
  const [run, setRun] = React.useState<{ rows: BlankMadeRow[]; total: number; busy: boolean } | null>(null);
  const stop = React.useRef(false);
  const one = template.rules.mode === 'one';

  React.useEffect(() => { let on = true; api.one(template.id).then((r) => { if (on) setQuestions(r.questions); }, (e) => { if (on) setFailure(e.message); }); return () => { on = false; }; }, [api, template.id, template.rev]);
  const roots = React.useRef(new Map<string, string>());
  // Адрес папки знает только номер диска: имя для человека спрашиваем у Проводника
  React.useEffect(() => { void windowsFilesRequest<WindowsRoot[]>({ action: 'roots' }).then((r) => { if (r.ok) roots.current = new Map(r.data.map((x) => [x.id, x.name])); }).catch(() => undefined); }, []);

  const sorted = React.useMemo(() => [...data.positions].sort(byTag), [data.positions]);
  const shown = React.useMemo(() => findPicks(sorted, query, cls).filter((p) => !only || picked.on.has(p.key)), [sorted, query, cls, only, picked]);
  /** Порядок документов — порядок списка, а не порядок щелчков */
  const keys = React.useMemo(() => sorted.filter((p) => picked.on.has(p.key)).map((p) => p.key), [sorted, picked]);
  const rules = React.useMemo(() => (name === template.rules.fileName ? undefined : { fileName: name }), [name, template.rules.fileName]);
  const classes = React.useMemo(() => {
    const n = new Map<string, number>();
    for (const p of data.positions) n.set(p.cls, (n.get(p.cls) || 0) + 1);
    return data.classes.filter((c) => n.has(c.id)).map((c) => ({ value: c.id, label: `${c.plural || c.title} (${n.get(c.id)})` }));
  }, [data]);

  // Осмотр выбранного: имена файлов и чего не хватает. Считается порциями, свежий выбор отменяет прежний счёт
  React.useEffect(() => {
    if (!keys.length) { setPlan(new Map()); setPlanning(false); return; }
    let on = true;
    setPlanning(true);
    const timer = setTimeout(async () => {
      try {
        const next = new Map<string, BlankPlanRow>();
        const step = one ? keys.length : PLAN;
        for (let from = 0; from < keys.length && on; from += step) {
          for (const r of await api.plan(template.id, { keys: keys.slice(from, from + step), from, total: keys.length, answers, rules })) next.set(r.key, r);
          if (on) setPlan(new Map(next));
        }
        if (on) setFailure('');
      } catch (e: any) { if (on) setFailure(e.message); }
      finally { if (on) setPlanning(false); }
    }, 250);
    return () => { on = false; clearTimeout(timer); };
  }, [api, template.id, template.rev, keys, answers, rules, one]);

  const lacking = [...plan.values()].filter((r) => r.missing.length);
  const amount = one ? (keys.length ? 1 : 0) : keys.length;
  const ready = onEmpty === 'stop' ? amount - lacking.length : amount;
  const first = plan.get(keys[0]) || (one ? [...plan.values()][0] : undefined);

  const pickFolder = async () => {
    const ref = await useFluxSaveStore.getState().pickFolder({ title: 'Куда сохранить документы', confirmLabel: 'Сохранять сюда' });
    if (!ref) return;
    if (ref.rootId.startsWith('srv-')) { addToast('Документы ложатся в папки компьютера. Выберите папку на диске или рабочий стол', 'error'); return; }
    const title = folderTitle(ref).replace(ref.rootId, roots.current.get(ref.rootId) || ref.rootId);
    setFolder({ rootId: ref.rootId, relativePath: ref.relativePath, title });
  };
  const preview = async (key: string) => {
    try { const r = await api.sample(template.id, { keys: one ? keys : [key], answers, rules, onEmpty: 'dash' }); openSample(r.ref); }
    catch (e: any) { addToast(e.message, 'error'); }
  };
  const make = async () => {
    stop.current = false;
    const rows: BlankMadeRow[] = [];
    setRun({ rows, total: amount, busy: true });
    const step = one ? keys.length : MAKE;
    for (let from = 0; from < keys.length && !stop.current; from += step) {
      const part = keys.slice(from, from + step);
      try { rows.push(...await api.make(template.id, { keys: part, folder: { rootId: folder.rootId, relativePath: folder.relativePath }, answers, onEmpty, from, total: keys.length, rules })); }
      catch (e: any) { rows.push(...(one ? part.slice(0, 1) : part).map((key): BlankMadeRow => ({ key, title: data.positions.find((p) => p.key === key)?.tag || 'Документ', status: 'failed', name: '', note: e.message, missing: [], id: '', ref: null }))); }
      setRun({ rows: [...rows], total: amount, busy: true });
    }
    setRun({ rows: [...rows], total: amount, busy: false });
    onDone();
  };

  const columns: PositionColumn[] = [
    { title: 'Тег', width: 'minmax(90px,1fr)', show: (p) => (p.tag ? <span className="code">{p.tag}</span> : <span className="text-slate-400">—</span>) },
    { title: 'Наименование', width: 'minmax(140px,2.2fr)', show: (p) => <span title={p.name}>{p.name || '—'}</span> },
    { title: 'Установка', width: 'minmax(60px,.8fr)', show: (p) => p.unit || p.system || '—' },
    { title: 'Управляет', width: '76px', show: (p) => <span className="tabular-nums">{p.links || '—'}</span> },
    { title: 'Готовность', width: 'minmax(130px,1.6fr)', show: (p) => {
      const r = plan.get(p.key);
      if (!picked.on.has(p.key) || one) return null;
      return !r ? <span className="text-slate-400">…</span> : r.missing.length
        ? <Status tone="amber" title={say(r.missing)}>{r.missing.length === 1 ? r.missing[0].text.replace(/^[^,]*, /, '') : `не хватает: ${r.missing.length}`}</Status> : <Status tone="emerald">готов</Status>;
    } },
  ];

  if (run) return <RunView run={run} folder={folder} onStop={() => { stop.current = true; }} onAgain={() => { setRun(null); }} onBack={onBack} template={template} />;
  return (
    <>
      <Toolbar>
        <Btn tone="ghost" onClick={onBack}><ArrowLeft />К шаблонам</Btn>
        <span className="fx-vsep" />
        <span className="min-w-0 truncate text-[13px] font-semibold text-slate-900 dark:text-white" title={template.note || template.name}>{template.name}</span>
        <Badge>{template.format === 'excel' ? 'Excel' : 'Word'}</Badge>
        <span className="flex-1" />
        {canEdit && <Btn onClick={() => openTemplate(template)}><Pencil />Изменить шаблон</Btn>}
      </Toolbar>
      <div className="flex min-h-0 flex-1 flex-col @[860px]:flex-row">
        <div className="flex min-h-[220px] min-w-0 flex-1 flex-col">
          <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-[var(--flux-line)] px-3 py-2">
            <label className="relative min-w-[160px] max-w-[320px] flex-1">
              <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Тег, название, установка" aria-label="Поиск позиций" className="pl-7" />
            </label>
            <Select aria-label="Тип оборудования" value={cls} onChange={setCls} options={[{ value: '', label: `Все позиции (${data.positions.length})` }, ...classes]} className="max-w-[220px]" />
            <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300"><Switch checked={only} onChange={setOnly} label="Только выбранные" />Только выбранные</label>
            <span className="ml-auto text-xs text-slate-500 dark:text-slate-400" title="Щелчок ставит галочку. С клавишей Shift отмечается весь участок">Выбрано: <b className="font-semibold tabular-nums">{keys.length}</b></span>
          </div>
          <PositionList list={shown} picked={picked} onPick={setPicked} columns={columns} label="Для чего сделать документы"
            empty={<Empty title={data.positions.length ? 'Ничего не найдено' : 'В проекте нет оборудования и тегов'} text={data.positions.length ? 'Измените поиск или выберите другой тип оборудования.' : 'Заведите их в «Оборудовании» или «Тегах».'} />} />
        </div>
        <aside className="fx-side flex max-h-[55%] text-[13px] w-full shrink-0 flex-col gap-4 overflow-y-auto border-l border-[var(--flux-line)] p-4 @[860px]:max-h-none @[860px]:w-[340px]" aria-label="Настройки документов">
          <div className="flex flex-col gap-1">
            <span className="fx-label">Куда сохранить</span>
            <div className="flex gap-1.5"><span className="fx-input block min-w-0 flex-1 truncate leading-7" title={folder.title} data-blank-folder>{folder.title}</span><Btn onClick={() => void pickFolder()}><FolderOpen />Выбрать</Btn></div>
          </div>
          <NameField value={name} names={names} onChange={setName} sample={first?.fileName || ''} />
          {questions.map((q) => (
            <Field key={q.text} label={q.text}>
              {q.options.length > 1
                ? <Select value={answers[q.text] ?? q.byDefault} onChange={(v) => setAnswers((a) => ({ ...a, [q.text]: v }))} options={q.options.map((o) => ({ value: o, label: o }))} />
                : <Input value={answers[q.text] ?? q.byDefault} onChange={(e) => setAnswers((a) => ({ ...a, [q.text]: e.target.value }))} />}
            </Field>
          ))}
          <Field label="Если данных нет"><Select value={onEmpty} onChange={(v) => setOnEmpty(v as OnEmpty)} options={EMPTY_WAYS} /></Field>
          {lacking.length > 0 && (
            <div className="flex min-h-0 flex-col gap-1" data-blank-missing>
              <Status tone="amber">{one ? 'Не хватает данных' : `Не хватает данных у ${lacking.length} из ${amount}`}</Status>
              <ul className="flex flex-col gap-0.5 text-xs text-slate-600 dark:text-slate-300">
                {lacking.flatMap((r) => r.missing.map((m) => m.text)).slice(0, 12).map((t, i) => <li key={i}>{t}</li>)}
                {lacking.reduce((n, r) => n + r.missing.length, 0) > 12 && <li className="text-slate-400">и ещё {lacking.reduce((n, r) => n + r.missing.length, 0) - 12}</li>}
              </ul>
            </div>
          )}
          {failure && <p role="alert" className="fx-error">{failure}</p>}
        </aside>
      </div>
      <div className="flex shrink-0 items-center gap-3 border-t border-[var(--flux-line)] px-3 py-2">
        <span className="min-w-0 flex-1 truncate text-xs text-slate-500 dark:text-slate-400" aria-live="polite">
          {!keys.length ? 'Отметьте позиции в списке. Shift и щелчок отмечают участок' : planning ? 'Проверяю данные…' : one ? `Один документ на ${count(keys.length, 'позицию', 'позиции', 'позиций')}` : ready < amount ? `Будет сделано: ${ready}. Пропущено: ${amount - ready}` : 'Каждой позиции свой файл'}
        </span>
        <Btn disabled={!keys.length} onClick={() => void preview(keys[0])}><Eye />Посмотреть</Btn>
        <Btn tone="primary" disabled={!ready || planning || !!failure} onClick={() => void make()} data-blank-make><FileCheck2 />{ready > 0 ? `Сделать ${docs(ready)}` : 'Сделать документы'}</Btn>
      </div>
    </>
  );
}

const TONE = { made: 'emerald', skipped: 'amber', failed: 'rose' } as const;
const WORD = { made: 'сделан', skipped: 'пропущен', failed: 'не сделан' };

function RunView({ run, folder, template, onStop, onAgain, onBack }: { run: { rows: BlankMadeRow[]; total: number; busy: boolean }; folder: Folder; template: BlankTemplateView; onStop: () => void; onAgain: () => void; onBack: () => void }) {
  const made = run.rows.filter((r) => r.status === 'made');
  const bad = run.rows.length - made.length;
  const open = (r: BlankMadeRow) => { const href = r.ref && diskHref({ ref: r.ref, name: r.name }); if (href) useWindowStore.getState().open(href); };
  const place = made.find((r) => r.ref)?.ref;
  return (
    <>
      <Toolbar>
        <Btn tone="ghost" onClick={onBack} disabled={run.busy}><ArrowLeft />К шаблонам</Btn>
        <span className="fx-vsep" />
        <span className="truncate text-[13px] font-semibold text-slate-900 dark:text-white">{template.name}</span>
      </Toolbar>
      <div className="flex flex-col gap-2 border-b border-[var(--flux-line)] px-4 py-3" aria-live="polite">
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-[15px] font-semibold text-slate-900 dark:text-white">{run.busy ? `Делаю документы: ${run.rows.length} из ${run.total}` : bad ? `Сделано: ${made.length}. Не сделано: ${bad}` : `Готово: ${docs(made.length)}`}</span>
          <span className="min-w-0 flex-1 truncate text-xs text-slate-500 dark:text-slate-400">{folder.title}</span>
          {run.busy ? <Btn onClick={onStop}>Остановить</Btn> : <>
            {place && <Btn onClick={() => showFolder(parentOf(place))}><FolderOpen />Открыть папку</Btn>}
            <Btn tone="primary" onClick={onAgain}>{bad ? 'Вернуться к выбору' : 'Сделать ещё'}</Btn>
          </>}
        </div>
        {run.busy && <div className="h-1 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800" role="progressbar" aria-valuemin={0} aria-valuemax={run.total} aria-valuenow={run.rows.length}><div className="h-full bg-emerald-600 transition-[width]" style={{ width: `${(run.rows.length / Math.max(1, run.total)) * 100}%` }} /></div>}
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        <table className="fx-table w-full"><tbody>
          {run.rows.map((r) => (
            <tr key={r.key} data-blank-result={r.status}>
              <td className="w-[110px]"><Status tone={TONE[r.status]}>{WORD[r.status]}</Status></td>
              <td className="code w-[140px] truncate">{r.title}</td>
              <td>{r.status === 'made' ? <button type="button" className="truncate text-left hover:underline" onClick={() => open(r)}>{r.name}</button> : <span className="text-slate-500 dark:text-slate-400" title={say(r.missing)}>{r.missing.length ? r.missing.map((m) => m.text.replace(/^[^,]*, /, '')).slice(0, 3).join('; ') : r.note}</span>}{r.status === 'made' && r.note && <span className="ml-2 text-xs text-slate-500 dark:text-slate-400">{r.note}</span>}</td>
              <td className="w-10">{r.ref && <span className="fx-row-acts"><IconBtn label="Показать в папке" onClick={() => showFolder(parentOf(r.ref!))}><FolderOpen className="h-4 w-4" /></IconBtn></span>}</td>
            </tr>
          ))}
        </tbody></table>
      </div>
    </>
  );
}
