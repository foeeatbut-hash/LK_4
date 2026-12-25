/**
 * Чем управляет шкаф. Внутри установки программа находит связи сама, отдельно стоящему
 * шкафу их отмечает человек. По этим связям в бланк шкафа попадает его оборудование.
 */
import React from 'react';
import { Search } from 'lucide-react';
import type { BlankData, BlankLinkOrigin, BlankPick } from '../../../office/blank/types';
import { useModalStore } from '../../store/modalStore';
import { useToastStore } from '../../store/toastStore';
import { Btn, Empty, Input, Select, Switch } from '../ui';
import { count, type BlanksApi } from './api';
import { byTag, findPicks, NOTHING, type Picked } from './pick';
import PositionList, { type PositionColumn } from './PositionList';

const ORIGIN: Record<BlankLinkOrigin, string> = { hand: 'отмечено вручную', canvas: 'из схемы', inside: 'внутри установки' };
const DRIVES = ['ШКАФ'];
const same = (a: Set<string>, b: Set<string>) => a.size === b.size && [...a].every((x) => b.has(x));

export default function LinksView({ api, data, canEdit, onChanged }: { api: BlanksApi; data: BlankData; canEdit: boolean; onChanged: () => void }) {
  const addToast = useToastStore((s) => s.addToast);
  const sorted = React.useMemo(() => [...data.positions].sort(byTag), [data.positions]);
  const drives = React.useMemo(() => { const own = sorted.filter((p) => DRIVES.includes(p.cls)); return own.length ? own : sorted.filter((p) => p.links); }, [sorted]);
  const [find, setFind] = React.useState('');
  const [from, setFrom] = React.useState('');
  const [origins, setOrigins] = React.useState<Map<string, BlankLinkOrigin> | null>(null);
  const [picked, setPicked] = React.useState<Picked>(NOTHING);
  const [query, setQuery] = React.useState('');
  const [cls, setCls] = React.useState('');
  const [only, setOnly] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [failure, setFailure] = React.useState('');
  const [again, setAgain] = React.useState(0);
  const was = React.useMemo(() => new Set(origins?.keys() || []), [origins]);
  const dirty = !!origins && !same(was, picked.on);
  const me = data.positions.find((p) => p.key === from) || null;

  React.useEffect(() => { if (!from && drives.length) setFrom(drives[0].key); }, [from, drives]);
  React.useEffect(() => {
    if (!from) return;
    let on = true;
    setOrigins(null);
    api.links(from).then((l) => { if (!on) return; setOrigins(new Map(l.map((x) => [x.key, x.origin]))); setPicked({ on: new Set(l.map((x) => x.key)), last: '' }); setFailure(''); }, (e) => { if (on) setFailure(e.message); });
    return () => { on = false; };
  }, [api, from, again]);

  const choose = async (p: BlankPick) => {
    if (p.key === from) return;
    if (dirty && !await useModalStore.getState().openConfirm('Не сохранять отметки?', `Вы изменили, чем управляет ${me?.tag || me?.name}. Эти отметки пропадут.`, { confirmLabel: 'Не сохранять' })) return;
    setFrom(p.key);
  };
  const save = async () => {
    setBusy(true);
    try { await api.setLinks(from, [...was], [...picked.on]); addToast('Связи сохранены', 'success'); setAgain((n) => n + 1); onChanged(); } catch (e: any) { addToast(e.message, 'error'); } finally { setBusy(false); }
  };
  const classes = React.useMemo(() => { const n = new Set(data.positions.map((p) => p.cls)); return data.classes.filter((c) => n.has(c.id)).map((c) => ({ value: c.id, label: c.plural || c.title })); }, [data]);
  const shown = React.useMemo(() => findPicks(sorted, query, cls).filter((p) => p.key !== from && (!only || picked.on.has(p.key))), [sorted, query, cls, only, picked, from]);
  const columns: PositionColumn[] = [
    { title: 'Тег', width: 'minmax(90px,1fr)', show: (p) => (p.tag ? <span className="code">{p.tag}</span> : <span className="text-slate-400">—</span>) },
    { title: 'Наименование', width: 'minmax(140px,2.2fr)', show: (p) => <span title={p.name}>{p.name || '—'}</span> },
    { title: 'Установка', width: 'minmax(60px,.8fr)', show: (p) => p.unit || p.system || '—' },
    { title: 'Откуда связь', width: 'minmax(110px,1fr)', show: (p) => <span className="text-xs text-slate-500 dark:text-slate-400">{origins?.has(p.key) ? (picked.on.has(p.key) ? ORIGIN[origins.get(p.key)!] : 'будет убрана') : picked.on.has(p.key) ? 'новая' : ''}</span> },
  ];
  if (!drives.length) return <Empty title="Шкафов в проекте нет" text="Заведите шкаф управления в «Оборудовании» или «Тегах». Здесь отмечают, какими вентиляторами, клапанами и насосами он управляет." />;
  return (
    <div className="flex min-h-0 flex-1">
      <aside className="fx-side flex w-[240px] shrink-0 flex-col" aria-label="Шкафы">
        <label className="relative p-2"><Search className="pointer-events-none absolute left-4 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" /><Input value={find} onChange={(e) => setFind(e.target.value)} placeholder="Тег шкафа" aria-label="Поиск шкафа" className="w-full pl-7" /></label>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {findPicks(drives, find, '').slice(0, 400).map((p) => (
            <button key={p.key} type="button" aria-current={p.key === from} data-blank-drive={p.key} onClick={() => void choose(p)} className={`flex h-9 w-full items-center gap-2 px-3 text-left text-[13px] ${p.key === from ? 'fx-sel' : 'fx-hov'}`}>
              <span className="min-w-0 flex-1 truncate" title={p.name}><span className="code">{p.tag || p.name}</span></span><span className="text-xs tabular-nums text-slate-500 dark:text-slate-400">{p.links || ''}</span>
            </button>
          ))}
        </div>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-[var(--flux-line)] px-3 py-2">
          <span className="truncate text-[13px] font-semibold text-slate-900 dark:text-white">{me?.tag || me?.name} управляет</span>
          <label className="relative min-w-[140px] max-w-[260px] flex-1"><Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" /><Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Тег, название, установка" aria-label="Поиск оборудования" className="w-full pl-7" /></label>
          <Select aria-label="Тип оборудования" value={cls} onChange={setCls} options={[{ value: '', label: 'Любое оборудование' }, ...classes]} className="!w-[200px]" />
          <label className="flex items-center gap-2 text-xs"><Switch checked={only} onChange={setOnly} label="Только отмеченные" />Только отмеченные</label>
        </div>
        {failure ? <p role="alert" className="fx-error p-3">{failure}</p> : (
          <PositionList list={shown} picked={picked} onPick={setPicked} columns={columns} label="Чем управляет" disabled={!canEdit || !origins || busy}
            empty={<Empty title="Ничего не найдено" text="Измените поиск или тип оборудования." />} />
        )}
        <div className="flex shrink-0 items-center gap-3 border-t border-[var(--flux-line)] px-3 py-2">
          <span className="min-w-0 flex-1 truncate text-xs text-slate-500 dark:text-slate-400">{canEdit ? `Отмечено: ${count(picked.on.size, 'позиция', 'позиции', 'позиций')}. Shift и щелчок отмечают участок` : 'Менять связи может тот, у кого есть право на теги'}</span>
          {dirty && <Btn disabled={busy} onClick={() => setPicked({ on: was, last: '' })}>Вернуть как было</Btn>}
          <Btn tone="primary" disabled={!dirty || busy || !canEdit} onClick={() => void save()}>Сохранить связи</Btn>
        </div>
      </div>
    </div>
  );
}
