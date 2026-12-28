/**
 * «Теги»: все теги проекта на одном поле, их состояние, номера, проверка и выгрузка.
 *
 * Тег появляется сам, как только в «Оборудовании» появилась позиция. Марку и состав меняют там, номер и состояние здесь.
 * Устройство — docs/methodology/03-programs/tags.md.
 */
import React from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { count, manyOf, letterOf, tagsWord, unitOf } from '../../shared/tags/classes';
import { canApprove, checkTags } from '../../shared/tags/checks';
import type { TagAction } from '../../shared/tags/actions';
import { ACT_NAMES } from '../../shared/tags/model';
import { canRename } from '../../shared/tags/rename';
import type { Actuality, TagRow } from '../../shared/tags/types';
import ContextMenu, { type MenuItem } from '../components/ContextMenu';
import NoProject from '../components/NoProject';
import { Btn, Empty } from '../components/ui';
import { Field } from '../components/tags/Field';
import { CheckDialog, ExportDialog, LogDialog, MatchDialog, RetagDialog } from '../components/tags/Dialogs';
import { LoadDialog } from '../components/tags/LoadDialog';
import { inSight, isFull, pick, spread } from '../components/tags/filter';
import { layoutTags, wholeOf } from '../components/tags/layout';
import { HOWS, PAINTS, readPrefs, type TagPrefs } from '../components/tags/look';
import { Compare, FilterPopup, Overview, Strip, tally, ViewPopup } from '../components/tags/Panels';
import { Sections } from '../components/tags/sections';
import { Settings } from '../components/tags/Settings';
import { back, calm, CLEAR, compare, hide, isolate, MAX_COMPARE, showOne, START, TagContext, type Panel, type Patch, type Popup, type TagScreen, type ViewState } from '../components/tags/state';
import { RenameCard, TagCard } from '../components/tags/TagCard';
import '../components/tags/tags.css';
import { useWindowTitle } from '../lib/paneTitle';
import { getPref, setPref } from '../lib/userPrefs';
import { loadBoard, runTagAction, useTagBoard, type BoardState } from '../store/projectTags';
import { useStore } from '../store/store';
import { useToastStore } from '../store/toastStore';

export default function TagsScreen() {
  const project = useStore((s) => s.activeProject);
  if (!project) return <NoProject what="Теги" />;
  return <Loader key={project.id} projectId={project.id} />;
}
function Loader({ projectId }: { projectId: string }) {
  const { board, error } = useTagBoard(projectId);
  if (board) return <Screen projectId={projectId} board={board} />;
  return error ? <Empty title="Не удалось открыть теги" text={error}><Btn onClick={() => void loadBoard(projectId)}>Повторить</Btn></Empty> : <Empty title="Загружаю…" />;
}
const isRealUnit = (code: string) => code[0] === 'U' && !code.startsWith('U000');

