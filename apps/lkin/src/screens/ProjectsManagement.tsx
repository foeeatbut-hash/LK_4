/**
 * Программа «Проекты»: список слева, карточка с данными проекта справа.
 *
 * Данные карточки берут остальные программы и документы по постоянным именам
 * (shared/projectCard.ts). Адрес `/projects?id=<номер>` открывает нужный проект.
 */
import React from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ChevronRight, History, Plus, Search, Trash2, Users } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { useStore } from '../store/store';
import { useToastStore } from '../store/toastStore';
import { useModalStore } from '../store/modalStore';
import { dataService, WriteRefusal, type Project, type ProjectInput } from '../services/dataService';
import { can, canAdmin } from '../lib/permissions';
import { guardClose } from '../lib/closeGuard';
import { usePaneId } from '../lib/paneTitle';
import ProjectFormModal from '../components/ProjectFormModal';
import ProjectMembers from '../components/ProjectMembers';
import RefusalView from '../components/equipment/RefusalView';
import { useRefusalDialog } from '../components/equipment/useRefusalDialog';
import ProjectCard from '../components/projects/ProjectCard';
import ProjectHistoryDialog from '../components/projects/ProjectHistoryDialog';
import { splitProjects } from '../components/projects/projectList';
import { runWrite, projectRefusalOf } from '../components/projects/projectWrite';
import { useProjectCard } from '../components/projects/useProjectCard';
import { useProjectOpenRecords } from '../components/projects/useProjectOpenRecords';
import { SectionHead, Btn, IconBtn, Input, Status, Empty } from '../components/ui';
import RecordOrigin from '../components/ui/RecordOrigin';

type Panel = 'create' | 'members' | 'history' | null;

