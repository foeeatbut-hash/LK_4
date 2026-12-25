/** Вопрос при заполнении, расчёт, условие для части документа */
import React from 'react';
import { FUNCTIONS, parse, questionsOf, readChip, writeChip } from '../../../../office/blank/lang';
import { Area, Btn, Dialog, Field, Input, Select, Seg, Status, Switch } from '../../ui';
import ConditionEditor from './ConditionEditor';
import { literal, quote, srcOf } from './exprs';
import type { PickBase } from './ParamPicker';
import ParamPicker from './ParamPicker';
import PickButton from './PickButton';
import { useTried } from './useTried';

export function AskDialog({ raw, onClose, onDone }: { raw: string; onClose: () => void; onDone: (raw: string) => void }) {
  const was = raw ? questionsOf(raw)[0] : undefined;
  const [text, setText] = React.useState(was?.text || '');
  const [byDefault, setDefault] = React.useState(was?.byDefault || '');
  const [list, setList] = React.useState((was?.options || []).join('\n'));
  const [kind, setKind] = React.useState<'text' | 'list'>(was && was.options.length > 1 ? 'list' : 'text');
  const options = kind === 'list' ? list.split('\n').map((s) => s.trim()).filter(Boolean) : [];
  const good = !!text.trim() && (kind === 'text' || options.length > 1);
  const done = () => onDone(writeChip(`ask(${[text.trim(), byDefault.trim() || options[0] || '', ...options].map(quote).join(', ')})`, raw ? readChip(raw).opt : {}));
  return (
    <Dialog title="Вопрос при заполнении" onClose={onClose} footer={<><Btn onClick={onClose}>Отмена</Btn><Btn tone="primary" disabled={!good} onClick={done}>{raw ? 'Изменить' : 'Вставить'}</Btn></>}>
      <div className="flex flex-col gap-3">
        <Field label="Что спросить" hint="Один и тот же вопрос в разных местах задаётся один раз"><Input autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder="Номер акта" /></Field>
        <Seg label="Как ответить" value={kind} onChange={setKind} options={[{ value: 'text', label: 'Вписать ответ' }, { value: 'list', label: 'Выбрать из списка' }]} />
        {kind === 'list' && <Field label="Варианты, каждый с новой строки"><Area rows={4} value={list} onChange={(e) => setList(e.target.value)} placeholder={'Приёмо-сдаточные\nПериодические'} /></Field>}
        <Field label="Ответ, если не менять"><Input value={byDefault} onChange={(e) => setDefault(e.target.value)} placeholder={kind === 'list' ? options[0] || 'первый вариант' : 'можно оставить пустым'} /></Field>
      </div>
    </Dialog>
  );
}

type Recipe = 'count' | 'sum' | 'max' | 'min' | 'list' | 'if' | 'own';
const RECIPES: Array<{ value: Recipe; label: string; hint: string }> = [
  { value: 'count', label: 'Сколько', hint: 'Количество позиций, например сколько клапанов у шкафа' }, { value: 'sum', label: 'Сумма', hint: 'Сложить характеристику по списку, например токи приводов' },
  { value: 'max', label: 'Наибольшее', hint: 'Самое большое значение по списку' }, { value: 'min', label: 'Наименьшее', hint: 'Самое маленькое значение по списку' }, { value: 'list', label: 'Перечислить', hint: 'Все значения через запятую, без повторов' },
  { value: 'if', label: 'Одно или другое', hint: 'Текст зависит от условия' }, { value: 'own', label: 'Свой расчёт', hint: 'Записать выражение самому' },
];
interface Calc { recipe: Recipe; what: string; digits: string; cond: string; yes: string; no: string; own: string }
function readCalc(raw: string): Calc {
  const c: Calc = { recipe: 'count', what: '', digits: '', cond: '', yes: '', no: '', own: '' };
  if (!raw) return c;
  const src = readChip(raw).expr;
  let ast = parse(src).ast;
  c.own = src;
  if (ast?.t === 'fn' && ast.f === 'round' && ast.a[1]?.t === 'num') { c.digits = String(ast.a[1].v); ast = ast.a[0]; }
  if (ast?.t === 'fn' && ['count', 'sum', 'max', 'min', 'list'].includes(ast.f) && ast.a.length === 1 && ast.a[0].t === 'path') return { ...c, recipe: ast.f as Recipe, what: srcOf(ast.a[0]) };
  if (ast?.t === 'fn' && ast.f === 'if' && ast.a.slice(1).every((x) => x.t === 'str' || x.t === 'num')) return { ...c, recipe: 'if', cond: srcOf(ast.a[0]), yes: ast.a[1]?.t === 'str' ? ast.a[1].v : srcOf(ast.a[1]), no: ast.a[2] ? (ast.a[2].t === 'str' ? ast.a[2].v : srcOf(ast.a[2])) : '' };
  return { ...c, recipe: 'own' };
}

