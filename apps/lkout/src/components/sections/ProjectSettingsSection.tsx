import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  Bell,
  Building2,
  Calendar,
  Check,
  Download,
  FileText,
  Gauge,
  Headphones,
  Layers,
  Plus,
  RotateCcw,
  ShieldAlert,
  Sliders,
  ThermometerSnowflake,
  Trash2,
  Users,
  Wind,
  X,
} from 'lucide-react';
import type {
  BuildingType,
  HvacProject,
  HvacSystem,
  Organization,
  ProjectSettings,
  Room,
  SavedCalculation,
  UserProfile,
} from '../../types/hvac';
import {
  BUILDING_TYPES,
  calculateBarometricPressureKPa,
  findSp131City,
  PROJECT_COLOR_SWATCHES,
  SP131_CITIES,
} from '../../data/sp131Climate';
import {
  detectAffectedCalculations,
  resolveProjectSettings,
  type CalcImpactGroup,
} from '../../utils/projectData';
import { formatShortDateRu } from '../../utils/timeFormat';
import { serializeProjectToJson } from '../../utils/projectJsonImport';
import { ProjectRoomsTable, ProjectSystemsTable } from './ProjectTablesEditor';
import { useWorkspaceDirty } from '../cabinet/workspace/WorkspacePaneContext';
import { stableSerialize } from '../../utils/dirtyCompare';
import { ModalRoot } from '../ModalRoot';

export type ProjectSettingsGroupId =
  | 'general'
  | 'milestones'
  | 'climate'
  | 'indoor'
  | 'rules'
  | 'rooms'
  | 'systems'
  | 'team'
  | 'documents'
  | 'veza'
  | 'notifications'
  | 'danger';

interface ProjectSettingsSectionProps {
  project: HvacProject | null;
  rooms: Room[];
  systems: HvacSystem[];
  calculations: SavedCalculation[];
  users: UserProfile[];
  organizations: Organization[];
  currentUser: UserProfile;
  canEdit: boolean;
  canArchive: boolean;
  canDelete: boolean;
  initialGroup?: ProjectSettingsGroupId;
  onSaveProject: (
    projectId: string,
    patch: Partial<Omit<HvacProject, 'id'>>,
    options?: { impactGroup?: CalcImpactGroup; staleReason?: string },
  ) => Promise<void> | void;
  onSaveRooms: (projectId: string, rooms: Room[], staleReason: string) => Promise<void> | void;
  onSaveSystems: (
    projectId: string,
    systems: HvacSystem[],
    staleReason: string,
  ) => Promise<void> | void;
  onArchiveProject: (projectId: string, archived: boolean) => Promise<void> | void;
  onTransferProject: (projectId: string, targetOrgId: string) => Promise<void> | void;
  onDeleteProject: (projectId: string) => Promise<void> | void;
  onOpenInvites: () => void;
}

const GROUPS: {
  id: ProjectSettingsGroupId;
  label: string;
  icon: React.ComponentType<{ className?: string; 'aria-hidden'?: boolean | 'true' | 'false' }>;
  danger?: boolean;
}[] = [
  { id: 'general', label: 'Основное', icon: Building2 },
  { id: 'milestones', label: 'Сроки', icon: Calendar },
  { id: 'climate', label: 'Климат (СП 131)', icon: ThermometerSnowflake },
  { id: 'indoor', label: 'Внутренние параметры', icon: Gauge },
  { id: 'rules', label: 'Правила проекта', icon: Sliders },
  { id: 'rooms', label: 'Помещения', icon: Layers },
  { id: 'systems', label: 'Системы', icon: Wind },
  { id: 'team', label: 'Команда и доступ', icon: Users },
  { id: 'documents', label: 'Документы', icon: FileText },
  { id: 'veza', label: 'Связь с ВЕЗА', icon: Headphones },
  { id: 'notifications', label: 'Уведомления', icon: Bell },
  { id: 'danger', label: 'Опасное', icon: ShieldAlert, danger: true },
];

interface PendingImpactConfirmation {
  affected: SavedCalculation[];
  reason: string;
  onConfirm: () => Promise<void> | void;
}

interface DangerConfirmationState {
  kind: 'archive' | 'restore' | 'transfer' | 'delete';
  targetOrgId?: string;
}

