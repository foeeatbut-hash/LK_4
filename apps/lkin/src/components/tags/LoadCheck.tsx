/** Шаги загрузки после выбора файла: столбцы чужого файла и проверка с вопросами. */
import React from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { className } from '../../../shared/tags/classes';
import { NEW_LETTERS, nameKey, NO_CHOICE, type LoadChoice, type LoadKind, type LoadPlan, type LoadReply, type LoadRow, type SheetColumns, type SheetField } from '../../../shared/tags/excel';

const FIELDS: Array<[SheetField, string]> = [['unit', 'Тег установки'], ['name', 'Элемент'], ['no', '№'], ['tag', 'Тег элемента']];
export function LoadColumns({ reply, columns, error, onChange }: { reply: LoadReply; columns: SheetColumns; error: string; onChange: (c: SheetColumns) => void }) {
  const heads = reply.heads.map((h, i) => h || `Столбец ${i + 1}`);
  return <>
    <span className="mut">Укажите, в каких столбцах что лежит.</span>
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 12 }}>
      {FIELDS.map(([k, text]) => <label key={k} className="k">{text}<select className="f" value={columns[k]} onChange={(e) => onChange({ ...columns, [k]: Number(e.target.value) })}>
        <option value={-1} disabled={k !== 'no'}>{k === 'no' ? 'нет' : 'выберите'}</option>
        {heads.map((h, i) => <option key={i} value={i}>{h}</option>)}
      </select></label>)}
    </div>
    <div className="bad" role="alert" style={{ minHeight: 20 }}>{error}</div>
    <div className="box"><table className="tb"><thead><tr>{heads.map((h, i) => <th key={i} scope="col">{h}</th>)}</tr></thead><tbody>{reply.sample.map((r, n) => <tr key={n}>{heads.map((_, i) => <td key={i}>{r[i]}</td>)}</tr>)}</tbody></table></div>
  </>;
}

/** Порядок важен: по нему выбирается, что показать сначала */
const KINDS: Array<[LoadKind, string]> = [['change', 'Изменятся'], ['new', 'Новые'], ['clear', 'Снимутся'], ['ask', 'Нужен ответ'], ['error', 'Ошибки'], ['same', 'Без изменений']];
const FIRST: LoadKind[] = ['ask', 'error', 'change', 'new', 'clear', 'same'];
type Item = { key: string; row: LoadRow } | { key: string; name: string; title: string; n: number };