export function CalcDialog({ raw, base, sample, onClose, onDone }: { raw: string; base: PickBase; sample: string; onClose: () => void; onDone: (raw: string) => void }) {
  const opt = React.useMemo(() => (raw ? readChip(raw).opt : {} as Record<string, string>), [raw]);
  const [c, setC] = React.useState<Calc>(() => readCalc(raw));
  const [name, setName] = React.useState(opt.name || '');
  const [unit, setUnit] = React.useState(!!opt.unit);
  const area = React.useRef<HTMLDivElement>(null);
  const set = (x: Partial<Calc>) => setC((was) => ({ ...was, ...x }));
  const bare = c.recipe === 'own' ? c.own.trim() : c.recipe === 'if' ? (c.cond ? `if(${c.cond}, ${literal(c.yes)}, ${literal(c.no)})` : '') : c.what ? `${c.recipe}(${c.what})` : '';
  const expr = bare && c.digits && !['if', 'list', 'count', 'own'].includes(c.recipe) ? `round(${bare}, ${c.digits})` : bare;
  const out = expr ? writeChip(expr, { ...opt, unit: unit ? '1' : undefined, name: name.trim() || undefined }) : '';
  const got = useTried(base.api, base.keys, base.place, [out]).get(out);
  const bad = got?.problems.find((p) => p.level === 'error');
  const insert = (t: string, back = 0) => {
    const el = area.current?.querySelector('textarea');
    const at = el?.selectionStart ?? c.own.length;
    set({ own: c.own.slice(0, at) + t + c.own.slice(el?.selectionEnd ?? at) });
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(at + t.length - back, at + t.length - back); });
  };
  return (
    <Dialog title="Расчёт" width="max-w-xl" onClose={onClose} footer={<><Btn onClick={onClose}>Отмена</Btn><Btn tone="primary" disabled={!expr || !!bad} onClick={() => onDone(out)}>{raw ? 'Изменить' : 'Вставить'}</Btn></>}>
      <div className="flex flex-col gap-3">
        <Field label="Что посчитать" hint={RECIPES.find((r) => r.value === c.recipe)!.hint}><Select value={c.recipe} onChange={(v) => set({ recipe: v as Recipe, own: v === 'own' && !c.own ? bare : c.own })} options={RECIPES} /></Field>
        {c.recipe === 'if' ? <>
          <span className="fx-label">Условие</span>
          <ConditionEditor value={c.cond} onChange={(cond) => set({ cond })} base={base} sample={sample} />
          <div className="grid grid-cols-2 gap-3">
            <Field label="Выполнено"><Input value={c.yes} onChange={(e) => set({ yes: e.target.value })} placeholder="с резервом" /></Field>
            <Field label="Иначе"><Input value={c.no} onChange={(e) => set({ no: e.target.value })} placeholder="ничего" /></Field>
          </div>
        </> : c.recipe === 'own' ? <>
          <div ref={area}><Area rows={3} value={c.own} onChange={(e) => set({ own: e.target.value })} aria-label="Выражение" spellCheck={false} placeholder="sum(it.links.ПРИВОД.[Ток]) * 1.2" className="w-full font-mono text-xs" /></div>
          <div className="flex flex-wrap gap-1">{Object.entries(FUNCTIONS).filter(([f]) => !['and', 'or', 'ask'].includes(f)).map(([f, t]) => <Btn key={f} size="sm" onClick={() => insert(`${f}()`, 1)}>{t}</Btn>)}</div>
          <div className="rounded-md border border-[var(--flux-line)]"><ParamPicker {...base} onPick={(p) => insert(p.raw)} className="h-[220px]" /></div>
        </> : <div className="flex flex-col gap-1"><span className="fx-label">По чему</span><div className="flex"><PickButton base={base} label="По чему считать" value={c.what} onPick={(p) => set({ what: p.raw.replace(/^count\((.*)\)$/, '$1') })} /></div><span className="fx-hint">Откройте «Связанное оборудование» и выберите, что посчитать</span></div>}
        <div className="grid grid-cols-2 gap-3">
          {['sum', 'max', 'min'].includes(c.recipe) && <Field label="Округлить"><Select value={c.digits} onChange={(digits) => set({ digits })} options={[{ value: '', label: 'как есть' }, { value: '0', label: 'до целого' }, { value: '1', label: 'до десятых' }, { value: '2', label: 'до сотых' }]} /></Field>}
          <Field label="Подпись в шаблоне"><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Суммарный ток" /></Field>
        </div>
        {!['if', 'count'].includes(c.recipe) && <label className="flex items-center gap-2 text-[13px]"><Switch checked={unit} onChange={setUnit} label="С единицей измерения" />С единицей измерения</label>}
        {bad ? <p role="alert" className="fx-error">{bad.text}{bad.hint?.length ? `. Похоже: ${bad.hint.join(', ')}` : ''}</p> : got && <Status tone={got.empty ? 'amber' : 'emerald'}>{sample}: {got.empty ? 'значения нет' : got.text}</Status>}
      </div>
    </Dialog>
  );
}

