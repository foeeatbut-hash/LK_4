/** Поле тегов: карточки, установки, группы. Рисуется только то, что попало на экран. */
import React from 'react';
import { createPortal } from 'react-dom';
import { count } from '../../../shared/tags/classes';
import type { TagRow } from '../../../shared/tags/types';
import { CARD_FIELDS, columnsOf, PAINTS, type Look } from './look';
import { wholeOf, type Box } from './layout';
import { calm, useTags, type TagScreen } from './state';

const px = (b: { x: number; y: number; w: number; h: number }): React.CSSProperties => ({ left: b.x, top: b.y, width: b.w, height: b.h });
const WIDE: Record<string, string> = { main: '176px', code: '176px', type: 'minmax(0,1.2fr)', name: 'minmax(0,1.6fr)', brand: 'minmax(0,1.2fr)' };

/** Три строки карточки: тег, под ним тег компании или то, что человек выбрал в «Виде» */
function lines(t: TagScreen, r: TagRow, b: Box): string[] {
  const { m, prefs: { look } } = t;
  if (b.members) {
    const asks = b.members.filter((k) => k.question).length, inside = b.members.filter((k) => k !== r).length, all = m.inside(r).length;
    const inn = asks ? count(asks, 'вопрос', 'вопроса', 'вопросов') : `${inside < all ? 'Видно' : 'Внутри'}: ${inside}`, value = (f: Look['u2']) => (f === 'inn' ? inn : m.value(r, f));
    const label = m.solo || !r.proj ? m.label(r, look.tag) : r.proj, named = !r.brought && r.nick && r.nick.length < 8 && r.nick !== m.main(r) ? ` · ${r.nick}` : '';
    const second = m.solo ? value(look.u2) : r.proj ? m.own(r.code) : look.u2 === 'name' && r.nick.length > 7 ? r.nick : value(look.u2);
    return [label + named, second, asks ? inn : value(look.u3)];
  }
  if (!m.solo && r.proj) return [r.proj, look.tag === 'full' ? m.own(r.code) : m.show(r.code), m.value(r, look.t2)];
  return [m.label(r, look.tag), m.value(r, look.t2), m.value(r, look.t3)];
}

