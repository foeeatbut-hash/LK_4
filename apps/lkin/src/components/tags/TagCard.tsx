/** Карточка тега рядом с ним на поле и правка номера. Свойства оборудования здесь только читаются. */
import React from 'react';
import { className, COMMON, count, letterOf, unitOf } from '../../../shared/tags/classes';
import { canApprove } from '../../../shared/tags/checks';
import { ACT_NAMES } from '../../../shared/tags/model';
import { canRename, maxDigits, nextFree, numberOf, planRename } from '../../../shared/tags/rename';
import type { Actuality, TagRow } from '../../../shared/tags/types';
import type { TagComment, TagLogLine, WireRow } from '../../../shared/tags/wire';
import ModuleLaunchActions from '../modules/ModuleLaunchActions';
import { putRow, tagCall, tagUrl } from '../../store/projectTags';
import { useToastStore } from '../../store/toastStore';
import { one, type Prop } from './filter';
import { CARD_FIELDS } from './look';
import type { Box } from './layout';
import { calm, CLEAR, useTags } from './state';

const when = (at: string): string => { const d = new Date(at); return Number.isNaN(+d) ? '' : d.toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' }); };
const SOURCE: Partial<Record<string, string>> = { nick: 'из расчёта', brand: 'из «Оборудования»', spec: 'из «Оборудования»' };

/** Окошко встаёт сбоку от своего тега и целиком помещается в видимой части поля */
function Beside({ box, scroller, children, label, onClose }: { box?: Box; scroller: React.RefObject<HTMLDivElement | null>; children: React.ReactNode; label: string; onClose: () => void }) {
  const ref = React.useRef<HTMLDivElement>(null), [at, setAt] = React.useState<React.CSSProperties>({ visibility: 'hidden', left: 0, top: 0 });
  React.useLayoutEffect(() => {
    const el = scroller.current!, me = ref.current!;
    const place = () => {
      const W = el.clientWidth, H = el.clientHeight, w = Math.min(440, W - 16), left = el.scrollLeft, top = el.scrollTop, h = Math.min(me.scrollHeight + 2, H - 16);
      const b = box ?? { x: left + 24, y: top + 24, w: 0, h: 0 };
      const x = b.w > W - 2 * w ? left + W - w - 24 : b.x + b.w + 12 + w <= left + W ? b.x + b.w + 12 : b.x - w - 12 >= left ? b.x - w - 12 : left + W - w - 24;
      setAt({ left: Math.max(left + 8, x), top: Math.max(top + 8, Math.min(b.y - 8, top + H - h - 8)), width: w, maxHeight: H - 16 });
    };
    place();
    const ro = new ResizeObserver(place);
    ro.observe(el); for (const c of me.children) ro.observe(c);
    return () => ro.disconnect();
  }, [box?.x, box?.y, box?.w, scroller]);
  React.useEffect(() => { ref.current?.focus({ preventScroll: true }); }, []);
  return <div ref={ref} role="dialog" aria-label={label} tabIndex={-1} className="tg-pop tg-card" style={{ ...at, outline: 'none' }} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }}>{children}</div>;
}

