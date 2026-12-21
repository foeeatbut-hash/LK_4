import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Cpu,
  Download,
  FileText,
  Layers,
  MessageSquare,
  Package,
  Plus,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react';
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
import { formatCategoryShort } from '../../utils/hvacCalculations';
import {
  getRequirementNumericParam,
  getRequirementTextParam,
  normalizeRequirementCategory,
  runVezaSelectionModule,
  VEZA_SELECTION_MODULES,
  type VezaSelectionVariant,
} from '../../utils/vezaSelectionModule';
import { VerificationBadge } from './VerificationBadge';

const EXECUTIONS = [
  'Все',
  'Общепромышленное',
  'Уличное (У1)',
  'Дымоудаление (ДУ)',
  'Медицинское (гигиеническое)',
];

const CATEGORY_OPTIONS: Array<{ id: EquipmentCategory; label: string }> = [
  { id: 'ahu', label: 'ВЕРОСА (ЦК / ПВУ)' },
  { id: 'fan', label: 'Вентилятор (ВРАН / КРОС)' },
  { id: 'valve', label: 'Клапан (КПУ / КПД)' },
  { id: 'heater', label: 'Завеса / АВО' },
];

export interface SelectionModuleWorkspaceProps {
  project: HvacProject | null;
  catalog: VezaCatalogUnit[];
  requirements: Requirement[];
  positions: EquipmentPosition[];
  activeRequirementId?: string | null;
  canWrite: boolean;
  onSelectRequirement: (requirementId: string) => void;
  onCreateManualRequirement: (input: {
    projectId: string;
    systemTag: string;
    category: EquipmentCategory;
    airflowM3h: number;
    pressurePa?: number;
    execution?: string;
  }) => Promise<Requirement | null>;
  onAcceptVariant: (input: {
    requirementId: string;
    unitId: string;
    preferredExecution?: string;
  }) => Promise<EquipmentPosition | null>;
  onReopenStaleRequirement: (requirementId: string) => Promise<void>;
  onUpdatePositionAccessories: (positionId: string, accessories: Accessory[]) => Promise<void>;
  onAddPositionToDraft: (item: Omit<RequestEquipmentItem, 'id'>, projectId: string) => void;
  onDiscussPositionInChat: (pos: EquipmentPosition) => void;
}

