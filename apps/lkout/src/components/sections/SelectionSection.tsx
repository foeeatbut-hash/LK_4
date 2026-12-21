import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Download,
  ExternalLink,
  MessageSquare,
  Plus,
  SlidersHorizontal,
} from 'lucide-react';
import {
  formatCategoryShort,
  selectVezaUnits,
} from '../../utils/hvacCalculations';
import type {
  Accessory,
  EquipmentCategory,
  EquipmentPosition,
  ExecutionType,
  HvacProject,
  RequestEquipmentItem,
  Requirement,
  VezaCatalogUnit,
} from '../../types/hvac';
import { SelectionModuleWorkspace } from './SelectionModuleWorkspace';

interface SelectionSectionProps {
  catalog: VezaCatalogUnit[];
  projects: HvacProject[];
  requirements?: Requirement[];
  positions?: EquipmentPosition[];
  activeRequirementId?: string | null;
  activeProjectId?: string | null;
  canWrite?: boolean;
  initialCategory?: EquipmentCategory | 'all';
  initialAirflow?: number;
  initialPressure?: number;
  initialTab?: 'modules' | 'catalog';
  onSyncQuery?: (airflowM3h?: number, pressurePa?: number, category?: EquipmentCategory | 'all') => void;
  onSelectRequirement?: (requirementId: string) => void;
  onCreateManualRequirement?: (input: {
    projectId: string;
    systemTag: string;
    category: EquipmentCategory;
    airflowM3h: number;
    pressurePa?: number;
    execution?: string;
  }) => Promise<Requirement | null>;
  onAcceptVariant?: (input: {
    requirementId: string;
    unitId: string;
    preferredExecution?: string;
  }) => Promise<EquipmentPosition | null>;
  onReopenStaleRequirement?: (requirementId: string) => Promise<void>;
  onUpdatePositionAccessories?: (positionId: string, accessories: Accessory[]) => Promise<void>;
  onAddUnitToDraft: (
    item: Omit<RequestEquipmentItem, 'id'>,
    projectId: string,
  ) => void;
  onDiscussUnitInChat: (unit: VezaCatalogUnit, airflowM3h?: number, pressurePa?: number) => void;
  onDiscussPositionInChat?: (pos: EquipmentPosition) => void;
}

const CATEGORIES: Array<{ id: EquipmentCategory | 'all'; label: string }> = [
  { id: 'all', label: 'Весь каталог ВЕЗА' },
  { id: 'ahu', label: 'ВЕРОСА · Центральные кондиционеры' },
  { id: 'fan', label: 'ВРАН / КРОС · Вентиляторы' },
  { id: 'valve', label: 'КПУ / КПД · Клапаны' },
  { id: 'heater', label: 'AeroBlast · Завесы и АВО' },
];

const EXECUTIONS = [
  'Все',
  'Общепромышленное',
  'Уличное (У1)',
  'Дымоудаление (ДУ)',
  'Медицинское (гигиеническое)',
];