function Screen({ projectId, board }: { projectId: string; board: BoardState }) {
  const m = board.model, navigate = useNavigate(), [params, setParams] = useSearchParams();
  const [s, setState] = React.useState<ViewState>(START), [prefs, setLocal] = React.useState<TagPrefs>(() => readPrefs(getPref('tags.view', null)));
  const [busy, setBusy] = React.useState(false), [width, setWidth] = React.useState(0), [go, setGo] = React.useState(false), scroller = React.useRef<HTMLDivElement>(null);
  const set = React.useCallback((p: Patch) => setState((x) => ({ ...x, ...(typeof p === 'function' ? p(x) : p) })), []);
  const setPrefs = React.useCallback((p: Partial<TagPrefs>) => setLocal((x) => { const n = { ...x, ...p }; setPref('tags.view', n); return n; }), []);
  useWindowTitle('Теги');

  React.useLayoutEffect(() => { const el = scroller.current!, ro = new ResizeObserver(() => setWidth(Math.round(el.clientWidth))); setWidth(Math.round(el.clientWidth)); ro.observe(el); return () => ro.disconnect(); }, []);

  const sections = React.useMemo(() => new Sections(m), [m]), query = React.useDeferredValue(s.query);
  const { rows, base } = React.useMemo(() => pick(m, sections, { ...s, query }, prefs.how === 'unit'), [m, sections, s.filter, query, s.only, s.hidden, s.section, s.inside, prefs.how]);
  const layout = React.useMemo(() => layoutTags({
    model: m, sections, rows, how: prefs.how, size: prefs.size, look: prefs.look, width, open: s.open, wide: s.wide, query,
    narrow: s.filter.conds.some((c) => c.p === 'num' && isFull(c)), inSight: (r) => inSight(s, r),
  }), [m, sections, rows, prefs.how, prefs.size, prefs.look, width, s.open, s.wide, query, s.filter, s.only, s.hidden]);
  const partial = !!(s.section >= 0 || s.only || s.hidden || s.query.trim() || s.filter.conds.some(isFull));
  const issues = React.useMemo(() => { const list = checkTags(m); return { errors: list.filter((i) => i.error).length, all: list.length }; }, [m]);

  /** Что удержать на месте экрана после перестановки поля */
  const keep = React.useRef<{ id: string; dy: number } | null>(null), jump = React.useRef('');
  const scrollTop = React.useCallback(() => { if (scroller.current) scroller.current.scrollTop = 0; }, []);
  React.useLayoutEffect(() => {
    const el = scroller.current!, k = keep.current, b = k && layout.box.get(k.id);
    keep.current = null;
    if (b && k) el.scrollTop = b.y - k.dy;
    const j = jump.current && layout.box.get(jump.current);
    if (j) { el.scrollTop = Math.max(0, j.y - Math.max(60, el.clientHeight / 3)); jump.current = ''; }
  }, [layout]);
  React.useEffect(() => { if (!go) return; const t = setTimeout(() => setGo(false), 350); return () => clearTimeout(t); }, [go, layout]);

  const toggleUnit = React.useCallback((r: TagRow, unit: string, keepOthers = false) => {
    const b = layout.box.get(r.id), on = !b?.open;
    if (b && scroller.current) keep.current = { id: r.id, dy: b.y - scroller.current.scrollTop };
    setGo(true);
    // Вторая установка раскрывается рядом с первой, только если об этом попросили
    const open = keepOthers ? { ...s.open } : Object.fromEntries([...layout.box.values()].filter((x) => x.open && x.unit !== unit).map((x) => [x.unit!, false]));
    set({ open: { ...open, [unit]: on }, card: '', rename: '', popup: '', note: '', hand: [] });
  }, [layout, s.open, set]);
  const goTo = React.useCallback((r: TagRow) => {
    jump.current = r.id;
    const seen = layout.box.has(r.id), small = r.code.includes('-') || !isRealUnit(r.code);
    set((x) => ({ ...calm(seen ? {} : showOne(r)), popup: '', panel: '', retag: [], compare: x.compare, open: isRealUnit(r.code) && small ? { ...x.open, [unitOf(r.code)]: true } : { ...x.open }, wide: isRealUnit(r.code) ? x.wide : { ...x.wide, [`${r.code[0]}*`]: true }, card: r.id, tab: '' }));
  }, [layout, set]);
  const run = React.useCallback(async (a: TagAction) => {
    setBusy(true);
    try { set({ note: await runTagAction(projectId, a) }); return true; } catch (e) { useToastStore.getState().addToast((e as Error).message, 'error'); return false; } finally { setBusy(false); }
  }, [projectId, set]);
  const toEquipment = React.useCallback((r: TagRow) => navigate(`/equipment?pos=${encodeURIComponent(r.pos)}`), [navigate]);

  // Соседние программы открывают «Теги» на нужной позиции или теге
  React.useEffect(() => {
    const pos = params.get('pos'), tag = params.get('tag'), dup = params.get('dup');
    if (!pos && !tag && !dup) return;
    if (dup) set({ ...CLEAR, query: dup });
    const r = pos ? m.byPos.get(pos) : !tag ? undefined : m.byId.get(tag) ?? m.rows.find((x) => m.main(x) === tag || m.own(x.code) === tag || x.old === tag);
    if (r) goTo(r); else if (!dup) useToastStore.getState().addToast('Такого тега в этом проекте нет', 'info');
    const next = new URLSearchParams(params);
    for (const k of ['pos', 'tag', 'dup']) next.delete(k);
    setParams(next, { replace: true });
  }, [params]);
  // Тег исчез, пока был открыт или взят
  React.useEffect(() => { set((x) => ({ card: m.byId.has(x.card) ? x.card : '', rename: m.byId.has(x.rename) ? x.rename : '', hand: x.hand.every((id) => m.byId.has(id)) ? x.hand : x.hand.filter((id) => m.byId.has(id)), compare: x.compare.every((id) => m.byId.has(id)) ? x.compare : x.compare.filter((id) => m.byId.has(id)) })); }, [m, set]);
  React.useEffect(() => { if (!s.note) return; const t = setTimeout(() => set({ note: '' }), 7000); return () => clearTimeout(t); }, [s.note, set]);

  const value = React.useMemo<TagScreen>(() => ({ projectId, board, m, sections, s, set, prefs, setPrefs, rows, base, layout, partial, busy, run, toEquipment, goTo, scrollTop, toggleUnit }),
    [projectId, board, m, sections, s, set, prefs, setPrefs, rows, base, layout, partial, busy, run, toEquipment, goTo, scrollTop, toggleUnit]);
  const pop = (p: Popup) => () => set((x) => ({ popup: x.popup === p ? '' : p, card: '', rename: '', note: '' })), panel = (p: Panel) => () => set(calm({ panel: p, popup: '' }));
  const how = HOWS.find((h) => h[0] === prefs.how)!, picker = (p: Popup, text: string) => <button type="button" className="w" aria-expanded={s.popup === p} aria-haspopup="dialog" onClick={pop(p)}>{text}</button>;

  return <TagContext.Provider value={value}>
    <div className="tg tg-app" onKeyDown={(e) => { if (e.key !== 'Escape' || e.defaultPrevented) return; if (s.popup || s.card || s.rename || s.hand.length) { e.stopPropagation(); set({ popup: '', card: '', rename: '', hand: [] }); } }}>
      <header className="tg-head">
        <button type="button" className="b" aria-pressed={prefs.overview} title="Сколько чего в проекте, по разделам" onClick={() => setPrefs({ overview: !prefs.overview })}>Обзор</button>
        <div className="tg-line">{picker('filter', s.filter.conds.some(isFull) || s.only || s.hidden ? 'Отобранные теги' : 'Все теги проекта')}{picker('how', how[1])}{partial ? <Strip /> : <span className="mut cut">{tally(m.rows)}</span>}</div>
        <div className="tg-tools">
          <input type="search" className="f" style={{ width: 230 }} aria-label="Найти тег" placeholder="Тег, марка, обозначение" value={s.query} onChange={(e) => { scrollTop(); set({ query: e.target.value, card: '', rename: '', hand: [], popup: '' }); }} />
          <button type="button" className="b" aria-expanded={s.popup === 'view'} onClick={pop('view')}>Вид</button>
          <button type="button" className="b" onClick={panel('check')}>Проверка {issues.all > 0 && <span className="badge" data-kind={issues.errors ? 'bad' : 'warn'}>{issues.errors || issues.all}</span>}</button>
          <button type="button" className="b" aria-expanded={s.popup === 'more'} aria-haspopup="menu" onClick={pop('more')}>Ещё</button>
        </div>
        {s.popup === 'filter' && <FilterPopup />}
        {s.popup === 'view' && <ViewPopup />}
        {s.popup === 'how' && <div className="tg-pop tg-list" role="menu" style={{ left: 200, top: 44 }}>{HOWS.map((h) => <button key={h[0]} type="button" role="menuitemradio" aria-checked={prefs.how === h[0]} aria-pressed={prefs.how === h[0]} onClick={() => { scrollTop(); setPrefs({ how: h[0] }); set(calm({ popup: '' })); }}>{h[1]}<small>{h[2]}</small></button>)}</div>}
        {s.popup === 'more' && <div className="tg-pop tg-list" role="menu" style={{ right: 8, top: 44 }}>
          <button type="button" role="menuitem" onClick={panel('export')}>Выгрузить<small>{partial ? 'только показанное' : ''}</small></button>
          {board.canEdit && <button type="button" role="menuitem" onClick={panel('load')}>Загрузить из Excel</button>}
          {!m.solo && board.canEdit && <button type="button" role="menuitem" onClick={panel('match')}>Сопоставить с тегами проекта</button>}
          {board.undo > 0 && board.canEdit && <button type="button" role="menuitem" onClick={() => { set({ popup: '' }); void run({ kind: 'undo' }); }}>Отменить перетегирование<small>{count(board.undo, 'установка', 'установки', 'установок')}</small></button>}
          <button type="button" role="menuitem" onClick={panel('log')}>Журнал</button>
          {board.canRules && <button type="button" role="menuitem" onClick={panel('settings')}>Настройки тегирования<small>администратор</small></button>}
        </div>}
      </header>
      {prefs.overview && m.rows.length > 0 && <Overview />}
      <div ref={scroller} className="tg-scroll" onMouseDown={() => { if (s.popup) set({ popup: '' }); }}>
        {width > 0 && <Field scroller={scroller} go={go} />}
        {s.card && <TagCard key={s.card} scroller={scroller} />}
        {s.rename && <RenameCard key={s.rename} scroller={scroller} />}
      </div>
      {s.compare.length > 0 && <Compare />}
      <Foot />
      {s.menu && <TagMenu />}
      {s.panel === 'export' && <ExportDialog />}{s.panel === 'match' && <MatchDialog />}{s.panel === 'check' && <CheckDialog />}{s.panel === 'retag' && <RetagDialog />}{s.panel === 'log' && <LogDialog />}
      {s.panel === 'load' && board.canEdit && <LoadDialog />}
      {s.panel === 'settings' && board.canRules && <Settings />}
    </div>
  </TagContext.Provider>;
}

