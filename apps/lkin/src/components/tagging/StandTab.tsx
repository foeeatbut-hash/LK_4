/**
 * Стенд: плотная таблица позиций с колонками сегментов, клавиатурой, правкой на месте,
 * маркерами исключений и ошибок, карточкой позиции справа. Позиции стенда тестовые:
 * настоящие теги проекта здесь не меняются.
 */
import React from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { Download, FileUp, Lock, Plus, Trash2 } from 'lucide-react';
import { Btn, Dialog, Empty, Field, FilterSeg, Input, Select, Toolbar } from '../ui';
import { useToastStore } from '../../store/toastStore';
import { useTaggingStore } from '../../store/taggingStore';
import { base, call, errorText, type ItemRow, type ItemsResponse, type Overview, type SchemeDetail } from '../../tagging/api';
import { composeTag, type SchemeDef, type Segment } from '../../tagging/engine';
import { TagText } from './TagStrip';
import { ItemPanel } from './ItemPanel';
import { ImportWizard } from './ImportWizard';

type Filter = 'all' | 'errors' | 'exceptions' | 'frozen';
const WIDTH: Record<string, number> = { dict: 92, seq: 76, text: 96, derived: 104, parent: 170, fixed: 56 };

export interface StandPerms { edit: boolean; override: boolean }