export function TagCard({ scroller }: { scroller: React.RefObject<HTMLDivElement | null> }) {
  const t = useTags(), { m, s, set, board, prefs } = t, r = m.byId.get(s.card);
  if (!r) return null;
  const close = () => set({ card: '', tab: '' }), open = (x: TagRow) => t.goTo(x), root = unitOf(r.code), live = r.state !== 'void';
  const show = (f: Prop, v: string) => () => { t.scrollTop(); set(calm({ ...CLEAR, filter: one(f, v) })); };
  const seen = (k: string) => prefs.look.card.includes(k), props = CARD_FIELDS.slice(0, 7).filter((f) => seen(f[0])).map((f) => ({ k: f[0], t: f[1], v: m.value(r, f[0] as 'name') })).filter((p) => p.v);
  const siblings = (m.units.get(root) ?? []).filter((k) => k.state !== 'void'), wall = letterOf(r.code) === 'V' && r.code[0] === 'U' ? siblings.find((k) => letterOf(k.code) === 'W') : undefined;
  const fans = letterOf(r.code) === 'W' ? siblings.filter((k) => letterOf(k.code) === 'V' && k.code.split('-').length === 2).length : 0;
  const board0 = r.code !== root || r.code[0] !== 'U' ? undefined : siblings.find((k) => letterOf(k.code) === 'A');
  const state = r.state === 'out' ? 'Выдан, номер закреплён навсегда' : r.state === 'ok' ? 'Утверждён' : r.state === 'void' ? 'Снят' : 'Черновик, номер ещё может измениться';
  return (
    <Beside box={t.layout.box.get(r.id)} scroller={scroller} label={`Тег ${m.main(r)}`} onClose={close}>
      <div className="row" style={{ alignItems: 'flex-start', flexWrap: 'nowrap' }}>
        <div className="tg-form" style={{ flex: 1, gap: 6, minWidth: 0 }}>
          {!m.solo && r.proj && <><span className="sm mut">Тег проекта</span><b className="mono" style={{ fontSize: 19, lineHeight: '24px', fontWeight: 600, overflowWrap: 'anywhere' }}>{r.proj}</b></>}
          {m.solo && !r.proj ? <b style={{ fontWeight: 600 }}>Без тега</b> : <>
            <span className="sm mut">{m.solo ? 'Из чего состоит' : 'Тег компании'}</span>
            <div className={`tg-code${r.proj && !m.solo ? ' small' : ''}`}>
              {m.parts(r).map((p, i) => <button key={i} type="button" className="part" title="Показать такие же" onClick={p.start ? show('num', p.start) : !p.code ? () => { t.scrollTop(); set(calm(CLEAR)); } : p.code.includes('-') ? show('type', letterOf(p.code)) : show('num', m.solo ? m.main(m.byCode.get(p.code)!) : m.show(p.code))}><span className="mono">{p.text}</span><small>{p.title}</small></button>)}
            </div></>}
        </div>
        <button type="button" className="ib" aria-label="Закрыть карточку" onClick={close}>×</button>
      </div>
      {r.question && live && <Question r={r} />}
      <div className="row"><span className="state" data-tone={r.state}>{state}</span>
        {board.canEdit && canApprove(r, m.solo) && <button type="button" className="b s" disabled={t.busy} onClick={() => void t.run({ kind: 'approve', ids: [r.id] })}>Утвердить</button>}
        {board.canEdit && r.state === 'ok' && <button type="button" className="b s" disabled={t.busy} onClick={() => void t.run({ kind: 'draft', ids: [r.id] })}>Вернуть в черновик</button>}
      </div>
      {!live && <span className="mut">Номер закреплён за снятым тегом и другой позиции не достанется.</span>}
      {!!fans && <span className="mut">Группа: {count(fans, 'вентилятор', 'вентилятора', 'вентиляторов')}. В закупку идёт каждый отдельно.</span>}
      {!!props.length && <dl className="tg-props">{props.map((p) => <React.Fragment key={p.k}><dt>{p.t}</dt><dd>{p.v}{SOURCE[p.k] && <span className="mut sm"> {SOURCE[p.k]}</span>}</dd></React.Fragment>)}</dl>}
      {r.old && <span className="mut">Раньше: <span className="mono">{r.old}</span></span>}
      <div className="row">
        {board.canEdit && canRename(r, m.solo) && <button type="button" className="b" onClick={() => set({ card: '', rename: r.id })}>Изменить тег</button>}
        <button type="button" className="b" aria-haspopup="menu" onClick={(e) => { const q = e.currentTarget.getBoundingClientRect(); set({ menu: { x: q.left, y: q.bottom + 4 }, hand: t.layout.box.get(r.id)?.members ? [r.id, ...m.inside(r).map((k) => k.id)] : [r.id], card: '' }); }}>Действия</button>
        {live && r.pos && !r.code.startsWith(`${COMMON}-`) && <button type="button" className="b" onClick={() => t.toEquipment(r)}>Перейти в «Оборудование»</button>}
      </div>
      {(wall || board0) && <div className="row">{wall && <button type="button" className="b s" onClick={() => open(wall)}>Группа вентиляторов</button>}{board0 && <button type="button" className="b s" onClick={() => open(board0)}>Щит установки</button>}</div>}
      {(seen('cm') || seen('log')) && <div className="row">
        {seen('cm') && <button type="button" className="c" aria-pressed={s.tab === 'cm'} onClick={() => set({ tab: s.tab === 'cm' ? '' : 'cm' })}>Комментарии {r.comments}</button>}
        {seen('log') && <button type="button" className="c" aria-pressed={s.tab === 'log'} onClick={() => set({ tab: s.tab === 'log' ? '' : 'log' })}>История</button>}
      </div>}
      <ModuleLaunchActions entry="tag" entityId={r.id} projectId={t.projectId} />
      {s.tab === 'cm' && <Comments key={r.id} r={r} />}
      {s.tab === 'log' && <History key={r.id} r={r} />}
    </Beside>
  );
}

