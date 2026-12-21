/**
 * Мастер импорта реестра проектировщика: 6 шагов, на каждом одна главная кнопка
 * (specs/tagging-design-part2.md, «Мастер импорта»). Пакет можно закрыть на любом шаге и
 * продолжить позже: всё, что после «Сопоставить», хранится на сервере.
 *  1. Файл — реестр, ревизия и «полный / частичный» (подставлены из имени файла) → Дальше
 *  2. Столбцы — угаданные столбцы; для того же реестра шаг пропускается → Дальше
 *  3. Разбор — «разобрано 412 из 420» и причины → Сопоставить
 *  4. Расхождения — решения по строкам, зелёные одной кнопкой → Готово
 *  5. Итог — новые теги, переименования, снятия, документы к переизданию, JSON → Применить
 *  6. Результат — Откатить, Выгрузить вопросы, JSON для Екуба
 */
import React from 'react';
import { Upload } from 'lucide-react';
import { Area, Btn, Field, Input, Select, Seg, Status } from '../../ui';
import { useToastStore } from '../../../store/toastStore';
import { useModalStore } from '../../../store/modalStore';
import { call, errorText } from '../../../tagging/api';
import { reportSaveError, saveBlob } from '../../../lib/saveToWindows';
import { fileToBase64, fmtDate, lk, type LkState } from './lkApi';
import { STATUS_TITLE, STOP_TITLE, XLSX_TYPE, b64ToBlob, type BatchView } from './registryApi';
import { RegistryDiffTable } from './RegistryDiffTable';

const STEPS = ['Файл', 'Столбцы', 'Разбор', 'Расхождения', 'Итог', 'Результат'];

export interface WizardProps {
  projectId: string; state: LkState; registries: any[]; initial: BatchView | null; me: string;
  canEdit: boolean; canApply: boolean; canScheme: boolean; isAdmin: boolean;
  onClose: () => void; onChanged: () => void; onRollback: (batchId: string) => void; gotoIssue: () => void;
}

