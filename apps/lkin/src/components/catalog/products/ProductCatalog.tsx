/**
 * «Каталог»: сверху база, поиск и отбор, слева разделы, справа карточки или список.
 * Страница изделия, сравнение и сообщения ложатся поверх: список под ними не сдвигается.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ArrowUpDown, ListFilter, Plus, Search } from 'lucide-react';
import { allFacts, plural, type Base, type Hit, type Product, type ProductRecord } from '../../../../catalog/products/library';
import type { ImportRecord } from '../../../../catalog/products/table';
import { guardClose } from '../../../lib/closeGuard';
import { usePaneId } from '../../../lib/paneTitle';
import type { ProductAction } from '../../../services/productService';
import { useModalStore } from '../../../store/modalStore';
import { useProducts, useProductStore } from '../../../store/productStore';
import { Btn, Empty, FilterSeg, SectionHead, Seg } from '../../ui';
import { topWindowId } from '../../ui/WindowDialog';
import CatalogSide from './CatalogSide';
import CompareBar from './CompareBar';
import FillDialog, { EMPTY_FORM, type FillStart } from './FillDialog';
import { EMPTY_MARK, type MarkState } from './MarkBuilder';
import ProductCards from './ProductCards';
import ProductPage, { tidy, type FactsDraft, type PageAction, type PageTab } from './ProductPage';
import ProductTable from './ProductTable';
import { EMPTY_QUERY, catalogView, groupSeries, visibleIn, type Kind, type Query, type Scope, type Sort } from './view';

const PORTION = 60, MAX_COMPARE = 5;
const formOf = (r: ProductRecord): ImportRecord => { const { base: _base, ...form } = r; return form; };

export default function ProductCatalog({ projectId, projectName }: { projectId: string; projectName: string }) {
  const { library, records, can, error } = useProducts(projectId);
  if (library) return <Catalog library={library} records={records} can={can} projectId={projectId} projectName={projectName} />;
  return <Empty title={error || 'Загружаю каталог…'}>{error && <Btn onClick={() => void useProductStore.getState().load(projectId)}>Повторить</Btn>}</Empty>;
}

type Loaded = ReturnType<typeof useProducts>;
interface Toast { text: string; undo?: () => Promise<void> }

function Catalog({ library, records, can, projectId, projectName }: Pick<Loaded, 'records' | 'can'> & { library: NonNullable<Loaded['library']>; projectId: string; projectName: string }) {
  const paneId = usePaneId(), winId = paneId.startsWith('win:') ? paneId.slice(4) : '';
  const [query, setQuery] = useState<Query>(EMPTY_QUERY), [opened, setOpened] = useState<Record<string, boolean>>({}), [asList, setAsList] = useState(false), [limit, setLimit] = useState(PORTION);
  const [openId, setOpenId] = useState(''), [tab, setTab] = useState<PageTab>('about'), [marks, setMarks] = useState<Record<string, MarkState>>({});
  const [picked, setPicked] = useState<string[]>([]), [compareOpen, setCompareOpen] = useState(false), [sideOpen, setSideOpen] = useState(false);
  const [draft, setDraft] = useState<FactsDraft | null>(null), [fill, setFill] = useState<FillStart | null>(null), [fillDirty, setFillDirty] = useState(false);
  const [toast, setToast] = useState<Toast | null>(null), [busy, setBusy] = useState(false), [width, setWidth] = useState(1160);
  const list = useRef<HTMLElement>(null), search = useRef<HTMLInputElement>(null);

  const view = useMemo(() => catalogView(library, query), [library, query]);
  const product = library.byId.get(openId) || null, compared = picked.map((id) => library.byId.get(id)).filter((o): o is Product => !!o);
  const models = useMemo(() => (product ? groupSeries(library.items.filter((o) => o.section === product.section && visibleIn(library, query.base, o))).find((g) => g.includes(product)) || [product] : []), [library, product, query.base]);

  const filter = (part: Partial<Query>) => { setQuery((q) => ({ ...q, ...part })); setLimit(PORTION); if (list.current) list.current.scrollTop = 0; };
  const say = (text: string, undo?: Toast['undo']) => setToast({ text, undo });
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), toast.undo ? 9000 : 4500); return () => clearTimeout(t); }, [toast]);
  // Ширина своего окна: по ней считается, сколько моделей серии входит в строку карточки
  useEffect(() => { const el = list.current; if (!el) return; const ro = new ResizeObserver(() => { if (el.clientWidth) setWidth(el.clientWidth); }); ro.observe(el); return () => ro.disconnect(); }, []);

  // ── Несохранённое ────────────────────────────────────────────────
  const unsaved = !!draft || (!!fill && fillDirty);
  const mayLeave = async () => !unsaved || await useModalStore.getState().openConfirm('Уйти без сохранения?', 'Введённое в каталоге не записано.', { confirmLabel: 'Не сохранять', tone: 'danger' } as any);
  const leave = useRef(mayLeave); leave.current = mayLeave;
  useEffect(() => guardClose(winId, () => leave.current()), [winId]);
  const closeFill = () => { setFill(null); setFillDirty(false); };
  const askCloseFill = async () => { if (await mayLeave()) closeFill(); };

  // ── Переходы ─────────────────────────────────────────────────────
  const open = async (o: Product, mark?: Partial<MarkState>) => {
    if (draft && !await mayLeave()) return;
    setDraft(null); setSideOpen(false); setOpenId(o.id);
    if (!visibleIn(library, query.base, o)) setQuery((q) => ({ ...q, base: library.exceptions.has(o.id) ? 'common' : 'all' }));
    if (mark) setMarks((m) => ({ ...m, [o.id]: { ...(m[o.id] || EMPTY_MARK), ...mark } }));
    setTab(mark ? 'mark' : (t) => (product ? t : 'about'));
  };
  const back = async () => { if (draft && !await mayLeave()) return; setDraft(null); setOpenId(''); };
  const openHit = (h: Hit) => { const o = query.base === 'common' ? h.product : library.effective(h.product); void open(o, h.values ? { familyId: h.familyId, values: { ...marks[o.id]?.values, [h.familyId]: h.values }, free: '' } : { free: h.free }); };
  const place = product ? view.sequence.indexOf(product.id) : -1, neighbour = (step: 1 | -1) => (place >= 0 ? library.byId.get(view.sequence[place + step] || '') : undefined), prev = neighbour(-1), next = neighbour(1);
  const chooseBase = async (base: Scope) => {
    if (draft && !await mayLeave()) return;
    setDraft(null);
    // Открытое изделие остаётся открытым своей записью из выбранной базы
    if (product) { const pair = base === 'common' ? library.byId.get(product.replaces) || product : library.effective(product); setOpenId(visibleIn(library, base, pair) ? pair.id : ''); }
    filter({ base });
  };
  /** Раздел слева: раскрытое выше не сворачивается, чтобы строки не ехали из-под руки */
  const chooseSection = (section: string, sub = '') => {
    const off = query.section === section && !query.sub && !sub, same = query.section === section;
    filter({ section: off ? '' : section, sub: off || query.sub === sub ? '' : sub, ...(same && !off ? {} : { filters: {} }), ...(same ? {} : { flow: '', pressure: '' }) });
    setOpened((x) => ({ ...x, [section]: !off }));
  };
  const showSection = (o: Product) => { const title = library.sections[o.section].title; void back(); filter({ ...EMPTY_QUERY, base: query.base, sort: query.sort, section: title }); setOpened((x) => ({ ...x, [title]: true })); };
  const compare = (o: Product) => {
    if (picked.includes(o.id)) { setPicked(picked.filter((x) => x !== o.id)); if (picked.length < 3) setCompareOpen(false); }
    else if (compared.length >= MAX_COMPARE) say(`Сравнить можно до ${MAX_COMPARE} изделий`);
    else setPicked([...compared.map((x) => x.id), o.id]);
  };

  // Открыть по ссылке: /catalog?product=<id> или ?brand=<полная марка>
  const [params, setParams] = useSearchParams(), wanted = params.get('product') || '', brand = params.get('brand') || '';
  useEffect(() => {
    if (!wanted && !brand) return;
    const o = wanted ? library.byId.get(wanted) : library.byBrand(brand), own = o && (wanted ? o : library.effective(o)), parsed = own && brand ? library.parse(own.families, brand) : null;
    if (own) void open(own, !brand ? undefined : parsed ? { familyId: parsed.familyId, values: { [parsed.familyId]: parsed.values }, free: '' } : { free: brand });
    else say(`В каталоге нет изделия ${brand || wanted}`);
    setParams({}, { replace: true });
  }, [wanted, brand]);

  // ── Запись ───────────────────────────────────────────────────────
  const write = async (action: ProductAction): Promise<{ ids: string[]; records: ProductRecord[] } | null> => {
    setBusy(true);
    try { return await useProductStore.getState().write(projectId, action); }
    catch (e: any) { say(e?.message || 'Не записано'); return null; }
    finally { setBusy(false); }
  };
  const refs = (ids: string[], list: ProductRecord[]) => ids.map((id) => ({ id, version: list.find((r) => r.id === id)?.version || 1 }));
  const undone = (id = '') => { setToast(null); setOpenId(id); };

  const saveDraft = async (o: Product) => {
    if (!draft) return;
    const facts = tidy(draft.rows), was = o.record ? formOf(o.record) : null;
    const record: ImportRecord = was ? { ...was, facts, full: true, note: draft.note } : { ...EMPTY_FORM, baseId: o.id, brand: o.brand, title: o.title, maker: o.maker, section: library.sections[o.section].title, subsection: o.groups[0], facts, full: true, note: draft.note };
    const done = await write({ kind: 'save', base: 'project', records: [record] });
    if (!done) return;
    setDraft(null); setOpenId(done.ids[0]);
    if (query.base === 'common') filter({ base: 'all' });
    say(was ? 'Изменения сохранены' : `Записано только для проекта ${projectName}`, async () => {
      const [ref] = refs(done.ids, done.records), back = was ? await write({ kind: 'save', base: 'project', records: [{ ...was, version: ref.version }] }) : await write({ kind: 'remove', base: 'project', records: [ref] });
      if (back) undone(o.id);
    });
  };
  const saveFill = async (base: Base, sent: ImportRecord[]) => {
    const done = await write({ kind: 'save', base, records: sent });
    if (!done) return;
    const first = done.records.find((r) => r.id === done.ids[0])!, title = library.sections.find((x) => x.title.toLowerCase() === first.section.toLowerCase())?.title || first.section, one = sent.length === 1;
    closeFill(); setOpenId(one ? first.id : ''); setTab('about');
    filter({ ...EMPTY_QUERY, sort: query.sort, base: query.base === base ? base : 'all', section: title }); setOpened((x) => ({ ...x, [title]: true }));
    const updated = sent.filter((r) => r.id), before = updated.map((r) => records.find((x) => x.id === r.id)).filter((r): r is ProductRecord => !!r), where = base === 'project' ? 'в базу проекта' : 'в общую базу';
    say(one ? (updated.length ? 'Изменения сохранены' : `Записано ${where}: ${first.brand || first.title}`) : `Добавлено ${where}: ${plural(sent.length - updated.length, 'изделие', 'изделия', 'изделий')}${updated.length ? `, обновлено: ${updated.length}` : ''}`, async () => {
      const all = refs(done.ids, done.records), added = all.filter((_, i) => !sent[i].id), version = new Map(all.map((r) => [r.id, r.version]));
      if (added.length && !await write({ kind: 'remove', base, records: added })) return;
      if (before.length && !await write({ kind: 'save', base, records: before.map((r) => ({ ...formOf(r), version: version.get(r.id)! })) })) return;
      undone(one && before[0] ? before[0].id : '');
    });
  };
  const drop = async (o: Product) => {
    const r = o.record!, done = await write({ kind: 'remove', base: r.base, records: [{ id: r.id, version: r.version }] });
    if (!done) return;
    setOpenId(o.replaces); if (o.replaces && query.base === 'project') filter({ base: 'all' });
    say(o.replaces ? `В проекте снова общая запись ${o.brand}` : `Убрано из каталога: ${o.brand}`, async () => { if (await write({ kind: 'restore', base: r.base, records: [{ id: r.id, version: r.version + 1 }] })) undone(o.id); });
  };
  const toCommon = async (o: Product) => { if (await write({ kind: 'to-common', base: 'project', records: [{ id: o.id, version: o.record!.version }] })) { filter({ base: 'all' }); say(`${o.brand}: теперь в общей базе`); } };

  const mayAdd = can.common || (can.project && !!projectId);
  const openFill = (form: Partial<ImportRecord> = {}, base: Base = query.base === 'project' || !can.common ? 'project' : 'common') => { setToast(null); setFill({ base, form: { ...EMPTY_FORM, section: query.section, subsection: query.sub, maker: query.maker, ...form } }); };
  const actionsFor = (o: Product): PageAction[] => {
    const mine = can.project && !!projectId, editable = o.base === 'project' ? mine : can.common, own = library.exceptions.get(o.id), common = library.byId.get(o.replaces);
    const edit = () => { setToast(null); setTab('facts'); setDraft({ rows: [...allFacts(o), ['', '']], note: o.record?.note || '' }); };
    return [
      mine && o.base === 'common' && !own && { title: 'Изменить для проекта', run: edit },
      own && { title: 'Запись проекта', run: () => void open(own) },
      o.record && editable && { title: 'Изменить', run: () => (o.replaces ? edit() : openFill(formOf(o.record!), o.base)) },
      common && { title: 'Общая запись', run: () => void open(common) },
      o.base === 'project' && !o.replaces && mine && can.common && { title: 'Перенести в общую базу', run: () => void toCommon(o) },
      o.record && editable && { title: common ? 'Вернуть как в общей' : 'Убрать из каталога', run: () => void drop(o) },
      mayAdd && { title: 'Создать похожее', run: () => openFill({ title: o.title, maker: o.maker === 'Не указан' ? '' : o.maker, section: library.sections[o.section].title, subsection: o.groups[0], facts: allFacts(o) }) },
    ].filter((x): x is PageAction => !!x);
  };

  // ── Клавиши: только в своём окне и пока человек не пишет ─────────
  const onKey = (e: KeyboardEvent) => {
    if (e.defaultPrevented || fill || (winId && topWindowId() !== winId) || document.querySelector('[role="dialog"]:not([data-win])')) return;
    if (e.key === 'Escape') {
      if (draft) void leave.current().then((yes) => yes && setDraft(null));
      else if (product) void back(); else if (sideOpen) setSideOpen(false); else if (compareOpen) setCompareOpen(false); else if (query.q) filter({ q: '' });
      return;
    }
    const at = document.activeElement;
    if ((at && /^(INPUT|TEXTAREA|SELECT)$/.test(at.tagName)) || (at as HTMLElement)?.isContentEditable || e.ctrlKey || e.metaKey || e.altKey) return;
    if (product && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) { const o = e.key === 'ArrowRight' ? next : prev; e.preventDefault(); if (o) void open(o); return; }
    if (!product && e.key.length === 1 && e.key.trim()) search.current?.focus();
  };
  const keys = useRef(onKey); keys.current = onKey;
  useEffect(() => { const f = (e: KeyboardEvent) => keys.current(e); window.addEventListener('keydown', f); return () => window.removeEventListener('keydown', f); }, []);

  const shown = asList ? view.sequence.slice(0, limit * 2).map((id) => library.byId.get(id)!) : [], left = asList ? view.sequence.length - shown.length : view.groups.length - limit, text = query.q.trim();
  const numbers = [{ key: 'flow' as const, title: 'Расход', unit: 'м³/ч', on: view.hasFlow, found: view.flow }, { key: 'pressure' as const, title: 'Давление', unit: 'Па', on: view.hasPressure, found: view.pressure }];

  return <div className="fx-page cat-root">
    <div className="fx-tools cat-bar"><Seg<Scope> label="База" value={query.base} onChange={(b) => void chooseBase(b)} options={[{ value: 'all', label: 'Всё' }, { value: 'common', label: 'Общий' }, ...(projectId ? [{ value: 'project' as const, label: `Каталог проекта ${projectName}` }] : [])]} />
      {!projectId && <span className="cat-muted">Проект не выбран, показана общая база</span>}</div>
    <div className="cat-stage"><div className="cat-under" data-covered={!!product || undefined}>
    <SectionHead title="Каталог" count={`${plural(view.items, 'изделие', 'изделия', 'изделий')} · ${plural(view.parts, 'комплектующее', 'комплектующих', 'комплектующих')}`} actions={mayAdd && <Btn onClick={() => openFill()}><Plus />Пополнить</Btn>} />
    <div className="fx-tools cat-bar">
      <Btn className="cat-narrow" aria-expanded={sideOpen} onClick={() => setSideOpen(!sideOpen)}><ListFilter />Разделы</Btn>
      <div className="cat-search"><Search /><input ref={search} className="fx-input" type="search" aria-label="Поиск по каталогу" placeholder="Марка, название, «вентилятор 5000 м³/ч 600 Па»" value={query.q}
        onChange={(e) => { setOpenId(''); filter({ q: e.target.value, section: '', sub: '', filters: {}, flow: '', pressure: '' }); }} /></div>
      <FilterSeg<Kind> label="Что показать" value={query.kind} onChange={(kind) => filter({ kind })} options={[{ value: '', label: 'Всё', count: view.kinds[''] }, { value: 'item', label: 'Изделия', count: view.kinds.item }, { value: 'part', label: 'Комплектующие', count: view.kinds.part }]} />
      <span className="ml-auto" /><ArrowUpDown className="cat-wide cat-muted" size={16} />
      <select className="fx-input cat-wide cat-sort" aria-label="Порядок" value={query.sort} onChange={(e) => filter({ sort: e.target.value as Sort })}><option value="">По разделам</option><option value="brand">По марке</option><option value="maker">По изготовителю</option><option value="facts">По полноте данных</option></select>
      <Seg label="Вид" value={asList ? 'list' : 'cards'} onChange={(v) => { setAsList(v === 'list'); if (list.current) list.current.scrollTop = 0; }} options={[{ value: 'cards', label: 'Карточки' }, { value: 'list', label: 'Список' }]} />
    </div>
    <div className="fx-tools cat-bar cat-filters" role="group" aria-label="Отбор"><span className="cat-muted cat-count">Найдено {view.matched.size}</span>
      {view.hits.length ? view.hits.map((h, i) => <button key={i} type="button" className="cat-hit" title={h.detail} onClick={() => openHit(h)}><span className="cat-muted">{h.label}</span><span className="cat-mark truncate">{h.brand}</span></button>)
        : numbers.map((n) => <label key={n.key} className="cat-number"><span>{n.title}</span><input className="fx-input" inputMode="numeric" disabled={!n.on && !query[n.key]} value={query[n.key] || (n.found ? String(n.found) : '')} onChange={(e) => filter({ [n.key]: e.target.value })} /><span className="cat-muted">{n.unit}</span></label>)}
      {view.facets.map((f) => <select key={f.key} className="fx-input cat-facet" data-on={!!f.value || undefined} aria-label={f.key} title={f.key} value={f.value} onChange={(e) => filter({ filters: { ...query.filters, [f.key]: e.target.value } })}>
        <option value="">{f.key}</option>{f.options.map((x) => <option key={x.value} value={x.value} disabled={!x.count && x.value !== f.value}>{x.value} ({x.count})</option>)}</select>)}
      <Btn tone="ghost" disabled={view.clean} onClick={() => filter({ ...EMPTY_QUERY, base: query.base, sort: query.sort })}>Сбросить всё</Btn>
      {view.unknown > 0 && <Btn tone="ghost" aria-pressed={query.withoutNumbers} title="Изделия, у которых расход или давление не указаны" onClick={() => filter({ withoutNumbers: !query.withoutNumbers })}>{query.withoutNumbers ? 'Скрыть' : 'Показать'} без данных: {view.unknown}</Btn>}
    </div>
      <div className="cat-body">
        <CatalogSide view={view} query={query} opened={opened} shown={sideOpen} onSection={chooseSection} onMaker={(m) => filter({ maker: query.maker === m ? '' : m })} onAll={() => { filter({ section: '', sub: '', maker: '', filters: {}, flow: '', pressure: '' }); setOpened({}); }} />
        <main ref={list} className="cat-list">
          {view.groups.length === 0 && !view.hits.length ? <Empty title={!view.clean ? 'Ничего не нашлось' : 'В каталоге проекта пока пусто'} text={view.clean && query.base === 'project' ? 'Откройте изделие и нажмите «Изменить для проекта» или добавьте своё.' : undefined}>
            {mayAdd && <Btn onClick={() => openFill(!text ? {} : /\d/.test(text) ? { brand: text } : { title: text })}>{text ? `Добавить «${text}»` : 'Добавить изделие'}</Btn>}</Empty>
            : asList ? <ProductTable items={shown} picked={picked} onOpen={(o) => void open(o)} onCompare={compare} />
              : <ProductCards library={library} groups={view.groups.slice(0, limit)} matched={view.matched} picked={picked} width={width} factOrder={view.factOrder} onOpen={(o) => void open(o)} onCompare={compare} />}
          {left > 0 && <Btn className="cat-more" onClick={() => setLimit(limit + 2 * PORTION)}>Показать ещё {left}</Btn>}
        </main>
      </div></div>
      {product && <ProductPage library={library} product={product} projectName={projectName} tab={tab} onTab={(t) => { if (!draft) setTab(t); else void mayLeave().then((yes) => { if (yes) { setDraft(null); setTab(t); } }); }} models={models} onOpen={(o) => void open(o)} onBack={() => void back()} onSection={() => showSection(product)}
        onPrev={prev && (() => void open(prev))} onNext={next && (() => void open(next))} picked={picked.includes(product.id)} onCompare={() => compare(product)} actions={actionsFor(product)}
        mark={marks[product.id] || EMPTY_MARK} onMark={(m) => setMarks((x) => ({ ...x, [product.id]: m }))} draft={draft} busy={busy} onDraft={setDraft} onSaveDraft={() => void saveDraft(product)} />}
      {compared.length > 0 && <CompareBar items={compared} open={compareOpen} onToggle={() => setCompareOpen(!compareOpen)} onOpen={(o) => void open(o)} onRemove={compare} onClear={() => { setPicked([]); setCompareOpen(false); }} />}
      {toast && <div role="status" className="cat-toast"><span>{toast.text}</span>{toast.undo && <button type="button" className="cat-link" disabled={busy} onClick={() => void toast.undo!()}>Отменить</button>}</div>}
    </div>
    {fill && <FillDialog library={library} rights={can} projectName={projectName} start={fill} busy={busy} onSave={(b, r) => void saveFill(b, r)} onOpen={(o) => { closeFill(); void open(o); }} onClose={() => void askCloseFill()} onDirty={setFillDirty} />}
  </div>;
}
