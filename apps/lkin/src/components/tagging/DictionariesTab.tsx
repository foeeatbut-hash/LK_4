/**
 * Справочники: список слева, таблица кодов справа (иерархия, периоды, статусы,
 * псевдонимы, замены), вставка из буфера.
 */
import React from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { Plus, Save, Trash2 } from 'lucide-react';
import { Btn, Dialog, Empty, Field, FilterSeg, IconBtn, Input, Toolbar } from '../ui';
import { useToastStore } from '../../store/toastStore';
import { useTaggingStore } from '../../store/taggingStore';
import { base, call, errorText, type DictInfo, type Overview } from '../../tagging/api';
import { parsePastedItems, validateDictionary, type DictItem } from '../../tagging/engine';
import type { Perms } from './SchemeBuilder';

type StatusFilter = 'all' | 'active' | 'deprecated' | 'retired';
const COLS = '96px minmax(130px,1.4fr) minmax(110px,1fr) 72px 88px 88px 88px 96px minmax(90px,1fr) 84px 28px';

interface Loaded { id: string; rev: number; projectId: string | null; items: DictItem[]; name: string; external: boolean; usedIn: Array<{ scheme: string; segment: string }> }

export function DictionariesTab({ projectId, overview, perms, onChanged }: { projectId: string; overview: Overview; perms: Perms; onChanged: () => void }) {
  const toast = useToastStore((s) => s.addToast);
  const reloadDicts = useTaggingStore((s) => s.reloadDicts);
  const [sel, setSel] = React.useState(overview.dictionaries[0]?.id || '');
  const [data, setData] = React.useState<Loaded | null>(null);
  const [items, setItems] = React.useState<DictItem[]>([]);
  const [saved, setSaved] = React.useState('');
  const [q, setQ] = React.useState('');
  const [st, setSt] = React.useState<StatusFilter>('all');
  const [err, setErr] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [creating, setCreating] = React.useState(false);
  const [collapsed, setCollapsed] = React.useState<Set<string>>(new Set());
  const scroller = React.useRef<HTMLDivElement>(null);

  const load = React.useCallback(async (id: string) => {
    if (!id) return;
    setErr('');
    try {
      const r = await call<{ id: string; rev: number; projectId: string | null; dictionary: { name: string; external: boolean; items: DictItem[] }; usedIn: Loaded['usedIn'] }>('GET', `${base(projectId)}/dictionaries/${id}`);
      setData({ id: r.id, rev: r.rev, projectId: r.projectId, items: r.dictionary.items, name: r.dictionary.name, external: r.dictionary.external, usedIn: r.usedIn });
      setItems(r.dictionary.items); setSaved(JSON.stringify(r.dictionary.items));
    } catch (e) { setErr(errorText(e)); }
  }, [projectId]);
  React.useEffect(() => { void load(sel); }, [sel, load]);
  React.useEffect(() => { if (!sel && overview.dictionaries[0]) setSel(overview.dictionaries[0].id); }, [overview.dictionaries, sel]);

  const dirty = JSON.stringify(items) !== saved;
  const codes = React.useMemo(() => new Map(items.map((i, n) => [i.code.toUpperCase(), n])), [items]);
  const depthOf = React.useCallback((it: DictItem): number => { let d = 0; let cur: DictItem | undefined = it; const seen = new Set<string>(); while (cur?.parent && d < 8) { if (seen.has(cur.code)) break; seen.add(cur.code); const n: number | undefined = codes.get(cur.parent.toUpperCase()); cur = n === undefined ? undefined : items[n]; if (cur) d++; } return d; }, [codes, items]);

  const view = React.useMemo(() => {
    const kids = new Map<number, number[]>();
    const roots: number[] = [];
    items.forEach((it, n) => {
      const p = it.parent ? codes.get(it.parent.toUpperCase()) : undefined;
      if (p === undefined || p === n) roots.push(n); else (kids.get(p) || kids.set(p, []).get(p)!).push(n);
    });
    const order: number[] = [];
    const seen = new Set<number>();
    const walk = (n: number, hidden: boolean) => {
      if (seen.has(n)) return;
      seen.add(n);
      if (!hidden) order.push(n);
      for (const c of kids.get(n) || []) walk(c, hidden || collapsed.has(items[n].code));
    };
    roots.forEach((r) => walk(r, false));
    items.forEach((_, n) => { if (!seen.has(n)) walk(n, false); }); // циклы родителей остаются видимыми
    const needle = q.trim().toUpperCase();
    return order.filter((n) => {
      const it = items[n];
      if (st !== 'all' && (it.status || 'active') !== st) return false;
      return !needle || it.code.toUpperCase().includes(needle) || it.name.toUpperCase().includes(needle) || (it.nameEn || '').toUpperCase().includes(needle) || (it.aliases || []).some((a) => a.toUpperCase().includes(needle));
    });
  }, [items, codes, q, st, collapsed]);

  const virt = useVirtualizer({ count: view.length, getScrollElement: () => scroller.current, estimateSize: () => 32, overscan: 12 });
  const issues = React.useMemo(() => validateDictionary({ code: '', name: '', items }), [items]);
  const counts = React.useMemo(() => ({ all: items.length, active: items.filter((i) => !i.status || i.status === 'active').length, deprecated: items.filter((i) => i.status === 'deprecated').length, retired: items.filter((i) => i.status === 'retired').length }), [items]);
  const readOnly = !perms.scheme;
  const set = (n: number, patch: Partial<DictItem>) => setItems((l) => l.map((it, i) => (i === n ? { ...it, ...patch } : it)));

  const onPaste = (e: React.ClipboardEvent) => {
    if (readOnly || (e.target as HTMLElement).tagName === 'INPUT' || (e.target as HTMLElement).tagName === 'TEXTAREA') return;
    const text = e.clipboardData.getData('text');
    if (!text.trim()) return;
    e.preventDefault();
    const { items: fresh, skipped } = parsePastedItems(text);
    const have = new Set(items.map((i) => i.code.toUpperCase()));
    const add = fresh.filter((i) => !have.has(i.code.toUpperCase()));
    setItems([...items, ...add]);
    toast(`Вставлено кодов: ${add.length}${fresh.length - add.length ? `, уже были: ${fresh.length - add.length}` : ''}${skipped.length ? `, пропущено строк: ${skipped.length}` : ''}`, add.length ? 'success' : 'info');
  };

  const save = async () => {
    if (!data) return;
    setBusy(true);
    try {
      await call('PUT', `${base(projectId)}/dictionaries/${data.id}`, { items, name: data.name, external: data.external, rev: data.rev });
      toast('Справочник сохранён', 'success');
      await load(data.id); await reloadDicts(); onChanged();
    } catch (e) { toast(errorText(e), 'error'); } finally { setBusy(false); }
  };

  const remove = async () => {
    if (!data || !window.confirm(`Удалить справочник «${data.name}»?`)) return;
    try { await call('DELETE', `${base(projectId)}/dictionaries/${data.id}`); toast('Справочник удалён', 'success'); setSel(''); setData(null); onChanged(); } catch (e) { toast(errorText(e), 'error'); }
  };

  const mine = overview.dictionaries.filter((d) => d.projectId);
  const lib = overview.dictionaries.filter((d) => !d.projectId);
  const item = (d: DictInfo) => <button key={d.id} title={d.name} type="button" className="fx-li" aria-current={d.id === sel} onClick={() => { if (dirty && !window.confirm('Есть несохранённые изменения. Перейти?')) return; setSel(d.id); }}><span className="truncate">{d.name}</span><span className="fx-n">{d.count}</span></button>;

  return (
    <div className="tg-split">
      <aside className="fx-side">
        <div className="flex items-center justify-between px-2 pb-2"><span className="fx-gh !px-0">Справочники</span>{perms.scheme && <Btn tone="ghost" size="sm" onClick={() => setCreating(true)}><Plus size={14} />Создать</Btn>}</div>
        {mine.map(item)}
        {!!lib.length && <div className="fx-gh mt-2">Общая библиотека</div>}
        {lib.map(item)}
      </aside>
      <div className="flex flex-col min-w-0 min-h-0" onPaste={onPaste}>
        {!overview.dictionaries.length && <div className="p-4"><Empty title="Справочников нет" text="Справочник — список допустимых кодов сегмента. Создайте его или вставьте таблицу из Excel: код, название, English."><Btn tone="primary" onClick={() => setCreating(true)} disabled={!perms.scheme}>Создать справочник</Btn></Empty></div>}
        {err && <div className="p-4"><div className="tg-issue" data-sev="error">{err}<Btn size="sm" className="ml-2" onClick={() => load(sel)}>Повторить</Btn></div></div>}
        {data && (
          <>
            <Toolbar>
              <Input className="!w-64" placeholder="Поиск по коду и названию" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Поиск" />
              <FilterSeg<StatusFilter> label="Статус кода" value={st} onChange={setSt} options={[{ value: 'all', label: 'Все', count: counts.all }, { value: 'active', label: 'Действуют', count: counts.active }, { value: 'deprecated', label: 'Устарели', count: counts.deprecated }, { value: 'retired', label: 'Выведены', count: counts.retired }]} />
              <div className="ml-auto flex items-center gap-2">
                {data.usedIn.length > 0 && <span className="tg-muted text-xs" title="Сегменты схем, использующие справочник">Используется в сегментах: {data.usedIn.length}</span>}
                {perms.scheme && <Btn onClick={() => setItems([{ code: '', name: '' }, ...items])}><Plus size={14} />Код</Btn>}
                {perms.scheme && <Btn tone="danger" onClick={remove} disabled={data.usedIn.length > 0} title={data.usedIn.length ? 'На справочник ссылаются схемы' : undefined}><Trash2 size={14} /></Btn>}
                {perms.scheme && <Btn tone="primary" onClick={save} disabled={!dirty || busy || issues.some((i) => i.severity === 'error')}><Save size={14} />Сохранить</Btn>}
              </div>
            </Toolbar>
            {issues.length > 0 && <div className="px-4 pt-2">{issues.slice(0, 3).map((i, n) => <div key={n} className="tg-issue" data-sev="error">{i.message}</div>)}{issues.length > 3 && <div className="tg-muted text-xs">И ещё {issues.length - 3}</div>}</div>}
            <div className="grid text-xs font-medium tg-muted h-7 items-center border-b border-[var(--flux-line)] bg-[var(--flux-bg)] px-2" style={{ gridTemplateColumns: COLS }}>
              <span>Код</span><span>Название</span><span>English</span><span>Родитель</span><span>Группа</span><span>Действует с</span><span>по</span><span>Статус</span><span>Псевдонимы</span><span>Заменён на</span><span />
            </div>
            <div ref={scroller} className="flex-1 min-h-0 overflow-auto" tabIndex={0} aria-label="Коды справочника. Вставьте таблицу из Excel сочетанием Ctrl+V">
              {!view.length && <div className="p-4 tg-muted">{items.length ? 'Ничего не найдено.' : 'Справочник пуст. Вставьте таблицу из Excel (Ctrl+V): код, название, English, родитель.'}</div>}
              <div style={{ height: virt.getTotalSize(), position: 'relative' }}>
                {virt.getVirtualItems().map((v) => {
                  const n = view[v.index];
                  const it = items[n];
                  const depth = depthOf(it);
                  const hasKids = items.some((x) => x.parent && x.parent.toUpperCase() === it.code.toUpperCase());
                  const bad = issues.some((i) => i.value && i.value.toUpperCase() === it.code.toUpperCase());
                  return (
                    <div key={n} className="grid items-center px-2 border-b border-[var(--flux-line)] hover:bg-[var(--flux-hover)]" style={{ gridTemplateColumns: COLS, position: 'absolute', top: 0, left: 0, right: 0, height: 32, transform: `translateY(${v.start}px)` }}>
                      <div className="flex items-center" style={{ paddingLeft: depth * 14 }}>
                        {hasKids ? <button type="button" className="w-4 text-xs tg-muted" aria-label={collapsed.has(it.code) ? 'Развернуть' : 'Свернуть'} onClick={() => setCollapsed((s) => { const x = new Set(s); x.has(it.code) ? x.delete(it.code) : x.add(it.code); return x; })}>{collapsed.has(it.code) ? '▸' : '▾'}</button> : <span className="w-4" />}
                        <input disabled={readOnly} className={`tg-mono bg-transparent w-full h-7 px-1 rounded border ${bad ? 'border-[var(--flux-bad)]' : 'border-transparent focus:border-[var(--flux-focus)]'}`} value={it.code} onChange={(e) => set(n, { code: e.target.value })} aria-label="Код" />
                      </div>
                      <Cell disabled={readOnly} value={it.name} onChange={(v2) => set(n, { name: v2 })} />
                      <Cell disabled={readOnly} value={it.nameEn || ''} onChange={(v2) => set(n, { nameEn: v2 || undefined })} />
                      <Cell mono disabled={readOnly} value={it.parent || ''} onChange={(v2) => set(n, { parent: v2 || undefined })} />
                      <Cell disabled={readOnly} value={it.group || ''} onChange={(v2) => set(n, { group: v2 || undefined })} />
                      <Cell mono disabled={readOnly} value={it.validFrom || ''} onChange={(v2) => set(n, { validFrom: v2 || undefined })} />
                      <Cell mono disabled={readOnly} value={it.validTo || ''} onChange={(v2) => set(n, { validTo: v2 || undefined })} />
                      <select disabled={readOnly} className="bg-transparent h-7 text-[13px] rounded border border-transparent focus:border-[var(--flux-focus)]" value={it.status || 'active'} onChange={(e) => set(n, { status: e.target.value === 'active' ? undefined : (e.target.value as DictItem['status']) })} aria-label="Статус">
                        <option value="active">Действует</option><option value="deprecated">Устарел</option><option value="retired">Выведен</option>
                      </select>
                      <Cell mono disabled={readOnly} value={(it.aliases || []).join(', ')} onChange={(v2) => set(n, { aliases: v2.split(',').map((x) => x.trim()).filter(Boolean) })} />
                      <Cell mono disabled={readOnly} value={it.replacedBy || ''} onChange={(v2) => set(n, { replacedBy: v2 || undefined })} />
                      {!readOnly ? <IconBtn label="Убрать код" onClick={() => setItems(items.filter((_, i) => i !== n))}><Trash2 size={14} /></IconBtn> : <span />}
                    </div>
                  );
                })}
              </div>
            </div>
          </>
        )}
      </div>
      {creating && <CreateDict projectId={projectId} onClose={() => setCreating(false)} onCreated={(id) => { setCreating(false); onChanged(); setSel(id); }} />}
    </div>
  );
}

