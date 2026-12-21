/**
 * Карточка позиции стенда: сегменты, проверка, исключение, лента истории.
 */
import React from 'react';
import { Lock, Unlock, X } from 'lucide-react';
import { Btn, Dialog, Field, IconBtn, Input, Select, Status } from '../ui';
import { useToastStore } from '../../store/toastStore';
import { base, call, errorText, type ItemRow } from '../../tagging/api';
import { composeTag, explain, type DictMap, type SchemeDef, type TagOverride } from '../../tagging/engine';
import { TagStrip, stripParts } from './TagStrip';

interface Hist { id: string; at: string; userName: string; kind: string; before: any; after: any; reason: string; migrationId: string | null }

const KIND: Record<string, string> = { created: 'Создана', changed: 'Изменена', override: 'Задано исключение', 'override-removed': 'Исключение снято', frozen: 'Заморожена', migrated: 'Миграция версии', rolledback: 'Откат миграции', deleted: 'Удалена' };
const STATUS: Record<string, string> = { draft: 'Черновик', active: 'Действует', frozen: 'Заморожена', issued: 'Выпущена в документах', retired: 'Снята' };

export function ItemPanel({ projectId, item, def, dicts, canEdit, canOverride, onClose, onChanged }: {
  projectId: string; item: ItemRow; def: SchemeDef | null; dicts: DictMap; canEdit: boolean; canOverride: boolean; onClose: () => void; onChanged: () => void;
}) {
  const toast = useToastStore((s) => s.addToast);
  const [hist, setHist] = React.useState<{ history: Hist[]; aliases: Array<{ id: string; oldCode: string; newCode: string; kind: string }> } | null>(null);
  const [overriding, setOverriding] = React.useState(false);
  const [draft, setDraft] = React.useState<Record<string, string>>(item.values);
  React.useEffect(() => setDraft(item.values), [item.id, item.rev]);
  React.useEffect(() => {
    let off = false;
    setHist(null);
    call<{ history: Hist[]; aliases: any[] }>('GET', `${base(projectId)}/items/${item.id}/history`).then((r) => { if (!off) setHist(r); }).catch(() => undefined);
    return () => { off = true; };
  }, [projectId, item.id, item.rev]);

  const composed = React.useMemo(() => (def ? composeTag(def, dicts, { attrs: item.attrs, values: draft }) : null), [def, dicts, item.attrs, draft]);
  const states = React.useMemo(() => {
    const m: Record<string, 'error' | 'warn'> = {};
    for (const i of item.issues) if (i.segment) m[i.segment] = i.severity === 'error' ? 'error' : m[i.segment] || 'warn';
    return m;
  }, [item.issues]);
  const changed = JSON.stringify(draft) !== JSON.stringify(item.values);
  const locked = item.status === 'frozen' || item.status === 'issued';

  const patch = async (body: unknown, ok: string) => {
    try { await call('PATCH', `${base(projectId)}/items/${item.id}`, { ...(body as object), rev: item.rev }); toast(ok, 'success'); onChanged(); } catch (e) { toast(errorText(e), 'error'); }
  };
  const status = async (s: string) => {
    try { await call('POST', `${base(projectId)}/items/${item.id}/status`, { status: s }); onChanged(); } catch (e) { toast(errorText(e), 'error'); }
  };
  const dropOverride = async () => {
    try { await call('DELETE', `${base(projectId)}/items/${item.id}/override`); toast('Исключение снято', 'success'); onChanged(); } catch (e) { toast(errorText(e), 'error'); }
  };
  const ov = item.override;

  return (
    <div className="tg-panel flex flex-col" aria-label="Карточка позиции">
      <div className="tg-panel-head">
        <span className="tg-mono truncate">{item.tag}</span>
        <IconBtn label="Закрыть карточку" onClick={onClose} className="ml-auto"><X size={14} /></IconBtn>
      </div>
      <div className="tg-pad flex flex-col gap-4 overflow-auto">
        {def && <TagStrip compact={false} parts={stripParts(def, composed?.parts || null, draft, states)} />}
        <div className="flex items-center gap-2 flex-wrap">
          <Status tone={locked ? 'amber' : 'emerald'}>{STATUS[item.status]}</Status>
          {item.docs > 0 && <span className="tg-muted text-xs">документов: {item.docs}</span>}
          <span className="tg-muted text-xs tg-mono">схема {item.schemeVersion}</span>
          {canEdit && <Btn size="sm" className="ml-auto" onClick={() => status(locked ? 'active' : 'frozen')}>{locked ? <><Unlock size={14} />Снять заморозку</> : <><Lock size={14} />Заморозить</>}</Btn>}
        </div>

        {def && (
          <div>
            <div className="tg-h">Значения сегментов</div>
            <div className="flex flex-col gap-1">
              {def.segments.filter((s) => s.kind !== 'fixed').map((s) => (
                <div key={s.key} className="tg-row" style={{ gridTemplateColumns: '110px minmax(0,1fr)' }}>
                  <label title={s.key}>{s.label}</label>
                  <Input className="tg-mono" disabled={!canEdit || locked || s.kind === 'derived' || s.kind === 'parent'} list={s.kind === 'dict' ? `ip-${s.key}` : undefined} value={draft[s.key] ?? ''} onChange={(e) => setDraft({ ...draft, [s.key]: e.target.value })} />
                  {s.kind === 'dict' && <datalist id={`ip-${s.key}`}>{(dicts[s.dictionary]?.items || []).map((i) => <option key={i.code} value={i.code}>{i.name}</option>)}</datalist>}
                </div>
              ))}
            </div>
            {changed && (
              <div className="mt-2 flex items-center gap-2">
                <span className="tg-muted text-xs">Новый тег: <span className="tg-mono">{composed?.tag || composed?.preview}</span></span>
                <Btn size="sm" className="ml-auto" onClick={() => setDraft(item.values)}>Отмена</Btn>
                <Btn size="sm" tone="primary" disabled={!composed?.complete} onClick={() => patch({ values: draft }, 'Позиция изменена')}>Применить</Btn>
              </div>
            )}
          </div>
        )}

        <div>
          <div className="tg-h">Проверка</div>
          {!item.issues.length && <div className="tg-muted">Замечаний нет.</div>}
          {item.issues.map((i, n) => { const e = explain(i as any); return <div key={n} className="tg-issue" data-sev={i.severity}><div>{i.message}<small>{i.hint || e.hint || e.text}</small></div></div>; })}
        </div>

        <div>
          <div className="tg-h">Исключение</div>
          {!ov && <div className="tg-muted text-xs mb-2">Тег собран по схеме. Исключение позволяет задать другое значение для этой позиции, с причиной и сроком.</div>}
          {ov && (
            <div className="border border-[var(--flux-line)] rounded-md p-3 flex flex-col gap-1">
              <div className="flex items-center gap-2"><Status tone="sky">{ov.mode === 'tag' ? 'Тег задан вручную' : 'Значения сегментов заданы вручную'}</Status>{ov.scope === 'locked' && <span className="tg-muted text-xs">не пересчитывается</span>}</div>
              {ov.mode === 'tag' && <div className="tg-mono">{ov.tag}</div>}
              <div className="text-xs"><span className="tg-muted">Причина: </span>{ov.reason}</div>
              <div className="text-xs tg-muted">{ov.by}{ov.at ? `, ${new Date(ov.at).toLocaleDateString('ru-RU')}` : ''}{ov.expiresAt ? `, до ${ov.expiresAt}` : ''}</div>
              {!!ov.waive?.length && <div className="text-xs tg-muted">Сняты правила: {ov.waive.join(', ')}</div>}
              {canOverride && <Btn size="sm" className="self-start mt-1" onClick={dropOverride}>Снять исключение</Btn>}
            </div>
          )}
          {!ov && canOverride && <Btn size="sm" onClick={() => setOverriding(true)}>Задать исключение…</Btn>}
          {!ov && !canOverride && <div className="tg-muted text-xs">Исключения выдаёт обладатель права «Исключения из правил».</div>}
        </div>

        <div>
          <div className="tg-h">История</div>
          {!hist && <div className="tg-skeleton" />}
          {hist && !hist.history.length && <div className="tg-muted">Записей нет.</div>}
          {hist && hist.aliases.length > 0 && <div className="mb-2 text-xs">{hist.aliases.map((a) => <div key={a.id}><span className="tg-muted">Прежний тег: </span><span className="tg-mono">{a.oldCode}</span></div>)}</div>}
          <ul className="tg-timeline">
            {hist?.history.map((h) => (
              <li key={h.id}>
                <div>{KIND[h.kind] || h.kind}{h.before?.tag !== undefined && h.after?.tag !== undefined && h.before.tag !== h.after.tag ? <> <span className="tg-mono">{h.before.tag}</span> → <span className="tg-mono">{h.after.tag}</span></> : null}</div>
                <small>{new Date(h.at).toLocaleString('ru-RU')} · {h.userName || 'система'}{h.reason ? ` · ${h.reason}` : ''}</small>
              </li>
            ))}
          </ul>
        </div>
      </div>
      {overriding && def && <OverrideDialog projectId={projectId} item={item} def={def} onClose={() => setOverriding(false)} onDone={() => { setOverriding(false); onChanged(); }} />}
    </div>
  );
}

