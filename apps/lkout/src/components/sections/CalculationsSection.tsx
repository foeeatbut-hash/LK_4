import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useWorkspaceDirty } from '../cabinet/workspace/WorkspacePaneContext';
import { stableSerialize } from '../../utils/dirtyCompare';
import {
  AlertTriangle,
  Archive,
  ArrowRight,
  BookmarkPlus,
  Calculator,
  Check,
  ChevronDown,
  CircleDashed,
  ClipboardPaste,
  Database,
  Download,
  Droplets,
  FileText,
  Flame,
  Home,
  Lock,
  MessageSquare,
  MoreHorizontal,
  Plus,
  RefreshCw,
  Send,
  SlidersHorizontal,
  Sparkles,
  Unlink,
  Wind,
  X,
} from 'lucide-react';
import type {
  CalcField,
  CalcProgram,
  CalcRevisionSnapshot,
  FieldSource,
  HvacProject,
  HvacSystem,
  RequestEquipmentItem,
  Room,
  SavedCalculation,
  VezaCatalogUnit,
} from '../../types/hvac';
import {
  CALC_MODE_META,
  CALC_PROGRAMS,
  CALC_STATE_META,
  ESTIMATE_SOURCE,
  MANUAL_SOURCE,
  buildInitialFieldsForProgram,
  deriveCalcMode,
  deriveCalcState,
  detectSourceDrifts,
  fieldsToValueMap,
  getCalcProgramById,
  getCalcProgramByLegacyKind,
  getCompatibleSourcesForField,
  type CalcContext,
  type SourceCandidate,
  type SourceDrift,
} from '../../utils/calcCore';
import {
  STANDARD_FITTING_ZETA,
  getCoolantProperties,
  type CoolantPresetId,
} from '../../utils/hvacCalculations';
import { formatRelativeTimeRu } from '../../utils/timeFormat';
import { CalcFieldControl } from './calc/CalcFieldControl';
import { CalcInspectorPanel } from './calc/CalcInspectorPanel';
import { CalcTableEditor } from './calc/CalcTableEditor';
import { MollierIdChart } from './calc/MollierIdChart';
import { ModalRoot } from '../ModalRoot';

const DRAFT_STORAGE_KEY = 'veza_calc_draft_v14';

interface CalculationsSectionProps {
  projects: HvacProject[];
  rooms: Room[];
  systems: HvacSystem[];
  catalog: VezaCatalogUnit[];
  calculations: SavedCalculation[];
  activeProjectId?: string | null;
  initialProgram?: CalcProgram;
  canWrite?: boolean;
  compact?: boolean;
  onSaveCalculation: (
    calc: Omit<SavedCalculation, 'id' | 'createdAt'> & { id?: string },
  ) => Promise<SavedCalculation | null>;
  onApplyToSystem: (params: {
    projectId: string;
    systemTag: string;
    calcId?: string;
    programTitle: string;
    revision: number;
    preliminary?: boolean;
    airflowM3h?: number;
    pressurePa?: number;
    heatKw?: number;
    coolKw?: number;
  }) => Promise<void>;
  onArchiveCalculation: (calcId: string, archived: boolean) => Promise<void>;
  onDetachCalculation: (calcId: string) => Promise<void>;
  onTransferToDraft: (
    item: Omit<RequestEquipmentItem, 'id'>,
    projectId: string,
    mode: 'without-pressure' | 'with-pressure',
  ) => void;
  onOpenSelectionWithAirflow: (airflowM3h: number, pressurePa?: number) => void;
  onCreateSelectionRequirement?: (params: {
    projectId: string;
    systemTag: string;
    category?: 'ahu' | 'fan' | 'valve' | 'heater';
    airflowM3h: number;
    pressurePa?: number;
    heatKw?: number;
    coolKw?: number;
    sourceCalcId?: string;
    sourceCalcTitle: string;
    sourceCalcRevision: number;
    preliminary?: boolean;
  }) => Promise<void>;
  onOpenSettingsBeside?: (projectId: string, group?: 'climate' | 'rooms' | 'systems' | 'rules') => void;
  onSendCalcToChat?: (projectId: string, summaryText: string) => void;
}

function getProgramIcon(id: CalcProgram) {
  switch (id) {
    case 'aero':
      return Wind;
    case 'heatCool':
      return Flame;
    case 'airExchange':
      return Home;
    case 'id':
      return Droplets;
    default:
      return Calculator;
  }
}

