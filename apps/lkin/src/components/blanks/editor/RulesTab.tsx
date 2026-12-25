/** Настройки шаблона: название, для чего документ, какие позиции предлагать, имя файла. Сохраняются сами */
import React from 'react';
import type { BlankRules, BlankTemplateView } from '../../../../office/blank/types';
import { Area, Field, Input, Seg, Select } from '../../ui';
import NameField from '../NameField';
import type { PickBase } from './ParamPicker';

export interface TemplateChange { name?: string; note?: string; shelf?: string; rules?: Partial<BlankRules> }
export default function RulesTab({ t, base, sampleName, locked, shelves, onSave }: { t: BlankTemplateView; base: PickBase; sampleName: string; locked: boolean; shelves: string[]; onSave: (c: TemplateChange) => void }) {
  const [name, setName] = React.useState(t.name);
  const [shelf, setShelf] = React.useState(t.shelf);
  const [note, setNote] = React.useState(t.note);
  const [file, setFile] = React.useState(t.rules.fileName);
  React.useEffect(() => { setName(t.name); setShelf(t.shelf); setNote(t.note); }, [t.name, t.shelf, t.note]);
  // Имя файла сохраняется, когда человек остановился: каждая буква на сервер не уходит
  const now = React.useRef({ t, onSave });
  now.current = { t, onSave };
  React.useEffect(() => {
    if (file === now.current.t.rules.fileName) return;
    const timer = setTimeout(() => now.current.onSave({ rules: { fileName: file } }), 700);
    return () => clearTimeout(timer);
  }, [file]);
  const have = new Set(base.data.positions.map((p) => p.cls));
  return (
    <div className="flex flex-col gap-4 overflow-y-auto p-3">
      <Field label="Название шаблона"><Input value={name} disabled={locked} onChange={(e) => setName(e.target.value)} onBlur={() => { if (name.trim() && name.trim() !== t.name) onSave({ name: name.trim() }); else setName(t.name); }} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} /></Field>
      <div className="flex flex-col gap-1"><span className="fx-label">Документ делается</span><div><Seg label="Документ делается" value={t.rules.mode} onChange={(mode) => !locked && mode !== t.rules.mode && onSave({ rules: { mode } })} options={[{ value: 'each', label: 'На каждую позицию' }, { value: 'one', label: 'Один на все' }]} /></div>
        <span className="fx-hint">{t.rules.mode === 'each' ? 'Выбрали пять шкафов, получили пять файлов' : 'Все выбранные позиции попадут в один файл, например в ведомость'}</span></div>
      <Field label="Какое оборудование предлагать"><Select value={t.rules.forClass} disabled={locked} onChange={(forClass) => onSave({ rules: { forClass } })} options={[{ value: '', label: 'Любое' }, ...base.data.classes.map((c) => ({ value: c.id, label: `${c.plural || c.title}${have.has(c.id) ? '' : ' (в проекте нет)'}` }))]} /></Field>
      <NameField value={file} names={base.names} onChange={setFile} disabled={locked} sample={sampleName} />
      <Field label="Группа в галерее"><Input list="blank-shelves" value={shelf} disabled={locked} onChange={(e) => setShelf(e.target.value)} onBlur={() => { if (shelf.trim() !== t.shelf) onSave({ shelf: shelf.trim() }); }} placeholder="Шкафы" /></Field>
      <datalist id="blank-shelves">{shelves.map((s) => <option key={s} value={s} />)}</datalist>
      <Field label="Пояснение для коллег"><Area rows={3} value={note} disabled={locked} onChange={(e) => setNote(e.target.value)} onBlur={() => { if (note.trim() !== t.note) onSave({ note: note.trim() }); }} placeholder="Для сдачи заказчику, подписывает ОТК" /></Field>
    </div>
  );
}
