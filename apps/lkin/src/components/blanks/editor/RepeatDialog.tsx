/**
 * Повтор: строка таблицы, готовая таблица или часть документа на каждую позицию списка.
 * Сразу видно, сколько строк выйдет у позиции-примера.
 */
import React from 'react';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { Btn, Dialog, Field, IconBtn, Input, Select, Status, Switch } from '../../ui';
import { chipLabel } from '../names';
import ConditionEditor from './ConditionEditor';
import { bases, inCell, readRepeat, repeatRaw, rowsText, type Repeat } from './exprs';
import type { PickBase } from './ParamPicker';
import ParamPicker from './ParamPicker';
import { useTried } from './useTried';

const SORTS = [{ value: 'tag', label: 'по тегу' }, { value: 'name', label: 'по наименованию' }, { value: 'brand', label: 'по марке' }, { value: '', label: 'как в проекте' }];

function Source({ value, onChange, dir, base, sample }: { value: Repeat; onChange: (r: Repeat) => void; dir: 'row' | 'each'; base: PickBase; sample: string }) {
  const me = dir === 'row' ? 'row' : 'it';
  const raw = repeatRaw(value, dir);
  const got = useTried(base.api, base.keys, base.place, [raw]).get(raw);
  const known = bases(base.place.mode);
  const have = new Set(base.data.positions.map((p) => p.cls));
  const sort = value.sort.replace(`${me}.`, '');
  const inside: PickBase = { ...base, place: { ...base.place, mode: 'each', rowMark: dir === 'row' ? repeatRaw({ ...value, where: '' }, 'row') : '', forClass: value.cls } };
  return (
    <>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Какой список"><Select value={value.base} onChange={(v) => onChange({ ...value, base: v })} options={known.some((b) => b.value === value.base) ? known : [...known, { value: value.base, label: chipLabel(value.base, base.names) }]} /></Field>
        <Field label="Оборудование"><Select value={value.cls} onChange={(v) => onChange({ ...value, cls: v })} options={[{ value: '', label: 'Любое' }, ...base.data.classes.filter((c) => have.has(c.id) || c.id === value.cls).map((c) => ({ value: c.id, label: c.plural || c.title }))]} /></Field>
        <Field label="Порядок"><Select value={sort} onChange={(v) => onChange({ ...value, sort: v ? `${me}.${v}` : '' })} options={SORTS.some((s) => s.value === sort) ? SORTS : [...SORTS, { value: sort, label: 'свой' }]} /></Field>
        <Field label="Если список пуст"><Input value={value.empty} onChange={(e) => onChange({ ...value, empty: e.target.value })} placeholder={dir === 'row' ? 'убрать строку' : 'убрать эту часть'} /></Field>
      </div>
      <Only value={value.where} onChange={(where) => onChange({ ...value, where })} base={inside} sample={dir === 'row' ? 'Первая строка' : 'Первая позиция'} />
      {got && <Status tone={got.empty ? 'amber' : 'emerald'} title={got.text}>{got.empty ? `${sample}: в списке никого нет` : `${sample}: ${rowsText(got.text)}`}</Status>}
    </>
  );
}
function Only({ value, onChange, base, sample }: { value: string; onChange: (v: string) => void; base: PickBase; sample: string }) {
  const [on, setOn] = React.useState(!!value);
  return (
    <div className="flex flex-col gap-2">
      <label className="flex items-center gap-2 text-[13px]"><Switch checked={on} label="Брать не все" onChange={(v) => { setOn(v); if (!v) onChange(''); }} />Брать только подходящие</label>
      {on && <ConditionEditor value={value} onChange={onChange} base={base} sample={sample} />}
    </div>
  );
}