export function IfDialog({ raw, base, sample, excel, inRow, selected, onClose, onDone }: { raw: string; base: PickBase; sample: string; excel: boolean; inRow: boolean; selected: boolean; onClose: () => void; onDone: (cond: string, wide: 'part' | 'row') => void }) {
  const was = raw ? readChip(raw) : null;
  const [cond, setCond] = React.useState(was?.expr || '');
  const [wide, setWide] = React.useState<'part' | 'row'>(excel || was?.dir === 'show' || (inRow && !selected) ? 'row' : 'part');
  return (
    <Dialog title="Оставить при условии" width="max-w-xl" onClose={onClose} footer={<><Btn onClick={onClose}>Отмена</Btn><Btn tone="primary" disabled={!cond || !!parse(cond).error} onClick={() => onDone(cond, wide)}>{raw ? 'Изменить' : 'Поставить условие'}</Btn></>}>
      <div className="flex flex-col gap-3">
        {!raw && !excel && inRow && <Seg label="К чему условие" value={wide} onChange={setWide} options={[{ value: 'row', label: 'Строка таблицы' }, { value: 'part', label: 'Вся таблица или выделенное' }]} />}
        <p className="text-xs text-slate-500 dark:text-slate-400">{wide === 'row' ? 'Строка останется в документе, только если условие выполнено.' : selected ? 'Выделенная часть останется в документе, только если условие выполнено.' : 'Абзац или таблица, где стоит курсор, останется, только если условие выполнено. Чтобы взять больше, выделите нужную часть.'}</p>
        <ConditionEditor value={cond} onChange={setCond} base={base} sample={sample} />
      </div>
    </Dialog>
  );
}
