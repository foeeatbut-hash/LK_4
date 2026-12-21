import React, { useMemo, useState } from 'react';
import {
  Archive,
  ArrowUpRight,
  Calendar,
  Check,
  Layers,
  MapPin,
  Plus,
  Settings2,
  ThermometerSnowflake,
} from 'lucide-react';
import type {
  HvacProject,
  HvacSystem,
  Room,
  SavedCalculation,
  SelectionRequest,
} from '../../types/hvac';
import { formatShortDateRu } from '../../utils/timeFormat';
import type { ProjectSettingsGroupId } from './ProjectSettingsSection';

interface ProjectsSectionProps {
  projects: HvacProject[];
  activeProjectId?: string | null;
  rooms: Room[];
  systems: HvacSystem[];
  requests: SelectionRequest[];
  calculations: SavedCalculation[];
  canCreate?: boolean;
  onSelectActiveProject?: (projectId: string) => void;
  onOpenNewProjectWizard: () => void;
  onOpenProjectSettings: (projectId: string, group?: ProjectSettingsGroupId) => void;
  onOpenProjectRequests: (projectId: string) => void;
  onCreateDraftForProject: (projectId: string) => void;
}

export const ProjectsSection: React.FC<ProjectsSectionProps> = ({
  projects,
  activeProjectId,
  systems,
  requests,
  calculations,
  canCreate = true,
  onSelectActiveProject,
  onOpenNewProjectWizard,
  onOpenProjectSettings,
  onOpenProjectRequests,
  onCreateDraftForProject,
}) => {
  const [showArchived, setShowArchived] = useState(false);
  const [stageFilter, setStageFilter] = useState<string>('all');

  const archivedCount = useMemo(
    () => projects.filter((p) => p.archived).length,
    [projects],
  );

  const baseProjects = useMemo(
    () => (showArchived ? projects : projects.filter((p) => !p.archived)),
    [projects, showArchived],
  );

  const stageCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const p of baseProjects) {
      if (!p.stage) continue;
      map.set(p.stage, (map.get(p.stage) || 0) + 1);
    }
    return Array.from(map.entries());
  }, [baseProjects]);

  const activeStageFilter =
    stageFilter === 'all' || stageCounts.some(([stage]) => stage === stageFilter)
      ? stageFilter
      : 'all';

  const visibleProjects = useMemo(
    () =>
      activeStageFilter === 'all'
        ? baseProjects
        : baseProjects.filter((p) => p.stage === activeStageFilter),
    [baseProjects, activeStageFilter],
  );

  return (
    <div className="space-y-4">
      {/* Шапка раздела (Stitch 2_projects + DESIGN.md) */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[var(--line)]">
        <div className="flex flex-wrap items-center gap-3 min-w-0">
          <div className="min-w-0">
            <h3 className="text-[15px] leading-5 font-semibold text-[var(--text)]">
              Проекты ОВиК
            </h3>
            <p className="text-xs text-[var(--text-2)] mt-0.5">
              Климатология СП 131, таблицы систем, настройки и заявки ВЕЗА
            </p>
          </div>

          {/* Фильтр по стадиям */}
          {stageCounts.length > 0 && (
            <div
              role="group"
              aria-label="Фильтр по стадиям"
              className="flex flex-wrap items-center gap-1"
            >
              <button
                type="button"
                aria-pressed={activeStageFilter === 'all'}
                onClick={() => setStageFilter('all')}
                className={`h-6 px-2.5 rounded-[4px] text-xs font-medium transition-colors cursor-pointer tabular-nums ${
                  activeStageFilter === 'all'
                    ? 'bg-[var(--accent-soft)] text-[var(--accent-text)] border border-transparent'
                    : 'border border-[var(--line)] bg-[var(--surface)] text-[var(--text-2)] hover:text-[var(--text)] hover:bg-[var(--hover)]'
                }`}
              >
                Все ({baseProjects.length})
              </button>
              {stageCounts.map(([stage, count]) => (
                <button
                  key={stage}
                  type="button"
                  aria-pressed={activeStageFilter === stage}
                  onClick={() => setStageFilter(stage)}
                  className={`h-6 px-2.5 rounded-[4px] text-xs font-medium transition-colors cursor-pointer tabular-nums ${
                    activeStageFilter === stage
                      ? 'bg-[var(--accent-soft)] text-[var(--accent-text)] border border-transparent'
                      : 'border border-[var(--line)] bg-[var(--surface)] text-[var(--text-2)] hover:text-[var(--text)] hover:bg-[var(--hover)]'
                  }`}
                >
                  {stage} ({count})
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {archivedCount > 0 && (
            <button
              type="button"
              onClick={() => setShowArchived((v) => !v)}
              className={`inline-flex items-center gap-1.5 h-7 px-2.5 text-xs font-medium rounded-[6px] border transition-colors cursor-pointer tabular-nums ${
                showArchived
                  ? 'bg-[var(--sel)] border-[var(--accent)] text-[var(--accent-text)]'
                  : 'bg-[var(--surface)] border-[var(--line-2)] text-[var(--text-2)] hover:text-[var(--text)] hover:bg-[var(--hover)]'
              }`}
            >
              <Archive className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Архив ({archivedCount})</span>
            </button>
          )}

          {canCreate && (
            <button
              type="button"
              onClick={onOpenNewProjectWizard}
              className="inline-flex items-center gap-1.5 h-7 px-3 text-[13px] font-medium text-[var(--accent-on)] bg-[var(--accent)] hover:bg-[var(--accent-hover)] border border-[var(--accent)] rounded-[6px] transition-colors whitespace-nowrap cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Новый проект</span>
            </button>
          )}
        </div>
      </div>

      {/* Пустое состояние */}
      {visibleProjects.length === 0 ? (
        <div className="p-6 text-center rounded-[8px] border border-[var(--line)] bg-[var(--side)] text-xs text-[var(--text-2)] space-y-2.5">
          <p>Нет активных проектов для текущей учётной записи.</p>
          {canCreate && (
            <button
              type="button"
              onClick={onOpenNewProjectWizard}
              className="inline-flex items-center gap-1.5 h-7 px-3 text-[13px] font-medium text-[var(--accent-on)] bg-[var(--accent)] hover:bg-[var(--accent-hover)] rounded-[6px] cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Создать первый проект</span>
            </button>
          )}
        </div>
      ) : (
        <>
          {/* Десктопная инженерная таблица (Stitch 2_projects) */}
          <div className="hidden lg:block rounded-[8px] border border-[var(--line)] overflow-hidden bg-[var(--surface)]">
            <div className="overflow-x-auto pane-scroll">
              <table className="w-full border-collapse">
                <thead>
                  <tr className="bg-[var(--side)] border-b border-[var(--line)] text-xs font-medium text-[var(--text-2)]">
                    <th scope="col" className="text-left px-3 py-2 font-medium">
                      Объект
                    </th>
                    <th scope="col" className="text-left px-3 py-2 font-medium whitespace-nowrap">
                      Стадия и срок
                    </th>
                    <th scope="col" className="text-left px-3 py-2 font-medium whitespace-nowrap">
                      Климат (СП 131)
                    </th>
                    <th scope="col" data-numeric="true" className="text-right px-3 py-2 font-medium whitespace-nowrap">
                      Систем
                    </th>
                    <th scope="col" data-numeric="true" className="text-right px-3 py-2 font-medium whitespace-nowrap">
                      Заявки / Расчёты
                    </th>
                    <th scope="col" className="text-right px-3 py-2 font-medium whitespace-nowrap">
                      Действия
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--line)]">
                  {visibleProjects.map((proj) => {
                    const linkedReqs = requests.filter((r) => r.projectId === proj.id);
                    const linkedDrafts = linkedReqs.filter((r) => r.status === 'draft').length;
                    const linkedCalcs = calculations.filter((c) => c.projectId === proj.id);
                    const staleCalcs = linkedCalcs.filter((c) => c.stale).length;
                    const projSystems = systems.filter((s) => s.projectId === proj.id);
                    const systemsCount = projSystems.length || proj.systemsSummary.length;
                    const systemsText =
                      projSystems.length > 0
                        ? projSystems
                            .map((s) =>
                              s.airflowM3h
                                ? `${s.tag} (${s.airflowM3h.value.toLocaleString('ru-RU')} ${s.airflowM3h.unit})`
                                : s.tag,
                            )
                            .join(', ')
                        : proj.systemsSummary.join(', ');
                    const isCurrent = activeProjectId === proj.id;

                    return (
                      <tr
                        key={proj.id}
                        className={`transition-colors align-top ${
                          isCurrent
                            ? 'bg-[var(--accent-soft)]/50'
                            : 'hover:bg-[var(--hover)]'
                        } ${proj.archived ? 'opacity-75' : ''}`}
                      >
                        <td className="px-3 py-2.5 min-w-[260px] max-w-[400px]">
                          <div className="flex items-center flex-wrap gap-1.5">
                            <span
                              className="w-2 h-2 rounded-[2px] rotate-45 shrink-0"
                              style={{ backgroundColor: proj.color || 'var(--accent)' }}
                              aria-hidden="true"
                            />
                            <span className="text-[13px] leading-5 font-semibold text-[var(--text)]">
                              {proj.name}
                            </span>
                            {isCurrent && (
                              <span className="px-1.5 py-0.5 rounded-[4px] bg-[var(--accent-soft)] text-[var(--accent-text)] text-[11px] font-semibold">
                                Активный
                              </span>
                            )}
                            {proj.archived && (
                              <span className="px-1.5 py-0.5 rounded-[4px] bg-[var(--amber-soft)] text-[var(--amber-text)] text-[11px] font-semibold">
                                В архиве
                              </span>
                            )}
                            {proj.code && (
                              <span className="font-mono-tech text-[11px] text-[var(--text-3)]">
                                {proj.code}
                              </span>
                            )}
                          </div>
                          {proj.description && (
                            <p className="text-xs text-[var(--text-2)] mt-1 line-clamp-1">
                              {proj.description}
                            </p>
                          )}
                          {systemsText && (
                            <p className="text-[11px] text-[var(--text-3)] mt-1 line-clamp-1">
                              Системы: <span className="text-[var(--text-2)]">{systemsText}</span>
                            </p>
                          )}
                        </td>

                        <td className="px-3 py-2.5 whitespace-nowrap">
                          <div className="flex flex-col items-start gap-1">
                            <span className="px-2 py-0.5 rounded-[4px] bg-[var(--side)] border border-[var(--line)] font-mono-tech text-[11px] font-semibold text-[var(--text)]">
                              {proj.stage}
                            </span>
                            <span className="inline-flex items-center gap-1 font-mono-tech text-[11px] text-[var(--text-2)] tabular-nums">
                              <Calendar className="w-3 h-3 text-[var(--text-3)]" aria-hidden="true" />
                              до {formatShortDateRu(proj.deadline)}
                            </span>
                          </div>
                        </td>

                        <td className="px-3 py-2.5 whitespace-nowrap">
                          <div className="flex flex-col gap-0.5 text-xs">
                            <span className="inline-flex items-center gap-1 text-[var(--text)] font-medium">
                              <MapPin className="w-3 h-3 text-[var(--text-3)]" aria-hidden="true" />
                              {proj.city}
                            </span>
                            <span className="inline-flex items-center gap-1 font-mono-tech text-[11px] text-[var(--text-2)] tabular-nums">
                              <ThermometerSnowflake className="w-3 h-3 text-[var(--text-3)]" aria-hidden="true" />
                              {proj.winterDesignTempC} °C
                            </span>
                          </div>
                        </td>

                        <td data-numeric="true" className="px-3 py-2.5 text-right whitespace-nowrap">
                          <div className="font-mono-tech text-[13px] font-semibold text-[var(--text)] tabular-nums">
                            {systemsCount}
                          </div>
                        </td>

                        <td data-numeric="true" className="px-3 py-2.5 text-right whitespace-nowrap">
                          <div className="flex flex-col items-end gap-0.5 text-xs tabular-nums">
                            <span className="text-[var(--text-2)]">
                              Заявок:{' '}
                              <strong className="font-mono-tech font-semibold text-[var(--text)]">
                                {linkedReqs.length}
                              </strong>
                              {linkedDrafts > 0 && (
                                <span className="ml-1 px-1.5 py-0.5 rounded-[4px] bg-[var(--amber-soft)] text-[var(--amber-text)] font-mono-tech text-[11px] font-semibold">
                                  {linkedDrafts} черн.
                                </span>
                              )}
                            </span>
                            <span className="text-[var(--text-2)]">
                              Расчётов:{' '}
                              <strong className="font-mono-tech font-semibold text-[var(--text)]">
                                {linkedCalcs.length}
                              </strong>
                              {staleCalcs > 0 && (
                                <span className="ml-1 inline-flex items-center gap-1 text-[var(--amber-text)] text-[11px] font-medium">
                                  <span
                                    className="w-1.5 h-1.5 rounded-full bg-[var(--amber)]"
                                    aria-hidden="true"
                                  />
                                  устарело: {staleCalcs}
                                </span>
                              )}
                            </span>
                          </div>
                        </td>

                        <td className="px-3 py-2.5 text-right whitespace-nowrap">
                          <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                            {onSelectActiveProject && (
                              <button
                                type="button"
                                onClick={() => onSelectActiveProject(proj.id)}
                                className={`h-7 px-2.5 text-xs font-medium rounded-[6px] border transition-colors whitespace-nowrap cursor-pointer inline-flex items-center gap-1 ${
                                  isCurrent
                                    ? 'bg-[var(--accent)] border-[var(--accent)] text-[var(--accent-on)]'
                                    : 'bg-[var(--surface)] border-[var(--line-2)] text-[var(--text)] hover:bg-[var(--hover)]'
                                }`}
                              >
                                {isCurrent && <Check className="w-3 h-3" aria-hidden="true" />}
                                <span>{isCurrent ? 'Текущий' : 'Выбрать'}</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => onOpenProjectSettings(proj.id, 'general')}
                              className="h-7 px-2 text-xs font-medium text-[var(--text)] bg-[var(--surface)] hover:bg-[var(--hover)] border border-[var(--line-2)] rounded-[6px] transition-colors whitespace-nowrap cursor-pointer inline-flex items-center gap-1"
                              title="Настройки проекта"
                            >
                              <Settings2 className="w-3.5 h-3.5 text-[var(--text-3)]" aria-hidden="true" />
                              <span>Настройки</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => onOpenProjectSettings(proj.id, 'systems')}
                              className="h-7 px-2 text-xs font-medium text-[var(--text)] bg-[var(--surface)] hover:bg-[var(--hover)] border border-[var(--line-2)] rounded-[6px] transition-colors whitespace-nowrap cursor-pointer inline-flex items-center gap-1"
                              title="Исходные данные и системы"
                            >
                              <Layers className="w-3.5 h-3.5 text-[var(--text-3)]" aria-hidden="true" />
                              <span>Системы</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => onOpenProjectRequests(proj.id)}
                              className="h-7 px-2 text-xs font-medium text-[var(--accent-text)] bg-[var(--accent-soft)] hover:bg-[var(--sel)] rounded-[6px] transition-colors whitespace-nowrap cursor-pointer inline-flex items-center gap-1"
                            >
                              <span>Заявки</span>
                              <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                            </button>
                            {canCreate && !proj.archived && (
                              <button
                                type="button"
                                onClick={() => onCreateDraftForProject(proj.id)}
                                className="h-7 px-2 text-xs font-medium text-[var(--text)] bg-[var(--side)] hover:bg-[var(--hover)] border border-[var(--line-2)] rounded-[6px] transition-colors whitespace-nowrap cursor-pointer inline-flex items-center gap-1"
                              >
                                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>Черновик</span>
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Адаптивные карточки для планшета и мобильного (DESIGN.md: 720px / 400px) */}
          <div className="lg:hidden space-y-3">
            {visibleProjects.map((proj) => {
              const linkedReqs = requests.filter((r) => r.projectId === proj.id);
              const linkedDrafts = linkedReqs.filter((r) => r.status === 'draft').length;
              const linkedCalcs = calculations.filter((c) => c.projectId === proj.id);
              const staleCalcs = linkedCalcs.filter((c) => c.stale).length;
              const projSystems = systems.filter((s) => s.projectId === proj.id);
              const isCurrent = activeProjectId === proj.id;

              return (
                <article
                  key={proj.id}
                  className={`bg-[var(--surface)] border rounded-[8px] p-4 space-y-3 transition-colors ${
                    isCurrent ? 'border-[var(--accent)]' : 'border-[var(--line)]'
                  } ${proj.archived ? 'opacity-75' : ''}`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[var(--text-2)]">
                        <span
                          className="w-2 h-2 rounded-[2px] rotate-45 shrink-0"
                          style={{ backgroundColor: proj.color || 'var(--accent)' }}
                          aria-hidden="true"
                        />
                        <span className="px-1.5 py-0.5 rounded-[4px] bg-[var(--side)] border border-[var(--line)] font-mono-tech text-[11px] font-semibold text-[var(--text)]">
                          {proj.stage}
                        </span>
                        {proj.archived && (
                          <span className="px-1.5 py-0.5 rounded-[4px] bg-[var(--amber-soft)] text-[var(--amber-text)] text-[11px] font-semibold">
                            В архиве
                          </span>
                        )}
                        {proj.code && (
                          <span className="font-mono-tech text-[11px] text-[var(--text-3)]">
                            {proj.code}
                          </span>
                        )}
                        <span className="inline-flex items-center gap-1">
                          <MapPin className="w-3 h-3 text-[var(--text-3)]" aria-hidden="true" />
                          {proj.city}
                        </span>
                        <span className="inline-flex items-center gap-1 font-mono-tech tabular-nums">
                          <ThermometerSnowflake className="w-3 h-3 text-[var(--text-3)]" aria-hidden="true" />
                          {proj.winterDesignTempC} °C
                        </span>
                        <span className="inline-flex items-center gap-1 font-mono-tech tabular-nums">
                          <Calendar className="w-3 h-3 text-[var(--text-3)]" aria-hidden="true" />
                          до {formatShortDateRu(proj.deadline)}
                        </span>
                      </div>

                      <h4 className="text-[15px] leading-5 font-semibold text-[var(--text)] mt-1.5">
                        {proj.name}
                      </h4>
                    </div>

                    {onSelectActiveProject && (
                      <button
                        type="button"
                        onClick={() => onSelectActiveProject(proj.id)}
                        className={`h-7 px-2.5 text-xs font-medium rounded-[6px] border transition-colors whitespace-nowrap cursor-pointer inline-flex items-center gap-1 ${
                          isCurrent
                            ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent-text)]'
                            : 'bg-[var(--surface)] border-[var(--line-2)] text-[var(--text-2)] hover:text-[var(--text)] hover:bg-[var(--hover)]'
                        }`}
                      >
                        {isCurrent && <Check className="w-3 h-3" aria-hidden="true" />}
                        <span>{isCurrent ? 'Текущий проект' : 'Сделать текущим'}</span>
                      </button>
                    )}
                  </div>

                  {proj.description && (
                    <p className="text-xs text-[var(--text-2)] leading-relaxed">{proj.description}</p>
                  )}

                  {/* Системы проекта */}
                  <div className="text-xs text-[var(--text-2)] flex flex-wrap items-center gap-x-3 gap-y-1 pt-2 border-t border-[var(--line)]">
                    <span>
                      Системы ({projSystems.length || proj.systemsSummary.length}):{' '}
                      <strong className="font-medium text-[var(--text)]">
                        {projSystems.length > 0
                          ? projSystems
                              .map((s) =>
                                s.airflowM3h
                                  ? `${s.tag} (${s.airflowM3h.value.toLocaleString('ru-RU')} ${s.airflowM3h.unit})`
                                  : s.tag,
                              )
                              .join(', ')
                          : proj.systemsSummary.join(', ')}
                      </strong>
                    </span>
                  </div>

                  {/* Показатели и кнопки действий */}
                  <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[var(--line)]">
                    <div className="text-xs text-[var(--text-2)] flex flex-wrap items-center gap-x-3 gap-y-1 tabular-nums">
                      <span>
                        Заявок: <strong className="font-mono-tech text-[var(--text)]">{linkedReqs.length}</strong>
                      </span>
                      {linkedDrafts > 0 && (
                        <span className="px-1.5 py-0.5 rounded-[4px] bg-[var(--amber-soft)] text-[var(--amber-text)] text-[11px] font-semibold">
                          Черновиков: {linkedDrafts}
                        </span>
                      )}
                      <span>
                        Расчётов: <strong className="font-mono-tech text-[var(--text)]">{linkedCalcs.length}</strong>
                      </span>
                      {staleCalcs > 0 && (
                        <span className="inline-flex items-center gap-1 text-[var(--amber-text)] font-medium">
                          <span className="w-1.5 h-1.5 rounded-full bg-[var(--amber)]" aria-hidden="true" />
                          устарело: {staleCalcs}
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => onOpenProjectSettings(proj.id, 'general')}
                        className="inline-flex items-center gap-1 h-7 px-2.5 text-xs font-medium text-[var(--text)] bg-[var(--side)] hover:bg-[var(--hover)] border border-[var(--line-2)] rounded-[6px] transition-colors whitespace-nowrap cursor-pointer"
                      >
                        <Settings2 className="w-3.5 h-3.5 text-[var(--text-3)]" aria-hidden="true" />
                        <span>Настройки</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onOpenProjectSettings(proj.id, 'systems')}
                        className="inline-flex items-center gap-1 h-7 px-2.5 text-xs font-medium text-[var(--text)] bg-[var(--side)] hover:bg-[var(--hover)] border border-[var(--line-2)] rounded-[6px] transition-colors whitespace-nowrap cursor-pointer"
                      >
                        <Layers className="w-3.5 h-3.5 text-[var(--text-3)]" aria-hidden="true" />
                        <span>Исходные данные и системы</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onOpenProjectRequests(proj.id)}
                        className="inline-flex items-center gap-1 h-7 px-2.5 text-xs font-medium text-[var(--accent-text)] bg-[var(--accent-soft)] hover:bg-[var(--sel)] rounded-[6px] transition-colors whitespace-nowrap cursor-pointer"
                      >
                        <span>Заявки проекта</span>
                        <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                      {canCreate && !proj.archived && (
                        <button
                          type="button"
                          onClick={() => onCreateDraftForProject(proj.id)}
                          className="inline-flex items-center gap-1 h-7 px-2.5 text-xs font-medium text-[var(--text)] bg-[var(--side)] hover:bg-[var(--hover)] border border-[var(--line-2)] rounded-[6px] transition-colors whitespace-nowrap cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Черновик</span>
                        </button>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
};