function Cell({ value, onChange, mono, disabled, type }: { value: string; onChange: (v: string) => void; mono?: boolean; disabled?: boolean; type?: string }) {
  return <input type={type} title={value} disabled={disabled} className={`${mono ? 'tg-mono text-xs' : ''} bg-transparent w-full h-7 px-1 rounded border border-transparent focus:border-[var(--flux-focus)] min-w-0`} value={value} onChange={(e) => onChange(e.target.value)} />;
}

function CreateDict({ projectId, onClose, onCreated }: { projectId: string; onClose: () => void; onCreated: (id: string) => void }) {
  const toast = useToastStore((s) => s.addToast);
  const [name, setName] = React.useState('');
  const [code, setCode] = React.useState('');
  const go = async () => {
    try { const r = await call<{ id: string }>('POST', `${base(projectId)}/dictionaries`, { name: name || code, code }); toast('Справочник создан', 'success'); onCreated(r.id); } catch (e) { toast(errorText(e), 'error'); }
  };
  return (
    <Dialog title="Новый справочник" onClose={onClose} footer={<><Btn onClick={onClose}>Отмена</Btn><Btn tone="primary" onClick={go} disabled={!code.trim()}>Создать</Btn></>}>
      <div className="flex flex-col gap-3">
        <Field label="Название"><Input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Например, Функции арматуры" /></Field>
        <Field label="Код" hint="Латиница, цифры и «_»; на него ссылаются сегменты схем"><Input className="tg-mono" value={code} onChange={(e) => setCode(e.target.value)} placeholder="valve_functions" /></Field>
      </div>
    </Dialog>
  );
}