export function StandTab({ projectId, overview, perms, onChanged }: { projectId: string; overview: Overview; perms: StandPerms; onChanged: () => void }) {
  const toast = useToastStore((s) => s.addToast);
  const dicts = useTaggingStore((s) => s.dicts);
  const [res, setRes] = React.useState<ItemsResponse | null>(null);
  const [err, setErr] = React.useState('');
  const [loading, setLoading] = React.useState(true);
  const [defs, setDefs] = React.useState<Record<string, Record<string, SchemeDef>>>({});
  const [type, setType] = React.useState('');
  const [q, setQ] = React.useState('');
  const [filter, setFilter] = React.useState<Filter>('all');
  const [selId, setSelId] = React.useState('');
  const [checked, setChecked] = React.useState<Set<string>>(new Set());
  const [cell, setCell] = React.useState({ r: 0, c: 0 });
  const [edit, setEdit] = React.useState<{ r: number; c: number; text: string } | null>(null);
  const [adding, setAdding] = React.useState(false);
  const [importing, setImporting] = React.useState(false);
  const scroller = React.useRef<HTMLDivElement>(null);
  const search = React.useRef<HTMLInputElement>(null);

  const load = React.useCallback(async () => {
    try {
      const r = await call<ItemsResponse>('GET', `${base(projectId)}/items?limit=20000`);
      setRes(r); setErr('');
    } catch (e) { setErr(errorText(e)); } finally { setLoading(false); }
  }, [projectId]);
  React.useEffect(() => { setLoading(true); void load(); }, [load]);

  // определения схем, по которым созданы позиции
  React.useEffect(() => {
    const ids = [...new Set(overview.bindings.map((b) => b.schemeId))];
    let off = false;
    Promise.all(ids.map((id) => call<SchemeDetail>('GET', `${base(projectId)}/schemes/${id}`).then((d) => [id, Object.fromEntries(d.versions.map((v) => [v.version, v.definition]))] as const).catch(() => null)))
      .then((list) => { if (!off) setDefs(Object.fromEntries(list.filter((x): x is NonNullable<typeof x> => !!x))); });
    return () => { off = true; };
  }, [projectId, overview.bindings]);

  const types = React.useMemo(() => {
    const m = new Map<string, number>();
    for (const i of res?.items || []) m.set(i.objectType, (m.get(i.objectType) || 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [res]);
  React.useEffect(() => { if (!type && types.length) setType(types[0][0]); }, [types, type]);

  const defOfItem = React.useCallback((i: ItemRow): SchemeDef | null => (i.schemeId ? defs[i.schemeId]?.[i.schemeVersion] || Object.values(defs[i.schemeId] || {}).slice(-1)[0] || null : null), [defs]);
  const typeDef = React.useMemo(() => {
    const first = res?.items.find((i) => i.objectType === type);
    return first ? defOfItem(first) : null;
  }, [res, type, defOfItem]);
  const segCols: Segment[] = React.useMemo(() => (typeDef ? typeDef.segments.filter((s) => s.kind !== 'fixed') : []), [typeDef]);

  const rows = React.useMemo(() => {
    let list = (res?.items || []).filter((i) => !type || type === '*' || i.objectType === type);
    const needle = q.trim().toUpperCase();
    if (needle) list = list.filter((i) => i.tag.toUpperCase().includes(needle) || Object.values(i.attrs).some((v) => String(v).toUpperCase().includes(needle)) || Object.values(i.values).some((v) => String(v).toUpperCase() === needle));
    if (filter === 'errors') list = list.filter((i) => i.issues.some((x) => x.severity === 'error'));
    if (filter === 'exceptions') list = list.filter((i) => i.override);
    if (filter === 'frozen') list = list.filter((i) => i.status === 'frozen' || i.status === 'issued');
    return list;
  }, [res, type, q, filter]);

  const typeScoped = (res?.items || []).filter((i) => !type || type === '*' || i.objectType === type);
  const cnt = {
    all: typeScoped.length, errors: typeScoped.filter((i) => i.issues.some((x) => x.severity === 'error')).length,
    exceptions: typeScoped.filter((i) => i.override).length, frozen: typeScoped.filter((i) => i.status === 'frozen' || i.status === 'issued').length,
  };

  const cols = segCols.length && type !== '*' ? ['tag', ...segCols.map((s) => s.key), 'status', 'ver'] : ['tag', 'type', 'ver', 'status', 'issues'];
  const template = `32px 220px ${segCols.length && type !== '*' ? segCols.map((s) => `${WIDTH[s.kind] || 96}px`).join(' ') + ' 100px 64px 1fr' : '110px 70px 100px minmax(260px,1fr)'}`;
  const colCount = cols.length;

  const virt = useVirtualizer({ count: rows.length, getScrollElement: () => scroller.current, estimateSize: () => 32, overscan: 14 });
  const sel = rows.find((r) => r.id === selId) || res?.items.find((r) => r.id === selId) || null;
  const selDef = sel ? defOfItem(sel) : null;

  const editable = (item: ItemRow, c: number): Segment | null => {
    if (!perms.edit || c < 1 || c > segCols.length || type === '*') return null;
    const s = segCols[c - 1];
    if (!s || s.kind === 'derived' || s.kind === 'parent') return null;
    if (item.status === 'frozen' || item.status === 'issued' || item.override?.mode === 'tag') return null;
    return s;
  };

  const commit = async (r: number, c: number, text: string, move: 'down' | 'right' | 'none') => {
    const item = rows[r];
    const seg = item && editable(item, c);
    setEdit(null);
    if (item && seg && text.trim() !== (item.values[seg.key] ?? '')) {
      try {
        await call('PATCH', `${base(projectId)}/items/${item.id}`, { values: { [seg.key]: text.trim() }, rev: item.rev });
        await load(); onChanged();
      } catch (e) { toast(errorText(e), 'error'); }
    }
    if (move === 'down') setCell({ r: Math.min(rows.length - 1, r + 1), c });
    if (move === 'right') setCell({ r, c: Math.min(colCount - 1, c + 1) });
    scroller.current?.focus();
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (edit) return;
    const t = e.target as HTMLElement;
    if (t.tagName === 'INPUT' || t.tagName === 'SELECT') return;
    const { r, c } = cell;
    const go = (nr: number, nc: number) => { e.preventDefault(); const rr = Math.max(0, Math.min(rows.length - 1, nr)); setCell({ r: rr, c: Math.max(0, Math.min(colCount - 1, nc)) }); virt.scrollToIndex(rr); };
    const item = rows[r];
    switch (e.key) {
      case 'ArrowDown': return go(r + 1, c);
      case 'ArrowUp': return go(r - 1, c);
      case 'ArrowRight': return go(r, c + 1);
      case 'ArrowLeft': return go(r, c - 1);
      case 'PageDown': return go(r + 10, c);
      case 'PageUp': return go(r - 10, c);
      case 'Home': return go(e.ctrlKey ? 0 : r, 0);
      case 'End': return go(e.ctrlKey ? rows.length - 1 : r, colCount - 1);
      case 'Escape': if (selId) { e.preventDefault(); setSelId(''); } else if (checked.size) setChecked(new Set()); return;
      case '/': e.preventDefault(); search.current?.focus(); return;
      case ' ': if (item) { e.preventDefault(); setChecked((s) => { const n = new Set(s); n.has(item.id) ? n.delete(item.id) : n.add(item.id); return n; }); } return;
      case 'Enter': case 'F2': {
        if (!item) return;
        e.preventDefault();
        const seg = editable(item, c);
        if (seg) setEdit({ r, c, text: item.values[seg.key] ?? '' }); else setSelId(item.id);
        return;
      }
      default:
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd' && item) {
          e.preventDefault();
          const above = rows[r - 1];
          const seg = editable(item, c);
          if (above && seg) void commit(r, c, above.values[seg.key] ?? '', 'none');
          return;
        }
        if (item && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
          const seg = editable(item, c);
          if (seg) { e.preventDefault(); setEdit({ r, c, text: e.key }); }
        }
    }
  };

  const bulk = async (action: 'delete' | 'frozen' | 'active') => {
    const ids = [...checked];
    if (action === 'delete' && !window.confirm(`Удалить позиций: ${ids.length}?`)) return;
    try {
      await call('POST', `${base(projectId)}/items/bulk`, action === 'delete' ? { ids, action } : { ids, action: 'status', status: action });
      setChecked(new Set()); await load(); onChanged();
    } catch (e) { toast(errorText(e), 'error'); }
  };

  const exportXlsx = async () => {
    try {
      const r = await fetch(`${base(projectId)}/export.xlsx`);
      if (!r.ok) throw new Error(`Ошибка сервера: ${r.status}`);
      const url = URL.createObjectURL(await r.blob());
      const a = document.createElement('a'); a.href = url; a.download = 'tagging-stand.xlsx'; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    } catch (e) { toast(errorText(e), 'error'); }
  };

  const markers = (i: ItemRow) => {
    const out: React.ReactNode[] = [];
    const hasErr = i.issues.some((x) => x.severity === 'error');
    if (hasErr) out.push(<span key="e" className="tg-dot" data-k="bad" title={i.issues.find((x) => x.severity === 'error')?.message} />);
    else if (i.issues.length) out.push(<span key="w" className="tg-dot" data-k="warn" title={i.issues[0].message} />);
    if (i.override) out.push(<span key="o" className="tg-dot" data-k="info" title={`Исключение: ${i.override.reason}`} />);
    if (i.status === 'frozen' || i.status === 'issued') out.push(<Lock key="l" size={12} className="tg-muted" aria-label="Заморожена" />);
    return out;
  };

  if (loading) return <div className="p-4">{Array.from({ length: 8 }, (_, n) => <div key={n} className="tg-skeleton" />)}</div>;
  if (err) return <div className="p-4"><div className="tg-issue" data-sev="error">{err}<Btn size="sm" className="ml-2" onClick={() => { setLoading(true); void load(); }}>Повторить</Btn></div></div>;
  if (res && !res.items.length) {
    return (
      <div className="p-4"><Empty title="На стенде нет позиций" text="Добавьте позицию, чтобы проверить схему, или загрузите существующие теги из Excel и посмотрите, как они разбираются.">
        <div className="flex gap-2 mt-2"><Btn tone="primary" onClick={() => setAdding(true)} disabled={!perms.edit}>Добавить позицию</Btn><Btn onClick={() => setImporting(true)} disabled={!perms.edit}>Ввоз из файла</Btn></div>
      </Empty>
      {adding && <AddItem projectId={projectId} overview={overview} defs={defs} onClose={() => setAdding(false)} onDone={async () => { setAdding(false); await load(); onChanged(); }} />}
      {importing && <ImportWizard projectId={projectId} overview={overview} onClose={() => setImporting(false)} onDone={async () => { setImporting(false); await load(); onChanged(); }} />}
      </div>
    );
  }

  const headLabel = (k: string) => (k === 'tag' ? 'Тег' : k === 'type' ? 'Тип' : k === 'ver' ? 'Схема' : k === 'status' ? 'Статус' : k === 'issues' ? 'Замечания' : segCols.find((s) => s.key === k)?.label || k);

  return (
    <div className="flex flex-col min-h-0 flex-1">
      <Toolbar>
        <Input ref={search} className="!w-56" placeholder="Поиск по тегу и значению ( / )" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Поиск" />
        <Select className="!w-44" value={type} onChange={(v) => { setType(v); setCell({ r: 0, c: 0 }); }} aria-label="Тип объекта" options={[{ value: '*', label: `Все типы · ${res?.items.length || 0}` }, ...types.map(([t, n]) => ({ value: t, label: `${t} · ${n}` }))]} />
        <FilterSeg<Filter> label="Фильтр позиций" value={filter} onChange={setFilter} options={[{ value: 'all', label: 'Все', count: cnt.all }, { value: 'errors', label: 'С ошибками', count: cnt.errors }, { value: 'exceptions', label: 'Исключения', count: cnt.exceptions }, { value: 'frozen', label: 'Заморожены', count: cnt.frozen }]} />
        <div className="ml-auto flex items-center gap-2">
          {checked.size > 0 && <><span className="tg-muted">Выбрано {checked.size}</span>
            {perms.edit && <><Btn onClick={() => bulk('frozen')}>Заморозить</Btn><Btn onClick={() => bulk('active')}>Снять заморозку</Btn><Btn tone="danger" onClick={() => bulk('delete')}><Trash2 size={14} /></Btn></>}
            <span className="fx-vsep" /></>}
          <Btn tone="ghost" onClick={exportXlsx}><Download size={14} />Вывод xlsx</Btn>
          {perms.edit && <Btn onClick={() => setImporting(true)}><FileUp size={14} />Ввоз из файла</Btn>}
          {perms.edit && <Btn tone="primary" onClick={() => setAdding(true)}><Plus size={14} />Позиция</Btn>}
        </div>
      </Toolbar>
      {res && (res.summary.duplicates > 0 || res.summary.gaps > 0) && (
        <div className="px-4 py-1 text-xs tg-muted border-b border-[var(--flux-line)]">
          {res.summary.duplicates > 0 && <>Повторяющихся тегов: {res.summary.duplicates}. </>}{res.summary.gaps > 0 && <>Областей с пропусками в нумерации: {res.summary.gaps}.</>}
        </div>
      )}
      <div className="flex-1 min-h-0 grid" style={{ gridTemplateColumns: sel ? 'minmax(0,1fr) 380px' : 'minmax(0,1fr)' }}>
        <div ref={scroller} className="tg-grid" tabIndex={0} onKeyDown={onKey} role="grid" aria-rowcount={rows.length} aria-label="Позиции стенда">
          <div className="tg-grid-head" style={{ gridTemplateColumns: template }} role="row">
            <span className="tg-cell" />
            {cols.map((k) => <span key={k} className="tg-cell">{headLabel(k)}</span>)}
          </div>
          {!rows.length && <div className="p-4 tg-muted">Ничего не найдено. {q && <Btn size="sm" onClick={() => setQ('')}>Сбросить поиск</Btn>}</div>}
          <div style={{ height: virt.getTotalSize(), position: 'relative', minWidth: 'max-content' }}>
            {virt.getVirtualItems().map((v) => {
              const it = rows[v.index];
              return (
                <div key={it.id} role="row" aria-selected={it.id === selId} aria-rowindex={v.index + 1} className="tg-grid-row" style={{ gridTemplateColumns: template, transform: `translateY(${v.start}px)`, top: 0 }}
                  onClick={(e) => { setCell({ r: v.index, c: cell.c }); if (e.ctrlKey || e.metaKey) setChecked((s) => { const n = new Set(s); n.has(it.id) ? n.delete(it.id) : n.add(it.id); return n; }); else setSelId(it.id); }}>
                  <span className="tg-cell gap-1 !px-1 justify-center">{markers(it)}</span>
                  {cols.map((k, ci) => {
                    const active = cell.r === v.index && cell.c === ci;
                    const editing = edit && edit.r === v.index && edit.c === ci;
                    const seg = segCols.find((s) => s.key === k);
                    let content: React.ReactNode;
                    if (k === 'tag') content = <TagText tag={it.tag} />;
                    else if (k === 'type') content = it.objectType;
                    else if (k === 'ver') content = <span className="tg-mono text-xs tg-muted">{it.schemeVersion}</span>;
                    else if (k === 'status') content = <span className="text-xs">{it.status === 'frozen' ? 'Заморожена' : it.status === 'issued' ? 'Выпущена' : it.status === 'draft' ? 'Черновик' : it.status === 'retired' ? 'Снята' : 'Действует'}</span>;
                    else if (k === 'issues') content = <span className="tg-trunc text-xs tg-muted" title={it.issues.map((x) => x.message).join('\n')}>{it.issues[0]?.message || ''}</span>;
                    else content = seg ? <span className={`tg-mono ${it.issues.some((x) => x.segment === k && x.severity === 'error') ? 'text-[var(--flux-bad-text)]' : ''}`}>{it.values[k] ?? ''}</span> : null;
                    return (
                      <span key={k} className="tg-cell" role="gridcell" data-active={active || undefined} onDoubleClick={() => { const s2 = editable(it, ci); if (s2) setEdit({ r: v.index, c: ci, text: it.values[s2.key] ?? '' }); }}>
                        {editing
                          ? <input autoFocus value={edit!.text} onChange={(e) => setEdit({ ...edit!, text: e.target.value })} onFocus={(e) => { const l = e.target.value.length; e.target.setSelectionRange(l, l); }}
                              onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); void commit(v.index, ci, edit!.text, 'down'); } else if (e.key === 'Tab') { e.preventDefault(); void commit(v.index, ci, edit!.text, 'right'); } else if (e.key === 'Escape') { e.preventDefault(); setEdit(null); scroller.current?.focus(); } }}
                              onBlur={() => { if (edit) void commit(v.index, ci, edit.text, 'none'); }} aria-label="Значение сегмента" />
                          : content}
                      </span>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>
        {sel && <ItemPanel projectId={projectId} item={sel} def={selDef} dicts={dicts} canEdit={perms.edit} canOverride={perms.override} onClose={() => setSelId('')} onChanged={async () => { await load(); onChanged(); }} />}
      </div>
      <div className="px-4 h-7 flex items-center gap-4 text-xs tg-muted border-t border-[var(--flux-line)]">
        <span>{rows.length} из {res?.items.length}</span>
        <span><span className="tg-kbd">↑↓←→</span> ячейки</span><span><span className="tg-kbd">Enter</span> правка</span><span><span className="tg-kbd">Ctrl</span>+<span className="tg-kbd">D</span> как выше</span><span><span className="tg-kbd">Пробел</span> отметить</span><span><span className="tg-kbd">/</span> поиск</span>
      </div>
      {adding && <AddItem projectId={projectId} overview={overview} defs={defs} onClose={() => setAdding(false)} onDone={async () => { setAdding(false); await load(); onChanged(); }} />}
      {importing && <ImportWizard projectId={projectId} overview={overview} onClose={() => setImporting(false)} onDone={async () => { setImporting(false); await load(); onChanged(); }} />}
    </div>
  );
}

function AddItem({ projectId, overview, defs, onClose, onDone }: { projectId: string; overview: Overview; defs: Record<string, Record<string, SchemeDef>>; onClose: () => void; onDone: () => void }) {
  const toast = useToastStore((s) => s.addToast);
  const dicts = useTaggingStore((s) => s.dicts);
  const [objectType, setObjectType] = React.useState(overview.bindings[0]?.objectType || '');
  const bind = overview.bindings.find((b) => b.objectType === objectType);
  const detailDefs = bind ? defs[bind.schemeId] : undefined;
  const def = detailDefs ? Object.values(detailDefs).slice(-1)[0] : null;
  const [values, setValues] = React.useState<Record<string, string>>({});
  const [parentTag, setParentTag] = React.useState('');
  const [issues, setIssues] = React.useState<Array<{ message: string }>>([]);
  const [busy, setBusy] = React.useState(false);
  const preview = React.useMemo(() => (def ? composeTag(def, dicts, { values, parentTag: parentTag || undefined }) : null), [def, dicts, values, parentTag]);
  const hasParent = !!def?.segments.some((s) => s.kind === 'parent');
  const go = async () => {
    setBusy(true); setIssues([]);
    try {
      let parentId: string | undefined;
      if (hasParent && parentTag) {
        const r = await call<ItemsResponse>('GET', `${base(projectId)}/items?q=${encodeURIComponent(parentTag)}&limit=5`);
        parentId = r.items.find((i) => i.tag.toUpperCase() === parentTag.toUpperCase())?.id;
      }
      await call('POST', `${base(projectId)}/items`, { objectType, values, parentId });
      toast('Позиция добавлена', 'success');
      onDone();
    } catch (e: any) { setIssues(e?.issues?.length ? e.issues : [{ message: errorText(e) }]); } finally { setBusy(false); }
  };
  return (
    <Dialog title="Новая позиция" onClose={onClose} busy={busy} footer={<><Btn onClick={onClose}>Отмена</Btn><Btn tone="primary" onClick={go} disabled={busy || !def}>Создать</Btn></>}>
      <div className="flex flex-col gap-3">
        <Field label="Тип объекта"><Select value={objectType} onChange={(v) => { setObjectType(v); setValues({}); }} options={overview.bindings.map((b) => ({ value: b.objectType, label: `${b.objectType} · ${overview.schemes.find((s) => s.id === b.schemeId)?.name || ''}` }))} /></Field>
        {def && def.segments.filter((s) => s.kind === 'dict' || s.kind === 'text' || s.kind === 'seq').map((s) => (
          <Field key={s.key} label={s.label} hint={s.kind === 'seq' ? 'Пусто — номер выдаст счётчик' : s.hint}>
            <Input className="tg-mono" list={s.kind === 'dict' ? `ad-${s.key}` : undefined} value={values[s.key] ?? ''} onChange={(e) => setValues({ ...values, [s.key]: e.target.value })} />
            {s.kind === 'dict' && <datalist id={`ad-${s.key}`}>{(dicts[s.dictionary]?.items || []).map((i) => <option key={i.code} value={i.code}>{i.name}</option>)}</datalist>}
          </Field>
        ))}
        {hasParent && <Field label="Тег родителя"><Input className="tg-mono" value={parentTag} onChange={(e) => setParentTag(e.target.value)} /></Field>}
        <div className="p-3 border border-[var(--flux-line)] rounded-md"><div className="tg-muted text-xs">Тег</div><div className="tg-mono text-[15px]">{preview?.tag || <span className="tg-faint">{preview?.preview}</span>}</div></div>
        {issues.map((i, n) => <div key={n} className="tg-issue" data-sev="error">{i.message}</div>)}
      </div>
    </Dialog>
  );
}
