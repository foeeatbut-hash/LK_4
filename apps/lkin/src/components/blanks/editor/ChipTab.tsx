/** Настройки выбранного параметра: подпись, единица, что делать с пустым, само выражение */
import React from 'react';
import { MousePointerClick, Pencil, Trash2 } from 'lucide-react';
import { parse, readChip, toneOf, writeChip } from '../../../../office/blank/lang';
import { Btn, Empty, Field, Input, Select, Status, Switch } from '../../ui';
import { chipLabel } from '../names';
import type { Spot } from './editorLink';
import { rowsText } from './exprs';
import type { PickBase } from './ParamPicker';
import PickButton from './PickButton';
import { useTried } from './useTried';

const KIND = { data: 'Данные позиции', project: 'Данные проекта', calc: 'Расчёт', ask: 'Вопрос при заполнении', doc: 'Документ', flow: 'Повтор или условие', bad: 'Запись с ошибкой' };
const EMPTY = [{ value: '', label: 'решить при заполнении' }, { value: 'dash', label: 'поставить прочерк' }, { value: 'line', label: 'оставить линию' }, { value: 'none', label: 'оставить пусто' }, { value: '*', label: 'написать своё' }];

export default function ChipTab({ spot, chosen, onChoose, base, sample, locked, onReplace, onRemove, onEdit }: {
  spot: Spot; chosen: string; onChoose: (raw: string) => void; base: PickBase; sample: string; locked: boolean;
  onReplace: (raw: string, all: boolean) => void; onRemove: () => void; onEdit: () => void;
}) {
  const [all, setAll] = React.useState(false);
  const chip = readChip(chosen);
  const [name, setName] = React.useState('');
  const [expr, setExpr] = React.useState('');
  const [own, setOwn] = React.useState('');
  React.useEffect(() => { const c = readChip(chosen); setName(c.opt.name || ''); setExpr(c.expr); setOwn(['', 'dash', 'line', 'none'].includes(c.opt.empty || '') ? '' : c.opt.empty); }, [chosen]);
  const got = useTried(base.api, base.keys, base.place, chosen ? [chosen] : []).get(chosen);
  if (!chosen) return <Empty title="Параметр не выбран" text={spot.cell ? 'Выделите ячейку с параметром.' : 'Щёлкните по цветному квадратику в документе.'}><MousePointerClick className="h-5 w-5 text-slate-400" aria-hidden="true" /></Empty>;
  const tone = toneOf(chosen);
  const put = (e: string, opt: Record<string, string | undefined>) => { const raw = writeChip(e, { ...chip.opt, ...opt }, chip.dir); if (raw !== chosen) onReplace(raw, all); };
  const empty = chip.opt.empty || '';
  const known = EMPTY.some((x) => x.value === empty);
  const closing = chip.dir[0] === '/' || chip.dir === 'else';
  const problems = got?.problems || [];
  return (
    <div className="flex flex-col gap-4 overflow-y-auto p-3" data-blank-chip={chosen}>
      {spot.chips.length > 1 && <Field label="Параметры в ячейке"><Select value={chosen} onChange={onChoose} options={spot.chips.map((c) => ({ value: c, label: chipLabel(c, base.names) }))} /></Field>}
      <div className="flex flex-col gap-1">
        <span className="text-[15px] font-semibold text-slate-900 dark:text-white">{chipLabel(chosen, base.names)}</span>
        <span className="text-xs text-slate-500 dark:text-slate-400">{KIND[tone]}</span>
        {got && !closing && <Status tone={problems.some((p) => p.level === 'error') ? 'rose' : got.empty ? 'amber' : 'emerald'} title={got.text}>{problems.length ? problems[0].text : got.empty ? `${sample}: ${chip.dir ? 'в списке никого нет' : 'не заполнено'}` : `${sample}: ${chip.dir === 'if' || chip.dir === 'show' ? (got.text === 'да' ? 'останется' : 'уберётся') : chip.dir ? rowsText(got.text) : got.text}`}</Status>}
        {problems[0]?.hint && !locked && <span className="flex flex-wrap items-center gap-1 text-xs">Похоже на: {problems[0].hint.map((h) => <Btn key={h} size="sm" onClick={() => put(chip.expr.replace(problems[0].src === chip.expr && /\[[^\]]*\]$/.test(chip.expr) ? /\[[^\]]*\]$/ : /[^.]+$/, /^[a-z]/i.test(h) && !/\s/.test(h) ? h : `[${h}]`), {})}>{h}</Btn>)}</span>}
      </div>
      {closing ? <p className="text-xs text-slate-500 dark:text-slate-400">Граница повтора или условия. Настройки в начальной отметке, выше в документе.</p>
        : tone === 'flow' || tone === 'ask' || tone === 'calc' ? <Btn disabled={locked} onClick={onEdit}><Pencil />{tone === 'ask' ? 'Изменить вопрос' : tone === 'calc' ? 'Изменить расчёт' : 'Изменить условие или список'}</Btn>
        : tone !== 'bad' && <div className="flex flex-col gap-1"><span className="fx-label">Взять другое значение</span><div className="flex"><PickButton base={base} label="Взять другое значение" value={chip.expr} onPick={(p) => !locked && put(p.raw, { name: undefined, unit: p.unit && chip.opt.unit ? '1' : undefined })} /></div></div>}
      {!chip.dir && <>
        <Field label="Подпись в шаблоне" hint="Видна только в шаблоне, в готовый документ не попадает"><Input value={name} disabled={locked} onChange={(e) => setName(e.target.value)} onBlur={() => put(chip.expr, { name: name.trim() || undefined })} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} placeholder={chipLabel(chip.expr, base.names)} /></Field>
        <label className="flex items-center gap-2 text-[13px]"><Switch checked={!!chip.opt.unit} disabled={locked} label="С единицей измерения" onChange={(v) => put(chip.expr, { unit: v ? '1' : undefined })} />С единицей измерения</label>
        <Field label="Если данных нет"><Select value={known ? empty : '*'} disabled={locked} onChange={(v) => { if (v === '*') { setOwn('нет данных'); put(chip.expr, { empty: 'нет данных' }); } else put(chip.expr, { empty: v || undefined }); }} options={EMPTY} /></Field>
        {!known && <Input aria-label="Что написать, если данных нет" value={own} disabled={locked} onChange={(e) => setOwn(e.target.value)} onBlur={() => put(chip.expr, { empty: own.trim() || undefined })} />}
        <details className="text-[13px]">
          <summary className="cursor-pointer text-slate-600 dark:text-slate-300">Запись параметра</summary>
          <Input aria-label="Запись параметра" value={expr} disabled={locked} spellCheck={false} onChange={(e) => setExpr(e.target.value)} onBlur={() => { if (expr.trim() && !parse(expr).error) put(expr.trim(), {}); }} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} className="mt-1.5 w-full font-mono text-xs" />
          {parse(expr).error && <p role="alert" className="fx-error mt-1">{parse(expr).error}</p>}
        </details>
      </>}
      {!spot.cell && !chip.dir && <label className="flex items-center gap-2 text-[13px]"><Switch checked={all} onChange={setAll} disabled={locked} label="Менять все такие же" />Менять сразу все такие же</label>}
      <Btn tone="danger" disabled={locked} onClick={onRemove}><Trash2 />Убрать из шаблона</Btn>
    </div>
  );
}
