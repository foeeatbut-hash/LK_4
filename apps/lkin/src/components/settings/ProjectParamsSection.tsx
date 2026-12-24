/**
 * «Параметры проекта»: что ещё, кроме готовых полей, есть в карточке этого проекта, и значения.
 *
 * У каждого проекта свой набор: параметр одного проекта в другом не появляется. Проект
 * выбирают прямо здесь, начальный — тот, что взят в работу, или тот, из чьей карточки пришли.
 *
 * Параметр не удаляется, а убирается из карточки: его имя может стоять внутри готовых
 * документов, и записанное значение должно остаться. По той же причине вид после создания
 * не меняется.
 */
import React from 'react';
import { useSearchParams } from 'react-router-dom';
import { Archive, Pencil, Plus, RotateCcw } from 'lucide-react';
import { PROJECT_FIELD_TYPE_TITLES, type ProjectFieldType } from '../../../shared/projectCard';
import { dataService, type Project } from '../../services/dataService';
import { projectCardService, type ParamDraft, type ProjectParam } from '../../services/projectCardService';
import { useStore } from '../../store/store';
import { CardInput, type CardPerson } from '../projects/CardField';
import { usePeople } from '../projects/ProjectCard';
import { Area, Btn, Dialog, Field, IconBtn, Input, SectionTitle, Select } from '../ui';
import SectionShell from './SectionShell';

/** Параметр вместе со своим значением в проекте: `value` — как хранится, `text` — как показать */
type ParamRow = ProjectParam & { value: string; text: string };

const EMPTY: ParamDraft = { title: '', type: 'text', unit: '', options: [] };
const TYPES = (Object.keys(PROJECT_FIELD_TYPE_TITLES) as ProjectFieldType[]).map((value) => ({ value, label: PROJECT_FIELD_TYPE_TITLES[value] }));