export const SelectionModuleWorkspace: React.FC<SelectionModuleWorkspaceProps> = ({
  project,
  catalog,
  requirements,
  positions,
  activeRequirementId,
  canWrite,
  onSelectRequirement,
  onCreateManualRequirement,
  onAcceptVariant,
  onReopenStaleRequirement,
  onUpdatePositionAccessories,
  onAddPositionToDraft,
  onDiscussPositionInChat,
}) => {
  const [executionOverride, setExecutionOverride] = useState<string>('Все');
  const [acceptingUnitId, setAcceptingUnitId] = useState<string | null>(null);
  const [justAcceptedPositionId, setJustAcceptedPositionId] = useState<string | null>(null);
  const [expandedPosId, setExpandedPosId] = useState<string | null>(null);
  const [showNewReqForm, setShowNewReqForm] = useState(false);

  // Manual new requirement fields
  const [newTag, setNewTag] = useState('П2');
  const [newCategory, setNewCategory] = useState<EquipmentCategory>('ahu');
  const [newAirflow, setNewAirflow] = useState('4500');
  const [newPressure, setNewPressure] = useState('320');
  const [newExec, setNewExec] = useState('Все');
  const [manualError, setManualError] = useState<string | null>(null);

  const projectRequirements = useMemo(
    () => (project ? requirements.filter((r) => r.projectId === project.id) : requirements),
    [requirements, project],
  );
  const projectPositions = useMemo(
    () => (project ? positions.filter((p) => p.projectId === project.id) : positions),
    [positions, project],
  );

  const selectedRequirement = useMemo(() => {
    if (activeRequirementId) {
      const exact = projectRequirements.find((r) => r.id === activeRequirementId);
      if (exact) return exact;
    }
    return (
      projectRequirements.find((r) => r.state === 'waiting' || r.state === 'stale') ??
      projectRequirements[0] ??
      null
    );
  }, [projectRequirements, activeRequirementId]);

  useEffect(() => {
    if (selectedRequirement) {
      const reqExec = getRequirementTextParam(selectedRequirement, 'execution');
      setExecutionOverride(reqExec || 'Все');
    }
  }, [selectedRequirement?.id]);

  const moduleResponse = useMemo(() => {
    if (!selectedRequirement) return null;
    return runVezaSelectionModule(
      {
        requirement: selectedRequirement,
        preferredExecution: executionOverride !== 'Все' ? executionOverride : undefined,
      },
      catalog,
    );
  }, [selectedRequirement, executionOverride, catalog]);

  const handleAccept = async (variant: VezaSelectionVariant) => {
    if (!selectedRequirement) return;
    setAcceptingUnitId(variant.unitId);
    try {
      const pos = await onAcceptVariant({
        requirementId: selectedRequirement.id,
        unitId: variant.unitId,
        preferredExecution: executionOverride !== 'Все' ? executionOverride : undefined,
      });
      if (pos) {
        setJustAcceptedPositionId(pos.id);
        setExpandedPosId(pos.id);
      }
    } finally {
      setAcceptingUnitId(null);
    }
  };

  const handleCreateManual = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!project) return;
    const L = Number(newAirflow);
    const P = newPressure.trim() ? Number(newPressure) : undefined;
    if (!Number.isFinite(L) || L <= 0) {
      setManualError('Укажите положительный расход воздуха L (м³/ч).');
      return;
    }
    setManualError(null);
    const created = await onCreateManualRequirement({
      projectId: project.id,
      systemTag: newTag.trim() || 'П2',
      category: newCategory,
      airflowM3h: L,
      pressurePa: P && P > 0 ? P : undefined,
      execution: newExec !== 'Все' ? newExec : undefined,
    });
    if (created) {
      onSelectRequirement(created.id);
      setShowNewReqForm(false);
    }
  };

  const handleDownloadPositionDoc = (pos: EquipmentPosition, docLabel: string, kind: string) => {
    const lines = [
      `ДОКУМЕНТ ПОДБОРА ОБОРУДОВАНИЯ ВЕЗА (${kind.toUpperCase()})`,
      `Документ: ${docLabel}`,
      `Система: ${pos.systemTag}`,
      `Модель: ${pos.model || '—'} (${pos.series || 'ВЕЗА'})`,
      `Исполнение: ${pos.execution || 'Общепромышленное'}`,
      `Рабочая точка: L = ${pos.operatingPoint?.airflowM3h ?? '—'} м³/ч${pos.operatingPoint?.pressurePa ? `, Pсв = ${pos.operatingPoint.pressurePa} Па` : ' (напор уточняется)'}`,
      `Габариты: ${pos.operatingPoint?.dimensionsMm || '—'} мм · Шум: ${pos.operatingPoint?.noiseDbA ?? '—'} дБА`,
      `Требование: ${pos.requirementId || '—'} · ред. ${pos.requirementRevision ?? 1}`,
      `Модуль: ${pos.moduleName || 'ВЕЗА'} ${pos.moduleVersion || ''} · каталог ${pos.catalogVersion || ''}`,
      `Комплектующие:`,
      ...pos.accessories
        .filter((a) => a.needed)
        .map((a) => ` - ${a.name} (${a.model || 'ВЕЗА'}): ${a.qty} ${a.unit}`),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `veza-${pos.systemTag.toLowerCase()}-${kind}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleSendPositionToDraft = (pos: EquipmentPosition) => {
    const cat = normalizeRequirementCategory(pos.variants?.[0]?.category ?? pos.kind);
    onAddPositionToDraft(
      {
        systemTag: pos.systemTag,
        category: cat,
        modelHint: pos.model,
        airflowM3h: pos.operatingPoint?.airflowM3h,
        pressurePa: pos.operatingPoint?.pressurePa,
        execution: (pos.execution as ExecutionType) || 'Общепромышленное',
        heaterType: cat === 'ahu' ? 'Водяной' : undefined,
        quantity: pos.qty,
        notes: `Позиция из модуля ${pos.moduleName ?? 'ВЕЗА'} ${pos.moduleVersion ?? ''} (кат. ${pos.catalogVersion ?? ''}), требование ред. ${pos.requirementRevision ?? 1}.`,
      },
      pos.projectId,
    );
  };

  return (
    <div className="@container space-y-5">
      {/* Top 2-column grid: Requirements queue + Active VEZA Selection Module */}
      <div className="grid grid-cols-1 @[840px]:grid-cols-[260px_minmax(0,1fr)] gap-4 items-start">
        {/* Left: Project Requirements List */}
        <section
          aria-label="Требования к оборудованию"
          data-testid="requirements-list"
          className="bg-[var(--surface)] border border-[var(--line)] rounded-xl overflow-hidden"
        >
          <div className="px-3.5 py-2.5 bg-[var(--side)] border-b border-[var(--line)] flex items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-semibold text-[var(--text)]">
                Требования ({projectRequirements.length})
              </h3>
              <p className="text-[11px] text-[var(--text-3)]">
                Из расчётов ОВиК или вручную
              </p>
            </div>
            {canWrite && project && (
              <button
                type="button"
                onClick={() => setShowNewReqForm((v) => !v)}
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-[var(--accent-text)] bg-[var(--accent-soft)] hover:bg-[var(--sel)] rounded-md cursor-pointer"
              >
                <Plus className="w-3 h-3" aria-hidden="true" />
                <span>Новое</span>
              </button>
            )}
          </div>

          {showNewReqForm && project && (
            <form
              onSubmit={(e) => void handleCreateManual(e)}
              className="p-3 border-b border-[var(--line)] bg-[var(--side)]/60 space-y-2 text-xs"
            >
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  value={newTag}
                  onChange={(e) => setNewTag(e.target.value)}
                  placeholder="Система (П2)"
                  aria-label="Система для требования"
                  className="h-8 px-2 font-mono-tech bg-[var(--surface)] border border-[var(--line-2)] rounded text-[var(--text)]"
                />
                <select
                  value={newCategory}
                  onChange={(e) => setNewCategory(e.target.value as EquipmentCategory)}
                  aria-label="Вид оборудования"
                  className="h-8 px-1.5 bg-[var(--surface)] border border-[var(--line-2)] rounded text-[var(--text)]"
                >
                  {CATEGORY_OPTIONS.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label}
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  value={newAirflow}
                  onChange={(e) => setNewAirflow(e.target.value)}
                  placeholder="L, м³/ч"
                  aria-label="Расход воздуха для требования"
                  className="h-8 px-2 font-mono-tech bg-[var(--surface)] border border-[var(--line-2)] rounded text-[var(--text)]"
                />
                <input
                  type="number"
                  value={newPressure}
                  onChange={(e) => setNewPressure(e.target.value)}
                  placeholder="Pсв, Па (опц.)"
                  aria-label="Напор для требования"
                  className="h-8 px-2 font-mono-tech bg-[var(--surface)] border border-[var(--line-2)] rounded text-[var(--text)]"
                />
              </div>
              <select
                value={newExec}
                onChange={(e) => setNewExec(e.target.value)}
                aria-label="Исполнение требования"
                className="w-full h-8 px-2 bg-[var(--surface)] border border-[var(--line-2)] rounded text-[var(--text)]"
              >
                {EXECUTIONS.map((ex) => (
                  <option key={ex} value={ex}>
                    {ex}
                  </option>
                ))}
              </select>
              {manualError && (
                <p role="alert" className="text-[11px] text-[var(--rose-text)]">
                  {manualError}
                </p>
              )}
              <div className="flex justify-end gap-1.5">
                <button
                  type="button"
                  onClick={() => setShowNewReqForm(false)}
                  className="px-2 py-1 text-[11px] text-[var(--text-2)] hover:text-[var(--text)] cursor-pointer"
                >
                  Отмена
                </button>
                <button
                  type="submit"
                  className="px-2.5 py-1 text-[11px] font-semibold bg-[var(--accent)] text-[var(--accent-on)] rounded cursor-pointer"
                >
                  Создать
                </button>
              </div>
            </form>
          )}

          {projectRequirements.length === 0 ? (
            <div className="p-4 text-center text-xs text-[var(--text-2)] space-y-1.5">
              <p>В проекте пока нет требований к оборудованию.</p>
              <p className="text-[11px] text-[var(--text-3)]">
                Нажмите «Отдать → В подбор ВЕЗА» в любом расчёте или создайте требование вручную.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-[var(--line)]">
              {projectRequirements.map((req) => {
                const active = selectedRequirement?.id === req.id;
                const L = getRequirementNumericParam(req, 'airflowM3h');
                const P = getRequirementNumericParam(req, 'pressurePa');
                const cat = normalizeRequirementCategory(req.category);
                const stateMeta =
                  req.state === 'stale'
                    ? { label: 'Устарело', dot: 'bg-[var(--amber)]', text: 'text-[var(--amber-text)]' }
                    : req.state === 'selected'
                      ? { label: 'Подобрано', dot: 'bg-[var(--green)]', text: 'text-[var(--green-text)]' }
                      : { label: 'Ждёт подбора', dot: 'bg-[var(--sky)]', text: 'text-[var(--sky-text)]' };

                return (
                  <button
                    key={req.id}
                    type="button"
                    data-testid={`requirement-item-${req.systemTag}`}
                    onClick={() => onSelectRequirement(req.id)}
                    className={`w-full text-left px-3.5 py-2.5 transition-colors cursor-pointer ${
                      active ? 'bg-[var(--sel)]' : 'hover:bg-[var(--hover)]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 min-w-0">
                        <span className="font-mono-tech text-xs font-semibold text-[var(--text)]">
                          {req.systemTag}
                        </span>
                        <span className="text-[11px] text-[var(--text-3)] truncate">
                          {formatCategoryShort(cat)} · ред. {req.revision ?? 1}
                        </span>
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 text-[10px] font-medium shrink-0 ${stateMeta.text}`}
                      >
                        <span className={`w-1.5 h-1.5 rounded-full ${stateMeta.dot}`} aria-hidden="true" />
                        {stateMeta.label}
                      </span>
                    </div>
                    <p className="text-xs font-mono-tech text-[var(--text-2)] mt-1">
                      L = {L ? L.toLocaleString('ru-RU') : '—'} м³/ч
                      {P ? ` · Pсв = ${P} Па` : ' · без ΔP'}
                    </p>
                    {req.sourceCalcTitle && (
                      <p className="text-[10px] text-[var(--text-3)] mt-0.5 truncate">
                        из «{req.sourceCalcTitle}» · ред. {req.sourceCalcRevision ?? 1}
                      </p>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* Right: External VEZA Selection Module Panel */}
        <section
          aria-label="Модуль подбора ВЕЗА"
          data-testid="veza-module-panel"
          className="bg-[var(--surface)] border border-[var(--line)] rounded-xl overflow-hidden min-w-0"
        >
          {!selectedRequirement || !moduleResponse ? (
            <div className="p-8 text-center space-y-2">
              <SlidersHorizontal className="w-6 h-6 text-[var(--text-3)] mx-auto" aria-hidden="true" />
              <p className="text-sm font-semibold text-[var(--text)]">
                Выберите требование для запуска модуля подбора ВЕЗА
              </p>
              <p className="text-xs text-[var(--text-2)] max-w-md mx-auto">
                Из расчёта аэродинамики или нагрева нажмите «Отдать ▾ → В подбор ВЕЗА (требование)» — модуль сразу откроется с рабочей точкой системы.
              </p>
            </div>
          ) : (
            <div>
              {/* Module Header (external contract metadata) */}
              <div className="px-4 py-3 bg-[var(--side)] border-b border-[var(--line)] flex flex-wrap items-center justify-between gap-2.5">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--text)]">
                      <Cpu className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />
                      {moduleResponse.moduleName}
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-[var(--surface)] border border-[var(--line-2)] font-mono-tech text-[10px] text-[var(--text-2)]">
                      {moduleResponse.moduleVersion} · кат. {moduleResponse.catalogVersion}
                    </span>
                    <span className="px-1.5 py-0.5 rounded border border-[var(--line-2)] text-[10px] text-[var(--text-2)]">
                      {moduleResponse.isExample
                        ? 'пример данных — до подключения программ подбора ВЕЗА'
                        : `примерный расчёт по каталогу ВЕЗА, издание ${moduleResponse.catalogEdition}`}
                    </span>
                  </div>
                  <p className="text-[11px] text-[var(--text-2)] mt-0.5">
                    Требование <strong className="font-mono-tech text-[var(--text)]">{selectedRequirement.systemTag}</strong> · ред. {selectedRequirement.revision ?? 1}
                    {selectedRequirement.sourceCalcTitle
                      ? ` · источник: ${selectedRequirement.sourceCalcTitle} (ред. ${selectedRequirement.sourceCalcRevision ?? 1})`
                      : ''}
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <label className="text-[11px] text-[var(--text-3)]" htmlFor="mod-exec-filter">
                    Исполнение:
                  </label>
                  <select
                    id="mod-exec-filter"
                    value={executionOverride}
                    onChange={(e) => setExecutionOverride(e.target.value)}
                    className="h-8 px-2 text-xs bg-[var(--surface)] text-[var(--text)] border border-[var(--line-2)] rounded-md"
                  >
                    {EXECUTIONS.map((ex) => (
                      <option key={ex} value={ex}>
                        {ex}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Stale banner if source calc updated */}
              {selectedRequirement.state === 'stale' && (
                <div
                  role="status"
                  data-testid="requirement-stale-banner"
                  className="px-4 py-2.5 bg-[var(--amber-soft)] border-b border-[var(--amber)]/30 flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--amber-text)]"
                >
                  <span className="inline-flex items-center gap-1.5 font-medium">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>
                      {selectedRequirement.staleReason ||
                        'Исходный расчёт обновился — требование и позиция требуют переподбора.'}
                    </span>
                  </span>
                  {canWrite && (
                    <button
                      type="button"
                      data-testid="reopen-stale-requirement-btn"
                      onClick={() => void onReopenStaleRequirement(selectedRequirement.id)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold bg-[var(--surface)] text-[var(--text)] border border-[var(--line-2)] rounded-md hover:bg-[var(--hover)] cursor-pointer"
                    >
                      <RefreshCw className="w-3 h-3" aria-hidden="true" />
                      <span>Обновить из расчёта</span>
                    </button>
                  )}
                </div>
              )}

              {/* Requirement Input Params Strip */}
              <div className="px-4 py-2.5 border-b border-[var(--line)] flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs bg-[var(--surface)]">
                {selectedRequirement.params
                  .filter((p) => p.key !== 'noiseLimitDbA')
                  .map((p) => (
                    <span key={p.key} className="inline-flex items-center gap-1.5">
                      <span className="text-[var(--text-3)]">
                        {p.key === 'airflowM3h'
                          ? 'L ='
                          : p.key === 'pressurePa'
                            ? 'Pсв ='
                            : p.key === 'heatKw'
                              ? 'Qнагр ='
                              : p.key === 'coolKw'
                                ? 'Qохл ='
                                : `${p.key}:`}
                      </span>
                      <span className="font-mono-tech font-semibold text-[var(--text)]">
                        {typeof p.value === 'number' ? p.value.toLocaleString('ru-RU') : p.value}
                        {p.unit ? ` ${p.unit}` : ''}
                      </span>
                      <span className="text-[10px] text-[var(--text-3)]">({p.source.label})</span>
                    </span>
                  ))}
                {selectedRequirement.limits.length > 0 && (
                  <span className="text-[11px] text-[var(--text-2)]">
                    · Ограничения: {selectedRequirement.limits.join('; ')}
                  </span>
                )}
              </div>

              {/* Variants returned by VEZA Selection Module */}
              <div className="p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-[var(--text)]">
                    Варианты модуля ({moduleResponse.variants.length})
                  </p>
                  <span className="text-[11px] text-[var(--text-3)]">
                    Контракт: {VEZA_SELECTION_MODULES[normalizeRequirementCategory(selectedRequirement.category)].shortName} → позиция с комплектующими и BIM
                  </span>
                </div>

                {moduleResponse.variants.map((variant, idx) => {
                  const isAccepting = acceptingUnitId === variant.unitId;
                  const alreadySelectedModel =
                    selectedRequirement.state === 'selected' &&
                    projectPositions.some(
                      (p) =>
                        p.requirementId === selectedRequirement.id &&
                        p.model === variant.model &&
                        p.state !== 'stale',
                    );

                  return (
                    <article
                      key={variant.unitId}
                      data-testid={`module-variant-${idx}`}
                      className={`rounded-lg border p-3.5 space-y-2.5 transition-colors ${
                        variant.recommended
                          ? 'border-[var(--accent)]/50 bg-[var(--accent-soft)]/20'
                          : 'border-[var(--line)] bg-[var(--surface)]'
                      }`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <h4 className="text-sm font-semibold text-[var(--text)]">
                              {variant.model}
                            </h4>
                            {variant.recommended && (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[var(--accent-soft)] text-[var(--accent-text)] text-[10px] font-semibold">
                                <Sparkles className="w-2.5 h-2.5" aria-hidden="true" />
                                Рекомендовано ({variant.matchScore}%)
                              </span>
                            )}
                            {!variant.recommended && (
                              <span className="text-[11px] font-mono-tech text-[var(--text-3)]">
                                Совпадение {variant.matchScore}%
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-[var(--text-2)] mt-0.5">{variant.reason}</p>
                        </div>

                        {canWrite && (
                          <button
                            type="button"
                            disabled={isAccepting}
                            data-testid={
                              idx === 0
                                ? 'accept-selection-variant-btn'
                                : `accept-selection-variant-btn-${idx}`
                            }
                            onClick={() => void handleAccept(variant)}
                            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                              alreadySelectedModel
                                ? 'bg-[var(--green-soft)] text-[var(--green-text)] border border-[var(--green)]/30'
                                : variant.recommended
                                  ? 'bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-on)]'
                                  : 'bg-[var(--surface)] hover:bg-[var(--hover)] text-[var(--text)] border border-[var(--line-2)]'
                            }`}
                          >
                            <Check className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>
                              {isAccepting
                                ? 'Сохраняем…'
                                : alreadySelectedModel
                                  ? `Принято в ${selectedRequirement.systemTag}`
                                  : `Принять в позицию ${selectedRequirement.systemTag}`}
                            </span>
                          </button>
                        )}
                      </div>

                      {/* Operating point metrics */}
                      <div className="grid grid-cols-2 @[640px]:grid-cols-4 gap-2 py-2 border-y border-[var(--line)] text-xs">
                        <div>
                          <span className="text-[10px] text-[var(--text-3)] block">Рабочая точка</span>
                          <span className="font-mono-tech font-medium text-[var(--text)]">
                            {variant.operatingPoint.airflowM3h.toLocaleString('ru-RU')} м³/ч
                            {variant.operatingPoint.pressurePa
                              ? ` · ${variant.operatingPoint.pressurePa} Па`
                              : ' (без ΔP)'}
                          </span>
                        </div>
                        <div>
                          <span className="text-[10px] text-[var(--text-3)] block">Габариты Ш×В×Д</span>
                          <span className="font-mono-tech font-medium text-[var(--text)]">
                            {variant.operatingPoint.dimensionsMm} мм
                          </span>
                        </div>
                        <div>
                          <span className="text-[10px] text-[var(--text-3)] block">Привод / мощность</span>
                          <span className="font-mono-tech font-medium text-[var(--text)]">
                            {variant.operatingPoint.motorPowerKw}
                          </span>
                        </div>
                        <div>
                          <span className="text-[10px] text-[var(--text-3)] block">Шум / Загрузка</span>
                          <span className="font-mono-tech font-medium text-[var(--text)]">
                            {variant.operatingPoint.noiseDbA} дБА
                            {variant.operatingPoint.loadPercent !== null &&
                            variant.operatingPoint.loadPercent !== undefined
                              ? ` · ${variant.operatingPoint.loadPercent}%`
                              : ''}
                          </span>
                        </div>
                      </div>

                      {/* Accessories & Docs summary */}
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--text-2)]">
                        <span className="inline-flex items-center gap-1.5">
                          <Package className="w-3.5 h-3.5 text-[var(--text-3)]" aria-hidden="true" />
                          Комплектующие ({variant.accessories.length}):{' '}
                          {variant.accessories.map((a) => a.model || a.name).join(', ')}
                        </span>
                        <span className="inline-flex items-center gap-1.5 font-mono-tech text-[10px] text-[var(--text-3)]">
                          <FileText className="w-3 h-3" aria-hidden="true" />
                          {variant.docs.map((d) => d.kind.toUpperCase()).join(' · ')}
                        </span>
                      </div>
                    </article>
                  );
                })}
              </div>
            </div>
          )}
        </section>
      </div>

      {/* Bottom: Project Equipment Positions (Позиции проекта) */}
      <section
        aria-label="Позиции оборудования проекта"
        data-testid="positions-list"
        className="space-y-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-[var(--text)] flex items-center gap-2">
              <Layers className="w-4 h-4 text-[var(--accent)]" aria-hidden="true" />
              <span>Позиции оборудования проекта ({projectPositions.length})</span>
            </h3>
            <p className="text-xs text-[var(--text-2)]">
              Каждая позиция хранит требование, редакцию, версию модуля и каталога ВЕЗА, комплектующие и BIM-документы
            </p>
          </div>
        </div>

        {projectPositions.length === 0 ? (
          <div className="p-5 rounded-xl border border-dashed border-[var(--line-2)] bg-[var(--side)]/50 text-center text-xs text-[var(--text-2)]">
            Подобранных позиций в этом проекте пока нет. Примите любой вариант из модуля подбора выше — позиция появится здесь.
          </div>
        ) : (
          <div className="space-y-3">
            {projectPositions.map((pos) => {
              const isExpanded = expandedPosId === pos.id || justAcceptedPositionId === pos.id;
              const isStale = pos.state === 'stale';
              const isPrelim = pos.state === 'preliminary';

              return (
                <article
                  key={pos.id}
                  data-testid={`position-card-${pos.systemTag}`}
                  className={`rounded-xl border p-4 space-y-3 bg-[var(--surface)] transition-colors ${
                    isStale
                      ? 'border-[var(--amber)]/60'
                      : justAcceptedPositionId === pos.id
                        ? 'border-[var(--accent)]/60'
                        : 'border-[var(--line)]'
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="px-2 py-0.5 rounded bg-[var(--side)] border border-[var(--line-2)] font-mono-tech text-xs font-bold text-[var(--text)]">
                          {pos.systemTag}
                        </span>
                        <h4 className="text-[15px] font-semibold text-[var(--text)]">
                          {pos.model}
                        </h4>
                        <span
                          data-testid={`position-state-${pos.systemTag}`}
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium ${
                            isStale
                              ? 'bg-[var(--amber-soft)] text-[var(--amber-text)]'
                              : isPrelim
                                ? 'bg-[var(--sky-soft)] text-[var(--sky-text)]'
                                : 'bg-[var(--green-soft)] text-[var(--green-text)]'
                          }`}
                        >
                          <span
                            className={`w-1.5 h-1.5 rounded-full ${
                              isStale
                                ? 'bg-[var(--amber)]'
                                : isPrelim
                                  ? 'bg-[var(--sky)]'
                                  : 'bg-[var(--green)]'
                            }`}
                            aria-hidden="true"
                          />
                          {isStale
                            ? 'Требует пересчёта'
                            : isPrelim
                              ? 'Предварительно (без ΔP)'
                              : 'Подобрано'}
                        </span>
                        <VerificationBadge
                          status={pos.verification}
                          record={pos.verificationRecord}
                          compact
                          testId={`position-ver-${pos.systemTag}`}
                        />
                      </div>

                      <p className="text-xs text-[var(--text-2)]">
                        {pos.kind} · {pos.execution || 'Общепромышленное'} ·{' '}
                        <span className="font-mono-tech">
                          L = {pos.operatingPoint?.airflowM3h.toLocaleString('ru-RU') ?? '—'} м³/ч
                          {pos.operatingPoint?.pressurePa
                            ? `, Pсв = ${pos.operatingPoint.pressurePa} Па`
                            : ''}
                        </span>
                      </p>

                      {/* Traceability metadata strip */}
                      <p className="text-[11px] text-[var(--text-3)] flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span>
                          Требование {pos.systemTag} · ред. {pos.requirementRevision ?? 1}
                        </span>
                        {pos.sourceCalcRevision && (
                          <span>· расчёт ред. {pos.sourceCalcRevision}</span>
                        )}
                        {pos.moduleName && (
                          <span className="font-mono-tech">
                            · {pos.moduleName} {pos.moduleVersion} (кат. {pos.catalogVersion})
                          </span>
                        )}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      {isStale && pos.requirementId && canWrite && (
                        <button
                          type="button"
                          onClick={() => {
                            void onReopenStaleRequirement(pos.requirementId!);
                            onSelectRequirement(pos.requirementId!);
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold bg-[var(--amber-soft)] text-[var(--amber-text)] border border-[var(--amber)]/40 rounded-md cursor-pointer"
                        >
                          <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Переподобрать</span>
                        </button>
                      )}
                      {canWrite && (
                        <button
                          type="button"
                          onClick={() => handleSendPositionToDraft(pos)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-on)] rounded-md cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>В заявку</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onDiscussPositionInChat(pos)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-[var(--side)] hover:bg-[var(--hover)] text-[var(--text)] border border-[var(--line-2)] rounded-md cursor-pointer"
                      >
                        <MessageSquare className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Обсудить</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setExpandedPosId(isExpanded ? null : pos.id)}
                        className="px-2 py-1.5 text-xs text-[var(--text-2)] hover:text-[var(--text)] hover:bg-[var(--hover)] rounded-md cursor-pointer"
                      >
                        {isExpanded ? 'Свернуть' : 'Состав и BIM'}
                      </button>
                    </div>
                  </div>

                  {isStale && pos.staleReason && (
                    <div className="px-3 py-2 rounded-lg bg-[var(--amber-soft)] text-xs text-[var(--amber-text)] flex items-center gap-2">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>{pos.staleReason}</span>
                    </div>
                  )}

                  {pos.verificationRecord?.status === 'corrected' &&
                    pos.verificationRecord.correctionDiff && (
                      <div className="px-3 py-2 rounded-lg bg-[var(--accent-soft)]/50 border border-[var(--accent)]/30 text-xs text-[var(--text)]">
                        <span className="font-semibold text-[var(--accent-text)]">
                          Исправлено инженером ВЕЗА ({pos.verificationRecord.reviewedBy}):
                        </span>{' '}
                        {pos.verificationRecord.correctionDiff.changes.join('; ')}
                      </div>
                    )}

                  {pos.verificationRecord?.status === 'rejected' && (
                    <div className="px-3 py-2 rounded-lg bg-[var(--rose-soft)] border border-[var(--rose)]/35 text-xs text-[var(--rose-text)]">
                      <span className="font-semibold">Отклонено инженером ВЕЗА:</span>{' '}
                      {pos.verificationRecord.decisionNote}
                      {pos.verificationRecord.rejectionHint
                        ? ` · Рекомендация: ${pos.verificationRecord.rejectionHint}`
                        : ''}
                    </div>
                  )}

                  {isExpanded && (
                    <div className="pt-3 border-t border-[var(--line)] grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                      {/* Accessories */}
                      <div className="space-y-2">
                        <p className="font-semibold text-[var(--text)] flex items-center gap-1.5">
                          <Package className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />
                          Комплектующие позиции ({pos.accessories.filter((a) => a.needed).length}/{pos.accessories.length})
                        </p>
                        <div className="space-y-1.5">
                          {pos.accessories.map((acc) => (
                            <label
                              key={acc.id}
                              className="flex items-start justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-[var(--side)] border border-[var(--line)] cursor-pointer"
                            >
                              <span className="flex items-start gap-2 min-w-0">
                                <input
                                  type="checkbox"
                                  disabled={!canWrite}
                                  checked={acc.needed}
                                  onChange={() => {
                                    const next = pos.accessories.map((a) =>
                                      a.id === acc.id ? { ...a, needed: !a.needed } : a,
                                    );
                                    void onUpdatePositionAccessories(pos.id, next);
                                  }}
                                  className="mt-0.5 accent-[var(--accent)]"
                                />
                                <span className="min-w-0">
                                  <span
                                    className={`block font-medium ${
                                      acc.needed ? 'text-[var(--text)]' : 'text-[var(--text-3)] line-through'
                                    }`}
                                  >
                                    {acc.name}
                                  </span>
                                  <span className="text-[11px] font-mono-tech text-[var(--text-3)]">
                                    {acc.model || 'ВЕЗА'} · {acc.qty} {acc.unit}
                                    {acc.massKg ? ` · ${acc.massKg} кг` : ''}
                                  </span>
                                </span>
                              </span>
                            </label>
                          ))}
                        </div>
                      </div>

                      {/* Docs & Alternative Variants */}
                      <div className="space-y-3">
                        <div className="space-y-1.5">
                          <p className="font-semibold text-[var(--text)] flex items-center gap-1.5">
                            <FileText className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />
                            Документы и BIM-файлы ({pos.docs.length})
                          </p>
                          <div className="flex flex-wrap gap-1.5">
                            {pos.docs.map((doc) => (
                              <button
                                key={`${doc.kind}-${doc.url}`}
                                type="button"
                                onClick={() =>
                                  handleDownloadPositionDoc(
                                    pos,
                                    doc.label || doc.kind.toUpperCase(),
                                    doc.kind,
                                  )
                                }
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[var(--side)] hover:bg-[var(--hover)] border border-[var(--line-2)] text-[11px] text-[var(--text)] cursor-pointer"
                              >
                                <Download className="w-3 h-3 text-[var(--accent)]" aria-hidden="true" />
                                <span>{doc.label || doc.kind.toUpperCase()}</span>
                              </button>
                            ))}
                          </div>
                        </div>

                        {pos.variants && pos.variants.length > 1 && (
                          <div className="space-y-1.5">
                            <p className="font-semibold text-[var(--text)]">
                              Рассмотренные варианты модуля
                            </p>
                            <ul className="space-y-1 text-[11px] text-[var(--text-2)]">
                              {pos.variants.map((v) => (
                                <li
                                  key={v.unitId}
                                  className="px-2.5 py-1.5 rounded bg-[var(--side)] border border-[var(--line)] flex items-center justify-between gap-2"
                                >
                                  <span className="min-w-0">
                                    <strong className="text-[var(--text)]">{v.model}</strong>
                                    {' — '}
                                    {v.reason}
                                  </span>
                                  {v.model === pos.model && (
                                    <span className="text-[10px] font-semibold text-[var(--accent-text)] shrink-0">
                                      выбран
                                    </span>
                                  )}
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};
