/** Проверка: что в шаблоне с ошибкой и чего не хватает у позиции-примера. Щелчок ведёт к месту в документе */
import React from 'react';
import { RefreshCw } from 'lucide-react';
import type { BlankChipView, BlankInspect } from '../../../../office/blank/types';
import { Btn, Empty, Status } from '../../ui';

const Row = ({ c, note, tone, onGo }: { c: BlankChipView; note: string; tone: 'rose' | 'amber' | 'emerald' | 'slate'; onGo: (raw: string) => void }) => (
  <button type="button" onClick={() => onGo(c.raw)} title="Показать в документе" data-blank-found={c.raw} className="fx-hov flex w-full flex-col gap-0.5 px-3 py-1.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-500">
    <span className="flex w-full items-center gap-2 text-[13px]"><Status tone={tone}><span className="min-w-0 truncate">{c.label}</span></Status><span className="flex-1" />{c.count > 1 && <span className="text-xs text-slate-400">× {c.count}</span>}</span>
    {note && <span className="w-full truncate pl-4 text-xs text-slate-500 dark:text-slate-400" title={note}>{note}</span>}
  </button>
);

export default function CheckTab({ found, busy, sample, onRun, onGo }: { found: BlankInspect | null; busy: boolean; sample: string; onRun: () => void; onGo: (raw: string) => void }) {
  if (!found) return <Empty title={busy ? 'Проверяю…' : 'Шаблон ещё не проверяли'} text={busy ? '' : 'Проверка назовёт ошибки и покажет, чего не хватает у позиции-примера.'}>{!busy && <Btn onClick={onRun}><RefreshCw />Проверить</Btn>}</Empty>;
  const wrong = found.chips.filter((c) => c.problems.some((p) => p.level === 'error'));
  const doubt = found.chips.filter((c) => !wrong.includes(c) && c.problems.length);
  const rest = found.chips.filter((c) => !c.problems.length);
  const clean = !wrong.length && !found.broken.length;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-2 px-3 py-2"><Status tone={!clean ? 'rose' : found.missing.length ? 'amber' : 'emerald'}>{!clean ? `Ошибок: ${found.problems}` : found.missing.length ? `Не заполнено: ${found.missing.length}` : 'Всё заполнится'}</Status><span className="flex-1" /><Btn size="sm" disabled={busy} onClick={onRun}><RefreshCw />Проверить</Btn></div>
      <div className="min-h-0 flex-1 overflow-y-auto pb-3">
        {found.broken.map((b, i) => <p key={i} role="alert" className="fx-error px-3 py-1.5">{b.text}</p>)}
        {wrong.map((c) => <Row key={c.raw} c={c} tone="rose" onGo={onGo} note={c.problems[0].text + (c.problems[0].hint?.length ? `. Похоже: ${c.problems[0].hint.join(', ')}` : '')} />)}
        {doubt.map((c) => <Row key={c.raw} c={c} tone="amber" onGo={onGo} note={c.problems[0].text} />)}
        {found.missing.length > 0 && <><h3 className="px-3 pb-0.5 pt-2.5 text-xs font-semibold text-slate-500 dark:text-slate-400">Чего не хватает: {sample}</h3><ul className="px-3 text-[13px] text-slate-700 dark:text-slate-300">{found.missing.slice(0, 40).map((m) => <li key={m.text} className="py-0.5">{m.text}</li>)}</ul></>}
        {rest.length > 0 && <h3 className="px-3 pb-0.5 pt-2.5 text-xs font-semibold text-slate-500 dark:text-slate-400">Параметры в шаблоне</h3>}
        {rest.map((c) => <Row key={c.raw} c={c} tone={c.value ? 'emerald' : 'slate'} onGo={onGo} note={c.value || ''} />)}
        {!found.chips.length && !found.broken.length && <Empty title="В шаблоне нет параметров" text="Готовый документ будет копией шаблона. Вставьте параметры во вкладке «Вставить»." />}
      </div>
    </div>
  );
}
