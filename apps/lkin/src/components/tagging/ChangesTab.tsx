/**
 * Изменения: пересчёт тегов при смене версии схемы. Пробный прогон на стенде или на
 * настоящих тегах проекта (только чтение), разбор конфликтов, массовые решения,
 * применение одной транзакцией и откат.
 */
import React from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { ArrowRight, Play, RotateCcw, Trash2 } from 'lucide-react';
import { Btn, Dialog, Empty, Field, FilterSeg, Input, Select, Status, Toolbar, type Tone } from '../ui';
import { useToastStore } from '../../store/toastStore';
import { useTaggingStore } from '../../store/taggingStore';
import { base, call, errorText, type MigrationListItem, type MigrationView, type Overview } from '../../tagging/api';
import type { PlanRow, ReasonCode, Resolution, SchemeDef } from '../../tagging/engine';

type SF = 'all' | 'unchanged' | 'auto' | 'conflict' | 'blocked' | 'resolved';
export interface MigPerms { edit: boolean; migrate: boolean }

const STATUS_LABEL: Record<string, string> = { unchanged: 'Без изменений', auto: 'Изменится', kept: 'Исключение', conflict: 'Конфликт', blocked: 'Заблокирована', deferred: 'Отложена', resolved: 'Решено' };
const STATUS_TONE: Record<string, Tone> = { unchanged: 'slate', auto: 'sky', kept: 'sky', conflict: 'rose', blocked: 'amber', deferred: 'slate', resolved: 'emerald' };
const REASON_LABEL: Record<ReasonCode, string> = {
  duplicate: 'Дубль тега', invalid: 'Не проходит проверку', 'missing-code': 'Нет кода в справочнике', 'retired-code': 'Код выведен', 'missing-attr': 'Нечем заполнить сегмент',
  'seq-range': 'Номер вне диапазона', 'override-conflict': 'Исключение нарушает правило', 'parent-changed': 'Изменился родитель', 'parent-cycle': 'Цикл родителей', unparsed: 'Тег не разобран',
  'reason-required': 'Нужна причина', 'override-expired': 'Исключение просрочено', 'counter-collision': 'Номер занят',
};
const ACTIONS: Array<{ value: string; label: string }> = [
  { value: '', label: 'Решение…' }, { value: 'keep-alias', label: 'Принять, старый тег — псевдоним' }, { value: 'renumber', label: 'Выдать новый номер' }, { value: 'keep-old', label: 'Оставить прежний (исключение)' }, { value: 'defer', label: 'Отложить' }, { value: 'unblock', label: 'Разблокировать' },
];

