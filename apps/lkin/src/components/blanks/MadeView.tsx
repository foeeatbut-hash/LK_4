/**
 * Сделанные документы: какие отстали от данных проекта и что именно изменилось.
 *
 * Готовый файл сам не переписывается никогда: программа показывает разницу, а обновить
 * решает человек. Его правки в файле при этом остаются.
 */
import React from 'react';
import { ArrowRight, BadgeCheck, Copy, FolderOpen, MoreHorizontal, RefreshCw, Search } from 'lucide-react';
import type { BlankCheck, BlankMadeView } from '../../../office/blank/types';
import { diskHref } from '../../lib/diskOffice';
import { useModalStore } from '../../store/modalStore';
import { useToastStore } from '../../store/toastStore';
import { useWindowStore } from '../../store/windowStore';
import ContextMenu, { type MenuItem } from '../ContextMenu';
import { Btn, Empty, FilterSeg, IconBtn, Input, Status, Toolbar, type Tone } from '../ui';
import { docs, type BlanksApi } from './api';
import { parentOf, showFolder } from './folder';

const PART = 20;
const STATE: Record<string, [Tone, string]> = {
  ok: ['emerald', 'данные те же'], changed: ['amber', 'данные изменились'], template: ['sky', 'шаблон изменили'], gone: ['rose', 'файла нет'], elsewhere: ['slate', 'на другом компьютере'], issued: ['slate', 'выдан'], orphan: ['slate', 'сверять не с чем'],
};
const when = (iso: string) => new Date(iso).toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

