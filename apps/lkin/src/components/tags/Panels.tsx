/** Всё, что висит над полем: обзор разделов, предупреждение об отборе, фильтр, вид, сравнение. */
import React from 'react';
import { className, COMMON, count, letterOf, tagsWord, unitOf, unitsWord } from '../../../shared/tags/classes';
import type { Field } from '../../../shared/tags/model';
import type { TagModel } from '../../../shared/tags/model';
import type { TagRow } from '../../../shared/tags/types';
import { isFull, NO_FILTER, OPS, partWords, PROPS, READY, say, type Cond, type Filter, type Op, type Prop } from './filter';
import { CARD_FIELDS, columnsOf, LOOK, PAINTS, PART_LINES, UNIT_LINES, type Look, type Paint, type Size } from './look';
import { SECTIONS } from './sections';
import { back, calm, CLEAR, isolate, useTags } from './state';

const num = (n: number) => n.toLocaleString('ru-RU');
export function tally(rows: readonly TagRow[]): string {
  const units = new Set(rows.map((r) => unitOf(r.code)).filter((u) => u !== COMMON)), n = units.size;
  return `${[...units].every((u) => u[0] === 'U') ? unitsWord(n) : count(n, 'единица', 'единицы', 'единиц')}, ${tagsWord(rows.filter((r) => r.state !== 'void').length)}`;
}

function Bar({ states }: { states: Record<string, number> }) {
  return <i aria-hidden>{PAINTS.state.keys.filter((k) => states[k]).map((k) => <span key={k} data-tone={k} style={{ flex: states[k] }} />)}</i>;
}
/** Обзор: сколько чего в проекте и что из этого ждёт решения. Нажатие показывает раздел */
export function Overview() {
  const { m, sections, s, set, scrollTop } = useTags();
  const choose = (section: number) => { scrollTop(); set(calm({ section, popup: '' })); };
  return <nav className="tg-over" aria-label="Разделы оборудования">
    <button type="button" aria-pressed={s.section < 0} onClick={() => choose(-1)}><span><b>Весь проект</b><small>{tally(m.rows)}</small></span><Bar states={sections.all} /></button>
    {sections.counts.map((c, i) => c.own + c.inside > 0 && <button key={i} type="button" aria-pressed={s.section === i} onClick={() => choose(s.section === i ? -1 : i)}><span><b>{SECTIONS[i]}</b><small>{[c.own && `отдельно ${num(c.own)}`, c.inside && `в установках ${num(c.inside)}`].filter(Boolean).join(', ')}</small></span><Bar states={c.states} /></button>)}
  </nav>;
}

/** Пока показано не всё, об этом написано всегда: видно почему и как вернуть */
export function Strip() {
  const { m, s, set, rows, scrollTop } = useTags(), f = s.filter, conds = f.conds.filter(isFull);
  const items: Array<{ text: string; title: string; off: () => void }> = [];
  const add = (text: string, title: string, o: Parameters<typeof calm>[0]) => items.push({ text, title, off: () => { scrollTop(); set(calm(o)); } });
  if (s.section >= 0) add(`Раздел: ${SECTIONS[s.section]}${s.inside ? '' : ', только отдельное оборудование'}`, 'Показать все разделы', { section: -1, inside: true });
  if (s.only) add(`Элементы изолированы: ${partWords(m, s.only)}`, 'Снять изоляцию', { only: null });
  if (s.hidden) add(`Некоторые элементы скрыты: ${partWords(m, s.hidden)}`, 'Показать скрытые', { hidden: null });
  for (const c of conds) add(say(m, c), 'Убрать условие', { filter: { ...f, conds: f.conds.filter((x) => x !== c) } });
  if (conds.length && f.show !== 'tag') add(f.show === 'unit' ? 'Установки целиком' : 'Установки, где этого нет', 'Показать сами теги', { filter: { ...f, show: 'tag' } });
  if (s.query.trim()) add(`Поиск: ${s.query.trim()}`, 'Очистить поиск', { query: '' });
  const shown = rows.filter((r) => r.state !== 'void').length, all = m.rows.filter((r) => r.state !== 'void').length;
  return <div className="tg-warn" role="status"><span title={tally(rows)} style={{ fontWeight: 600 }}>Показано {num(shown)} из {num(all)}</span>
    <div>{items.map((i) => <span key={i.text} className="item"><span className="cut" title={i.text}>{i.text}</span><button type="button" className="ib s" title={i.title} aria-label={`${i.title}: ${i.text}`} onClick={i.off}>×</button></span>)}</div>
    {!!s.past.length && <button type="button" className="b s" onClick={() => set(back)}>Шаг назад</button>}
    <button type="button" className="b s" onClick={() => { scrollTop(); set(calm(CLEAR)); }}>Показать всё</button></div>;
}