function Question({ r }: { r: TagRow }) {
  const { m, run, busy, board } = useTags(), family = m.family(r).length, [answer, setAnswer] = React.useState<'void' | 'other' | ''>('');
  const text = r.question === 'gone' ? `Позицию сняли в «Оборудовании». Тег уже ${r.state === 'out' ? 'выдан' : 'утверждён'}, поэтому сам не исчезнет.`
    : r.question === 'brand' ? `На этом месте теперь другая марка: ${r.brand} → ${r.questionTo}. Это та же позиция?`
      : `В «Оборудовании» уточнили тип: теперь это ${className(r.questionTo).toLowerCase()}. Дать новый тег?`;
  const no = r.question === 'gone' ? 'void' as const : 'other' as const, noText = r.question === 'gone' ? 'Снять тег' : r.question === 'brand' ? 'Другая, новый тег' : 'Дать новый тег';
  const yesText = r.question === 'gone' ? 'Оставить и проверить' : r.question === 'brand' ? 'Та же, тег прежний' : 'Оставить прежний';
  return <div className="ask" role="group" aria-label="Вопрос"><span>{text}</span>
    {board.canEdit && (answer ? <div className="row"><span>{family > 1 ? `Вместе с составом снимется тегов: ${family}.` : 'Прежний номер будет закрыт.'}</span><button type="button" className="b p" disabled={busy} onClick={() => void run({ kind: 'answer', id: r.id, answer })}>{noText}</button><button type="button" className="b" onClick={() => setAnswer('')}>Не надо</button></div>
      : <div className="row"><button type="button" className="b p" disabled={busy} onClick={() => void run({ kind: 'answer', id: r.id, answer: 'keep' })}>{yesText}</button><button type="button" className="b" disabled={busy} onClick={() => setAnswer(no)}>{noText}</button></div>)}
  </div>;
}