/** Внизу: что означают цвета и кнопки для взятых тегов. Поле при этом не сдвигается */
function Foot() {
  const { m, s, set, base, prefs, setPrefs, layout, board, busy, run } = React.useContext(TagContext)!, paint = PAINTS[prefs.paint], prop = prefs.paint;
  const counts = React.useMemo(() => { const n = new Map<string, number>(); for (const r of base) { const k = paint.of(m, r); n.set(k, (n.get(k) ?? 0) + 1); } return n; }, [base, m, paint]);
  const cond = s.filter.conds.find((c) => c.p === prop && c.op === 'is'), chosen = (cond?.v ?? []) as string[];
  const flip = (k: string) => { const v = chosen.includes(k) ? chosen.filter((x) => x !== k) : [...chosen, k], conds = s.filter.conds.filter((c) => c !== cond); set(calm({ filter: { ...s.filter, conds: v.length ? [...conds, { p: prop, op: 'is', v }] : conds } })); };
  const open = [...layout.box.values()].some((b) => b.open);
  return <footer className="tg-foot">
    <div className="tg-legend">{paint.keys.filter((k) => counts.get(k) || chosen.includes(k)).map((k) => <button key={k} type="button" className="c" data-tone={paint.tone(k)} aria-pressed={chosen.includes(k)} title="Показать только эти" onClick={() => flip(k)}><i aria-hidden />{paint.label(k)}<span>{(counts.get(k) ?? 0).toLocaleString('ru-RU')}</span></button>)}</div>
    {prefs.how === 'unit' && <button type="button" className="b" disabled={!open} onClick={() => set(calm({ open: Object.fromEntries([...layout.box.values()].filter((b) => b.open).map((b) => [b.unit!, false])) }))}>Свернуть все</button>}
    <button type="button" className="b" aria-label="Мельче" title="Мельче" disabled={prefs.size === 0} onClick={() => setPrefs({ size: (prefs.size - 1) as 0 })}>−</button><button type="button" className="b" aria-label="Крупнее" title="Крупнее" disabled={prefs.size === 2} onClick={() => setPrefs({ size: (prefs.size + 1) as 1 })}>+</button>
    {s.note && !s.hand.length && <div className="tg-note" role="status">{s.note}</div>}
    {s.hand.length > 0 && !s.menu && <div className="tg-hand"><span title={m.words(s.hand)}>Взято: {m.words(s.hand)}</span>
      <button type="button" className="b s" onClick={() => set(isolate(m, spread(m, s.hand)))}>Изолировать</button><button type="button" className="b s" onClick={() => set(hide(m, s.hand))}>Скрыть</button>
      {board.canEdit && <select className="f" style={{ width: 142, height: 24 }} aria-label="Отметить актуальность" disabled={busy} value="" onChange={(e) => void run({ kind: 'mark', ids: s.hand, act: e.target.value as Actuality })}><option value="" disabled>Актуальность…</option>{(Object.keys(ACT_NAMES) as Actuality[]).map((k) => <option key={k} value={k}>{ACT_NAMES[k]}</option>)}</select>}
      <button type="button" className="b s" aria-haspopup="menu" onClick={(e) => { const q = e.currentTarget.getBoundingClientRect(); set({ menu: { x: q.left, y: q.top - 4 } }); }}>Действия</button><button type="button" className="b s ghost" onClick={() => set({ hand: [] })}>Отпустить</button></div>}
  </footer>;
}