export function Field({ scroller, go }: { scroller: React.RefObject<HTMLDivElement | null>; /** Соседние карточки съезжают плавно */ go: boolean }) {
  const t = useTags(), { m, s, set, prefs, layout: L } = t, paint = PAINTS[prefs.paint];
  const [top, setTop] = React.useState(0), [high, setHigh] = React.useState(900);
  const [lasso, setLasso] = React.useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const [tip, setTip] = React.useState<{ id: string; at: DOMRect } | null>(null), wait = React.useRef(0);

  React.useLayoutEffect(() => {
    const el = scroller.current!;
    const see = () => { setHigh(el.clientHeight || 900); };
    const move = () => { setTip(null); setTop((was) => (Math.abs(el.scrollTop - was) > 250 || el.scrollTop < 50 && was ? el.scrollTop : was)); };
    const ro = new ResizeObserver(see);
    see(); ro.observe(el); el.addEventListener('scroll', move, { passive: true });
    return () => { ro.disconnect(); el.removeEventListener('scroll', move); };
  }, [scroller]);
  React.useEffect(() => () => clearTimeout(wait.current), []);
  // Отбор сменился: поле могло стать короче, и прокрутка уже другая
  React.useLayoutEffect(() => { const y = scroller.current?.scrollTop ?? 0; setTop((was) => (Math.abs(y - was) > 250 ? y : was)); }, [L, scroller]);

  const from = top - 500, to = top + high + 900, near = (b: { y: number; h?: number }) => b.y + (b.h || 24) > from && b.y < to;
  const taken = React.useMemo(() => new Set(s.hand), [s.hand]), cols = columnsOf(m).filter((c) => prefs.look.cols.includes(c[0])), grid = cols.map((c) => WIDE[c[0]] ?? 'minmax(0,1fr)').join(' ');

  const press = (r: TagRow, b: Box) => (e: React.MouseEvent) => {
    e.stopPropagation(); clearTimeout(wait.current); setTip(null);
    if (e.ctrlKey || e.metaKey) { const ids = wholeOf(b, r.id); set((x) => ({ hand: x.hand.includes(r.id) ? x.hand.filter((i) => !ids.includes(i)) : [...new Set([...x.hand, ...ids])], card: '', rename: '', popup: '' })); return; }
    if (b.unit) t.toggleUnit(r, b.unit, e.shiftKey);
    else if (e.detail === 2 && r.state !== 'void' && r.pos) t.toEquipment(r);
    else set({ card: r.id, tab: '', rename: '', popup: '', note: '' });
  };
  const menu = (r: TagRow, b: Box) => (e: React.MouseEvent) => { e.preventDefault(); e.stopPropagation(); setTip(null); set((x) => ({ menu: { x: e.clientX, y: e.clientY }, popup: '', card: '', rename: '', note: '', hand: x.hand.includes(r.id) ? x.hand : wholeOf(b, r.id) })); };
  const hover = (e: React.PointerEvent | React.FocusEvent) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('.tg-t'), id = el?.dataset.id ?? '', b = L.box.get(id);
    clearTimeout(wait.current);
    if (!el || !b || b.w >= 60 || s.menu || s.card || s.rename || 'buttons' in e && e.buttons) { setTip(null); return; }
    if (tip?.id !== id) wait.current = window.setTimeout(() => setTip({ id, at: el.getBoundingClientRect() }), tip ? 0 : 110);
  };
  /** Рамка по пустому месту берёт всё, чего коснулась */
  const catchTiles = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button || (e.target as HTMLElement).closest('button, .tg-pop')) return;
    const el = e.currentTarget, at = (v: { clientX: number; clientY: number }): [number, number] => { const r = el.getBoundingClientRect(), k = r.width / el.offsetWidth || 1; return [(v.clientX - r.left) / k, (v.clientY - r.top) / k]; };
    const a = at(e);
    let last: typeof lasso = null;
    const move = (v: PointerEvent) => { const b = at(v); last = { x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]), w: Math.abs(a[0] - b[0]), h: Math.abs(a[1] - b[1]) }; setLasso(last); };
    const stop = () => {
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', stop); window.removeEventListener('pointercancel', stop);
      setLasso(null);
      const l = last;
      if (!l || l.w + l.h < 8) { set({ card: '', rename: '', popup: '', note: '' }); return; }
      set(calm({ popup: '', hand: [...new Set([...L.box].filter(([, b]) => b.x < l.x + l.w && b.x + b.w > l.x && b.y < l.y + l.h && b.y + b.h > l.y).flatMap(([id, b]) => wholeOf(b, id)))] }));
    };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', stop); window.addEventListener('pointercancel', stop);
  };

  const tiles: React.ReactNode[] = [];
  for (const [id, b] of L.box) {
    if (!near(b)) continue;
    const r = m.byId.get(id);
    if (!r) continue;
    const text = lines(t, r, b), sheet = prefs.how === 'sheet', dot = b.w < 60, kinds = b.members && new Set(b.members.map((k) => paint.of(m, k)));
    const key = kinds ? paint.first.find((k) => kinds.has(k)) ?? paint.of(m, r) : paint.of(m, r), about = `${m.main(r)}${r.proj && !m.solo ? `, тег компании ${m.own(r.code)}` : ''}, ${m.name(r)}${r.brand ? `, ${r.brand}` : ''}, ${m.value(r, 'stw').toLowerCase()}`;
    const cls = ['tg-t', b.members && 'unit', dot && 'dot', b.open && 'on', (taken.has(id) || s.card === id) && 'took', r.state === 'void' && 'void', !b.members && s.query.trim() && !m.matches(r, s.query) && 'dim'].filter(Boolean).join(' ');
    tiles.push(
      <button key={id} type="button" className={cls} data-id={id} data-tone={paint.tone(key)} style={px(b)} title={dot ? undefined : about} aria-label={b.members ? `${b.open ? 'Свернуть' : 'Раскрыть'} ${about}, ${text[2]}` : about}
        aria-expanded={b.members ? !!b.open : undefined} onClick={press(r, b)} onContextMenu={menu(r, b)}>
        {sheet ? <span className="cells" style={{ gridTemplateColumns: grid }}>{cols.map((c) => <span key={c[0]} style={c[0] === 'main' ? undefined : { fontWeight: 400 }}>{m.value(r, c[0])}</span>)}</span>
          : !dot && <span><span className="mono">{text[0]}</span>{b.h >= 44 && text[1] && <span>{text[1]}</span>}{b.h >= 58 && text[2] && <span>{text[2]}</span>}</span>}
      </button>);
  }

  return (
    <div className={`tg-field${go ? ' go' : ''}`} style={{ width: L.width, height: Math.max(L.height, high - 4) }} onPointerDown={catchTiles} onPointerOver={(e) => { if (e.pointerType !== 'touch') hover(e); }} onPointerLeave={() => { clearTimeout(wait.current); setTip(null); }}
      onFocus={(e) => { if (e.target.matches(':focus-visible')) hover(e); }} onBlur={() => setTip(null)}
      onContextMenu={(e) => { e.preventDefault(); set({ menu: { x: e.clientX, y: e.clientY }, hand: [], card: '', rename: '', popup: '', note: '' }); }}>
      {L.bands.map((b, i) => near(b) && <div key={`b${i}`} aria-hidden className={`tg-band ${b.kind}`} style={px(b)} />)}
      {L.titles.map((g) => near(g) && (
        <div key={`${g.name}${g.x}.${g.y}`} className={`tg-title${g.big ? ' big' : ''}`} style={{ left: g.x, top: g.y, maxWidth: g.w }}>
          <button type="button" title="Взять все теги группы" onClick={() => set(calm({ hand: g.ids }))}>{g.name}</button>
          <span className="mut cut">{g.sub}</span>
          {g.root && <button type="button" className="b s" onClick={() => set({ card: g.root!, tab: '', rename: '', popup: '', note: '' })}>Свойства</button>}
          {g.unit && g.root && <button type="button" className="b s" onClick={() => t.toggleUnit(m.byId.get(g.root!)!, g.unit!)}>Свернуть</button>}
          {!!g.approve && t.board.canEdit && <button type="button" className="b s" disabled={t.busy} onClick={() => void t.run({ kind: 'approve', ids: g.ids })}>Утвердить {g.approve}</button>}
        </div>))}
      {tiles}
      {L.headY > 0 && <div className="tg-sheet" style={{ left: 24, top: L.headY, width: L.width - 48, gridTemplateColumns: grid }}>{cols.map((c) => <span key={c[0]}>{c[1]}</span>)}</div>}
      {L.more.map((g) => near(g) && <button key={g.group} type="button" className="tg-more" style={px(g)} title={g.open ? 'Свернуть' : 'Показать все'} onClick={() => set((x) => ({ wide: { ...x.wide, [g.group]: !g.open } }))}>{g.open ? (prefs.size ? 'Свернуть' : '−') : `${prefs.size ? 'ещё ' : '+'}${g.hidden}`}</button>)}
      {lasso && <div className="tg-lasso" style={px(lasso)} />}
      {!L.box.size && <div className="tg-title big" style={{ left: 24, top: 24 }}><b>{m.rows.length ? 'Ничего не найдено' : 'Тегов пока нет'}</b><span className="mut">{m.rows.length ? 'Нажмите «Показать всё», чтобы увидеть остальные' : 'Загрузите расчёт или добавьте позиции в «Оборудовании», теги появятся здесь сразу'}</span></div>}
      {tip && <Tip id={tip.id} at={tip.at} box={L.box.get(tip.id)} />}
    </div>
  );
}

