/** Карточка узла: какое решение уйдёт в файл, почему, и как поставить другое */
import React, { useMemo, useState } from 'react';
import type { JsonPatch } from '../../../e3/jsonSettings';
import { buildRecipeFor } from '../../../e3/recipe';
import type { E3Solution, E3SolutionBook } from '../../../e3/solutionTypes';
import { classTitle } from '../../../equipment/classes';
import { optionsFor, type SchemeNode } from '../../lib/e3Scheme';
import { Btn, Input, Status } from '../ui';
import E3SelectionDialog from './E3SelectionDialog';
import { NODE_STATE, nodeTitle } from './e3NodeText';

const muted = 'text-slate-500 dark:text-slate-400';
const SHOWN = 100;
/** Узлы с одинаковыми признаками: их ответы и подходящие решения совпадают */
const likeKey = (n: SchemeNode) => JSON.stringify([n.cls, n.selection.status, n.selection.answers.map((a) => [a.feature, a.value]), (n.selection.solution ? [n.selection.solution] : n.selection.candidates).map((s) => s.id)]);

export default function E3NodeCard({ node, all, book, mayEdit, busy, onPatch }: {
  node: SchemeNode; all: SchemeNode[]; book: E3SolutionBook; mayEdit: boolean; busy: boolean; onPatch: (p: JsonPatch) => void;
}) {
  const [q, setQ] = useState('');
  const [why, setWhy] = useState(false);
  const like = useMemo(() => { const key = likeKey(node); return all.filter((n) => n.state !== 'off' && likeKey(n) === key); }, [all, node]);
  const options = useMemo(() => {
    const first = new Map([...node.selection.nearest.map((x) => [x.solution.id, 'ближайшее'] as const), ...node.selection.candidates.map((s) => [s.id, 'подходит'] as const)]);
    const low = q.trim().toLocaleLowerCase('ru');
    const list = optionsFor(book, node.cls).filter((s) => !low || `${s.id} ${s.name} ${s.subclass} ${s.description}`.toLocaleLowerCase('ru').includes(low));
    return { list: [...list.filter((s) => first.has(s.id)), ...list.filter((s) => !first.has(s.id))], first };
  }, [book, node, q]);
  const others = like.filter((n) => n.id !== node.id && n.solution?.id !== node.solution?.id);
  const pickedLike = like.filter((n) => n.state === 'picked');
  const choose = (s: E3Solution) => onPatch({ pick: { [node.id]: s.id } });
  const asked = node.selection.missingFeature === '@class' ? 'Основной класс' : book.features.find((f) => f.id === node.selection.missingFeature)?.title;
  const st = NODE_STATE[node.state], locked = !mayEdit || busy;

  return (
    <div className="flex h-full min-h-0 flex-col gap-3 p-3">
      <div className="shrink-0">
        <div className="break-all font-mono text-sm font-semibold">{nodeTitle(node)}</div>
        <div className={`text-xs ${muted}`}>{classTitle(node.cls)}{node.label && node.name ? ` · ${node.name}` : ''}{node.line ? ` · ${node.line === 'supply' ? 'приток' : 'вытяжка'}` : ''}</div>
        <div className="mt-2 text-xs"><Status tone={st.tone}>{st.text}</Status></div>
        {node.state === 'many' && asked && <p className={`mt-1 text-xs ${muted}`}>Не хватает ответа «{asked}». Выберите решение ниже или ответьте сразу за весь проект в «Настройках», если признак там есть.</p>}
        {node.note && <p className={`mt-1 text-xs ${muted}`}>{node.note}</p>}
        {node.solution && <p className="mt-2 text-xs"><span className="break-all font-mono">{node.solution.name}</span>{node.solution.description && <span className={`mt-0.5 block ${muted}`}>{node.solution.description}</span>}</p>}
      </div>
      <div className="flex shrink-0 flex-wrap gap-2">
        <Btn size="sm" onClick={() => setWhy(true)}>Как подобрано</Btn>
        {node.state === 'picked' && <Btn size="sm" disabled={locked} onClick={() => onPatch({ pick: { [node.id]: null } })}>Вернуть подбор</Btn>}
        <Btn size="sm" disabled={locked} onClick={() => onPatch({ off: { [node.id]: node.state !== 'off' } })}>{node.state === 'off' ? 'Вернуть в файл' : 'Не выгружать'}</Btn>
        {node.state === 'picked' && others.length > 0 && <Btn size="sm" disabled={locked} title="Узлам проекта с теми же признаками" onClick={() => onPatch({ pick: Object.fromEntries(others.map((n) => [n.id, node.solution!.id])) })}>Поставить всем таким же: {others.length}</Btn>}
        {node.state === 'picked' && !others.length && pickedLike.length > 1 && <Btn size="sm" disabled={locked} title="Узлам проекта с теми же признаками" onClick={() => onPatch({ pick: Object.fromEntries(pickedLike.map((n) => [n.id, null])) })}>Вернуть подбор всем таким же: {pickedLike.length}</Btn>}
      </div>
      {node.state !== 'off' && <section aria-label="Решения из каталога" className="flex min-h-0 flex-1 flex-col gap-2">
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Найти решение" aria-label="Найти решение" className="shrink-0" />
        <div className="min-h-0 flex-1 overflow-auto">
          {options.list.slice(0, SHOWN).map((s) => (
            <button key={s.id} type="button" disabled={locked} aria-pressed={node.solution?.id === s.id} onClick={() => choose(s)} title={s.description || undefined}
              className={`block w-full cursor-pointer rounded px-2 py-1.5 text-left text-xs hover:bg-slate-100 disabled:cursor-default dark:hover:bg-slate-800 ${node.solution?.id === s.id ? 'bg-emerald-50 dark:bg-emerald-500/10' : ''}`}>
              <span className="block break-all font-mono">{s.name}</span>
              <span className={`block truncate ${muted}`}>{options.first.has(s.id) ? `${options.first.get(s.id)} · ` : ''}{s.subclass || s.mainClass}</span>
            </button>
          ))}
          {!options.list.length && <p className={`text-xs ${muted}`}>{q ? 'Ничего не найдено.' : 'В каталоге нет решений для этого типа. Их добавляют на вкладке «Решения».'}</p>}
          {options.list.length > SHOWN && <p className={`px-2 py-1 text-xs ${muted}`}>Показано {SHOWN} из {options.list.length}. Уточните поиск.</p>}
        </div>
      </section>}
      {why && <E3SelectionDialog label={nodeTitle(node)} cls={node.cls} selection={node.selection} features={book.features}
        recipe={node.solution ? buildRecipeFor(node.solution, node.position, node.siblings, book) : undefined} onClose={() => setWhy(false)} />}
    </div>
  );
}