const blank = (p: Prop): Cond => ({ p, op: OPS[PROPS[p].kind][0][0], v: PROPS[p].kind === 'set' ? [] : '' });
export function FilterPopup() {
  const t = useTags(), { m, s, set, rows, prefs, setPrefs } = t, f = s.filter, [name, setName] = React.useState('');
  const change = (filter: Filter) => { t.scrollTop(); set({ filter, card: '', rename: '', hand: [], note: '' }); }, at = (i: number, c: Cond) => change({ ...f, conds: f.conds.map((x, j) => (j === i ? c : x)) });
  const conds = f.conds.filter(isFull), next = (Object.keys(PROPS) as Prop[]).find((p) => !f.conds.some((c) => c.p === p)) ?? 'type';
  return <div className="tg-pop" role="dialog" aria-label="Отбор тегов" style={{ left: 8, top: 44, width: 'min(640px, calc(100% - 16px))', maxHeight: 'calc(100cqh - 100px)', overflow: 'auto', padding: 14 }}>
    <div className="tg-form">
      <div className="row"><span className="cap">Готовые</span>{READY.filter((v) => !(m.solo && v[0] === 'Без тега проекта')).map((v) => <button key={v[0]} type="button" className="c" onClick={() => change(v[1])}>{v[0]}</button>)}</div>
      {!!prefs.views.length && <div className="row"><span className="cap">Мои</span>{prefs.views.map((v, i) => <span key={i} className="c" style={{ paddingRight: 1 }}><button type="button" style={{ border: 0, background: 'none', padding: 0 }} onClick={() => { change(v.filter); setPrefs({ how: v.how, paint: v.paint, size: v.size, look: v.look }); }}>{v.name}</button><button type="button" className="ib s" aria-label={`Удалить «${v.name}»`} onClick={() => setPrefs({ views: prefs.views.filter((_, j) => j !== i) })}>×</button></span>)}</div>}
      {f.conds.length > 1 && <div className="row"><span className="cap">Совпадает</span>{([[false, 'всё'], [true, 'хотя бы одно']] as const).map((a) => <button key={a[1]} type="button" className="c" aria-pressed={f.any === a[0]} onClick={() => change({ ...f, any: a[0] })}>{a[1]}</button>)}</div>}
      {f.conds.map((c, i) => { const p = PROPS[c.p]; return <div key={i} className="box" style={{ padding: 8, display: 'grid', gap: 8 }}>
        <div className="row" style={{ flexWrap: 'nowrap' }}>
          <select className="f" style={{ width: 210 }} aria-label="Свойство" value={c.p} onChange={(e) => at(i, blank(e.target.value as Prop))}>{(Object.keys(PROPS) as Prop[]).map((k) => <option key={k} value={k}>{PROPS[k].name}</option>)}</select>
          <select className="f" style={{ width: 130 }} aria-label="Как сравнивать" value={c.op} onChange={(e) => at(i, { ...c, op: e.target.value as Op })}>{OPS[p.kind].map((o) => <option key={o[0]} value={o[0]}>{o[1]}</option>)}</select>
          {p.kind !== 'set' && c.op !== 'empty' && <input className="f" style={{ flex: 1 }} aria-label="Значение" placeholder={m.solo && c.p === 'num' ? '10SAD, 10SAD60AH001' : p.hint} value={c.v} onChange={(e) => at(i, { ...c, v: e.target.value })} />}
          <button type="button" className="ib" style={{ marginLeft: 'auto' }} aria-label="Убрать условие" onClick={() => change({ ...f, conds: f.conds.filter((_, j) => j !== i) })}>×</button>
        </div>
        {p.values && <div className="row">{p.values(m).map((v) => { const list = c.v as string[], on = list.includes(v[0]); return <button key={v[0]} type="button" className="c" aria-pressed={on} onClick={() => at(i, { ...c, v: on ? list.filter((x) => x !== v[0]) : [...list, v[0]] })}>{v[1]}</button>; })}</div>}
      </div>; })}
      <div className="row"><button type="button" className="b" onClick={() => change({ ...f, conds: [...f.conds, blank(next)] })}>Добавить условие</button></div>
      <div className="row"><span className="cap">Показать</span>{([['tag', 'Только эти теги'], ['unit', 'Установки целиком, где это есть'], ['none', 'Установки, где этого нет']] as const).map((a) => <button key={a[0]} type="button" className="c" aria-pressed={f.show === a[0]} onClick={() => change({ ...f, show: a[0] })}>{a[1]}</button>)}</div>
      <div className="row"><span style={{ marginRight: 'auto', fontWeight: 500 }}>Подходит: {tally(rows)}</span>
        <button type="button" className="b" disabled={!conds.length} onClick={() => change(NO_FILTER)}>Сбросить</button>
        <button type="button" className="b p" disabled={!conds.length || !rows.length} onClick={() => { t.scrollTop(); set(isolate(m, f.show === 'tag' ? { units: new Set(), ids: new Set(rows.map((r) => r.id)) } : { units: new Set(rows.map((r) => unitOf(r.code))), ids: new Set() })); }}>Изолировать найденное</button></div>
      <form className="row" onSubmit={(e) => { e.preventDefault(); if (!name.trim()) return; setPrefs({ views: [...prefs.views, { name: name.trim(), filter: f, how: prefs.how, paint: prefs.paint, size: prefs.size, look: prefs.look }] }); setName(''); }}><span className="cap">Сохранить вид</span><input className="f" style={{ width: 220 }} aria-label="Название вида" placeholder="Название" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} /><button className="b" disabled={!name.trim()}>Сохранить</button></form>
    </div>
  </div>;
}

