import { REQUEST_EXTERNAL_LABELS } from '@veza/core';
import { resolveCoreStatus, type ExtendedSelectionRequest } from '../sections/DesignerRequestFlow';
import React from 'react';
import {
  ArrowRight,
  Calculator,
  CircleDashed,
  FilePenLine,
  FolderKanban,
  Plus,
  Settings2,
  SlidersHorizontal,
} from 'lucide-react';
import type {
  CalcProgram,
  EquipmentCategory,
  HvacProject,
  SavedCalculation,
  SelectionRequest,
  WorkspaceSection,
} from '../../types/hvac';

export type DropdownSectionId = 'projects' | 'calculations' | 'selection' | 'requests';

interface SectionDropdownMenuProps {
  section: DropdownSectionId;
  currentProject: HvacProject | null;
  projects: HvacProject[];
  requests: SelectionRequest[];
  calculations: SavedCalculation[];
  canCreateProject: boolean;
  canWrite: boolean;
  onClose: () => void;
  onOpenSection: (section: WorkspaceSection, options?: { beside?: boolean; projectId?: string | null }) => void;
  onSelectProject: (projectId: string | null) => void;
  onOpenNewProjectWizard: () => void;
  onCreateDraft: () => void;
  onOpenRequest: (requestId: string, projectId: string, beside?: boolean) => void;
  onOpenSelectionCategory: (category: EquipmentCategory | 'all', beside?: boolean) => void;
  onOpenCalcProgram?: (program: CalcProgram) => void;
}

