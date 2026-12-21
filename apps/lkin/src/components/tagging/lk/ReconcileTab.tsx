/**
 * «Тегирование» → «Сверка» с тегами проектировщика (specs/tagging-design-part2.md, «Пакет импорта»):
 * реестры (поток ревизий одного источника), история пакетов, мастер из 6 шагов, откат по порядку.
 * Зелёным ничего само не становится: зелёные принимаются кнопкой, жёлтые и красные — по одной.
 * Старые пакеты (до ревизий) открываются в том же мастере на шаге «Расхождения» или «Результат».
 */
import React from 'react';
import { Upload } from 'lucide-react';
import { Area, Btn, Dialog, Empty, Field } from '../../ui';
import { useToastStore } from '../../../store/toastStore';
import { useStore } from '../../../store/store';
import { can } from '../../../lib/permissions';
import { call, errorText } from '../../../tagging/api';
import { fileToBase64, fmtDate, lk, type LkState } from './lkApi';
import { STATUS_TITLE, type BatchView } from './registryApi';
import { RegistryWizard } from './RegistryWizard';

export function ReconcileTab({ projectId, state, canEdit, canApply, onChanged, gotoIssue }: { projectId: string; state: LkState; canEdit: boolean; canApply: boolean; onChanged: () => void; gotoIssue?: () => void }) {
  const toast = useToastStore((s) => s.addToast);
  const user = useStore((s) => s.user) as any;
  const me = String(user?.id || '');
  const isAdmin = user?.role === 'ADMIN' || user?.role === 'OWNER';
  const canScheme = can(user as never, 'tagging.scheme');
  const [batches, setBatches] = React.useState<any[]>([]);
  const [waiting, setWaiting] = React.useState<any[]>([]);
  const [registries, setRegistries] = React.useState<any[]>([]);
  const [wizard, setWizard] = React.useState<{ key: number; view: BatchView | null } | null>(null);
  const [rollback, setRollback] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const loadList = React.useCallback(async () => {
    const [r, g] = await Promise.all([call<any>('GET', `${lk(projectId)}/import`), call<any>('GET', `${lk(projectId)}/registries`)]);
    setBatches(r.batches); setWaiting(r.waiting || []); setRegistries(g.registries);
    return r.batches as any[];
  }, [projectId]);
  React.useEffect(() => {
    void loadList().then(async (list) => {
      // Незаконченный пакет того, кто вошёл, открывается сам — пакет можно закрыть и продолжить позже
      const mine = list.find((b) => (b.status === 'planned' || b.status === 'waiting-xml') && (b.holderId || b.createdById) === me);
      if (mine) setWizard({ key: Date.now(), view: await call<BatchView>('GET', `${lk(projectId)}/import/${mine.id}`) });
    }).catch(() => undefined);
  }, [projectId]);
  const act = async (fn: () => Promise<void>) => { setBusy(true); try { await fn(); } catch (e) { toast(errorText(e), 'error'); } finally { setBusy(false); } };
  const openBatch = (id: string) => act(async () => setWizard({ key: Date.now(), view: await call<BatchView>('GET', `${lk(projectId)}/import/${id}`) }));
  const changed = () => { void loadList(); onChanged(); };
  const answersRef = React.useRef<HTMLInputElement>(null);
  // Возврат «Запроса»: строки по скрытому ключу, «согласен» — принятая пара (в тот же пакет или новым пакетом)
  const answers = (f: File) => act(async () => {
    const r = await call<any>('POST', `${lk(projectId)}/import/answers`, { fileName: f.name, contentBase64: await fileToBase64(f) });
    toast(`Ответов: ${r.answered}, согласен — ${r.agreed}${r.unknown ? `, непонятных ответов ${r.unknown}` : ''}`, 'success');
    changed();
    if (r.view) setWizard({ key: Date.now(), view: r.view });
  });

  if (wizard) {
    return (
      <>
        <RegistryWizard key={wizard.key} projectId={projectId} state={state} registries={registries} initial={wizard.view} me={me}
          canEdit={canEdit} canApply={canApply} canScheme={canScheme} isAdmin={isAdmin}
          onClose={() => { setWizard(null); void loadList(); }} onChanged={changed} onRollback={(id) => setRollback(id)} gotoIssue={() => gotoIssue?.()} />
        {rollback && <RollbackDialog projectId={projectId} batchId={rollback} onClose={() => setRollback(null)} onDone={() => { setRollback(null); setWizard(null); changed(); }} />}
      </>
    );
  }
  return (
    <div className="flex flex-col flex-1 min-h-0 overflow-auto">
      <div className="fx-tools px-3 gap-2">
        <Btn tone="primary" disabled={!canEdit || busy} onClick={() => setWizard({ key: Date.now(), view: null })}><Upload className="h-3.5 w-3.5" />Загрузить реестр (Excel или XML)</Btn>
        <input ref={answersRef} type="file" accept=".xlsx" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void answers(f); }} />
        <Btn disabled={!canEdit || busy} onClick={() => answersRef.current?.click()} title="Заполненный проектировщиком «Запрос проектировщику» с колонкой «Ответ»">Загрузить ответы</Btn>
      </div>
      {waiting.filter((w) => w.canMatch).map((w) => (
        <div key={w.batchId} className="tg-issue mx-3 mt-2" data-sev="warning">Есть реестр{w.revision ? ` rev ${w.revision}` : ''} «{w.fileName}», он ждал XML. Сопоставить?
          <Btn size="sm" className="ml-2" onClick={() => void openBatch(w.batchId)}>Открыть</Btn></div>
      ))}
      {registries.length > 0 && (
        <div className="p-3">
          <div className="tg-h">Реестры</div>
          <table className="fx-table w-full"><thead><tr><th>Реестр</th><th>Дисциплина</th><th>Проектировщик</th><th>Применена</th><th>Сейчас</th></tr></thead><tbody>
            {registries.map((r) => (
              <tr key={r.id}>
                <td>{r.name}</td><td>{r.discipline || '—'}</td><td>{r.designer || '—'}</td>
                <td>{r.lastApplied ? `rev ${r.lastApplied.revision || '—'}, ${fmtDate(r.lastApplied.appliedAt)}` : '—'}</td>
                <td>{r.open ? <>импорт{r.open.revision ? ` rev ${r.open.revision}` : ''} ведёт {r.open.holderName} с {fmtDate(r.open.since)} <Btn size="sm" onClick={() => void openBatch(r.open.id)}>Открыть</Btn></> : '—'}</td>
              </tr>
            ))}
          </tbody></table>
        </div>
      )}
      {batches.length === 0 && registries.length === 0 && (
        <div className="p-4"><Empty title="Реестр проектировщика ещё не загружен" text="Реестр — поток ревизий одного проектировщика (rev A, rev B…). LKIN найдёт шапку и столбец тега, сравнит файл с позициями и с прошлой ревизией, предложит пары. Решает человек." /></div>
      )}
      {batches.length > 0 && (
        <div className="p-3">
          <div className="tg-h">Пакеты</div>
          <table className="fx-table w-full"><thead><tr><th>№</th><th>Когда</th><th>Реестр</th><th>Ревизия</th><th>Файл</th><th>Состояние</th><th>Загрузил</th><th>Применил</th><th /></tr></thead><tbody>
            {batches.map((b) => (
              <tr key={b.id}>
                <td className="tabular-nums">{b.no}</td><td>{fmtDate(b.createdAt)}</td><td>{b.registryName || 'без реестра'}</td><td>{b.revision || '—'}{b.scope === 'partial' ? ', частичный' : ''}</td>
                <td className="truncate">{b.fileName}</td><td>{STATUS_TITLE[b.status] || b.status}</td><td>{b.createdByName}</td><td>{b.appliedByName || (b.appliedAt ? '—' : '')}</td>
                <td className="text-right whitespace-nowrap">
                  <Btn size="sm" onClick={() => void openBatch(b.id)}>Открыть</Btn>
                  {b.status === 'applied' && <Btn size="sm" className="ml-1" disabled={!canApply || busy} title={canApply ? '' : 'Нужно право «Миграция тегов»'} onClick={() => setRollback(b.id)}>Откатить</Btn>}
                </td>
              </tr>
            ))}
          </tbody></table>
        </div>
      )}
      {rollback && <RollbackDialog projectId={projectId} batchId={rollback} onClose={() => setRollback(null)} onDone={() => { setRollback(null); changed(); }} />}
    </div>
  );
}