export function LoadCheck({ plan, choice, onChoice, planning, busy, error }: { plan: LoadPlan; choice: LoadChoice; onChoice: (c: LoadChoice) => void; planning: boolean; busy: boolean; error: string }) {
  const [want, setWant] = React.useState<LoadKind | ''>(''), kind = want && plan.counts[want] ? want : FIRST.find((k) => plan.counts[k]) ?? 'same';
  const items = React.useMemo(() => {
    const rows = plan.rows.filter((r) => r.kind === kind), names = new Map<string, { title: string; n: number }>();
    for (const r of rows) if (r.ask === 'kind') { const k = nameKey(r.name), a = names.get(k); if (a) a.n++; else names.set(k, { title: r.name, n: 1 }); }
    // Вопрос о типе один на название и прокручивается вместе со строками: ответ не сдвигает окно
    return [...[...names].map(([name, v]): Item => ({ key: `?${name}`, name, ...v })), ...rows.map((row): Item => ({ key: `${row.n}:${row.pos}`, row }))];
  }, [plan, kind]);
  const box = React.useRef<HTMLDivElement>(null);
  const virtual = useVirtualizer({ count: items.length, getScrollElement: () => box.current, estimateSize: () => 33, getItemKey: (i) => items[i].key, overscan: 12, scrollMargin: 28 });
  React.useEffect(() => { if (box.current) box.current.scrollTop = 0; }, [kind]);

  const answer = (n: number, v: string) => { const rows = { ...choice.rows }; if (v) rows[n] = v; else delete rows[n]; onChoice({ ...choice, rows }); };
  const answered = Object.keys(choice.rows).length + Object.keys(choice.kinds).length > 0;
  const toggle = (k: 'approved' | 'follow' | 'order', text: string) => <label className="row"><input type="checkbox" checked={choice[k]} onChange={(e) => onChoice({ ...choice, [k]: e.target.checked })} />{text}</label>;
  const skip = (n: number) => <button type="button" className="b s" onClick={() => answer(n, 'skip')}>Пропустить</button>;
  const controls = (r: LoadRow) => {
    if (r.ask === 'clash') return <>{([['file', 'Из файла'], ['base', 'Как в программе']] as const).map(([v, text]) => <button key={v} type="button" className="c" aria-pressed={choice.rows[r.n] === v} onClick={() => answer(r.n, v)}>{text}</button>)}{skip(r.n)}</>;
    if (r.ask === 'which') return <><select className="f" aria-label={`Какой элемент в строке ${r.n}`} value={r.pick?.some((p) => p.pos === choice.rows[r.n]) ? choice.rows[r.n] : ''} onChange={(e) => answer(r.n, e.target.value)}><option value="" disabled>Выберите…</option>{r.pick?.map((p) => <option key={p.pos} value={p.pos}>{p.text}</option>)}</select>{skip(r.n)}</>;
    if (r.ask === 'kind') return skip(r.n);
    return choice.rows[r.n] && !r.follows ? <button type="button" className="b s" onClick={() => answer(r.n, '')}>Отменить ответ</button> : null;
  };

  return <>
    <div className="row" inert={busy}>
      {KINDS.map(([k, text]) => <button key={k} type="button" className="c" aria-pressed={kind === k} disabled={!plan.counts[k]} onClick={() => setWant(k)}>{text} {plan.counts[k]}</button>)}
      <span style={{ flex: 1 }} />
      {answered && <button type="button" className="b s" onClick={() => onChoice({ ...choice, rows: NO_CHOICE.rows, kinds: NO_CHOICE.kinds })}>Сбросить ответы</button>}
    </div>
    <div className="row" inert={busy || planning} style={{ minHeight: 20, columnGap: 20 }}>
      {(plan.approved > 0 || choice.approved) && toggle('approved', `Менять утверждённые теги${plan.approved ? `: ${plan.approved}` : ''}, они станут черновиками`)}
      {(plan.follows > 0 || !choice.follow) && toggle('follow', `Поменять начало тегов у состава: ${plan.follows}`)}
      {(choice.order || plan.rows.some((r) => r.ask === 'which')) && toggle('order', 'Одинаковые без № разложить по порядку строк')}
    </div>
    <div className={error ? 'bad' : 'mut'} role="status" style={{ minHeight: 20 }}>{error || (planning ? 'Проверяю…' : '')}</div>
    <div className="box" inert={busy || planning} ref={box} role="table" aria-rowcount={items.length + 1} aria-busy={planning}>
      <div className="tg-vr head" role="row">{['Строка', 'Установка', 'Элемент', 'Было', 'Станет', 'Пояснение'].map((h) => <span key={h} role="columnheader">{h}</span>)}</div>
      <div style={{ height: virtual.getTotalSize(), position: 'relative', minWidth: 926 }}>
        {virtual.getVirtualItems().map((v) => {
          const it = items[v.index], place: React.CSSProperties = { position: 'absolute', top: 0, left: 0, width: '100%', transform: `translateY(${v.start - 28}px)` };
          if (!('row' in it)) return <div key={v.key} ref={virtual.measureElement} data-index={v.index} className="tg-vr ask-kind" role="row" style={place}>
            <span role="cell">Что такое «{it.title}»? (строк: {it.n})</span>
            <span role="cell"><select className="f" aria-label={`Тип элемента «${it.title}»`} value={choice.kinds[it.name] ?? ''} onChange={(e) => onChoice({ ...choice, kinds: { ...choice.kinds, [it.name]: e.target.value } })}><option value="" disabled>Выберите тип…</option>{NEW_LETTERS.map((l) => <option key={l} value={l}>{className(l)} ({l})</option>)}</select></span>
          </div>;
          const r = it.row;
          return <div key={v.key} ref={virtual.measureElement} data-index={v.index} className="tg-vr" role="row" style={place}>
            <span role="cell">{r.n}</span><span role="cell">{r.unit}</span><span role="cell">{r.name}{r.no && ` № ${r.no}`}</span>
            <span role="cell" className="mono">{r.was || <span className="mut">—</span>}</span><span role="cell" className="mono">{r.now || <span className="mut">—</span>}</span>
            <span role="cell" className="row"><span className={r.kind === 'error' ? 'bad' : ''}>{r.why}</span>{controls(r)}</span>
          </div>;
        })}
      </div>
    </div>
  </>;
}
