/**
 * «Тегирование» → «Установки» (макет Tagging.dc.html, «Установки › U001»): слева установки
 * и оборудование без тегов, в середине дерево позиций по ходу воздуха, справа выбранная
 * позиция с переходом в «Оборудование» и историей.
 */
import React from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, Copy, Plus } from 'lucide-react';
import { Btn, Dialog, Empty, Field, Input, Select, Status } from '../../ui';
import { useToastStore } from '../../../store/toastStore';
import { useModalStore } from '../../../store/modalStore';
import { call, errorText } from '../../../tagging/api';
import { LEVEL_TITLE, NUCLEAR_ATTRS, RULE_TITLE, nuclearAttrOf, type CheckIssue, type PositionLike } from '../../../tagging/internal';
import { equipmentHrefOf, TAG_JUMP_TEXT } from '../TagJumpStrip';
import { ApproveDialog } from './ApproveDialog';
import { KipProposals } from './KipProposals';
import { ProjectTagOrigin } from './ProjectTagOrigin';
import { fmtDate, lk, SOURCE_TITLE, statusView, type LkPosition, type LkState } from './lkApi';

export function UnitsTab({ projectId, state, canEdit, onChanged, focusId, focusNonce = 0 }: { projectId: string; state: LkState; canEdit: boolean; onChanged: () => void; focusId?: string; focusNonce?: number }) {
  const toast = useToastStore((s) => s.addToast);
  const navigate = useNavigate();
  const units = state.positions.filter((p) => p.level === 'unit' && p.status !== 'void').sort((a, b) => a.unitNo - b.unitNo);
  const [unitId, setUnitId] = React.useState(units[0]?.id || '');
  const [selId, setSelId] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [approval, setApproval] = React.useState<{ ids: string[]; needAck: CheckIssue[]; blocked: any[] } | null>(null);
  const [manual, setManual] = React.useState(false);
  const [history, setHistory] = React.useState<any[] | null>(null);
  React.useEffect(() => {
    if (!focusId) return;
    const p = state.positions.find((x) => x.id === focusId);
    if (!p) return;
    const u = units.find((x) => x.unitNo === p.unitNo);
    if (u) setUnitId(u.id);
    setSelId(p.id);
  }, [focusId, focusNonce]);
  React.useEffect(() => { if (!units.some((u) => u.id === unitId) && units[0]) setUnitId(units[0].id); }, [units.length]);

  const unit = units.find((u) => u.id === unitId) || null;
  const rows = unit ? orderTree(state.positions.filter((p) => p.unitNo === unit.unitNo)) : [];
  const sel = state.positions.find((p) => p.id === selId) || null;
  const issuesOf = (id: string) => state.issues.filter((i) => i.positionId === id);
  const untagged = state.systems.filter((s) => !s.unit);

  React.useEffect(() => {
    let off = false;
    setHistory(null);
    if (!sel) return;
    call<{ history: any[] }>('GET', `${lk(projectId)}/positions/${sel.id}/history`).then((r) => { if (!off) setHistory(r.history); }).catch(() => { if (!off) setHistory([]); });
    return () => { off = true; };
  }, [sel?.id, sel?.rev]);

  const act = async (fn: () => Promise<void>) => { setBusy(true); try { await fn(); } catch (e) { toast(errorText(e), 'error'); } finally { setBusy(false); } };
  const assign = (systemId: string) => act(async () => {
    const r = await call<any>('POST', `${lk(projectId)}/assign`, { systemId });
    toast(r.created.length ? `Черновые теги: ${r.created.length}${r.unknown.length ? `, без кода: ${r.unknown.length}` : ''}` : 'Новых позиций нет: всё уже с тегами', r.unknown.length ? 'info' : 'success');
    if (r.unit?.id) setUnitId(r.unit.id);
    onChanged();
  });
  const approve = (ids: string[], acks: any[] = []) => act(async () => {
    const r = await call<any>('POST', `${lk(projectId)}/approve`, { ids, acks });
    if (r.approved.length) toast(`Утверждено: ${r.approved.length}`, 'success');
    if (r.needAck.length || r.blocked.length) setApproval({ ids, needAck: r.needAck, blocked: r.blocked }); else setApproval(null);
    onChanged();
  });
  const unapprove = (p: LkPosition) => act(async () => {
    const reason = await useModalStore.getState().openPrompt('Снять утверждение', `Тег ${p.fullCode} снова станет черновиком. Почему?`);
    if (reason === null) return;
    const r = await call<any>('POST', `${lk(projectId)}/unapprove`, { ids: [p.id], reason });
    toast(r.done.length ? 'Снова черновик' : 'Выданный тег снять с утверждения нельзя: только заменить', r.done.length ? 'success' : 'error');
    onChanged();
  });
  const remove = (p: LkPosition) => act(async () => {
    const frozen = p.frozen || !!p.approvedAt;
    const reason = frozen
      ? await useModalStore.getState().openPrompt('Снять позицию', `Тег ${p.fullCode} утверждён или выдан: позиция получит статус «снята», номер останется занятым. Укажите причину.`)
      : ((await useModalStore.getState().openConfirm('Удалить черновик', `Черновой тег ${p.fullCode} и его дочерние черновики будут удалены.`, { confirmLabel: 'Удалить', tone: 'danger' })) ? '' : null);
    if (reason === null) return;
    const r = await call<any>('DELETE', `${lk(projectId)}/positions/${p.id}?reason=${encodeURIComponent(reason)}`);
    toast(r.voided ? `Снято: ${r.voided}` : `Удалено: ${r.deleted}`, 'success');
    setSelId('');
    onChanged();
  });
  const compact = () => act(async () => {
    if (!unit) return;
    const plan = await call<any>('POST', `${lk(projectId)}/compact`, { unitNo: unit.unitNo });
    if (!plan.changes.length) { toast('Уплотнять нечего: черновики стоят по порядку', 'info'); return; }
    const ok = await useModalStore.getState().openConfirm('Перенумеровать по ходу воздуха', plan.changes.map((c: any) => `${c.from} → ${c.to}`).join('\n'), { confirmLabel: 'Перенумеровать' });
    if (!ok) return;
    await call('POST', `${lk(projectId)}/compact`, { unitNo: unit.unitNo, apply: true });
    toast(`Перенумеровано: ${plan.changes.length}`, 'success');
    onChanged();
  });
  const saveAttrs = (p: LkPosition, attrs: Record<string, string>) => act(async () => {
    await call('PATCH', `${lk(projectId)}/positions/${p.id}`, { attrs, rev: p.rev });
    onChanged();
  });
  const copy = (text: string) => { void navigator.clipboard?.writeText(text).then(() => toast(`Скопировано: ${text}`, 'success')).catch(() => undefined); };

  const drafts = rows.map((r) => r.p).filter((r) => !r.approvedAt && r.status !== 'void');
  return (
    <div className="tg-split" style={{ gridTemplateColumns: '220px minmax(0,1fr) 300px' }}>
      <aside className="fx-side">
        <div className="fx-gh">Установки</div>
        {units.map((u) => {
          const n = state.positions.filter((p) => p.unitNo === u.unitNo && p.status !== 'void' && !p.approvedAt).length;
          return (
            <button key={u.id} type="button" className="fx-li w-full text-left" aria-current={u.id === unitId ? 'true' : undefined} onClick={() => { setUnitId(u.id); setSelId(''); }}>
              <span className="tg-mono">{u.code}</span>
              <span className="truncate tg-muted ml-2">{u.name}</span>
              {n > 0 && <span className="fx-n ml-auto" title="Черновиков">{n}</span>}
            </button>
          );
        })}
        {untagged.length > 0 && <>
          <div className="fx-gh mt-3">Оборудование без тегов</div>
          {untagged.map((s) => (
            <div key={s.id} className="flex items-center gap-1 py-1">
              <span className="truncate text-xs flex-1" title={s.name}>{s.name}</span>
              <Btn size="sm" disabled={!canEdit || busy} onClick={() => assign(s.id)} title="Выдать номер установки и черновые теги позициям">Присвоить теги</Btn>
            </div>
          ))}
        </>}
        <div className="mt-3"><Btn size="sm" disabled={!canEdit} onClick={() => setManual(true)}><Plus className="h-3.5 w-3.5" />Позиция вручную</Btn></div>
      </aside>
      <main className="tg-main flex flex-col">
        {!unit ? (
          <div className="p-4"><Empty title="Тегов пока нет" text="Слева — установки из раздела «Оборудование». Нажмите «Присвоить теги»: LKIN выдаст номер установки и черновые теги позициям по ходу воздуха." /></div>
        ) : <>
          <div className="flex items-center gap-2 px-3 h-10 border-b border-[var(--flux-line)]">
            <span className="font-semibold tg-mono">{unit.fullCode}</span><span className="tg-muted truncate">· {unit.name}</span>
            <div className="ml-auto flex gap-1">
              {unit.systemId && <Btn size="sm" tone="ghost" onClick={() => navigate(`/equipment?system=${encodeURIComponent(unit.systemId!)}`)}>Открыть в «Оборудовании»</Btn>}
              <Btn size="sm" disabled={!canEdit || busy} onClick={compact} title="Только черновики: выданные и утверждённые номера на месте">Уплотнить</Btn>
              <Btn size="sm" tone="primary" disabled={!canEdit || busy || !drafts.length} onClick={() => approve(drafts.map((d) => d.id))}>Утвердить к выдаче</Btn>
            </div>
          </div>
          {drafts.length > 0 && <p className="fx-note fx-note-warn mx-3 mt-2 text-xs">Черновик. Теги созданы и добавлены в проект, но не утверждены к выдаче: {drafts.length}. Номера ещё могут измениться.</p>}
          <KipProposals projectId={projectId} unitId={unit.id} version={rows.reduce((n, r) => n + r.p.rev, rows.length)} canEdit={canEdit} onChanged={onChanged} />
          <div className="overflow-auto flex-1">
            <table className="fx-table w-full">
              <thead><tr><th>Тег</th><th>Позиция</th><th>Тег проекта</th><th>Состояние</th></tr></thead>
              <tbody>
                {rows.map(({ p, depth }) => {
                  const st = statusView(p);
                  const iss = issuesOf(p.id);
                  const err = iss.some((i) => i.severity === 'error');
                  const warn = iss.some((i) => i.severity === 'warning' && !i.acknowledged);
                  return (
                    <tr key={p.id} aria-selected={p.id === selId} onClick={() => setSelId(p.id)} className="cursor-pointer" style={p.status === 'void' ? { opacity: 0.55 } : undefined}>
                      <td><span className="tg-mono" style={{ paddingLeft: depth * 16 }}>{p.code}</span></td>
                      <td className="truncate max-w-[260px]">{p.name || <span className="tg-faint">—</span>}</td>
                      <td>{p.projectTag ? <span className="tg-mono">{p.projectTag}</span> : <span className="tg-faint">—</span>}</td>
                      <td><span className="inline-flex items-center gap-2"><Status tone={st.tone}>{st.label}</Status>{err && <span className="tg-dot" data-k="bad" title="Есть ошибки" />}{!err && warn && <span className="tg-dot" data-k="warn" title="Есть предупреждения" />}</span></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>}
      </main>
      <aside className="tg-panel">
        {!sel ? <div className="tg-pad tg-muted text-sm">Выберите позицию: здесь будут её тег, откуда она, состояние и переход к оборудованию.</div> : (
          <div className="tg-pad space-y-3 text-sm">
            <div>
              <div className="flex items-center gap-2"><span className="font-semibold tg-mono">{sel.fullCode}</span><button type="button" className="fx-ibtn" aria-label="Копировать полный тег" title="Копировать полный тег" onClick={() => copy(sel.fullCode)}><Copy className="h-3.5 w-3.5" /></button></div>
              <div className="tg-muted">{sel.name || '—'}</div>
            </div>
            <dl className="grid grid-cols-[110px_1fr] gap-y-1 text-xs">
              <dt className="tg-muted">Откуда</dt><dd>{SOURCE_TITLE[sel.source] || sel.source}</dd>
              <dt className="tg-muted">Уровень</dt><dd>{LEVEL_TITLE[sel.level]}{sel.classCode ? ` · ${sel.classCode} — ${state.classes.find((c) => c.code === sel.classCode)?.name || ''}` : ''}</dd>
              <dt className="tg-muted">GUID</dt><dd className="tg-mono break-all">{sel.id}</dd>
              <dt className="tg-muted">Тег проекта</dt><dd className="tg-mono">{sel.projectTag || '—'}{sel.projectTag && <ProjectTagOrigin projectId={projectId} positionId={sel.id} tag={sel.projectTag} />}</dd>
              <dt className="tg-muted">Состояние</dt><dd>{statusView(sel).label}{sel.approvedAt ? ` · ${sel.approvedByName}, ${fmtDate(sel.approvedAt)}` : ''}</dd>
              {sel.status === 'void' && <><dt className="tg-muted">Снята</dt><dd>{fmtDate(sel.voidAt)} · {sel.voidReason}</dd></>}
            </dl>
            <div>
              <div className="fx-label mb-1">Оборудование</div>
              {sel.elementId ? (
                <button type="button" className="fx-btn fx-btn-sm" onClick={() => navigate(equipmentHrefOf(sel.elementId!))}>Перейти к позиции в «Оборудовании»<ArrowRight className="h-3.5 w-3.5" /></button>
              ) : <p className="text-xs tg-muted">{sel.level === 'unit' && sel.systemId ? 'Установка из «Оборудования».' : TAG_JUMP_TEXT.unbound}</p>}
            </div>
            {state.classes.find((c) => c.code === sel.classCode)?.rule === 'kip' && sel.status !== 'void' && (
              <KipAttrs p={sel} disabled={!canEdit || busy} onSave={(a) => saveAttrs(sel, a)} />
            )}
            {state.flags?.nuclear && sel.status !== 'void' && (
              <NuclearAttrs p={sel} all={state.positions} disabled={!canEdit || busy} onSave={(a) => saveAttrs(sel, a)} />
            )}
            {issuesOf(sel.id).length > 0 && (
              <div>{issuesOf(sel.id).map((i) => <div key={i.fingerprint} className="tg-issue" data-sev={i.severity}><span>{i.message}{i.acknowledged ? ' (видел)' : ''}</span></div>)}</div>
            )}
            {sel.status !== 'void' && (
              <div className="flex flex-wrap gap-1">
                {!sel.approvedAt && <Btn size="sm" tone="primary" disabled={!canEdit || busy} onClick={() => approve([sel.id])}>Утвердить</Btn>}
                {sel.approvedAt && !sel.issuedAt && <Btn size="sm" disabled={!canEdit || busy} onClick={() => unapprove(sel)}>Снять утверждение</Btn>}
                <Btn size="sm" tone="danger" disabled={!canEdit || busy} onClick={() => remove(sel)}>{sel.frozen ? 'Снять позицию' : 'Удалить черновик'}</Btn>
              </div>
            )}
            <div>
              <div className="fx-label mb-1">История</div>
              {history === null ? <div className="tg-skeleton" /> : !history.length ? <p className="text-xs tg-muted">Записей нет</p> : (
                <ul className="tg-timeline">{history.slice(0, 30).map((h) => <li key={h.id}>{historyText(h)}<small>{h.userName || '—'} · {fmtDate(h.at)}{h.reason ? ` · ${h.reason}` : ''}</small></li>)}</ul>
              )}
            </div>
          </div>
        )}
      </aside>
      {approval && <ApproveDialog needAck={approval.needAck} blocked={approval.blocked} busy={busy} onClose={() => setApproval(null)} onApprove={(acks) => approve(approval.ids, acks)} />}
      {manual && <ManualDialog projectId={projectId} state={state} unit={unit} parent={sel && sel.status !== 'void' ? sel : null} onClose={() => setManual(false)} onDone={(id) => { setManual(false); setSelId(id); onChanged(); }} />}
    </div>
  );
}

/** Строки по ходу воздуха с отступом по уровню: установка, агрегаты, их компоненты */
function orderTree(list: LkPosition[]): Array<{ p: LkPosition; depth: number }> {
  const out: Array<{ p: LkPosition; depth: number }> = [];
  const kids = (id: string | null) => list.filter((x) => (x.parentId || null) === id).sort((a, b) => a.airOrder - b.airOrder || a.code.localeCompare(b.code));
  const walk = (p: LkPosition, depth: number) => { out.push({ p, depth }); for (const k of kids(p.id)) walk(k, depth + 1); };
  for (const root of list.filter((x) => x.level === 'unit')) walk(root, 0);
  for (const orphan of list.filter((x) => x.level !== 'unit' && !out.some((o) => o.p.id === x.id))) out.push({ p: orphan, depth: 1 });
  return out;
}

const HISTORY_TEXT: Record<string, string> = {
  'lk.created': 'Тег выдан LKIN', 'lk.status': 'Смена статуса', 'lk.seen': 'Отмечено «видел»', 'lk.deleted': 'Черновик удалён', 'lk.renumbered': 'Перенумеровано',
  'lk.issued': 'Выдан наружу', 'lk.xml-seen': 'Изменение XML просмотрено', 'lk.relinked': 'Привязано к новому узлу XML', 'lk.project-tag': 'Проектный тег', 'lk.changed': 'Изменено',
};
function historyText(h: any): string {
  const t = HISTORY_TEXT[h.kind] || h.kind;
  if (h.kind === 'lk.status') return `${t}: ${statusWord(h.before?.status)} → ${statusWord(h.after?.status)}`;
  if (h.kind === 'lk.renumbered') return `${t}: ${h.before?.code} → ${h.after?.code}`;
  if (h.kind === 'lk.project-tag') return `${t}: ${h.before?.projectTag || '—'} → ${h.after?.projectTag || '—'}`;
  if (h.kind === 'lk.created') return `${t}: ${h.after?.code || ''}`;
  return t;
}
const statusWord = (s: string) => ({ draft: 'черновик', approved: 'утверждён', issued: 'выдан', void: 'снят' } as Record<string, string>)[s] || s || '—';

function KipAttrs({ p, disabled, onSave }: { p: LkPosition; disabled: boolean; onSave: (a: Record<string, string>) => void }) {
  const [purpose, setPurpose] = React.useState(p.attrs.purpose || '');
  const [signal, setSignal] = React.useState(p.attrs.signal || '');
  React.useEffect(() => { setPurpose(p.attrs.purpose || ''); setSignal(p.attrs.signal || ''); }, [p.id, p.rev]);
  const dirty = purpose !== (p.attrs.purpose || '') || signal !== (p.attrs.signal || '');
  return (
    <div className="space-y-2">
      <Field label="Назначение и место"><Input value={purpose} disabled={disabled} onChange={(e) => setPurpose(e.target.value)} placeholder="Напр. наружный воздух" /></Field>
      <Field label="Тип сигнала">
        <Select value={signal} disabled={disabled} onChange={setSignal} options={[{ value: '', label: '—' }, { value: 'passive', label: 'Пассивный (Pt1000, NTC)' }, { value: 'active', label: 'Активный (4–20 мА, 0–10 В)' }, { value: 'contact', label: 'Сухой контакт' }]} />
      </Field>
      {dirty && <Btn size="sm" disabled={disabled} onClick={() => onSave({ purpose, signal })}>Сохранить</Btn>}
    </div>
  );
}

/**
 * Атрибуты АЭС позиции (проект отмечен «АЭС» в «Коды и правила»): пустое поле берёт значение
 * владельца — оно показано подсказкой; неприменимое пишут словом «нет»
 */
function NuclearAttrs({ p, all, disabled, onSave }: { p: LkPosition; all: LkPosition[]; disabled: boolean; onSave: (a: Record<string, string>) => void }) {
  const own = () => Object.fromEntries(NUCLEAR_ATTRS.map((a) => [a.key, p.attrs[a.key] || ''])) as Record<string, string>;
  const [vals, setVals] = React.useState<Record<string, string>>(own);
  React.useEffect(() => { setVals(own()); }, [p.id, p.rev]);
  const byId = new Map<string, PositionLike>(all.map((x) => [x.id, x as unknown as PositionLike]));
  const parent = p.parentId ? byId.get(p.parentId) : undefined;
  const dirty = NUCLEAR_ATTRS.some((a) => (vals[a.key] || '') !== (p.attrs[a.key] || ''));
  return (
    <div className="space-y-2">
      <div className="fx-label">Атрибуты АЭС</div>
      {NUCLEAR_ATTRS.map((a) => {
        const inherited = parent ? nuclearAttrOf(parent, byId, a.key, a.alt) : '';
        return (
          <Field key={a.key} label={a.title[0].toUpperCase() + a.title.slice(1)}>
            <Input value={vals[a.key] || ''} disabled={disabled} onChange={(e) => setVals((v) => ({ ...v, [a.key]: e.target.value }))} placeholder={inherited ? `как у владельца: ${inherited}` : 'не заполнено'} />
          </Field>
        );
      })}
      {dirty && <Btn size="sm" disabled={disabled} onClick={() => onSave(Object.fromEntries(NUCLEAR_ATTRS.map((a) => [a.key, (vals[a.key] || '').trim()])))}>Сохранить</Btn>}
    </div>
  );
}

function ManualDialog({ projectId, state, unit, parent, onClose, onDone }: { projectId: string; state: LkState; unit: LkPosition | null; parent: LkPosition | null; onClose: () => void; onDone: (id: string) => void }) {
  const toast = useToastStore((s) => s.addToast);
  const [level, setLevel] = React.useState<'unit' | 'aggregate' | 'component'>(parent && parent.level !== 'unit' ? 'component' : 'aggregate');
  const [where, setWhere] = React.useState<string>(parent?.id || unit?.id || 'U000');
  const [classCode, setClassCode] = React.useState('');
  const [name, setName] = React.useState('');
  const [source, setSource] = React.useState('manual');
  const [busy, setBusy] = React.useState(false);
  const owners = state.positions.filter((p) => p.status !== 'void' && (level === 'aggregate' ? p.level === 'unit' : p.level !== 'unit' || true));
  const classes = state.classes.filter((c) => c.status !== 'retired' && (level === 'aggregate' ? c.level !== 'component' : c.level === 'component'));
  const save = async () => {
    setBusy(true);
    try {
      const body: any = { level, name, source };
      if (level !== 'unit') {
        body.classCode = classCode;
        if (where === 'U000') body.unitNo = 0; else body.parentId = where;
      }
      const r = await call<any>('POST', `${lk(projectId)}/positions`, body);
      toast(`Заведено: ${r.position.fullCode} (черновик)`, 'success');
      onDone(r.position.id);
    } catch (e) { toast(errorText(e), 'error'); } finally { setBusy(false); }
  };
  return (
    <Dialog title="Позиция вручную" onClose={onClose} busy={busy} footer={<><Btn onClick={onClose}>Отмена</Btn><Btn tone="primary" disabled={busy || (level !== 'unit' && !classCode)} onClick={save}>Завести</Btn></>}>
      <div className="space-y-3">
        <Field label="Что заводим">
          <Select value={level} onChange={(v) => setLevel(v as any)} options={[{ value: 'aggregate', label: 'Агрегат (щит, отдельный агрегат)' }, { value: 'component', label: 'Компонент или прибор КИП' }, { value: 'unit', label: 'Отдельная установка (свой номер U)' }]} />
        </Field>
        {level !== 'unit' && <>
          <Field label="Где стоит" hint="Общепроектное оборудование (щит на несколько установок) — в U000">
            <Select value={where} onChange={setWhere} options={[{ value: 'U000', label: 'U000 — общепроектное' }, ...owners.map((p) => ({ value: p.id, label: `${p.code} ${p.name ? `— ${p.name}` : ''}` }))]} />
          </Field>
          <Field label="Код класса" hint="Нет нужного — добавьте на вкладке «Коды и правила»">
            <Select value={classCode} onChange={setClassCode} options={[{ value: '', label: 'Выберите код' }, ...classes.map((c) => ({ value: c.code, label: `${c.code} — ${c.name} (${RULE_TITLE[c.rule]})` }))]} />
          </Field>
          <Field label="Откуда"><Select value={source} onChange={setSource} options={[{ value: 'manual', label: 'Вручную' }, { value: 'questionnaire', label: 'Из опросного листа' }]} /></Field>
        </>}
        <Field label="Название"><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Напр. Шкаф управления" /></Field>
        <p className="text-xs tg-muted">Номер выдаст сервер — следующий свободный, снятые номера не возвращаются. Новый тег — черновик, его нужно утвердить.</p>
      </div>
    </Dialog>
  );
}
