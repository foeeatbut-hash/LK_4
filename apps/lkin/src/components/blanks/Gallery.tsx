/** Галерея шаблонов: карточка с видом страницы. Щелчок ведёт к заполнению, карандаш — в Word или Excel */
import React from 'react';
import { ChevronRight, MoreHorizontal, Pencil, Search } from 'lucide-react';
import type { BlankData, BlankSketch, BlankTemplateView } from '../../../office/blank/types';
import ContextMenu, { type MenuItem } from '../ContextMenu';
import { Btn, Dialog, Empty, FilterSeg, IconBtn, Input, Toolbar } from '../ui';
import { useModalStore } from '../../store/modalStore';
import { useToastStore } from '../../store/toastStore';
import { useWindowStore } from '../../store/windowStore';
import { templateHref, type BlanksApi, type Revision } from './api';
import SketchPage from './SketchPage';

const WIDTH = 176;
const looks = new Map<string, BlankSketch>();
function useSketch(api: BlanksApi, t: BlankTemplateView): BlankSketch | null {
  const [look, setLook] = React.useState<BlankSketch | null>(looks.get(t.sha) || null);
  React.useEffect(() => {
    let on = true;
    if (looks.has(t.sha)) setLook(looks.get(t.sha)!);
    else api.sketch(t).then((s) => { looks.set(t.sha, s); if (on) setLook(s); }, () => undefined);
    return () => { on = false; };
  }, [api, t]);
  return look;
}
const when = (iso: string) => new Date(iso).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' });

function Card({ api, t, note, canEdit, onFill, onMenu }: { api: BlanksApi; t: BlankTemplateView; note: string; canEdit: boolean; onFill: () => void; onMenu: (x: number, y: number) => void }) {
  const look = useSketch(api, t);
  return (
    <div className="group relative flex w-[200px] flex-col rounded-lg p-3 fx-hov" data-blank-template={t.id} onContextMenu={(e) => { e.preventDefault(); onMenu(e.clientX, e.clientY); }}>
      <button type="button" onClick={onFill} disabled={t.archived} aria-label={`Заполнить «${t.name}»`} className="flex flex-col gap-2 rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-emerald-500">
        <span className="flex h-[249px] items-end"><SketchPage sketch={look} width={WIDTH} /></span>
        <span className="line-clamp-2 text-[13px] font-medium text-slate-900 dark:text-white" title={t.note || t.name}>{t.name}</span>
        <span className="truncate text-xs text-slate-500 dark:text-slate-400">{t.format === 'excel' ? 'Excel' : 'Word'} · {note} · {when(t.updatedAt)}</span>
      </button>
      <span className="absolute right-4 top-4 flex gap-1 rounded-md border border-[var(--flux-line)] bg-white p-0.5 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100 dark:bg-slate-900">
        {canEdit && !t.archived && <IconBtn label={`Изменить «${t.name}»`} onClick={() => useWindowStore.getState().open(templateHref(t))}><Pencil className="h-4 w-4" /></IconBtn>}
        <IconBtn label="Ещё действия" onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); onMenu(r.left, r.bottom + 2); }}><MoreHorizontal className="h-4 w-4" /></IconBtn>
      </span>
    </div>
  );
}