export default function ProjectsManagement() {
  const { user, activeProject, setActiveProject } = useStore(useShallow((s: ReturnType<typeof useStore.getState>) => ({ user: s.user, activeProject: s.activeProject, setActiveProject: s.setActiveProject })));
  const addToast = useToastStore((s) => s.addToast);
  const openConfirm = useModalStore((s) => s.openConfirm);
  const [params, setParams] = useSearchParams();
  const paneId = usePaneId();
  const canManage = can(user, 'project.manage');
  const navigate = useNavigate();

  const [projects, setProjects] = React.useState<Project[] | null>(null);
  const [listError, setListError] = React.useState('');
  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  const [search, setSearch] = React.useState('');
  /** Пока человек сам не свернул архив, он раскрыт, если выбранный проект лежит в нём */
  const [archiveOpen, setArchiveOpen] = React.useState<boolean | null>(null);
  const [panel, setPanel] = React.useState<Panel>(null);
  /** Отказ удаления — окном: у этого действия формы нет */
  const refusals = useRefusalDialog(addToast);
  const selected = projects?.find((p) => p.id === selectedId) ?? null;

  const askCode = React.useCallback((message: string) =>
    openConfirm('Код проекта уже занят', `${message} С кода начинаются теги, и у двух проектов они совпадут.`, { confirmLabel: 'Всё равно записать' }), [openConfirm]);
  const card = useProjectCard(selected?.id ?? null, askCode, (message) => { refusals.show('Проект не сохранён', { kind: 'gone', message }); void load(); });
  const dirty = React.useRef(0);
  dirty.current = card.dirty;

  const log = (description: string, targetRoute = '/projects') =>
    void dataService.createLog({ userName: user?.name || '', userSymbol: user?.symbol || '', description, targetRoute }).catch(() => { /* журнал действий правку не отменяет */ });

  const load = React.useCallback(async (): Promise<Project[] | null> => {
    try {
      const list = await dataService.getProjects();
      setProjects(list); setListError('');
      return list;
    } catch (e: any) { setListError(e?.message || 'Список проектов не прочитался'); return null; }
  }, []);
  React.useEffect(() => {
    void load();
    window.addEventListener('socket:project:changed', load);
    return () => window.removeEventListener('socket:project:changed', load);
  }, [load]);

  /** Можно ли уйти с карточки: набранное молча не теряем */
  const mayLeave = React.useCallback(async () => !dirty.current || openConfirm(
    'Правки не сохранены', 'В карточке проекта есть несохранённые изменения. Уйти и потерять их?', { confirmLabel: 'Уйти и потерять', tone: 'danger' },
  ), [openConfirm]);
  const hasDraft = card.dirty > 0;
  React.useEffect(() => (hasDraft && paneId.startsWith('win:') ? guardClose(paneId.slice(4), mayLeave) : undefined), [hasDraft, paneId, mayLeave]);

  const show = (id: string) => { setSelectedId(id); if (params.get('id') !== id) setParams({ id }, { replace: true }); };
  const select = async (id: string) => { if (id !== selectedId && await mayLeave()) show(id); };

  // Проект из адреса, иначе выбранный для работы, иначе первый. Удалённый уступает место следующему
  const wanted = params.get('id');
  const seenWanted = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (!projects) return;
    if (wanted && wanted !== seenWanted.current && projects.some((p) => p.id === wanted)) {
      seenWanted.current = wanted;
      if (wanted !== selectedId) void mayLeave().then((yes) => { if (yes) setSelectedId(wanted); else if (selectedId) setParams({ id: selectedId }, { replace: true }); });
      return;
    }
    if (projects.some((p) => p.id === selectedId)) return;
    const { active, archived } = splitProjects(projects, '');
    setSelectedId((projects.find((p) => p.id === activeProject?.id) ?? active[0] ?? archived[0])?.id ?? null);
  }, [projects, wanted, selectedId, activeProject?.id, mayLeave, setParams]);

  // Карточка открыта на правку — проект отмечен открытым, чтобы коллега не удалил его из-под рук
  useProjectOpenRecords(canManage ? selected?.id : null);

  const create = async (data: ProjectInput) => {
    try {
      let made: Project;
      try { made = await dataService.createProject(data, user?.id); }
      catch (err) {
        if (!(err instanceof WriteRefusal) || err.body?.code !== 'PROJECT_CODE_TAKEN') throw err;
        if (!await askCode(err.message)) return;
        made = await dataService.createProject(data, user?.id, true);
      }
      addToast(`Проект «${made.name}» создан`, 'success');
      log(`Создан новый инженерный проект: ${made.name}`);
      await load();
      show(made.id);
      // Сразу спрашиваем, кто в деле: проект без ответа на этот вопрос
      // остаётся общим, и ограничение доступа не включается никогда
      setPanel('members');
    } catch (err: any) { addToast(err.message || 'Не удалось создать проект', 'error'); }
  };

  const save = async () => {
    if (!await card.save()) return;
    addToast('Карточка проекта сохранена', 'success');
    log(`Обновлены сведения по проекту: ${selected?.name ?? ''}`);
    void load();
  };

  const remove = async () => {
    if (!selected) return;
    if (!await openConfirm(`Удалить проект «${selected.name}»?`, 'Теги, оборудование и данные карточки удалятся безвозвратно. Папка проекта уйдёт в корзину Общего диска, файлы оттуда можно вернуть.', { confirmLabel: 'Удалить проект', tone: 'danger' })) return;
    // С этой записью сравнивается ответ: берём её до перечитывания
    const shown = card.card?.project ?? selected;
    const result = await runWrite(() => dataService.deleteProject(shown.id, user?.id, shown.version), 'Ошибка при удалении проекта');
    if (result.kind !== 'ok') {
      refusals.show('Проект не удалён', projectRefusalOf(result, shown, 'Ошибка при удалении проекта')!);
      void load(); void card.reload();
      return;
    }
    addToast(`Проект «${shown.name}» удалён`, 'success');
    log(`Удален инженерный проект и все связанные файлы: ${shown.name}`, '');
    if (activeProject?.id === shown.id) setActiveProject(null);
    card.reset();
    await load();
  };

  const { active, archived } = splitProjects(projects ?? [], search.trim());
  const showArchive = !!search.trim() || (archiveOpen ?? archived.some((p) => p.id === selectedId));
  const project = card.card?.project ?? selected;
  const isWorking = !!project && activeProject?.id === project.id;

  const row = (p: Project) => {
    const working = activeProject?.id === p.id;
    return (
      <button key={p.id} type="button" data-share-route="/projects" data-share-focus={`project:${p.id}`} data-share-label={`Проект: ${p.name}`}
        aria-current={selectedId === p.id ? 'true' : undefined} onClick={() => { void select(p.id); }}
        title={[p.name, p.customer && `Заказчик: ${p.customer}`, p.description].filter(Boolean).join('\n')} className="fx-li w-full text-left">
        <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${working ? 'bg-emerald-500' : 'bg-transparent'}`} aria-label={working ? 'в работе' : undefined} />
        <span className="flex-1 min-w-0 truncate">{p.name}</span>
        {p.code && <span className="code text-xs text-slate-400 shrink-0 max-w-[96px] truncate">{p.code}</span>}
      </button>
    );
  };

  return (
    <div className="fx-page @container">
      <SectionHead title="Проекты" count={projects?.length || undefined}
        actions={canManage && <Btn tone="primary" onClick={() => setPanel('create')} data-tour="project-create-btn" title="Создать новый проект"><Plus />Создать проект</Btn>} />
      <div className="flex-1 min-h-0 flex">
        <div className="fx-side w-60 @[820px]:w-80 shrink-0 flex flex-col min-h-0">
          <div className="p-2">
            <label className="relative block">
              <Search className="absolute left-2 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400 pointer-events-none" />
              <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Название, код или заказчик" aria-label="Поиск проектов" className="pl-7" />
            </label>
          </div>
          <div className="flex-1 overflow-y-auto px-2 pb-2">
            {listError ? <p role="alert" className="fx-error px-2 py-3">{listError}</p>
              : !projects ? <div className="px-2 py-3 text-xs text-slate-400">Загрузка…</div>
              : !active.length && !archived.length && <div className="px-2 py-3 text-xs text-slate-400">{search.trim() ? 'Ничего не найдено' : 'Проектов пока нет'}</div>}
            {active.map(row)}
            {archived.length > 0 && (
              <>
                <button type="button" className="fx-li w-full text-left text-slate-500 dark:text-slate-400" aria-expanded={showArchive} onClick={() => setArchiveOpen(!showArchive)}>
                  <ChevronRight className={`w-3.5 h-3.5 shrink-0 ${showArchive ? 'rotate-90' : ''}`} />Архив<span className="fx-n">{archived.length}</span>
                </button>
                {showArchive && archived.map(row)}
              </>
            )}
          </div>
        </div>

        <div className="flex-1 min-w-[320px] min-h-0 flex flex-col">
          {project ? (
            <>
              <div className="flex-1 min-h-0 overflow-y-auto">
                <div className="@container max-w-4xl px-6 py-3" data-project-card>
                  <div className="flex flex-wrap items-start gap-3">
                    <div className="min-w-[220px] flex-1">
                      <h2 className="text-[15px] font-semibold text-slate-900 dark:text-white truncate" title={project.name}>{project.name}</h2>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                        {isWorking && <Status tone="emerald">Выбран для работы</Status>}
                        {project.code && <span>код {project.code}</span>}
                      </div>
                      <RecordOrigin model="Project" id={project.id} className="mt-0.5" />
                    </div>
                    <Btn onClick={() => setActiveProject(isWorking ? null : project)} title={isWorking ? 'Снять активный статус' : 'Выбрать как активный проект'}>{isWorking ? 'Снять с работы' : 'Взять в работу'}</Btn>
                    <Btn onClick={() => setPanel('members')} title="Кто работает над проектом: кто не в списке — не увидит ни проекта, ни его файлов"><Users />Участники</Btn>
                    <IconBtn label="История карточки" onClick={() => setPanel('history')}><History /></IconBtn>
                    {canManage && <IconBtn label="Удалить проект" onClick={() => void remove()} className="hover:text-rose-600"><Trash2 /></IconBtn>}
                  </div>
                  {card.error && !card.card ? (
                    <div className="py-4"><p role="alert" className="fx-error">{card.error}</p><Btn className="mt-2" onClick={() => void card.reload()}>Повторить</Btn></div>
                  ) : !card.card ? <p className="fx-hint py-4">Загрузка…</p>
                    : <ProjectCard state={card} canEdit={canManage} onParams={canAdmin(user, 'admin.projects.manage') ? () => navigate(`/settings?section=project-params&project=${encodeURIComponent(selected?.id ?? '')}`) : undefined} />}
                </div>
              </div>
              {canManage && (
                // Полоса стоит всегда, а отказ ложится поверх карточки: поля под рукой не сдвигаются
                <div className="relative shrink-0 flex items-center gap-2 px-6 py-2 border-t border-slate-200 dark:border-slate-800">
                  {card.refusal && <div className="absolute left-0 right-0 bottom-full max-h-[50vh] overflow-y-auto bg-[var(--flux-surface)] px-6 py-2 shadow-[0_-4px_12px_rgba(0,0,0,.08)]"><RefusalView refusal={card.refusal} /></div>}
                  <span className="fx-hint flex-1 truncate">{card.dirty ? `Не сохранено полей: ${card.dirty}` : 'Все правки сохранены'}</span>
                  <Btn size="lg" disabled={!card.dirty || card.saving} onClick={card.reset}>Сбросить</Btn>
                  <Btn size="lg" tone="primary" disabled={!card.dirty || card.saving} onClick={() => void save()}>{card.saving ? 'Сохранение…' : 'Сохранить'}</Btn>
                </div>
              )}
            </>
          ) : projects && <Empty title="Проект не выбран" text="Выберите проект слева или создайте новый." />}
        </div>
      </div>

      {refusals.element}
      {panel === 'create' && <ProjectFormModal title="Новый проект" onClose={() => setPanel(null)} onSave={create} />}
      {panel === 'members' && project && <ProjectMembers projectId={project.id} projectName={project.name} onClose={() => setPanel(null)} />}
      {panel === 'history' && project && <ProjectHistoryDialog projectId={project.id} projectName={project.name} onClose={() => setPanel(null)} />}
    </div>
  );
}
