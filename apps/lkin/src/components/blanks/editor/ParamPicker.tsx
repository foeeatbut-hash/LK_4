/**
 * Что можно вставить: поля позиции, её характеристики, связанное оборудование, проект, документ.
 * Рядом с названием — значение у позиции-примера: видно, что именно ляжет в документ.
 *
 * Связь раскрывается внутрь: «Управляет» → «Клапан» → тег, привод, ток. Путь виден сверху.
 */
import React from 'react';
import { ChevronRight, Search } from 'lucide-react';
import { DOC_FIELDS, ITEM_FIELDS, norm, readChip, RELATIONS } from '../../../../office/blank/lang';
import type { BlankData } from '../../../../office/blank/types';
import { Input, Seg } from '../../ui';
import type { BlanksApi } from '../api';
import type { Names } from '../names';
import { paramsOf, rowClass, type Place, type Root } from './exprs';
import { useTried } from './useTried';

export interface PickBase { api: BlanksApi; data: BlankData; names: Names; /** Позиции-примеры */ keys: string[]; place: Place }
export interface Pickable { raw: string; label: string; unit: string }
interface Step { expr: string; title: string; cls: string; many: boolean; pickClass: boolean }
interface Row { id: string; title: string; note?: string; pick?: Pickable; open?: Step; hint?: string }
const SHOW = 80;

