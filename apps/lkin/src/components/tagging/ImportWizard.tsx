/**
 * Ввоз позиций из xlsx/csv: файл → сопоставление колонок → план с отчётом о неразобранных → запись.
 */
import React from 'react';
import { Btn, Dialog, Field, Select, Switch } from '../ui';
import { useToastStore } from '../../store/toastStore';
import { base, call, errorText, type Overview } from '../../tagging/api';
import { guessColumnMapping, parseCsv, type ColumnTarget, type ImportPlan, type SchemeDef } from '../../tagging/engine';

type Step = 'file' | 'map' | 'plan';
const MAX_ROWS = 20000;

export function ImportWizard({ projectId, overview, onClose, onDone }: { projectId: string; overview: Overview; onClose: () => void; onDone: () => void }) {
  const toast = useToastStore((s) => s.addToast);
  const [step, setStep] = React.useState<Step>('file');
  const [rows, setRows] = React.useState<string[][]>([]);
  const [fileName, setFileName] = React.useState('');
  const [objectType, setObjectType] = React.useState(overview.bindings[0]?.objectType || '');
  const [targets, setTargets] = React.useState<ColumnTarget[]>([]);
  const [plan, setPlan] = React.useState<ImportPlan | null>(null);
  const [asEx, setAsEx] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState('');
  const [def, setDef] = React.useState<SchemeDef | null>(null);

  React.useEffect(() => {
    const b = overview.bindings.find((x) => x.objectType === objectType);
    if (!b) { setDef(null); return; }
    call<{ versions: Array<{ definition: SchemeDef; status: string }> }>('GET', `${base(projectId)}/schemes/${b.schemeId}`).then((d) => setDef(d.versions.filter((v) => v.status === 'published').slice(-1)[0]?.definition || d.versions[d.versions.length - 1]?.definition || null)).catch(() => setDef(null));
  }, [objectType, overview.bindings, projectId]);

  const readFile = async (f: File) => {
    setErr(''); setBusy(true);
    try {
      let table: string[][];
      if (/\.(csv|txt)$/i.test(f.name)) table = parseCsv(await f.text());
      else {
        const XLSX = await import('xlsx');
        const wb = XLSX.read(await f.arrayBuffer(), { type: 'array' });
        const ws = wb.Sheets[wb.SheetNames[0]];
        table = (XLSX.utils.sheet_to_json(ws, { header: 1, raw: false, defval: '' }) as unknown[][]).map((r) => r.map((c) => String(c ?? '')));
      }
      table = table.filter((r) => r.some((c) => String(c).trim()));
      if (table.length < 2) throw new Error('В файле нет строк данных');
      if (table.length > MAX_ROWS) throw new Error(`В файле больше ${MAX_ROWS} строк`);
      setRows(table); setFileName(f.name); setStep('map');
    } catch (e) { setErr(errorText(e)); } finally { setBusy(false); }
  };

  React.useEffect(() => {
    if (step === 'map' && def && rows.length) setTargets(guessColumnMapping(rows[0], def).map((g) => g.target));
  }, [step, def, rows]);

  const buildPlan = async () => {
    setBusy(true); setErr('');
    try {
      const r = await call<{ plan: ImportPlan }>('POST', `${base(projectId)}/import/plan`, { rows, mapping: targets.map((t, column) => ({ column, target: t })), objectType, skipHeader: true });
      setPlan(r.plan); setStep('plan');
    } catch (e) { setErr(errorText(e)); } finally { setBusy(false); }
  };
  const commit = async () => {
    if (!plan) return;
    setBusy(true);
    try {
      const r = await call<{ created: number; skipped: number }>('POST', `${base(projectId)}/import/commit`, { rows: plan.rows, objectType, unparsedAsException: asEx });
      toast(`Заведено позиций: ${r.created}${r.skipped ? `, пропущено: ${r.skipped}` : ''}`, 'success');
      onDone();
    } catch (e) { setErr(errorText(e)); } finally { setBusy(false); }
  };

  const targetOptions = (): Array<{ value: string; label: string }> => [
    { value: 'ignore', label: 'Не ввозить' }, { value: 'tag', label: 'Готовый тег' }, { value: 'attr:name', label: 'Наименование' },
    ...(def?.segments.filter((s) => s.kind !== 'fixed').map((s) => ({ value: `segment:${s.key}`, label: `Сегмент: ${s.label}` })) || []),
  ];
  const enc = (t: ColumnTarget) => (t.type === 'segment' || t.type === 'attr' ? `${t.type}:${t.key}` : t.type);
  const dec = (v: string): ColumnTarget => (v === 'tag' ? { type: 'tag' } : v === 'ignore' ? { type: 'ignore' } : { type: v.startsWith('attr') ? 'attr' : 'segment', key: v.split(':')[1] } as ColumnTarget);

  return (
    <Dialog title="Ввоз позиций из файла" width="max-w-3xl" onClose={onClose} busy={busy}
      footer={<>
        <Btn onClick={onClose}>Отмена</Btn>
        {step === 'map' && <><Btn onClick={() => setStep('file')}>Назад</Btn><Btn tone="primary" onClick={buildPlan} disabled={busy || !targets.some((t) => t.type === 'tag' || t.type === 'segment')}>Проверить</Btn></>}
        {step === 'plan' && <><Btn onClick={() => setStep('map')}>Назад</Btn><Btn tone="primary" onClick={commit} disabled={busy || !plan || (plan.counts.create === 0 && !(asEx && plan.unparsable > 0))}>Завести позиций: {plan ? plan.counts.create + (asEx ? plan.rows.filter((r) => r.action === 'error' && !r.parsed && r.tag && !r.dupInFile).length : 0) : 0}</Btn></>}
      </>}>
      <div className="flex flex-col gap-3">
        <div className="tg-muted text-xs">Позиции попадут на стенд проверки; настоящие теги проекта не затрагиваются.</div>
        {err && <div className="tg-issue" data-sev="error">{err}</div>}
        {step === 'file' && (
          <>
            <Field label="Тип объекта" hint="По его схеме разбираются теги из файла"><Select value={objectType} onChange={setObjectType} options={overview.bindings.map((b) => ({ value: b.objectType, label: b.objectType }))} /></Field>
            <Field label="Файл" hint="xlsx или csv; первая строка — заголовки, до 20 000 строк"><input type="file" accept=".xlsx,.xls,.csv,.txt" className="fx-input !h-auto py-1" onChange={(e) => { const f = e.target.files?.[0]; if (f) void readFile(f); }} disabled={!def || busy} /></Field>
            {!def && <div className="tg-issue" data-sev="error">Для типа «{objectType}» нет схемы.</div>}
          </>
        )}
        {step === 'map' && (
          <>
            <div className="tg-muted text-xs">Файл «{fileName}», строк данных: {rows.length - 1}. Укажите, что в каждой колонке.</div>
            <table className="fx-table">
              <thead><tr><th>Колонка файла</th><th>Пример</th><th>Куда</th></tr></thead>
              <tbody>{(rows[0] || []).map((h, i) => (
                <tr key={i}><td>{h || `Колонка ${i + 1}`}</td><td className="tg-mono tg-muted max-w-[200px] truncate">{rows[1]?.[i]}</td>
                  <td><Select value={enc(targets[i] || { type: 'ignore' })} onChange={(v) => setTargets(targets.map((t, j) => (j === i ? dec(v) : t)))} options={targetOptions()} aria-label={`Колонка ${h}`} /></td></tr>
              ))}</tbody>
            </table>
          </>
        )}
        {step === 'plan' && plan && (
          <>
            <div className="flex gap-4 text-sm"><span>Новых: <b className="tg-mono">{plan.counts.create}</b></span><span>Уже на стенде: <b className="tg-mono">{plan.counts.update}</b></span><span>С ошибками: <b className="tg-mono">{plan.counts.error}</b></span><span>Не разобрано: <b className="tg-mono">{plan.unparsable}</b></span></div>
            <label className="inline-flex items-center gap-2 text-sm"><Switch checked={asEx} onChange={setAsEx} label="Неразобранные теги заводить как исключения" />Неразобранные теги завести как исключения (с причиной «ввоз из файла»)</label>
            <div className="max-h-72 overflow-auto border border-[var(--flux-line)] rounded-md">
              <table className="fx-table">
                <thead><tr><th>Строка</th><th>Тег</th><th>Результат</th></tr></thead>
                <tbody>{plan.rows.filter((r) => r.problems.length || r.action !== 'create').slice(0, 200).map((r) => (
                  <tr key={r.line}><td className="tg-mono">{r.line}</td><td className="tg-mono">{r.tag || '—'}</td><td className="text-xs">{r.problems.join('; ') || (r.action === 'update' ? 'Уже есть на стенде' : 'Будет создана')}</td></tr>
                ))}</tbody>
              </table>
              {!plan.rows.some((r) => r.problems.length || r.action !== 'create') && <div className="p-3 tg-muted">Замечаний нет: все теги разобраны.</div>}
            </div>
          </>
        )}
      </div>
    </Dialog>
  );
}