export function ViewPopup() {
  const { m, prefs, setPrefs } = useTags(), look = prefs.look, set = (o: Partial<Look>) => setPrefs({ look: { ...look, ...o } });
  const unit = m.rows.find((r) => r.code[0] === 'U' && !r.code.includes('-') && r.state !== 'void' && m.inside(r).length > 0), part = unit && (m.inside(unit).find((r) => letterOf(r.code) === 'V') ?? m.inside(unit)[0]);
  const example = part ?? unit ?? m.rows.find((r) => r.state !== 'void');
  const flip = (k: 'card' | 'cols', v: string, min: number) => { const a = look[k] as string[], n = a.includes(v) ? a.filter((x) => x !== v) : [...a, v]; if (n.length >= min) set({ [k]: n } as Partial<Look>); };
  const chips = <T extends string | number>(name: string, list: Array<[T, string]>, on: (v: T) => boolean, go: (v: T) => void) => <div className="row"><span className="cap">{name}</span>{list.map((a) => <button key={a[0]} type="button" className="c" aria-pressed={on(a[0])} onClick={() => go(a[0])}>{a[1]}</button>)}</div>;
  const line = (k: 't2' | 't3' | 'u2' | 'u3', name: string, list: Array<[Field, string]>) => <label className="k">{name}<select className="f" value={look[k]} onChange={(e) => set({ [k]: e.target.value } as Partial<Look>)}>{list.filter((o) => !(m.solo && o[0] === 'code')).map((o) => <option key={o[0]} value={o[0]}>{o[1]}</option>)}</select></label>;
  return <div className="tg-pop" role="dialog" aria-label="Вид карточек" style={{ right: 8, top: 44, width: 'min(640px, calc(100% - 16px))', maxHeight: 'calc(100cqh - 100px)', overflow: 'auto', padding: 14 }}><div className="tg-form">
    {chips<Size>('Размер', [[0, 'Мелко'], [1, 'Средне'], [2, 'Крупно']], (v) => prefs.size === v, (size) => setPrefs({ size }))}
    {chips<Paint>('Раскраска', (Object.keys(PAINTS) as Paint[]).map((k) => [k, PAINTS[k].name]), (v) => prefs.paint === v, (paint) => setPrefs({ paint }))}
    {example && chips<Look['tag']>('Тег на карточке', [['full', `Полный: ${m.label(example, 'full')}`], ...(m.label(example, 'unit') !== m.label(example, 'full') ? [['unit', `Без проекта: ${m.label(example, 'unit')}`] as ['unit', string]] : []), ['short', `Короткий: ${m.label(example, 'short')}`]], (v) => look.tag === v, (tag) => set({ tag }))}
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10 }}>{line('u2', 'Установка, вторая строка', UNIT_LINES)}{line('u3', 'Установка, третья строка', UNIT_LINES)}{line('t2', 'Элемент, вторая строка', PART_LINES)}{line('t3', 'Элемент, третья строка (крупно)', PART_LINES)}</div>
    {chips('В карточке', CARD_FIELDS as Array<[string, string]>, (v) => look.card.includes(v), (v) => flip('card', v, 0))}
    {chips('В ведомости', columnsOf(m) as Array<[string, string]>, (v) => (look.cols as string[]).includes(v), (v) => flip('cols', v, 1))}
    <div className="row"><button type="button" className="b" onClick={() => setPrefs({ look: LOOK, size: 1 })}>Вернуть как было</button></div>
  </div></div>;
}

