import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { DirtyEntry } from './workspace/WorkspacePaneContext';
import { stableSerialize } from '../../utils/dirtyCompare';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronUp,
  Download,
  FileJson,
  FileSpreadsheet,
  MapPin,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  Upload,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type {
  BuildingType,
  HvacProject,
  HvacSystem,
  ProjectSettings,
  Room,
  UserProfile,
} from '../../types/hvac';
import {
  BUILDING_TYPES,
  findSp131City,
  getRegionalVezaManager,
  PROJECT_COLOR_SWATCHES,
  SP131_CITIES,
} from '../../data/sp131Climate';
import { buildDefaultProjectSettings } from '../../utils/projectData';
import {
  downloadHovsTemplateXlsx,
  HOVS_TEMPLATE_FILENAME,
  parseHovsFileOrText,
  SAMPLE_HOVS_TSV,
} from '../../utils/hovsExcelTemplate';
import {
  parseProjectImportJson,
  SAMPLE_PROJECT_EXPORT_JSON,
} from '../../utils/projectJsonImport';
import { searchRegisteredUsers, type RegisteredUserSearchItem } from '../../api';
import { ModalRoot } from '../ModalRoot';
import { shortProjectName } from '../../utils/timeFormat';

export interface NewProjectWizardResult {
  project: Omit<HvacProject, 'id'>;
  rooms: Omit<Room, 'id' | 'projectId'>[];
  systems: Omit<HvacSystem, 'id' | 'projectId'>[];
}

interface NewProjectWizardModalProps {
  open: boolean;
  currentUser: UserProfile;
  colleagues: UserProfile[];
  onClose: () => void;
  onComplete: (result: NewProjectWizardResult) => Promise<void> | void;
  onDirtyChange?: (entry: DirtyEntry | null) => void;
}

/** Срок выдачи по умолчанию: через 30 дней от сегодняшнего дня (локальная дата). */
function defaultDeadline(): string {
  const d = new Date();
  d.setDate(d.getDate() + 30);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

const STAGES: HvacProject['stage'][] = [
  'Стадия П',
  'Стадия РД',
  'Тендер',
  'Реконструкция',
];

function userProfileToSearchItem(u: UserProfile): RegisteredUserSearchItem {
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    company: u.orgName,
    roleLabel: u.roleLabel,
    initials: u.initials,
  };
}