export const SectionDropdownMenu: React.FC<SectionDropdownMenuProps> = ({
  section,
  currentProject,
  projects,
  requests,
  calculations,
  canCreateProject,
  canWrite,
  onClose,
  onOpenSection,
  onSelectProject,
  onOpenNewProjectWizard,
  onCreateDraft,
  onOpenRequest,
  onOpenSelectionCategory,
  onOpenCalcProgram,
}) => {
  const projectLabel = currentProject
    ? currentProject.shortName || currentProject.name
    : 'Без проекта';

  const currentProjectCalcs = currentProject
    ? calculations.filter((c) => c.projectId === currentProject.id)
    : calculations;

  const currentProjectRequests = currentProject
    ? requests.filter((r) => r.projectId === currentProject.id)
    : requests;

  return (
    <div
      role="menu"
      aria-label={`Панель раздела ${section}`}
      className="absolute left-0 top-[calc(100%+6px)] w-80 max-w-[calc(100vw-24px)] bg-[var(--surface)] border border-[var(--line-2)] rounded-xl overflow-hidden z-50"
      style={{ boxShadow: 'var(--shadow-pop)' }}
    >
      {/* Header showing bound project context */}
      <div className="px-3.5 py-2 bg-[var(--side)] border-b border-[var(--line)] flex items-center justify-between gap-2 text-[11px] text-[var(--text-3)]">
        <span className="truncate">Контекст: {projectLabel}</span>
        <span className="whitespace-nowrap shrink-0">Shift+клик — рядом</span>
      </div>

      {section === 'projects' && (
        <div className="p-2 space-y-1">
          {projects.slice(0, 5).map((p) => {
            const isCurrent = p.id === currentProject?.id;
            return (
              <button
                key={p.id}
                type="button"
                role="menuitem"
                onClick={() => {
                  onClose();
                  onSelectProject(p.id);
                  onOpenSection('summary', { projectId: p.id });
                }}
                className={`w-full px-2.5 py-2 rounded-lg text-left flex items-center justify-between gap-2 text-xs transition-colors cursor-pointer ${
                  isCurrent
                    ? 'bg-[var(--sel)] text-[var(--text)] font-semibold'
                    : 'text-[var(--text)] hover:bg-[var(--hover)]'
                }`}
              >
                <span className="inline-flex items-center gap-2 min-w-0">
                  <span
                    className="w-2 h-2 rounded-[2px] rotate-45 shrink-0"
                    style={{ backgroundColor: p.color ?? 'var(--accent)' }}
                    aria-hidden="true"
                  />
                  <span className="truncate">{p.shortName || p.name}</span>
                </span>
                <span className="text-[11px] text-[var(--text-3)] whitespace-nowrap shrink-0">
                  {p.stage}
                </span>
              </button>
            );
          })}
          {currentProject && (
            <div className="pt-1 mt-1 border-t border-[var(--line)]">
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onClose();
                  onOpenSection('project_settings', { projectId: currentProject.id });
                }}
                className="w-full px-2.5 py-1.5 rounded-lg text-left hover:bg-[var(--hover)] text-xs text-[var(--text-2)] hover:text-[var(--text)] flex items-center gap-2 cursor-pointer"
              >
                <Settings2 className="w-3.5 h-3.5 text-[var(--text-3)]" aria-hidden="true" />
                <span className="truncate">
                  Настройки, помещения и системы · {currentProject.shortName || currentProject.name}
                </span>
              </button>
            </div>
          )}
          <div className="pt-1.5 mt-1 border-t border-[var(--line)] flex items-center justify-between gap-1 px-1">
            {canCreateProject ? (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onClose();
                  onOpenNewProjectWizard();
                }}
                className="inline-flex items-center gap-1 px-2 py-1.5 text-xs font-semibold text-[var(--accent)] hover:bg-[var(--accent-soft)] rounded-md cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Новый проект</span>
              </button>
            ) : (
              <span />
            )}
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onClose();
                onOpenSection('projects');
              }}
              className="inline-flex items-center gap-1 px-2 py-1.5 text-xs font-medium text-[var(--text-2)] hover:text-[var(--text)] hover:bg-[var(--hover)] rounded-md cursor-pointer"
            >
              <span>Все проекты</span>
              <ArrowRight className="w-3 h-3" aria-hidden="true" />
            </button>
          </div>
        </div>
      )}

      {section === 'calculations' && (
        <div className="p-2 space-y-1">
          <p className="px-2.5 py-1 text-[11px] font-medium text-[var(--text-3)]">
            Программы расчёта ОВиК
          </p>
          {(
            [
              { id: 'airExchange', label: 'Воздухообмен помещений', hint: 'Люди, тепло, влага, кратность · до 5 м³/ч' },
              { id: 'id', label: 'i-d диаграмма влажного воздуха', hint: 'Молье, Магнус, нагрев, осушение, конденсат' },
              { id: 'heatCool', label: 'Нагрев и охлаждение воздуха', hint: 'Мощность Q по ρ(t), вода, гликоль, DX' },
              { id: 'aero', label: 'Аэродинамика сети', hint: 'Альтшуль λ, Σζ·Pд, участки и невязки' },
            ] as { id: CalcProgram; label: string; hint: string }[]
          ).map((prog) => (
            <button
              key={prog.id}
              type="button"
              role="menuitem"
              onClick={() => {
                onClose();
                if (onOpenCalcProgram) {
                  onOpenCalcProgram(prog.id);
                } else {
                  onOpenSection('calculations');
                }
              }}
              className="w-full px-2.5 py-2 rounded-lg text-left hover:bg-[var(--hover)] flex items-start gap-2 transition-colors cursor-pointer"
            >
              <Calculator className="w-3.5 h-3.5 text-[var(--accent)] shrink-0 mt-0.5" aria-hidden="true" />
              <div className="min-w-0">
                <p className="text-xs font-medium text-[var(--text)] truncate">{prog.label}</p>
                <p className="text-[11px] text-[var(--text-3)] truncate">{prog.hint}</p>
              </div>
            </button>
          ))}

          {currentProjectCalcs.length > 0 && (
            <div className="pt-1.5 mt-1 border-t border-[var(--line)]">
              <p className="px-2.5 py-1 text-[11px] font-medium text-[var(--text-3)]">
                Сохранённые ({currentProjectCalcs.length})
              </p>
              {currentProjectCalcs.slice(0, 3).map((c) => (
                <button
                  key={c.id}
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    onClose();
                    onOpenSection('calculations', { projectId: c.projectId });
                  }}
                  className="w-full px-2.5 py-1.5 rounded-lg text-left hover:bg-[var(--hover)] text-xs text-[var(--text-2)] hover:text-[var(--text)] truncate cursor-pointer"
                >
                  {c.title}
                </button>
              ))}
            </div>
          )}

          <div className="pt-1.5 mt-1 border-t border-[var(--line)]">
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onClose();
                onSelectProject(null);
                onOpenSection('calculations', { projectId: null });
              }}
              className="w-full px-2.5 py-1.5 rounded-lg text-left hover:bg-[var(--hover)] text-xs text-[var(--text-2)] flex items-center gap-2 cursor-pointer"
            >
              <CircleDashed className="w-3.5 h-3.5 text-[var(--text-3)]" aria-hidden="true" />
              <span>Новый быстрый расчёт (без проекта)</span>
            </button>
          </div>
        </div>
      )}

      {section === 'selection' && (
        <div className="p-2 space-y-1">
          <p className="px-2.5 py-1 text-[11px] font-medium text-[var(--text-3)]">
            Линейки оборудования ВЕЗА
          </p>
          {(
            [
              { id: 'all', label: 'Весь каталог ВЕЗА', hint: 'Подбор по расходу и напору' },
              { id: 'ahu', label: 'ВЕРОСА · Центральные кондиционеры', hint: 'Приточные и ПВУ с рекуперацией' },
              { id: 'fan', label: 'ВРАН / КРОС · Вентиляторы', hint: 'Общеобменные и противодымные ДУ' },
              { id: 'valve', label: 'КПУ / КПД · Клапаны', hint: 'Противопожарные и воздушные' },
              { id: 'heater', label: 'AeroBlast · Тепловые завесы', hint: 'Водяные и электрические' },
            ] as { id: EquipmentCategory | 'all'; label: string; hint: string }[]
          ).map((cat) => (
            <button
              key={cat.id}
              type="button"
              role="menuitem"
              onClick={() => {
                onClose();
                onOpenSelectionCategory(cat.id, false);
              }}
              className="w-full px-2.5 py-2 rounded-lg text-left hover:bg-[var(--hover)] flex items-start gap-2 transition-colors cursor-pointer"
            >
              <SlidersHorizontal className="w-3.5 h-3.5 text-[var(--accent)] shrink-0 mt-0.5" aria-hidden="true" />
              <div className="min-w-0">
                <p className="text-xs font-medium text-[var(--text)] truncate">{cat.label}</p>
                <p className="text-[11px] text-[var(--text-3)] truncate">{cat.hint}</p>
              </div>
            </button>
          ))}
        </div>
      )}

      {section === 'requests' && (
        <div className="p-2 space-y-1">
          {canWrite && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onClose();
                onCreateDraft();
              }}
              className="w-full px-2.5 py-2 rounded-lg text-left bg-[var(--accent-soft)] hover:bg-[var(--sel)] text-xs font-semibold text-[var(--accent)] flex items-center gap-2 transition-colors cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              <span className="truncate">
                Новый черновик {currentProject ? `в «${projectLabel}»` : ''}
              </span>
            </button>
          )}

          {currentProjectRequests.length === 0 ? (
            <p className="px-2.5 py-3 text-xs text-[var(--text-3)] text-center">
              В этом проекте заявок пока нет.
            </p>
          ) : (
            <div className="space-y-0.5 pt-1">
              {currentProjectRequests.slice(0, 4).map((r) => (
                <button
                  key={r.id}
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    onClose();
                    onOpenRequest(r.id, r.projectId, false);
                  }}
                  className="w-full px-2.5 py-2 rounded-lg text-left hover:bg-[var(--hover)] flex items-start gap-2 transition-colors cursor-pointer"
                >
                  <FilePenLine className="w-3.5 h-3.5 text-[var(--text-3)] shrink-0 mt-0.5" aria-hidden="true" />
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-medium text-[var(--text)] truncate">
                      <span className="font-mono-tech text-[11px] text-[var(--text-3)] mr-1.5">
                        {r.code}
                      </span>
                      {r.title}
                    </p>
                    <p className="text-[11px] text-[var(--text-3)]">
                      {REQUEST_EXTERNAL_LABELS[resolveCoreStatus(r as ExtendedSelectionRequest)]}{' '}
                      · {r.items.length} поз.
                    </p>
                  </div>
                </button>
              ))}
            </div>
          )}

          <div className="pt-1.5 mt-1 border-t border-[var(--line)]">
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onClose();
                onOpenSection('requests');
              }}
              className="w-full px-2.5 py-1.5 rounded-lg text-left hover:bg-[var(--hover)] text-xs font-medium text-[var(--text-2)] flex items-center justify-between cursor-pointer"
            >
              <span className="inline-flex items-center gap-1.5">
                <FolderKanban className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Все заявки проекта</span>
              </span>
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
