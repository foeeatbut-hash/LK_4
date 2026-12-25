/** Условие строками «что — как — с чем». Сложное, которое в строки не ложится, правят записью */
import React from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { Area, Btn, IconBtn, Input, Seg, Select, Status } from '../../ui';
import { rulesToSrc, srcToRules, lone, TESTS, type Rules, type Test } from './exprs';
import type { PickBase } from './ParamPicker';
import PickButton from './PickButton';
import { useTried } from './useTried';

export default function ConditionEditor({ value, onChange, base, sample }: { value: string; onChange: (src: string) => void; base: PickBase; /** Имя позиции-примера */ sample: string }) {
  const [rules, setRules] = React.useState<Rules | null>(() => { const r = srcToRules(value); return r && !r.list.length ? { join: 'and', list: [{ left: '', test: 'filled', right: '' }] } : r; });
  const sent = React.useRef(value);
  const put = (r: Rules) => { setRules(r); sent.current = rulesToSrc(r); onChange(sent.current); };
  const tried = useTried(base.api, base.keys, base.place, [value ? `#show ${value}` : '']);
  const now = value ? tried.get(`#show ${value}`) : undefined;
  return (
    <div className="flex flex-col gap-2">
      {rules ? <>
        {rules.list.length > 1 && <Seg label="Как соединить условия" value={rules.join} onChange={(join) => put({ ...rules, join })} options={[{ value: 'and', label: 'Выполнены все' }, { value: 'or', label: 'Хотя бы одно' }]} />}
        {rules.list.map((r, i) => {
          const set = (x: Partial<typeof r>) => put({ ...rules, list: rules.list.map((y, k) => (k === i ? { ...y, ...x } : y)) });
          return (
            <div key={i} className="flex items-center gap-1.5">
              <PickButton base={base} label="Что проверить" value={r.left} onPick={(p) => set({ left: p.raw })} />
              <Select aria-label="Как проверить" value={r.test} onChange={(v) => set({ test: v as Test })} options={TESTS} className="w-[152px] shrink-0" />
              {!lone(r.test) && <Input aria-label="С чем сравнить" value={r.right} onChange={(e) => set({ right: e.target.value })} placeholder="63" className="w-[104px] shrink-0" />}
              <IconBtn label="Убрать условие" disabled={rules.list.length < 2} onClick={() => put({ ...rules, list: rules.list.filter((_, k) => k !== i) })}><Trash2 className="h-4 w-4" /></IconBtn>
            </div>
          );
        })}
        <div><Btn size="sm" tone="ghost" onClick={() => setRules({ ...rules, list: [...rules.list, { left: '', test: 'filled', right: '' }] })}><Plus />Ещё условие</Btn></div>
      </> : <Area rows={3} value={value} onChange={(e) => onChange(e.target.value)} aria-label="Условие записью" spellCheck={false} className="font-mono text-xs" />}
      {now && (now.problems.some((p) => p.level === 'error') ? <p role="alert" className="fx-error">{now.problems[0].text}</p>
        : <Status tone={now.text === 'да' ? 'emerald' : 'slate'}>{sample}: условие {now.text === 'да' ? 'выполнено' : 'не выполнено'}</Status>)}
    </div>
  );
}