export const CalculationsSection: React.FC<CalculationsSectionProps> = ({
  projects,
  rooms,
  systems,
  catalog,
  calculations,
  activeProjectId,
  initialProgram,
  canWrite = true,
  compact = false,
  onSaveCalculation,
  onApplyToSystem,
  onArchiveCalculation,
  onDetachCalculation,
  onTransferToDraft,
  onOpenSelectionWithAirflow,
  onCreateSelectionRequirement,
  onOpenSettingsBeside,
  onSendCalcToChat,
}) => {
  const [programId, setProgramId] = useState<CalcProgram>(initialProgram ?? 'aero');
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(
    activeProjectId === undefined ? projects[0]?.id ?? null : activeProjectId,
  );
  const [systemTag, setSystemTag] = useState<string>('П1');
  const [activeCalcId, setActiveCalcId] = useState<string | null>(null);
  const [isEmptyState, setIsEmptyState] = useState<boolean>(false);
  const [baselineSnap, setBaselineSnap] = useState<string>('');
  const [autosavedTime, setAutosavedTime] = useState<string | null>(null);
  const [highlightedFormulaId, setHighlightedFormulaId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [showArchivedInJournal, setShowArchivedInJournal] = useState<boolean>(false);
  const [journalScope, setJournalScope] = useState<'project' | 'all'>('project');

  // Menus & modals
  const [giveMenuOpen, setGiveMenuOpen] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [quickSavePickerOpen, setQuickSavePickerOpen] = useState(false);
  const [quickTargetProjectId, setQuickTargetProjectId] = useState<string>(
    projects[0]?.id ?? '',
  );
  const [diffModalOpen, setDiffModalOpen] = useState(false);
  const [batchRecalcOpen, setBatchRecalcOpen] = useState(false);

  const giveMenuRef = useRef<HTMLDivElement | null>(null);
  const moreMenuRef = useRef<HTMLDivElement | null>(null);

  const program = useMemo(() => getCalcProgramById(programId), [programId]);

  const currentProject = useMemo(
    () => (selectedProjectId ? projects.find((p) => p.id === selectedProjectId) ?? null : null),
    [projects, selectedProjectId],
  );

  const projectSystems = useMemo(
    () => (currentProject ? systems.filter((s) => s.projectId === currentProject.id) : []),
    [currentProject, systems],
  );

  const activeSavedCalc = useMemo(
    () => (activeCalcId ? calculations.find((c) => c.id === activeCalcId) ?? null : null),
    [activeCalcId, calculations],
  );

  const calcCtx: CalcContext = useMemo(
    () => ({
      project: currentProject,
      systemTag,
      rooms,
      systems,
      calculations,
      catalog,
    }),
    [currentProject, systemTag, rooms, systems, calculations, catalog],
  );

  // Fields & table rows for the active workbench
  const [fields, setFields] = useState<CalcField[]>(() => {
    const initialCalc = calculations.find(
      (c) =>
        c.projectId === (activeProjectId ?? projects[0]?.id) &&
        (c.program === (initialProgram ?? 'aero') || c.kind === 'duct'),
    );
    if (initialCalc?.inputs && initialCalc.inputs.length > 0) {
      return initialCalc.inputs;
    }
    return buildInitialFieldsForProgram(program, calcCtx, { autoLinkProject: Boolean(currentProject) });
  });

  const [tableRows, setTableRows] = useState<Record<string, string | number>[]>(() => {
    if (program.id === 'airExchange' && program.tableSpec?.buildFromProject) {
      const built = program.tableSpec.buildFromProject(calcCtx);
      if (built) return built.rows;
    }
    return [];
  });
  const [tableSourceLabel, setTableSourceLabel] = useState<string | null>(null);

  // Sync initial loaded saved calc on first mount
  const initializedRef = useRef(false);
  useEffect(() => {
    if (initializedRef.current) return;
    initializedRef.current = true;
    const match = calculations.find(
      (c) =>
        c.projectId === selectedProjectId &&
        (c.program ? c.program === programId : getCalcProgramByLegacyKind(c.kind).id === programId) &&
        c.state !== 'archived',
    );
    if (match) {
      setActiveCalcId(match.id);
      if (match.systemTag) setSystemTag(match.systemTag);
      if (match.inputs && match.inputs.length > 0) {
        setFields(match.inputs);
      }
      if (match.tableRows && match.tableRows.length > 0) {
        setTableRows(match.tableRows);
      }
      setBaselineSnap('');
    }
  }, [calculations, programId, selectedProjectId]);

  // Sync external activeProjectId changes when tab switches project
  useEffect(() => {
    if (activeProjectId === undefined) return;
    if (activeProjectId !== selectedProjectId) {
      setSelectedProjectId(activeProjectId);
      setActiveCalcId(null);
      setBaselineSnap('');
      if (activeProjectId === null) {
        // Switching to "Без проекта" -> Quick mode: make all fields manual keeping values
        setFields((prev) =>
          prev.map((f) => ({
            ...f,
            source: f.source.kind === 'estimate' ? f.source : { ...MANUAL_SOURCE },
          })),
        );
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeProjectId]);

  // Sync initialProgram prop if launched from topbar dropdown
  useEffect(() => {
    if (initialProgram && initialProgram !== programId) {
      handleSwitchProgram(initialProgram);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialProgram]);

  // Close popovers on outside click / Esc
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (giveMenuRef.current && !giveMenuRef.current.contains(e.target as Node)) {
        setGiveMenuOpen(false);
      }
      if (moreMenuRef.current && !moreMenuRef.current.contains(e.target as Node)) {
        setMoreMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setGiveMenuOpen(false);
        setMoreMenuOpen(false);
        setQuickSavePickerOpen(false);
        setDiffModalOpen(false);
        setBatchRecalcOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  const rootRef = useRef<HTMLDivElement | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    },
    [],
  );

  const showToast = useCallback((msg: string) => {
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    setFeedback(msg);
    toastTimerRef.current = window.setTimeout(() => {
      toastTimerRef.current = null;
      setFeedback(null);
    }, 3500);
  }, []);

  const loadSavedCalculation = useCallback(
    (calc: SavedCalculation) => {
      const targetProg = calc.program
        ? getCalcProgramById(calc.program)
        : getCalcProgramByLegacyKind(calc.kind);
      setProgramId(targetProg.id);
      setSelectedProjectId(calc.projectId || null);
      setSystemTag(calc.systemTag || 'П1');
      setActiveCalcId(calc.id);
      setIsEmptyState(false);

      if (calc.inputs && calc.inputs.length > 0) {
        // Ensure every spec field exists even if loaded from an older revision
        const byKey = new Map(calc.inputs.map((f) => [f.key, f]));
        const hydrated = targetProg.fields.map(
          (spec) =>
            byKey.get(spec.key) ?? {
              key: spec.key,
              value: spec.defaultValue,
              unit: spec.unit,
              source: { ...MANUAL_SOURCE },
            },
        );
        setFields(hydrated);
      } else {
        setFields(
          buildInitialFieldsForProgram(targetProg, {
            ...calcCtx,
            project: projects.find((p) => p.id === calc.projectId) ?? null,
          }),
        );
      }

      setTableRows(calc.tableRows ? [...calc.tableRows] : []);
      setTableSourceLabel(calc.tableRows && calc.tableRows.length > 0 ? 'из сохранённого' : null);
      setBaselineSnap('');
      setHighlightedFormulaId(null);
    },
    [calcCtx, projects],
  );

  const handleSwitchProgram = useCallback(
    (nextProgramId: CalcProgram, options?: { empty?: boolean }) => {
      const nextProg = getCalcProgramById(nextProgramId);
      setProgramId(nextProgramId);
      setHighlightedFormulaId(null);

      if (options?.empty) {
        setActiveCalcId(null);
        setIsEmptyState(true);
        setFields(buildInitialFieldsForProgram(nextProg, calcCtx, { empty: true }));
        setTableRows([]);
        setTableSourceLabel(null);
        
        return;
      }

      // Check if current project already has an active saved calc for this program
      const existing = selectedProjectId
        ? calculations.find(
            (c) =>
              c.projectId === selectedProjectId &&
              (c.program
                ? c.program === nextProgramId
                : getCalcProgramByLegacyKind(c.kind).id === nextProgramId) &&
              c.state !== 'archived',
          )
        : undefined;

      if (existing) {
        loadSavedCalculation(existing);
        return;
      }

      setActiveCalcId(null);
      setIsEmptyState(false);
      setFields(
        buildInitialFieldsForProgram(nextProg, calcCtx, {
          autoLinkProject: false, // §2.2: "В проекте" offers suggestions without forcing links
        }),
      );
      if (nextProg.id === 'airExchange' && nextProg.tableSpec?.buildFromProject) {
        const built = nextProg.tableSpec.buildFromProject(calcCtx);
        if (built) {
          setTableRows(built.rows);
          setTableSourceLabel(built.source.label);
        } else {
          setTableRows([nextProg.tableSpec.createEmptyRow(0)]);
          setTableSourceLabel(null);
        }
      } else {
        setTableRows([]);
        setTableSourceLabel(null);
      }
      
    },
    [calcCtx, calculations, loadSavedCalculation, selectedProjectId],
  );

  // Live values, drifts, mode, state, and computation
  const valueMap = useMemo(() => fieldsToValueMap(fields), [fields]);

  const drifts = useMemo(
    () => detectSourceDrifts(fields, program.fields, calcCtx),
    [fields, program.fields, calcCtx],
  );

  const calcMode = useMemo(
    () => deriveCalcMode(selectedProjectId, fields),
    [selectedProjectId, fields],
  );

  const currentCalcSnap = useMemo(
    () =>
      stableSerialize({
        programId,
        selectedProjectId,
        systemTag: systemTag.trim(),
        fields: fields.map((f) => ({ key: f.key, value: f.value, source: f.source })),
        tableRows,
      }),
    [programId, selectedProjectId, systemTag, fields, tableRows],
  );
  const isDirty = Boolean(!isEmptyState && baselineSnap && currentCalcSnap !== baselineSnap);
  useEffect(() => {
    if (!baselineSnap && !isEmptyState) setBaselineSnap(currentCalcSnap);
  }, [baselineSnap, isEmptyState, currentCalcSnap]);

  const calcState = useMemo(
    () =>
      deriveCalcState({
        archived: activeSavedCalc?.state === 'archived',
        hasSavedRevision: Boolean(activeSavedCalc),
        isDirty,
        drifts,
        persistedStale: Boolean(activeSavedCalc?.stale),
        fields,
      }),
    [activeSavedCalc, isDirty, drifts, fields],
  );

  const computeResult = useMemo(
    () => program.compute(valueMap, tableRows, calcCtx),
    [program, valueMap, tableRows, calcCtx],
  );

  // Preview of recalculated values if stale drifts were accepted (for "Разница" modal §2.4)
  const recalculatedPreview = useMemo(() => {
    if (drifts.length === 0) return null;
    const nextMap = { ...valueMap };
    for (const d of drifts) {
      nextMap[d.fieldKey] = d.toValue;
    }
    return program.compute(nextMap, tableRows, calcCtx);
  }, [drifts, valueMap, program, tableRows, calcCtx]);

  // Debounced one-shot autosave draft 2 seconds after edits pause (§2.4)
  useEffect(() => {
    if (!isDirty || isEmptyState) return;
    const timer = window.setTimeout(() => {
      try {
        window.localStorage.setItem(
          DRAFT_STORAGE_KEY,
          JSON.stringify({
            programId,
            selectedProjectId,
            systemTag,
            fields,
            tableRows,
            savedAt: new Date().toISOString(),
          }),
        );
        const now = new Date();
        setAutosavedTime(
          now.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
        );
      } catch {
        // ignore storage quota errors
      }
    }, 2000);
    return () => window.clearTimeout(timer);
  }, [isDirty, isEmptyState, programId, selectedProjectId, systemTag, fields, tableRows]);

  // Save calculation to project (creates new revision if activeCalcId exists)
  const handleSaveToProject = useCallback(
    async (explicitProjectId?: string): Promise<boolean> => {
      if (!canWrite) return false;
      const targetProjId = explicitProjectId ?? selectedProjectId;
      if (!targetProjId) {
        setQuickTargetProjectId(projects[0]?.id ?? '');
        setQuickSavePickerOpen(true);
        return false;
      }
      if (computeResult.error || computeResult.airflowM3h <= 0) {
        showToast(computeResult.error || 'Заполните исходные данные перед сохранением');
        return false;
      }

      const tag = systemTag.trim() || 'П1';
      const title =
        activeSavedCalc?.title ||
        `${program.shortTitle} ${tag}${currentProject ? ` (${currentProject.shortName || currentProject.name})` : ''}`;

      const saved = await onSaveCalculation({
        id: activeSavedCalc && activeSavedCalc.projectId === targetProjId ? activeSavedCalc.id : undefined,
        title,
        kind: program.legacyKind,
        program: program.id,
        projectId: targetProjId,
        systemTag: tag,
        mode: deriveCalcMode(targetProjId, fields),
        preliminary: calcState === 'preliminary',
        airflowM3h: computeResult.airflowM3h,
        estimatedPressurePa: computeResult.estimatedPressurePa,
        thermalPowerKw: computeResult.thermalPowerKw,
        summary: computeResult.summary,
        details: computeResult.details,
        inputs: fields,
        tableRows: tableRows.length > 0 ? tableRows : undefined,
      });

      if (saved) {
        setSelectedProjectId(targetProjId);
        setActiveCalcId(saved.id);
        setBaselineSnap('');
        setQuickSavePickerOpen(false);
        showToast(
          `Сохранено в проект · ред. ${saved.revision ?? 1}${
            saved.preliminary ? ' (предварительный)' : ''
          }`,
        );
        return true;
      }
      return false;
    },
    [
      activeSavedCalc,
      calcState,
      canWrite,
      computeResult,
      currentProject,
      fields,
      onSaveCalculation,
      program,
      projects,
      selectedProjectId,
      showToast,
      systemTag,
      tableRows,
    ],
  );

  useWorkspaceDirty(isDirty, {
    key: 'calc',
    label: `Расчёт «${program.shortTitle}» (${systemTag.trim() || 'П1'})`,
    save: canWrite && selectedProjectId ? () => handleSaveToProject() : undefined,
  });

  // Ctrl+S / Cmd+S shortcut (§2.4) — scoped to active pane container
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        const container = rootRef.current;
        if (!container || !document.activeElement || !container.contains(document.activeElement)) {
          return;
        }
        e.preventDefault();
        void handleSaveToProject();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleSaveToProject]);

  // Field mutation handlers
  const handleChangeFieldValue = (
    key: string,
    nextValue: number | string | null,
    makeManual = true,
  ) => {
    setIsEmptyState(false);
    setFields((prev) => {
      const exists = prev.some((f) => f.key === key);
      const spec = program.fields.find((s) => s.key === key);
      let updated = exists
        ? prev.map((f) => {
            if (f.key !== key) return f;
            const keepSource = !makeManual || f.source.kind === 'estimate';
            return {
              ...f,
              value: nextValue,
              source: keepSource ? f.source : { ...MANUAL_SOURCE },
            };
          })
        : [
            ...prev,
            {
              key,
              value: nextValue,
              unit: spec?.unit,
              source: { ...MANUAL_SOURCE },
            },
          ];

      // Auto-sync coolant supply/return temperatures when selecting a coolant preset in heatCool.
      // Гликоли работают в обоих режимах, поэтому график берём по текущему режиму: 80/60 для нагрева, 7/12 для охлаждения.
      if (programId === 'heatCool' && key === 'coolantPreset' && typeof nextValue === 'string') {
        const meta = getCoolantProperties(nextValue as CoolantPresetId, 70);
        if (!meta.isDx && nextValue !== 'water_custom') {
          const currentMode = updated.find((f) => f.key === 'mode')?.value;
          const cooling = currentMode === 'cooling';
          const supplyC = meta.isGlycol ? (cooling ? 7 : 80) : meta.defaultSupplyC;
          const returnC = meta.isGlycol ? (cooling ? 12 : 60) : meta.defaultReturnC;
          updated = updated.map((f) => {
            if (f.key === 'waterSupplyC') {
              return { ...f, value: supplyC, source: { ...MANUAL_SOURCE } };
            }
            if (f.key === 'waterReturnC') {
              return { ...f, value: returnC, source: { ...MANUAL_SOURCE } };
            }
            return f;
          });
        }
      }

      // Auto-adjust sensible defaults when toggling between heating and cooling modes.
      // Выбранный гликоль или фреон не сбрасываем — меняем только график температур.
      if (programId === 'heatCool' && key === 'mode' && typeof nextValue === 'string') {
        const cooling = nextValue === 'cooling';
        const preset = String(updated.find((f) => f.key === 'coolantPreset')?.value ?? '');
        const keepPreset = preset.startsWith('eg_') || preset.startsWith('pg_') || preset === 'freon';
        updated = updated.map((f) => {
          if (f.key === 'outdoorTempC') {
            if (cooling && Number(f.value) < 20) return { ...f, value: 33, source: { ...MANUAL_SOURCE } };
            if (!cooling && Number(f.value) > 15) return { ...f, value: -19, source: { ...MANUAL_SOURCE } };
          }
          if (f.key === 'supplyTempC') {
            if (cooling && Number(f.value) > 16) return { ...f, value: 14, source: { ...MANUAL_SOURCE } };
            if (!cooling && Number(f.value) < 16) return { ...f, value: 18, source: { ...MANUAL_SOURCE } };
          }
          if (f.key === 'coolantPreset' && !keepPreset) {
            return { ...f, value: cooling ? 'water_cool_7_12' : 'water_95_70', source: { ...MANUAL_SOURCE } };
          }
          if (f.key === 'waterSupplyC') {
            return { ...f, value: cooling ? 7 : keepPreset && preset !== 'freon' ? 80 : 95, source: { ...MANUAL_SOURCE } };
          }
          if (f.key === 'waterReturnC') {
            return { ...f, value: cooling ? 12 : keepPreset && preset !== 'freon' ? 60 : 70, source: { ...MANUAL_SOURCE } };
          }
          return f;
        });
      }

      return updated;
    });
    
  };

  const handleSelectFieldSource = (key: string, candidate: SourceCandidate) => {
    setIsEmptyState(false);
    setFields((prev) =>
      prev.map((f) =>
        f.key === key
          ? {
              ...f,
              value: candidate.value,
              unit: candidate.unit || f.unit,
              source: { ...candidate.source },
              estimated: false,
            }
          : f,
      ),
    );
    
    showToast(`Привязано к источнику «${candidate.label}»`);
  };

  const handleMakeFieldManual = (key: string) => {
    setFields((prev) =>
      prev.map((f) =>
        f.key === key
          ? { ...f, source: { ...MANUAL_SOURCE }, estimated: false }
          : f,
      ),
    );
    
  };

  const handleToggleFieldEstimate = (key: string) => {
    setFields((prev) =>
      prev.map((f) => {
        if (f.key !== key) return f;
        const nextEst = !(f.estimated || f.source.kind === 'estimate');
        return {
          ...f,
          estimated: nextEst,
          source: nextEst ? { ...ESTIMATE_SOURCE } : { ...MANUAL_SOURCE },
        };
      }),
    );
    
  };

  const handleAcceptSingleDrift = (drift: SourceDrift) => {
    setFields((prev) =>
      prev.map((f) =>
        f.key === drift.fieldKey
          ? { ...f, value: drift.toValue, source: { ...drift.source } }
          : f,
      ),
    );
    
    showToast(`Принято: ${drift.fieldLabel} = ${drift.toValue.toLocaleString('ru-RU')} ${drift.unit}`);
  };

  const handleRecalculateAllDrifts = async () => {
    const nextFields = fields.map((f) => {
      const drift = drifts.find((d) => d.fieldKey === f.key);
      if (!drift) return f;
      return { ...f, value: drift.toValue, source: { ...drift.source } };
    });
    setFields(nextFields);
    setDiffModalOpen(false);
    if (activeSavedCalc && selectedProjectId && canWrite) {
      const recomputed = program.compute(fieldsToValueMap(nextFields), tableRows, calcCtx);
      const saved = await onSaveCalculation({
        id: activeSavedCalc.id,
        title: activeSavedCalc.title,
        kind: program.legacyKind,
        program: program.id,
        projectId: selectedProjectId,
        systemTag: systemTag.trim() || 'П1',
        mode: deriveCalcMode(selectedProjectId, nextFields),
        preliminary: calcState === 'preliminary',
        airflowM3h: recomputed.airflowM3h,
        estimatedPressurePa: recomputed.estimatedPressurePa,
        thermalPowerKw: recomputed.thermalPowerKw,
        summary: recomputed.summary,
        details: recomputed.details,
        inputs: nextFields,
        tableRows: tableRows.length > 0 ? tableRows : undefined,
      });
      if (saved) {
        setActiveCalcId(saved.id);
        setBaselineSnap('');
        showToast(`Пересчитано · сохранена ред. ${saved.revision ?? 1}`);
        return;
      }
    }
    
    showToast('Значения из источников обновлены');
  };

  const handleFillFromProject = () => {
    if (!currentProject) {
      showToast('Сначала выберите проект, чтобы подставить его параметры');
      return;
    }
    let linkedCount = 0;
    const nextFields = program.fields.map((spec) => {
      const existing = fields.find((f) => f.key === spec.key);
      if (spec.suggestProjectValue) {
        const sug = spec.suggestProjectValue(calcCtx);
        if (sug) {
          linkedCount += 1;
          return {
            key: spec.key,
            value: sug.value,
            unit: spec.unit,
            source: sug.source,
          };
        }
      }
      return (
        existing && existing.value !== null
          ? existing
          : {
              key: spec.key,
              value: spec.defaultValue,
              unit: spec.unit,
              source: { ...MANUAL_SOURCE },
            }
      );
    });
    setFields(nextFields);
    if (program.tableSpec?.buildFromProject) {
      const built = program.tableSpec.buildFromProject(calcCtx);
      if (built) {
        setTableRows(built.rows);
        setTableSourceLabel(built.source.label);
        linkedCount += 1;
      }
    }
    setIsEmptyState(false);
    
    showToast(
      linkedCount > 0
        ? `Подставлены данные из «${currentProject.shortName || currentProject.name}»`
        : 'Заполнены базовые значения для расчёта',
    );
  };

  const handleOpenSourceBeside = (source: FieldSource) => {
    if (source.kind === 'calc' && source.refId) {
      const target = calculations.find((c) => c.id === source.refId);
      if (target) {
        loadSavedCalculation(target);
        showToast(`Открыт источник «${target.title}»`);
        return;
      }
    }
    if (!selectedProjectId || !onOpenSettingsBeside) return;
    if (source.kind === 'system') {
      onOpenSettingsBeside(selectedProjectId, 'systems');
    } else if (source.kind === 'room') {
      onOpenSettingsBeside(selectedProjectId, 'rooms');
    } else {
      onOpenSettingsBeside(selectedProjectId, 'climate');
    }
  };

  const handleApplyRuleFix = (patch: Record<string, number | string>) => {
    setFields((prev) =>
      prev.map((f) =>
        Object.prototype.hasOwnProperty.call(patch, f.key)
          ? { ...f, value: patch[f.key], source: { ...MANUAL_SOURCE } }
          : f,
      ),
    );
    
    showToast('Параметр скорректирован по правилу проекта');
  };

  const handleRestoreRevision = (snap: CalcRevisionSnapshot) => {
    if (snap.inputs && snap.inputs.length > 0) {
      setFields(snap.inputs);
    }
    if (snap.tableRows) {
      setTableRows(snap.tableRows);
    }
    setIsEmptyState(false);
    
    showToast(`Загружена ред. ${snap.revision} в черновик`);
  };

  const handleGiveToSystem = async () => {
    setGiveMenuOpen(false);
    if (!selectedProjectId || !computeResult.systemExport) {
      showToast('Выберите проект, чтобы записать результат в систему');
      return;
    }
    await onApplyToSystem({
      projectId: selectedProjectId,
      systemTag: systemTag.trim() || 'П1',
      calcId: activeSavedCalc?.id,
      programTitle: program.shortTitle,
      revision: activeSavedCalc?.revision ?? 1,
      preliminary: calcState === 'preliminary',
      ...computeResult.systemExport,
    });
    showToast(`Результат записан в систему ${systemTag || 'П1'}`);
  };

  const handleGiveToRequest = (transferMode: 'without-pressure' | 'with-pressure') => {
    setGiveMenuOpen(false);
    const targetProjId = selectedProjectId || projects[0]?.id;
    if (!targetProjId || computeResult.airflowM3h <= 0) return;

    const prelimPrefix =
      calcState === 'preliminary' ? '[ПРЕДВАРИТЕЛЬНЫЙ РАСЧЁТ ±10 %] ' : '';
    const revLabel = `ред. ${activeSavedCalc?.revision ?? 1}`;

    const item: Omit<RequestEquipmentItem, 'id'> = {
      systemTag: systemTag.trim() || 'П1',
      category: 'ahu',
      airflowM3h: computeResult.airflowM3h,
      pressurePa:
        transferMode === 'with-pressure' && computeResult.estimatedPressurePa
          ? computeResult.estimatedPressurePa
          : undefined,
      winterTempC:
        program.id === 'heatCool' && typeof valueMap.outdoorTempC === 'number'
          ? valueMap.outdoorTempC
          : undefined,
      supplyTempC:
        program.id === 'heatCool' && typeof valueMap.supplyTempC === 'number'
          ? valueMap.supplyTempC
          : undefined,
      heaterType: program.id === 'heatCool' ? 'Водяной' : 'Уточняется',
      execution: 'Уточняется',
      quantity: 1,
      notes: `${prelimPrefix}Передано из «${program.title}» (${revLabel}): ${computeResult.summary}.`,
    };
    onTransferToDraft(item, targetProjId, transferMode);
    showToast(
      `Система ${item.systemTag} передана в черновик заявки${
        calcState === 'preliminary' ? ' (предварительный)' : ''
      }`,
    );
  };

  const handleGiveToOtherCalc = (targetProgId: CalcProgram) => {
    setGiveMenuOpen(false);
    const sourceLabel = `${program.shortTitle} · ред. ${activeSavedCalc?.revision ?? 1}`;
    const sourceAirflow = computeResult.airflowM3h;
    const sourceCalcId = activeSavedCalc?.id;
    const nextProg = getCalcProgramById(targetProgId);

    setProgramId(targetProgId);
    setActiveCalcId(null);
    setIsEmptyState(false);
    const nextFields = buildInitialFieldsForProgram(nextProg, calcCtx).map((f) =>
      f.key === 'airflowM3h' && sourceAirflow > 0
        ? {
            ...f,
            value: sourceAirflow,
            source: {
              kind: 'calc' as const,
              refId: sourceCalcId,
              revision: activeSavedCalc?.revision ?? 1,
              label: sourceLabel,
            },
          }
        : f,
    );
    setFields(nextFields);
    setTableRows([]);
    
    showToast(`Расход ${sourceAirflow.toLocaleString('ru-RU')} м³/ч передан в «${nextProg.shortTitle}»`);
  };

  const handleDownloadNote = () => {
    setGiveMenuOpen(false);
    const lines = [
      `ВЕЗА · Расчётная записка (${calcState === 'preliminary' ? 'ПРЕДВАРИТЕЛЬНЫЙ ±10 %' : CALC_STATE_META[calcState].label.toUpperCase()})`,
      `Программа: ${program.title}`,
      `Проект: ${currentProject ? `${currentProject.name} (${currentProject.city})` : 'Без проекта (быстрый расчёт)'}`,
      `Система: ${systemTag || 'П1'} · Редакция: ${activeSavedCalc?.revision ?? 1}`,
      '',
      'Исходные данные:',
      ...fields.map(
        (f) =>
          `  - ${program.fields.find((s) => s.key === f.key)?.label ?? f.key}: ${f.value ?? '—'} ${f.unit ?? ''} [${f.source.label}]`,
      ),
      '',
      'Результаты:',
      ...computeResult.outputs.map((o) => `  - ${o.label}: ${o.formatted} ${o.unit}`),
      '',
      'Формулы:',
      ...computeResult.formulas.map((f) => `  - ${f.title}: ${f.expression} = ${f.substituted} -> ${f.resultText}`),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `veza-${program.id}-${systemTag || 'P1'}-rev${activeSavedCalc?.revision ?? 1}.txt`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast('Записка расчёта сохранена');
  };

  // Group visible fields by spec.group
  const groupedFieldSpecs = useMemo(() => {
    const groups: { name: string; items: typeof program.fields }[] = [];
    for (const spec of program.fields) {
      if (spec.visibleWhen && !spec.visibleWhen(valueMap)) continue;
      let grp = groups.find((g) => g.name === spec.group);
      if (!grp) {
        grp = { name: spec.group, items: [] };
        groups.push(grp);
      }
      grp.items.push(spec);
    }
    return groups;
  }, [program.fields, valueMap]);

  // Filtered journal calculations
  const visibleJournalCalcs = useMemo(() => {
    return calculations.filter((c) => {
      if (!showArchivedInJournal && c.state === 'archived') return false;
      if (journalScope === 'project' && selectedProjectId) {
        return c.projectId === selectedProjectId;
      }
      return true;
    });
  }, [calculations, showArchivedInJournal, journalScope, selectedProjectId]);

  const staleJournalCalcs = useMemo(
    () =>
      visibleJournalCalcs.filter((c) => (c.stale || c.state === 'stale') && c.state !== 'archived'),
    [visibleJournalCalcs],
  );

  // Batch recalculation preview items (§2.4)
  const batchPreviewItems = useMemo(() => {
    return staleJournalCalcs.map((calc) => {
      const prog = calc.program
        ? getCalcProgramById(calc.program)
        : getCalcProgramByLegacyKind(calc.kind);
      const proj = projects.find((p) => p.id === calc.projectId) ?? null;
      const ctx: CalcContext = {
        project: proj,
        systemTag: calc.systemTag || 'П1',
        rooms,
        systems,
        calculations,
        catalog,
      };
      const baseFields = calc.inputs && calc.inputs.length > 0 ? calc.inputs : buildInitialFieldsForProgram(prog, ctx);
      const calcDrifts = detectSourceDrifts(baseFields, prog.fields, ctx);
      const updatedFields = baseFields.map((f) => {
        const d = calcDrifts.find((dr) => dr.fieldKey === f.key);
        return d ? { ...f, value: d.toValue, source: { ...d.source } } : f;
      });
      const recomputed = prog.compute(fieldsToValueMap(updatedFields), calc.tableRows ?? [], ctx);
      return {
        calc,
        prog,
        updatedFields,
        recomputed,
        driftsCount: calcDrifts.length,
      };
    });
  }, [staleJournalCalcs, projects, rooms, systems, calculations, catalog]);

  const handleConfirmBatchRecalc = async () => {
    for (const item of batchPreviewItems) {
      await onSaveCalculation({
        id: item.calc.id,
        title: item.calc.title,
        kind: item.prog.legacyKind,
        program: item.prog.id,
        projectId: item.calc.projectId,
        systemTag: item.calc.systemTag || 'П1',
        mode: item.calc.mode,
        preliminary: item.calc.preliminary,
        airflowM3h: item.recomputed.airflowM3h || item.calc.airflowM3h,
        estimatedPressurePa: item.recomputed.estimatedPressurePa,
        thermalPowerKw: item.recomputed.thermalPowerKw,
        summary: item.recomputed.summary,
        details: item.recomputed.details,
        inputs: item.updatedFields,
        tableRows: item.calc.tableRows,
      });
    }
    setBatchRecalcOpen(false);
    showToast(`Пересчитано расчётов: ${batchPreviewItems.length}`);
  };

  const stateMeta = CALC_STATE_META[calcState];
  const modeMeta = CALC_MODE_META[calcMode];
  const currentRevision = activeSavedCalc?.revision ?? 1;
  const linkedSourcesSummary = useMemo(() => {
    const labels = Array.from(
      new Set(
        fields
          .filter((f) => f.source.kind !== 'manual' && f.source.kind !== 'estimate')
          .map((f) => f.source.label),
      ),
    );
    return labels;
  }, [fields]);

  const staleSummaryText = useMemo(() => {
    if (drifts.length > 0) {
      return drifts
        .map(
          (d) =>
            `${d.fieldLabel}: ${d.fromValue.toLocaleString('ru-RU')} → ${d.toValue.toLocaleString('ru-RU')} ${d.unit} (${d.source.label})`,
        )
        .join('; ');
    }
    return activeSavedCalc?.staleReason || 'Изменились исходные параметры проекта.';
  }, [drifts, activeSavedCalc]);

  return (
    <div ref={rootRef} className="space-y-5">
      {/* Program Tabs + New Empty Calc (Stitch 4_calculations) */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="Программы расчёта ОВиК"
          className="flex flex-wrap sm:inline-flex items-center p-0.5 bg-[var(--side)] border border-[var(--line-2)] rounded gap-0.5 w-full sm:w-auto"
        >
          {CALC_PROGRAMS.map((prog) => {
            const Icon = getProgramIcon(prog.id);
            const active = prog.id === programId;
            return (
              <button
                key={prog.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => handleSwitchProgram(prog.id)}
                className={`inline-flex items-center gap-1.5 h-7 px-2.5 text-[12px] font-medium rounded-sm transition-colors whitespace-nowrap cursor-pointer ${
                  active
                    ? 'bg-[var(--accent-soft)] text-[var(--accent-text)] font-semibold'
                    : 'text-[var(--text-2)] hover:text-[var(--text)] hover:bg-[var(--hover)]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{prog.shortTitle}</span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canWrite && (
            <button
              type="button"
              onClick={() => handleSwitchProgram(programId, { empty: true })}
              className="inline-flex items-center gap-1.5 h-8 px-3 text-[12px] font-medium text-[var(--text-2)] hover:text-[var(--text)] bg-[var(--surface)] border border-[var(--line-2)] hover:bg-[var(--hover)] rounded transition-colors cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Новый пустой</span>
            </button>
          )}
          {!canWrite && (
            <span className="inline-flex items-center gap-1.5 text-[12px] text-[var(--text-3)]">
              <Lock className="w-3.5 h-3.5" aria-hidden="true" />
              Режим просмотра
            </span>
          )}
          {feedback && (
            <span
              role="status"
              aria-live="polite"
              className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-sm bg-[var(--green-soft)] text-[12px] font-medium text-[var(--green-text)]"
            >
              <Check className="w-3.5 h-3.5" aria-hidden="true" />
              {feedback}
            </span>
          )}
        </div>
      </div>

      {/* §2.7 Unified Calculation Header + Sub-bar */}
      <div className="bg-[var(--surface)] border border-[var(--line)] rounded-md overflow-visible">
        {/* Top bar: Title · System · rev · state + [Отдать ▾] [Сохранить в проект] [⋯] */}
        <div className="px-4 py-3 border-b border-[var(--line)] flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <h2 className="text-[15px] leading-[20px] font-semibold text-[var(--text)] truncate">
              {program.title}
            </h2>
            <span className="text-[var(--text-3)]">·</span>
            <span className="font-mono-tech tabular-nums text-[12px] font-semibold text-[var(--text)]">
              {systemTag || 'П1'}
            </span>
            <span className="text-[var(--text-3)]">·</span>
            <span className="font-mono-tech tabular-nums text-[12px] text-[var(--text-2)]">
              ред. {currentRevision}
            </span>
            <span
              data-testid="calc-state-badge"
              className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-sm text-[12px] font-medium"
              style={{
                backgroundColor: stateMeta.bgColor,
                color: stateMeta.textColor,
              }}
            >
              <span
                className="w-1.5 h-1.5 rounded-full"
                style={{ backgroundColor: stateMeta.dotColor }}
                aria-hidden="true"
              />
              {stateMeta.label}
            </span>
            {autosavedTime && isDirty && (
              <span className="text-[11px] text-[var(--text-3)] font-mono-tech tabular-nums">
                автосохр. {autosavedTime}
              </span>
            )}
          </div>

          {/* Primary actions */}
          <div className="flex flex-wrap items-center gap-2">
            {/* [Отдать ▾] */}
            <div className="relative" ref={giveMenuRef}>
              <button
                type="button"
                disabled={Boolean(computeResult.error) || computeResult.airflowM3h <= 0}
                onClick={() => setGiveMenuOpen((v) => !v)}
                aria-haspopup="menu"
                aria-expanded={giveMenuOpen}
                className="inline-flex items-center gap-1.5 h-8 px-3 text-[12px] font-medium text-[var(--text)] bg-[var(--surface)] hover:bg-[var(--hover)] border border-[var(--line-2)] rounded transition-colors disabled:opacity-45 cursor-pointer"
              >
                <Send className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />
                <span>Отдать</span>
                <ChevronDown className="w-3.5 h-3.5 text-[var(--text-3)]" aria-hidden="true" />
              </button>

              {giveMenuOpen && (
                <div
                  role="menu"
                  aria-label="Куда передать результат расчёта"
                  className="absolute right-0 top-[calc(100%+6px)] w-64 bg-[var(--surface)] border border-[var(--line-2)] rounded-md p-1.5 z-40 space-y-0.5"
                  style={{ boxShadow: 'var(--shadow-pop)' }}
                >
                  {calcState === 'preliminary' && (
                    <div className="px-2.5 py-1.5 mb-1 rounded-lg bg-[var(--accent-soft)] text-[11px] text-[var(--accent-text)]">
                      Передаётся с пометкой «предварительный»
                    </div>
                  )}
                  {canWrite && selectedProjectId && computeResult.systemExport && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        void handleGiveToSystem();
                      }}
                      className="w-full px-2.5 py-2 rounded-lg text-left text-xs text-[var(--text)] hover:bg-[var(--hover)] flex items-center gap-2 cursor-pointer"
                    >
                      <Database className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />
                      <span>В систему проекта ({systemTag || 'П1'})</span>
                    </button>
                  )}
                  {CALC_PROGRAMS.filter((p) => p.id !== programId && p.id !== 'airExchange').map(
                    (targetProg) => (
                      <button
                        key={targetProg.id}
                        type="button"
                        role="menuitem"
                        onClick={() => handleGiveToOtherCalc(targetProg.id)}
                        className="w-full px-2.5 py-2 rounded-lg text-left text-xs text-[var(--text)] hover:bg-[var(--hover)] flex items-center gap-2 cursor-pointer"
                      >
                        <ArrowRight className="w-3.5 h-3.5 text-[var(--text-3)]" aria-hidden="true" />
                        <span>В расчёт «{targetProg.shortTitle}»</span>
                      </button>
                    ),
                  )}
                  <button
                    type="button"
                    role="menuitem"
                    data-testid="calc-give-to-selection-req"
                    onClick={() => {
                      setGiveMenuOpen(false);
                      if (selectedProjectId && onCreateSelectionRequirement) {
                        const inferredCat = systemTag.toLowerCase().startsWith('в') || systemTag.toLowerCase().startsWith('ду')
                          ? 'fan'
                          : 'ahu';
                        void onCreateSelectionRequirement({
                          projectId: selectedProjectId,
                          systemTag,
                          category: inferredCat,
                          airflowM3h: computeResult.airflowM3h,
                          pressurePa: computeResult.estimatedPressurePa,
                          heatKw: computeResult.systemExport?.heatKw,
                          coolKw:
                            computeResult.systemExport?.coolKw ??
                            computeResult.mollierData?.coolingPowerKw,
                          sourceCalcId: activeSavedCalc?.id,
                          sourceCalcTitle: activeSavedCalc?.title || program.title,
                          sourceCalcRevision: activeSavedCalc?.revision ?? 1,
                          preliminary: fields.some((f) => f.source.kind === 'estimate'),
                        });
                      } else {
                        onOpenSelectionWithAirflow(
                          computeResult.airflowM3h,
                          computeResult.estimatedPressurePa,
                        );
                      }
                    }}
                    className="w-full px-2.5 py-2 rounded-lg text-left text-xs text-[var(--text)] hover:bg-[var(--hover)] flex items-center gap-2 cursor-pointer"
                  >
                    <SlidersHorizontal
                      className="w-3.5 h-3.5 text-[var(--accent)]"
                      aria-hidden="true"
                    />
                    <span>В подбор ВЕЗА (требование)</span>
                  </button>
                  {canWrite && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() =>
                        handleGiveToRequest(
                          computeResult.estimatedPressurePa ? 'with-pressure' : 'without-pressure',
                        )
                      }
                      className="w-full px-2.5 py-2 rounded-lg text-left text-xs text-[var(--text)] hover:bg-[var(--hover)] flex items-center gap-2 cursor-pointer"
                    >
                      <FileText className="w-3.5 h-3.5 text-[var(--text-3)]" aria-hidden="true" />
                      <span>
                        В заявку ({computeResult.estimatedPressurePa ? 'с ΔP' : 'без напора'})
                      </span>
                    </button>
                  )}
                  <button
                    type="button"
                    role="menuitem"
                    onClick={handleDownloadNote}
                    className="w-full px-2.5 py-2 rounded-lg text-left text-xs text-[var(--text)] hover:bg-[var(--hover)] flex items-center gap-2 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5 text-[var(--text-3)]" aria-hidden="true" />
                    <span>В документ (записка TXT)</span>
                  </button>
                  {selectedProjectId && onSendCalcToChat && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setGiveMenuOpen(false);
                        const prefix =
                          calcState === 'preliminary' ? '[Предварительный] ' : '';
                        onSendCalcToChat(
                          selectedProjectId,
                          `${prefix}Расчёт «${program.title}» (${systemTag || 'П1'}, ред. ${currentRevision}): L = ${computeResult.airflowM3h.toLocaleString('ru-RU')} м³/ч · ${computeResult.summary}`,
                        );
                      }}
                      className="w-full px-2.5 py-2 rounded-lg text-left text-xs text-[var(--text)] hover:bg-[var(--hover)] flex items-center gap-2 cursor-pointer"
                    >
                      <MessageSquare
                        className="w-3.5 h-3.5 text-[var(--text-3)]"
                        aria-hidden="true"
                      />
                      <span>В сообщение ВЕЗА</span>
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* [Сохранить в проект] (Ctrl+S) */}
            {canWrite && (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => {
                    void handleSaveToProject();
                  }}
                  className="inline-flex items-center gap-1.5 h-8 px-3 text-[12px] font-semibold text-[var(--accent-on)] bg-[var(--accent)] hover:bg-[var(--accent-hover)] rounded transition-colors whitespace-nowrap cursor-pointer"
                >
                  <BookmarkPlus className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>
                    {selectedProjectId
                      ? activeSavedCalc
                        ? 'Сохранить редакцию'
                        : 'Сохранить в проект'
                      : 'Сохранить в проект…'}
                  </span>
                </button>

                {/* Project picker when saving a Quick calculation */}
                {quickSavePickerOpen && (
                  <div
                    role="dialog"
                    aria-label="Выбрать проект для сохранения расчёта"
                    className="absolute right-0 top-[calc(100%+6px)] w-72 bg-[var(--surface)] border border-[var(--line-2)] rounded-md p-3 z-40 space-y-2.5"
                    style={{ boxShadow: 'var(--shadow-pop)' }}
                  >
                    <p className="text-xs font-semibold text-[var(--text)]">
                      В какой проект сохранить расчёт?
                    </p>
                    <select
                      aria-label="Проект для сохранения"
                      value={quickTargetProjectId}
                      onChange={(e) => setQuickTargetProjectId(e.target.value)}
                      className="w-full h-9 px-2.5 text-xs bg-[var(--surface)] border border-[var(--line-2)] rounded-lg text-[var(--text)]"
                    >
                      {projects.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} ({p.stage})
                        </option>
                      ))}
                    </select>
                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setQuickSavePickerOpen(false)}
                        className="px-2.5 py-1 text-xs text-[var(--text-2)] hover:text-[var(--text)] cursor-pointer"
                      >
                        Отмена
                      </button>
                      <button
                        type="button"
                        disabled={!quickTargetProjectId}
                        onClick={() => {
                          void handleSaveToProject(quickTargetProjectId);
                        }}
                        className="px-3 py-1 text-xs font-semibold text-[var(--accent-on)] bg-[var(--accent)] rounded-md cursor-pointer"
                      >
                        Сохранить
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* [⋯] Overflow menu */}
            {canWrite && (
              <div className="relative" ref={moreMenuRef}>
                <button
                  type="button"
                  onClick={() => setMoreMenuOpen((v) => !v)}
                  aria-label="Дополнительные действия с расчётом"
                  aria-haspopup="menu"
                  aria-expanded={moreMenuOpen}
                  className="h-8 w-8 inline-flex items-center justify-center text-[var(--text-2)] hover:text-[var(--text)] hover:bg-[var(--hover)] border border-[var(--line-2)] rounded cursor-pointer"
                >
                  <MoreHorizontal className="w-4 h-4" aria-hidden="true" />
                </button>

                {moreMenuOpen && (
                  <div
                    role="menu"
                    className="absolute right-0 top-[calc(100%+6px)] w-56 bg-[var(--surface)] border border-[var(--line-2)] rounded-md p-1.5 z-40 space-y-0.5"
                    style={{ boxShadow: 'var(--shadow-pop)' }}
                  >
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMoreMenuOpen(false);
                        handleSwitchProgram(programId, { empty: true });
                      }}
                      className="w-full px-2.5 py-1.5 rounded-lg text-left text-xs text-[var(--text)] hover:bg-[var(--hover)] cursor-pointer"
                    >
                      Очистить поля (пустое состояние)
                    </button>
                    {activeSavedCalc && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setMoreMenuOpen(false);
                          void onDetachCalculation(activeSavedCalc.id).then(() =>
                            showToast('Расчёт отвязан от цепочки проекта'),
                          );
                        }}
                        className="w-full px-2.5 py-1.5 rounded-lg text-left text-xs text-[var(--text)] hover:bg-[var(--hover)] flex items-center gap-2 cursor-pointer"
                      >
                        <Unlink className="w-3.5 h-3.5 text-[var(--text-3)]" aria-hidden="true" />
                        <span>Отвязать от цепочки</span>
                      </button>
                    )}
                    {activeSavedCalc && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setMoreMenuOpen(false);
                          const toArchive = activeSavedCalc.state !== 'archived';
                          void onArchiveCalculation(activeSavedCalc.id, toArchive).then(() =>
                            showToast(
                              toArchive
                                ? 'Расчёт перенесён в архив'
                                : 'Расчёт восстановлен из архива',
                            ),
                          );
                        }}
                        className="w-full px-2.5 py-1.5 rounded-lg text-left text-xs text-[var(--text)] hover:bg-[var(--hover)] flex items-center gap-2 cursor-pointer"
                      >
                        <Archive className="w-3.5 h-3.5 text-[var(--text-3)]" aria-hidden="true" />
                        <span>
                          {activeSavedCalc.state === 'archived'
                            ? 'Восстановить из архива'
                            : 'Перенести в архив'}
                        </span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Sub-bar: Project · System · Mode · Upstream sources · Beside shortcuts */}
        <div className="px-4 py-2 bg-[var(--side)] flex flex-wrap items-center justify-between gap-2.5 text-xs">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            {/* Project selector including "Без проекта (быстрый)" */}
            <div className="inline-flex items-center gap-1.5">
              {currentProject ? (
                <span
                  className="w-2 h-2 rounded-[2px] rotate-45 shrink-0"
                  style={{ backgroundColor: currentProject.color ?? 'var(--accent)' }}
                  aria-hidden="true"
                />
              ) : (
                <CircleDashed className="w-3.5 h-3.5 text-[var(--text-3)] shrink-0" aria-hidden="true" />
              )}
              <select
                aria-label="Проект для расчёта"
                value={selectedProjectId ?? '__none__'}
                onChange={(e) => {
                  const val = e.target.value === '__none__' ? null : e.target.value;
                  setSelectedProjectId(val);
                  setActiveCalcId(null);
                  
                  if (!val) {
                    setFields((prev) =>
                      prev.map((f) => ({
                        ...f,
                        source: f.source.kind === 'estimate' ? f.source : { ...MANUAL_SOURCE },
                      })),
                    );
                  }
                }}
                className="h-7 px-2 text-xs font-medium bg-[var(--surface)] border border-[var(--line)] rounded-md text-[var(--text)] focus:outline-none focus:border-[var(--accent)]"
              >
                <option value="__none__">Без проекта (быстрый расчёт)</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.shortName || p.name} ({p.stage})
                  </option>
                ))}
              </select>
            </div>

            {/* System selector */}
            <div className="inline-flex items-center gap-1.5">
              <span className="text-[var(--text-3)]">система</span>
              {projectSystems.length > 0 ? (
                <select
                  aria-label="Марка системы"
                  value={
                    projectSystems.some((s) => s.tag === systemTag) ? systemTag : '__custom__'
                  }
                  onChange={(e) => {
                    if (e.target.value !== '__custom__') {
                      setSystemTag(e.target.value);
                      
                    }
                  }}
                  className="h-7 px-2 text-xs font-mono-tech tabular-nums font-semibold bg-[var(--surface)] border border-[var(--line)] rounded-md text-[var(--text)]"
                >
                  {projectSystems.map((s) => (
                    <option key={s.id} value={s.tag}>
                      {s.tag}
                    </option>
                  ))}
                  {!projectSystems.some((s) => s.tag === systemTag) && (
                    <option value="__custom__">{systemTag}</option>
                  )}
                </select>
              ) : (
                <input
                  type="text"
                  aria-label="Марка системы"
                  value={systemTag}
                  onChange={(e) => {
                    setSystemTag(e.target.value);
                    
                  }}
                  className="w-16 h-7 px-2 text-xs font-mono-tech tabular-nums font-semibold bg-[var(--surface)] border border-[var(--line)] rounded-md text-[var(--text)]"
                />
              )}
            </div>

            {/* Mode tag (§2.2) */}
            <span
              data-testid="calc-mode-badge"
              title={modeMeta.hint}
              className="px-2 py-0.5 rounded bg-[var(--surface)] border border-[var(--line)] text-[11px] font-medium text-[var(--text-2)]"
            >
              Режим: <strong className="text-[var(--text)]">{modeMeta.label}</strong>
            </span>

            {linkedSourcesSummary.length > 0 && (
              <span className="text-[11px] text-[var(--text-3)] truncate max-w-[260px]">
                Берёт: {linkedSourcesSummary.join(', ')}
              </span>
            )}
          </div>
        </div>

        {/* §2.4 Amber Stale Strip */}
        {calcState === 'stale' && (
          <div
            role="status"
            data-testid="calc-stale-banner"
            className="px-4 py-2.5 bg-[var(--amber-soft)] border-t border-[var(--amber)]/30 flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--amber-text)]"
          >
            <div className="inline-flex items-center gap-2 min-w-0">
              <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span className="font-medium break-words">
                Изменилось: {staleSummaryText}
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {canWrite && (
                <button
                  type="button"
                  onClick={() => {
                    void handleRecalculateAllDrifts();
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[var(--surface)] border border-[var(--line-2)] text-[var(--text)] font-semibold hover:bg-[var(--hover)] cursor-pointer"
                >
                  <RefreshCw className="w-3 h-3" aria-hidden="true" />
                  <span>Пересчитать</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setDiffModalOpen(true)}
                className="px-2.5 py-1 rounded-md text-xs font-semibold underline hover:opacity-80 cursor-pointer"
              >
                Разница
              </button>
            </div>
          </div>
        )}

        {/* §2.4 Preliminary Notice */}
        {calcState === 'preliminary' && (
          <div
            role="status"
            className="px-4 py-2 bg-[var(--accent-soft)] border-t border-[var(--accent)]/25 flex items-center gap-2 text-xs text-[var(--accent-text)]"
          >
            <Sparkles className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>
              Есть оценочные поля (±10 %). Всё, что выйдет из расчёта (требование, заявка, записка),
              получит пометку «предварительный».
            </span>
          </div>
        )}
      </div>

      {/* §2.7 Main 2-Column Workbench: Left (Inputs + Table + Results) | Right (Inspector) */}
      <div className={`grid grid-cols-1 ${compact ? '' : 'xl:grid-cols-12'} gap-5 items-start`}>
        {/* Left Column */}
        <div className={`${compact ? '' : 'xl:col-span-7'} space-y-4`}>
          {isEmptyState ? (
            /* §2.7 Empty State: one line of hint + two primary buttons */
            <div
              data-testid="calc-empty-state"
              className="p-6 bg-[var(--surface)] border border-dashed border-[var(--line-2)] rounded-md text-center space-y-3"
            >
              <p className="text-sm text-[var(--text-2)]">
                Исходные данные для «{program.title}» ещё не заданы — подставьте из проекта или
                вставьте таблицу из Excel.
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2">
                {currentProject && (
                  <button
                    type="button"
                    onClick={handleFillFromProject}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[var(--accent-on)] bg-[var(--accent)] hover:bg-[var(--accent-hover)] rounded-lg transition-colors cursor-pointer"
                  >
                    <Database className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Подставить из проекта</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setIsEmptyState(false);
                    if (program.tableSpec) {
                      setTableRows(
                        program.tableSpec.sampleTsv
                          ? [program.tableSpec.createEmptyRow(0)]
                          : [],
                      );
                    }
                    setFields(buildInitialFieldsForProgram(program, calcCtx));
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[var(--text)] bg-[var(--side)] hover:bg-[var(--hover)] border border-[var(--line-2)] rounded-lg transition-colors cursor-pointer"
                >
                  <ClipboardPaste className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Вставить из Excel / заполнить</span>
                </button>
              </div>
            </div>
          ) : (
            <>
              {/* Field groups */}
              <div className="bg-[var(--surface)] border border-[var(--line)] rounded-md p-4 space-y-4">
                {currentProject && calcMode === 'project' && canWrite && (
                  <div className="pb-3 border-b border-[var(--line)] flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="text-[var(--text-2)]">
                      Поля не привязаны к проекту — вы можете подставить актуальные значения «
                      {currentProject.shortName || currentProject.name}».
                    </span>
                    <button
                      type="button"
                      onClick={handleFillFromProject}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold text-[var(--accent-text)] bg-[var(--accent-soft)] hover:bg-[var(--sel)] rounded-md whitespace-nowrap cursor-pointer"
                    >
                      <Database className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Подставить из проекта</span>
                    </button>
                  </div>
                )}

                {groupedFieldSpecs.map((group) => (
                  <div key={group.name} className="space-y-2.5">
                    <h3 className="text-[12px] leading-[16px] font-medium text-[var(--text-2)]">
                      {group.name}
                    </h3>
                    <div
                      className={`grid grid-cols-1 gap-3.5 ${
                        group.items.length === 3
                          ? 'sm:grid-cols-3'
                          : group.items.length === 1
                            ? 'sm:grid-cols-1 max-w-md'
                            : 'sm:grid-cols-2'
                      }`}
                    >
                      {group.items.map((spec) => {
                        const field = fields.find((f) => f.key === spec.key) ?? {
                          key: spec.key,
                          value: spec.defaultValue,
                          unit: spec.unit,
                          source: { ...MANUAL_SOURCE },
                        };
                        const candidates = getCompatibleSourcesForField(
                          spec.unitFamily,
                          calcCtx,
                          activeSavedCalc?.id,
                        );
                        const suggestion =
                          currentProject && spec.suggestProjectValue
                            ? spec.suggestProjectValue(calcCtx)
                            : null;
                        const drift = drifts.find((d) => d.fieldKey === spec.key);

                        return (
                          <CalcFieldControl
                            key={spec.key}
                            spec={spec}
                            field={field}
                            canWrite={canWrite}
                            candidates={candidates}
                            projectSuggestion={suggestion}
                            drift={drift}
                            onChangeValue={handleChangeFieldValue}
                            onSelectSource={handleSelectFieldSource}
                            onMakeManual={handleMakeFieldManual}
                            onToggleEstimate={handleToggleFieldEstimate}
                            onAcceptDrift={handleAcceptSingleDrift}
                            onOpenSourceBeside={handleOpenSourceBeside}
                          />
                        );
                      })}
                    </div>
                  </div>
                ))}

                {/* Interactive Σζ fitting helper for Aerodynamics (§2.6) */}
                {program.id === 'aero' && canWrite && (
                  <div className="pt-3 border-t border-[var(--line)] space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11px] font-medium text-[var(--text-3)]">
                        Помощник Σζ — добавить фасонный элемент к сумме КМС:
                      </span>
                      <button
                        type="button"
                        onClick={() => handleChangeFieldValue('sumZeta', 0)}
                        className="text-[11px] text-[var(--text-3)] hover:text-[var(--text)] underline cursor-pointer"
                      >
                        Сбросить Σζ
                      </button>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {STANDARD_FITTING_ZETA.map((fit) => (
                        <button
                          key={fit.id}
                          type="button"
                          onClick={() => {
                            const curr = Number(
                              fields.find((f) => f.key === 'sumZeta')?.value ?? 2.5,
                            );
                            const next = Number(
                              ((Number.isFinite(curr) ? curr : 0) + fit.zeta).toFixed(2),
                            );
                            handleChangeFieldValue('sumZeta', next);
                            showToast(`+ ${fit.label} (ζ = ${fit.zeta}) → Σζ = ${next}`);
                          }}
                          className="px-2 py-1 text-[11px] font-medium text-[var(--text-2)] hover:text-[var(--text)] bg-[var(--side)] hover:bg-[var(--hover)] border border-[var(--line)] rounded-md transition-colors cursor-pointer"
                        >
                          + {fit.label}{' '}
                          <span className="font-mono-tech tabular-nums text-[var(--text-3)]">
                            ({String(fit.zeta).replace('.', ',')})
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Optional Tabular Input (Excel block paste + project fill) */}
              {program.tableSpec && (
                <CalcTableEditor
                  spec={program.tableSpec}
                  rows={tableRows}
                  sourceLabel={tableSourceLabel}
                  canWrite={canWrite}
                  canFillFromProject={Boolean(currentProject && program.tableSpec.buildFromProject)}
                  defaultOpen={program.id === 'airExchange' || tableRows.length > 0}
                  onChangeRows={(nextRows, nextSrc) => {
                    setTableRows(nextRows);
                    setTableSourceLabel(nextSrc ?? null);
                    
                  }}
                  onFillFromProject={() => {
                    if (!program.tableSpec?.buildFromProject) return;
                    const built = program.tableSpec.buildFromProject(calcCtx);
                    if (built) {
                      setTableRows(built.rows);
                      setTableSourceLabel(built.source.label);
                      
                      showToast(`Подставлено строк из проекта: ${built.rows.length}`);
                    } else {
                      showToast('В проекте пока нет помещений для подстановки');
                    }
                  }}
                />
              )}

              {/* Declarative Mollier i-d Chart (for i-d diagram program) */}
              {computeResult.mollierData && <MollierIdChart data={computeResult.mollierData} />}

              {/* Declarative Multi-section Aerodynamics & Imbalance Table */}
              {computeResult.aeroNetwork && computeResult.aeroNetwork.sections.length > 0 && (
                <div className="bg-[var(--surface)] border border-[var(--line)] rounded-md p-4 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-[13px] font-semibold text-[var(--text)]">
                      Расчёт по участкам (Альтшуль) и невязки ответвлений
                    </h3>
                    <span className="text-[12px] font-mono-tech tabular-nums text-[var(--text-2)]">
                      Магистраль: {computeResult.aeroNetwork.mainSectionsPa} Па · Элементы:{' '}
                      {computeResult.aeroNetwork.elementsPa} Па
                    </span>
                  </div>
                  <div className="overflow-x-auto border border-[var(--line)] rounded-md">
                    <table className="w-full text-[12px] text-left">
                      <thead className="bg-[var(--side)] text-[var(--text-2)] border-b border-[var(--line)]">
                        <tr>
                          <th className="px-2.5 py-2 font-medium">№</th>
                          <th className="px-2.5 py-2 font-medium">Ветвь</th>
                          <th className="px-2.5 py-2 font-medium">Сечение</th>
                          <th data-numeric="true" className="px-2.5 py-2 font-medium num-cell">v, м/с</th>
                          <th data-numeric="true" className="px-2.5 py-2 font-medium num-cell">λ</th>
                          <th data-numeric="true" className="px-2.5 py-2 font-medium num-cell">R, Па/м</th>
                          <th data-numeric="true" className="px-2.5 py-2 font-medium num-cell">Z, Па</th>
                          <th data-numeric="true" className="px-2.5 py-2 font-medium num-cell">Rl + Z, Па</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--line)]">
                        {computeResult.aeroNetwork.sections.map((sec, idx) => (
                          <tr key={`${sec.no}-${idx}`} className="hover:bg-[var(--hover)]/60">
                            <td className="px-2.5 py-1.5 font-mono-tech tabular-nums text-[var(--text)]">{sec.no}</td>
                            <td className="px-2.5 py-1.5 font-semibold text-[var(--text)]">{sec.branch}</td>
                            <td className="px-2.5 py-1.5 font-mono-tech tabular-nums text-[var(--text-2)]">{sec.sizeStr}</td>
                            <td data-numeric="true" className="px-2.5 py-1.5 num-cell font-mono-tech tabular-nums text-[var(--text)]">
                              {sec.ok && sec.sizing ? String(sec.sizing.actualVelocityMs).replace('.', ',') : '—'}
                            </td>
                            <td data-numeric="true" className="px-2.5 py-1.5 num-cell font-mono-tech tabular-nums text-[var(--text-3)]">
                              {sec.ok && sec.sizing ? String(sec.sizing.lambda).replace('.', ',') : '—'}
                            </td>
                            <td data-numeric="true" className="px-2.5 py-1.5 num-cell font-mono-tech tabular-nums text-[var(--text-2)]">
                              {sec.ok && sec.sizing ? String(sec.sizing.specificFrictionPaPerM).replace('.', ',') : '—'}
                            </td>
                            <td data-numeric="true" className="px-2.5 py-1.5 num-cell font-mono-tech tabular-nums text-[var(--text-2)]">
                              {sec.ok && sec.sizing ? String(sec.sizing.localLossPa).replace('.', ',') : '—'}
                            </td>
                            <td data-numeric="true" className="px-2.5 py-1.5 num-cell font-mono-tech tabular-nums font-semibold text-[var(--text)]">
                              {sec.ok ? String(sec.totalSectionPa).replace('.', ',') : '—'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {computeResult.aeroNetwork.imbalances.length > 0 && (
                    <div className="flex flex-wrap gap-2 text-xs">
                      {computeResult.aeroNetwork.imbalances.map((imb) => {
                        const bad = Math.abs(imb.imbalancePct) > 10;
                        return (
                          <span
                            key={imb.branch}
                            className={`px-2 py-1 rounded-md border font-mono-tech tabular-nums ${
                              bad
                                ? 'bg-[var(--amber-soft)] border-[var(--amber)]/35 text-[var(--amber-text)]'
                                : 'bg-[var(--green-soft)] border-[var(--green)]/30 text-[var(--green-text)]'
                            }`}
                          >
                            Невязка {imb.branch} (уч. {imb.parallelMain}):{' '}
                            {String(imb.imbalancePct).replace('.', ',')} %
                          </span>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* Declarative Air Exchange per-room & per-system Breakdown */}
              {computeResult.airExchangeBreakdown && computeResult.airExchangeBreakdown.rooms.length > 0 && (
                <div className="bg-[var(--surface)] border border-[var(--line)] rounded-md p-4 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-[13px] font-semibold text-[var(--text)]">
                      Итог по помещениям и системам (округление вверх до 5 м³/ч)
                    </h3>
                    <div className="flex flex-wrap gap-1.5">
                      {computeResult.airExchangeBreakdown.bySystem.map((s) => (
                        <span
                          key={s.tag}
                          className="px-2 py-0.5 rounded-sm bg-[var(--accent-soft)] text-[var(--accent-text)] font-mono-tech tabular-nums text-[11px] font-semibold"
                        >
                          {s.tag}: {s.airflowM3h.toLocaleString('ru-RU')} м³/ч
                        </span>
                      ))}
                    </div>
                  </div>
                  <div className="overflow-x-auto border border-[var(--line)] rounded-md">
                    <table className="w-full text-[12px] text-left">
                      <thead className="bg-[var(--side)] text-[var(--text-2)] border-b border-[var(--line)]">
                        <tr>
                          <th className="px-2.5 py-2 font-medium">№</th>
                          <th className="px-2.5 py-2 font-medium">Помещение</th>
                          <th className="px-2.5 py-2 font-medium">Системы</th>
                          <th data-numeric="true" className="px-2.5 py-2 font-medium num-cell">V, м³</th>
                          <th data-numeric="true" className="px-2.5 py-2 font-medium num-cell">Приток, м³/ч</th>
                          <th data-numeric="true" className="px-2.5 py-2 font-medium num-cell">Вытяжка, м³/ч</th>
                          <th className="px-2.5 py-2 font-medium">Определяет</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--line)]">
                        {computeResult.airExchangeBreakdown.rooms.map((rm, idx) => (
                          <tr key={`${rm.no}-${idx}`} className="hover:bg-[var(--hover)]/60">
                            <td className="px-2.5 py-1.5 font-mono-tech tabular-nums text-[var(--text-2)]">{rm.no}</td>
                            <td className="px-2.5 py-1.5 font-medium text-[var(--text)]">{rm.name}</td>
                            <td className="px-2.5 py-1.5 font-mono-tech tabular-nums text-[var(--text-2)]">{rm.systems}</td>
                            <td data-numeric="true" className="px-2.5 py-1.5 num-cell font-mono-tech tabular-nums text-[var(--text-3)]">
                              {rm.volumeM3.toLocaleString('ru-RU')}
                            </td>
                            <td data-numeric="true" className="px-2.5 py-1.5 num-cell font-mono-tech tabular-nums font-semibold text-[var(--text)]">
                              {rm.supplyM3h > 0 ? rm.supplyM3h.toLocaleString('ru-RU') : '—'}
                            </td>
                            <td data-numeric="true" className="px-2.5 py-1.5 num-cell font-mono-tech tabular-nums text-[var(--text)]">
                              {rm.exhaustM3h > 0 ? rm.exhaustM3h.toLocaleString('ru-RU') : '—'}
                            </td>
                            <td className="px-2.5 py-1.5 text-[var(--text-2)]">{rm.governingLabel}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* §2.7 Live Result directly below inputs (Stitch 4_calculations KPI cards) */}
              <div className="bg-[var(--side)] border border-[var(--line)] rounded-md p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[13px] font-semibold text-[var(--text)]">
                    Результаты расчёта · {systemTag || 'П1'}
                    {calcState === 'preliminary' ? ' (предварительный)' : ''}
                  </span>
                  <span className="text-[11px] text-[var(--text-3)]">
                    Нажмите на число, чтобы подсветить формулу справа
                  </span>
                </div>

                {computeResult.error ? (
                  <div
                    role="alert"
                    className="p-3 rounded-md bg-[var(--rose-soft)] border border-[var(--rose)]/35 text-[12px] text-[var(--rose-text)] font-medium"
                  >
                    {computeResult.error}
                  </div>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {computeResult.outputs.map((out) => {
                      const isSelected = highlightedFormulaId === out.formulaId;
                      return (
                        <button
                          key={out.key}
                          type="button"
                          onClick={() => setHighlightedFormulaId(out.formulaId)}
                          className={`text-left p-3 rounded-md border transition-colors cursor-pointer ${
                            isSelected
                              ? 'bg-[var(--accent-soft)] border-[var(--accent)]'
                              : 'bg-[var(--surface)] border-[var(--line)] hover:border-[var(--line-2)]'
                          }`}
                        >
                          <p className="text-[12px] font-medium text-[var(--text-2)] truncate">
                            {out.label}
                          </p>
                          <p
                            className={`mt-1 font-mono-tech tabular-nums font-semibold truncate ${
                              out.primary ? 'text-[18px] leading-tight' : 'text-[14px] leading-tight'
                            } ${
                              out.verdict === 'fail'
                                ? 'text-[var(--rose-text)]'
                                : out.verdict === 'warn'
                                  ? 'text-[var(--amber-text)]'
                                  : out.primary
                                    ? 'text-[var(--accent-text)]'
                                    : 'text-[var(--text)]'
                            }`}
                          >
                            {out.formatted}{' '}
                            <span className="text-[12px] font-normal text-[var(--text-2)]">
                              {out.unit}
                            </span>
                          </p>
                        </button>
                      );
                    })}
                  </div>
                )}

                {/* Quick downstream buttons */}
                {!computeResult.error && computeResult.airflowM3h > 0 && (
                  <div className="pt-3 border-t border-[var(--line)] flex flex-wrap gap-2">
                    {canWrite && (
                      <button
                        type="button"
                        onClick={() => handleGiveToRequest('without-pressure')}
                        className="inline-flex items-center gap-1.5 h-8 px-3 text-[12px] font-semibold text-[var(--accent-on)] bg-[var(--accent)] hover:bg-[var(--accent-hover)] rounded transition-colors whitespace-nowrap cursor-pointer"
                      >
                        <span>В черновик заявки (без напора)</span>
                        <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    )}
                    {canWrite && computeResult.estimatedPressurePa && (
                      <button
                        type="button"
                        onClick={() => handleGiveToRequest('with-pressure')}
                        className="inline-flex items-center gap-1.5 h-8 px-3 text-[12px] font-medium text-[var(--text)] bg-[var(--surface)] hover:bg-[var(--hover)] border border-[var(--line-2)] rounded transition-colors whitespace-nowrap cursor-pointer"
                      >
                        <span>В черновик с ΔP ({computeResult.estimatedPressurePa} Па)</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        onOpenSelectionWithAirflow(
                          computeResult.airflowM3h,
                          computeResult.estimatedPressurePa,
                        )
                      }
                      className="inline-flex items-center gap-1.5 h-8 px-3 text-[12px] font-semibold text-[var(--accent-text)] bg-[var(--accent-soft)] hover:bg-[var(--sel)] rounded transition-colors whitespace-nowrap cursor-pointer"
                    >
                      <span>Подобрать в каталоге ВЕЗА</span>
                    </button>
                    {selectedProjectId && onOpenSettingsBeside && (
                      <button
                        type="button"
                        onClick={() => onOpenSettingsBeside(selectedProjectId, 'systems')}
                        className="inline-flex items-center gap-1.5 px-2 py-1.5 text-xs font-medium text-[var(--text-2)] hover:text-[var(--text)] underline-offset-2 hover:underline rounded-lg cursor-pointer whitespace-nowrap"
                      >
                        <span>Системы проекта</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            </>
          )}
        </div>

        {/* Right Column: §2.7 Inspector */}
        <div className={`${compact ? '' : 'xl:col-span-5'}`}>
          <CalcInspectorPanel
            formulas={computeResult.formulas}
            highlightedFormulaId={highlightedFormulaId}
            ruleChecks={computeResult.ruleChecks}
            assumptions={computeResult.assumptions}
            fields={fields}
            activeSavedCalc={activeSavedCalc}
            currentRevision={currentRevision}
            canWrite={canWrite}
            onSelectFormula={(fid) => setHighlightedFormulaId(fid)}
            onApplyRuleFix={handleApplyRuleFix}
            onOpenSourceBeside={handleOpenSourceBeside}
            onMakeFieldManual={handleMakeFieldManual}
            onDetachFromChain={() => {
              if (!activeSavedCalc) return;
              void onDetachCalculation(activeSavedCalc.id).then(() =>
                showToast('Расчёт отвязан от цепочки проекта'),
              );
            }}
            onRestoreRevision={handleRestoreRevision}
          />
        </div>
      </div>

      {/* Saved Calculations Journal */}
      <div className="pt-2 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-3">
            <h3 className="text-[15px] leading-[20px] font-semibold text-[var(--text)]">
              Журнал расчётов{' '}
              <span className="font-mono-tech tabular-nums text-[var(--text-2)]">
                ({visibleJournalCalcs.length})
              </span>
            </h3>
            <div className="inline-flex items-center p-0.5 bg-[var(--side)] border border-[var(--line-2)] rounded text-[11px]">
              <button
                type="button"
                onClick={() => setJournalScope('project')}
                className={`px-2.5 py-1 rounded-sm font-medium cursor-pointer ${
                  journalScope === 'project'
                    ? 'bg-[var(--surface)] text-[var(--text)] font-semibold'
                    : 'text-[var(--text-2)] hover:text-[var(--text)]'
                }`}
              >
                Текущий проект
              </button>
              <button
                type="button"
                onClick={() => setJournalScope('all')}
                className={`px-2.5 py-1 rounded-sm font-medium cursor-pointer ${
                  journalScope === 'all'
                    ? 'bg-[var(--surface)] text-[var(--text)] font-semibold'
                    : 'text-[var(--text-2)] hover:text-[var(--text)]'
                }`}
              >
                Все проекты
              </button>
            </div>
            <label className="inline-flex items-center gap-1.5 text-xs text-[var(--text-3)] cursor-pointer">
              <input
                type="checkbox"
                checked={showArchivedInJournal}
                onChange={(e) => setShowArchivedInJournal(e.target.checked)}
                className="accent-[var(--accent)]"
              />
              <span>Показать архив</span>
            </label>
          </div>

          {canWrite && staleJournalCalcs.length > 0 && (
            <button
              type="button"
              onClick={() => setBatchRecalcOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[var(--amber-text)] bg-[var(--amber-soft)] hover:opacity-90 border border-[var(--amber)]/35 rounded-lg cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Пересчитать устаревшие ({staleJournalCalcs.length})</span>
            </button>
          )}
        </div>

        {visibleJournalCalcs.length === 0 ? (
          <div className="p-6 text-center bg-[var(--side)] border border-[var(--line)] rounded-md text-[13px] text-[var(--text-2)]">
            Сохранённых расчётов пока нет. Нажмите «Сохранить в проект» (Ctrl+S), чтобы зафиксировать
            первую редакцию.
          </div>
        ) : (
          <div className="border border-[var(--line)] rounded-md overflow-hidden bg-[var(--surface)]">
            <div className="divide-y divide-[var(--line)]">
              {visibleJournalCalcs.map((calc) => {
                const proj = projects.find((p) => p.id === calc.projectId);
                const effectiveState =
                  calc.state ?? (calc.stale ? 'stale' : calc.preliminary ? 'preliminary' : 'actual');
                const meta = CALC_STATE_META[effectiveState];
                const isSelected = calc.id === activeCalcId;

                return (
                  <div
                    key={calc.id}
                    className={`p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors ${
                      isSelected ? 'bg-[var(--sel)]/50' : 'hover:bg-[var(--hover)]'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => loadSavedCalculation(calc)}
                          className="text-sm font-semibold text-[var(--text)] hover:text-[var(--accent)] text-left truncate cursor-pointer"
                        >
                          {calc.title}
                        </button>
                        <span className="font-mono-tech tabular-nums text-[11px] text-[var(--text-3)]">
                          ред. {calc.revision ?? 1}
                        </span>
                        <span
                          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] font-medium"
                          style={{ backgroundColor: meta.bgColor, color: meta.textColor }}
                        >
                          <span
                            className="w-1.5 h-1.5 rounded-full"
                            style={{ backgroundColor: meta.dotColor }}
                            aria-hidden="true"
                          />
                          {meta.label}
                        </span>
                      </div>
                      <p className="text-xs text-[var(--text-3)] mt-0.5">
                        {proj?.name ?? 'Без проекта'}
                        {calc.systemTag ? ` · ${calc.systemTag}` : ''} ·{' '}
                        <span className="font-mono-tech tabular-nums">
                          {formatRelativeTimeRu(calc.updatedAt || calc.createdAt)}
                        </span>
                      </p>
                      <p className="text-xs font-mono-tech tabular-nums text-[var(--text-2)] mt-1">
                        L = {calc.airflowM3h.toLocaleString('ru-RU')} м³/ч · {calc.summary}
                      </p>
                      {(calc.stale || effectiveState === 'stale') && calc.staleReason && (
                        <p className="text-[11px] text-[var(--amber-text)] mt-1">
                          Причина: {calc.staleReason}
                        </p>
                      )}
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => loadSavedCalculation(calc)}
                        className="px-2.5 py-1.5 text-xs font-semibold text-[var(--accent)] hover:bg-[var(--accent-soft)] rounded-md transition-colors whitespace-nowrap cursor-pointer"
                      >
                        {isSelected ? 'Открыт' : 'Открыть'}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onOpenSelectionWithAirflow(calc.airflowM3h, calc.estimatedPressurePa)
                        }
                        className="px-2.5 py-1.5 text-xs font-medium text-[var(--text-2)] hover:text-[var(--text)] hover:bg-[var(--hover)] rounded-md transition-colors whitespace-nowrap cursor-pointer"
                      >
                        Подобрать
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* §2.4 "Разница" Diff Modal for Stale Calculation */}
      {diffModalOpen && (
        <ModalRoot onClose={() => setDiffModalOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Разница при пересчёте устаревшего расчёта"
          className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4"
        >
          <div className="w-full max-w-lg bg-[var(--surface)] border border-[var(--line-2)] rounded-lg overflow-hidden" style={{ boxShadow: 'var(--shadow-win)' }}>
            <div className="px-4 py-3 border-b border-[var(--line)] flex items-center justify-between">
              <h3 className="text-[14px] font-semibold text-[var(--text)]">
                Разница: было → станет ({program.shortTitle} · {systemTag})
              </h3>
              <button
                type="button"
                onClick={() => setDiffModalOpen(false)}
                aria-label="Закрыть окно разницы"
                className="p-1 rounded-lg text-[var(--text-3)] hover:text-[var(--text)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-3 text-xs">
              {drifts.length > 0 ? (
                <div className="space-y-1.5">
                  <p className="font-semibold text-[var(--text-2)]">Изменённые источники:</p>
                  {drifts.map((d) => (
                    <div
                      key={d.fieldKey}
                      className="flex items-center justify-between p-2 rounded-lg bg-[var(--side)] border border-[var(--line)]"
                    >
                      <span className="text-[var(--text)]">{d.fieldLabel}</span>
                      <span className="font-mono-tech tabular-nums">
                        <span className="text-[var(--text-3)] line-through mr-1.5">
                          {d.fromValue.toLocaleString('ru-RU')}
                        </span>
                        <span className="text-[var(--amber-text)] font-semibold">
                          → {d.toValue.toLocaleString('ru-RU')} {d.unit}
                        </span>
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-[var(--text-2)]">{staleSummaryText}</p>
              )}

              {recalculatedPreview && (
                <div className="p-3 rounded-lg bg-[var(--side)] border border-[var(--line)] space-y-1">
                  <p className="font-semibold text-[var(--text-2)]">Итог расчёта:</p>
                  <p className="font-mono-tech tabular-nums text-[var(--text-3)]">
                    Было: {computeResult.summary}
                  </p>
                  <p className="font-mono-tech tabular-nums text-[var(--green-text)] font-semibold">
                    Станет: {recalculatedPreview.summary}
                  </p>
                </div>
              )}
            </div>
            <div className="px-4 py-3 border-t border-[var(--line)] bg-[var(--side)] flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setDiffModalOpen(false)}
                className="px-3 py-1.5 text-xs text-[var(--text-2)] hover:text-[var(--text)] cursor-pointer"
              >
                Закрыть
              </button>
              {canWrite && (
                <button
                  type="button"
                  onClick={() => {
                    void handleRecalculateAllDrifts();
                  }}
                  className="px-3.5 py-1.5 text-xs font-semibold text-[var(--accent-on)] bg-[var(--accent)] hover:bg-[var(--accent-hover)] rounded-lg cursor-pointer"
                >
                  Принять и пересчитать
                </button>
              )}
            </div>
          </div>
        </ModalRoot>
      )}

      {/* §2.4 Batch Recalculate Stale Preview Modal */}
      {batchRecalcOpen && (
        <ModalRoot onClose={() => setBatchRecalcOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Пересчёт устаревших расчётов"
          className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4"
        >
          <div className="w-full max-w-xl bg-[var(--surface)] border border-[var(--line-2)] rounded-lg overflow-hidden" style={{ boxShadow: 'var(--shadow-win)' }}>
            <div className="px-4 py-3 border-b border-[var(--line)] flex items-center justify-between">
              <h3 className="text-[14px] font-semibold text-[var(--text)]">
                Пересчитать устаревшие расчёты ({batchPreviewItems.length})
              </h3>
              <button
                type="button"
                onClick={() => setBatchRecalcOpen(false)}
                aria-label="Закрыть окно пересчёта"
                className="p-1 rounded-lg text-[var(--text-3)] hover:text-[var(--text)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-2.5 max-h-80 overflow-y-auto text-xs">
              <p className="text-[var(--text-2)]">
                Предпросмотр «было → стало». Для каждого расчёта будет создана новая редакция, а
                предыдущая уйдёт в архив.
              </p>
              {batchPreviewItems.map((item) => (
                <div
                  key={item.calc.id}
                  className="p-3 rounded-lg bg-[var(--side)] border border-[var(--line)] space-y-1"
                >
                  <p className="font-semibold text-[var(--text)]">
                    {item.calc.title} · ред. {item.calc.revision ?? 1} →{' '}
                    {(item.calc.revision ?? 1) + 1}
                  </p>
                  <p className="font-mono-tech tabular-nums text-[11px] text-[var(--text-3)]">
                    Было: {item.calc.summary}
                  </p>
                  <p className="font-mono-tech tabular-nums text-[11px] text-[var(--green-text)] font-semibold">
                    Станет: {item.recomputed.summary}
                  </p>
                </div>
              ))}
            </div>
            <div className="px-4 py-3 border-t border-[var(--line)] bg-[var(--side)] flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setBatchRecalcOpen(false)}
                className="px-3 py-1.5 text-xs text-[var(--text-2)] cursor-pointer"
              >
                Отмена
              </button>
              <button
                type="button"
                onClick={() => {
                  void handleConfirmBatchRecalc();
                }}
                className="px-3.5 py-1.5 text-xs font-semibold text-[var(--accent-on)] bg-[var(--accent)] hover:bg-[var(--accent-hover)] rounded-lg cursor-pointer"
              >
                Пересчитать все ({batchPreviewItems.length})
              </button>
            </div>
          </div>
        </ModalRoot>
      )}
    </div>
  );
};
