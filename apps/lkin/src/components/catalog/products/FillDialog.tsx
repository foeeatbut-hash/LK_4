/** «Пополнить»: одно изделие вручную или таблица из Excel, в общую базу или только в проект. */
import { useId, useMemo, useState } from 'react';
import { flat, sameProduct, type Base, type Fact, type Product, type ProductLibrary } from '../../../../catalog/products/library';
import { ROLES, SAMPLE, commonTwin, planImport, readTable, type ColumnRole, type ImportRecord } from '../../../../catalog/products/table';
import { MAX_IMPORT, type ProductRights } from '../../../services/productService';
import { Btn, Dialog, Field } from '../../ui';
import { tidy } from './ProductPage';

export interface FillStart { base: Base; form: ImportRecord; way?: 'hand' | 'table' }
export const EMPTY_FORM: ImportRecord = { baseId: '', brand: '', title: '', maker: '', section: '', subsection: '', note: '', url: '', full: false, facts: [] };

interface Props {
  library: ProductLibrary; rights: ProductRights; projectName: string; start: FillStart; busy: boolean;
  onSave: (base: Base, records: ImportRecord[]) => void; onOpen: (o: Product) => void; onClose: () => void; onDirty: (dirty: boolean) => void;
}

export default function FillDialog({ library, rights, projectName, start, busy, onSave, onOpen, onClose, onDirty }: Props) {
  const editing = !!start.form.id, [base, setBase] = useState<Base>(start.base), [way, setWay] = useState(start.way || 'hand'), lists = useId();
  const [form, setFormState] = useState<ImportRecord>({ ...start.form, facts: [...start.form.facts, ['', '']] });
  const [text, setText] = useState(''), [roles, setRoles] = useState<ColumnRole[] | null>(null), [section, setSection] = useState(start.form.section);
  const setForm = (part: Partial<ImportRecord>) => { onDirty(true); setFormState((f) => ({ ...f, ...part })); };
  const newSection = (s: string) => !!s.trim() && !library.sections.some((x) => flat(x.title) === flat(s));

  // Вручную
  const me = { brand: form.brand.trim() || form.title.trim(), maker: form.maker.trim() };
  const twin = me.brand ? library.items.find((o) => o.id !== form.id && o.base === base && sameProduct(o, me)) : undefined, over = !editing && base === 'project' && !twin ? commonTwin(library, form) : null;
  // Таблицей
  const table = useMemo(() => readTable(text), [text]), columns = roles?.length === table.roles.length ? roles : table.roles;
  const plan = useMemo(() => planImport(library, table, columns, base, section), [library, table, columns, base, section]), count = plan.add.length + plan.update.length;
  const fresh = [...new Set(plan.add.filter((r) => !r.baseId).map((r) => r.section).filter(newSection))].join(', ');
  const summary = [`Новых: ${plan.add.filter((r) => !r.baseId).length}`, plan.add.some((r) => r.baseId) && `в проекте иначе, чем в общей базе: ${plan.add.filter((r) => r.baseId).length}`, plan.update.length && `обновится: ${plan.update.length}`,
    plan.repeated && `уже есть, пропустим: ${plan.repeated}`, plan.nameless && `без марки и названия, пропустим: ${plan.nameless}`, plan.noSection.length && `не указан раздел: ${plan.noSection.length}`].filter(Boolean).join(', ');

  const hand = way === 'hand', ready = hand ? !!me.brand && !!form.section.trim() && !twin : !!count && count <= MAX_IMPORT && !plan.noSection.length;
  const hint = hand ? (twin ? '' : !ready ? 'Нужны раздел и марка или название' : over ? 'Такая марка есть в общей базе. В проекте изменятся только указанные здесь характеристики.' : '')
    : plan.noSection.length ? 'Укажите раздел' : count > MAX_IMPORT ? `За один раз можно добавить до ${MAX_IMPORT} изделий` : '';
  const save = () => onSave(base, hand ? [{ ...form, brand: form.brand.trim(), title: form.title.trim(), maker: form.maker.trim(), section: form.section.trim(), subsection: form.subsection.trim(), baseId: form.baseId || over?.id || '', facts: tidy(form.facts) }] : [...plan.add, ...plan.update]);
  const title = editing ? 'Изменить запись' : 'Пополнить каталог', subs = library.sections.find((x) => flat(x.title) === flat(form.section))?.subs || [];

  return <Dialog title={title} onClose={onClose} busy={busy} width="max-w-[860px]" footer={<>
    <span className="cat-dialog-hint" role="status">{hint}{hand && twin && <>Такое изделие уже есть: {twin.brand}{twin.maker ? `, ${twin.maker}` : ''}. <button type="button" className="cat-link" onClick={() => onOpen(twin)}>Открыть</button></>}</span>
    <Btn tone="primary" size="lg" className="min-w-[236px]" disabled={!ready || busy} onClick={save}>{busy ? 'Записываю…' : editing ? 'Сохранить' : hand ? (base === 'project' ? 'Записать в проект' : 'Записать в общую базу') : count ? `Добавить в каталог: ${count}` : 'Добавить в каталог'}</Btn></>}>
    <div className="cat-fill">
      <datalist id={`${lists}s`}>{library.sections.map((x) => <option key={x.title} value={x.title} />)}</datalist><datalist id={`${lists}m`}>{library.makers.map(([m]) => <option key={m} value={m} />)}</datalist><datalist id={`${lists}g`}>{subs.map((x) => <option key={x} value={x} />)}</datalist>
      {!editing && <><div className="cat-where" role="group" aria-label="Куда записать">
        <Where on={base === 'common'} off={!rights.common} title="В общую базу" text={rights.common ? 'Увидят все проекты' : 'Нет права менять общую базу'} onClick={() => setBase('common')} />
        <Where on={base === 'project'} off={!rights.project || !projectName} title={projectName ? `Только в проект ${projectName}` : 'Только в проект'} text={!projectName ? 'Проект не выбран' : rights.project ? 'Другие проекты не увидят' : 'Нет права менять каталог проекта'} onClick={() => setBase('project')} /></div>
        <div className="cat-choices" role="group" aria-label="Способ">{([['hand', 'Вручную'], ['table', 'Таблицей']] as const).map(([k, t]) => <button key={k} type="button" className="cat-choice" aria-pressed={way === k} onClick={() => setWay(k)}>{t}</button>)}</div></>}
      {hand ? <>
        <div className="cat-form">
          <Field label="Марка"><input className="fx-input" value={form.brand} onChange={(e) => setForm({ brand: e.target.value })} /></Field>
          <Field label="Производитель"><input className="fx-input" list={`${lists}m`} value={form.maker} onChange={(e) => setForm({ maker: e.target.value })} /></Field>
          <Field label="Название" className="cat-form-full"><input className="fx-input" placeholder="Например, насос циркуляционный" value={form.title} onChange={(e) => setForm({ title: e.target.value })} /></Field>
          <div className="fx-field"><Field label="Раздел"><input className="fx-input" list={`${lists}s`} placeholder="Выберите или впишите новый" value={form.section} onChange={(e) => setForm({ section: e.target.value })} /></Field><span className="fx-hint cat-line">{newSection(form.section) ? 'Такого раздела нет, он появится в каталоге' : ''}</span></div>
          <Field label="Подраздел"><input className="fx-input" list={`${lists}g`} value={form.subsection} onChange={(e) => setForm({ subsection: e.target.value })} /></Field>
        </div>
        <fieldset className="cat-form-facts"><legend className="fx-label">Характеристики</legend>{form.facts.map(([k, v], i) => <div key={i}>{([k, v] as Fact).map((value, j) => <input key={j} className="fx-input" aria-label={`${j ? 'Значение' : 'Характеристика'} ${i + 1}`} placeholder={j ? 'Значение' : 'Например, расход, м³/ч'} value={value}
          onChange={(e) => { const facts = form.facts.map((x, n): Fact => (n === i ? (j ? [x[0], e.target.value] : [e.target.value, x[1]]) : x)); setForm({ facts: facts.at(-1)!.some(Boolean) ? [...facts, ['', '']] : facts }); }} />)}</div>)}</fieldset>
        <Field label={over ? 'Почему в проекте иначе' : 'Описание'}><textarea className="fx-input" rows={2} value={form.note} onChange={(e) => setForm({ note: e.target.value })} /></Field>
        <Field label="Ссылка на паспорт или страницу"><input className="fx-input" type="url" placeholder="https://" value={form.url} onChange={(e) => setForm({ url: e.target.value })} /></Field>
      </> : <>
        <Field label="Скопируйте строки в Excel вместе с заголовками и вставьте сюда"><textarea className="fx-input cat-paste" rows={4} value={text} onChange={(e) => { onDirty(true); setText(e.target.value); setRoles(null); }} /></Field>
        <button type="button" className="cat-link" onClick={() => { setText(SAMPLE); setRoles(null); }}>Вставить пример</button>
        {table.rows.length > 0 && <><div className="cat-preview"><table className="fx-table"><thead><tr>{table.head.map((h, i) => <th key={i}><span className="truncate" title={h}>{h}</span>
          <select className="fx-input" aria-label={`Что в столбце ${h}`} value={columns[i]} onChange={(e) => { const role = e.target.value as ColumnRole; setRoles(columns.map((x, j) => (j === i ? role : role !== 'fact' && role !== 'skip' && x === role ? 'fact' : x))); }}>{ROLES.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></th>)}</tr></thead>
          <tbody>{table.rows.slice(0, 6).map((r, n) => <tr key={n}>{table.head.map((_, i) => <td key={i}>{r[i]}</td>)}</tr>)}</tbody></table></div>
          {table.rows.length > 6 && <span className="cat-muted">И ещё строк: {table.rows.length - 6}</span>}
          {(!columns.includes('section') || plan.noSection.length > 0) && <Field label="Раздел для строк, где он не указан" className="cat-free"><input className="fx-input" list={`${lists}s`} placeholder="Выберите или впишите новый" value={section} onChange={(e) => setSection(e.target.value)} /></Field>}
          <div><b>{summary}</b>{fresh && <div className="cat-muted">Появятся новые разделы: {fresh}</div>}</div></>}
      </>}
    </div>
  </Dialog>;
}

function Where({ on, off, title, text, onClick }: { on: boolean; off: boolean; title: string; text: string; onClick: () => void }) {
  return <button type="button" className="cat-choice" aria-pressed={on} disabled={off} onClick={onClick}><b>{title}</b><span>{text}</span></button>;
}