function TagMenu() {
  const t = React.useContext(TagContext)!, { m, s, set, board, partial, rows, layout, run } = t, taken = m.objects(s.hand), r = taken.length === 1 ? taken[0] : null, hand = s.hand;
  const done = (o: Partial<ViewState> = {}) => set({ menu: null, hand: [], ...o }), units = [...new Set(taken.map((k) => unitOf(k.code)))].filter(isRealUnit), items: MenuItem[] = [];
  const add = (label: string, onClick: () => void, o: Partial<MenuItem> = {}) => items.push({ label, onClick, ...o });
  if (!taken.length) {
    if (s.past.length) add('Шаг назад', () => set(back));
    add('Показать всё', () => { t.scrollTop(); set(calm(CLEAR)); }, { disabled: !partial });
    add('Настроить вид', () => done({ popup: 'view' }));
    add('Выгрузить', () => done({ panel: 'export' }));
  } else {
    const drafts = hand.filter((id) => { const k = m.byId.get(id); return k && canApprove(k, m.solo); }).length;
    items.push({ label: r ? m.main(r) : `Взято: ${m.words(hand)}`, disabled: true });
    add('Изолировать', () => { t.scrollTop(); set(isolate(m, spread(m, hand))); }, { separated: true });
    add('Скрыть', () => set(hide(m, hand)));
    if (r) add('Свойства', () => done({ card: r.id, tab: '', rename: '' }), { separated: true });
    if (r) add('Перейти в «Оборудование»', () => { done(); t.toEquipment(r); }, { disabled: r.state === 'void' || !r.pos });
    if (board.canEdit) add(drafts > 1 ? `Утвердить: ${drafts}` : 'Утвердить', () => { set({ menu: null }); void run({ kind: 'approve', ids: hand }); }, { separated: !r, disabled: !drafts });
    const more: MenuItem[] = [], also = (label: string, onClick: () => void, o: Partial<MenuItem> = {}) => more.push({ label, onClick, ...o });
    if (r && board.canEdit) also('Изменить тег', () => done({ rename: r.id, card: '' }), { disabled: !canRename(r, m.solo), title: r.state === 'out' ? 'Тег выдан, номер закреплён' : undefined });
    if (!m.solo && board.canEdit) also(r?.code.includes('-') ? 'Перетегировать всю установку' : 'Перетегировать', () => done({ panel: 'retag', retag: units }), { disabled: !units.length });
    also(s.compare.length ? 'Добавить к сравнению' : taken.length > 1 ? `Сравнить ${taken.length}` : 'Сравнить', () => set(compare(m, hand)), { disabled: taken.length > MAX_COMPARE || !!r && s.compare.includes(r.id), title: taken.length > MAX_COMPARE ? `Не больше ${MAX_COMPARE}` : undefined });
    if (r) also(`Взять все: ${manyOf(letterOf(r.code)).toLowerCase()}`, () => { const l = letterOf(r.code); set({ menu: null, hand: [...new Set(rows.filter((k) => letterOf(k.code) === l).flatMap((k) => wholeOf(layout.box.get(k.id), k.id)))] }); });
    also(`Выгрузить: ${tagsWord(hand.length)}`, () => set({ menu: null, panel: 'export' }));
    items.push({ label: 'Ещё', items: more });
  }
  return <ContextMenu x={s.menu!.x} y={s.menu!.y} items={items} onClose={() => set({ menu: null })} />;
}