export const SelectionSection: React.FC<SelectionSectionProps> = ({
  catalog,
  projects,
  requirements = [],
  positions = [],
  activeRequirementId = null,
  activeProjectId,
  canWrite = true,
  initialCategory = 'all',
  initialAirflow,
  initialPressure,
  initialTab,
  onSyncQuery,
  onSelectRequirement,
  onCreateManualRequirement,
  onAcceptVariant,
  onReopenStaleRequirement,
  onUpdatePositionAccessories,
  onAddUnitToDraft,
  onDiscussUnitInChat,
  onDiscussPositionInChat,
}) => {
  const [viewMode, setViewMode] = useState<'modules' | 'catalog'>(
    initialTab ?? (activeRequirementId || requirements.length > 0 ? 'modules' : 'catalog'),
  );
  const [localSelectedReqId, setLocalSelectedReqId] = useState<string | null>(activeRequirementId);
  const [category, setCategory] = useState<EquipmentCategory | 'all'>(initialCategory);
  const [airflowStr, setAirflowStr] = useState<string>(
    initialAirflow !== undefined ? String(initialAirflow) : '6500',
  );
  const [pressureStr, setPressureStr] = useState<string>(
    initialPressure !== undefined ? String(initialPressure) : '',
  );
  const [executionFilter, setExecutionFilter] = useState<string>('Все');
  const [systemTag, setSystemTag] = useState<string>('П1');
  const [projectId, setProjectId] = useState<string>(
    activeProjectId || projects[0]?.id || '',
  );
  const [addedUnitId, setAddedUnitId] = useState<string | null>(null);

  React.useEffect(() => {
    if (activeRequirementId) {
      setLocalSelectedReqId(activeRequirementId);
      setViewMode('modules');
    }
  }, [activeRequirementId]);

  React.useEffect(() => {
    if (initialTab) setViewMode(initialTab);
  }, [initialTab]);

  React.useEffect(() => {
    if (activeProjectId) setProjectId(activeProjectId);
  }, [activeProjectId]);

  React.useEffect(() => {
    if (initialCategory) setCategory(initialCategory);
  }, [initialCategory]);

  React.useEffect(() => {
    if (typeof initialAirflow === 'number' && initialAirflow > 0) {
      setAirflowStr(String(initialAirflow));
    }
  }, [initialAirflow]);

  React.useEffect(() => {
    if (typeof initialPressure === 'number' && initialPressure > 0) {
      setPressureStr(String(initialPressure));
    }
  }, [initialPressure]);

  const parsedAirflow = airflowStr.trim() ? Number(airflowStr) : undefined;
  const parsedPressure = pressureStr.trim() ? Number(pressureStr) : undefined;
  const isPartialWithoutPressure =
    typeof parsedAirflow === 'number' &&
    parsedAirflow > 0 &&
    !(typeof parsedPressure === 'number' && parsedPressure > 0);

  const handleCategoryChange = (nextCat: EquipmentCategory | 'all') => {
    setCategory(nextCat);
    onSyncQuery?.(parsedAirflow, parsedPressure, nextCat);
  };

  const handleAirflowChange = (val: string) => {
    setAirflowStr(val);
    onSyncQuery?.(val.trim() ? Number(val) : undefined, parsedPressure, category);
  };

  const handlePressureChange = (val: string) => {
    setPressureStr(val);
    onSyncQuery?.(parsedAirflow, val.trim() ? Number(val) : undefined, category);
  };

  const matches = useMemo(
    () =>
      selectVezaUnits(catalog, {
        category,
        airflowM3h: parsedAirflow && parsedAirflow > 0 ? parsedAirflow : undefined,
        pressurePa: parsedPressure && parsedPressure > 0 ? parsedPressure : undefined,
        executionFilter,
      }),
    [catalog, category, parsedAirflow, parsedPressure, executionFilter],
  );

  const recommendedIndex = useMemo(() => {
    if (matches.length === 0) return -1;
    const optimalIdx = matches.findIndex(
      (m) => !m.isPartialQuery && m.loadPercent !== null && m.loadPercent >= 55 && m.loadPercent <= 85,
    );
    if (optimalIdx !== -1) return optimalIdx;
    const exactIdx = matches.findIndex((m) => !m.isPartialQuery);
    return exactIdx !== -1 ? exactIdx : 0;
  }, [matches]);

  const handleAddToDraft = (unit: VezaCatalogUnit) => {
    const exec: ExecutionType =
      executionFilter !== 'Все'
        ? (executionFilter as ExecutionType)
        : 'Уточняется';

    onAddUnitToDraft(
      {
        systemTag: systemTag.trim() || (unit.category === 'fan' ? 'В1' : 'П1'),
        category: unit.category,
        modelHint: unit.model,
        airflowM3h: parsedAirflow && parsedAirflow > 0 ? parsedAirflow : unit.minAirflowM3h,
        pressurePa: parsedPressure && parsedPressure > 0 ? parsedPressure : undefined,
        execution: exec,
        heaterType: unit.category === 'ahu' ? 'Уточняется' : undefined,
        quantity: 1,
        notes: isPartialWithoutPressure
          ? `Предварительный подбор ${unit.model} по расходу (напор ΔP не указан, диапазон модели ${unit.minPressurePa}–${unit.maxPressurePa} Па).`
          : `Подобрано в веб-модуле ВЕЗА: ${unit.model}.`,
      },
      projectId,
    );

    setAddedUnitId(unit.id);
    window.setTimeout(() => setAddedUnitId(null), 2200);
  };

  const handleDownloadSpec = (unit: VezaCatalogUnit) => {
    const lines = [
      `ОПРОСНЫЙ ЛИСТ / ПРЕДВАРИТЕЛЬНЫЙ ПОДБОР ВЕЗА`,
      `Модель: ${unit.model} (${unit.series})`,
      `Система: ${systemTag || 'П1'}`,
      `Расход воздуха L: ${parsedAirflow ? `${parsedAirflow} м³/ч` : `${unit.minAirflowM3h}–${unit.maxAirflowM3h} м³/ч`}`,
      `Полный напор ΔP: ${parsedPressure ? `${parsedPressure} Па` : `Не указан (допустимый диапазон модели: ${unit.minPressurePa}–${unit.maxPressurePa} Па)`}`,
      `Габариты (Ш×В×Д): ${unit.dimensionsMm} мм`,
      `Ориентировочная мощность: ${unit.powerKw}`,
      `Акустический уровень: ${unit.noiseDb > 0 ? `${unit.noiseDb} дБА` : 'не задан'}`,
      ...(unit.bimFormats.length > 0 ? [`Доступные BIM-модели: ${unit.bimFormats.join(', ')}`] : []),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `veza-${unit.id}-spec.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const currentProject = useMemo(
    () => projects.find((p) => p.id === (activeProjectId || projectId)) ?? projects[0] ?? null,
    [projects, activeProjectId, projectId],
  );

  const projectReqCount = useMemo(
    () =>
      currentProject
        ? requirements.filter((r) => r.projectId === currentProject.id).length
        : requirements.length,
    [requirements, currentProject],
  );
  const projectPosCount = useMemo(
    () =>
      currentProject
        ? positions.filter((p) => p.projectId === currentProject.id).length
        : positions.length,
    [positions, currentProject],
  );

  return (
    <div className="space-y-4">
      {/* Pane header & mode switch (DESIGN.md + Stitch 5_selection) */}
      <div className="min-h-[44px] pb-3 border-b border-[var(--line)] flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <SlidersHorizontal className="w-4 h-4 text-[var(--accent)] shrink-0" aria-hidden="true" />
            <h2 className="text-[15px] font-semibold leading-5 text-[var(--text)] truncate">
              Подбор оборудования ВЕЗА
              {currentProject ? ` · ${currentProject.shortName || currentProject.name}` : ''}
            </h2>
            <span className="px-2 py-0.5 rounded-[4px] bg-[var(--side)] border border-[var(--line)] font-mono-tech text-[11px] font-semibold leading-[14px] text-[var(--text-2)] tabular-nums">
              {projectReqCount} / {projectPosCount}
            </span>
          </div>
          {viewMode === 'catalog' && (
            <p className="mt-0.5 text-[12px] leading-4 text-[var(--text-2)] font-mono-tech tabular-nums">
              Система {systemTag.trim() || 'П1'} · L ={' '}
              {parsedAirflow && parsedAirflow > 0 ? `${parsedAirflow.toLocaleString('ru-RU')} м³/ч` : 'любой'} · ΔP ={' '}
              {parsedPressure && parsedPressure > 0 ? `${parsedPressure.toLocaleString('ru-RU')} Па` : 'не задан'}
              {executionFilter !== 'Все' ? ` · ${executionFilter}` : ''}
            </p>
          )}
        </div>

        <div
          role="tablist"
          aria-label="Режим подбора оборудования"
          className="inline-flex flex-wrap items-center gap-1 p-0.5 bg-[var(--side)] border border-[var(--line)] rounded-[6px]"
        >
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === 'modules'}
            data-testid="selection-tab-modules"
            onClick={() => setViewMode('modules')}
            className={`h-7 px-2.5 text-[12px] leading-4 font-medium rounded-[4px] whitespace-nowrap cursor-pointer ${
              viewMode === 'modules'
                ? 'bg-[var(--surface)] text-[var(--text)] font-semibold border border-[var(--line)]'
                : 'text-[var(--text-2)] hover:bg-[var(--hover)] hover:text-[var(--text)] border border-transparent'
            }`}
          >
            Требования и модули ВЕЗА ({projectReqCount} / {projectPosCount})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === 'catalog'}
            data-testid="selection-tab-catalog"
            onClick={() => setViewMode('catalog')}
            className={`h-7 px-2.5 text-[12px] leading-4 font-medium rounded-[4px] whitespace-nowrap cursor-pointer ${
              viewMode === 'catalog'
                ? 'bg-[var(--surface)] text-[var(--text)] font-semibold border border-[var(--line)]'
                : 'text-[var(--text-2)] hover:bg-[var(--hover)] hover:text-[var(--text)] border border-transparent'
            }`}
          >
            Свободный подбор по каталогу
          </button>
        </div>
      </div>

      {viewMode === 'modules' && onAcceptVariant && onCreateManualRequirement && onReopenStaleRequirement && onUpdatePositionAccessories ? (
        <SelectionModuleWorkspace
          project={currentProject}
          catalog={catalog}
          requirements={requirements}
          positions={positions}
          activeRequirementId={localSelectedReqId}
          canWrite={canWrite}
          onSelectRequirement={(id) => {
            setLocalSelectedReqId(id);
            onSelectRequirement?.(id);
          }}
          onCreateManualRequirement={onCreateManualRequirement}
          onAcceptVariant={onAcceptVariant}
          onReopenStaleRequirement={onReopenStaleRequirement}
          onUpdatePositionAccessories={onUpdatePositionAccessories}
          onAddPositionToDraft={onAddUnitToDraft}
          onDiscussPositionInChat={(pos) => {
            if (onDiscussPositionInChat) {
              onDiscussPositionInChat(pos);
            } else {
              const fallbackUnit = catalog.find((u) => u.model === pos.model) ?? catalog[0];
              if (fallbackUnit) {
                onDiscussUnitInChat(
                  fallbackUnit,
                  pos.operatingPoint?.airflowM3h,
                  pos.operatingPoint?.pressurePa,
                );
              }
            }
          }}
        />
      ) : (
        <>
          {/* Series Filter Strip (Stitch 5_selection) */}
          <div className="px-3 py-2 bg-[var(--side)] border border-[var(--line)] rounded-[8px] flex flex-wrap items-center gap-1.5">
            {CATEGORIES.map((cat) => {
              const isActive = category === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => handleCategoryChange(cat.id)}
                  className={`h-7 px-2.5 rounded-[4px] text-[12px] leading-4 font-medium whitespace-nowrap cursor-pointer ${
                    isActive
                      ? cat.id === 'all'
                        ? 'bg-[var(--surface)] text-[var(--text)] border border-[var(--line-2)] font-semibold'
                        : 'bg-[var(--accent-soft)] text-[var(--accent-text)] border border-[var(--accent)]/30 font-semibold'
                      : 'text-[var(--text-2)] hover:bg-[var(--hover)] hover:text-[var(--text)] border border-transparent'
                  }`}
                >
                  {cat.label}
                </button>
              );
            })}
          </div>

          {/* Partial-data friendly Selection Form */}
          <div className="bg-[var(--side)] border border-[var(--line)] rounded-[8px] p-3.5 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3 items-end">
              <div>
                <label
                  htmlFor="sel-airflow"
                  className="block text-[12px] leading-4 font-medium text-[var(--text-2)] mb-1 whitespace-nowrap"
                >
                  Расход воздуха L, м³/ч
                </label>
                <input
                  id="sel-airflow"
                  type="number"
                  min={0}
                  step={200}
                  value={airflowStr}
                  onChange={(e) => handleAirflowChange(e.target.value)}
                  placeholder="Напр. 6500"
                  className="w-full h-8 px-2.5 text-[13px] font-mono-tech tabular-nums bg-[var(--surface)] text-[var(--text)] border border-[var(--line-2)] rounded-[6px] focus:outline-none focus:border-[var(--accent)]"
                />
              </div>

              <div>
                <label
                  htmlFor="sel-pressure"
                  className="block text-[12px] leading-4 font-medium text-[var(--text-2)] mb-1 whitespace-nowrap"
                >
                  Напор ΔP, Па <span className="text-[var(--text-3)] font-normal">(опц.)</span>
                </label>
                <input
                  id="sel-pressure"
                  type="number"
                  min={0}
                  step={20}
                  value={pressureStr}
                  onChange={(e) => handlePressureChange(e.target.value)}
                  placeholder="Уточняется"
                  className="w-full h-8 px-2.5 text-[13px] font-mono-tech tabular-nums bg-[var(--surface)] text-[var(--text)] border border-[var(--line-2)] rounded-[6px] focus:outline-none focus:border-[var(--accent)]"
                />
              </div>

              <div>
                <label
                  htmlFor="sel-execution"
                  className="block text-[12px] leading-4 font-medium text-[var(--text-2)] mb-1 whitespace-nowrap"
                >
                  Исполнение
                </label>
                <select
                  id="sel-execution"
                  value={executionFilter}
                  onChange={(e) => setExecutionFilter(e.target.value)}
                  className="w-full h-8 px-2.5 text-[13px] bg-[var(--surface)] text-[var(--text)] border border-[var(--line-2)] rounded-[6px] focus:outline-none focus:border-[var(--accent)]"
                >
                  {EXECUTIONS.map((ex) => (
                    <option key={ex} value={ex}>
                      {ex}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="sel-tag"
                  className="block text-[12px] leading-4 font-medium text-[var(--text-2)] mb-1 whitespace-nowrap"
                >
                  Система / Проект
                </label>
                <div className="flex gap-1.5">
                  <input
                    id="sel-tag"
                    type="text"
                    value={systemTag}
                    onChange={(e) => setSystemTag(e.target.value)}
                    aria-label="Обозначение системы для переноса в черновик"
                    className="w-16 h-8 px-2 text-[13px] font-mono-tech tabular-nums bg-[var(--surface)] text-[var(--text)] border border-[var(--line-2)] rounded-[6px] focus:outline-none focus:border-[var(--accent)]"
                  />
                  <select
                    value={projectId}
                    onChange={(e) => setProjectId(e.target.value)}
                    aria-label="Проект для черновика"
                    className="flex-1 min-w-0 h-8 px-2 text-[12px] bg-[var(--surface)] text-[var(--text)] border border-[var(--line-2)] rounded-[6px] focus:outline-none focus:border-[var(--accent)]"
                  >
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.shortName || p.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>

            {/* Helpful engineering notice when pressure is left blank */}
            {isPartialWithoutPressure && (
              <div className="px-3 py-2 rounded-[6px] bg-[var(--amber-soft)] border border-[var(--amber)]/30 flex items-start gap-2 text-[12px] leading-4 text-[var(--amber-text)]">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[var(--amber)]" aria-hidden="true" />
                <span>
                  <strong className="font-semibold">Режим неполных данных:</strong> напор ΔP не задан. Показаны типоразмеры по
                  расходу <span className="font-mono-tech tabular-nums">L = {parsedAirflow?.toLocaleString('ru-RU')} м³/ч</span> с рабочим диапазоном напоров
                  — можно добавить в черновик и дополнить позже.
                </span>
              </div>
            )}
          </div>

          {/* Results comparison grid (Stitch 5_selection) */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h3 className="text-[13px] font-semibold leading-5 text-[var(--text)]">
                  Подходящие типоразмеры ВЕЗА
                </h3>
                <span className="px-1.5 py-0.5 rounded-[4px] bg-[var(--side)] border border-[var(--line)] font-mono-tech text-[11px] font-semibold leading-[14px] text-[var(--text-2)] tabular-nums">
                  {matches.length}
                </span>
              </div>
              {pressureStr && (
                <button
                  type="button"
                  onClick={() => handlePressureChange('')}
                  className="text-[12px] font-medium text-[var(--accent-text)] hover:underline cursor-pointer"
                >
                  Сбросить напор ΔP
                </button>
              )}
            </div>

            {matches.length === 0 ? (
              <div className="p-6 text-center bg-[var(--surface)] border border-[var(--line)] rounded-[8px] space-y-2">
                <p className="text-[13px] font-semibold text-[var(--text)]">
                  По заданным параметрам типовых моделей не найдено
                </p>
                <p className="text-[12px] text-[var(--text-2)]">
                  Попробуйте снять ограничение по напору ΔP или выбрать «Весь каталог ВЕЗА» — инженеры ВЕЗА
                  выполнят нестандартный подбор.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    handleCategoryChange('all');
                    handlePressureChange('');
                    setExecutionFilter('Все');
                  }}
                  className="mt-1 h-7 px-3 text-[12px] font-medium text-[var(--accent-text)] bg-[var(--accent-soft)] border border-[var(--accent)]/30 rounded-[6px] cursor-pointer"
                >
                  Сбросить фильтры
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
                {matches.map(({ unit, isPartialQuery, loadPercent, pressureNote }, idx) => {
                  const isAdded = addedUnitId === unit.id;
                  const isRecommended = idx === recommendedIndex && matches.length > 0;
                  const noiseToneClass =
                    unit.noiseDb <= 0
                      ? 'text-[var(--text-3)]'
                      : unit.noiseDb <= 65
                        ? 'text-[var(--green-text)]'
                        : unit.noiseDb >= 70
                          ? 'text-[var(--amber-text)]'
                          : 'text-[var(--text)]';

                  return (
                    <article
                      key={unit.id}
                      className={`rounded-[8px] bg-[var(--surface)] p-4 flex flex-col gap-3 ${
                        isRecommended
                          ? 'border-2 border-[var(--accent)]'
                          : 'border border-[var(--line)] hover:border-[var(--line-2)]'
                      }`}
                    >
                      {/* Top status & tier pills */}
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        {isRecommended ? (
                          <span className="px-2 py-0.5 rounded-[4px] bg-[var(--accent-soft)] text-[var(--accent-text)] text-[12px] leading-4 font-medium">
                            Оптимальный · Рекомендуем
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded-[4px] bg-[var(--side)] border border-[var(--line)] text-[var(--text-2)] text-[12px] leading-4 font-medium">
                            {formatCategoryShort(unit.category)} · {unit.series}
                          </span>
                        )}

                        <span
                          className={`px-2 py-0.5 rounded-[4px] text-[12px] leading-4 font-medium ${
                            isPartialQuery
                              ? 'bg-[var(--sky-soft)] text-[var(--sky-text)]'
                              : 'bg-[var(--green-soft)] text-[var(--green-text)]'
                          }`}
                        >
                          {isPartialQuery ? 'Предварительный' : 'Подбор ОК'}
                        </span>
                      </div>

                      {/* Title & summary */}
                      <div>
                        <h4 className="text-[15px] font-semibold leading-5 text-[var(--text)]">
                          {unit.model}
                        </h4>
                        <p className="mt-1 text-[12px] leading-4 text-[var(--text-2)]">
                          {unit.summary}
                        </p>
                      </div>

                      {/* Key-value engineering parameters (Stitch 5_selection) */}
                      <div className="border-t border-[var(--line)] pt-2.5 flex flex-col gap-1.5 font-mono-tech text-[12px] leading-4 tabular-nums">
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="font-sans text-[var(--text-2)]">Расход L</span>
                          <span className="text-[var(--text)] text-right">
                            {unit.minAirflowM3h.toLocaleString('ru-RU')}–
                            {unit.maxAirflowM3h.toLocaleString('ru-RU')} м³/ч
                          </span>
                        </div>
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="font-sans text-[var(--text-2)]">Габариты Ш×В×Д</span>
                          <span className="text-[var(--text)] text-right">{unit.dimensionsMm} мм</span>
                        </div>
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="font-sans text-[var(--text-2)]">Уровень шума LwA</span>
                          <span className={`text-right ${noiseToneClass}`}>
                            {unit.noiseDb > 0 ? `${unit.noiseDb} дБА` : '—'}
                          </span>
                        </div>
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="font-sans text-[var(--text-2)]">Привод / Мощность</span>
                          <span className="text-[var(--text)] text-right">{unit.powerKw}</span>
                        </div>
                        {loadPercent !== null && (
                          <div className="flex items-baseline justify-between gap-2">
                            <span className="font-sans text-[var(--text-2)]">Загрузка по расходу</span>
                            <span className="font-semibold text-[var(--accent-text)] text-right">
                              {loadPercent}%
                            </span>
                          </div>
                        )}
                        {unit.bimFormats.length > 0 && (
                          <div className="flex items-baseline justify-between gap-2">
                            <span className="font-sans text-[var(--text-2)]">BIM-форматы</span>
                            <span className="text-[var(--text-2)] text-right">
                              {unit.bimFormats.join(', ')}
                            </span>
                          </div>
                        )}
                      </div>

                      {/* Pressure status note */}
                      <p
                        className={`text-[12px] leading-4 font-medium inline-flex items-start gap-1.5 ${
                          isPartialQuery ? 'text-[var(--amber-text)]' : 'text-[var(--green-text)]'
                        }`}
                      >
                        <span
                          className={`w-1.5 h-1.5 rounded-full shrink-0 mt-1.5 ${
                            isPartialQuery ? 'bg-[var(--amber)]' : 'bg-[var(--green)]'
                          }`}
                          aria-hidden="true"
                        />
                        <span>{pressureNote}</span>
                      </p>

                      {/* Card footer actions */}
                      <div className="mt-auto pt-2.5 border-t border-[var(--line)] flex flex-wrap items-center gap-1.5">
                        {canWrite && (
                          <button
                            type="button"
                            onClick={() => handleAddToDraft(unit)}
                            className={`flex-1 h-7 px-3 rounded-[6px] inline-flex items-center justify-center gap-1.5 text-[12px] font-medium whitespace-nowrap cursor-pointer ${
                              isRecommended || isAdded
                                ? 'border border-[var(--accent)] bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-on)]'
                                : 'border border-[var(--line-2)] bg-[var(--surface)] hover:bg-[var(--hover)] text-[var(--text)]'
                            }`}
                          >
                            {isAdded ? (
                              <>
                                <Check className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                                <span>Добавлено</span>
                              </>
                            ) : (
                              <>
                                <Plus className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                                <span>
                                  {isPartialWithoutPressure
                                    ? 'В черновик (без ΔP)'
                                    : 'В черновик заявки'}
                                </span>
                              </>
                            )}
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() =>
                            onDiscussUnitInChat(unit, parsedAirflow, parsedPressure)
                          }
                          className="h-7 px-2.5 rounded-[6px] inline-flex items-center gap-1 text-[12px] font-medium text-[var(--text)] bg-[var(--side)] hover:bg-[var(--hover)] border border-[var(--line-2)] whitespace-nowrap cursor-pointer"
                        >
                          <MessageSquare className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          <span>Обсудить</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => handleDownloadSpec(unit)}
                          aria-label={`Скачать опросный лист ${unit.model}`}
                          title={`Скачать опросный лист ${unit.model} (.txt)`}
                          className="h-7 px-2 rounded-[6px] inline-flex items-center gap-1 text-[12px] font-medium text-[var(--text-2)] hover:text-[var(--text)] hover:bg-[var(--hover)] whitespace-nowrap cursor-pointer"
                        >
                          <Download className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          <span>.txt</span>
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>

          {/* Desktop VEZA software suite reference */}
          <div className="pt-3 border-t border-[var(--line)]">
            <p className="text-[12px] leading-4 font-semibold text-[var(--text-2)] mb-2.5">
              Фирменные программы подбора и BIM-модули ВЕЗА
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {[
                {
                  name: 'ВЕЗА-Подбор ВЕРОСА',
                  desc: 'Аэродинамика, акустика, i-d диаграмма, DWG/Revit',
                  action: () => handleCategoryChange('ahu'),
                },
                {
                  name: 'FanSelect ВРАН / КРОС',
                  desc: 'Рабочие точки, подбор двигателей и ПЧ, ДУ 400/600 °C',
                  action: () => handleCategoryChange('fan'),
                },
                {
                  name: 'Клапан-Подбор + BIM',
                  desc: 'Живое сечение КПУ/КПД, потери давления, семейства .rfa',
                  action: () => handleCategoryChange('valve'),
                },
              ].map((tool) => (
                <button
                  key={tool.name}
                  type="button"
                  onClick={tool.action}
                  className="p-3 text-left bg-[var(--surface)] hover:bg-[var(--hover)] border border-[var(--line)] hover:border-[var(--line-2)] rounded-[8px] cursor-pointer group"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[13px] leading-5 font-semibold text-[var(--text)] group-hover:text-[var(--accent-text)]">
                      {tool.name}
                    </span>
                    <ExternalLink className="w-3.5 h-3.5 text-[var(--text-3)] shrink-0" aria-hidden="true" />
                  </div>
                  <p className="text-[12px] text-[var(--text-2)] mt-1 leading-4">{tool.desc}</p>
                </button>
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  );
};