/** Сравнение до шести карточек: внизу, поле при этом остаётся видно */
export function Compare() {
  const { m, s, set, prefs, goTo } = useTags(), [only, setOnly] = React.useState(false), list = s.compare.flatMap((id) => m.byId.get(id) ?? []);
  const data = React.useMemo(() => compareRows(m, list), [m, s.compare]);
  const lines = data.lines.filter((l) => !only || l.diff), paint = PAINTS[prefs.paint];
  return <section className="tg-cmp" aria-label="Сравнение">
    <header><b style={{ fontWeight: 600 }}>Сравнение</b><span className="mut cut">{list.length < 2 ? 'Добавьте ещё: правая кнопка на теге, «Сравнить»' : 'Отличия выделены жёлтым'}</span>
      <button type="button" className="c" style={{ marginLeft: 'auto' }} aria-pressed={only} onClick={() => setOnly(!only)}>Только отличия</button><button type="button" className="ib" aria-label="Закрыть сравнение" onClick={() => set({ compare: [] })}>×</button></header>
    <div>
      {data.air && <div className="tg-air">{list.map((r, i) => <div key={r.id}><b className="cut mono" title={`${m.main(r)} ${r.nick}`}>{m.main(r)}</b>{data.air!.map((c) => { const k = data.inside[i].get(c); return <span key={c} className="cell"><span className={!k ? 'none' : new Set(data.inside.map((x) => x.get(c)?.brand ?? '')).size > 1 ? 'diff' : ''} data-tone={k && paint.tone(paint.of(m, k))} title={k ? `${m.main(k)}, ${m.name(k)}${k.brand ? `, ${k.brand}` : ''}` : `Нет: ${className(letterOf(c)).toLowerCase()}`}>{k ? m.solo ? m.tail(k) : c : '–'}</span></span>; })}</div>)}</div>}
      <table style={{ minWidth: 150 + list.length * 200 }}><thead><tr><th scope="col" style={{ width: 150 }} />{list.map((r) => <th key={r.id} scope="col"><div className="row" style={{ flexWrap: 'nowrap' }}><button type="button" className="c mono" title="Показать на поле" onClick={() => goTo(r)}>{m.main(r)}</button><button type="button" className="ib s" aria-label={`Убрать ${m.main(r)} из сравнения`} onClick={() => set({ compare: s.compare.filter((id) => id !== r.id) })}>×</button></div></th>)}</tr></thead>
        <tbody>{lines.map((l) => <tr key={l.name}><th scope="row">{l.name}</th>{l.cells.map((c, i) => <td key={i} className={l.diff ? 'diff' : ''}>{c || 'нет'}</td>)}</tr>)}
          {!lines.length && list.length > 1 && <tr><td colSpan={list.length + 1}>Отличий нет</td></tr>}</tbody></table>
    </div>
  </section>;
}
function compareRows(m: TagModel, list: TagRow[]) {
  const lines: Array<{ name: string; cells: string[]; diff: boolean }> = [];
  const line = (name: string, cells: string[]) => { if (cells.some(Boolean)) lines.push({ name, cells, diff: new Set(cells).size > 1 }); };
  const fields: Array<[Field, string]> = [['name', 'Наименование'], ['nick', 'Обозначение'], ['brand', 'Марка'], ['spec', 'Характеристика'], ['type', 'Тип'], ['parent', 'Входит в'], ['stw', 'Состояние'], ['actw', 'Актуальность'], ['file', 'Файл расчёта']];
  if (!m.solo) line('Тег проекта', list.map((r) => r.proj));
  for (const f of fields) line(f[1], list.map((r) => m.value(r, f[0])));
  const inside = list.map((r) => new Map(m.inside(r).sort((a, b) => a.order - b.order).map((k) => [k.code.slice(r.code.length + 1), k])));
  // Общий порядок агрегатов: среднее место каждого по ходу воздуха
  const place = new Map<string, [number, number]>();
  for (const map of inside) { const h = [...map.keys()].filter((c) => !c.includes('-')); h.forEach((c, i) => { const a = place.get(c) ?? [0, 0]; place.set(c, [a[0] + i / h.length, a[1] + 1]); }); }
  const air = [...place].sort((a, b) => a[1][0] / a[1][1] - b[1][0] / b[1][1]).map((a) => a[0]);
  for (const c of air) line(`${className(letterOf(c))} ${Number(/\d*$/.exec(c)![0])}`, inside.map((map) => { const k = map.get(c), kids = [...map.keys()].filter((x) => x.startsWith(`${c}-`)).length; return k ? [k.brand, k.spec, kids ? count(kids, 'деталь', 'детали', 'деталей') : ''].filter(Boolean).join(' · ') || m.name(k) : ''; }));
  return { lines, inside, air: air.length && list.every((r) => !r.code.includes('-')) ? air : null };
}