export const NewProjectWizardModal: React.FC<NewProjectWizardModalProps> = ({
  open,
  currentUser,
  colleagues,
  onClose,
  onComplete,
  onDirtyChange,
}) => {
  const [step, setStep] = useState<1 | 2 | 3>(1);

  // Step 1 (minimal required fields)
  const [name, setName] = useState('');
  const [city, setCity] = useState('Москва');
  const [cityDropdownOpen, setCityDropdownOpen] = useState(false);
  const [cityHighlightIdx, setCityHighlightIdx] = useState(-1);
  const cityBoxRef = useRef<HTMLDivElement | null>(null);
  const [stage, setStage] = useState<HvacProject['stage']>('Стадия П');

  // Optional project parameters (inside Step 2 collapsible block)
  const [extraParamsOpen, setExtraParamsOpen] = useState(false);
  const [shortName, setShortName] = useState('');
  const [code, setCode] = useState('');
  const [buildingType, setBuildingType] = useState<BuildingType>('Общественное / офисы');
  const [deadline, setDeadline] = useState(defaultDeadline);
  const [color, setColor] = useState('#2B7A34');
  const [description, setDescription] = useState('');

  // Optional fields preserved when importing from project JSON
  const [importedMeta, setImportedMeta] = useState<{
    fileName: string;
    address?: string;
    floors?: number;
    customer?: string;
    generalDesigner?: string;
    gip?: string;
    settingsOverride?: Partial<ProjectSettings>;
    warnings: string[];
    systemsCount: number;
  } | null>(null);
  const jsonInputRef = useRef<HTMLInputElement | null>(null);
  const hovsFileInputRef = useRef<HTMLInputElement | null>(null);

  // Step 2 (optional ГОСТ ХОВС import)
  const [pasteText, setPasteText] = useState('');
  const [uploadedFileName, setUploadedFileName] = useState<string | null>(null);
  const [stagedRooms, setStagedRooms] = useState<Room[]>([]);
  const [stagedSystems, setStagedSystems] = useState<HvacSystem[]>([]);

  // Step 3 (optional team — ONLY registered LKOUT users)
  const [selectedMemberIds, setSelectedMemberIds] = useState<string[]>([]);
  const [knownUsersById, setKnownUsersById] = useState<Record<string, RegisteredUserSearchItem>>({});
  const [userSearchQuery, setUserSearchQuery] = useState('');
  const [userSearchResults, setUserSearchResults] = useState<RegisteredUserSearchItem[]>([]);
  const [searchingUsers, setSearchingUsers] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);
  const [initialSnap, setInitialSnap] = useState<string>('');

  const resetFormFields = () => {
    setStep(1);
    setName('');
    setShortName('');
    setCode('');
    setCity('Москва');
    setCityDropdownOpen(false);
    setCityHighlightIdx(-1);
    setStage('Стадия П');
    setExtraParamsOpen(false);
    setBuildingType('Общественное / офисы');
    setDeadline(defaultDeadline());
    setColor('#2B7A34');
    setDescription('');
    setImportedMeta(null);
    setPasteText('');
    setUploadedFileName(null);
    setStagedRooms([]);
    setStagedSystems([]);
    setSelectedMemberIds([]);
    setKnownUsersById({});
    setUserSearchQuery('');
    setUserSearchResults([]);
    setSearchingUsers(false);
    setError(null);
    setSubmitting(false);
    if (jsonInputRef.current) jsonInputRef.current.value = '';
    if (hovsFileInputRef.current) hovsFileInputRef.current.value = '';
  };

  useEffect(() => {
    if (!open) {
      resetFormFields();
    }
  }, [open]);

  // Close city dropdown on outside click
  useEffect(() => {
    if (!cityDropdownOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (cityBoxRef.current && !cityBoxRef.current.contains(e.target as Node)) {
        setCityDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [cityDropdownOpen]);

  // Silent SP 131 fallback in background for buildDefaultProjectSettings
  const sp131 = useMemo(() => findSp131City(city) ?? SP131_CITIES[0], [city]);
  const regionalManager = useMemo(() => getRegionalVezaManager(city), [city]);

  const filteredCities = useMemo(() => {
    const q = city.trim().toLowerCase();
    if (!q) return SP131_CITIES.map((c) => c.city);
    return SP131_CITIES.map((c) => c.city).filter((cName) =>
      cName.toLowerCase().includes(q),
    );
  }, [city]);

  const orgColleagues = useMemo(
    () =>
      colleagues
        .filter((u) => u.id !== currentUser.id && u.orgId === currentUser.orgId)
        .map(userProfileToSearchItem),
    [colleagues, currentUser],
  );

  // Debounced 200ms search for registered LKOUT users (with offline/demo fallback)
  useEffect(() => {
    if (!open || step !== 3) return;
    const q = userSearchQuery.trim();
    if (q.length < 2) {
      setUserSearchResults([]);
      setSearchingUsers(false);
      return;
    }

    let cancelled = false;
    setSearchingUsers(true);
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const remote = await searchRegisteredUsers(q);
          if (cancelled) return;
          setUserSearchResults(remote);
          setKnownUsersById((prev) => {
            const next = { ...prev };
            for (const u of remote) next[u.id] = u;
            return next;
          });
        } catch {
          if (cancelled) return;
          const lower = q.toLowerCase();
          const fallback = colleagues
            .filter((u) => u.id !== currentUser.id)
            .filter(
              (u) =>
                u.name.toLowerCase().includes(lower) ||
                u.email.toLowerCase().includes(lower) ||
                u.orgName.toLowerCase().includes(lower) ||
                u.roleLabel.toLowerCase().includes(lower),
            )
            .map(userProfileToSearchItem);
          setUserSearchResults(fallback);
          setKnownUsersById((prev) => {
            const next = { ...prev };
            for (const u of fallback) next[u.id] = u;
            return next;
          });
        } finally {
          if (!cancelled) setSearchingUsers(false);
        }
      })();
    }, 200);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [open, step, userSearchQuery, colleagues, currentUser.id]);

  const currentSnap = useMemo(
    () =>
      stableSerialize({
        name: name.trim(),
        shortName: shortName.trim(),
        code: code.trim(),
        city: city.trim(),
        stage,
        buildingType,
        deadline,
        color,
        description: description.trim(),
        importedMeta,
        pasteText: pasteText.trim(),
        stagedRooms,
        stagedSystems,
        selectedMemberIds,
      }),
    [
      name,
      shortName,
      code,
      city,
      stage,
      buildingType,
      deadline,
      color,
      description,
      importedMeta,
      pasteText,
      stagedRooms,
      stagedSystems,
      selectedMemberIds,
    ],
  );

  React.useEffect(() => {
    if (open) {
      setInitialSnap(currentSnap);
      setConfirmDiscardOpen(false);
    }
  }, [open]);

  const isDirty = Boolean(open && initialSnap && currentSnap !== initialSnap);

  const onDirtyChangeRef = useRef(onDirtyChange);
  onDirtyChangeRef.current = onDirtyChange;

  React.useEffect(() => {
    const notify = onDirtyChangeRef.current;
    if (!notify) return;
    notify(
      isDirty
        ? { label: `Мастер нового проекта${name.trim() ? ` «${name.trim()}»` : ''}` }
        : null,
    );
    return () => onDirtyChangeRef.current?.(null);
  }, [isDirty, name]);

  const requestClose = () => {
    if (submitting) return;
    if (confirmDiscardOpen) {
      setConfirmDiscardOpen(false);
      return;
    }
    if (isDirty) {
      setConfirmDiscardOpen(true);
      return;
    }
    onClose();
  };

  if (!open) return null;

  const validateStep1 = (): boolean => {
    if (name.trim().length < 3) {
      setError('Введите название объекта (минимум 3 символа).');
      return false;
    }
    if (!city.trim()) {
      setError('Укажите город объекта.');
      return false;
    }
    setError(null);
    return true;
  };

  const toggleInviteMember = (user: RegisteredUserSearchItem) => {
    setKnownUsersById((prev) => ({ ...prev, [user.id]: user }));
    setSelectedMemberIds((prev) =>
      prev.includes(user.id) ? prev.filter((id) => id !== user.id) : [...prev, user.id],
    );
  };

  const resolveSelectedUser = (id: string): RegisteredUserSearchItem | undefined => {
    if (knownUsersById[id]) return knownUsersById[id];
    const fromColleagues = colleagues.find((u) => u.id === id);
    return fromColleagues ? userProfileToSearchItem(fromColleagues) : undefined;
  };

  const handleApplyPaste = async () => {
    if (!pasteText.trim()) return;
    try {
      const res = await parseHovsFileOrText(
        pasteText,
        'draft-proj',
        uploadedFileName ? `${uploadedFileName} · ХОВС` : 'вставка Excel',
      );
      if (res.systems.length === 0) {
        setError('Не удалось распознать строки таблицы ХОВС. Проверьте формат колонок.');
        return;
      }
      setStagedSystems((prev) => [...prev, ...res.systems]);
      setPasteText('');
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось разобрать вставленные строки.');
    }
  };

  const handleLoadSampleHovs = async () => {
    try {
      const res = await parseHovsFileOrText(
        SAMPLE_HOVS_TSV,
        'draft-proj',
        `${HOVS_TEMPLATE_FILENAME} · ХОВС`,
      );
      setUploadedFileName(HOVS_TEMPLATE_FILENAME);
      setStagedSystems(res.systems);
      setError(null);
    } catch (err) {
      setUploadedFileName(null);
      setError(
        err instanceof Error
          ? err.message
          : 'Не удалось загрузить пример таблицы ХОВС.',
      );
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const res = await parseHovsFileOrText(file, 'draft-proj', file.name);
      if (res.systems.length === 0) {
        setUploadedFileName(null);
        setError(
          'В файле не найдены строки систем ХОВС. Скачайте пример шаблона (.xlsx) или вставьте таблицу из Excel ниже.',
        );
        return;
      }
      setUploadedFileName(file.name);
      setStagedSystems(res.systems);
      setError(null);
    } catch (err) {
      setUploadedFileName(null);
      setError(
        err instanceof Error
          ? err.message
          : 'Не удалось прочитать файл. Загрузите .xlsx / .csv по шаблону ХОВС или вставьте строки из Excel.',
      );
    } finally {
      if (hovsFileInputRef.current) hovsFileInputRef.current.value = '';
    }
  };

  const handleImportProjectJsonFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const rawText = typeof reader.result === 'string' ? reader.result : '';
        const parsed = parseProjectImportJson(rawText, file.name);
        if (!parsed.ok) {
          setError(parsed.error);
          setImportedMeta(null);
          return;
        }
        const d = parsed.data;
        setName(d.name);
        setShortName(d.shortName);
        setCode(d.code);
        setCity(d.city);
        setStage(d.stage);
        setBuildingType(d.buildingType);
        setDeadline(d.deadline);
        setColor(d.color);
        setDescription(d.description);
        setStagedRooms(d.rooms);
        setStagedSystems(d.systems);
        if (d.systems.length > 0) {
          setUploadedFileName(file.name);
        }
        setImportedMeta({
          fileName: file.name,
          address: d.address,
          floors: d.floors,
          customer: d.customer,
          generalDesigner: d.generalDesigner,
          gip: d.gip,
          settingsOverride: d.settingsOverride,
          warnings: parsed.warnings,
          systemsCount: d.systems.length,
        });
        setError(null);
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : 'Не удалось разобрать JSON-файл проекта.',
        );
        setImportedMeta(null);
      } finally {
        if (jsonInputRef.current) jsonInputRef.current.value = '';
      }
    };
    reader.onerror = () => {
      setError('Не удалось прочитать выбранный файл.');
      if (jsonInputRef.current) jsonInputRef.current.value = '';
    };
    reader.readAsText(file);
  };

  const handleDownloadSampleJson = () => {
    const blob = new Blob([SAMPLE_PROJECT_EXPORT_JSON], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'veza-project-template.json';
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleSubmit = async () => {
    if (!validateStep1()) {
      setStep(1);
      return;
    }

    setSubmitting(true);
    try {
      const trimmedName = name.trim();
      const trimmedCity = city.trim();
      const trimmedShort = shortName.trim() || shortProjectName(trimmedName);
      const trimmedCode = code.trim() || undefined;
      const baseSettings = buildDefaultProjectSettings({
        city: sp131.city,
        buildingType,
        color,
        deadline,
        code: trimmedCode,
        stage,
        actorName: currentUser.name,
        atIso: new Date().toISOString(),
      });
      const settings: ProjectSettings = importedMeta?.settingsOverride
        ? {
            ...baseSettings,
            ...importedMeta.settingsOverride,
            climate: {
              ...baseSettings.climate,
              ...(importedMeta.settingsOverride.climate ?? {}),
            },
            color,
          }
        : baseSettings;

      await onComplete({
        project: {
          name: trimmedName,
          shortName: trimmedShort,
          code: trimmedCode,
          color,
          city: trimmedCity,
          address: importedMeta?.address,
          buildingType,
          floors: importedMeta?.floors,
          stage,
          customer: importedMeta?.customer,
          generalDesigner: importedMeta?.generalDesigner,
          gip: importedMeta?.gip,
          winterDesignTempC: settings.climate.winterC,
          deadline: deadline || defaultDeadline(),
          curatorName: regionalManager,
          invitedUserIds: selectedMemberIds,
          systemsSummary:
            stagedSystems.length > 0
              ? stagedSystems.map((s) =>
                  s.airflowM3h ? `${s.tag} (${s.airflowM3h.value} м³/ч)` : s.tag,
                )
              : ['П1 (проектируется)'],
          description:
            description.trim() ||
            `Объект (${buildingType.toLowerCase()}), г. ${trimmedCity}.`,
          settings,
        },
        rooms: stagedRooms.map(({ id: _id, projectId: _pid, ...rest }) => rest),
        systems: stagedSystems.map(({ id: _id, projectId: _pid, ...rest }) => rest),
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось создать проект.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ModalRoot
      onClose={requestClose}
      blockClose={submitting}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-3 sm:p-4"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Новый проект ОВиК"
        className="w-full max-w-2xl bg-[var(--surface)] border border-[var(--line-2)] rounded-xl overflow-hidden flex flex-col max-h-[90vh]"
        style={{ boxShadow: 'var(--shadow-pop)' }}
      >
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-[var(--line)] flex items-center justify-between gap-3 bg-[var(--side)]">
          <div>
            <h2 className="text-sm font-semibold text-[var(--text)]">
              Новый проект ОВиК
            </h2>
            <p className="text-xs text-[var(--text-2)]">
              Достаточно указать название, стадию и город — остальные параметры можно задать позже в настройках проекта
            </p>
          </div>
          <button
            type="button"
            onClick={requestClose}
            aria-label="Закрыть мастер создания проекта"
            className="p-1.5 rounded-lg text-[var(--text-3)] hover:text-[var(--text)] hover:bg-[var(--hover)] cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* 3-Step indicator */}
        <div className="px-5 py-2.5 border-b border-[var(--line)] flex items-center gap-1.5 text-xs overflow-x-auto">
          {[
            { num: 1 as const, label: 'Основное', note: 'обязательно' },
            { num: 2 as const, label: 'Исходные данные', note: 'необяз.' },
            { num: 3 as const, label: 'Команда', note: 'необяз.' },
          ].map((s, idx) => {
            const active = step === s.num;
            const done = step > s.num;
            return (
              <React.Fragment key={s.num}>
                <button
                  type="button"
                  onClick={() => {
                    if (s.num === 1 || validateStep1()) {
                      setStep(s.num);
                    }
                  }}
                  className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                    active
                      ? 'bg-[var(--accent-soft)] text-[var(--accent-text)] font-semibold'
                      : done
                        ? 'text-[var(--text)] hover:bg-[var(--hover)]'
                        : 'text-[var(--text-3)] hover:text-[var(--text)] hover:bg-[var(--hover)]'
                  }`}
                >
                  <span
                    className={`w-4 h-4 rounded-full text-[10px] inline-flex items-center justify-center font-semibold shrink-0 ${
                      active
                        ? 'bg-[var(--accent)] text-[var(--accent-on)]'
                        : done
                          ? 'bg-[var(--accent-soft)] text-[var(--accent-text)]'
                          : 'bg-[var(--side)] border border-[var(--line-2)] text-[var(--text-3)]'
                    }`}
                  >
                    {done ? <Check className="w-2.5 h-2.5" aria-hidden="true" /> : s.num}
                  </span>
                  <span>{s.label}</span>
                  <span className="hidden sm:inline text-[11px] font-normal text-[var(--text-3)]">
                    · {s.note}
                  </span>
                </button>
                {idx < 2 && (
                  <span className="text-[var(--line-2)] select-none" aria-hidden="true">
                    /
                  </span>
                )}
              </React.Fragment>
            );
          })}
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto flex-1 space-y-4">
          {error && (
            <div
              role="alert"
              className="px-3 py-2 rounded-lg bg-[var(--rose-soft)] text-[var(--rose-text)] text-xs font-medium"
            >
              {error}
            </div>
          )}

          {step === 1 && (
            <div className="space-y-4">
              {/* Load project from JSON export file */}
              <div className="px-3.5 py-2.5 rounded-lg border border-dashed border-[var(--line-2)] bg-[var(--side)]/70 flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex items-center gap-2 min-w-0">
                  <FileJson className="w-4 h-4 text-[var(--accent)] shrink-0" aria-hidden="true" />
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-[var(--text)]">
                      Загрузить данные из файла проекта (JSON)
                    </p>
                    <p className="text-[11px] text-[var(--text-3)]">
                      Предзаполнит карточку и системы из экспорта предыдущего объекта
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <label
                    data-testid="wizard-import-json-btn"
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[var(--text)] bg-[var(--surface)] hover:bg-[var(--hover)] border border-[var(--line-2)] rounded-md cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />
                    <span>Выбрать JSON</span>
                    <input
                      ref={jsonInputRef}
                      data-testid="wizard-import-json-input"
                      type="file"
                      accept=".json,application/json"
                      onChange={handleImportProjectJsonFile}
                      className="sr-only"
                    />
                  </label>
                  <button
                    type="button"
                    onClick={handleDownloadSampleJson}
                    title="Скачать пример JSON-файла проекта"
                    className="inline-flex items-center gap-1 px-2 py-1.5 text-[11px] font-medium text-[var(--text-2)] hover:text-[var(--text)] hover:bg-[var(--hover)] rounded-md cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                    <span className="hidden sm:inline">Пример</span>
                  </button>
                </div>
              </div>

              {importedMeta && (
                <div
                  role="status"
                  data-testid="wizard-import-json-status"
                  className="px-3 py-2 rounded-lg bg-[var(--accent-soft)]/70 border border-[var(--accent)]/30 flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--accent-text)]"
                >
                  <div className="space-y-0.5 min-w-0">
                    <p className="font-medium flex items-center gap-1.5">
                      <Check className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span className="truncate">
                        Загружено из «{importedMeta.fileName}»
                        {importedMeta.systemsCount > 0
                          ? ` · систем: ${importedMeta.systemsCount}`
                          : ''}
                      </span>
                    </p>
                    {importedMeta.warnings.length > 0 && (
                      <p className="text-[11px] text-[var(--amber-text)]">
                        {importedMeta.warnings.join(' ')}
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={resetFormFields}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--text-2)] hover:text-[var(--text)] cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" aria-hidden="true" />
                    <span>Сбросить</span>
                  </button>
                </div>
              )}

              {/* Minimal 3 fields: Название объекта, Стадия, Город объекта */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div className="sm:col-span-2">
                  <label
                    htmlFor="wiz-name"
                    className="block text-xs font-medium text-[var(--text-2)] mb-1"
                  >
                    Название объекта <span className="text-[var(--rose)]">*</span>
                  </label>
                  <input
                    id="wiz-name"
                    type="text"
                    autoFocus
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Напр. ЖК «Северный парк», корп. 2"
                    className="w-full h-9 px-3 text-sm bg-[var(--surface)] text-[var(--text)] border border-[var(--line-2)] rounded-md focus:outline-none focus:border-[var(--accent)]"
                  />
                </div>

                <div>
                  <label
                    htmlFor="wiz-stage"
                    className="block text-xs font-medium text-[var(--text-2)] mb-1"
                  >
                    Стадия
                  </label>
                  <select
                    id="wiz-stage"
                    value={stage}
                    onChange={(e) => setStage(e.target.value as HvacProject['stage'])}
                    className="w-full h-9 px-2.5 text-sm bg-[var(--surface)] text-[var(--text)] border border-[var(--line-2)] rounded-md focus:outline-none focus:border-[var(--accent)]"
                  >
                    {STAGES.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                </div>

                <div ref={cityBoxRef} className="relative">
                  <label
                    htmlFor="wiz-city"
                    className="block text-xs font-medium text-[var(--text-2)] mb-1"
                  >
                    Город объекта <span className="text-[var(--rose)]">*</span>
                  </label>
                  <input
                    id="wiz-city"
                    type="text"
                    role="combobox"
                    aria-expanded={cityDropdownOpen}
                    aria-autocomplete="list"
                    aria-controls="wiz-city-listbox"
                    value={city}
                    onFocus={() => {
                      setCityDropdownOpen(true);
                      setCityHighlightIdx(-1);
                    }}
                    onChange={(e) => {
                      setCity(e.target.value);
                      setCityDropdownOpen(true);
                      setCityHighlightIdx(-1);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'ArrowDown') {
                        e.preventDefault();
                        setCityDropdownOpen(true);
                        setCityHighlightIdx((prev) =>
                          filteredCities.length > 0 ? Math.min(prev + 1, filteredCities.length - 1) : -1,
                        );
                      } else if (e.key === 'ArrowUp') {
                        e.preventDefault();
                        setCityHighlightIdx((prev) => Math.max(prev - 1, 0));
                      } else if (e.key === 'Enter' && cityDropdownOpen && cityHighlightIdx >= 0) {
                        e.preventDefault();
                        const picked = filteredCities[cityHighlightIdx];
                        if (picked) {
                          setCity(picked);
                          setCityDropdownOpen(false);
                          setCityHighlightIdx(-1);
                        }
                      } else if (e.key === 'Escape' && cityDropdownOpen) {
                        e.stopPropagation();
                        setCityDropdownOpen(false);
                      }
                    }}
                    placeholder="Введите город, напр. Москва"
                    className="w-full h-9 px-3 text-sm bg-[var(--surface)] text-[var(--text)] border border-[var(--line-2)] rounded-md focus:outline-none focus:border-[var(--accent)]"
                  />
                  {cityDropdownOpen && filteredCities.length > 0 && (
                    <ul
                      id="wiz-city-listbox"
                      role="listbox"
                      className="absolute left-0 right-0 top-full mt-1 z-30 max-h-48 overflow-y-auto rounded-lg border border-[var(--line-2)] bg-[var(--surface)] py-1 shadow-lg"
                    >
                      {filteredCities.map((cName, idx) => {
                        const isSelected = cName.toLowerCase() === city.trim().toLowerCase();
                        const isHighlighted = idx === cityHighlightIdx;
                        return (
                          <li key={cName} role="option" aria-selected={isSelected}>
                            <button
                              type="button"
                              onMouseDown={(ev) => {
                                ev.preventDefault();
                                setCity(cName);
                                setCityDropdownOpen(false);
                                setCityHighlightIdx(-1);
                              }}
                              className={`w-full text-left px-3 py-1.5 text-sm flex items-center justify-between cursor-pointer ${
                                isHighlighted || isSelected
                                  ? 'bg-[var(--accent-soft)] text-[var(--accent-text)] font-medium'
                                  : 'text-[var(--text)] hover:bg-[var(--hover)]'
                              }`}
                            >
                              <span>{cName}</span>
                              {isSelected && <Check className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="space-y-4">
              {/* ГОСТ ХОВС Excel upload + template download */}
              <div className="p-4 rounded-lg border border-dashed border-[var(--line-2)] bg-[var(--side)]/70 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div className="space-y-1">
                    <p className="text-xs font-semibold text-[var(--text)] flex items-center gap-1.5">
                      <FileSpreadsheet className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />
                      Таблица ХОВС (ГОСТ 21.602-2016)
                    </p>
                    <p className="text-[11px] text-[var(--text-2)]">
                      Загрузите готовый Excel-файл (.xlsx / .csv) или скачайте шаблон ХОВС — системы распознаются автоматически. Шаг необязателен.
                    </p>
                    {uploadedFileName && (
                      <p className="text-xs text-[var(--accent-text)] font-medium">
                        Загружен файл: {uploadedFileName}
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    data-testid="wizard-download-hovs-template"
                    onClick={downloadHovsTemplateXlsx}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[var(--accent-on)] bg-[var(--accent)] hover:bg-[var(--accent-hover)] rounded-md cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Пример шаблона ХОВС (.xlsx)</span>
                  </button>

                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[var(--text)] bg-[var(--surface)] hover:bg-[var(--hover)] border border-[var(--line-2)] rounded-md cursor-pointer">
                    <Upload className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />
                    <span>Загрузить ХОВС (.xlsx / .csv)</span>
                    <input
                      ref={hovsFileInputRef}
                      data-testid="wizard-hovs-file-input"
                      type="file"
                      accept=".xlsx,.csv,.tsv,.txt"
                      onChange={(e) => void handleFileChange(e)}
                      className="sr-only"
                    />
                  </label>

                  <button
                    type="button"
                    onClick={() => void handleLoadSampleHovs()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[var(--accent-text)] bg-[var(--accent-soft)] hover:bg-[var(--sel)] rounded-md cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Распознать пример ХОВС</span>
                  </button>
                </div>
              </div>

              {/* Paste ХОВС from Excel */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-medium text-[var(--text-2)]">
                    Или вставьте строки таблицы ХОВС из Excel ({stagedSystems.length} распознано)
                  </span>
                  <button
                    type="button"
                    onClick={() => setPasteText(SAMPLE_HOVS_TSV)}
                    className="text-xs text-[var(--accent-text)] hover:underline cursor-pointer"
                  >
                    Подставить пример таблицы
                  </button>
                </div>

                <textarea
                  value={pasteText}
                  onChange={(e) => setPasteText(e.target.value)}
                  rows={4}
                  placeholder="Обозначение системы [Tab] Наименование системы [Tab] Расход воздуха, м³/ч [Tab] Полное давление, Па [Tab] Мощность нагрева, кВт [Tab] Мощность охлаждения, кВт…"
                  className="w-full p-3 text-xs font-mono-tech bg-[var(--surface)] text-[var(--text)] border border-[var(--line-2)] rounded-lg focus:outline-none focus:border-[var(--accent)]"
                />

                <div className="flex justify-end">
                  <button
                    type="button"
                    disabled={!pasteText.trim()}
                    onClick={() => void handleApplyPaste()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[var(--text)] bg-[var(--side)] hover:bg-[var(--hover)] border border-[var(--line-2)] rounded-md disabled:opacity-45 cursor-pointer"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Разобрать вставленные строки</span>
                  </button>
                </div>
              </div>

              {stagedSystems.length > 0 && (
                <div className="p-3 rounded-lg bg-[var(--accent-soft)]/50 border border-[var(--accent)]/30 text-xs text-[var(--text)] space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <p className="font-semibold text-[var(--accent-text)]">
                      Распознано систем ХОВС: {stagedSystems.length}
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setStagedSystems([]);
                        setUploadedFileName(null);
                      }}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--text-2)] hover:text-[var(--rose-text)] cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" aria-hidden="true" />
                      <span>Очистить</span>
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {stagedSystems.map((s) => (
                      <span
                        key={s.id}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[var(--surface)] border border-[var(--line)] font-mono-tech text-[11px]"
                      >
                        <strong>{s.tag}</strong>
                        {s.airflowM3h && <span>· {s.airflowM3h.value} м³/ч</span>}
                        {s.pressurePa && <span>· {s.pressurePa.value} Па</span>}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {/* Collapsible optional project parameters moved from Step 1 */}
              <div className="rounded-lg border border-[var(--line)] bg-[var(--side)]/50 overflow-hidden">
                <button
                  type="button"
                  onClick={() => setExtraParamsOpen((prev) => !prev)}
                  aria-expanded={extraParamsOpen}
                  className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-[var(--hover)]/60 transition-colors cursor-pointer"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-[var(--text)]">
                      Дополнительные параметры проекта (необязательно)
                    </p>
                    <p className="text-[11px] text-[var(--text-3)] truncate">
                      {buildingType} · срок выдачи {deadline}
                      {code.trim() ? ` · шифр ${code.trim()}` : ''}
                    </p>
                  </div>
                  {extraParamsOpen ? (
                    <ChevronUp className="w-4 h-4 text-[var(--text-3)] shrink-0" aria-hidden="true" />
                  ) : (
                    <ChevronDown className="w-4 h-4 text-[var(--text-3)] shrink-0" aria-hidden="true" />
                  )}
                </button>

                {extraParamsOpen && (
                  <div className="px-3.5 pb-3.5 pt-2 border-t border-[var(--line)] space-y-3.5 bg-[var(--surface)]">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label
                          htmlFor="wiz-building-type"
                          className="block text-xs font-medium text-[var(--text-2)] mb-1"
                        >
                          Тип здания
                        </label>
                        <select
                          id="wiz-building-type"
                          value={buildingType}
                          onChange={(e) => setBuildingType(e.target.value as BuildingType)}
                          className="w-full h-9 px-2.5 text-sm bg-[var(--surface)] text-[var(--text)] border border-[var(--line-2)] rounded-md focus:outline-none focus:border-[var(--accent)]"
                        >
                          {BUILDING_TYPES.map((bt) => (
                            <option key={bt} value={bt}>
                              {bt}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label
                          htmlFor="wiz-deadline"
                          className="block text-xs font-medium text-[var(--text-2)] mb-1"
                        >
                          Срок выдачи раздела
                        </label>
                        <input
                          id="wiz-deadline"
                          type="date"
                          value={deadline}
                          onChange={(e) => setDeadline(e.target.value)}
                          className="w-full h-9 px-3 text-sm font-mono-tech bg-[var(--surface)] text-[var(--text)] border border-[var(--line-2)] rounded-md focus:outline-none focus:border-[var(--accent)]"
                        />
                      </div>

                      <div>
                        <label
                          htmlFor="wiz-short"
                          className="block text-xs font-medium text-[var(--text-2)] mb-1"
                        >
                          Короткое название (для полосы сверху)
                        </label>
                        <input
                          id="wiz-short"
                          type="text"
                          value={shortName}
                          onChange={(e) => setShortName(e.target.value)}
                          placeholder="Автоматически из названия"
                          className="w-full h-9 px-3 text-sm bg-[var(--surface)] text-[var(--text)] border border-[var(--line-2)] rounded-md focus:outline-none focus:border-[var(--accent)]"
                        />
                      </div>

                      <div>
                        <label
                          htmlFor="wiz-code"
                          className="block text-xs font-medium text-[var(--text-2)] mb-1"
                        >
                          Шифр проекта
                        </label>
                        <input
                          id="wiz-code"
                          type="text"
                          value={code}
                          onChange={(e) => setCode(e.target.value)}
                          placeholder="Напр. 2026-ОВ-210"
                          className="w-full h-9 px-3 text-sm font-mono-tech bg-[var(--surface)] text-[var(--text)] border border-[var(--line-2)] rounded-md focus:outline-none focus:border-[var(--accent)]"
                        />
                      </div>
                    </div>

                    {/* Color marker */}
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <span className="text-xs font-medium text-[var(--text-2)]">
                        Цвет-маркер вкладок проекта
                      </span>
                      <div className="flex items-center gap-2">
                        {PROJECT_COLOR_SWATCHES.map((sw) => (
                          <button
                            key={sw.hex}
                            type="button"
                            onClick={() => setColor(sw.hex)}
                            aria-label={`Цвет ${sw.label}`}
                            aria-pressed={color === sw.hex}
                            className={`w-6 h-6 rounded-md flex items-center justify-center cursor-pointer transition-transform ${
                              color === sw.hex
                                ? 'ring-2 ring-offset-2 ring-[var(--accent)] ring-offset-[var(--surface)] scale-105'
                                : 'opacity-80 hover:opacity-100'
                            }`}
                            style={{ backgroundColor: sw.hex }}
                          >
                            {color === sw.hex && (
                              <Check className="w-3.5 h-3.5 text-white" aria-hidden="true" />
                            )}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {step === 3 && (
            <div className="space-y-4">
              <div className="p-3.5 rounded-lg bg-[var(--side)] border border-[var(--line)] flex items-start gap-2.5">
                <MapPin
                  className="w-4 h-4 text-[var(--accent)] shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <div className="text-xs space-y-0.5">
                  <p className="font-semibold text-[var(--text)]">
                    Менеджер ВЕЗА по региону
                  </p>
                  <p className="text-[var(--text-2)]">
                    Назначается автоматически:{' '}
                    <strong className="text-[var(--text)]">{regionalManager}</strong>
                  </p>
                </div>
              </div>

              {/* Search existing registered LKOUT users */}
              <div className="space-y-2.5">
                <label
                  htmlFor="wiz-user-search"
                  className="block text-xs font-medium text-[var(--text-2)]"
                >
                  Пригласить участников из зарегистрированных пользователей кабинета ВЕЗА
                </label>
                <div className="relative">
                  <Search
                    className="w-4 h-4 text-[var(--text-3)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden="true"
                  />
                  <input
                    id="wiz-user-search"
                    data-testid="wizard-user-search-input"
                    type="text"
                    value={userSearchQuery}
                    onChange={(e) => setUserSearchQuery(e.target.value)}
                    placeholder="Поиск зарегистрированных пользователей LKOUT по имени, email или компании..."
                    className="w-full h-9 pl-9 pr-8 text-sm bg-[var(--surface)] text-[var(--text)] border border-[var(--line-2)] rounded-md focus:outline-none focus:border-[var(--accent)]"
                  />
                  {userSearchQuery && (
                    <button
                      type="button"
                      onClick={() => setUserSearchQuery('')}
                      aria-label="Очистить поиск"
                      className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-[var(--text-3)] hover:text-[var(--text)] cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  )}
                </div>

                {userSearchQuery.trim().length >= 2 && (
                  <div className="space-y-1.5">
                    {searchingUsers ? (
                      <p className="text-xs text-[var(--text-3)] px-1">
                        Поиск пользователей…
                      </p>
                    ) : userSearchResults.length === 0 ? (
                      <p
                        data-testid="wizard-user-search-empty"
                        className="text-xs text-[var(--text-2)] px-3 py-2.5 rounded-lg bg-[var(--side)] border border-[var(--line)]"
                      >
                        Пользователь не найден среди зарегистрированных в кабинете ВЕЗА
                      </p>
                    ) : (
                      <div className="space-y-1.5 max-h-48 overflow-y-auto">
                        {userSearchResults.map((u) => {
                          const invited = selectedMemberIds.includes(u.id);
                          return (
                            <div
                              key={u.id}
                              className="flex items-center justify-between gap-2.5 px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--surface)]"
                            >
                              <div className="flex items-center gap-2.5 min-w-0">
                                <span className="w-7 h-7 rounded-full bg-[var(--accent-soft)] text-[var(--accent-text)] text-[11px] font-semibold inline-flex items-center justify-center shrink-0">
                                  {u.initials}
                                </span>
                                <div className="min-w-0">
                                  <p className="text-xs font-medium text-[var(--text)] truncate">
                                    {u.name}
                                  </p>
                                  <p className="text-[11px] text-[var(--text-3)] truncate">
                                    {u.company} · {u.email}
                                  </p>
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={() => toggleInviteMember(u)}
                                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium shrink-0 cursor-pointer transition-colors ${
                                  invited
                                    ? 'bg-[var(--accent-soft)] text-[var(--accent-text)] hover:bg-[var(--rose-soft)] hover:text-[var(--rose-text)]'
                                    : 'bg-[var(--side)] text-[var(--text)] border border-[var(--line-2)] hover:bg-[var(--hover)]'
                                }`}
                              >
                                {invited ? (
                                  <>
                                    <Check className="w-3 h-3" aria-hidden="true" />
                                    <span>Приглашён</span>
                                  </>
                                ) : (
                                  <>
                                    <UserPlus className="w-3 h-3" aria-hidden="true" />
                                    <span>Пригласить</span>
                                  </>
                                )}
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Invited members chips */}
              {selectedMemberIds.length > 0 && (
                <div className="p-3 rounded-lg bg-[var(--accent-soft)]/50 border border-[var(--accent)]/30 space-y-2">
                  <p className="text-xs font-semibold text-[var(--accent-text)]">
                    Приглашены в проект ({selectedMemberIds.length})
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {selectedMemberIds.map((id) => {
                      const u = resolveSelectedUser(id);
                      return (
                        <span
                          key={id}
                          className="inline-flex items-center gap-1.5 pl-2.5 pr-1.5 py-1 rounded-md bg-[var(--surface)] border border-[var(--line)] text-xs text-[var(--text)]"
                        >
                          <span>{u ? u.name : id}</span>
                          <button
                            type="button"
                            onClick={() =>
                              setSelectedMemberIds((prev) => prev.filter((x) => x !== id))
                            }
                            aria-label={`Убрать ${u ? u.name : id}`}
                            className="p-0.5 rounded text-[var(--text-3)] hover:text-[var(--rose-text)] cursor-pointer"
                          >
                            <X className="w-3 h-3" aria-hidden="true" />
                          </button>
                        </span>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Organization colleagues quick list */}
              {orgColleagues.length > 0 && userSearchQuery.trim().length < 2 && (
                <div className="space-y-2">
                  <p className="text-xs font-medium text-[var(--text-2)] flex items-center gap-1.5">
                    <Users className="w-3.5 h-3.5" aria-hidden="true" />
                    Коллеги из «{currentUser.orgName}»
                  </p>
                  <div className="space-y-1.5">
                    {orgColleagues.map((u) => {
                      const invited = selectedMemberIds.includes(u.id);
                      return (
                        <div
                          key={u.id}
                          className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-[var(--line)] hover:bg-[var(--hover)]/60"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span className="w-7 h-7 rounded-full bg-[var(--side)] border border-[var(--line-2)] text-[var(--text-2)] text-[11px] font-semibold inline-flex items-center justify-center shrink-0">
                              {u.initials}
                            </span>
                            <div className="min-w-0">
                              <p className="text-xs font-medium text-[var(--text)] truncate">
                                {u.name}
                              </p>
                              <p className="text-[11px] text-[var(--text-3)] truncate">
                                {u.roleLabel} · {u.email}
                              </p>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => toggleInviteMember(u)}
                            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium shrink-0 cursor-pointer transition-colors ${
                              invited
                                ? 'bg-[var(--accent-soft)] text-[var(--accent-text)] hover:bg-[var(--rose-soft)] hover:text-[var(--rose-text)]'
                                : 'bg-[var(--surface)] text-[var(--text)] border border-[var(--line-2)] hover:bg-[var(--hover)]'
                            }`}
                          >
                            {invited ? (
                              <>
                                <Check className="w-3 h-3" aria-hidden="true" />
                                <span>Приглашён</span>
                              </>
                            ) : (
                              <>
                                <UserPlus className="w-3 h-3" aria-hidden="true" />
                                <span>Пригласить</span>
                              </>
                            )}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              <div>
                <label
                  htmlFor="wiz-desc"
                  className="block text-xs font-medium text-[var(--text-2)] mb-1"
                >
                  Краткое примечание по объекту (необязательно)
                </label>
                <input
                  id="wiz-desc"
                  type="text"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Ограничения венткамеры, требования экспертизы…"
                  className="w-full h-9 px-3 text-sm bg-[var(--surface)] text-[var(--text)] border border-[var(--line-2)] rounded-md focus:outline-none focus:border-[var(--accent)]"
                />
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-[var(--line)] bg-[var(--side)] flex flex-wrap items-center justify-between gap-2">
          <div>
            {step > 1 ? (
              <button
                type="button"
                onClick={() => setStep((prev) => (prev === 3 ? 2 : 1))}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[var(--text-2)] hover:text-[var(--text)] hover:bg-[var(--hover)] rounded-md cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Назад</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={requestClose}
                className="px-3 py-1.5 text-xs font-medium text-[var(--text-2)] hover:text-[var(--text)] hover:bg-[var(--hover)] rounded-md cursor-pointer"
              >
                Отмена
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            {step < 3 && (
              <button
                type="button"
                onClick={() => {
                  if (step === 1 && !validateStep1()) return;
                  setStep((prev) => (prev === 1 ? 2 : 3));
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[var(--text)] bg-[var(--surface)] hover:bg-[var(--hover)] border border-[var(--line-2)] rounded-md cursor-pointer"
              >
                <span>{step === 1 ? 'Далее: исходные данные' : 'Далее: команда'}</span>
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            )}

            <button
              type="button"
              disabled={submitting}
              onClick={() => void handleSubmit()}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-[var(--accent-on)] bg-[var(--accent)] hover:bg-[var(--accent-hover)] rounded-md disabled:opacity-50 cursor-pointer"
            >
              <Check className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{submitting ? 'Создаём…' : 'Создать проект'}</span>
            </button>
          </div>
        </div>
      </div>
      {confirmDiscardOpen && (
        <div
          className="fixed inset-0 z-[80] bg-black/45 flex items-center justify-center px-4"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setConfirmDiscardOpen(false);
          }}
        >
          <div
            role="alertdialog"
            aria-modal="true"
            className="w-full max-w-[400px] bg-[var(--surface)] border border-[var(--line-2)] rounded-xl p-5"
            style={{ boxShadow: 'var(--shadow-pop)' }}
          >
            <h3 className="text-sm font-bold text-[var(--text)]">
              Закрыть мастер без создания проекта?
            </h3>
            <p className="mt-1.5 text-xs text-[var(--text-2)]">
              Введённые данные нового проекта не сохранены и будут потеряны.
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                autoFocus
                onClick={() => setConfirmDiscardOpen(false)}
                className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-[var(--line-2)] bg-[var(--surface)] hover:bg-[var(--hover)] text-[var(--text)] cursor-pointer"
              >
                Отмена
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirmDiscardOpen(false);
                  resetFormFields();
                  onClose();
                }}
                className="px-3 py-1.5 text-xs font-semibold rounded-lg text-[var(--rose-text)] bg-[var(--rose-soft)] hover:opacity-90 cursor-pointer"
              >
                Не сохранять
              </button>
            </div>
          </div>
        </div>
      )}
    </ModalRoot>
  );
};
