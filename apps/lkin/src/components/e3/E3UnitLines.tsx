/**
 * Установка так, как её получит E3: линии и столбцы готового файла, приток сверху, вытяжка снизу.
 * Отдельно под линиями узлы, которых в файле не будет, с причиной.
 */
import React from 'react';
import type { UnitrElement } from '../../../e3/unitrJson';
import type { SchemeNode, SchemeUnit } from '../../lib/e3Scheme';
import { classTitle } from '../../../equipment/classes';
import { SectionTitle, Status } from '../ui';
import { NODE_STATE, nodeTitle } from './e3NodeText';

const muted = 'text-slate-500 dark:text-slate-400';

function Cell({ element, node, on, onPick }: { element: UnitrElement; node?: SchemeNode; on: boolean; onPick: (id: string) => void }) {
  const box = 'flex h-24 w-32 shrink-0 flex-col justify-between overflow-hidden rounded border p-2 text-left text-xs';
  if (!node) return <div className={`${box} border-dashed border-slate-200 dark:border-slate-700 ${muted}`} title={element.SchemaName}><span>{element.MainClass}</span></div>;
  return (
    <button type="button" aria-pressed={on} onClick={() => onPick(node.id)} title={`${element.SchemaName}\n${element.Description}`}
      className={`${box} cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800 ${on ? 'border-emerald-600 ring-1 ring-emerald-600' : 'border-slate-300 dark:border-slate-600'}`}>
      <span className="flex items-center gap-1"><b className="font-semibold">{element.EquipmentTag || '·'}</b><span className="min-w-0 flex-1 truncate">{classTitle(node.cls)}</span></span>
      <span className="block break-all font-mono leading-4 line-clamp-2">{element.SchemaName}</span>
      <span className={`block truncate font-mono ${muted}`}>{node.label || node.name}</span>
    </button>
  );
}

export default function E3UnitLines({ unit, byNode, active, onPick }: { unit: SchemeUnit; byNode: Map<string, SchemeNode>; active: string; onPick: (id: string) => void }) {
  const r = unit.result;
  const rows = r ? [
    { title: r.install.UseLine2 ? 'Приток' : 'Линия', line: r.install.Line1, ids: r.columns.line1 },
    ...(r.install.UseLine2 ? [{ title: 'Вытяжка', line: r.install.Line2, ids: r.columns.line2 }] : []),
  ] : [];
  const groups: Array<[string, SchemeNode[]]> = [
    ['Нужно выбрать решение', unit.missing],
    ['Отдельным блоком не идут', unit.nodes.filter((n) => n.state === 'covered')],
    ['Сняты с выгрузки', unit.nodes.filter((n) => n.state === 'off')],
  ];
  return (
    <div className="h-full overflow-auto p-4">
      {unit.problem && <p role="alert" className="fx-error mb-3">{unit.problem}</p>}
      {rows.length > 0 && <div className="overflow-x-auto pb-2">
        {rows.map((row) => (
          <section key={row.title} aria-label={row.title} className="mb-3 w-max">
            <div className="fx-label mb-1">{row.title}</div>
            <div className="flex gap-1">{row.line.map((e, i) => {
              const id = row.ids[i];
              return <Cell key={i} element={e} node={id ? byNode.get(id) : undefined} on={!!id && id === active} onPick={onPick} />;
            })}</div>
          </section>
        ))}
      </div>}
      {groups.map(([title, nodes]) => nodes.length > 0 && (
        <section key={title} aria-label={title}>
          <SectionTitle right={<span className={`text-xs ${muted}`}>{nodes.length}</span>}>{title}</SectionTitle>
          {nodes.map((n) => (
            <button key={n.id} type="button" className="fx-li w-full" aria-current={n.id === active} onClick={() => onPick(n.id)}>
              <span className="w-36 shrink-0 truncate text-left font-mono" title={nodeTitle(n)}>{nodeTitle(n)}</span>
              <span className="min-w-0 flex-1 truncate text-left" title={n.note || NODE_STATE[n.state].text}><Status tone={NODE_STATE[n.state].tone}>{n.note || NODE_STATE[n.state].text}</Status></span>
              <span className={`min-w-0 shrink-[9] truncate text-left ${muted}`}>{classTitle(n.cls)}</span>
            </button>
          ))}
        </section>
      ))}
      {unit.notes.length > 0 && <section aria-label="Замечания к файлу">
        <SectionTitle>Замечания к файлу</SectionTitle>
        <ul className={`list-disc space-y-0.5 pl-4 text-xs ${muted}`}>{unit.notes.map((t, i) => <li key={i}>{t}</li>)}</ul>
      </section>}
    </div>
  );
}
