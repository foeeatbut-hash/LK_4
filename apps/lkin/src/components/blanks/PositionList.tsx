/** Список позиций с галочками. Рисует только видимые строки: в проекте их бывают тысячи */
import React from 'react';
import type { BlankPick } from '../../../office/blank/types';
import { clickAll, clickRow, type Picked } from './pick';

const ROW = 32;
export interface PositionColumn { title: string; width: string; show: (p: BlankPick) => React.ReactNode }

export default function PositionList({ list, picked, onPick, columns, label, empty, disabled }: {
  list: BlankPick[]; picked: Picked; onPick: (p: Picked) => void; columns: PositionColumn[]; label: string; empty: React.ReactNode; disabled?: boolean;
}) {
  const box = React.useRef<HTMLDivElement>(null);
  const [view, setView] = React.useState({ top: 0, high: 600 });
  const measure = React.useCallback(() => { const b = box.current; if (b) setView({ top: b.scrollTop, high: b.clientHeight }); }, []);
  React.useLayoutEffect(() => {
    measure();
    if (!box.current || typeof ResizeObserver === 'undefined') return;
    const o = new ResizeObserver(measure);
    o.observe(box.current);
    return () => o.disconnect();
  }, [measure]);
  const keys = React.useMemo(() => list.map((p) => p.key), [list]);
  const on = keys.reduce((n, k) => n + (picked.on.has(k) ? 1 : 0), 0);
  const from = Math.max(0, Math.floor(view.top / ROW) - 8);
  const to = Math.min(list.length, Math.ceil((view.top + view.high) / ROW) + 8);
  const grid = { gridTemplateColumns: `28px ${columns.map((c) => c.width).join(' ')}` };
  const click = (key: string, shift: boolean) => { if (!disabled) onPick(clickRow(picked, keys, key, shift)); };
  const move = (e: React.KeyboardEvent<HTMLDivElement>, i: number) => {
    if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); click(keys[i], e.shiftKey); return; }
    const next = e.key === 'ArrowDown' ? i + 1 : e.key === 'ArrowUp' ? i - 1 : -1;
    if (next < 0 || next >= list.length) return;
    e.preventDefault();
    (box.current?.querySelector(`[data-row="${next}"]`) as HTMLElement | null)?.focus();
  };
  return (
    <div className="flex min-h-0 flex-1 flex-col" role="grid" aria-label={label} aria-multiselectable="true" aria-rowcount={list.length}>
      <div role="row" className="grid h-7 shrink-0 items-center gap-2 border-b border-[var(--flux-line)] px-3 text-xs font-medium text-slate-500 dark:text-slate-400" style={grid}>
        <input type="checkbox" className="h-4 w-4 cursor-pointer accent-emerald-600" aria-label="Выбрать все найденные" disabled={disabled || !list.length}
          checked={on > 0 && on === list.length} ref={(x) => { if (x) x.indeterminate = on > 0 && on < list.length; }} onChange={() => onPick(clickAll(picked, keys))} />
        {columns.map((c) => <span key={c.title} role="columnheader" className="truncate">{c.title}</span>)}
      </div>
      <div ref={box} className="min-h-0 flex-1 overflow-auto" onScroll={measure}>
        {!list.length ? empty : (
          <div className="relative" style={{ height: list.length * ROW }}>
            {list.slice(from, to).map((p, k) => {
              const i = from + k;
              const sel = picked.on.has(p.key);
              return (
                <div key={p.key} role="row" data-row={i} data-key={p.key} aria-selected={sel} tabIndex={i === from ? 0 : -1}
                  className={`absolute inset-x-0 grid cursor-default select-none items-center gap-2 border-b border-[var(--flux-line)] px-3 text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-500 ${sel ? 'fx-sel' : 'fx-hov'}`}
                  style={{ ...grid, top: i * ROW, height: ROW }} onClick={(e) => click(p.key, e.shiftKey)} onKeyDown={(e) => move(e, i)}>
                  <input type="checkbox" tabIndex={-1} checked={sel} readOnly aria-label={p.tag || p.name} className="pointer-events-none h-4 w-4 accent-emerald-600" />
                  {columns.map((c) => <span key={c.title} role="gridcell" className="min-w-0 truncate">{c.show(p)}</span>)}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