export default function ProjectParamsSection() {
  const user = useStore((s) => s.user);
  const activeId = useStore((s) => s.activeProject?.id);
  const [search, setSearch] = useSearchParams();
  const people = usePeople(true);
  const [projects, setProjects] = React.useState<Project[] | null>(null);
  const [params, setParams] = React.useState<ParamRow[] | null>(null);
  const [open, setOpen] = React.useState<ParamRow | 'new' | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');

  const wanted = [search.get('project'), activeId].find((id) => id && projects?.some((p) => p.id === id));
  const projectId = wanted ?? projects?.[0]?.id ?? '';
  const current = React.useRef(projectId);
  current.current = projectId;

  const loadProjects = React.useCallback(async () => {
    try { setProjects((await dataService.getProjects()).sort((a, b) => a.name.localeCompare(b.name, 'ru', { numeric: true }))); }
    catch (e: any) { setError(e?.message || 'Список проектов не прочитался'); }
  }, []);
  const load = React.useCallback(async () => {
    if (!projectId) return;
    try {
      const [list, card] = await Promise.all([projectCardService.params(projectId), projectCardService.card(projectId)]);
      const values = new Map(card.fields.map((f) => [f.code, f]));
      if (current.current !== projectId) return;
      setParams(list.map((p) => ({ ...p, value: values.get(p.code)?.value ?? '', text: values.get(p.code)?.text ?? '' })));
      setError('');
    } catch (e: any) { if (current.current === projectId) setError(e?.message || 'Параметры не прочитались'); }
  }, [projectId]);
  React.useEffect(() => { void loadProjects(); }, [loadProjects]);
  React.useEffect(() => { setParams(null); void load(); }, [load]);
  React.useEffect(() => {
    const changed = (e: Event) => { void loadProjects(); if ((e as CustomEvent).detail?.projectId === projectId) void load(); };
    window.addEventListener('socket:project:changed', changed);
    return () => window.removeEventListener('socket:project:changed', changed);
  }, [load, loadProjects, projectId]);

  const project = projects?.find((p) => p.id === projectId);
  const log = (description: string) => void dataService.createLog({
    userName: user?.name || '', userSymbol: user?.symbol || '', description: `Проект «${project?.name ?? ''}»: ${description}`, targetRoute: '/settings?section=project-params',
  }).catch(() => { /* журнал действий правку не отменяет */ });

  const archive = async (p: ParamRow, archived: boolean) => {
    setBusy(true);
    let failed = '';
    try { await projectCardService.editParam(projectId, p, { archived }); log(`параметр «${p.title}» ${archived ? 'убран из карточки' : 'возвращён в карточку'}`); }
    catch (e: any) { failed = e?.message || 'Не сохранено'; }
    await load();
    if (failed) setError(failed);
    setBusy(false);
  };

  const table = (rows: ParamRow[], label: string) => (
    <table className="fx-table w-full table-fixed" aria-label={label}>
      <thead><tr><th>Название</th><th>Значение</th><th className="w-36">Вид</th><th className="w-20"><span className="sr-only">Действия</span></th></tr></thead>
      <tbody>
        {rows.map((p) => (
          <tr key={p.ownId}>
            <td className="truncate" title={`${p.title}\nИмя для бланков: project.${p.code}`}>{p.title}</td>
            <td className="truncate" title={p.text || undefined}>{p.text ? `${p.text}${p.unit ? ` ${p.unit}` : ''}` : <span className="fx-hint">не заполнено</span>}</td>
            <td>{PROJECT_FIELD_TYPE_TITLES[p.type]}{p.unit && `, ${p.unit}`}</td>
            <td className="text-right whitespace-nowrap">
              {p.archived
                ? <IconBtn label={`Вернуть параметр «${p.title}»`} disabled={busy} onClick={() => void archive(p, false)}><RotateCcw /></IconBtn>
                : <>
                    <IconBtn label={`Изменить параметр «${p.title}»`} disabled={busy} onClick={() => setOpen(p)}><Pencil /></IconBtn>
                    <IconBtn label={`Убрать параметр «${p.title}» из карточек`} disabled={busy} onClick={() => void archive(p, true)}><Archive /></IconBtn>
                  </>}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
  const active = params?.filter((p) => !p.archived) ?? [];
  const removed = params?.filter((p) => p.archived) ?? [];

  return (
    <SectionShell title="Параметры проекта" desc="Что ещё, кроме готовых полей, есть в карточке. У каждого проекта свои параметры и значения.">
      {projects?.length === 0 ? <p className="fx-hint py-2">Проектов пока нет. Создайте проект в программе «Проекты».</p> : (
        <div className="flex items-end gap-3 py-2">
          <Field label="Проект" className="flex-1 min-w-0"><Select value={projectId} disabled={!projects} options={(projects ?? []).map((p) => ({ value: p.id, label: p.code ? `${p.name} (${p.code})` : p.name }))}
            onChange={(id) => setSearch({ section: 'project-params', project: id }, { replace: true })} /></Field>
          <Btn tone="primary" disabled={!projectId} onClick={() => setOpen('new')}><Plus />Добавить параметр</Btn>
        </div>
      )}
      {params && (active.length ? table(active, 'Параметры проекта') : <p className="fx-hint py-2">В этом проекте своих параметров пока нет.</p>)}
      {removed.length > 0 && <><SectionTitle>Убраны из карточки</SectionTitle>{table(removed, 'Убранные параметры')}</>}
      {error && <p role="alert" className="fx-error py-2">{error}</p>}
      {open && project && <ParamDialog key={open === 'new' ? 'new' : open.ownId} projectId={projectId} projectName={project.name} param={open === 'new' ? null : open} people={people} onClose={() => setOpen(null)} reload={load} log={log} />}
    </SectionShell>
  );
}

function ParamDialog({ projectId, projectName, param, people, onClose, reload, log }: {
  projectId: string; projectName: string; param: ParamRow | null; people: CardPerson[]; onClose: () => void; reload: () => Promise<void>; log: (text: string) => void;
}) {
  const [draft, setDraft] = React.useState<ParamDraft>(() => (param ? { title: param.title, type: param.type, unit: param.unit || '', options: param.options || [] } : EMPTY));
  // Число человек видит и правит с запятой; `was` — что лежало в базе, когда окно открыли
  const seen = param ? (param.type === 'number' ? param.value.replace('.', ',') : param.value) : '';
  const [value, setValue] = React.useState(seen);
  const was = React.useRef(param?.value ?? '');
  const rev = React.useRef(param?.rev ?? 0);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const uid = React.useId();
  const options = draft.options.map((o) => o.trim()).filter(Boolean);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setError('');
    try {
      const { type, ...rest } = draft;
      const typed = value === seen ? {} : { value: { was: was.current, value } };
      if (param) await projectCardService.editParam(projectId, { ownId: param.ownId, rev: rev.current }, { ...rest, ...typed });
      else await projectCardService.addParam(projectId, { type, ...rest, ...typed });
      log(`${param ? 'изменён' : 'добавлен'} параметр «${draft.title.trim()}»`);
      await reload();
      onClose();
    } catch (err: any) {
      if (param && ['PROJECT_FIELD_CHANGED', 'PROJECT_FIELDS_CHANGED'].includes(err?.body?.code)) {
        // Человеку сказано, что запись уже другая: повторное «Сохранить» запишет поверх неё
        const [list, card] = await Promise.all([projectCardService.params(projectId), projectCardService.card(projectId)]).catch(() => [[], null] as const);
        rev.current = list.find((p) => p.ownId === param.ownId)?.rev ?? rev.current;
        if (card) was.current = card.fields.find((f) => f.code === param.code)?.value ?? '';
      }
      setError(err?.message || 'Не сохранено'); setBusy(false);
    }
  };

  return (
    <Dialog title={param ? `Параметр «${param.title}»` : `Новый параметр: ${projectName}`} width="max-w-lg" onClose={onClose} busy={busy} footer={<>
      {error && <span role="alert" className="fx-error flex-1">{error}</span>}
      <Btn size="lg" disabled={busy} onClick={onClose}>Отмена</Btn>
      <Btn size="lg" type="submit" form={`${uid}-form`} tone="primary" disabled={busy || !draft.title.trim()}>{param ? 'Сохранить' : 'Добавить'}</Btn>
    </>}>
      <form id={`${uid}-form`} onSubmit={(e) => void submit(e)} className="grid grid-cols-2 gap-3">
        <Field label="Название" className="col-span-2"><Input autoFocus value={draft.title} maxLength={120} disabled={busy} onChange={(e) => setDraft({ ...draft, title: e.target.value })} /></Field>
        <div className="col-span-2">
          <label htmlFor={`${uid}-value`} className="fx-label block mb-1">Значение</label>
          <CardInput id={`${uid}-value`} typed={{}} people={people} disabled={busy} onType={(_, next) => setValue(next)}
            field={{ code: 'own', key: '', section: 'own', title: draft.title, type: draft.type, options, value, text: param?.value === value ? param.text : '', changed: null }} />
        </div>
        <Field label="Вид"><Select value={draft.type} options={TYPES} disabled={busy || !!param} title={param ? 'Вид готового параметра не меняется: в проекте уже может быть записано значение' : undefined}
          onChange={(type) => { setDraft({ ...draft, type: type as ProjectFieldType }); setValue(''); }} /></Field>
        <Field label="Единица"><Input value={draft.unit} maxLength={40} disabled={busy || draft.type !== 'number'} placeholder={draft.type === 'number' ? 'кВт' : 'только у числа'} onChange={(e) => setDraft({ ...draft, unit: e.target.value })} /></Field>
        {draft.type === 'choice' && <Field label="Варианты, каждый с новой строки" className="col-span-2"><Area rows={4} value={draft.options.join('\n')} disabled={busy} onChange={(e) => setDraft({ ...draft, options: e.target.value.split('\n') })} /></Field>}
      </form>
    </Dialog>
  );
}