export default function RepeatDialog({ kind, raw, base, sample, selected, onClose, onDone, onRemove }: {
  kind: 'row' | 'each'; raw: string; base: PickBase; sample: string; selected: boolean; onClose: () => void; onDone: (raw: string) => void; onRemove?: () => void;
}) {
  const [r, setR] = React.useState<Repeat>(() => { const x = readRepeat(raw, base.names, base.place.mode); return raw ? x : { ...x, sort: kind === 'row' ? 'row.tag' : 'it.tag' }; });
  return (
    <Dialog title={kind === 'row' ? 'Повтор строки таблицы' : 'Повтор части документа'} width="max-w-xl" onClose={onClose} footer={<>
      {onRemove && <Btn tone="danger" className="mr-auto" onClick={onRemove}>Не повторять</Btn>}
      <Btn onClick={onClose}>Отмена</Btn><Btn tone="primary" onClick={() => onDone(repeatRaw(r, kind))}>{raw ? 'Изменить' : 'Повторять'}</Btn>
    </>}>
      <div className="flex flex-col gap-3">
        <p className="text-xs text-slate-500 dark:text-slate-400">{kind === 'row' ? 'Строка, где стоит курсор, повторится для каждой позиции списка. Параметры в ней берутся из «Строки таблицы».' : raw || selected ? 'Выделенная часть повторится для каждой позиции списка.' : 'Повторится абзац или таблица, где стоит курсор. Чтобы повторить больше, выделите нужную часть.'}</p>
        <Source value={r} onChange={setR} dir={kind} base={base} sample={sample} />
      </div>
    </Dialog>
  );
}

interface Column { head: string; raw: string }
export function TableDialog({ base, sample, onClose, onDone }: { base: PickBase; sample: string; onClose: () => void; onDone: (head: string[], row: string[], repeat: string) => void }) {
  const [r, setR] = React.useState<Repeat>(() => ({ ...readRepeat('', base.names, base.place.mode), sort: 'row.tag' }));
  const [cols, setCols] = React.useState<Column[]>([{ head: '№', raw: 'n' }, { head: 'Тег', raw: 'row.tag' }, { head: 'Наименование', raw: 'row.name' }, { head: 'Марка', raw: 'row.brand' }]);
  const [adding, setAdding] = React.useState(false);
  const mark = repeatRaw({ ...r, where: '' }, 'row');
  const inside: PickBase = { ...base, place: { ...base.place, rowMark: mark } };
  const tried = useTried(base.api, base.keys, inside.place, cols.map((c) => c.raw));
  const move = (i: number, by: number) => setCols((was) => { const next = [...was]; const [x] = next.splice(i, 1); next.splice(i + by, 0, x); return next; });
  return (
    <Dialog title="Таблица: строка на каждую позицию" width="max-w-2xl" onClose={onClose} footer={<>
      <Btn onClick={onClose}>Отмена</Btn><Btn tone="primary" disabled={!cols.length} onClick={() => onDone(cols.map((c) => c.head), cols.map((c) => inCell(c.raw)), repeatRaw(r, 'row'))}>Вставить таблицу</Btn>
    </>}>
      <div className="flex flex-col gap-3">
        <Source value={r} onChange={setR} dir="row" base={base} sample={sample} />
        <table className="fx-table w-full">
          <thead><tr><th>Заголовок столбца</th><th>Что в нём</th><th>В первой строке</th><th className="w-[108px]" aria-label="Действия" /></tr></thead>
          <tbody>{cols.map((c, i) => {
            const v = tried.get(c.raw);
            return (
              <tr key={`${c.raw}${i}`}>
                <td><Input aria-label="Заголовок столбца" value={c.head} onChange={(e) => setCols(cols.map((x, k) => (k === i ? { ...x, head: e.target.value } : x)))} className="w-full" /></td>
                <td className="truncate">{chipLabel(c.raw, base.names)}</td><td className="truncate text-slate-500 dark:text-slate-400">{v ? (v.empty ? '—' : v.text) : ''}</td>
                <td><span className="flex justify-end">
                  <IconBtn label="Левее" disabled={!i} onClick={() => move(i, -1)}><ArrowUp className="h-4 w-4" /></IconBtn>
                  <IconBtn label="Правее" disabled={i === cols.length - 1} onClick={() => move(i, 1)}><ArrowDown className="h-4 w-4" /></IconBtn>
                  <IconBtn label="Убрать столбец" onClick={() => setCols(cols.filter((_, k) => k !== i))}><Trash2 className="h-4 w-4" /></IconBtn>
                </span></td>
              </tr>
            );
          })}</tbody>
        </table>
        {adding ? <div className="rounded-md border border-[var(--flux-line)]"><ParamPicker {...inside} root="row" onPick={(p) => setCols((was) => [...was, { head: p.unit ? `${p.label}, ${p.unit}` : p.label, raw: p.raw }])} className="h-[260px]" /></div>
          : <div><Btn size="sm" onClick={() => setAdding(true)}><Plus />Добавить столбцы</Btn></div>}
      </div>
    </Dialog>
  );
}