function OverrideDialog({ projectId, item, def, onClose, onDone }: { projectId: string; item: ItemRow; def: SchemeDef; onClose: () => void; onDone: () => void }) {
  const toast = useToastStore((s) => s.addToast);
  const [mode, setMode] = React.useState<'tag' | 'segments'>('tag');
  const [tag, setTag] = React.useState(item.tag);
  const [vals, setVals] = React.useState<Record<string, string>>(item.values);
  const [reason, setReason] = React.useState('');
  const [scope, setScope] = React.useState<'item' | 'locked'>('item');
  const [expiresAt, setExpires] = React.useState('');
  const [waive, setWaive] = React.useState<string[]>([]);
  const [busy, setBusy] = React.useState(false);
  const codes = [...new Set(item.issues.filter((i) => i.severity === 'error').map((i) => i.code))];
  const go = async () => {
    setBusy(true);
    try {
      const body: Partial<TagOverride> & { rev: number } = { mode, reason, scope, rev: item.rev, waive, ...(expiresAt ? { expiresAt } : {}), ...(mode === 'tag' ? { tag } : { values: vals }) };
      await call('POST', `${base(projectId)}/items/${item.id}/override`, body);
      toast('Исключение записано', 'success');
      onDone();
    } catch (e) { toast(errorText(e), 'error'); } finally { setBusy(false); }
  };
  return (
    <Dialog title={`Исключение для ${item.tag}`} onClose={onClose} busy={busy} footer={<><Btn onClick={onClose}>Отмена</Btn><Btn tone="primary" onClick={go} disabled={busy || !reason.trim() || (mode === 'tag' && !tag.trim())}>Записать</Btn></>}>
      <div className="flex flex-col gap-3">
        <Field label="Что задать вручную"><Select value={mode} onChange={(v) => setMode(v as 'tag' | 'segments')} options={[{ value: 'tag', label: 'Тег целиком' }, { value: 'segments', label: 'Значения отдельных сегментов' }]} /></Field>
        {mode === 'tag' ? <Field label="Тег"><Input autoFocus className="tg-mono" value={tag} onChange={(e) => setTag(e.target.value)} /></Field> : (
          <div className="flex flex-col gap-1">{def.segments.filter((s) => s.kind === 'dict' || s.kind === 'text' || s.kind === 'seq').map((s) => (
            <div key={s.key} className="tg-row" style={{ gridTemplateColumns: '120px minmax(0,1fr)' }}><label>{s.label}</label><Input className="tg-mono" value={vals[s.key] ?? ''} onChange={(e) => setVals({ ...vals, [s.key]: e.target.value })} /></div>
          ))}</div>
        )}
        <Field label="Причина" hint="Обязательна: по ней исключение проверят при смене версии схемы"><textarea className="fx-input" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Например: совпадает с обозначением в документации заказчика" /></Field>
        <Field label="Область"><Select value={scope} onChange={(v) => setScope(v as 'item' | 'locked')} options={[{ value: 'item', label: 'Только эта позиция' }, { value: 'locked', label: 'Не пересчитывать при миграциях' }]} /></Field>
        <Field label="Действует до" hint="Необязательно: просроченное исключение попадёт в отчёт"><Input type="date" value={expiresAt} onChange={(e) => setExpires(e.target.value)} /></Field>
        {codes.length > 0 && (
          <div>
            <div className="fx-label">Снять замечания проверки</div>
            {codes.map((c) => <label key={c} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={waive.includes(c)} onChange={() => setWaive(waive.includes(c) ? waive.filter((x) => x !== c) : [...waive, c])} /><span className="tg-mono">{c}</span></label>)}
          </div>
        )}
      </div>
    </Dialog>
  );
}
