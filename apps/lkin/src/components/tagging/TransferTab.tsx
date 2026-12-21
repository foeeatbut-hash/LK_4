/**
 * Передача: перенос схем и справочников из другого проекта или из файла пакета.
 * Три шага: источник, разность с картой кодов, применение (создаются черновики).
 */
import React from 'react';
import { ArrowRight, Download } from 'lucide-react';
import { Btn, Empty, Field, Select, Status, Tabs } from '../ui';
import { useToastStore } from '../../store/toastStore';
import { base, call, errorText, type Overview } from '../../tagging/api';
import type { CodeMappingRow, TransferPlan } from '../../tagging/engine';

type Step = 'source' | 'diff' | 'done';
const ACTION: Record<string, { label: string; tone: 'emerald' | 'sky' | 'amber' }> = { add: { label: 'Новая', tone: 'emerald' }, same: { label: 'Совпадает', tone: 'sky' }, diverge: { label: 'Расходится', tone: 'amber' } };
const HOW: Record<string, string> = { same: 'тот же код', alias: 'псевдоним', name: 'по названию', similar: 'похожее название', none: 'нет пары' };

export function TransferTab({ projectId, overview, canEdit, onChanged }: { projectId: string; overview: Overview; canEdit: boolean; onChanged: () => void }) {
  const toast = useToastStore((s) => s.addToast);
  const [step, setStep] = React.useState<Step>('source');
  const [mode, setMode] = React.useState<'project' | 'file'>('project');
  const [projects, setProjects] = React.useState<Array<{ id: string; name: string }>>([]);
  const [srcId, setSrcId] = React.useState('');
  const [pkg, setPkg] = React.useState<unknown>(null);
  const [fileName, setFileName] = React.useState('');
  const [plan, setPlan] = React.useState<TransferPlan | null>(null);
  const [mapping, setMapping] = React.useState<CodeMappingRow[]>([]);
  const [badSum, setBadSum] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState('');
  const [result, setResult] = React.useState<{ schemes: number; dictionaries: number } | null>(null);
  const [open, setOpen] = React.useState('');

  React.useEffect(() => {
    call<any>('GET', '/api/projects').then((r) => { const list = Array.isArray(r) ? r : r.projects || []; setProjects(list.filter((p: any) => p.id !== projectId && !p.system).map((p: any) => ({ id: p.id, name: p.name }))); }).catch(() => undefined);
  }, [projectId]);

  const preview = async () => {
    setBusy(true); setErr('');
    try {
      const r = mode === 'project'
        ? await call<{ plan: TransferPlan }>('POST', `${base(projectId)}/transfer/preview`, { sourceProjectId: srcId })
        : await call<{ plan: TransferPlan; checksumOk: boolean }>('POST', `${base(projectId)}/packages/preview`, { package: pkg }).then((x) => { setBadSum(!x.checksumOk); return x; });
      setPlan(r.plan); setMapping(r.plan.codeMapping); setStep('diff');
    } catch (e) { setErr(errorText(e)); } finally { setBusy(false); }
  };
  const apply = async () => {
    setBusy(true); setErr('');
    try {
      const r = mode === 'project'
        ? await call<{ schemes: number; dictionaries: number }>('POST', `${base(projectId)}/transfer/apply`, { sourceProjectId: srcId, mapping })
        : await call<{ schemes: number; dictionaries: number }>('POST', `${base(projectId)}/packages/import`, { package: pkg, mapping, acceptBadChecksum: badSum });
      setResult(r); setStep('done'); onChanged();
      toast('Перенос выполнен', 'success');
    } catch (e) { setErr(errorText(e)); } finally { setBusy(false); }
  };
  const readFile = async (f: File) => {
    setErr('');
    try { setPkg(JSON.parse(await f.text())); setFileName(f.name); } catch { setErr('Файл не прочитан: нужен JSON-пакет, выгруженный из «Тегирования»'); setPkg(null); }
  };
  const exportPkg = async () => {
    try {
      const p = await call<unknown>('GET', `${base(projectId)}/packages/export`);
      const url = URL.createObjectURL(new Blob([JSON.stringify(p, null, 2)], { type: 'application/json' }));
      const a = document.createElement('a'); a.href = url; a.download = 'tagging-package.json'; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    } catch (e) { toast(errorText(e), 'error'); }
  };

  const unmapped = mapping.filter((m) => !m.to).length;
  const tgtDictItems = (d: string) => (overview.dictionaries.find((x) => x.code === d) ? [] : []);
  void tgtDictItems;

  return (
    <div className="p-4 overflow-auto">
      <div className="flex items-center gap-4 mb-4">
        {(['source', 'diff', 'done'] as Step[]).map((s, i) => <span key={s} className={step === s ? 'font-medium' : 'tg-muted'}>{i + 1}. {s === 'source' ? 'Источник' : s === 'diff' ? 'Разность и карта кодов' : 'Готово'}</span>)}
        <Btn className="ml-auto" tone="ghost" onClick={exportPkg}><Download size={14} />Выгрузить пакет этого проекта</Btn>
      </div>
      {err && <div className="tg-issue" data-sev="error">{err}</div>}

      {step === 'source' && (
        <div className="grid gap-12" style={{ gridTemplateColumns: 'minmax(320px,520px) minmax(0,1fr)' }}>
        <div className="flex flex-col gap-4">
          <Tabs<'project' | 'file'> label="Источник" value={mode} onChange={setMode} tabs={[{ value: 'project', label: 'Другой проект' }, { value: 'file', label: 'Файл пакета' }]} />
          {mode === 'project' ? (
            <Field label="Проект-источник" hint="Переносятся опубликованные версии схем, нужные им справочники и привязки">
              <Select value={srcId} onChange={setSrcId} options={[{ value: '', label: 'Выберите проект…' }, ...projects.map((p) => ({ value: p.id, label: p.name }))]} />
            </Field>
          ) : (
            <Field label="Файл пакета" hint="JSON, выгруженный кнопкой «Пакет» или «Выгрузить пакет»"><input type="file" accept=".json,application/json" className="fx-input !h-auto py-1" onChange={(e) => { const f = e.target.files?.[0]; if (f) void readFile(f); }} />{fileName && <div className="fx-hint">Прочитан: {fileName}</div>}</Field>
          )}
          {mode === 'project' && !projects.length && <div className="tg-muted text-xs">Других доступных проектов нет.</div>}
          <div><Btn tone="primary" onClick={preview} disabled={busy || !canEdit || (mode === 'project' ? !srcId : !pkg)}>Показать разность<ArrowRight size={14} /></Btn></div>
          {!canEdit && <div className="fx-hint">Переносить схемы может обладатель права «Схемы и справочники».</div>}
        </div>
        <div className="max-w-[460px]">
          <div className="tg-h">Как проходит перенос</div>
          {['Берутся опубликованные версии схем источника и справочники, на которые они ссылаются.', 'Схемы и справочники сравниваются с теми, что уже есть в этом проекте: новые, совпадающие и расходящиеся.', 'Коды, которых нет в справочниках проекта, сопоставляются по коду, псевдониму и названию; остальные вы указываете сами.', 'Перенесённое появляется черновиками: опубликовать их и пересчитать теги вы решаете отдельно.'].map((t, i) => <div key={i} className="flex gap-3 min-h-8 py-1 border-b border-[var(--flux-line)]"><span className="tg-mono tg-muted">{i + 1}</span><span>{t}</span></div>)}
        </div>
        </div>
      )}

      {step === 'diff' && plan && (
        <div className="flex flex-col gap-5">
          {badSum && <div className="tg-issue" data-sev="error">Отпечаток пакета не сходится: файл мог быть изменён после выгрузки. Применяйте, только если доверяете источнику.</div>}
          <div>
            <div className="tg-h">Схемы</div>
            <table className="fx-table"><thead><tr><th>Схема</th><th>Источник</th><th>Здесь</th><th>Что будет</th><th>Изменений</th></tr></thead><tbody>
              {plan.schemes.map((s) => (
                <React.Fragment key={s.code}>
                  <tr className="cursor-pointer" onClick={() => setOpen(open === s.code ? '' : s.code)}>
                    <td className="tg-mono">{s.code}</td><td className="tg-mono">{s.sourceVersion}</td><td className="tg-mono">{s.targetVersion || '—'}</td>
                    <td><Status tone={ACTION[s.action].tone}>{ACTION[s.action].label}</Status></td><td className="tabular-nums">{s.diff ? s.diff.changes.length : '—'}</td>
                  </tr>
                  {open === s.code && s.diff && <tr><td colSpan={5}>{s.diff.changes.map((c, i) => <div key={i} className="tg-issue" data-sev={c.breaking ? 'error' : 'warn'}>{c.text}</div>)}</td></tr>}
                </React.Fragment>
              ))}
            </tbody></table>
            <div className="fx-hint mt-1">Новые и расходящиеся схемы появятся в проекте новыми черновиками; существующие версии не затираются.</div>
          </div>
          <div>
            <div className="tg-h">Справочники</div>
            <table className="fx-table"><thead><tr><th>Справочник</th><th>Что будет</th><th>Добавлено</th><th>Удалено</th><th>Переименовано</th></tr></thead><tbody>
              {plan.dictionaries.map((d) => <tr key={d.code}><td className="tg-mono">{d.code}</td><td><Status tone={ACTION[d.action].tone}>{ACTION[d.action].label}</Status></td><td className="tabular-nums">{d.diff?.added.length ?? '—'}</td><td className="tabular-nums">{d.diff?.removed.length ?? '—'}</td><td className="tabular-nums">{d.diff?.renamed.length ?? '—'}</td></tr>)}
            </tbody></table>
          </div>
          <div>
            <div className="tg-h">Карта кодов <span className="fx-head-count">{mapping.length ? `${mapping.length} кодов, без пары: ${unmapped}` : ''}</span></div>
            {!mapping.length && <div className="tg-muted">Справочники совпадают по кодам: сопоставлять нечего.</div>}
            {mapping.length > 0 && (
              <table className="fx-table"><thead><tr><th>Справочник</th><th>Код источника</th><th>Код здесь</th><th>Как найден</th></tr></thead><tbody>
                {mapping.slice(0, 300).map((m, i) => (
                  <tr key={i}><td className="tg-mono">{m.dictionary}</td><td className="tg-mono">{m.from}</td>
                    <td><input className="fx-input tg-mono !h-7 !w-32" value={m.to ?? ''} placeholder="нет пары" onChange={(e) => setMapping(mapping.map((x, j) => (j === i ? { ...x, to: e.target.value || null, how: e.target.value ? x.how : 'none' } : x)))} aria-label={`Код для ${m.from}`} /></td>
                    <td className="text-xs tg-muted">{HOW[m.how]}{m.confidence && m.confidence < 1 ? `, ${Math.round(m.confidence * 100)}%` : ''}</td></tr>
                ))}
              </tbody></table>
            )}
          </div>
          <div className="flex gap-2"><Btn onClick={() => setStep('source')}>Назад</Btn><Btn tone="primary" onClick={apply} disabled={busy || !canEdit || (!plan.schemes.some((s) => s.action !== 'same') && !plan.dictionaries.some((d) => d.action !== 'same'))}>Перенести</Btn></div>
        </div>
      )}

      {step === 'done' && result && (
        <Empty title="Перенос выполнен" text={`Новых черновиков схем: ${result.schemes}, справочников записано: ${result.dictionaries}. Проверьте черновики на вкладке «Схемы» и опубликуйте их.`}><Btn onClick={() => { setStep('source'); setPlan(null); setResult(null); }}>Перенести ещё</Btn></Empty>
      )}
    </div>
  );
}
