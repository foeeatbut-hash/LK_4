/**
 * Свои поля отдела: добавить, переименовать, убрать, вернуть.
 *
 * Поле не удаляется, а убирается из карточек: его имя может стоять внутри готовых документов,
 * и записанные значения должны остаться. По той же причине вид поля после создания не меняется.
 */
import React from 'react';
import { Archive, Pencil, RotateCcw } from 'lucide-react';
import { PROJECT_FIELD_TYPE_TITLES, type ProjectFieldType } from '../../../shared/projectCard';
import { projectCardService, type OwnFieldDraft, type OwnProjectField } from '../../services/projectCardService';
import { Area, Btn, Dialog, Field, IconBtn, Input, SectionTitle, Select } from '../ui';

const EMPTY: OwnFieldDraft = { title: '', type: 'text', unit: '', options: [] };
const TYPES = (Object.keys(PROJECT_FIELD_TYPE_TITLES) as ProjectFieldType[]).map((value) => ({ value, label: PROJECT_FIELD_TYPE_TITLES[value] }));

export default function OwnFieldsDialog({ onClose }: { onClose: () => void }) {
  const [fields, setFields] = React.useState<OwnProjectField[] | null>(null);
  const [draft, setDraft] = React.useState<OwnFieldDraft>(EMPTY);
  const [editing, setEditing] = React.useState<OwnProjectField | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');

  const load = React.useCallback(async () => {
    try { setFields(await projectCardService.ownFields()); } catch (e: any) { setError(e?.message || 'Поля не прочитались'); }
  }, []);
  React.useEffect(() => { void load(); }, [load]);

  const stopEditing = () => { setEditing(null); setDraft(EMPTY); };
  const run = async (work: () => Promise<unknown>, done?: () => void) => {
    setBusy(true); setError('');
    try { await work(); done?.(); }
    // Список уже перечитан, а правка держала прежнюю запись поля: начинать её надо заново
    catch (e: any) { setError(e?.message || 'Не сохранено'); if (e?.body?.code === 'PROJECT_FIELD_CHANGED') stopEditing(); }
    finally { await load(); setBusy(false); }
  };
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const { type, ...rest } = draft;
    void run(() => (editing ? projectCardService.editField(editing, rest) : projectCardService.addField({ type, ...rest })), stopEditing);
  };
  const startEdit = (f: OwnProjectField) => { setEditing(f); setDraft({ title: f.title, type: f.type, unit: f.unit || '', options: f.options || [] }); setError(''); };

  const row = (f: OwnProjectField) => (
    <div key={f.ownId} className="fx-li" title={`Имя для бланков: project.${f.code}`}>
      <span className={`flex-1 min-w-0 truncate ${f.archived ? 'text-slate-400' : ''}`}>{f.title}{f.unit && `, ${f.unit}`}</span>
      <span className="fx-hint shrink-0">{PROJECT_FIELD_TYPE_TITLES[f.type]}</span>
      {f.archived
        ? <IconBtn label={`Вернуть поле «${f.title}»`} disabled={busy} onClick={() => void run(() => projectCardService.editField(f, { archived: false }))}><RotateCcw /></IconBtn>
        : <>
            <IconBtn label={`Изменить поле «${f.title}»`} disabled={busy || !!editing} onClick={() => startEdit(f)}><Pencil /></IconBtn>
            <IconBtn label={`Убрать поле «${f.title}» из карточек`} disabled={busy || !!editing} onClick={() => void run(() => projectCardService.editField(f, { archived: true }))}><Archive /></IconBtn>
          </>}
    </div>
  );
  const active = fields?.filter((f) => !f.archived) ?? [];
  const removed = fields?.filter((f) => f.archived) ?? [];

  return (
    <Dialog title="Свои поля проектов" width="max-w-lg" onClose={onClose} busy={busy} footer={<Btn size="lg" onClick={onClose} disabled={busy}>Готово</Btn>}>
      <p className="fx-hint">Поля общие для всех проектов. Записанные значения остаются, даже если поле убрать.</p>
      {active.map(row)}
      {removed.length > 0 && <><SectionTitle>Убраны из карточек</SectionTitle>{removed.map(row)}</>}
      <SectionTitle>{editing ? `Изменить «${editing.title}»` : 'Новое поле'}</SectionTitle>
      <form onSubmit={submit} className="grid grid-cols-2 gap-3 pt-1">
        <Field label="Название поля"><Input value={draft.title} maxLength={120} disabled={busy} onChange={(e) => setDraft({ ...draft, title: e.target.value })} /></Field>
        <Field label="Вид"><Select value={draft.type} options={TYPES} disabled={busy || !!editing} title={editing ? 'Вид готового поля не меняется: в проектах уже записаны значения' : undefined}
          onChange={(type) => setDraft({ ...draft, type: type as ProjectFieldType })} /></Field>
        {draft.type === 'number' && <Field label="Единица"><Input value={draft.unit} maxLength={40} disabled={busy} placeholder="кВт" onChange={(e) => setDraft({ ...draft, unit: e.target.value })} /></Field>}
        {draft.type === 'choice' && <Field label="Варианты, каждый с новой строки" className="col-span-2"><Area rows={4} value={draft.options.join('\n')} disabled={busy} onChange={(e) => setDraft({ ...draft, options: e.target.value.split('\n') })} /></Field>}
        <div className="col-span-2 flex items-center justify-end gap-2">
          {error && <span role="alert" className="fx-error flex-1">{error}</span>}
          {editing && <Btn disabled={busy} onClick={stopEditing}>Отмена</Btn>}
          <Btn type="submit" tone="primary" disabled={busy || !draft.title.trim()}>{editing ? 'Сохранить поле' : 'Добавить поле'}</Btn>
        </div>
      </form>
    </Dialog>
  );
}
