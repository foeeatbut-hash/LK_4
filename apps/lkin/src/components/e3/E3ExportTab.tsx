/**
 * «Выгрузка»: установки проекта, их линии как в файле и узел справа. Единственное место программы, откуда уходит JSON.
 *
 * Файл собирается здесь же из того, что на экране. Узлы без решения в файл не попадают, поэтому перед
 * записью окно называет их и спрашивает. Отметка о выгрузке ставится только после записи на диск.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Download, Tags } from 'lucide-react';
import type { JsonPatch } from '../../../e3/jsonSettings';
import { saveSet, tagListName, tagListRows, tagListText } from '../../lib/e3Files';
import type { SchemeUnit } from '../../lib/e3Scheme';
import { count } from '../../lib/plural';
import { useTagBoard } from '../../store/projectTags';
import { useToastStore } from '../../store/toastStore';
import { Btn, Dialog, Empty, FilterSeg, Input, Status, Toolbar } from '../ui';
import { useJump, type JumpProps } from './e3Jump';
import E3NodeCard from './E3NodeCard';
import E3UnitLines from './E3UnitLines';
import { nodeTitle, unitState } from './e3NodeText';
import type { E3Project } from './useE3Project';

const muted = 'text-slate-500 dark:text-slate-400';
type View = 'all' | 'todo' | 'new' | 'changed';
const FITS: Record<View, (u: SchemeUnit) => boolean> = { all: () => true, todo: (u) => !!u.problem || u.missing.length > 0, new: (u) => !u.done, changed: (u) => u.changed };
const units = (n: number) => count(n, 'установка', 'установки', 'установок');

export default function E3ExportTab({ data, projectId, projectName, mayEdit, focusId, jump, onOpenSolutions }: {
  data: E3Project; projectId: string; projectName: string; mayEdit: boolean; focusId: string; jump: JumpProps; onOpenSolutions: () => void;
}) {
  const { scheme, book, patch } = data;
  const say = useToastStore((s) => s.addToast);
  const { board, error: tagError } = useTagBoard(projectId);
  const [unitId, setUnitId] = useState('');
  const [nodeId, setNodeId] = useState('');
  const [skip, setSkip] = useState<ReadonlySet<string>>(new Set());
  const [view, setView] = useState<View>('all');
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [ask, setAsk] = useState<SchemeUnit[] | null>(null);

  const show = (id: string) => { const n = scheme.byNode.get(id); if (n) { setView('all'); setQ(''); setUnitId(n.unitId); setNodeId(id); } };
  useJump(jump, ['node'], (j) => show(j.positionId || ''), data.ready);
  const focused = useRef('');
  useEffect(() => { if (data.ready && focusId && focused.current !== focusId) { focused.current = focusId; show(focusId); } });

  const low = q.trim().toLocaleLowerCase('ru');
  const found = useMemo(() => scheme.units.filter((u) => !low || u.name.toLocaleLowerCase('ru').includes(low) || u.nodes.some((n) => n.label.toLocaleLowerCase('ru').includes(low))), [scheme, low]);
  const shown = found.filter(FITS[view]);
  const unit = shown.find((u) => u.id === unitId) || shown[0];
  const node = unit?.nodes.find((n) => n.id === nodeId) || unit?.missing[0] || unit?.nodes[0];
  const all = useMemo(() => [...scheme.byNode.values()], [scheme]);
  const chosen = shown.filter((u) => !skip.has(u.id)), ready = chosen.filter((u) => !u.problem);

  if (data.error && !data.ready) return <div className="p-4"><Empty title="Выгрузка недоступна" text={data.error} /></div>;
  if (!data.ready || !book) return <div role="status" className={`p-4 text-sm ${muted}`}>Подготовка данных проекта…</div>;

  const change = async (p: JsonPatch) => {
    setBusy(true);
    try { await patch(p); } catch (e) { say((e as Error).message, 'error'); } finally { setBusy(false); }
  };
  const save = async (list: SchemeUnit[]) => {
    setAsk(null); setBusy(true);
    try {
      const r = await saveSet(list.map((u) => ({ id: u.id, name: u.fileName, text: u.text })), `E3 ${projectName} ${new Date().toLocaleDateString('ru-RU')}`);
      say(r.error ? `${r.said}. Дальше записать не удалось: ${r.error}` : r.said, r.error ? 'error' : 'success');
      const marks = new Map(list.map((u) => [u.id, u.mark]));
      if (r.saved.length) await patch({ done: Object.fromEntries(r.saved.map((id) => [id, marks.get(id)!])) }).catch((e: Error) => say(`Файлы записаны, но отметка о выгрузке не сохранилась: ${e.message}`, 'error'));
    } catch (e) { say((e as Error).message, 'error'); } finally { setBusy(false); }
  };
  const run = () => { if (chosen.some((u) => u.problem || u.missing.length)) setAsk(chosen); else void save(ready); };
  const saveTags = async () => {
    if (!board) return;
    setBusy(true);
    try {
      const rows = tagListRows(board.model), drafts = rows.filter((r) => r.state === 'draft').length;
      const r = await saveSet([{ id: 'tags', name: tagListName(board.model), text: tagListText(board.model) }], '');
      say(`${r.said}. Тегов: ${rows.length}${drafts ? `, из них черновиков: ${drafts}, они помечены` : ''}`, 'success');
    } catch (e) { say((e as Error).message, 'error'); } finally { setBusy(false); }
  };
  const flip = (id: string) => setSkip((s) => { const n = new Set(s); if (!n.delete(id)) n.add(id); return n; });
  const allOn = shown.length > 0 && chosen.length === shown.length;
  const noRight = mayEdit ? undefined : 'Нужно право «Выгрузка в E3»';
  const tagCount = board ? tagListRows(board.model).length : 0;
  const asked = ask?.filter((u) => u.problem || u.missing.length) || [], willGo = ask?.filter((u) => !u.problem) || [];

  return (
    <div className="flex h-full min-h-0 flex-col">
      <Toolbar>
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Поиск" title="Обозначение установки или тег" aria-label="Поиск установки" className="w-[140px]" />
        <FilterSeg label="Какие установки показать" value={view} onChange={setView} options={[
          { value: 'all', label: 'Все', count: found.length }, { value: 'todo', label: 'Нужно решить', count: found.filter(FITS.todo).length, hint: 'Есть узлы без решения или файл собрать нельзя' },
          { value: 'new', label: 'Не выгружались', count: found.filter(FITS.new).length }, { value: 'changed', label: 'Изменились', count: found.filter(FITS.changed).length, hint: 'С последней выгрузки файл стал другим' },
        ]} />
        {data.error && <span role="alert" className="fx-error text-xs">{data.error}</span>}
        <div className="ml-auto flex items-center gap-2">
          <Btn tone="ghost" disabled={!mayEdit || busy || !tagCount} title={noRight || tagError || (tagCount ? 'Все теги проекта одним файлом JSON, для Екуба' : 'В проекте пока нет тегов')} onClick={() => void saveTags()}><Tags className="h-3.5 w-3.5" /> Список тегов</Btn>
          <Btn tone="primary" disabled={!mayEdit || busy || !ready.length} title={noRight || (ready.length ? 'Отдельный файл JSON на каждую отмеченную установку' : 'Отметьте установку, которую можно выгрузить')} onClick={run}><Download className="h-3.5 w-3.5" /> Выгрузить JSON: {ready.length}</Btn>
        </div>
      </Toolbar>
      {!scheme.units.length ? <div className="p-4"><Empty title="Установок пока нет" text="Загрузите расчёт установок в программе «Оборудование». Отдельные вентиляторы и клапаны в схемы E3 не идут." /></div> : (
        <div className="flex min-h-0 flex-1">
          <nav className="fx-side flex w-56 shrink-0 flex-col overflow-hidden" aria-label="Установки">
            <label className={`flex shrink-0 cursor-pointer items-center gap-2 px-3 py-2 text-xs ${muted}`}>
              <input type="checkbox" className="accent-emerald-600" checked={allOn} disabled={!shown.length} ref={(el) => { if (el) el.indeterminate = !allOn && chosen.length > 0; }}
                onChange={() => setSkip((s) => { const n = new Set(s); for (const u of shown) if (allOn) n.add(u.id); else n.delete(u.id); return n; })} />
              Отмечено {chosen.length} из {shown.length}
            </label>
            <div className="min-h-0 flex-1 overflow-auto px-2 pb-2">
              {shown.map((u) => {
                const st = unitState(u);
                return (
                  <div key={u.id} className={`flex items-start gap-2 rounded px-1 py-1.5 ${unit?.id === u.id ? 'bg-slate-200/70 dark:bg-slate-700/60' : 'hover:bg-slate-100 dark:hover:bg-slate-800'}`}>
                    <input type="checkbox" className="mt-0.5 accent-emerald-600" checked={!skip.has(u.id)} onChange={() => flip(u.id)} aria-label={`Выгружать ${u.name || 'установку без обозначения'}`} />
                    <button type="button" className="min-w-0 flex-1 cursor-pointer text-left" aria-current={unit?.id === u.id} onClick={() => { setUnitId(u.id); setNodeId(''); }}
                      title={u.done ? `Выгружена ${new Date(u.done.at).toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'short' })}, ${u.done.by}` : undefined}>
                      <span className="block truncate font-mono text-sm">{u.name || 'без обозначения'}</span>
                      <span className="block truncate text-xs"><Status tone={st.tone}>{st.text}</Status></span>
                    </button>
                  </div>
                );
              })}
              {!shown.length && <p className={`p-2 text-xs ${muted}`}>Под отбор ничего не подошло.</p>}
            </div>
          </nav>
          <div className="min-w-0 flex-1">
            {!book.solutions.some((s) => !s.removed) ? <div className="p-4"><Empty title="Каталог решений пуст" text="Без него E3 не знает, какой блок поставить узлу. Загрузите «Классификатор типовых решений» из Excel."><Btn onClick={onOpenSolutions}>Открыть решения</Btn></Empty></div>
              : unit ? <E3UnitLines unit={unit} byNode={scheme.byNode} active={node?.id || ''} onPick={setNodeId} /> : null}
          </div>
          {node && <aside className="w-64 shrink-0 border-l border-slate-200 dark:border-slate-800" aria-label="Узел"><E3NodeCard key={node.id} node={node} all={all} book={book} mayEdit={mayEdit} busy={busy} onPatch={(p) => { setNodeId(node.id); void change(p); }} /></aside>}
        </div>
      )}
      {ask && <Dialog title="Выгрузить не всё?" onClose={() => setAsk(null)} width="max-w-xl" footer={<>
        <Btn onClick={() => { const first = asked[0]; setAsk(null); setUnitId(first.id); setNodeId(first.missing[0]?.id || ''); }}>Вернуться и выбрать решения</Btn>
        <Btn tone="primary" disabled={!willGo.length} onClick={() => void save(willGo)}>Всё равно выгрузить: {willGo.length}</Btn></>}>
        <p className="text-sm">Есть замечания: {units(asked.length)}. Узлов без решения в файлах не будет, на схеме их придётся добавить руками.</p>
        <ul className="mt-2 max-h-72 space-y-1 overflow-auto text-xs">{asked.map((u) => (
          <li key={u.id}><b className="font-mono font-semibold">{u.name || 'без обозначения'}</b>: {u.problem ? `не выгрузится. ${u.problem}` : u.missing.map(nodeTitle).join(', ')}</li>
        ))}</ul>
      </Dialog>}
    </div>
  );
}