/** Карточка при наведении на мелкий тег: то же, что показала бы крупная */
function Tip({ id, at, box }: { id: string; at: DOMRect; box?: Box }) {
  const { m, prefs } = useTags(), r = m.byId.get(id), ref = React.useRef<HTMLDivElement>(null), [y, setY] = React.useState(at.top - 10);
  React.useLayoutEffect(() => { setY(Math.max(8, Math.min(at.top - 10, window.innerHeight - (ref.current?.offsetHeight ?? 200) - 56))); }, [at, id]);
  if (!r) return null;
  const right = at.right + 274 < window.innerWidth, inside = box?.members?.filter((k) => k !== r && k.state !== 'void' && k.code.split('-').length === 2).sort((a, b) => a.order - b.order).slice(0, 14) ?? [];
  const props = CARD_FIELDS.slice(1, 7).filter((f) => prefs.look.card.includes(f[0])).map((f) => [f[1], m.value(r, f[0] as 'nick')]).filter((p) => p[1]);
  return createPortal(
    <div ref={ref} className="tg tg-tip" aria-hidden style={{ left: right ? at.right + 10 : at.left - 274, top: y, transformOrigin: `${right ? -10 : 274}px ${at.top + at.height / 2 - y}px` }}>
      <header><b className="mono">{m.main(r)}</b><span className="state sm" data-tone={box?.members?.some((k) => k.question) ? 'ask' : m.stateOf(r)}>{box?.members?.some((k) => k.question) ? 'Есть вопрос' : m.value(r, 'stw')}</span></header>
      {r.proj && !m.solo && <div className="sm mut">Тег компании {m.own(r.code)}</div>}
      <div style={{ fontWeight: 500 }}>{m.name(r)}</div>
      {!!props.length && <dl>{props.map((p) => <React.Fragment key={p[0]}><dt>{p[0]}</dt><dd>{p[1]}</dd></React.Fragment>)}</dl>}
      {!!inside.length && <footer className="mono">{inside.map((k) => <span key={k.id} data-tone={m.stateOf(k)}>{m.solo ? m.tail(k) : k.code.split('-')[1]}</span>)}</footer>}
    </div>, document.body);
}