export default function ParamPicker({ api, data, names, keys, place, onPick, root: only, className = '' }: PickBase & { onPick: (p: Pickable) => void; /** Только строка таблицы */ root?: Root; className?: string }) {
  const roots: Array<{ value: Root; label: string }> = [
    ...(place.rowMark && readChip(place.rowMark).dir === 'row' ? [{ value: 'row' as const, label: 'Строка таблицы' }] : []),
    ...(place.mode === 'one' ? [{ value: 'items' as const, label: 'Все выбранные' }, { value: 'it' as const, label: 'Одна из повтора' }] : [{ value: 'it' as const, label: 'Эта позиция' }]),
  ];
  const [chosen, setChosen] = React.useState<Root | ''>('');
  const root: Root = only || (roots.some((r) => r.value === chosen) ? chosen as Root : roots[0].value);
  const [path, setPath] = React.useState<Step[]>([]);
  const [query, setQuery] = React.useState('');
  React.useEffect(() => { setPath([]); setQuery(''); }, [root, place.rowMark, place.mode]);
  const start: Step = { expr: root, title: root === 'row' ? 'Строка' : root === 'items' ? 'Выбранные' : 'Позиция', cls: root === 'row' ? rowClass(place.rowMark, names, place.forClass) : place.forClass, many: root === 'items', pickClass: false };
  const step = path[path.length - 1] || start;
  const words = norm(query).split(' ').filter(Boolean);
  const fits = (...s: string[]) => !words.length || words.every((w) => norm(s.join(' ')).includes(w));

  const groups = React.useMemo(() => {
    const out: Array<{ title: string; rows: Row[]; more?: number }> = [];
    const add = (title: string, rows: Row[], cap = SHOW) => { if (rows.length) out.push({ title, rows: rows.slice(0, cap), more: rows.length - cap }); };
    const leaf = (raw: string, title: string, unit = '', note = '', hint = ''): Row => ({ id: raw, title, note, hint, pick: { raw, label: title, unit } });
    if (step.pickClass) {
      const have = new Map<string, number>();
      for (const p of data.positions) have.set(p.cls, (have.get(p.cls) || 0) + 1);
      add('Какое оборудование', [
        { id: 'any', title: 'Любое', open: { ...step, pickClass: false, cls: '', title: step.title } },
        ...data.classes.filter((c) => have.has(c.id) && fits(c.title, c.plural)).map((c): Row => ({ id: c.id, title: c.plural || c.title, open: { expr: `${step.expr}.${c.id}`, title: `${step.title}: ${c.title.toLowerCase()}`, cls: c.id, many: true, pickClass: false } })),
      ]);
      return out;
    }
    if (step.many) add('Всего', [leaf(`count(${step.expr})`, 'Сколько позиций')].filter((r) => fits(r.title)));
    add(step.many ? 'По каждой, через запятую' : root === 'it' && !path.length && step.cls ? names.classes.get(step.cls) || 'Позиция' : 'Поля', Object.entries(ITEM_FIELDS).filter(([k, t]) => k !== 'code' && fits(t)).map(([k, t]) => leaf(`${step.expr}.${k}`, t)));
    const params = paramsOf(data.params, step.cls).filter((p) => fits(p.key, p.group)).sort((a, b) => b.filled / b.total - a.filled / a.total || b.filled - a.filled);
    const by = new Map<string, Row[]>();
    for (const p of params.slice(0, SHOW * 2)) {
      const g = p.group || 'Характеристики';
      (by.get(g) || by.set(g, []).get(g)!).push(leaf(`${step.expr}.${p.seg}`, p.key, p.unit, p.unit, `Заполнено у ${p.filled} из ${p.total}`));
    }
    for (const [g, rows] of by) add(g, rows);
    if (params.length > SHOW * 2) out.push({ title: '', rows: [], more: params.length - SHOW * 2 });
    if (!step.many) add('Связанное оборудование', Object.entries(RELATIONS).filter(([, [t]]) => fits(t)).map(([k, [t, many]]) => ({ id: `rel:${k}`, title: t, open: { expr: `${step.expr}.${k}`, title: t, cls: k === 'unit' ? 'УСТАНОВКА' : '', many, pickClass: many } })));
    if (!path.length) {
      add('Проект', data.project.filter((f) => fits(f.title, 'проект')).map((f) => leaf(`project.${f.code}`, f.title, f.unit, f.unit)));
      add('Документ', [
        ...(root === 'row' ? [leaf('n', 'Номер строки')] : []),
        ...Object.entries(DOC_FIELDS).filter(([k]) => k !== 'count' || place.mode === 'one').map(([k, t]) => leaf(`doc.${k}`, t)),
      ].filter((r) => fits(r.title, 'документ')));
    }
    return out;
  }, [data, names, step.expr, step.cls, step.many, step.pickClass, path.length, query, root, place.mode]);

  const asked = React.useMemo(() => groups.flatMap((g) => g.rows.map((r) => r.pick?.raw || '').filter((r) => r && !/^doc\.pages?$/.test(r))).slice(0, 200), [groups]);
  const tried = useTried(api, keys, place, asked);
  const show = (r: Row): string => { const t = r.pick && tried.get(r.pick.raw); return t ? (t.empty ? '—' : t.text) : ''; };
  return (
    <div className={`flex min-h-0 flex-col ${className}`} data-blank-picker>
      <div className="flex shrink-0 flex-col gap-2 px-3 pb-2 pt-3">
        {!only && roots.length > 1 && <Seg label="Откуда взять" value={root} onChange={setChosen} options={roots} />}
        <label className="relative">
          <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Тег, расход, заказчик" aria-label="Поиск параметра" className="w-full pl-7" />
        </label>
        {path.length > 0 && (
          <nav aria-label="Где мы" className="flex flex-wrap items-center gap-0.5 text-xs text-slate-500 dark:text-slate-400">
            {[start, ...path].map((s, i, all) => (
              <React.Fragment key={i}>
                {i > 0 && <ChevronRight className="h-3 w-3" />}
                {i < all.length - 1 ? <button type="button" className="rounded px-1 py-0.5 hover:underline" onClick={() => { setPath(path.slice(0, i)); setQuery(''); }}>{s.title}</button> : <b className="px-1 font-semibold text-slate-800 dark:text-slate-100">{s.title}</b>}
              </React.Fragment>
            ))}
          </nav>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto pb-3">
        {!groups.length && <p className="px-3 py-2 text-xs text-slate-500 dark:text-slate-400">Такого параметра нет. Проверьте поиск или тип оборудования во вкладке «Документ».</p>}
        {groups.map((g, i) => (
          <section key={`${g.title}${i}`} aria-label={g.title}>
            {g.title && <h3 className="px-3 pb-0.5 pt-2.5 text-xs font-semibold text-slate-500 dark:text-slate-400">{g.title}</h3>}
            {g.rows.map((r) => (
              <button key={r.id} type="button" data-param={r.pick?.raw || r.id} title={r.hint || r.title} onMouseDown={(e) => e.preventDefault()}
                onClick={() => { if (r.pick) onPick(r.pick); else if (r.open) { setPath([...path.filter((s) => !s.pickClass), r.open]); setQuery(''); } }}
                className="fx-hov flex min-h-7 w-full items-center gap-2 px-3 py-1 text-left text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-500">
                <span className="min-w-0 flex-1 truncate">{r.title}</span>
                {r.open ? <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" /> : <span className="max-w-[45%] shrink-0 truncate text-xs text-slate-500 dark:text-slate-400">{show(r)}{r.note && show(r) && show(r) !== '—' ? ` ${r.note}` : ''}</span>}
              </button>
            ))}
            {!!g.more && g.more > 0 && <p className="px-3 py-1 text-xs text-slate-400">Ещё {g.more}. Найдите нужное поиском</p>}
          </section>
        ))}
      </div>
    </div>
  );
}