export function RegistryWizard(p: WizardProps) {
  const toast = useToastStore((s) => s.addToast);
  const [step, setStep] = React.useState(() => (p.initial ? (p.initial.batch.status === 'planned' || p.initial.batch.status === 'waiting-xml' ? 4 : 6) : 1));
  const [busy, setBusy] = React.useState(false);
  const [file, setFile] = React.useState<{ name: string; b64: string } | null>(null);
  const [registryId, setRegistryId] = React.useState<string>(p.registries[0]?.id || '');
  const [newReg, setNewReg] = React.useState({ name: '', designer: '', discipline: 'ОВ' });
  const [revision, setRevision] = React.useState('');
  const [scope, setScope] = React.useState<'full' | 'partial'>('full');
  const [units, setUnits] = React.useState<number[]>([]);
  const [preview, setPreview] = React.useState<any>(null);
  const [columns, setColumns] = React.useState<any[]>([]);
  const [view, setView] = React.useState<BatchView | null>(p.initial);
  const [summary, setSummary] = React.useState<any>(null);
  const [comment, setComment] = React.useState('');
  const [stopComment, setStopComment] = React.useState('');
  const [conflicts, setConflicts] = React.useState<any[]>([]);
  const [result, setResult] = React.useState<any>(null);
  const fileRef = React.useRef<HTMLInputElement>(null);
  const act = async (fn: () => Promise<void>) => { setBusy(true); try { await fn(); } catch (e) { toast(errorText(e), 'error'); } finally { setBusy(false); } };
  const reload = async (id = view?.batch.id) => { if (id) setView(await call<BatchView>('GET', `${lk(p.projectId)}/import/${id}`)); };
  const batch = view?.batch;
  const open = !!batch && (batch.status === 'planned' || batch.status === 'waiting-xml');
  const holder = !batch?.lock || !batch.lock.holderId || batch.lock.holderId === p.me;
  const editable = open && holder && p.canEdit && batch?.status === 'planned' && !batch.summary?.stop;
  const unitList = p.state.positions.filter((x) => x.level === 'unit' && x.status !== 'void');

  // ── 1. Файл ──
  const pickFile = (f: File) => act(async () => {
    const b64 = await fileToBase64(f);
    setFile({ name: f.name, b64 });
    const r = await call<any>('POST', `${lk(p.projectId)}/import/preview`, { fileName: f.name, contentBase64: b64, registryId: registryId && registryId !== 'new' ? registryId : undefined });
    setPreview(r); setColumns(r.columns); setRevision(r.revision); setScope(r.scope);
  });
  const ensureRegistry = async (): Promise<string> => {
    if (registryId && registryId !== 'new') return registryId;
    const r = await call<any>('POST', `${lk(p.projectId)}/registries`, newReg);
    setRegistryId(r.registry.id); p.onChanged();
    return r.registry.id;
  };
  const step1 = () => act(async () => {
    const rid = await ensureRegistry();
    if (!file) throw new Error('Выберите файл реестра');
    // Для того же реестра шаг «Столбцы» пропускается, если шапка та же
    const r = await call<any>('POST', `${lk(p.projectId)}/import/preview`, { fileName: file.name, contentBase64: file.b64, registryId: rid });
    setPreview(r); setColumns(r.columns);
    setStep(r.sameColumns ? 3 : 2);
  });
  const step2 = () => act(async () => {
    const r = await call<any>('POST', `${lk(p.projectId)}/import/preview`, { fileName: file!.name, contentBase64: file!.b64, registryId, columns });
    setPreview(r); setStep(3);
  });
  const plan = (extra: any = {}) => act(async () => {
    try {
      const r = await call<BatchView>('POST', `${lk(p.projectId)}/import/plan`, { fileName: file!.name, contentBase64: file!.b64, registryId, columns, revision, scope, scopeUnits: scope === 'partial' ? units : [], ...extra });
      setView(r); setStep(4); p.onChanged();
      if (r.batch.summary.alreadyApplied) toast(`Этот файл уже применён в пакете №${r.batch.summary.alreadyApplied.no}`, 'info');
    } catch (e: any) {
      if (e?.status === 409 && e?.body?.code === 'REVISION_OLDER' && e.body.rollbackChain?.length) {
        if (await useModalStore.getState().openConfirm('Ревизия старше применённой', e.message, { confirmLabel: 'Откатить до неё', tone: 'danger' })) p.onRollback(e.body.rollbackChain[0].id);
        return;
      }
      throw e;
    }
  });

  // ── 4. Расхождения ──
  const decide = (body: any) => act(async () => {
    try { setView(await call<BatchView>('POST', `${lk(p.projectId)}/import/${batch!.id}/decide`, body)); } catch (e: any) {
      if (e?.status !== 422 || !/с комментарием/.test(String(e?.message || '')) || body?.rows?.length !== 1) throw e;
      const reason = await useModalStore.getState().openPrompt('Комментарий к решению', `${e.message}. Что проверено?`);
      if (!reason || !reason.trim()) return;
      setView(await call<BatchView>('POST', `${lk(p.projectId)}/import/${batch!.id}/decide`, { rows: [{ ...body.rows[0], reason: reason.trim() }] }));
    }
  });
  const toSummary = () => act(async () => { setSummary(await call<any>('GET', `${lk(p.projectId)}/import/${batch!.id}/preview-apply`)); setStep(5); });

  // ── 5. Итог → применить ──
  const apply = () => act(async () => {
    try {
      const r = await call<any>('POST', `${lk(p.projectId)}/import/${batch!.id}/apply`, { comment });
      setResult(r); setConflicts([]); await reload(); setStep(6); p.onChanged();
      toast(`Применено: пар ${r.applied}${r.withdrawn ? `, снято ${r.withdrawn}` : ''}${r.created ? `, кандидатов ${r.created}` : ''}`, 'success');
    } catch (e: any) {
      if (e?.body?.code === 'BULK_CONFLICT') { setConflicts(e.body.conflicts || []); toast(e.message, 'error'); return; }
      throw e;
    }
  });
  const recalc = () => act(async () => { setView(await call<BatchView>('POST', `${lk(p.projectId)}/import/${batch!.id}/recalc`, {})); setConflicts([]); setStep(4); });
  const questions = () => act(async () => {
    const r = await call<any>('POST', `${lk(p.projectId)}/import/${batch!.id}/questions`, {});
    reportSaveError(await saveBlob(r.fileName, b64ToBlob(r.contentBase64, XLSX_TYPE), { title: 'Запрос проектировщику' }));
    toast(`«Запрос» выгружен: вопросов ${r.questions}, позиций без проектного тега ${r.untagged}. Выдача записана, внутренние теги заморожены`, 'success');
    await reload(); p.onChanged();
  });
  const cancel = () => act(async () => { await call('POST', `${lk(p.projectId)}/import/${batch!.id}/cancel`, {}); p.onChanged(); p.onClose(); });
  const takeover = (release = false) => act(async () => { setView(await call<BatchView>('POST', `${lk(p.projectId)}/import/${batch!.id}/takeover`, { release })); });
  const cont = () => act(async () => { setView(await call<BatchView>('POST', `${lk(p.projectId)}/import/${batch!.id}/continue`, { comment: stopComment })); setStopComment(''); });
  const newMask = () => act(async () => {
    const note = await useModalStore.getState().openPrompt('Новая версия маски', 'Маска заведётся по тегам этого файла. Старые проектные теги станут «заменён» с псевдонимами, не «снят». Все пары — жёлтые.', 'Что поменялось');
    if (note === null) return;
    const r = await call<any>('POST', `${lk(p.projectId)}/masks`, { batchId: batch!.id, note });
    toast(`Маска проекта: версия ${r.mask.version}`, 'success');
    if (r.view) setView(r.view); else await reload();
  });
  const rematch = (maskChanged = false) => act(async () => { setView(await call<BatchView>('POST', `${lk(p.projectId)}/import/${batch!.id}/rematch`, { maskChanged })); });

  const stop = batch?.summary?.stop;
  return (
    <div className="flex flex-col flex-1 min-h-0">
      <div className="fx-tools px-3 gap-2">
        <ol className="flex gap-1 text-sm" aria-label="Шаги мастера">
          {STEPS.map((s, i) => <li key={s}><Status tone={step === i + 1 ? 'sky' : step > i + 1 ? 'emerald' : 'slate'}>{i + 1}. {s}</Status></li>)}
        </ol>
        {batch && <span className="text-sm tg-muted truncate">Пакет №{batch.no} · {batch.registry?.name || 'без реестра'}{batch.revision ? ` · rev ${batch.revision}` : ''} · {batch.scope === 'partial' ? 'частичный' : batch.scope === 'full' ? 'полный' : ''} · {STATUS_TITLE[batch.status] || batch.status}</span>}
        <div className="ml-auto flex gap-1">
          {open && holder && <Btn size="sm" disabled={busy} onClick={cancel}>Отменить пакет</Btn>}
          <Btn size="sm" onClick={p.onClose} title="Пакет сохранится: продолжить можно позже">Закрыть</Btn>
        </div>
      </div>

      {batch?.lock && !holder && (
        <div className="tg-issue m-3" data-sev="warning">
          Импорт{batch.revision ? ` rev ${batch.revision}` : ''} ведёт {batch.lock.holderName || 'другой инженер'} с {fmtDate(batch.lock.since)}: можно только смотреть.
          {(batch.lock.stale || p.isAdmin) && <Btn size="sm" className="ml-2" disabled={busy || !p.canEdit} onClick={() => void takeover(false)}>Продолжить за него</Btn>}
          {p.isAdmin && !batch.lock.stale && <Btn size="sm" className="ml-2" disabled={busy} onClick={() => void takeover(true)}>Снять блокировку</Btn>}
        </div>
      )}

      {step === 1 && (
        <div className="p-4 max-w-2xl space-y-3">
          <Field label="Реестр (поток ревизий одного проектировщика и дисциплины)">
            <Select value={registryId} onChange={setRegistryId} options={[...p.registries.map((r) => ({ value: r.id, label: `${r.name}${r.lastApplied ? ` — применена rev ${r.lastApplied.revision || '—'}` : ''}${r.open ? ` · идёт пакет, ведёт ${r.open.holderName}` : ''}` })), { value: 'new', label: 'Новый реестр…' }]} />
          </Field>
          {(registryId === 'new' || !p.registries.length) && (
            <div className="grid grid-cols-3 gap-2">
              <Field label="Название"><Input value={newReg.name} onChange={(e) => setNewReg({ ...newReg, name: e.target.value })} placeholder="Реестр ОВ, Атомпроект" /></Field>
              <Field label="Проектировщик"><Input value={newReg.designer} onChange={(e) => setNewReg({ ...newReg, designer: e.target.value })} /></Field>
              <Field label="Дисциплина"><Select value={newReg.discipline} onChange={(v) => setNewReg({ ...newReg, discipline: v })} options={['ОВ', 'КИП', 'Электрика', 'Другое'].map((x) => ({ value: x, label: x }))} /></Field>
            </div>
          )}
          <input ref={fileRef} type="file" accept=".xlsx,.xlsm,.xls,.xml" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void pickFile(f); }} />
          <div className="border border-dashed border-[var(--flux-line)] rounded p-4 text-sm text-center" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); const f = e.dataTransfer.files?.[0]; if (f) void pickFile(f); }}>
            {file ? <>Файл: <b>{file.name}</b></> : 'Перетащите сюда Excel или XML от проектировщика'}
            <Btn size="sm" className="ml-2" disabled={busy} onClick={() => fileRef.current?.click()}><Upload className="h-3.5 w-3.5" />Выбрать файл</Btn>
          </div>
          {file && (
            <div className="grid grid-cols-2 gap-2">
              <Field label="Ревизия" hint="Подставлена из имени файла, можно поправить"><Input value={revision} onChange={(e) => setRevision(e.target.value.toUpperCase())} placeholder="A" /></Field>
              <Field label="Что прислали"><Seg<'full' | 'partial'> label="Объём" value={scope} onChange={setScope} options={[{ value: 'full', label: 'Полный реестр' }, { value: 'partial', label: 'Частичный', hint: 'Снятие считается только внутри объёма' }]} /></Field>
              {scope === 'partial' && (
                <Field label="Объём частичной присылки (пусто — установки из файла)" className="col-span-2">
                  <div className="flex flex-wrap gap-2">{unitList.map((u) => <label key={u.id} className="text-sm flex gap-1"><input type="checkbox" checked={units.includes(u.unitNo)} onChange={(e) => setUnits(e.target.checked ? [...units, u.unitNo] : units.filter((n) => n !== u.unitNo))} />{u.code} {u.name}</label>)}</div>
                </Field>
              )}
            </div>
          )}
          <Btn tone="primary" disabled={busy || !file || !p.canEdit || (registryId === 'new' && !newReg.name.trim())} onClick={step1}>Дальше</Btn>
        </div>
      )}

      {step === 2 && preview && (
        <div className="p-4 space-y-3 overflow-auto">
          <p className="text-sm">Лист «{preview.sheet}», шапка — {preview.headerRows} строк. Проверьте, что LKIN понял столбцы.</p>
          <table className="fx-table"><thead><tr><th>Столбец файла</th><th>Что в нём</th></tr></thead><tbody>
            {columns.map((c, i) => <tr key={i}><td>{c.header || `Столбец ${i + 1}`}</td><td><Select value={c.field} onChange={(v) => setColumns(columns.map((x, j) => (j === i ? { ...x, field: v } : x)))} options={preview.fields} /></td></tr>)}
          </tbody></table>
          <div className="flex gap-2"><Btn onClick={() => setStep(1)}>Назад</Btn><Btn tone="primary" disabled={busy || !columns.some((c) => c.field === 'tag')} onClick={step2}>Дальше</Btn></div>
        </div>
      )}

      {step === 3 && preview && (
        <div className="p-4 space-y-3 overflow-auto">
          <p className="text-lg">Разобрано <b>{preview.parsed}</b> из {preview.rows}</p>
          {preview.mask && <p className="text-sm">По маске проекта (версия {preview.mask.version}): {Math.round(preview.mask.share * 100)} % строк{preview.mask.share < 0.8 ? ' — меньше 80 %: после «Сопоставить» LKIN спросит, не тот ли проект или не сменилась ли маска' : ''}.</p>}
          {!preview.mask && <p className="text-sm tg-muted">Маски проектных тегов ещё нет: её заведёт этот реестр.</p>}
          {preview.twins > 0 && <p className="text-sm">Похожих на тег с кириллицей: {preview.twins} — будут жёлтыми с подсказкой «похоже на…».</p>}
          {preview.reasons.length > 0 && <ul className="text-sm list-disc ml-5">{preview.reasons.map((r: any) => <li key={r.text}>{r.text}: {r.count}</li>)}</ul>}
          {preview.problems.length > 0 && <details className="text-sm"><summary>Строки, которые не идут в сопоставление ({preview.problems.length})</summary><ul>{preview.problems.slice(0, 100).map((x: any) => <li key={x.rowNo}>Строка {x.rowNo}: <span className="tg-mono">{x.tag || '—'}</span> — {x.note}</li>)}</ul></details>}
          <div className="flex gap-2"><Btn onClick={() => setStep(preview.sameColumns ? 1 : 2)}>Назад</Btn><Btn tone="primary" disabled={busy} onClick={() => void plan()}>Сопоставить</Btn></div>
        </div>
      )}

      {step === 4 && view && (
        <div className="flex flex-col flex-1 min-h-0">
          {stop && (
            <div className="tg-issue m-3" data-sev="error">
              <b>{STOP_TITLE[stop.kind] || 'Стоп'}.</b> {stop.text}
              {stop.kind === 'mask' ? (
                <div className="mt-2 flex gap-2 flex-wrap">
                  <Btn size="sm" disabled={busy || !holder} onClick={cancel}>Не тот проект — отменить пакет</Btn>
                  {p.canScheme ? <Btn size="sm" disabled={busy} onClick={newMask}>Сменилась маска — завести новую версию</Btn> : <span className="text-sm">Новую версию маски заводит тот, у кого право «Схемы и справочники».</span>}
                  {holder && <Btn size="sm" disabled={busy} onClick={() => void rematch(true)} title="Если новую версию маски уже завели">Разобрать заново</Btn>}
                </div>
              ) : holder && (
                <div className="mt-2 flex gap-2 items-end"><Area value={stopComment} onChange={(e) => setStopComment(e.target.value)} rows={2} placeholder="Почему продолжаем" /><Btn size="sm" disabled={busy || !stopComment.trim()} onClick={cont}>Продолжить с комментарием</Btn><Btn size="sm" disabled={busy} onClick={cancel}>Отменить пакет</Btn></div>
              )}
            </div>
          )}
          {batch?.status === 'waiting-xml' && (
            <div className="tg-issue m-3" data-sev="warning">Пакет ждёт XML: строки разобраны и сохранены, но позиций в проекте ещё нет. Загрузите XML ВЕРОСА в «Оборудовании», присвойте теги и нажмите «Сопоставить».
              <Btn size="sm" className="ml-2" disabled={busy || !holder || !p.state.positions.length} onClick={() => void rematch(false)}>Сопоставить</Btn></div>
          )}
          {batch?.summary?.maskChanged && <div className="tg-issue mx-3 mt-2" data-sev="warning">Маска проекта сменилась: автоподтверждения нет, все пары жёлтые. Старые проектные теги станут «заменён» с псевдонимами.</div>}
          <RegistryDiffTable projectId={p.projectId} state={p.state} view={view} editable={!!editable} me={p.me} decide={decide} />
          <div className="px-3 py-2 flex gap-2 border-t border-[var(--flux-line)]">
            {editable && <Btn size="sm" disabled={busy} onClick={() => void decide({ acceptGreen: true })} title="Кроме позиций АЭС и подсказок «похоже на»">Принять все зелёные</Btn>}
            {open && <Btn size="sm" disabled={busy || !holder || !p.canEdit} onClick={questions} title="Вопросы и позиции без проектного тега в Excel. Это выдача: внутренние теги в ней замораживаются">Выгрузить вопросы</Btn>}
            <Btn tone="primary" size="sm" className="ml-auto" disabled={busy || !open || batch?.status !== 'planned' || !!stop} onClick={toSummary}>Готово</Btn>
          </div>
        </div>
      )}

      {step === 5 && summary && batch && (
        <div className="p-4 space-y-3 overflow-auto max-w-3xl">
          <table className="fx-table"><tbody>
            <tr><td>Новые проектные теги</td><td className="tabular-nums">{summary.counts.fresh}</td></tr>
            <tr><td>Переименования (прежний тег станет псевдонимом)</td><td className="tabular-nums">{summary.counts.renamed}</td></tr>
            <tr><td>Переносы и обмены</td><td className="tabular-nums">{summary.counts.moved}</td></tr>
            <tr><td>Снять в реестре / оставить до ответа</td><td className="tabular-nums">{summary.counts.withdrawn} / {summary.counts.kept}</td></tr>
            <tr><td>Кандидаты «по реестру»</td><td className="tabular-nums">{summary.counts.created}</td></tr>
            <tr><td>Вопросы проектировщику / вне поставки</td><td className="tabular-nums">{summary.counts.questions} / {summary.counts.foreign}</td></tr>
            <tr><td>Осталось решить (не применятся)</td><td className="tabular-nums">{summary.counts.remaining}</td></tr>
          </tbody></table>
          {summary.draftsGettingTag.length > 0 && <p className="text-sm">{summary.draftsGettingTag.length} позиций-черновиков получат проектный тег: статус пакет не меняет — утвердите их во вкладке «Установки».</p>}
          {summary.reissue.length > 0 && <p className="text-sm">Документы к переизданию: {summary.reissue.map((d: any) => `${d.kind}${d.target ? ` → ${d.target}` : ''} от ${fmtDate(d.createdAt)}`).join('; ')}.</p>}
          {summary.staleJson.length > 0 && <p className="text-sm">JSON для Екуба устареет у установок: {summary.staleJson.join(', ')}. {summary.rebuildWarning}</p>}
          {summary.nuclear > 0 && <p className="text-sm">Пар АЭС: {summary.nuclear}. В проекте АЭС пакет применяет не тот, кто их подтверждал.</p>}
          {conflicts.length > 0 && <div className="tg-issue" data-sev="error">После расчёта изменились позиции: {conflicts.map((c) => c.code).join(', ')}. <Btn size="sm" disabled={busy} onClick={recalc}>Пересчитать</Btn></div>}
          <Field label="Комментарий к пакету"><Area value={comment} onChange={(e) => setComment(e.target.value)} rows={3} /></Field>
          <div className="flex gap-2"><Btn onClick={() => setStep(4)}>Назад</Btn><Btn tone="primary" disabled={busy || !p.canApply} title={p.canApply ? '' : 'Нужно право «Миграция тегов»'} onClick={apply}>Применить</Btn></div>
        </div>
      )}

      {step === 6 && batch && (
        <div className="p-4 space-y-3 max-w-3xl">
          <p>Пакет №{batch.no} — {STATUS_TITLE[batch.status] || batch.status}{batch.appliedAt ? `, ${fmtDate(batch.appliedAt)}${batch.appliedByName ? ` (${batch.appliedByName})` : ''}` : ''}.{batch.rolledBackAt ? ` Откачен ${fmtDate(batch.rolledBackAt)} (${batch.rolledBackByName}): ${batch.rollbackComment}` : ''}</p>
          {result && <p className="text-sm">Пар {result.applied}, снято {result.withdrawn}, кандидатов {result.created}{result.disputed ? `, спорных ${result.disputed}` : ''}.</p>}
          {batch.comment && <p className="text-sm whitespace-pre-line tg-muted">{batch.comment}</p>}
          <div className="flex gap-2">
            {batch.status === 'applied' && <Btn disabled={!p.canApply} onClick={() => p.onRollback(batch.id)}>Откатить</Btn>}
            {view?.rows.some((r) => r.decision === 'question') && <Btn disabled={busy || !p.canEdit} onClick={questions}>Выгрузить вопросы</Btn>}
            <Btn onClick={p.gotoIssue}>JSON для Екуба</Btn>
            <Btn onClick={() => setStep(4)}>Строки пакета</Btn>
          </div>
        </div>
      )}
    </div>
  );
}