/**
 * Откат — тоже пакет: «было → станет», одна транзакция. Только по порядку, с последнего пакета
 * реестра; комментарий обязателен; позиции, изменённые после применения, — только явным решением;
 * выданные после пакета документы пойдут к переизданию.
 */
function RollbackDialog({ projectId, batchId, onClose, onDone }: { projectId: string; batchId: string; onClose: () => void; onDone: () => void }) {
  const toast = useToastStore((s) => s.addToast);
  const [plan, setPlan] = React.useState<any>(null);
  const [error, setError] = React.useState('');
  const [comment, setComment] = React.useState('');
  const [include, setInclude] = React.useState<Set<string>>(new Set());
  const [confirm, setConfirm] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  React.useEffect(() => { void call<any>('GET', `${lk(projectId)}/import/${batchId}/rollback-plan`).then(setPlan, (e) => setError(errorText(e))); }, [batchId]);
  const run = async () => {
    setBusy(true);
    try {
      const r = await call<any>('POST', `${lk(projectId)}/import/${batchId}/rollback`, { comment, confirm, includeChanged: [...include] });
      toast(`Пакет откачен: снято ${r.removed}, возвращено ${r.restored}${r.voided ? `, кандидатов снято ${r.voided}` : ''}${r.skipped.length ? `, не тронуто изменённых ${r.skipped.length}` : ''}`, 'success');
      onDone();
    } catch (e) { toast(errorText(e), 'error'); } finally { setBusy(false); }
  };
  const issued = plan?.issuedCount > 0;
  return (
    <Dialog title="Откатить пакет" onClose={onClose} width="max-w-2xl" busy={busy}
      footer={<><Btn onClick={onClose}>Отмена</Btn><Btn tone="danger" disabled={busy || !plan || !!plan.later || !comment.trim() || (issued && !confirm)} onClick={run}>Откатить</Btn></>}>
      {error && <div className="tg-issue" data-sev="error">{error}</div>}
      {plan?.later && <div className="tg-issue" data-sev="error">Откат — только по порядку: сначала откатите пакет «{plan.later.fileName}»{plan.later.revision ? ` (rev ${plan.later.revision})` : ''}.</div>}
      {plan && (
        <>
          {plan.legacy && <p className="text-sm tg-muted">Пакет до снимков: вернутся теги, которые он заменил.</p>}
          <table className="fx-table w-full mb-2"><thead><tr><th>Позиция</th><th>Было</th><th>Станет</th><th>Изменена после</th></tr></thead><tbody>
            {plan.rows.map((r: any) => (
              <tr key={r.positionId}>
                <td><span className="tg-mono">{r.code}</span> <span className="text-xs tg-muted">{r.name}</span></td><td className="tg-mono">{r.now || '—'}</td><td className="tg-mono">{r.will || '—'}</td>
                <td>{r.changedAfter ? <label className="text-sm flex gap-1"><input type="checkbox" checked={include.has(r.positionId)} onChange={(e) => { const n = new Set(include); if (e.target.checked) n.add(r.positionId); else n.delete(r.positionId); setInclude(n); }} />откатить и её</label> : ''}</td>
              </tr>
            ))}
          </tbody></table>
          {plan.changedAfter.length > 0 && <p className="text-sm">Позиции, изменённые после применения, откатываются только если отметить их явно.</p>}
          {issued && (
            <div className="tg-issue" data-sev="warning">После пакета выданы документы: {plan.issuedCount}{plan.issuedAfter.length ? ` (с проектными тегами: ${plan.issuedAfter.map((d: any) => `${d.kind}${d.target ? ` → ${d.target}` : ''}`).join(', ')})` : ''}. Они пойдут к переизданию.
              <label className="text-sm flex gap-1 mt-1"><input type="checkbox" checked={confirm} onChange={(e) => setConfirm(e.target.checked)} />Понятно, откатить</label></div>
          )}
          <Field label="Комментарий (обязателен)"><Area value={comment} onChange={(e) => setComment(e.target.value)} rows={2} placeholder="Почему откатываем" /></Field>
        </>
      )}
    </Dialog>
  );
}