export default function Gallery({ api, list, data, canEdit, onFill, onChanged, create }: {
  api: BlanksApi; list: BlankTemplateView[]; data: BlankData | null; canEdit: boolean; onFill: (id: string) => void; onChanged: () => void; create: React.ReactNode;
}) {
  const addToast = useToastStore((s) => s.addToast);
  const { openConfirm, openPrompt } = useModalStore.getState();
  const [query, setQuery] = React.useState('');
  const [kind, setKind] = React.useState<'all' | 'word' | 'excel' | 'bin'>('all');
  const [menu, setMenu] = React.useState<{ x: number; y: number; t: BlankTemplateView } | null>(null);
  const [past, setPast] = React.useState<{ t: BlankTemplateView; list: Revision[] | null } | null>(null);
  const live = list.filter((t) => !t.archived);
  const q = query.trim().toLowerCase();
  const shown = list.filter((t) => (kind === 'bin' ? t.archived : !t.archived && (kind === 'all' || t.format === kind)) && (!q || `${t.name} ${t.shelf} ${t.note}`.toLowerCase().includes(q)));
  const shelves = [...new Set(shown.map((t) => t.shelf))].sort((a, b) => (a ? 0 : 1) - (b ? 0 : 1) || a.localeCompare(b, 'ru'));
  const forWhom = (t: BlankTemplateView) => {
    const c = data?.classes.find((x) => x.id === t.rules.forClass);
    return t.rules.mode === 'one' ? 'один на все' : c ? `на каждый: ${c.title.toLowerCase()}` : 'на каждую позицию';
  };
  const act = async (fn: () => Promise<unknown>, done = '') => { try { await fn(); if (done) addToast(done, 'success'); onChanged(); } catch (e: any) { addToast(e.message, 'error'); } };
  const items = (t: BlankTemplateView): MenuItem[] => (t.archived ? [{ label: 'Вернуть из корзины', disabled: !canEdit, onClick: () => void act(() => api.restore(t.id), 'Шаблон снова в галерее') }] : [
    { label: 'Заполнить', onClick: () => onFill(t.id) },
    { label: canEdit ? 'Изменить' : 'Открыть для просмотра', onClick: () => useWindowStore.getState().open(templateHref(t)) },
    { label: 'Сделать копию', disabled: !canEdit, separated: true, onClick: () => void act(() => api.create({ copyOf: t.id })) },
    { label: 'Переименовать…', disabled: !canEdit, onClick: () => void openPrompt('Название шаблона', '', 'Паспорт шкафа', t.name).then((v) => { if (v?.trim() && v.trim() !== t.name) void act(() => api.save(t, { name: v.trim() })); }) },
    { label: 'Переложить в группу…', disabled: !canEdit, onClick: () => void openPrompt('Группа в галерее', 'Шаблоны с одной группой стоят рядом. Пустая строка уберёт шаблон из группы.', 'Шкафы', t.shelf).then((v) => { if (v !== null && v.trim() !== t.shelf) void act(() => api.save(t, { shelf: v.trim() })); }) },
    { label: 'Прежние версии…', onClick: () => { setPast({ t, list: null }); void api.revisions(t.id).then((r) => setPast({ t, list: r }), (e) => { setPast(null); addToast(e.message, 'error'); }); } },
    { label: 'Убрать в корзину', danger: true, disabled: !canEdit, separated: true, onClick: () => void openConfirm(`Убрать «${t.name}» в корзину?`, 'Сделанные по нему документы останутся на месте. Шаблон можно вернуть.', { confirmLabel: 'Убрать' }).then((y) => { if (y) void act(() => api.archive(t.id)); }) },
  ]);
  return (
    <>
      <Toolbar>
        <label className="relative w-full max-w-[320px]">
          <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Название или группа" aria-label="Поиск шаблонов" className="pl-7" />
        </label>
        <FilterSeg label="Какие шаблоны показать" value={kind} onChange={setKind} options={[
          { value: 'all', label: 'Все', count: live.length }, { value: 'word', label: 'Word', count: live.filter((t) => t.format === 'word').length }, { value: 'excel', label: 'Excel', count: live.filter((t) => t.format === 'excel').length },
          ...(list.length > live.length ? [{ value: 'bin' as const, label: 'Корзина', count: list.length - live.length }] : []),
        ]} />
      </Toolbar>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-6" data-blank-gallery>
        {!shown.length ? (list.length ? <Empty title="Ничего не найдено" text="Измените поиск или фильтр." /> : (
          <Empty title="Шаблонов пока нет" text="Шаблон — обычный документ Word или Excel, где вместо данных стоят параметры: тег, марка, характеристики. По нему программа сделает готовый документ на каждый выбранный шкаф или вентилятор.">{create}</Empty>
        )) : shelves.map((shelf) => (
          <section key={shelf} aria-label={shelf || 'Без группы'}>
            {(shelves.length > 1 || shelf) && <h2 className="px-3 pt-3 text-[13px] font-semibold text-slate-800 dark:text-slate-100">{shelf || 'Без группы'}</h2>}
            <div className="flex flex-wrap gap-1 pt-1">
              {shown.filter((t) => t.shelf === shelf).map((t) => <Card key={t.id} api={api} t={t} note={forWhom(t)} canEdit={canEdit} onFill={() => onFill(t.id)} onMenu={(x, y) => setMenu({ x, y, t })} />)}
            </div>
          </section>
        ))}
      </div>
      {menu && <ContextMenu x={menu.x} y={menu.y} items={items(menu.t)} onClose={() => setMenu(null)} />}
      {past && (
        <Dialog title={`Прежние версии: ${past.t.name}`} onClose={() => setPast(null)}>
          {!past.list ? <p className="text-xs text-slate-500">Загрузка…</p> : past.list.map((r) => (
            <div key={r.rev} className="fx-set-row">
              <div className="fx-set-text">{new Date(r.at).toLocaleString('ru-RU', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })}<div className="fx-set-desc">{r.by}</div></div>
              {r.current ? <span className="text-xs text-slate-500">сейчас</span> : canEdit && <Btn size="sm" onClick={() => { setPast(null); void act(() => api.takeRevision(past.t.id, r.rev), 'Прежняя версия возвращена'); }}>Вернуть<ChevronRight /></Btn>}
            </div>
          ))}
        </Dialog>
      )}
    </>
  );
}