/** Различия двух тегов: общие начало и конец, середина подсвечена */
function TagDiff({ a, b, mark }: { a: string; b: string; mark: 'old' | 'new' }) {
  let p = 0;
  while (p < a.length && p < b.length && a[p] === b[p]) p++;
  let s = 0;
  while (s < a.length - p && s < b.length - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s++;
  const t = mark === 'old' ? a : b;
  const mid = t.slice(p, t.length - s);
  return <span className="tg-tag">{t.slice(0, p)}{mid && <mark className={mark === 'new' ? 'tg-changed-mark' : 'tg-removed-mark'}>{mid}</mark>}{t.slice(t.length - s)}</span>;
}

export function ChangesTab({ projectId, overview, perms, onChanged }: { projectId: string; overview: Overview; perms: MigPerms; onChanged: () => void }) {
  const toast = useToastStore((s) => s.addToast);
  const dicts = useTaggingStore((s) => s.dicts);
  const multi = overview.schemes.filter((s) => s.versions.length >= 2 && !s.archived);
  const [schemeId, setSchemeId] = React.useState(multi.find((s) => s.versions.some((v) => v.status === 'published' && v.version !== '1.0.0'))?.id || multi[0]?.id || '');
  const scheme = overview.schemes.find((s) => s.id === schemeId);
  const versions = (scheme?.versions || []).filter((v) => v.status !== 'archived');
  const [fromId, setFromId] = React.useState('');
  const [toId, setToId] = React.useState('');
  const [source, setSource] = React.useState<'sandbox' | 'registry'>('sandbox');
  const [includeFrozen, setIncludeFrozen] = React.useState(false);
  const [mig, setMig] = React.useState<MigrationView | null>(null);
  const [list, setList] = React.useState<MigrationListItem[]>([]);
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState('');
  const [sf, setSf] = React.useState<SF>('all');
  const [reason, setReason] = React.useState<ReasonCode | ''>('');
  const [q, setQ] = React.useState('');
  const [checked, setChecked] = React.useState<Set<string>>(new Set());
  const [openId, setOpenId] = React.useState('');
  const [dlg, setDlg] = React.useState<null | { kind: 'keep-old' | 'map-code'; ids: string[] }>(null);
  const [toDef, setToDef] = React.useState<SchemeDef | null>(null);
  const [regInfo, setRegInfo] = React.useState<{ total: number; applyEnabled: boolean } | null>(null);
  const scroller = React.useRef<HTMLDivElement>(null);

  const loadList = React.useCallback(async () => { try { setList((await call<{ migrations: MigrationListItem[] }>('GET', `${base(projectId)}/migrations`)).migrations); } catch { /* список — удобство */ } }, [projectId]);
  React.useEffect(() => { void loadList(); call<{ total: number; applyEnabled: boolean }>('GET', `${base(projectId)}/registry/summary`).then(setRegInfo).catch(() => undefined); }, [loadList, projectId]);

  React.useEffect(() => {
    const vs = versions;
    if (!vs.length) return;
    const pub = vs.filter((v) => v.status === 'published');
    const to = vs[vs.length - 1];
    const from = pub.length > 1 && to.status === 'published' ? pub[pub.length - 2] : pub[0] || vs[0];
    setFromId((cur) => (vs.some((v) => v.id === cur) ? cur : from.id));
    setToId((cur) => (vs.some((v) => v.id === cur) ? cur : to.id));
  }, [schemeId, overview.schemes]); // eslint-disable-line react-hooks/exhaustive-deps

  React.useEffect(() => {
    if (!mig || !scheme) { setToDef(null); return; }
    call<{ versions: Array<{ version: string; definition: SchemeDef }> }>('GET', `${base(projectId)}/schemes/${scheme.id}`).then((d) => setToDef(d.versions.find((v) => v.version === mig.toVersion)?.definition || null)).catch(() => setToDef(null));
  }, [mig?.id, mig?.toVersion, projectId, scheme?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const calc = async () => {
    setBusy(true); setErr('');
    try {
      const r = await call<{ id: string }>('POST', `${base(projectId)}/migrations`, { fromVersionId: fromId, toVersionId: toId, source, options: { includeFrozen } });
      await open(r.id); await loadList();
    } catch (e) { setErr(errorText(e)); } finally { setBusy(false); }
  };
  const open = async (id: string) => {
    setBusy(true); setErr('');
    try { const m = await call<MigrationView>('GET', `${base(projectId)}/migrations/${id}`); setMig(m); setChecked(new Set()); setOpenId(''); setSf('all'); setReason(''); }
    catch (e) { setErr(errorText(e)); } finally { setBusy(false); }
  };
  const resolve = async (resolutions: Resolution[]) => {
    if (!mig || !resolutions.length) return;
    setBusy(true);
    try {
      await call('PUT', `${base(projectId)}/migrations/${mig.id}/resolutions`, { resolutions });
      await open(mig.id);
    } catch (e) { toast(errorText(e), 'error'); } finally { setBusy(false); }
  };

  const rows = React.useMemo(() => {
    if (!mig) return [];
    const needle = q.trim().toUpperCase();
    return mig.rows.filter((r) => {
      if (sf !== 'all' && r.status !== sf && !(sf === 'resolved' && r.status === 'kept')) return false;
      if (reason && !r.reasons.some((x) => x.code === reason && x.level === 'hard')) return false;
      return !needle || r.oldTag.toUpperCase().includes(needle) || r.newTag.toUpperCase().includes(needle);
    });
  }, [mig, sf, reason, q]);
  const virt = useVirtualizer({ count: rows.length, getScrollElement: () => scroller.current, estimateSize: () => 44, overscan: 10 });
  const sum = mig?.summary;
  const reasons = React.useMemo(() => Object.entries(sum?.byReason || {}).sort((a, b) => (b[1] as number) - (a[1] as number)) as Array<[ReasonCode, number]>, [sum]);
  const open1 = openId ? mig?.rows.find((r) => r.itemId === openId) : null;
  const targets = checked.size ? [...checked] : rows.filter((r) => r.status === 'conflict' || r.status === 'blocked').map((r) => r.itemId);

  const apply = async () => {
    if (!mig) return;
    setBusy(true);
    try {
      const r = await call<{ changed: number }>('POST', `${base(projectId)}/migrations/${mig.id}/apply`);
      toast(`Миграция применена: изменено тегов ${r.changed}`, 'success');
      await open(mig.id); await loadList(); onChanged();
    } catch (e) { toast(errorText(e), 'error'); } finally { setBusy(false); }
  };
  const rollback = async () => {
    if (!mig || !window.confirm('Вернуть прежние теги? Позиции, изменённые после миграции, останутся как есть.')) return;
    setBusy(true);
    try {
      const r = await call<{ restored: number; skipped: unknown[] }>('POST', `${base(projectId)}/migrations/${mig.id}/rollback`);
      toast(`Возвращено позиций: ${r.restored}${r.skipped.length ? `, не возвращено: ${r.skipped.length}` : ''}`, 'success');
      await open(mig.id); await loadList(); onChanged();
    } catch (e) { toast(errorText(e), 'error'); } finally { setBusy(false); }
  };
  const drop = async () => {
    if (!mig) return;
    try { await call('DELETE', `${base(projectId)}/migrations/${mig.id}`); setMig(null); await loadList(); } catch (e) { toast(errorText(e), 'error'); }
  };

  if (!multi.length) return <div className="p-4"><Empty title="Нечего сравнивать" text="Расчёт изменений нужен, когда у схемы есть хотя бы две версии. Создайте новый черновик на вкладке «Схемы», опубликуйте его и вернитесь сюда." /></div>;

  const doAction = (ids: string[], action: string) => {
    if (!action) return;
    if (action === 'keep-old') { setDlg({ kind: 'keep-old', ids }); return; }
    void resolve(ids.map((itemId) => ({ itemId, action: action as Resolution['action'] })));
  };

  return (
    <div className="flex flex-col min-h-0 flex-1">
      <Toolbar>
        <Select className="!w-72" value={schemeId} onChange={setSchemeId} options={multi.map((s) => ({ value: s.id, label: s.name }))} aria-label="Схема" />
        <Select className="!w-44" value={fromId} onChange={setFromId} options={versions.map((v) => ({ value: v.id, label: `С ${v.version}` }))} aria-label="С версии" />
        <ArrowRight size={14} className="tg-faint" />
        <Select className="!w-52" value={toId} onChange={setToId} options={versions.map((v) => ({ value: v.id, label: `На ${v.version}${v.status === 'draft' ? ' (черновик)' : ''}` }))} aria-label="На версию" />
        <FilterSeg<'sandbox' | 'registry'> label="Что пересчитывать" value={source} onChange={setSource} options={[{ value: 'sandbox', label: 'Стенд' }, { value: 'registry', label: 'Теги проекта', count: regInfo?.total, hint: 'Настоящие теги проекта читаются, но не меняются' }]} />
        <label className="inline-flex items-center gap-1 text-xs"><input type="checkbox" checked={includeFrozen} onChange={(e) => setIncludeFrozen(e.target.checked)} />с замороженными</label>
        <Btn tone={mig ? 'plain' : 'primary'} onClick={calc} disabled={busy || !fromId || !toId || fromId === toId || !perms.edit}><Play size={14} />Рассчитать</Btn>
        {list.length > 0 && <div className="ml-auto"><Select className="!w-72" value={mig?.id || ''} onChange={(v) => v && open(v)} aria-label="Прежние расчёты" options={[{ value: '', label: 'Прежние расчёты…' }, ...list.map((m) => ({ value: m.id, label: `${m.fromVersion} → ${m.toVersion} · ${m.status === 'applied' ? 'применён' : m.status === 'rolledback' ? 'откачен' : 'расчёт'} · ${m.source === 'registry' ? 'теги' : 'стенд'}` }))]} /></div>}
      </Toolbar>
      {err && <div className="px-4 pt-2"><div className="tg-issue" data-sev="error">{err}</div></div>}
      {!mig && !err && (
        <div className="p-4 max-w-[640px]">
          <Empty title="Выберите версии и нажмите «Рассчитать»" text="Расчёт ничего не меняет: он показывает, какие теги изменятся при переходе на новую версию схемы, и где нужно ваше решение. Можно пересчитать тестовые позиции стенда или посмотреть влияние на настоящие теги проекта (только чтение)." />
        </div>
      )}
      {mig && sum && (
        <>
          <div className="flex items-center gap-3 px-4 h-10 border-b border-[var(--flux-line)]">
            <span className="tg-mono">{mig.fromVersion}</span><ArrowRight size={14} className="tg-faint" /><span className="tg-mono">{mig.toVersion}</span>
            <Status tone={mig.status === 'applied' ? 'emerald' : mig.status === 'rolledback' ? 'slate' : 'sky'}>{mig.status === 'applied' ? 'применена' : mig.status === 'rolledback' ? 'откатана' : 'расчёт'}</Status>
            <span className="tg-muted">{mig.source === 'registry' ? 'настоящие теги проекта (чтение)' : 'стенд'}</span>
            <div className="ml-auto flex items-center gap-4 text-xs tg-muted">
              <span>Изменится тегов: <b className="tg-mono">{sum.willChange}</b></span><span>Документов затронуто: <b className="tg-mono">{sum.documents}</b></span><span>Псевдонимов: <b className="tg-mono">{mig.rows.filter((r) => r.alias).length}</b></span>
            </div>
          </div>
          <div className="flex items-center gap-2 px-4 h-10 border-b border-[var(--flux-line)]">
            <FilterSeg<SF> label="Состояние позиций" value={sf} onChange={setSf} options={[{ value: 'all', label: 'Все', count: sum.total }, { value: 'unchanged', label: 'Без изменений', count: sum.unchanged }, { value: 'auto', label: 'Изменятся', count: sum.auto }, { value: 'conflict', label: 'Конфликты', count: sum.conflict }, { value: 'blocked', label: 'Заблокированы', count: sum.blocked }, { value: 'resolved', label: 'Решено', count: sum.resolved + sum.kept }]} />
            <Input className="!w-48" placeholder="Поиск по тегу" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Поиск" />
            <div className="ml-auto flex items-center gap-2">
              {mig.status === 'planned' && perms.edit && targets.length > 0 && (
                <>
                  <span className="tg-muted text-xs">{checked.size ? `Выбрано ${checked.size}` : `Все найденные: ${targets.length}`}</span>
                  <Select className="!w-64" value="" onChange={(v) => doAction(targets, v)} options={ACTIONS} aria-label="Массовое решение" />
                  {reasons.some(([c]) => c === 'missing-code') && <Btn onClick={() => setDlg({ kind: 'map-code', ids: [] })}>Карта кодов…</Btn>}
                </>
              )}
            </div>
          </div>
          <div className="flex-1 min-h-0 grid" style={{ gridTemplateColumns: open1 ? '200px minmax(0,1fr) 340px' : '200px minmax(0,1fr)' }}>
            <aside className="fx-side overflow-auto p-2">
              <div className="fx-gh">Причины</div>
              <button type="button" className="fx-li" aria-current={reason === ''} onClick={() => setReason('')}><span>Все</span></button>
              {reasons.map(([c, n]) => <button key={c} type="button" className="fx-li" aria-current={reason === c} onClick={() => setReason(reason === c ? '' : c)}><span className="truncate">{REASON_LABEL[c]}</span><span className="fx-n">{n}</span></button>)}
              {!reasons.length && <div className="tg-muted text-xs px-2">Конфликтов нет</div>}
            </aside>
            <div ref={scroller} className="overflow-auto min-w-0">
              <div className="tg-grid-head" style={{ gridTemplateColumns: '32px minmax(300px,1.1fr) 128px minmax(220px,1fr) 230px' }}><span className="tg-cell" /><span className="tg-cell">Было → Стало</span><span className="tg-cell">Состояние</span><span className="tg-cell">Причина</span><span className="tg-cell">Решение</span></div>
              {!rows.length && <div className="p-4 tg-muted">Нет позиций по выбранным условиям.</div>}
              <div style={{ height: virt.getTotalSize(), position: 'relative', minWidth: 'max-content' }}>
                {virt.getVirtualItems().map((v) => {
                  const r = rows[v.index];
                  const hard = r.reasons.find((x) => x.level === 'hard') || r.reasons[0];
                  const res = mig.options.resolutions.find((x) => x.itemId === r.itemId);
                  return (
                    <div key={r.itemId} className="tg-grid-row" style={{ gridTemplateColumns: '32px minmax(300px,1.1fr) 128px minmax(220px,1fr) 230px', transform: `translateY(${v.start}px)`, top: 0, height: 44 }} aria-selected={r.itemId === openId} onClick={() => setOpenId(r.itemId === openId ? '' : r.itemId)}>
                      <span className="tg-cell !px-2" onClick={(e) => e.stopPropagation()}><input type="checkbox" checked={checked.has(r.itemId)} onChange={() => setChecked((s) => { const n = new Set(s); n.has(r.itemId) ? n.delete(r.itemId) : n.add(r.itemId); return n; })} aria-label={`Отметить ${r.oldTag}`} /></span>
                      <span className="tg-cell tg-diff">{r.finalTag !== r.oldTag || r.newTag !== r.oldTag ? <><TagDiff a={r.oldTag} b={r.newTag || r.oldTag} mark="old" /><ArrowRight size={12} className="tg-arrow" /><TagDiff a={r.oldTag} b={r.newTag || r.oldTag} mark="new" /></> : <span className="tg-tag">{r.oldTag}</span>}</span>
                      <span className="tg-cell"><Status tone={STATUS_TONE[r.status]}>{STATUS_LABEL[r.status]}</Status></span>
                      <span className="tg-cell tg-cell-block !whitespace-normal text-xs" title={r.reasons.filter((x) => x.level === 'hard').map((x) => x.message).join('\n') || hard?.message}>
                        <span className="tg-clamp">{hard ? hard.message : ''}{r.docs > 0 && r.status !== 'unchanged' ? ` · документов: ${r.docs}` : ''}</span>
                      </span>
                      <span className="tg-cell" onClick={(e) => e.stopPropagation()}>
                        {mig.status === 'planned' && perms.edit && ['conflict', 'blocked', 'resolved', 'auto', 'deferred'].includes(r.status)
                          ? <select className="fx-input !h-7 text-xs" value={res?.action && ACTIONS.some((a) => a.value === res.action) ? res.action : ''} onChange={(e) => doAction([r.itemId], e.target.value)} aria-label="Решение по позиции">{ACTIONS.map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}</select>
                          : <span className="tg-muted text-xs" title={mig.status !== 'planned' ? 'Расчёт уже применён или откачен' : !perms.edit ? 'Нужно право «Стенд проверки»' : 'Решение не нужно'}>{res ? ACTIONS.find((a) => a.value === res.action)?.label : mig.status !== 'planned' ? '—' : !perms.edit ? 'Нет права решать' : r.status === 'kept' ? 'Исключение сохранено' : 'Решение не нужно'}</span>}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
            {open1 && <RowDetail row={open1} def={toDef} dicts={dicts} rows={mig.rows} onFocus={(id) => { setQ(''); setSf('all'); setReason(''); setOpenId(id); const i = mig.rows.findIndex((x) => x.itemId === id); if (i >= 0) setTimeout(() => virt.scrollToIndex(i), 50); }} onClose={() => setOpenId('')} />}
          </div>
          <div className="flex items-center gap-2 px-4 h-12 border-t border-[var(--flux-line)]">
            {mig.status === 'planned' && <span className="text-xs tg-muted">{mig.ready ? 'Конфликтов нет: миграцию можно применить.' : `Не решено конфликтов: ${sum.conflict}. Применить нельзя, пока они есть.`}</span>}
            {mig.status === 'applied' && <span className="text-xs tg-muted">Применена. Откат вернёт теги позиций, которые с тех пор не менялись.</span>}
            <div className="ml-auto flex items-center gap-2">
              {mig.status === 'planned' && perms.edit && <Btn tone="danger" onClick={drop}><Trash2 size={14} />Удалить расчёт</Btn>}
              {mig.status === 'applied' && mig.source === 'sandbox' && perms.migrate && <Btn onClick={rollback} disabled={busy}><RotateCcw size={14} />Откатить</Btn>}
              {mig.status === 'planned' && mig.source === 'registry' && <Btn disabled title="Теги проекта будут пересчитываться из программы «Теги», где известны все их связи">Применить к тегам проекта: будет в «Тегах»</Btn>}
              {mig.status === 'planned' && mig.source === 'sandbox' && <Btn tone="primary" onClick={apply} disabled={busy || !mig.ready || !perms.migrate || !sum.total} title={perms.migrate ? undefined : 'Нужно право «Миграция тегов»'}>Применить к стенду</Btn>}
            </div>
          </div>
        </>
      )}
      {dlg?.kind === 'keep-old' && <ReasonDialog count={dlg.ids.length} onClose={() => setDlg(null)} onOk={(reasonText) => { const ids = dlg.ids; setDlg(null); void resolve(ids.map((itemId) => ({ itemId, action: 'keep-old' as const, reason: reasonText }))); }} />}
      {dlg?.kind === 'map-code' && mig && <MapCodeDialog mig={mig} def={toDef} dicts={dicts} onClose={() => setDlg(null)} onOk={(r) => { setDlg(null); void resolve(r); }} />}
    </div>
  );
}

function RowDetail({ row, def, dicts, rows, onFocus, onClose }: { row: PlanRow; def: SchemeDef | null; dicts: Record<string, unknown>; rows: PlanRow[]; onFocus: (id: string) => void; onClose: () => void }) {
  void dicts;
  const keys = def?.segments.map((s) => s.key) || [...new Set([...Object.keys(row.oldValues), ...Object.keys(row.newValues)])];
  return (
    <div className="tg-panel" aria-label="Подробности позиции">
      <div className="tg-panel-head"><span className="tg-mono truncate">{row.oldTag}</span><button type="button" className="fx-ibtn ml-auto" aria-label="Закрыть" onClick={onClose}>×</button></div>
      <div className="tg-pad flex flex-col gap-3">
        <div className="tg-diff"><TagDiff a={row.oldTag} b={row.newTag || row.oldTag} mark="old" /><ArrowRight size={12} className="tg-arrow" /><TagDiff a={row.oldTag} b={row.newTag || row.oldTag} mark="new" /></div>
        <div><div className="tg-h">Сегменты</div>
          <table className="fx-table"><thead><tr><th>Сегмент</th><th>Было</th><th>Стало</th></tr></thead><tbody>
            {keys.map((k) => { const o = row.oldValues[k] ?? ''; const n = row.newValues[k] ?? ''; return <tr key={k}><td>{def?.segments.find((s) => s.key === k)?.label || k}</td><td className="tg-mono">{o || '—'}</td><td className={`tg-mono ${o !== n ? 'tg-changed-mark' : ''}`}>{n || '—'}</td></tr>; })}
          </tbody></table></div>
        <div><div className="tg-h">Причины</div>
          {!row.reasons.length && <div className="tg-muted">Замечаний нет.</div>}
          {row.reasons.map((r, i) => <div key={i} className="tg-issue" data-sev={r.level === 'hard' ? 'error' : 'warn'}><div>{r.message}<small>{REASON_LABEL[r.code]}</small>{r.with && r.with.length > 0 && <small>Совпадает с: {r.with.map((id) => { const o = rows.find((x) => x.itemId === id); return <button key={id} type="button" className="tg-link tg-mono" onClick={() => onFocus(id)}>{o ? o.oldTag : 'позиция вне плана'}</button>; })}</small>}</div></div>)}
        </div>
        {row.alias && <div className="text-xs"><span className="tg-muted">Будет псевдоним: </span><span className="tg-mono">{row.alias.oldTag}</span></div>}
        {row.newOverride && <div className="text-xs"><span className="tg-muted">Исключение: </span>{row.newOverride.reason}</div>}
      </div>
    </div>
  );
}

function ReasonDialog({ count, onClose, onOk }: { count: number; onClose: () => void; onOk: (reason: string) => void }) {
  const [text, setText] = React.useState('');
  return (
    <Dialog title="Оставить прежний тег" onClose={onClose} footer={<><Btn onClick={onClose}>Отмена</Btn><Btn tone="primary" disabled={!text.trim()} onClick={() => onOk(text)}>Оставить ({count})</Btn></>}>
      <Field label="Причина исключения" hint="Попадёт в историю позиций; исключение не пересчитывается при следующих миграциях"><textarea autoFocus className="fx-input" rows={3} value={text} onChange={(e) => setText(e.target.value)} placeholder="Например: тег указан в договоре" /></Field>
    </Dialog>
  );
}

function MapCodeDialog({ mig, def, dicts, onClose, onOk }: { mig: MigrationView; def: SchemeDef | null; dicts: Record<string, { items: Array<{ code: string; name: string }> }> | any; onClose: () => void; onOk: (r: Resolution[]) => void }) {
  const pairs = React.useMemo(() => {
    const m = new Map<string, { dictionary: string; from: string; count: number }>();
    for (const r of mig.rows) for (const x of r.reasons) {
      if (x.code !== 'missing-code' || !x.segment || !x.value) continue;
      const seg = def?.segments.find((s) => s.key === x.segment);
      const d = seg && seg.kind === 'dict' ? seg.dictionary : '';
      const k = `${d}|${x.value}`;
      m.set(k, { dictionary: d, from: x.value, count: (m.get(k)?.count || 0) + 1 });
    }
    return [...m.values()];
  }, [mig, def]);
  const [to, setTo] = React.useState<Record<string, string>>({});
  return (
    <Dialog title="Карта кодов" width="max-w-xl" onClose={onClose} footer={<><Btn onClick={onClose}>Отмена</Btn><Btn tone="primary" disabled={!Object.values(to).some(Boolean)} onClick={() => onOk(pairs.filter((p) => to[`${p.dictionary}|${p.from}`]).map((p) => ({ action: 'map-code' as const, dictionary: p.dictionary, from: p.from, to: to[`${p.dictionary}|${p.from}`] })))}>Применить к позициям</Btn></>}>
      <div className="tg-muted text-xs mb-2">Код, которого нет в новом справочнике, заменяется на другой во всех позициях сразу.</div>
      {!pairs.length && <div className="tg-muted">Кодов без пары нет.</div>}
      <table className="fx-table"><thead><tr><th>Старый код</th><th>Позиций</th><th>Новый код</th></tr></thead><tbody>
        {pairs.map((p) => {
          const k = `${p.dictionary}|${p.from}`;
          return <tr key={k}><td className="tg-mono">{p.from}<span className="tg-muted text-xs"> {p.dictionary}</span></td><td className="tabular-nums">{p.count}</td>
            <td><Select value={to[k] || ''} onChange={(v) => setTo({ ...to, [k]: v })} options={[{ value: '', label: 'Не менять' }, ...((dicts[p.dictionary]?.items || []) as Array<{ code: string; name: string }>).map((i) => ({ value: i.code, label: `${i.code} · ${i.name}` }))]} aria-label={`Новый код для ${p.from}`} /></td></tr>;
        })}
      </tbody></table>
    </Dialog>
  );
}