export default function MadeView({ api, version }: { api: BlanksApi; version: number }) {
  const addToast = useToastStore((s) => s.addToast);
  const [list, setList] = React.useState<BlankMadeView[] | null>(null);
  const [checks, setChecks] = React.useState<Map<string, BlankCheck>>(new Map());
  const [query, setQuery] = React.useState('');
  const [kind, setKind] = React.useState<'all' | 'stale' | 'issued'>('all');
  const [openId, setOpenId] = React.useState('');
  const [busy, setBusy] = React.useState('');
  const [failure, setFailure] = React.useState('');
  const [menu, setMenu] = React.useState<{ x: number; y: number; m: BlankMadeView } | null>(null);

  const check = React.useCallback(async (rows: BlankMadeView[], alive: () => boolean = () => true) => {
    for (let i = 0; i < rows.length && alive(); i += PART) {
      const got = await api.check(rows.slice(i, i + PART).map((m) => m.id)).catch(() => []);
      if (alive()) setChecks((was) => { const next = new Map(was); for (const c of got) next.set(c.id, c); return next; });
    }
  }, [api]);
  React.useEffect(() => {
    let on = true;
    api.made().then((rows) => { if (!on) return; setList(rows); setFailure(''); void check(rows.filter((m) => m.here), () => on); }, (e) => { if (on) setFailure(e.message); });
    return () => { on = false; };
  }, [api, check, version]);

  const stateOf = (m: BlankMadeView) => checks.get(m.id)?.state || (m.issuedAt ? 'issued' : m.here ? '' : 'elsewhere');
  const stale = (list || []).filter((m) => ['changed', 'template'].includes(stateOf(m)));
  const q = query.trim().toLowerCase();
  const shown = (list || []).filter((m) => (kind === 'all' || (kind === 'stale' ? stale.includes(m) : !!m.issuedAt)) && (!q || `${m.name} ${m.title} ${m.templateName} ${m.by}`.toLowerCase().includes(q)));
  const open = (m: BlankMadeView) => { const href = m.ref && diskHref({ ref: m.ref, name: m.name }); if (href && m.here) useWindowStore.getState().open(href); else addToast(m.here ? 'Файл открывается только из своей папки' : `Файл лежит на компьютере ${m.host}`, 'info'); };
  const act = async (m: BlankMadeView, fn: () => Promise<string>) => {
    setBusy(m.id);
    try { addToast(await fn(), 'success'); } catch (e: any) { addToast(e.message, 'error'); } finally { setBusy(''); await check([m]); }
  };
  const beside = (m: BlankMadeView) => act(m, async () => { const r = await api.beside(m.id); if (r.status !== 'made') throw new Error(r.missing[0]?.text || r.note || 'Документ не сделан'); return `Рядом появился «${r.name}»`; });
  const update = (m: BlankMadeView) => act(m, async () => { const r = await api.update(m.id); if (!r.ok) throw new Error(r.text); return r.text; });
  const updateAll = async () => {
    const rows = stale.filter((m) => m.here);
    if (!await useModalStore.getState().openConfirm(`Обновить ${docs(rows.length)}?`, 'Новые данные лягут на место прежних. Текст, который вы дописали в файлах, останется.', { confirmLabel: 'Обновить' })) return;
    setBusy('*');
    let good = 0;
    const bad: string[] = [];
    for (const m of rows) { const r = await api.update(m.id).catch((e) => ({ ok: false, text: e.message })); if (r.ok) good++; else bad.push(`${m.name}: ${r.text}`); }
    setBusy('');
    await check(rows);
    addToast(bad.length ? `Обновлено: ${good}. Не обновлено: ${bad.length}. ${bad[0]}` : `Обновлено: ${good}`, bad.length ? 'error' : 'success');
  };
  const items = (m: BlankMadeView): MenuItem[] => [
    { label: 'Открыть', onClick: () => open(m) },
    { label: 'Показать в папке', disabled: !m.here || !m.ref, onClick: () => showFolder(parentOf(m.ref!)) },
    { label: 'Обновить данные', disabled: !m.here || !!m.issuedAt, separated: true, onClick: () => void update(m) },
    { label: 'Сделать новый рядом', disabled: !m.here, onClick: () => void beside(m) },
    { label: 'Выдан', checked: !!m.issuedAt, title: 'Выданный документ программа больше не меняет', onClick: () => void act(m, async () => { await api.issued(m.id, !m.issuedAt); return m.issuedAt ? 'Отметка снята' : 'Документ отмечен выданным'; }) },
    { label: 'Убрать из списка', danger: true, separated: true, title: 'Файл останется на месте', onClick: () => void act(m, async () => { await api.forget(m.id); return 'Запись убрана, файл на месте'; }) },
  ];
  return (
    <>
      <Toolbar>
        <label className="relative w-full max-w-[320px]">
          <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Файл, тег, шаблон" aria-label="Поиск документов" className="pl-7" />
        </label>
        <FilterSeg label="Какие документы показать" value={kind} onChange={setKind} options={[{ value: 'all', label: 'Все', count: list?.length || 0 }, { value: 'stale', label: 'Изменилось', count: stale.length }, { value: 'issued', label: 'Выданы', count: (list || []).filter((m) => m.issuedAt).length }]} />
        <span className="flex-1" />
        {stale.some((m) => m.here) && <Btn tone="primary" disabled={!!busy} onClick={() => void updateAll()}><RefreshCw />Обновить изменившиеся</Btn>}
      </Toolbar>
      <div className="min-h-0 flex-1 overflow-auto">
        {failure ? <p role="alert" className="fx-error p-4">{failure}</p> : !list ? <p className="p-4 text-xs text-slate-500">Загрузка…</p>
          : !shown.length ? <Empty title={list.length ? 'Ничего не найдено' : 'Документов ещё не делали'} text={list.length ? 'Измените поиск или фильтр.' : 'Здесь появятся файлы, сделанные по шаблонам. Программа покажет, в каких данные устарели.'} /> : (
          <table className="fx-table w-full table-fixed">
            <thead><tr><th>Документ</th><th className="w-[130px]">Для чего</th><th className="w-[22%]">Шаблон</th><th className="w-[190px]">Состояние</th><th className="w-[150px]">Сделан</th><th className="w-20" aria-label="Действия" /></tr></thead>
            <tbody>
              {shown.map((m) => {
                const c = checks.get(m.id);
                const st = stateOf(m);
                const more = !!c && (c.changes.length > 0 || c.reshaped);
                return (
                  <React.Fragment key={m.id}>
                    <tr data-blank-made={m.id} data-state={st} className={busy === m.id ? 'opacity-50' : ''} onDoubleClick={() => open(m)} onContextMenu={(e) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY, m }); }}>
                      <td><button type="button" className="block max-w-full truncate text-left hover:underline" title={m.path} onClick={() => open(m)}>{m.name}</button></td>
                      <td className="code truncate" title={m.title}>{m.title}</td>
                      <td className="truncate" title={m.templateName}>{m.templateName}</td>
                      <td>{!st ? <span className="text-slate-400">сверяю…</span> : more
                        ? <button type="button" aria-expanded={openId === m.id} onClick={() => setOpenId(openId === m.id ? '' : m.id)} className="hover:underline"><Status tone={STATE[st][0]} title={c!.text}>{st === 'issued' ? 'выдан, данные изменились' : STATE[st][1]}</Status></button>
                        : <Status tone={STATE[st][0]} title={c?.text}>{STATE[st][1]}</Status>}</td>
                      <td className="truncate text-slate-500 dark:text-slate-400" title={m.by}>{when(m.at)}</td>
                      <td><span className="fx-row-acts justify-end">
                        {m.here && !m.issuedAt && (st === 'changed' || st === 'template') && <IconBtn label="Обновить данные" onClick={() => void update(m)}><RefreshCw className="h-4 w-4" /></IconBtn>}
                        <IconBtn label="Ещё действия" onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setMenu({ x: r.left, y: r.bottom + 2, m }); }}><MoreHorizontal className="h-4 w-4" /></IconBtn>
                      </span></td>
                    </tr>
                    {openId === m.id && more && (
                      <tr><td colSpan={6} className="!h-auto !whitespace-normal bg-slate-50 dark:bg-slate-800/40">
                        <div className="flex flex-col gap-1 py-2 text-xs">
                          {c!.reshaped && <span className="text-slate-600 dark:text-slate-300">Строк в таблицах стало больше или меньше: документ соберётся заново.</span>}
                          {c!.changes.slice(0, 30).map((x, i) => (
                            <span key={i} className="flex flex-wrap items-center gap-1.5"><span className="text-slate-500 dark:text-slate-400">{x.label}</span><span className="line-through opacity-60">{x.from || 'пусто'}</span><ArrowRight className="h-3 w-3 text-slate-400" /><b className="font-semibold">{x.to || 'пусто'}</b></span>
                          ))}
                          {c!.changes.length > 30 && <span className="text-slate-400">и ещё {c!.changes.length - 30}</span>}
                          {c!.touched && <span className="text-slate-500 dark:text-slate-400">Файл после создания правили руками. Эти правки программа не тронет.</span>}
                          <span className="flex gap-2 pt-1">{!m.issuedAt && <Btn size="sm" onClick={() => void update(m)}><RefreshCw />Обновить</Btn>}<Btn size="sm" onClick={() => void beside(m)}><Copy />Сделать новый рядом</Btn>{!m.issuedAt && <Btn size="sm" tone="ghost" onClick={() => void act(m, async () => { await api.issued(m.id, true); return 'Документ отмечен выданным'; })}><BadgeCheck />Выдан</Btn>}{m.ref && <Btn size="sm" tone="ghost" onClick={() => showFolder(parentOf(m.ref!))}><FolderOpen />Папка</Btn>}</span>
                        </div>
                      </td></tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
      {menu && <ContextMenu x={menu.x} y={menu.y} items={items(menu.m)} onClose={() => setMenu(null)} />}
    </>
  );
}