export const ProjectSettingsSection: React.FC<ProjectSettingsSectionProps> = ({
  project,
  rooms,
  systems,
  calculations,
  users,
  organizations,
  currentUser,
  canEdit,
  canArchive,
  canDelete,
  initialGroup = 'general',
  onSaveProject,
  onSaveRooms,
  onSaveSystems,
  onArchiveProject,
  onTransferProject,
  onDeleteProject,
  onOpenInvites,
}) => {
  const [activeGroup, setActiveGroup] = useState<ProjectSettingsGroupId>(initialGroup);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [errorNotice, setErrorNotice] = useState<string | null>(null);
  const [pendingImpact, setPendingImpact] = useState<PendingImpactConfirmation | null>(null);
  const [dangerModal, setDangerModal] = useState<DangerConfirmationState | null>(null);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [transferOrgId, setTransferOrgId] = useState('');

  // Editable local draft mirrors project + settings
  const [draftProject, setDraftProject] = useState<HvacProject | null>(project);
  const [draftSettings, setDraftSettings] = useState<ProjectSettings | null>(
    project ? resolveProjectSettings(project) : null,
  );
  const [dirtyGroup, setDirtyGroup] = useState<ProjectSettingsGroupId | null>(null);
  const baseSettings = useMemo(() => (project ? resolveProjectSettings(project) : null), [project]);

  const hasUnsavedProjectSettings = useMemo(() => {
    if (!canEdit || !project || !draftProject || !baseSettings || !draftSettings) return false;
    return (
      stableSerialize(draftProject) !== stableSerialize(project) ||
      stableSerialize(draftSettings) !== stableSerialize(baseSettings)
    );
  }, [canEdit, project, draftProject, baseSettings, draftSettings]);

  useEffect(() => {
    if (!hasUnsavedProjectSettings && dirtyGroup !== null) setDirtyGroup(null);
  }, [hasUnsavedProjectSettings, dirtyGroup]);

  useEffect(() => {
    setActiveGroup(initialGroup);
  }, [initialGroup]);

  const lastSyncedProjectIdRef = useRef<string | null>(project?.id ?? null);
  const isDirtyRef = useRef<boolean>(false);
  isDirtyRef.current = hasUnsavedProjectSettings || dirtyGroup !== null;

  useEffect(() => {
    const nextProjectId = project?.id ?? null;
    const projectChanged = nextProjectId !== lastSyncedProjectIdRef.current;
    if (!projectChanged && isDirtyRef.current) return;
    lastSyncedProjectIdRef.current = nextProjectId;
    setDraftProject(project);
    setDraftSettings(project ? resolveProjectSettings(project) : null);
    setDirtyGroup(null);
  }, [project]);

  useWorkspaceDirty(hasUnsavedProjectSettings, {
    key: 'settings',
    label: `Настройки проекта «${project?.shortName || project?.name || 'проект'}»`,
    save: () => {
      if (!draftProject || !draftSettings) return false;
      const { id: pid, ...rest } = draftProject;
      const p = onSaveProject(pid, {
        ...rest,
        winterDesignTempC: draftSettings.climate.winterC,
        settings: draftSettings,
      });
      return Promise.resolve(p).then(() => { setDirtyGroup(null); return true; });
    },
  });

  const projectCalcs = useMemo(
    () => (project ? calculations.filter((c) => c.projectId === project.id) : []),
    [calculations, project],
  );

  const projectRooms = useMemo(
    () => (project ? rooms.filter((r) => r.projectId === project.id) : []),
    [rooms, project],
  );

  const projectSystems = useMemo(
    () => (project ? systems.filter((s) => s.projectId === project.id) : []),
    [systems, project],
  );

  const sp131Baseline = useMemo(
    () => findSp131City(draftProject?.city ?? '') ?? SP131_CITIES[0],
    [draftProject?.city],
  );

  const noticeTimerRef = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current);
    },
    [],
  );

  const showSaved = (text: string) => {
    if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current);
    setErrorNotice(null);
    setSavedNotice(text);
    noticeTimerRef.current = window.setTimeout(() => {
      noticeTimerRef.current = null;
      setSavedNotice((cur) => (cur === text ? null : cur));
    }, 2800);
  };

  const showError = (text: string) => {
    if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current);
    setSavedNotice(null);
    setErrorNotice(text);
    noticeTimerRef.current = window.setTimeout(() => {
      noticeTimerRef.current = null;
      setErrorNotice((cur) => (cur === text ? null : cur));
    }, 5000);
  };

  if (!project || !draftProject || !draftSettings) {
    return (
      <div className="p-6 rounded-md border border-[var(--line)] bg-[var(--side)] text-center text-[13px] text-[var(--text-2)]">
        Выберите проект в верхнем меню, чтобы открыть его настройки, климатологию, помещения и системы.
      </div>
    );
  }

  const runWithImpactCheck = (
    impactGroup: CalcImpactGroup | undefined,
    reason: string,
    execute: () => Promise<void> | void,
  ) => {
    if (!impactGroup) {
      void execute();
      return;
    }
    const affected = detectAffectedCalculations(projectCalcs, impactGroup);
    if (affected.length === 0) {
      void execute();
      return;
    }
    setPendingImpact({
      affected,
      reason,
      onConfirm: execute,
    });
  };

  const commitProjectAndSettings = (
    impactGroup?: CalcImpactGroup,
    reason?: string,
    overrideProject?: HvacProject,
    overrideSettings?: ProjectSettings,
  ) => {
    const p = overrideProject ?? draftProject;
    const s = overrideSettings ?? draftSettings;
    const staleReason = reason ?? 'Обновлены параметры проекта';

    runWithImpactCheck(impactGroup, staleReason, async () => {
      try {
        await onSaveProject(
          project.id,
          {
            name: p.name,
            shortName: p.shortName,
            code: p.code,
            city: p.city,
            address: p.address,
            buildingType: p.buildingType,
            floors: p.floors,
            stage: p.stage,
            customer: p.customer,
            generalDesigner: p.generalDesigner,
            gip: p.gip,
            color: p.color,
            deadline: s.milestones[0]?.date ?? p.deadline,
            winterDesignTempC: s.climate.winterC,
            invitedUserIds: p.invitedUserIds,
            description: p.description,
            settings: s,
          },
          impactGroup ? { impactGroup, staleReason } : undefined,
        );
        setDirtyGroup(null);
        showSaved('Настройки сохранены');
      } catch (err) {
        showError(err instanceof Error ? err.message : 'Не удалось сохранить настройки проекта');
      }
    });
  };

  const updateClimateField = (
    fieldKey: string,
    updater: (c: ProjectSettings['climate']) => ProjectSettings['climate'],
  ) => {
    setDraftSettings((prev) => {
      if (!prev) return prev;
      const nextClimate = updater(prev.climate);
      const manualSet = new Set(nextClimate.manualFields ?? []);
      manualSet.add(fieldKey);
      const manualFields = Array.from(manualSet);
      return {
        ...prev,
        climate: {
          ...nextClimate,
          source: manualFields.length > 0 ? 'вручную' : 'СП 131',
          manualFields,
        },
      };
    });
    setDirtyGroup('climate');
  };

  const resetClimateFieldToSp = (fieldKey: string) => {
    const base = sp131Baseline;
    setDraftSettings((prev) => {
      if (!prev) return prev;
      const nextClimate = { ...prev.climate };
      if (fieldKey === 'winterC') nextClimate.winterC = base.winterC;
      if (fieldKey === 'summerA') nextClimate.summerA = { ...base.summerA };
      if (fieldKey === 'summerB') nextClimate.summerB = { ...base.summerB };
      if (fieldKey === 'humidityPct') nextClimate.humidityPct = base.humidityPct;
      if (fieldKey === 'windSpeedMs') nextClimate.windSpeedMs = base.windSpeedMs;
      if (fieldKey === 'altitudeM') {
        nextClimate.altitudeM = base.altitudeM;
        nextClimate.pressureKPa = calculateBarometricPressureKPa(base.altitudeM);
      }
      const manualFields = (nextClimate.manualFields ?? []).filter((k) => k !== fieldKey);
      nextClimate.manualFields = manualFields;
      nextClimate.source = manualFields.length > 0 ? 'вручную' : 'СП 131';
      return { ...prev, climate: nextClimate };
    });
    setDirtyGroup('climate');
  };

  const resetAllClimateToSp = (cityName: string) => {
    const base = findSp131City(cityName) ?? SP131_CITIES[0];
    setDraftProject((prev) => (prev ? { ...prev, city: base.city } : prev));
    setDraftSettings((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        climate: {
          winterC: base.winterC,
          summerA: { ...base.summerA },
          summerB: { ...base.summerB },
          humidityPct: base.humidityPct,
          windSpeedMs: base.windSpeedMs,
          altitudeM: base.altitudeM,
          pressureKPa: calculateBarometricPressureKPa(base.altitudeM),
          source: 'СП 131',
          manualFields: [],
        },
      };
    });
    setDirtyGroup('climate');
  };

  const manualClimateFields = new Set(draftSettings.climate.manualFields ?? []);
  const otherOrgs = organizations.filter((o) => !o.isVeza && o.id !== project.orgId);

  const isProjectArchived = Boolean(draftProject.archived);

  const handleToggleHeaderArchive = async () => {
    const prevArchived = Boolean(draftProject.archived);
    const nextArchived = !prevArchived;
    setDraftProject((prev) => (prev ? { ...prev, archived: nextArchived } : prev));
    try {
      await onArchiveProject(project.id, nextArchived);
      showSaved(nextArchived ? 'Проект перемещён в архив' : 'Проект восстановлен из архива');
    } catch (err) {
      setDraftProject((prev) => (prev ? { ...prev, archived: prevArchived } : prev));
      showError(err instanceof Error ? err.message : 'Не удалось изменить статус архива');
    }
  };

  const handleExportProjectJson = () => {
    const jsonText = serializeProjectToJson(
      { ...draftProject, settings: draftSettings },
      projectRooms,
      projectSystems,
    );
    const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const safeCode = (draftProject.code || draftProject.shortName || draftProject.id)
      .toLowerCase()
      .replace(/[^a-zа-яё0-9_-]+/gi, '-');
    a.download = `veza-project-${safeCode}.json`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    showSaved('Экспорт проекта сохранён в JSON');
  };

  return (
    <div className="@container space-y-4">
      {/* Top project header strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[var(--line)]">
        <div className="flex items-center gap-2.5 min-w-0">
          <span
            className="w-3 h-3 rounded-[3px] rotate-45 shrink-0"
            style={{ backgroundColor: draftProject.color ?? 'var(--accent)' }}
            aria-hidden="true"
          />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-[15px] leading-[20px] font-semibold text-[var(--text)] truncate">
                Настройки проекта · {draftProject.shortName || draftProject.name}
              </h3>
              {isProjectArchived && (
                <span
                  data-testid="project-archived-badge"
                  className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-sm bg-[var(--amber-soft)] text-[var(--amber-text)] text-[11px] font-semibold"
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-[var(--amber)]" aria-hidden="true" />
                  В архиве
                </span>
              )}
            </div>
            <p className="text-[12px] leading-[16px] text-[var(--text-2)] truncate mt-0.5">
              <span className="font-mono-tech tabular-nums">{draftProject.code || 'Без шифра'}</span>
              {' · '}
              {draftProject.city}
              {' · '}
              {draftProject.stage}
              {isProjectArchived ? ' · В архиве' : ''}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {errorNotice && (
            <span
              role="alert"
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-sm bg-[var(--rose-soft)] border border-[var(--rose)]/25 text-[12px] font-medium text-[var(--rose-text)]"
            >
              {errorNotice}
            </span>
          )}
          {savedNotice && (
            <span
              role="status"
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-sm bg-[var(--green-soft)] text-[12px] font-medium text-[var(--green-text)]"
            >
              <Check className="w-3.5 h-3.5" aria-hidden="true" />
              {savedNotice}
            </span>
          )}
          <button
            type="button"
            data-testid="project-settings-export-json-btn"
            onClick={handleExportProjectJson}
            className="inline-flex items-center gap-1.5 h-8 px-3 text-[12px] font-medium rounded border bg-[var(--surface)] border-[var(--line-2)] text-[var(--text-2)] hover:text-[var(--text)] hover:bg-[var(--hover)] transition-colors cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Экспорт JSON</span>
          </button>
          {canArchive && (
            <button
              type="button"
              data-testid="project-settings-archive-btn"
              onClick={() => {
                void handleToggleHeaderArchive();
              }}
              className={`inline-flex items-center gap-1.5 h-8 px-3 text-[12px] font-medium rounded border transition-colors cursor-pointer ${
                isProjectArchived
                  ? 'bg-[var(--amber-soft)] border-[var(--amber)]/40 text-[var(--amber-text)] hover:bg-[var(--amber-soft)]/80'
                  : 'bg-[var(--surface)] border-[var(--line-2)] text-[var(--text-2)] hover:text-[var(--text)] hover:bg-[var(--hover)]'
              }`}
            >
              {isProjectArchived ? (
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              ) : (
                <Archive className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              <span>{isProjectArchived ? 'Восстановить' : 'Архивировать'}</span>
            </button>
          )}
          {!canEdit && (
            <span className="text-[11px] font-medium text-[var(--text-3)]">
              Только чтение для текущей роли
            </span>
          )}
        </div>
      </div>

      {/* Compact project KPI summary strip */}
      <div className="grid grid-cols-2 @[680px]:grid-cols-4 gap-2">
        <button
          type="button"
          onClick={() => setActiveGroup('climate')}
          className={`text-left rounded-md border p-3 transition-colors cursor-pointer ${
            activeGroup === 'climate'
              ? 'border-[var(--accent)] bg-[var(--accent-soft)]/45'
              : 'border-[var(--line)] bg-[var(--surface)] hover:bg-[var(--hover)]'
          }`}
        >
          <div className="flex items-center justify-between gap-1.5">
            <span className="text-[12px] font-medium text-[var(--text-2)] truncate">
              Климат (СП 131)
            </span>
            <span
              className={`px-1.5 py-0.5 rounded-sm text-[11px] font-semibold shrink-0 ${
                manualClimateFields.size > 0
                  ? 'bg-[var(--amber-soft)] text-[var(--amber-text)]'
                  : 'bg-[var(--green-soft)] text-[var(--green-text)]'
              }`}
            >
              {manualClimateFields.size > 0 ? 'Вручную' : 'СП 131'}
            </span>
          </div>
          <div className="mt-1 font-mono-tech tabular-nums text-[14px] font-semibold text-[var(--text)] truncate">
            {draftSettings.climate.winterC} °C / +{draftSettings.climate.summerB.t} °C
          </div>
          <div className="mt-0.5 text-[11px] text-[var(--text-3)] truncate">
            {draftProject.city} · <span className="font-mono-tech tabular-nums">{draftSettings.climate.pressureKPa} кПа</span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setActiveGroup('rooms')}
          className={`text-left rounded-md border p-3 transition-colors cursor-pointer ${
            activeGroup === 'rooms'
              ? 'border-[var(--accent)] bg-[var(--accent-soft)]/45'
              : 'border-[var(--line)] bg-[var(--surface)] hover:bg-[var(--hover)]'
          }`}
        >
          <div className="text-[12px] font-medium text-[var(--text-2)] truncate">Помещения</div>
          <div className="mt-1 font-mono-tech tabular-nums text-[18px] leading-tight font-semibold text-[var(--text)]">
            {projectRooms.length}
          </div>
          <div className="mt-0.5 text-[11px] text-[var(--text-3)] truncate">
            В таблице объекта
          </div>
        </button>

        <button
          type="button"
          onClick={() => setActiveGroup('systems')}
          className={`text-left rounded-md border p-3 transition-colors cursor-pointer ${
            activeGroup === 'systems'
              ? 'border-[var(--accent)] bg-[var(--accent-soft)]/45'
              : 'border-[var(--line)] bg-[var(--surface)] hover:bg-[var(--hover)]'
          }`}
        >
          <div className="text-[12px] font-medium text-[var(--text-2)] truncate">Системы ОВиК</div>
          <div className="mt-1 font-mono-tech tabular-nums text-[18px] leading-tight font-semibold text-[var(--text)]">
            {projectSystems.length}
          </div>
          <div className="mt-0.5 text-[11px] text-[var(--text-3)] truncate">
            Приток, вытяжка, климат
          </div>
        </button>

        <div className="rounded-md border border-[var(--line)] bg-[var(--surface)] p-3">
          <div className="flex items-center justify-between gap-1.5">
            <span className="text-[12px] font-medium text-[var(--text-2)] truncate">Расчёты</span>
            {projectCalcs.some((c) => c.stale || c.state === 'stale') && (
              <span className="px-1.5 py-0.5 rounded-sm bg-[var(--amber-soft)] text-[var(--amber-text)] text-[11px] font-semibold font-mono-tech tabular-nums shrink-0">
                устар. {projectCalcs.filter((c) => c.stale || c.state === 'stale').length}
              </span>
            )}
          </div>
          <div className="mt-1 font-mono-tech tabular-nums text-[18px] leading-tight font-semibold text-[var(--accent-text)]">
            {projectCalcs.length}
          </div>
          <div className="mt-0.5 text-[11px] text-[var(--text-3)] truncate">
            {draftSettings.milestones.length > 0
              ? `Вех по графику: ${draftSettings.milestones.length}`
              : 'Связаны с параметрами'}
          </div>
        </div>
      </div>

      {isProjectArchived && (
        <div
          role="status"
          data-testid="project-archived-banner"
          className="px-3.5 py-2 rounded-md bg-[var(--amber-soft)] border border-[var(--amber)]/35 flex flex-wrap items-center justify-between gap-2 text-[12px] text-[var(--amber-text)]"
        >
          <span className="inline-flex items-center gap-2 font-medium">
            <Archive className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            Проект находится в архиве и скрыт из списка активных объектов.
          </span>
          {canArchive && (
            <button
              type="button"
              onClick={() => {
                void handleToggleHeaderArchive();
              }}
              className="text-xs font-semibold underline hover:opacity-80 cursor-pointer"
            >
              Вернуть в работу
            </button>
          )}
        </div>
      )}

      {/* Main layout: Left group nav + Right panel */}
      <div className="grid grid-cols-1 @[760px]:grid-cols-[210px_minmax(0,1fr)] gap-4 items-start">
        {/* Left Navigation */}
        <nav
          aria-label="Группы настроек проекта"
          className="flex @[760px]:flex-col gap-1 overflow-x-auto @[760px]:overflow-visible pb-1 @[760px]:pb-0 @[760px]:sticky @[760px]:top-2"
        >
          {GROUPS.map((g) => {
            const Icon = g.icon;
            const active = activeGroup === g.id;
            const badgeCount =
              g.id === 'rooms'
                ? projectRooms.length
                : g.id === 'systems'
                  ? projectSystems.length
                  : null;
            return (
              <button
                key={g.id}
                type="button"
                onClick={() => setActiveGroup(g.id)}
                className={`flex items-center justify-between gap-2 px-2.5 py-2 rounded text-[12px] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? g.danger
                      ? 'bg-[var(--rose-soft)] text-[var(--rose-text)] font-semibold'
                      : 'bg-[var(--accent-soft)] text-[var(--accent-text)] font-semibold'
                    : g.danger
                      ? 'text-[var(--rose-text)]/80 hover:bg-[var(--rose-soft)]/60'
                      : 'text-[var(--text-2)] hover:text-[var(--text)] hover:bg-[var(--hover)]'
                }`}
              >
                <span className="inline-flex items-center gap-2">
                  <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>{g.label}</span>
                </span>
                {badgeCount !== null && (
                  <span className="font-mono-tech tabular-nums text-[11px] px-1.5 py-0.5 rounded-sm bg-[var(--side)] border border-[var(--line)] text-[var(--text-2)]">{badgeCount}</span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Right Panel */}
        <div className="min-w-0 @container bg-[var(--surface)] border border-[var(--line)] rounded-md p-4 sm:p-5 space-y-5">
          {/* 1. ОСНОВНОЕ */}
          {activeGroup === 'general' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h4 className="text-sm font-semibold text-[var(--text)]">Основное</h4>
                  <p className="text-xs text-[var(--text-2)]">
                    Карточка объекта, стадия, шифр и реквизиты участников
                  </p>
                </div>
                {canEdit && dirtyGroup === 'general' && (
                  <button
                    type="button"
                    onClick={() => commitProjectAndSettings()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[var(--accent-on)] bg-[var(--accent)] hover:bg-[var(--accent-hover)] rounded-md cursor-pointer"
                  >
                    <Check className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Сохранить</span>
                  </button>
                )}
              </div>

              <div className="divide-y divide-[var(--line)]">
                {[
                  {
                    label: 'Полное название',
                    hint: 'Используется в спецификациях, ХОВС и заявках ВЕЗА',
                    control: (
                      <input
                        type="text"
                        disabled={!canEdit}
                        value={draftProject.name}
                        aria-label="Полное название проекта"
                        onChange={(e) => {
                          setDraftProject({ ...draftProject, name: e.target.value });
                          setDirtyGroup('general');
                        }}
                        className="w-full h-9 px-3 text-sm bg-[var(--side)] border border-[var(--line-2)] rounded-md text-[var(--text)]"
                      />
                    ),
                  },
                  {
                    label: 'Короткое название и шифр',
                    hint: 'Короткое отображается в верхней полосе и на вкладках',
                    control: (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <input
                          type="text"
                          disabled={!canEdit}
                          value={draftProject.shortName ?? ''}
                          aria-label="Короткое название проекта"
                          onChange={(e) => {
                            setDraftProject({ ...draftProject, shortName: e.target.value });
                            setDirtyGroup('general');
                          }}
                          className="h-9 px-3 text-sm bg-[var(--side)] border border-[var(--line-2)] rounded-md text-[var(--text)]"
                        />
                        <input
                          type="text"
                          disabled={!canEdit}
                          value={draftProject.code ?? ''}
                          placeholder="2026-ОВ-118"
                          aria-label="Шифр проекта"
                          onChange={(e) => {
                            setDraftProject({ ...draftProject, code: e.target.value });
                            setDirtyGroup('general');
                          }}
                          className="h-9 px-3 text-sm font-mono-tech tabular-nums bg-[var(--side)] border border-[var(--line-2)] rounded-md text-[var(--text)]"
                        />
                      </div>
                    ),
                  },
                  {
                    label: 'Город и адрес объекта',
                    hint: 'Город определяет климатологию СП 131',
                    control: (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <select
                          disabled={!canEdit}
                          value={draftProject.city}
                          aria-label="Город проекта"
                          onChange={(e) => {
                            setDraftProject({ ...draftProject, city: e.target.value });
                            setDirtyGroup('general');
                          }}
                          className="h-9 px-2.5 text-sm bg-[var(--side)] border border-[var(--line-2)] rounded-md text-[var(--text)]"
                        >
                          {!SP131_CITIES.some((c) => c.city === draftProject.city) && (
                            <option value={draftProject.city}>{draftProject.city}</option>
                          )}
                          {SP131_CITIES.map((c) => (
                            <option key={c.city} value={c.city}>
                              {c.city}
                            </option>
                          ))}
                        </select>
                        <input
                          type="text"
                          disabled={!canEdit}
                          value={draftProject.address ?? ''}
                          placeholder="Адрес строительства…"
                          aria-label="Адрес объекта"
                          onChange={(e) => {
                            setDraftProject({ ...draftProject, address: e.target.value });
                            setDirtyGroup('general');
                          }}
                          className="h-9 px-3 text-sm bg-[var(--side)] border border-[var(--line-2)] rounded-md text-[var(--text)]"
                        />
                      </div>
                    ),
                  },
                  {
                    label: 'Тип здания, этажность, стадия',
                    hint: 'Влияет на состав помещений по умолчанию и отчётность',
                    control: (
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <select
                          disabled={!canEdit}
                          value={draftProject.buildingType ?? 'Общественное / офисы'}
                          aria-label="Тип здания"
                          onChange={(e) => {
                            setDraftProject({
                              ...draftProject,
                              buildingType: e.target.value as BuildingType,
                            });
                            setDirtyGroup('general');
                          }}
                          className="h-9 px-2 text-xs bg-[var(--side)] border border-[var(--line-2)] rounded-md text-[var(--text)]"
                        >
                          {BUILDING_TYPES.map((bt) => (
                            <option key={bt} value={bt}>
                              {bt}
                            </option>
                          ))}
                        </select>
                        <input
                          type="number"
                          min={1}
                          disabled={!canEdit}
                          value={draftProject.floors ?? 5}
                          aria-label="Этажность"
                          onChange={(e) => {
                            setDraftProject({
                              ...draftProject,
                              floors: Number(e.target.value) || 1,
                            });
                            setDirtyGroup('general');
                          }}
                          className="h-9 px-3 text-sm font-mono-tech tabular-nums bg-[var(--side)] border border-[var(--line-2)] rounded-md text-[var(--text)]"
                        />
                        <select
                          disabled={!canEdit}
                          value={draftProject.stage}
                          aria-label="Стадия проектирования"
                          onChange={(e) => {
                            setDraftProject({
                              ...draftProject,
                              stage: e.target.value as HvacProject['stage'],
                            });
                            setDirtyGroup('general');
                          }}
                          className="h-9 px-2 text-xs bg-[var(--side)] border border-[var(--line-2)] rounded-md text-[var(--text)]"
                        >
                          <option value="Стадия П">Стадия П</option>
                          <option value="Стадия РД">Стадия РД</option>
                          <option value="Тендер">Тендер</option>
                          <option value="Реконструкция">Реконструкция</option>
                        </select>
                      </div>
                    ),
                  },
                  {
                    label: 'Заказчик / Генпроектировщик / ГИП',
                    hint: 'Подставляются в штампы PDF и Excel-ведомостей',
                    control: (
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <input
                          type="text"
                          disabled={!canEdit}
                          value={draftProject.customer ?? ''}
                          placeholder="Заказчик"
                          aria-label="Заказчик"
                          onChange={(e) => {
                            setDraftProject({ ...draftProject, customer: e.target.value });
                            setDirtyGroup('general');
                          }}
                          className="h-9 px-2.5 text-xs bg-[var(--side)] border border-[var(--line-2)] rounded-md text-[var(--text)]"
                        />
                        <input
                          type="text"
                          disabled={!canEdit}
                          value={draftProject.generalDesigner ?? ''}
                          placeholder="Генпроектировщик"
                          aria-label="Генпроектировщик"
                          onChange={(e) => {
                            setDraftProject({
                              ...draftProject,
                              generalDesigner: e.target.value,
                            });
                            setDirtyGroup('general');
                          }}
                          className="h-9 px-2.5 text-xs bg-[var(--side)] border border-[var(--line-2)] rounded-md text-[var(--text)]"
                        />
                        <input
                          type="text"
                          disabled={!canEdit}
                          value={draftProject.gip ?? ''}
                          placeholder="ГИП"
                          aria-label="ГИП"
                          onChange={(e) => {
                            setDraftProject({ ...draftProject, gip: e.target.value });
                            setDirtyGroup('general');
                          }}
                          className="h-9 px-2.5 text-xs bg-[var(--side)] border border-[var(--line-2)] rounded-md text-[var(--text)]"
                        />
                      </div>
                    ),
                  },
                  {
                    label: 'Цвет-маркер проекта',
                    hint: 'Отличает открытые вкладки этого проекта',
                    control: (
                      <div className="flex items-center gap-2">
                        {PROJECT_COLOR_SWATCHES.map((sw) => (
                          <button
                            key={sw.hex}
                            type="button"
                            disabled={!canEdit}
                            onClick={() => {
                              setDraftProject({ ...draftProject, color: sw.hex });
                              setDraftSettings({ ...draftSettings, color: sw.hex });
                              setDirtyGroup('general');
                            }}
                            aria-label={`Цвет маркера ${sw.label}`}
                            className={`w-6 h-6 rounded-md flex items-center justify-center cursor-pointer ${
                              (draftProject.color || '#2B7A34') === sw.hex
                                ? 'ring-2 ring-offset-2 ring-[var(--accent)] ring-offset-[var(--surface)]'
                                : 'opacity-75 hover:opacity-100'
                            }`}
                            style={{ backgroundColor: sw.hex }}
                          >
                            {(draftProject.color || '#2B7A34') === sw.hex && (
                              <Check className="w-3.5 h-3.5 text-white" aria-hidden="true" />
                            )}
                          </button>
                        ))}
                      </div>
                    ),
                  },
                ].map((row) => (
                  <div
                    key={row.label}
                    className="py-3 grid grid-cols-1 @[540px]:grid-cols-[200px_minmax(0,1fr)] gap-2 @[540px]:gap-4 items-center"
                  >
                    <div>
                      <p className="text-xs font-medium text-[var(--text)]">{row.label}</p>
                      <p className="text-[11px] text-[var(--text-3)]">{row.hint}</p>
                    </div>
                    <div className="min-w-0">{row.control}</div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 2. СРОКИ */}
          {activeGroup === 'milestones' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="text-sm font-semibold text-[var(--text)]">Сроки и вехи</h4>
                  <p className="text-xs text-[var(--text-2)]">
                    Выдача П, РД, экспертиза и напоминания в сводке проекта
                  </p>
                </div>
                {canEdit && (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setDraftSettings({
                          ...draftSettings,
                          milestones: [
                            ...draftSettings.milestones,
                            {
                              id: `ms-${Date.now()}`,
                              title: 'Экспертиза раздела ОВиК',
                              date: '2027-01-15',
                              remindDaysBefore: 5,
                            },
                          ],
                        });
                        setDirtyGroup('milestones');
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[var(--text)] bg-[var(--side)] hover:bg-[var(--hover)] border border-[var(--line-2)] rounded-md cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Веха</span>
                    </button>
                    {dirtyGroup === 'milestones' && (
                      <button
                        type="button"
                        onClick={() => commitProjectAndSettings()}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-[var(--accent-on)] bg-[var(--accent)] hover:bg-[var(--accent-hover)] rounded-md cursor-pointer"
                      >
                        <Check className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Сохранить</span>
                      </button>
                    )}
                  </div>
                )}
              </div>

              <div className="space-y-2">
                {draftSettings.milestones.map((ms, idx) => (
                  <div
                    key={ms.id ?? idx}
                    className="p-3 rounded-md bg-[var(--side)] border border-[var(--line)] grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_145px_120px_auto] gap-2 items-center"
                  >
                    <input
                      type="text"
                      disabled={!canEdit}
                      value={ms.title}
                      aria-label={`Название вехи ${idx + 1}`}
                      onChange={(e) => {
                        const next = [...draftSettings.milestones];
                        next[idx] = { ...ms, title: e.target.value };
                        setDraftSettings({ ...draftSettings, milestones: next });
                        setDirtyGroup('milestones');
                      }}
                      className="h-8 px-2.5 text-xs bg-[var(--surface)] border border-[var(--line-2)] rounded text-[var(--text)]"
                    />
                    <input
                      type="date"
                      disabled={!canEdit}
                      value={ms.date}
                      aria-label={`Дата вехи ${ms.title}`}
                      onChange={(e) => {
                        const next = [...draftSettings.milestones];
                        next[idx] = { ...ms, date: e.target.value };
                        setDraftSettings({ ...draftSettings, milestones: next });
                        setDirtyGroup('milestones');
                      }}
                      className="h-8 px-2 text-xs font-mono-tech tabular-nums bg-[var(--surface)] border border-[var(--line-2)] rounded text-[var(--text)]"
                    />
                    <div className="flex items-center gap-1 text-[11px] text-[var(--text-2)]">
                      <span>за</span>
                      <input
                        type="number"
                        min={0}
                        max={30}
                        disabled={!canEdit}
                        value={ms.remindDaysBefore ?? 3}
                        aria-label={`Напоминание за дней для ${ms.title}`}
                        onChange={(e) => {
                          const next = [...draftSettings.milestones];
                          next[idx] = { ...ms, remindDaysBefore: Number(e.target.value) || 0 };
                          setDraftSettings({ ...draftSettings, milestones: next });
                          setDirtyGroup('milestones');
                        }}
                        className="w-12 h-8 px-1.5 text-xs font-mono-tech tabular-nums bg-[var(--surface)] border border-[var(--line-2)] rounded text-[var(--text)]"
                      />
                      <span>дн.</span>
                    </div>
                    {canEdit && (
                      <button
                        type="button"
                        onClick={() => {
                          setDraftSettings({
                            ...draftSettings,
                            milestones: draftSettings.milestones.filter((_, i) => i !== idx),
                          });
                          setDirtyGroup('milestones');
                        }}
                        aria-label={`Удалить веху ${ms.title}`}
                        className="p-1.5 text-[var(--text-3)] hover:text-[var(--rose)] rounded cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 3. КЛИМАТ (СП 131.13330) */}
          {activeGroup === 'climate' && (
            <div className="space-y-4">
              {projectCalcs.length > 0 && canEdit && (
                <div
                  role="note"
                  className="rounded-md border border-[var(--amber)]/40 bg-[var(--amber-soft)] px-3.5 py-2.5 flex items-center gap-2.5 text-[12px] leading-[18px] text-[var(--amber-text)]"
                >
                  <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>
                    Изменение климата пометит затронутые расчёты (
                    <span className="font-mono-tech tabular-nums font-semibold">
                      {projectCalcs.length}
                    </span>
                    ) как устаревшие — пересчитать можно в один клик в разделе «Расчёты ОВиК».
                  </span>
                </div>
              )}
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--line)]">
                <div>
                  <h4 className="text-[13px] leading-[20px] font-semibold text-[var(--text)]">
                    Климатические параметры наружного воздуха (СП 131.13330)
                  </h4>
                  <p className="text-[12px] leading-[16px] text-[var(--text-2)] mt-0.5">
                    Данные подставляются по городу; любая правка отмечается «изменено вручную»
                  </p>
                </div>
                {canEdit && (
                  <div className="flex flex-wrap items-center gap-2">
                    {manualClimateFields.size > 0 && (
                      <button
                        type="button"
                        onClick={() => resetAllClimateToSp(draftProject.city)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[var(--text-2)] hover:text-[var(--text)] bg-[var(--side)] hover:bg-[var(--hover)] border border-[var(--line-2)] rounded-md cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Вернуть всё по СП</span>
                      </button>
                    )}
                    {dirtyGroup === 'climate' && (
                      <button
                        type="button"
                        onClick={() =>
                          commitProjectAndSettings(
                            'climate',
                            `Климат (${draftProject.city}): tн = ${draftSettings.climate.winterC} °C, лето Б = +${draftSettings.climate.summerB.t} °C`,
                          )
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[var(--accent-on)] bg-[var(--accent)] hover:bg-[var(--accent-hover)] rounded-md cursor-pointer"
                      >
                        <Check className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Сохранить климат</span>
                      </button>
                    )}
                  </div>
                )}
              </div>

              {/* City selector row */}
              <div className="p-3 rounded-md bg-[var(--side)] border border-[var(--line)] flex flex-wrap items-center justify-between gap-3">
                <div className="text-xs">
                  <p className="font-medium text-[var(--text)]">Город СП 131.13330</p>
                  <p className="text-[11px] text-[var(--text-3)]">
                    Смена города обновит расчётные температуры, энтальпию и давление
                  </p>
                </div>
                <select
                  disabled={!canEdit}
                  value={sp131Baseline.city}
                  aria-label="Выбор города по СП 131"
                  onChange={(e) => resetAllClimateToSp(e.target.value)}
                  className="h-9 px-3 text-xs font-medium bg-[var(--surface)] border border-[var(--line-2)] rounded-md text-[var(--text)]"
                >
                  {SP131_CITIES.map((c) => (
                    <option key={c.city} value={c.city}>
                      {c.city} ({c.winterC} °C · {c.region})
                    </option>
                  ))}
                </select>
              </div>

              {/* Climate parameters */}
              <div className="divide-y divide-[var(--line)]">
                {[
                  {
                    key: 'winterC',
                    label: 'Зима: tн (обеспеченность 0,92)',
                    hint: `По СП 131 для ${sp131Baseline.city}: ${sp131Baseline.winterC} °C`,
                    control: (
                      <div className="flex items-center gap-2">
                        <input
                          type="number"
                          step="1"
                          disabled={!canEdit}
                          value={draftSettings.climate.winterC}
                          aria-label="Зимняя температура tн, °C"
                          onChange={(e) => {
                            const val = Number(e.target.value);
                            if (!Number.isFinite(val)) return;
                            updateClimateField('winterC', (c) => ({ ...c, winterC: val }));
                          }}
                          className="w-24 h-8 px-2.5 font-mono-tech tabular-nums text-xs bg-[var(--side)] border border-[var(--line-2)] rounded text-[var(--text)]"
                        />
                        <span className="text-xs text-[var(--text-3)]">°C</span>
                      </div>
                    ),
                  },
                  {
                    key: 'summerA',
                    label: 'Лето: параметры А (t / i)',
                    hint: `По СП 131: +${sp131Baseline.summerA.t} °C · ${sp131Baseline.summerA.i} кДж/кг`,
                    control: (
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="number"
                          step="0.1"
                          disabled={!canEdit}
                          value={draftSettings.climate.summerA.t}
                          aria-label="Лето параметры А температура, °C"
                          onChange={(e) => {
                            const val = Number(e.target.value);
                            if (!Number.isFinite(val)) return;
                            updateClimateField('summerA', (c) => ({
                              ...c,
                              summerA: { ...c.summerA, t: val },
                            }));
                          }}
                          className="w-20 h-8 px-2 font-mono-tech tabular-nums text-xs bg-[var(--side)] border border-[var(--line-2)] rounded text-[var(--text)]"
                        />
                        <span className="text-xs text-[var(--text-3)]">°C</span>
                        <input
                          type="number"
                          step="0.1"
                          disabled={!canEdit}
                          value={draftSettings.climate.summerA.i}
                          aria-label="Лето параметры А энтальпия, кДж/кг"
                          onChange={(e) => {
                            const val = Number(e.target.value);
                            if (!Number.isFinite(val)) return;
                            updateClimateField('summerA', (c) => ({
                              ...c,
                              summerA: { ...c.summerA, i: val },
                            }));
                          }}
                          className="w-20 h-8 px-2 font-mono-tech tabular-nums text-xs bg-[var(--side)] border border-[var(--line-2)] rounded text-[var(--text)]"
                        />
                        <span className="text-xs text-[var(--text-3)]">кДж/кг</span>
                      </div>
                    ),
                  },
                  {
                    key: 'summerB',
                    label: 'Лето: параметры Б (t / i)',
                    hint: `По СП 131: +${sp131Baseline.summerB.t} °C · ${sp131Baseline.summerB.i} кДж/кг`,
                    control: (
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="number"
                          step="0.1"
                          disabled={!canEdit}
                          value={draftSettings.climate.summerB.t}
                          aria-label="Лето параметры Б температура, °C"
                          onChange={(e) => {
                            const val = Number(e.target.value);
                            if (!Number.isFinite(val)) return;
                            updateClimateField('summerB', (c) => ({
                              ...c,
                              summerB: { ...c.summerB, t: val },
                            }));
                          }}
                          className="w-20 h-8 px-2 font-mono-tech tabular-nums text-xs bg-[var(--side)] border border-[var(--line-2)] rounded text-[var(--text)]"
                        />
                        <span className="text-xs text-[var(--text-3)]">°C</span>
                        <input
                          type="number"
                          step="0.1"
                          disabled={!canEdit}
                          value={draftSettings.climate.summerB.i}
                          aria-label="Лето параметры Б энтальпия, кДж/кг"
                          onChange={(e) => {
                            const val = Number(e.target.value);
                            if (!Number.isFinite(val)) return;
                            updateClimateField('summerB', (c) => ({
                              ...c,
                              summerB: { ...c.summerB, i: val },
                            }));
                          }}
                          className="w-20 h-8 px-2 font-mono-tech tabular-nums text-xs bg-[var(--side)] border border-[var(--line-2)] rounded text-[var(--text)]"
                        />
                        <span className="text-xs text-[var(--text-3)]">кДж/кг</span>
                      </div>
                    ),
                  },
                  {
                    key: 'humidityPct',
                    label: 'Влажность φ (жаркий месяц, 15:00)',
                    hint: `По СП 131: ${sp131Baseline.humidityPct} %`,
                    control: (
                      <div className="flex items-center gap-2">
                        <input
                          type="number"
                          min={5}
                          max={100}
                          disabled={!canEdit}
                          value={draftSettings.climate.humidityPct ?? sp131Baseline.humidityPct}
                          aria-label="Относительная влажность, %"
                          onChange={(e) => {
                            const val = Number(e.target.value);
                            if (!Number.isFinite(val)) return;
                            updateClimateField('humidityPct', (c) => ({ ...c, humidityPct: val }));
                          }}
                          className="w-24 h-8 px-2.5 font-mono-tech tabular-nums text-xs bg-[var(--side)] border border-[var(--line-2)] rounded text-[var(--text)]"
                        />
                        <span className="text-xs text-[var(--text-3)]">%</span>
                      </div>
                    ),
                  },
                  {
                    key: 'windSpeedMs',
                    label: 'Скорость ветра зимой (январь)',
                    hint: `По СП 131: ${sp131Baseline.windSpeedMs} м/с`,
                    control: (
                      <div className="flex items-center gap-2">
                        <input
                          type="number"
                          step="0.1"
                          disabled={!canEdit}
                          value={draftSettings.climate.windSpeedMs ?? sp131Baseline.windSpeedMs}
                          aria-label="Скорость ветра, м/с"
                          onChange={(e) => {
                            const val = Number(e.target.value);
                            if (!Number.isFinite(val)) return;
                            updateClimateField('windSpeedMs', (c) => ({ ...c, windSpeedMs: val }));
                          }}
                          className="w-24 h-8 px-2.5 font-mono-tech tabular-nums text-xs bg-[var(--side)] border border-[var(--line-2)] rounded text-[var(--text)]"
                        />
                        <span className="text-xs text-[var(--text-3)]">м/с</span>
                      </div>
                    ),
                  },
                  {
                    key: 'altitudeM',
                    label: 'Высота над уровнем моря → Давление',
                    hint: `Расчётное барометрическое давление: ${draftSettings.climate.pressureKPa} кПа`,
                    control: (
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="number"
                          disabled={!canEdit}
                          value={draftSettings.climate.altitudeM}
                          aria-label="Высота над уровнем моря, м"
                          onChange={(e) => {
                            const h = Number(e.target.value);
                            if (!Number.isFinite(h)) return;
                            updateClimateField('altitudeM', (c) => ({
                              ...c,
                              altitudeM: h,
                              pressureKPa: calculateBarometricPressureKPa(h),
                            }));
                          }}
                          className="w-24 h-8 px-2.5 font-mono-tech tabular-nums text-xs bg-[var(--side)] border border-[var(--line-2)] rounded text-[var(--text)]"
                        />
                        <span className="text-xs text-[var(--text-3)]">м</span>
                        <span className="text-xs font-mono-tech tabular-nums text-[var(--text)]">
                          → {draftSettings.climate.pressureKPa} кПа
                        </span>
                      </div>
                    ),
                  },
                ].map((row) => {
                  const isManual = manualClimateFields.has(row.key);
                  return (
                    <div
                      key={row.key}
                      className="py-3 grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_auto] gap-2 lg:gap-4 items-center"
                    >
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="text-xs font-medium text-[var(--text)]">{row.label}</p>
                          {isManual ? (
                            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--amber-text)]">
                              <span className="w-1.5 h-1.5 rounded-full bg-[var(--amber)]" aria-hidden="true" />
                              изменено вручную
                            </span>
                          ) : (
                            <span className="text-[11px] text-[var(--text-3)]">СП 131</span>
                          )}
                        </div>
                        <p className="text-[11px] text-[var(--text-3)]">{row.hint}</p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {row.control}
                        {isManual && canEdit && (
                          <button
                            type="button"
                            onClick={() => resetClimateFieldToSp(row.key)}
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-[var(--accent-text)] bg-[var(--accent-soft)] hover:bg-[var(--sel)] rounded cursor-pointer"
                          >
                            <RotateCcw className="w-3 h-3" aria-hidden="true" />
                            <span>Вернуть по СП</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* 4. ВНУТРЕННИЕ ПАРАМЕТРЫ */}
          {activeGroup === 'indoor' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="text-sm font-semibold text-[var(--text)]">
                    Внутренние параметры по типам помещений
                  </h4>
                  <p className="text-xs text-[var(--amber-text)]">
                    Значения по умолчанию — проверить по СП 60.13330 и заданию на проектирование
                  </p>
                </div>
                {canEdit && dirtyGroup === 'indoor' && (
                  <button
                    type="button"
                    onClick={() =>
                      commitProjectAndSettings('indoor', 'Изменены внутренние параметры помещений')
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[var(--accent-on)] bg-[var(--accent)] hover:bg-[var(--accent-hover)] rounded-md cursor-pointer"
                  >
                    <Check className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Сохранить</span>
                  </button>
                )}
              </div>

              <div className="overflow-x-auto border border-[var(--line)] rounded-md">
                <table className="w-full text-[12px] text-left min-w-[620px]">
                  <thead className="bg-[var(--side)] text-[var(--text-2)] border-b border-[var(--line)]">
                    <tr>
                      <th className="px-2.5 py-2 font-medium">Тип помещения</th>
                      <th data-numeric="true" className="px-2 py-2 font-medium num-cell">tв зима, °C</th>
                      <th data-numeric="true" className="px-2 py-2 font-medium num-cell">tв лето, °C</th>
                      <th data-numeric="true" className="px-2 py-2 font-medium num-cell">φ, %</th>
                      <th data-numeric="true" className="px-2 py-2 font-medium num-cell">м³/ч·чел</th>
                      <th data-numeric="true" className="px-2 py-2 font-medium num-cell">Кратн. П / В</th>
                      <th data-numeric="true" className="px-2 py-2 font-medium num-cell">Шум, дБА</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--line)]">
                    {Object.entries(draftSettings.indoor).map(([roomType, vals]) => {
                      const patchIndoor = (patch: Partial<typeof vals>) => {
                        setDraftSettings({
                          ...draftSettings,
                          indoor: {
                            ...draftSettings.indoor,
                            [roomType]: { ...vals, ...patch },
                          },
                        });
                        setDirtyGroup('indoor');
                      };
                      return (
                        <tr key={roomType} className="hover:bg-[var(--hover)]/60 transition-colors">
                          <td className="px-2.5 py-2 font-medium text-[var(--text)]">{roomType}</td>
                          <td data-numeric="true" className="px-2 py-1.5 num-cell">
                            <input
                              type="number"
                              disabled={!canEdit}
                              value={vals.tWinter}
                              aria-label={`t зимы для ${roomType}`}
                              onChange={(e) => patchIndoor({ tWinter: Number(e.target.value) || 0 })}
                              className="w-16 h-7 px-1.5 font-mono-tech tabular-nums text-right bg-[var(--surface)] border border-[var(--line-2)] rounded text-[var(--text)]"
                            />
                          </td>
                          <td data-numeric="true" className="px-2 py-1.5 num-cell">
                            <input
                              type="number"
                              disabled={!canEdit}
                              value={vals.tSummer}
                              aria-label={`t лета для ${roomType}`}
                              onChange={(e) => patchIndoor({ tSummer: Number(e.target.value) || 0 })}
                              className="w-16 h-7 px-1.5 font-mono-tech tabular-nums text-right bg-[var(--surface)] border border-[var(--line-2)] rounded text-[var(--text)]"
                            />
                          </td>
                          <td data-numeric="true" className="px-2 py-1.5 num-cell">
                            <input
                              type="number"
                              disabled={!canEdit}
                              value={vals.rh ?? ''}
                              placeholder="—"
                              aria-label={`Влажность для ${roomType}`}
                              onChange={(e) =>
                                patchIndoor({
                                  rh: e.target.value === '' ? undefined : Number(e.target.value),
                                })
                              }
                              className="w-16 h-7 px-1.5 font-mono-tech tabular-nums text-right bg-[var(--surface)] border border-[var(--line-2)] rounded text-[var(--text)]"
                            />
                          </td>
                          <td data-numeric="true" className="px-2 py-1.5 num-cell">
                            <input
                              type="number"
                              disabled={!canEdit}
                              value={vals.perPersonM3h ?? ''}
                              placeholder="—"
                              aria-label={`Норма на человека для ${roomType}`}
                              onChange={(e) =>
                                patchIndoor({
                                  perPersonM3h:
                                    e.target.value === '' ? undefined : Number(e.target.value),
                                })
                              }
                              className="w-16 h-7 px-1.5 font-mono-tech tabular-nums text-right bg-[var(--surface)] border border-[var(--line-2)] rounded text-[var(--text)]"
                            />
                          </td>
                          <td data-numeric="true" className="px-2 py-1.5 num-cell">
                            <div className="flex items-center justify-end gap-1">
                              <input
                                type="number"
                                step="0.5"
                                disabled={!canEdit}
                                value={vals.airChangesIn ?? ''}
                                placeholder="—"
                                aria-label={`Кратность притока для ${roomType}`}
                                onChange={(e) =>
                                  patchIndoor({
                                    airChangesIn:
                                      e.target.value === '' ? undefined : Number(e.target.value),
                                  })
                                }
                                className="w-12 h-7 px-1 font-mono-tech tabular-nums text-right bg-[var(--surface)] border border-[var(--line-2)] rounded text-[var(--text)]"
                              />
                              <span className="text-[var(--text-3)]">/</span>
                              <input
                                type="number"
                                step="0.5"
                                disabled={!canEdit}
                                value={vals.airChangesOut ?? ''}
                                placeholder="—"
                                aria-label={`Кратность вытяжки для ${roomType}`}
                                onChange={(e) =>
                                  patchIndoor({
                                    airChangesOut:
                                      e.target.value === '' ? undefined : Number(e.target.value),
                                  })
                                }
                                className="w-12 h-7 px-1 font-mono-tech tabular-nums text-right bg-[var(--surface)] border border-[var(--line-2)] rounded text-[var(--text)]"
                              />
                            </div>
                          </td>
                          <td data-numeric="true" className="px-2 py-1.5 num-cell">
                            <input
                              type="number"
                              disabled={!canEdit}
                              value={vals.noiseDbA ?? ''}
                              placeholder="—"
                              aria-label={`Допустимый шум для ${roomType}`}
                              onChange={(e) =>
                                patchIndoor({
                                  noiseDbA:
                                    e.target.value === '' ? undefined : Number(e.target.value),
                                })
                              }
                              className="w-16 h-7 px-1.5 font-mono-tech tabular-nums text-right bg-[var(--surface)] border border-[var(--line-2)] rounded text-[var(--text)]"
                            />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* 5. ПРАВИЛА ПРОЕКТА */}
          {activeGroup === 'rules' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="text-sm font-semibold text-[var(--text)]">Правила проекта</h4>
                  <p className="text-xs text-[var(--text-2)]">
                    Предельные скорости, запасы и невязка; у каждого правила фиксируется автор и дата
                  </p>
                </div>
                {canEdit && dirtyGroup === 'rules' && (
                  <button
                    type="button"
                    onClick={() =>
                      commitProjectAndSettings('rules', 'Обновлены правила расчётов проекта')
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[var(--accent-on)] bg-[var(--accent)] hover:bg-[var(--accent-hover)] rounded-md cursor-pointer"
                  >
                    <Check className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Сохранить правила</span>
                  </button>
                )}
              </div>

              <div className="divide-y divide-[var(--line)]">
                {draftSettings.rules.map((rule, idx) => (
                  <div
                    key={rule.key}
                    className="py-2.5 flex flex-wrap items-center justify-between gap-3"
                  >
                    <div>
                      <p className="text-xs font-medium text-[var(--text)]">
                        {rule.label || rule.key}
                      </p>
                      <p className="text-[11px] text-[var(--text-3)]">
                        Задал: {rule.setBy} · {formatShortDateRu(rule.at)}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        step="0.1"
                        disabled={!canEdit}
                        value={rule.value}
                        aria-label={rule.label || rule.key}
                        onChange={(e) => {
                          const val = Number(e.target.value);
                          if (!Number.isFinite(val)) return;
                          const nextRules = [...draftSettings.rules];
                          nextRules[idx] = {
                            ...rule,
                            value: val,
                            setBy: currentUser.name,
                            at: new Date().toISOString(),
                          };
                          setDraftSettings({ ...draftSettings, rules: nextRules });
                          setDirtyGroup('rules');
                        }}
                        className="w-24 h-8 px-2.5 font-mono-tech tabular-nums text-xs bg-[var(--side)] border border-[var(--line-2)] rounded text-[var(--text)]"
                      />
                      <span className="text-xs text-[var(--text-3)] w-10">{rule.unit}</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 6. ПОМЕЩЕНИЯ */}
          {activeGroup === 'rooms' && (
            <ProjectRoomsTable
              projectId={project.id}
              rooms={projectRooms}
              canEdit={canEdit}
              onSaveRooms={(nextRooms, reason) =>
                runWithImpactCheck('rooms', reason, async () => {
                  await onSaveRooms(project.id, nextRooms, reason);
                  showSaved('Таблица помещений сохранена');
                })
              }
            />
          )}

          {/* 7. СИСТЕМЫ */}
          {activeGroup === 'systems' && (
            <ProjectSystemsTable
              projectId={project.id}
              systems={projectSystems}
              canEdit={canEdit}
              onSaveSystems={(nextSystems, reason) =>
                runWithImpactCheck('systems', reason, async () => {
                  await onSaveSystems(project.id, nextSystems, reason);
                  showSaved('Таблица систем сохранена');
                })
              }
            />
          )}

          {/* 8. КОМАНДА И ДОСТУП */}
          {activeGroup === 'team' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="text-sm font-semibold text-[var(--text)]">Команда и доступ</h4>
                  <p className="text-xs text-[var(--text-2)]">
                    Участники проектной организации и инженеры ВЕЗА с доступом к объекту
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onOpenInvites}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[var(--accent-text)] bg-[var(--accent-soft)] hover:bg-[var(--sel)] rounded-md cursor-pointer"
                >
                  <Users className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Пригласить по ссылке</span>
                </button>
              </div>

              <div className="divide-y divide-[var(--line)] border border-[var(--line)] rounded-md">
                {users
                  .filter(
                    (u) =>
                      u.orgId === project.orgId ||
                      project.invitedUserIds?.includes(u.id) ||
                      u.id === project.ownerUserId ||
                      u.role === 'veza_engineer' ||
                      u.role === 'veza_manager',
                  )
                  .map((u) => {
                    const isOwner = u.id === project.ownerUserId;
                    const isVeza = u.role.startsWith('veza_') || u.role === 'admin';
                    return (
                      <div
                        key={u.id}
                        className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className="w-7 h-7 rounded-full bg-[var(--side)] border border-[var(--line-2)] inline-flex items-center justify-center text-[11px] font-semibold text-[var(--text)] shrink-0">
                            {u.initials}
                          </span>
                          <div className="min-w-0">
                            <p className="font-medium text-[var(--text)] truncate">
                              {u.name}
                              {isOwner && (
                                <span className="ml-1.5 text-[11px] text-[var(--accent-text)]">
                                  · владелец
                                </span>
                              )}
                            </p>
                            <p className="text-[11px] text-[var(--text-3)] truncate">
                              {u.roleLabel} · {u.email}
                            </p>
                          </div>
                        </div>
                        <span className="text-[11px] font-medium text-[var(--text-2)]">
                          {isVeza ? `ВЕЗА · ${u.section ?? 'ОВиК'}` : u.section ?? 'ОВиК'}
                        </span>
                      </div>
                    );
                  })}
              </div>
            </div>
          )}

          {/* 9. ДОКУМЕНТЫ */}
          {activeGroup === 'documents' && draftSettings.documents && (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h4 className="text-sm font-semibold text-[var(--text)]">Документы и BIM</h4>
                  <p className="text-xs text-[var(--text-2)]">
                    Шифр комплекта, штамп, форматы выгрузки и набор BIM-параметров
                  </p>
                </div>
                {canEdit && dirtyGroup === 'documents' && (
                  <button
                    type="button"
                    onClick={() => commitProjectAndSettings()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[var(--accent-on)] bg-[var(--accent)] hover:bg-[var(--accent-hover)] rounded-md cursor-pointer"
                  >
                    <Check className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Сохранить</span>
                  </button>
                )}
              </div>

              <div className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-[var(--text-2)] mb-1">
                      Шифр документов комплекта
                    </label>
                    <input
                      type="text"
                      disabled={!canEdit}
                      value={draftSettings.documents.docCode}
                      onChange={(e) => {
                        setDraftSettings({
                          ...draftSettings,
                          documents: { ...draftSettings.documents!, docCode: e.target.value },
                        });
                        setDirtyGroup('documents');
                      }}
                      className="w-full h-9 px-3 text-sm font-mono-tech tabular-nums bg-[var(--side)] border border-[var(--line-2)] rounded-md text-[var(--text)]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[var(--text-2)] mb-1">
                      Профиль BIM-параметров
                    </label>
                    <input
                      type="text"
                      disabled={!canEdit}
                      value={draftSettings.documents.bimProfile}
                      onChange={(e) => {
                        setDraftSettings({
                          ...draftSettings,
                          documents: { ...draftSettings.documents!, bimProfile: e.target.value },
                        });
                        setDirtyGroup('documents');
                      }}
                      className="w-full h-9 px-3 text-sm bg-[var(--side)] border border-[var(--line-2)] rounded-md text-[var(--text)]"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[var(--text-2)] mb-1">
                    Наименование в штампе
                  </label>
                  <input
                    type="text"
                    disabled={!canEdit}
                    value={draftSettings.documents.stampTitle}
                    onChange={(e) => {
                      setDraftSettings({
                        ...draftSettings,
                        documents: { ...draftSettings.documents!, stampTitle: e.target.value },
                      });
                      setDirtyGroup('documents');
                    }}
                    className="w-full h-9 px-3 text-sm bg-[var(--side)] border border-[var(--line-2)] rounded-md text-[var(--text)]"
                  />
                </div>
                <div>
                  <p className="text-xs font-medium text-[var(--text-2)] mb-1.5">
                    Форматы выгрузки по умолчанию
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {['PDF', 'XLSX', 'DWG', 'RFA', 'IFC'].map((fmt) => {
                      const active = draftSettings.documents!.exportFormats.includes(fmt);
                      return (
                        <button
                          key={fmt}
                          type="button"
                          disabled={!canEdit}
                          onClick={() => {
                            const cur = draftSettings.documents!.exportFormats;
                            const next = active ? cur.filter((x) => x !== fmt) : [...cur, fmt];
                            setDraftSettings({
                              ...draftSettings,
                              documents: { ...draftSettings.documents!, exportFormats: next },
                            });
                            setDirtyGroup('documents');
                          }}
                          className={`px-2.5 py-1 text-xs font-mono-tech tabular-nums rounded-md border cursor-pointer ${
                            active
                              ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent-text)] font-semibold'
                              : 'bg-[var(--side)] border-[var(--line-2)] text-[var(--text-2)]'
                          }`}
                        >
                          {fmt}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* 10. СВЯЗЬ С ВЕЗА */}
          {activeGroup === 'veza' && draftSettings.vezaContact && (
            <div className="space-y-4">
              <div>
                <h4 className="text-sm font-semibold text-[var(--text)]">Связь с ВЕЗА</h4>
                <p className="text-xs text-[var(--text-2)]">
                  Закреплённый менеджер, инженеры по разделам и нормативный срок ответа
                </p>
              </div>

              <div className="divide-y divide-[var(--line)] text-xs">
                <div className="py-2.5 flex items-center justify-between gap-2">
                  <span className="text-[var(--text-2)]">Менеджер проекта ВЕЗА</span>
                  <span className="font-medium text-[var(--text)]">
                    {draftSettings.vezaContact.managerName}
                  </span>
                </div>
                <div className="py-2.5 flex items-center justify-between gap-2">
                  <span className="text-[var(--text-2)]">Регламентный срок ответа</span>
                  <span className="font-mono-tech tabular-nums font-medium text-[var(--text)]">
                    до {draftSettings.vezaContact.slaHours} раб. часов
                  </span>
                </div>
                {draftSettings.vezaContact.engineers.map((eng) => (
                  <div
                    key={eng.section}
                    className="py-2.5 flex items-center justify-between gap-2"
                  >
                    <span className="text-[var(--text-2)]">Инженер раздела · {eng.section}</span>
                    <span className="font-medium text-[var(--text)]">{eng.name}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 11. УВЕДОМЛЕНИЯ */}
          {activeGroup === 'notifications' && draftSettings.notifications && (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h4 className="text-sm font-semibold text-[var(--text)]">
                    Уведомления по проекту
                  </h4>
                  <p className="text-xs text-[var(--text-2)]">
                    Каналы доставки ответов ВЕЗА, изменений расчётов и напоминаний по срокам
                  </p>
                </div>
                {canEdit && dirtyGroup === 'notifications' && (
                  <button
                    type="button"
                    onClick={() => commitProjectAndSettings()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[var(--accent-on)] bg-[var(--accent)] hover:bg-[var(--accent-hover)] rounded-md cursor-pointer"
                  >
                    <Check className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Сохранить</span>
                  </button>
                )}
              </div>

              <div className="space-y-2.5 text-xs">
                {[
                  { key: 'cabinet' as const, label: 'В личном кабинете ВЕЗА' },
                  { key: 'email' as const, label: 'На электронную почту' },
                  { key: 'telegram' as const, label: 'В Telegram-бот ВЕЗА' },
                ].map((ch) => (
                  <label
                    key={ch.key}
                    className="flex items-center justify-between p-3 rounded-md bg-[var(--side)] border border-[var(--line)] cursor-pointer"
                  >
                    <span className="font-medium text-[var(--text)]">{ch.label}</span>
                    <input
                      type="checkbox"
                      disabled={!canEdit}
                      checked={draftSettings.notifications![ch.key]}
                      onChange={(e) => {
                        setDraftSettings({
                          ...draftSettings,
                          notifications: {
                            ...draftSettings.notifications!,
                            [ch.key]: e.target.checked,
                          },
                        });
                        setDirtyGroup('notifications');
                      }}
                      className="accent-[var(--accent)] w-4 h-4"
                    />
                  </label>
                ))}

                <div className="pt-2 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[var(--text-2)]">Частота отправки</span>
                  <div className="inline-flex rounded border border-[var(--line-2)] p-0.5 bg-[var(--side)]">
                    {(
                      [
                        { id: 'instant', label: 'Сразу' },
                        { id: 'digest', label: 'Сводкой раз в день' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        disabled={!canEdit}
                        onClick={() => {
                          setDraftSettings({
                            ...draftSettings,
                            notifications: {
                              ...draftSettings.notifications!,
                              mode: opt.id,
                            },
                          });
                          setDirtyGroup('notifications');
                        }}
                        className={`px-3 py-1 text-xs rounded-md cursor-pointer ${
                          draftSettings.notifications!.mode === opt.id
                            ? 'bg-[var(--surface)] text-[var(--text)] font-semibold'
                            : 'text-[var(--text-2)]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* 12. ОПАСНОЕ */}
          {activeGroup === 'danger' && (
            <div className="space-y-4">
              <div>
                <h4 className="text-sm font-semibold text-[var(--rose-text)]">Опасная зона</h4>
                <p className="text-xs text-[var(--text-2)]">
                  Передача, архивирование и удаление проекта требуют подтверждения и фиксируются в журнале событий
                </p>
              </div>

              <div className="divide-y divide-[var(--line)] border border-[var(--rose)]/35 rounded-md">
                {/* Transfer org */}
                <div className="p-3.5 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="text-xs font-semibold text-[var(--text)]">
                      Передать в другую организацию
                    </p>
                    <p className="text-[11px] text-[var(--text-3)]">
                      Сменит организацию-владельца, сохранив ваш доступ как приглашённого участника
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <select
                      disabled={!canArchive || otherOrgs.length === 0}
                      value={transferOrgId || otherOrgs[0]?.id || ''}
                      aria-label="Целевая организация для передачи"
                      onChange={(e) => setTransferOrgId(e.target.value)}
                      className="h-8 px-2 text-xs bg-[var(--side)] border border-[var(--line-2)] rounded text-[var(--text)]"
                    >
                      {otherOrgs.length === 0 ? (
                        <option value="">Нет других организаций</option>
                      ) : (
                        otherOrgs.map((o) => (
                          <option key={o.id} value={o.id}>
                            {o.name}
                          </option>
                        ))
                      )}
                    </select>
                    <button
                      type="button"
                      disabled={!canArchive || otherOrgs.length === 0}
                      onClick={() =>
                        setDangerModal({
                          kind: 'transfer',
                          targetOrgId: transferOrgId || otherOrgs[0]?.id,
                        })
                      }
                      className="px-3 py-1.5 text-xs font-medium text-[var(--text)] bg-[var(--side)] hover:bg-[var(--hover)] border border-[var(--line-2)] rounded-md disabled:opacity-45 cursor-pointer"
                    >
                      Передать…
                    </button>
                  </div>
                </div>

                {/* Archive / Restore */}
                <div className="p-3.5 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="text-xs font-semibold text-[var(--text)]">
                      {project.archived ? 'Восстановить проект из архива' : 'Архивировать проект'}
                    </p>
                    <p className="text-[11px] text-[var(--text-3)]">
                      {project.archived
                        ? 'Вернёт проект в активный список и меню быстрого переключения'
                        : 'Скрывает проект из активной работы, сохраняя историю расчётов и заявок'}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={!canArchive}
                    onClick={() =>
                      setDangerModal({ kind: project.archived ? 'restore' : 'archive' })
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[var(--amber-text)] bg-[var(--amber-soft)] hover:opacity-90 rounded-md disabled:opacity-45 cursor-pointer"
                  >
                    <Archive className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{project.archived ? 'Восстановить' : 'Архивировать'}</span>
                  </button>
                </div>

                {/* Delete */}
                <div className="p-3.5 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="text-xs font-semibold text-[var(--rose-text)]">Удалить проект</p>
                    <p className="text-[11px] text-[var(--text-3)]">
                      Удалит карточку, помещения, системы, расчёты и черновики заявок без возможности отката
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={!canDelete}
                    onClick={() => {
                      setDeleteConfirmText('');
                      setDangerModal({ kind: 'delete' });
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[var(--rose-text)] bg-[var(--rose-soft)] hover:opacity-90 rounded-md disabled:opacity-45 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Удалить проект</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Sticky unsaved changes bar (Stitch 3_settings_sp131) */}
          {canEdit && hasUnsavedProjectSettings && dirtyGroup !== null && (
            <div
              role="region"
              aria-label="Несохранённые изменения"
              className="sticky bottom-0 z-10 -mx-4 sm:-mx-5 -mb-4 sm:-mb-5 mt-5 px-4 sm:px-5 py-2.5 border-t border-[var(--line)] bg-[var(--side)] rounded-b-md flex flex-wrap items-center justify-between gap-2"
            >
              <div className="flex items-center gap-2 min-w-0">
                <span className="w-2 h-2 rounded-full bg-[var(--amber)] shrink-0" aria-hidden="true" />
                <span className="text-[12px] font-medium text-[var(--text)] truncate">
                  Есть несохранённые изменения в разделе «
                  {GROUPS.find((g) => g.id === dirtyGroup)?.label ?? 'Настройки'}»
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setDraftProject(project);
                    setDraftSettings(baseSettings);
                    setDirtyGroup(null);
                  }}
                  className="h-7 px-3 text-[12px] font-medium rounded border border-[var(--line-2)] bg-[var(--surface)] text-[var(--text)] hover:bg-[var(--hover)] cursor-pointer"
                >
                  Отменить
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (dirtyGroup === 'climate') {
                      commitProjectAndSettings(
                        'climate',
                        `Климат (${draftProject.city}): tн = ${draftSettings.climate.winterC} °C, лето Б = +${draftSettings.climate.summerB.t} °C`,
                      );
                    } else if (dirtyGroup === 'indoor') {
                      commitProjectAndSettings('indoor', 'Изменены внутренние параметры помещений');
                    } else if (dirtyGroup === 'rules') {
                      commitProjectAndSettings('rules', 'Обновлены правила расчётов проекта');
                    } else {
                      commitProjectAndSettings();
                    }
                  }}
                  className="inline-flex items-center gap-1.5 h-7 px-3 text-[12px] font-semibold rounded border border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-on)] hover:bg-[var(--accent-hover)] cursor-pointer"
                >
                  <Check className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Сохранить изменения</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Modal 1: Impact on Calculations Confirmation (§1.2) */}
      {pendingImpact && (
        <ModalRoot onClose={() => setPendingImpact(null)} className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-3">
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Подтверждение влияния на расчёты"
            className="w-full max-w-md bg-[var(--surface)] border border-[var(--line-2)] rounded-lg overflow-hidden"
            style={{ boxShadow: 'var(--shadow-win)' }}
          >
            <div className="px-4 py-3 bg-[var(--amber-soft)] border-b border-[var(--line)] flex items-center gap-2 text-[var(--amber-text)]">
              <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
              <h3 className="text-sm font-semibold">Изменение затронет расчёты</h3>
            </div>
            <div className="p-4 space-y-3 text-xs">
              <p className="text-[var(--text-2)]">{pendingImpact.reason}</p>
              <div className="space-y-1.5">
                <p className="font-semibold text-[var(--text)]">
                  Будут отмечены устаревшими ({pendingImpact.affected.length}):
                </p>
                <ul className="space-y-1 pl-1">
                  {pendingImpact.affected.map((c) => (
                    <li
                      key={c.id}
                      className="flex items-center gap-2 text-[var(--text)] bg-[var(--side)] px-2.5 py-1.5 rounded border border-[var(--line)]"
                    >
                      <span
                        className="w-1.5 h-1.5 rounded-full bg-[var(--amber)] shrink-0"
                        aria-hidden="true"
                      />
                      <span className="truncate">{c.title}</span>
                    </li>
                  ))}
                </ul>
              </div>
              <p className="text-[11px] text-[var(--text-3)]">
                Автоматически ничего не пересчитывается — вы сможете пересчитать их позже.
              </p>
            </div>
            <div className="px-4 py-3 bg-[var(--side)] border-t border-[var(--line)] flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingImpact(null)}
                className="px-3 py-1.5 text-xs font-medium text-[var(--text-2)] hover:bg-[var(--hover)] rounded-md cursor-pointer"
              >
                Отмена
              </button>
              <button
                type="button"
                onClick={async () => {
                  const fn = pendingImpact.onConfirm;
                  setPendingImpact(null);
                  await fn();
                }}
                className="px-3.5 py-1.5 text-xs font-semibold text-[var(--accent-on)] bg-[var(--accent)] hover:bg-[var(--accent-hover)] rounded-md cursor-pointer"
              >
                Сохранить
              </button>
            </div>
          </div>
        </ModalRoot>
      )}

      {/* Modal 2: Danger Zone Confirmation */}
      {dangerModal && (
        <ModalRoot onClose={() => setDangerModal(null)} className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-3">
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Подтверждение действия с проектом"
            className="w-full max-w-md bg-[var(--surface)] border border-[var(--line-2)] rounded-lg overflow-hidden"
            style={{ boxShadow: 'var(--shadow-win)' }}
          >
            <div className="px-4 py-3 bg-[var(--side)] border-b border-[var(--line)] flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[var(--text)]">
                {dangerModal.kind === 'archive' && 'Архивировать проект?'}
                {dangerModal.kind === 'restore' && 'Восстановить проект из архива?'}
                {dangerModal.kind === 'transfer' && 'Передать проект в другую организацию?'}
                {dangerModal.kind === 'delete' && 'Удалить проект навсегда?'}
              </h3>
              <button
                type="button"
                onClick={() => setDangerModal(null)}
                aria-label="Закрыть подтверждение"
                className="p-1 rounded hover:bg-[var(--hover)] text-[var(--text-3)] cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <div className="p-4 space-y-3 text-xs text-[var(--text-2)]">
              <p>
                Проект: <strong className="text-[var(--text)]">{project.name}</strong>
              </p>
              {dangerModal.kind === 'delete' && (
                <div className="space-y-1.5">
                  <label
                    htmlFor="confirm-delete-proj"
                    className="block text-[var(--text)] font-medium"
                  >
                    Для подтверждения введите короткое название «
                    {project.shortName || project.name}»:
                  </label>
                  <input
                    id="confirm-delete-proj"
                    type="text"
                    value={deleteConfirmText}
                    onChange={(e) => setDeleteConfirmText(e.target.value)}
                    placeholder={project.shortName || project.name}
                    className="w-full h-9 px-3 text-xs bg-[var(--side)] border border-[var(--line-2)] rounded-md text-[var(--text)]"
                  />
                </div>
              )}
            </div>

            <div className="px-4 py-3 bg-[var(--side)] border-t border-[var(--line)] flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDangerModal(null)}
                className="px-3 py-1.5 text-xs font-medium text-[var(--text-2)] hover:bg-[var(--hover)] rounded-md cursor-pointer"
              >
                Отмена
              </button>
              <button
                type="button"
                disabled={
                  dangerModal.kind === 'delete' &&
                  deleteConfirmText.trim() !== (project.shortName || project.name).trim()
                }
                onClick={async () => {
                  const action = dangerModal;
                  setDangerModal(null);
                  try {
                    if (action.kind === 'archive') {
                      await onArchiveProject(project.id, true);
                      showSaved('Проект перенесён в архив');
                    } else if (action.kind === 'restore') {
                      await onArchiveProject(project.id, false);
                      showSaved('Проект восстановлен из архива');
                    } else if (action.kind === 'transfer' && action.targetOrgId) {
                      await onTransferProject(project.id, action.targetOrgId);
                      showSaved('Проект передан в другую организацию');
                    } else if (action.kind === 'delete') {
                      await onDeleteProject(project.id);
                    }
                  } catch (err) {
                    showError(err instanceof Error ? err.message : 'Не удалось выполнить действие с проектом');
                  }
                }}
                className={`px-3.5 py-1.5 text-xs font-semibold rounded-md disabled:opacity-45 cursor-pointer ${
                  dangerModal.kind === 'delete'
                    ? 'bg-[var(--rose)] text-[var(--on-primary)] hover:opacity-90'
                    : 'bg-[var(--accent)] text-[var(--accent-on)] hover:bg-[var(--accent-hover)]'
                }`}
              >
                {dangerModal.kind === 'delete' ? 'Удалить навсегда' : 'Подтвердить'}
              </button>
            </div>
          </div>
        </ModalRoot>
      )}
    </div>
  );
};