const toast = (e: unknown) => useToastStore.getState().addToast((e as Error).message, 'error');
function Comments({ r }: { r: TagRow }) {
  const { projectId, board } = useTags(), url = tagUrl(projectId, `/tags/${encodeURIComponent(r.id)}/comments`);
  const [list, setList] = React.useState<TagComment[] | null>(null), [text, setText] = React.useState(''), [act, setAct] = React.useState<Actuality>('info'), [busy, setBusy] = React.useState(false);
  const call = React.useCallback(async (u: string, method = 'GET', body?: unknown) => {
    setBusy(true);
    try { const d = await tagCall<{ comments: TagComment[]; row: WireRow | null }>(u, method, body); setList(d.comments); if (d.row && method !== 'GET') putRow(projectId, d.row); return true; } catch (e) { toast(e); return false; } finally { setBusy(false); }
  }, [projectId]);
  // Число на карточке изменилось: комментарий оставил кто-то другой
  React.useEffect(() => { void call(url); }, [url, r.comments, call]);
  return <div className="tg-form">
    {list && !!list.length && <div className="box notes">{list.map((c) => <div key={c.id}><span>{c.text}<br /><span className="sm mut">{[ACT_NAMES[c.act as Actuality], when(c.at), c.by].filter(Boolean).join(', ')}</span></span>{c.mine && board.canEdit && <button type="button" className="ib s" aria-label="Убрать комментарий" disabled={busy} onClick={() => void call(`${url}/${encodeURIComponent(c.id)}`, 'DELETE', {})}>×</button>}</div>)}</div>}
    {list && !list.length && <span className="mut">Комментариев нет</span>}
    {board.canEdit && r.state !== 'void' && <form className="row" style={{ flexWrap: 'nowrap' }} onSubmit={(e) => { e.preventDefault(); if (text.trim()) void call(url, 'POST', { text: text.trim(), act }).then((ok) => { if (ok) setText(''); }); }}>
      <input className="f" aria-label="Комментарий" placeholder="Комментарий" maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} />
      <select className="f" style={{ width: 122, flex: 'none' }} aria-label="Отметка" value={act} onChange={(e) => setAct(e.target.value as Actuality)}>{(['info', 'actual', 'warning', 'critical', 'draft'] as const).map((k) => <option key={k} value={k}>{ACT_NAMES[k]}</option>)}</select>
      <button className="b" disabled={busy || !text.trim()}>Добавить</button></form>}
  </div>;
}
function History({ r }: { r: TagRow }) {
  const { projectId } = useTags(), [lines, setLines] = React.useState<TagLogLine[] | null>(null);
  React.useEffect(() => { let on = true; tagCall<{ lines: TagLogLine[] }>(tagUrl(projectId, `/log?tag=${encodeURIComponent(r.id)}`)).then((d) => { if (on) setLines(d.lines); }, (e) => { if (on) { setLines([]); toast(e); } }); return () => { on = false; }; }, [projectId, r.id, r.version]);
  return lines && <div className="box notes">{lines.length ? lines.map((l) => <div key={l.id}><span>{l.what}<br /><span className="sm mut">{when(l.at)}, {l.who}</span></span></div>) : <div><span className="mut">Записей нет</span></div>}</div>;
}

export function RenameCard({ scroller }: { scroller: React.RefObject<HTMLDivElement | null> }) {
  const t = useTags(), { m, s, set } = t, r = m.byId.get(s.rename), [n, setN] = React.useState(r ? numberOf(r, m.solo) : ''), input = React.useRef<HTMLInputElement>(null);
  React.useEffect(() => { input.current?.select(); input.current?.focus({ preventScroll: true }); }, []);
  if (!r || !canRename(r, m.solo)) return null;
  const ctx = { rows: m.rows, solo: m.solo, show: (c: string) => m.show(c) }, plan = planRename(r, Number(n) || 0, ctx), off = !!plan.stop || plan.same || t.busy;
  const close = () => set({ rename: '', card: r.id });
  return <Beside box={t.layout.box.get(r.id)} scroller={scroller} label="Изменить тег" onClose={close}>
    <form className="tg-form" onSubmit={(e) => { e.preventDefault(); if (!off) void t.run({ kind: 'rename', id: r.id, number: Number(n) }).then((ok) => { if (ok) set({ rename: '' }); }); }}>
      <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'nowrap' }}><b className="mono" style={{ fontSize: 19, lineHeight: '24px', fontWeight: 600, overflowWrap: 'anywhere' }}>{m.solo ? plan.to : m.own(plan.to)}</b><button type="button" className="ib" aria-label="Закрыть" onClick={close}>×</button></div>
      <span className="mut">Сейчас {m.solo ? r.proj : m.prefix + m.show(r.code)}, {m.name(r).toLowerCase()}.{!m.solo && r.proj ? ' Тег проекта не меняется.' : ''}</span>
      <div className="row"><label className="cap" htmlFor="tg-number" style={{ width: 'auto' }}>Номер</label><input ref={input} id="tg-number" className="f mono" style={{ width: 90 }} inputMode="numeric" autoComplete="off" value={n} onChange={(e) => setN(e.target.value.replace(/\D/g, '').slice(0, maxDigits(r, m.solo)))} /><button type="button" className="b" onClick={() => setN(String(nextFree(r, ctx)))}>Следующий свободный</button></div>
      <div className={plan.stop || plan.warn ? 'ask' : ''} role="status" style={{ minHeight: 60, boxSizing: 'border-box' }}>{plan.stop || plan.warn}</div>
      <div className="row"><button className="b p" disabled={off}>{plan.swap ? 'Поменять местами' : 'Изменить тег'}</button></div>
    </form>
  </Beside>;
}
