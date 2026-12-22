import React, { useMemo, useState } from 'react';
import { useWorkspaceDirty } from '../cabinet/workspace/WorkspacePaneContext';
import { stableSerialize } from '../../utils/dirtyCompare';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronLeft,
  Clock,
  Cloud,
  Copy,
  Download,
  File,
  FilePenLine,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  Lock,
  MessageSquare,
  Plus,
  Search,
  Send,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  evaluateItemCompleteness,
  evaluateRequestCompleteness,
  formatCategoryShort,
} from '../../utils/hvacCalculations';
import { formatDateTimeRu, formatRelativeTimeRu } from '../../utils/timeFormat';
import { scopeRequestsByProject } from '../../utils/requestScope';
import {
  REQUEST_FIELD_STATE_META,
  computeRequestRevisionDiff,
} from '../../utils/equipmentDocuments';
import { getAttachmentDownloadUrl, uploadAttachmentFile } from '../../api/files';
import {
  MAX_UPLOAD_LABEL,
  addExternalLinkRevision,
  formatFileSizeRu,
  getCloudProviderMeta,
  isExternalLinkRecord,
  isFileTooLarge,
  toRequestAttachmentFromDisk,
} from '../../utils/projectFiles';
import {
  CloudLinkModal,
  ExternalLinkConfirmModal,
  openCloudLinkSafely,
  type CloudLinkDraft,
  type ExternalLinkConfirmTarget,
  type OversizedFileNotice,
} from '../CloudLinkModal';
import {
  DesignerRequestFlow,
  formatDeadlineInZone,
  isDesignerTurn,
  resolveCoreStatus,
  type ExtendedSelectionRequest,
} from './DesignerRequestFlow';
import { NewRequestComposer, type NewRequestDraftPayload } from './NewRequestComposer';
import { REQUEST_EXTERNAL_LABELS, type RequestStatus as CoreRequestStatus } from '@veza/core';
import type {
  EquipmentCategory,
  ExecutionType,
  HeaterType,
  HvacProject,
  HvacSystem,
  ProjectFileFolder,
  ProjectFileRecord,
  RequestAttachmentRef,
  RequestCreationMode,
  RequestEquipmentItem,
  RequestFieldState,
  SelectionRequest,
} from '../../types/hvac';

interface RequestsSectionProps {
  requests: SelectionRequest[];
  projects: HvacProject[];
  activeRequestId: string | null;
  projectFilterId?: string | null;
  canWrite?: boolean;
  compact?: boolean;
  /** Опциональные системы проекта для режима «Из систем проекта» в конструкторе заявки */
  systems?: HvacSystem[];
  /** Опциональные файлы виртуального диска проекта (fallback — project.files ?? []) */
  projectFiles?: ProjectFileRecord[];
  /** Опциональный обработчик сохранения облачной ссылки (IDEA-07) на виртуальный диск проекта */
  onAddExternalLink?: (
    draft: CloudLinkDraft,
    folder: ProjectFileFolder,
    projectId: string | null,
  ) => ProjectFileRecord | void;
  /** Занято позиций организации в работе (fallback рассчитывается по активным заявкам) */
  orgPositionsUsed?: number;
  /** Лимит позиций организации в работе (fallback: 50) */
  orgPositionsLimit?: number;
  /** Подсказка по SLA ВЕЗА для сводки конструктора */
  slaHintText?: string;
  onClearProjectFilter?: () => void;
  onSelectRequest: (id: string | null) => void;
  onCreateDraft: (projectId?: string) => void;
  /** Опциональный прямой обработчик создания/отправки заявки из полностраничного конструктора */
  onCreateFromComposer?: (
    payload: NewRequestDraftPayload,
    meta: { projectId: string; submit: boolean },
  ) => void | Promise<void>;
  onUpdateRequest: (updated: SelectionRequest) => void;
  onRefresh?: () => void;
  onSplitPartialRequest?: (params: {
    sourceRequestId: string;
    selectedItemIds: string[];
    targetStatus: 'preliminary' | 'exact_review';
  }) => Promise<void>;
  onDeleteRequest: (id: string) => void;
  onDiscussRequestInChat: (req: SelectionRequest) => void;
}

type StatusGroup = 'all' | 'answer' | 'work' | 'result' | 'draft' | 'done';

const GROUPS: Array<{ id: StatusGroup; label: string }> = [
  { id: 'all', label: 'Все' },
  { id: 'answer', label: 'Ход за вами' },
  { id: 'work', label: 'В работе ВЕЗА' },
  { id: 'result', label: 'КП готово' },
  { id: 'draft', label: 'Черновики' },
  { id: 'done', label: 'Завершённые' },
];

function groupOf(status: CoreRequestStatus): Exclude<StatusGroup, 'all'> {
  switch (status) {
    case 'draft':
      return 'draft';
    case 'waiting_designer':
      return 'answer';
    case 'published':
      return 'result';
    case 'approved':
    case 'closed':
      return 'done';
    default:
      return 'work';
  }
}

function getStatusBadgeClasses(status: CoreRequestStatus): { pill: string; dot: string } {
  switch (status) {
    case 'draft':
    case 'closed':
      return {
        pill: 'bg-[var(--side)] text-[var(--text-2)] border border-[var(--line)]',
        dot: 'bg-[var(--text-3)]',
      };
    case 'waiting_designer':
    case 'returned':
      return {
        pill: 'bg-[var(--amber-soft)] text-[var(--amber-text)]',
        dot: 'bg-[var(--amber)]',
      };
    case 'published':
    case 'approved':
      return {
        pill: 'bg-[var(--green-soft)] text-[var(--green-text)]',
        dot: 'bg-[var(--green)]',
      };
    default:
      return {
        pill: 'bg-[var(--sky-soft)] text-[var(--sky-text)]',
        dot: 'bg-[var(--sky)]',
      };
  }
}

function formatRequestCode(code: string): string {
  const trimmed = code.trim();
  if (!trimmed) return '#З-—';
  return trimmed.startsWith('#') ? trimmed : `#${trimmed}`;
}

function pluralRu(count: number, one: string, few: string, many: string): string {
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 === 1 && mod100 !== 11) return `${count} ${one}`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${count} ${few}`;
  return `${count} ${many}`;
}

const PROJECT_FILES_STORAGE_KEY = 'veza_project_files_v1';

function persistExternalLinkFallback(
  draft: CloudLinkDraft,
  folder: ProjectFileFolder,
  projectId: string | null,
): ProjectFileRecord {
  let existing: ProjectFileRecord[] = [];
  try {
    const raw = window.localStorage.getItem(PROJECT_FILES_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) existing = parsed as ProjectFileRecord[];
    }
  } catch {
    // ignore storage read issues
  }
  const { files: nextFiles, record } = addExternalLinkRevision(existing, {
    projectId,
    folder,
    name: draft.name,
    externalUrl: draft.url,
    declaredSizeLabel: draft.declaredSizeLabel,
    accessNote: draft.accessNote,
    comment: draft.comment,
    authorName: 'Проектировщик',
    nowIso: new Date().toISOString(),
  });
  try {
    window.localStorage.setItem(PROJECT_FILES_STORAGE_KEY, JSON.stringify(nextFiles));
    window.dispatchEvent(new CustomEvent('veza:project-files-updated'));
  } catch {
    // ignore storage write issues
  }
  return record;
}

function getProviderBadgeClasses(tone: 'sky' | 'accent' | 'amber' | 'neutral'): string {
  switch (tone) {
    case 'amber':
      return 'bg-[var(--amber-soft)] text-[var(--amber-text)] border border-[var(--amber)]/30';
    case 'sky':
      return 'bg-[var(--sky-soft)] text-[var(--sky-text)] border border-[var(--sky)]/30';
    case 'accent':
      return 'bg-[var(--accent-soft)] text-[var(--accent-text)] border border-[var(--accent)]/30';
    default:
      return 'bg-[var(--side)] text-[var(--text-2)] border border-[var(--line)]';
  }
}

function renderAttachmentIcon(name: string, mime: string, isCloud?: boolean) {
  if (isCloud) {
    return <Cloud className="w-3.5 h-3.5 text-[var(--sky-text)] shrink-0" aria-hidden="true" />;
  }
  const lower = name.toLowerCase();
  if (lower.endsWith('.xlsx') || lower.endsWith('.xls') || lower.endsWith('.csv') || mime.includes('spreadsheet')) {
    return <FileSpreadsheet className="w-3.5 h-3.5 text-[var(--accent-text)] shrink-0" aria-hidden="true" />;
  }
  if (lower.endsWith('.pdf') || mime.includes('pdf')) {
    return <FileText className="w-3.5 h-3.5 text-[var(--sky-text)] shrink-0" aria-hidden="true" />;
  }
  return <File className="w-3.5 h-3.5 text-[var(--text-2)] shrink-0" aria-hidden="true" />;
}

const EDITABLE: ReadonlySet<CoreRequestStatus> = new Set([
  'draft',
  'pending_confirmation',
  'submitted',
  'accepted',
  'waiting_designer',
  'returned',
]);

const EXECUTIONS: ExecutionType[] = [
  'Уточняется',
  'Общепромышленное',
  'Уличное (У1)',
  'Дымоудаление (ДУ)',
  'Взрывозащищённое (В)',
  'Медицинское (гигиеническое)',
];

const HEATERS: HeaterType[] = [
  'Уточняется',
  'Водяной',
  'Электрический',
  'Без нагрева',
];

const TASK_KIND_LABELS: Record<NewRequestDraftPayload['taskKind'], string> = {
  selection: 'Подбор оборудования инженером ВЕЗА',
  verify: 'Проверка предварительного подбора',
  kp: 'Запрос коммерческого предложения (КП)',
  consult: 'Техническая консультация',
};

const CREATION_MODE_LABELS: Record<RequestCreationMode, string> = {
  from_systems: 'Из систем проекта',
  by_files: 'Быстрая заявка файлом',
  manual_params: 'Вручную по параметрам',
};

const DEFAULT_ORG_POSITIONS_LIMIT = 50;
const DEFAULT_SLA_HINT =
  'Предварительный ответ инженера ВЕЗА — в течение 1–2 рабочих дней после отправки заявки.';

const FIELD_SM =
  'w-full h-8 px-2.5 text-[12px] bg-[var(--surface)] border border-[var(--line-2)] rounded-[6px] text-[var(--text)] placeholder:text-[var(--text-3)] focus:outline-none focus:border-[var(--accent)] disabled:opacity-65 disabled:cursor-not-allowed';

const FIELD_MD =
  'w-full h-8 px-2.5 text-[13px] bg-[var(--surface)] border border-[var(--line-2)] rounded-[6px] text-[var(--text)] placeholder:text-[var(--text-3)] focus:outline-none focus:border-[var(--accent)] disabled:opacity-65 disabled:cursor-not-allowed';

type ProjectWithOptionalDisk = HvacProject & {
  files?: ProjectFileRecord[];
  systems?: HvacSystem[];
};

function resolveProjectFiles(
  project: HvacProject | null,
  projectFilesProp?: ProjectFileRecord[],
): ProjectFileRecord[] {
  if (projectFilesProp && projectFilesProp.length > 0) {
    return project
      ? projectFilesProp.filter((f) => f.projectId === project.id || f.projectId === null)
      : projectFilesProp;
  }
  return (project as ProjectWithOptionalDisk | null)?.files ?? [];
}

function resolveProjectSystems(
  project: HvacProject | null,
  systemsProp?: HvacSystem[],
): HvacSystem[] {
  if (systemsProp && systemsProp.length > 0) {
    return project ? systemsProp.filter((s) => s.projectId === project.id) : systemsProp;
  }
  return (project as ProjectWithOptionalDisk | null)?.systems ?? [];
}

function mapSystemKindToCategory(kind: HvacSystem['kind']): EquipmentCategory {
  switch (kind) {
    case 'supply':
    case 'supplyExhaust':
      return 'ahu';
    case 'local':
      return 'heater';
    case 'exhaust':
    case 'smoke':
    case 'pressurization':
    default:
      return 'fan';
  }
}

function mapSystemKindToExecution(kind: HvacSystem['kind']): ExecutionType {
  if (kind === 'smoke' || kind === 'pressurization') {
    return 'Дымоудаление (ДУ)';
  }
  return 'Уточняется';
}

function buildItemsFromComposerPayload(
  payload: NewRequestDraftPayload,
  systems: HvacSystem[],
): RequestEquipmentItem[] {
  const now = Date.now();
  if (payload.mode === 'from_systems') {
    return payload.selectedSystemIds
      .map((sysId, idx): RequestEquipmentItem | null => {
        const sys = systems.find((s) => s.id === sysId);
        if (!sys) return null;
        return {
          id: `item-${now}-${idx}`,
          systemTag: sys.tag,
          category: mapSystemKindToCategory(sys.kind),
          airflowM3h: sys.airflowM3h?.value,
          pressurePa: sys.pressurePa?.value,
          execution: mapSystemKindToExecution(sys.kind),
          heaterType: sys.heatKw?.value ? 'Водяной' : 'Уточняется',
          quantity: 1,
          notes: sys.place ? `Размещение: ${sys.place}` : undefined,
        };
      })
      .filter((item): item is RequestEquipmentItem => item !== null);
  }

  if (payload.mode === 'manual_params') {
    return payload.manualItems
      .filter((m) => m.tag.trim().length > 0)
      .map((m, idx): RequestEquipmentItem => ({
        id: `item-${now}-${idx}`,
        systemTag: m.tag.trim(),
        category: 'ahu',
        airflowM3h: m.airflowM3h.trim() ? Number(m.airflowM3h) : undefined,
        pressurePa: m.pressurePa.trim() ? Number(m.pressurePa) : undefined,
        execution: 'Уточняется',
        heaterType: 'Уточняется',
        quantity: 1,
        notes: m.notes.trim() || undefined,
      }));
  }

  return [];
}

function buildEngineerNoteFromPayload(payload: NewRequestDraftPayload): string {
  const taskLabel = TASK_KIND_LABELS[payload.taskKind];
  if (!payload.comment) return taskLabel;
  return `${taskLabel}. ${payload.comment}`;
}

function isFileBasedRequest(req: SelectionRequest): boolean {
  const attachmentsCount = req.attachments?.length ?? 0;
  return req.creationMode === 'by_files' || (req.items.length === 0 && attachmentsCount > 0);
}

interface PendingComposerSubmission {
  payload: NewRequestDraftPayload;
  projectId: string;
  submit: boolean;
  existingIds: string[];
}

export const RequestsSection: React.FC<RequestsSectionProps> = ({
  requests,
  projects,
  activeRequestId,
  projectFilterId,
  canWrite: canWriteBase = true,
  compact = false,
  systems: systemsProp,
  projectFiles: projectFilesProp,
  onAddExternalLink,
  orgPositionsUsed: orgPositionsUsedProp,
  orgPositionsLimit = DEFAULT_ORG_POSITIONS_LIMIT,
  slaHintText = DEFAULT_SLA_HINT,
  onClearProjectFilter,
  onSelectRequest,
  onCreateDraft,
  onCreateFromComposer,
  onUpdateRequest,
  onRefresh,
  onSplitPartialRequest,
  onDeleteRequest,
  onDiscussRequestInChat,
}) => {
  const canWrite = canWriteBase;
  const [statusFilter, setStatusFilter] = useState<StatusGroup>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [validationError, setValidationError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [selectedItemIds, setSelectedItemIds] = useState<string[]>([]);
  const [baselineItemsByReq, setBaselineItemsByReq] = useState<Record<string, RequestEquipmentItem[]>>({});
  const [detailDiskPickerOpen, setDetailDiskPickerOpen] = useState(false);
  const [detailCloudModalOpen, setDetailCloudModalOpen] = useState(false);
  const [detailOversizedNotice, setDetailOversizedNotice] = useState<OversizedFileNotice | null>(null);
  const [detailUploadingCount, setDetailUploadingCount] = useState(0);
  const [detailUploadError, setDetailUploadError] = useState<string | null>(null);
  const [confirmTarget, setConfirmTarget] = useState<ExternalLinkConfirmTarget | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Полностраничный конструктор новой заявки
  const [composerOpen, setComposerOpen] = useState(false);
  const [composerProjectId, setComposerProjectId] = useState<string>(
    projectFilterId ?? projects[0]?.id ?? '',
  );
  const [pendingComposer, setPendingComposer] = useState<PendingComposerSubmission | null>(null);

  const filteredRequests = useMemo(() => {
    return requests.filter((req) => {
      if (projectFilterId && req.projectId !== projectFilterId) return false;
      if (statusFilter !== 'all' && groupOf(resolveCoreStatus(req as ExtendedSelectionRequest)) !== statusFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const matchTitle = req.title.toLowerCase().includes(q);
        const matchCode = req.code.toLowerCase().includes(q);
        const matchItem = req.items.some(
          (i) =>
            i.systemTag.toLowerCase().includes(q) ||
            (i.modelHint ?? '').toLowerCase().includes(q),
        );
        const matchAttachment = (req.attachments ?? []).some((a) =>
          a.name.toLowerCase().includes(q),
        );
        if (!matchTitle && !matchCode && !matchItem && !matchAttachment) return false;
      }
      return true;
    });
  }, [requests, projectFilterId, statusFilter, searchQuery]);

  // В split-режиме (десктоп) при отсутствии явного activeRequestId показываем первую отфильтрованную заявку справа
  const explicitActiveRequest = useMemo(
    () => requests.find((r) => r.id === activeRequestId) ?? null,
    [requests, activeRequestId],
  );
  const savedActiveRequest = useMemo(
    () => explicitActiveRequest ?? (!compact ? filteredRequests[0] ?? null : null),
    [explicitActiveRequest, compact, filteredRequests],
  );

  const [draftRequest, setDraftRequest] = useState<SelectionRequest | null>(savedActiveRequest);
  React.useEffect(() => {
    setDraftRequest(savedActiveRequest);
    setDetailDiskPickerOpen(false);
    setDetailCloudModalOpen(false);
    setDetailOversizedNotice(null);
    setDetailUploadError(null);
    setSelectedItemIds([]);
    setValidationError(null);
  }, [savedActiveRequest?.id, savedActiveRequest?.updatedAt]);

  const activeRequest =
    draftRequest && savedActiveRequest && draftRequest.id === savedActiveRequest.id
      ? draftRequest
      : savedActiveRequest;

  const toastTimerRef = React.useRef<number | null>(null);
  const copiedTimerRef = React.useRef<number | null>(null);
  React.useEffect(
    () => () => {
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
      if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current);
    },
    [],
  );

  const showNotice = React.useCallback((msg: string) => {
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    setActionNotice(msg);
    setValidationError(null);
    toastTimerRef.current = window.setTimeout(() => {
      toastTimerRef.current = null;
      setActionNotice(null);
    }, 3500);
  }, []);

  const handleCopyText = React.useCallback((key: string, text?: string) => {
    if (!text) return;
    try {
      void navigator.clipboard?.writeText(text);
    } catch {
      // ignore clipboard errors
    }
    if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current);
    setCopiedKey(key);
    copiedTimerRef.current = window.setTimeout(() => {
      copiedTimerRef.current = null;
      setCopiedKey((prev) => (prev === key ? null : prev));
    }, 1800);
  }, []);

  const handleDetailCloudLinkSubmit = React.useCallback(
    (draft: CloudLinkDraft) => {
      if (!activeRequest) return;
      const targetProjectId = activeRequest.projectId || null;
      let diskRecord: ProjectFileRecord | undefined;
      if (onAddExternalLink) {
        const res = onAddExternalLink(draft, '05_requests_kp', targetProjectId);
        if (res) diskRecord = res;
      } else {
        diskRecord = persistExternalLinkFallback(draft, '05_requests_kp', targetProjectId);
      }

      const ref: RequestAttachmentRef = diskRecord
        ? toRequestAttachmentFromDisk(diskRecord)
        : {
            id: `ext-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            name: draft.name,
            mime: 'text/x-uri',
            sizeBytes: 0,
            source: 'external_link',
            storageKind: 'external_link',
            folder: '05_requests_kp',
            revision: 1,
            externalUrl: draft.url,
            externalProvider: draft.provider,
            declaredSizeLabel: draft.declaredSizeLabel,
            accessNote: draft.accessNote,
            linkStatus: 'active',
          };

      setValidationError(null);
      setDraftRequest((prev) => {
        const base = prev && prev.id === activeRequest.id ? prev : activeRequest;
        const currentAtts = base.attachments ?? [];
        if (currentAtts.some((x) => x.id === ref.id)) return base;
        return { ...base, attachments: [...currentAtts, ref] };
      });
      setDetailCloudModalOpen(false);
      setDetailOversizedNotice(null);
      showNotice('Облачная ссылка прикреплена к заявке и добавлена в папку «05 Заявки и КП».');
    },
    [activeRequest, onAddExternalLink, showNotice],
  );

  // Fallback-применение данных конструктора к свежесозданному черновику
  React.useEffect(() => {
    if (!pendingComposer) return;
    const existingSet = new Set(pendingComposer.existingIds);
    const created =
      (activeRequestId && !existingSet.has(activeRequestId)
        ? requests.find((r) => r.id === activeRequestId)
        : undefined) ?? requests.find((r) => !existingSet.has(r.id));
    if (!created) return;

    const targetProject = projects.find((p) => p.id === pendingComposer.projectId) ?? null;
    const targetSystems = resolveProjectSystems(targetProject, systemsProp);
    const builtItems = buildItemsFromComposerPayload(pendingComposer.payload, targetSystems);
    const nowIso = new Date().toISOString();
    const { payload, projectId, submit } = pendingComposer;

    const updatedReq: SelectionRequest = {
      ...created,
      title: payload.title,
      projectId: projectId || created.projectId,
      creationMode: payload.mode,
      attachments: payload.attachments,
      engineerNote: buildEngineerNoteFromPayload(payload),
      items: builtItems,
      allowPartialData: true,
      updatedAt: nowIso,
      ...(submit
        ? {
            status: 'preliminary' as const,
            completenessLevel: 'preliminary' as const,
            turn: 'veza' as const,
            vezaEngineerComment:
              payload.mode === 'by_files'
                ? 'Быстрая заявка по файлам принята в работу ВЕЗА. Инженер изучит прикреплённые документы и подготовит подбор.'
                : 'Заявка принята в работу ВЕЗА. Инженер проверит исходные данные и вернётся с подбором.',
          }
        : {
            status: 'draft' as const,
          }),
    };

    setPendingComposer(null);
    setComposerOpen(false);
    onUpdateRequest(updatedReq);
    showNotice(
      submit
        ? 'Заявка отправлена в ВЕЗА. Ход передан инженеру ВЕЗА.'
        : 'Черновик заявки сохранён.',
    );
  }, [pendingComposer, requests, activeRequestId, projects, systemsProp, onUpdateRequest, showNotice]);

  const requestFormSnap = (r: SelectionRequest | null) =>
    r
      ? stableSerialize({
          title: r.title.trim(),
          projectId: r.projectId,
          engineerNote: (r.engineerNote ?? '').trim(),
          creationMode: r.creationMode ?? null,
          attachments: r.attachments ?? [],
          items: r.items,
        })
      : '';
  const isRequestDirty = Boolean(
    savedActiveRequest &&
      draftRequest &&
      savedActiveRequest.id === draftRequest.id &&
      requestFormSnap(draftRequest) !== requestFormSnap(savedActiveRequest),
  );
  const activeCoreStatus = activeRequest ? resolveCoreStatus(activeRequest as ExtendedSelectionRequest) : null;
  const activeCanWrite = Boolean(activeCoreStatus && canWriteBase && EDITABLE.has(activeCoreStatus));

  useWorkspaceDirty(Boolean(!composerOpen && activeRequest && activeCanWrite && isRequestDirty), {
    key: 'request',
    label: `Черновик заявки «${(activeRequest?.title || 'без названия').trim()}»`,
    save: activeCoreStatus === 'draft' && activeRequest ? () => {
      const comp = evaluateRequestCompleteness(activeRequest.title, activeRequest.items);
      const fileBasedOk =
        isFileBasedRequest(activeRequest) &&
        activeRequest.title.trim().length >= 3 &&
        (activeRequest.attachments?.length ?? 0) > 0;
      if (!comp.canSaveDraft && !fileBasedOk) {
        setValidationError('Укажите название заявки (минимум 3 символа) и добавьте хотя бы одну позицию или файл.');
        return false;
      }
      onUpdateRequest({ ...activeRequest, allowPartialData: true, updatedAt: new Date().toISOString() });
      return true;
    } : undefined,
  });

  const computedOrgPositionsUsed = useMemo(() => {
    if (typeof orgPositionsUsedProp === 'number') return orgPositionsUsedProp;
    return requests.reduce((acc, r) => {
      const st = resolveCoreStatus(r as ExtendedSelectionRequest);
      if (st === 'draft' || st === 'approved' || st === 'closed') return acc;
      return acc + Math.max(1, r.items.length);
    }, 0);
  }, [orgPositionsUsedProp, requests]);

  const handleOpenComposer = () => {
    if (!canWrite) return;
    setValidationError(null);
    setComposerProjectId(projectFilterId ?? projects[0]?.id ?? '');
    setComposerOpen(true);
  };

  const handleCloseComposer = () => {
    setComposerOpen(false);
    setPendingComposer(null);
    onSelectRequest(null);
  };

  const handleComposerAction = (payload: NewRequestDraftPayload, submit: boolean) => {
    const resolvedProjectId = composerProjectId || projectFilterId || projects[0]?.id || '';
    if (onCreateFromComposer) {
      void Promise.resolve(
        onCreateFromComposer(payload, { projectId: resolvedProjectId, submit }),
      ).then(() => {
        setComposerOpen(false);
        showNotice(
          submit
            ? 'Заявка отправлена в ВЕЗА. Ход передан инженеру ВЕЗА.'
            : 'Черновик заявки сохранён.',
        );
      });
      return;
    }

    setPendingComposer({
      payload,
      projectId: resolvedProjectId,
      submit,
      existingIds: requests.map((r) => r.id),
    });
    onCreateDraft(resolvedProjectId || undefined);
  };

  // СОСТОЯНИЕ 2: Полностраничный 3-режимный конструктор «Новая заявка на подбор / КП»
  if (composerOpen) {
    const composerProject =
      projects.find((p) => p.id === composerProjectId) ?? projects[0] ?? null;
    const composerSystems = resolveProjectSystems(composerProject, systemsProp);
    const composerProjectFiles = resolveProjectFiles(composerProject, projectFilesProp);

    return (
      <div className="flex flex-col min-h-[600px] h-full rounded-[8px] border border-[var(--line)] overflow-hidden bg-[var(--surface)]">
        <NewRequestComposer
          key={composerProject?.id ?? 'no-project'}
          project={composerProject}
          projects={projects}
          onChangeProject={(id) => setComposerProjectId(id)}
          systems={composerSystems}
          projectFiles={composerProjectFiles}
          onAddExternalLink={onAddExternalLink}
          orgPositionsUsed={computedOrgPositionsUsed}
          orgPositionsLimit={orgPositionsLimit}
          slaHintText={slaHintText}
          onBack={handleCloseComposer}
          onSaveDraft={(payload) => handleComposerAction(payload, false)}
          onSubmit={(payload) => handleComposerAction(payload, true)}
        />
      </div>
    );
  }

  // Счётчики вкладок по проекту
  const projectRequests = scopeRequestsByProject(requests, projectFilterId);
  const groupCounts = projectRequests.reduce<Record<string, number>>((acc, r) => {
    const g = groupOf(resolveCoreStatus(r as ExtendedSelectionRequest));
    acc[g] = (acc[g] ?? 0) + 1;
    return acc;
  }, {});
  const needsYou = (groupCounts.answer ?? 0) + (groupCounts.result ?? 0);
  const activeFilterProject = projectFilterId
    ? projects.find((p) => p.id === projectFilterId) ?? null
    : null;

  // Хелпер рендера правой панели деталей заявки (используется и в split-виде, и в compact-виде)
  const renderDetailPane = (req: SelectionRequest) => {
    const completeness = evaluateRequestCompleteness(req.title, req.items);
    const coreStatus = resolveCoreStatus(req as ExtendedSelectionRequest);
    const statusBadge = getStatusBadgeClasses(coreStatus);
    const isDraft = coreStatus === 'draft';
    const detailCanWrite = canWriteBase && EDITABLE.has(coreStatus);
    const activeAttachments = req.attachments ?? [];
    const reqProject = projects.find((p) => p.id === req.projectId) ?? null;
    const activeProjectFiles = resolveProjectFiles(reqProject, projectFilesProp);
    const fileBased = isFileBasedRequest(req);
    const activeDue =
      coreStatus === 'submitted' || coreStatus === 'accepted' || coreStatus === 'returned'
        ? formatDeadlineInZone(req.dueAt)
        : null;
    const readyItemsCount = req.items.filter(
      (it) => evaluateItemCompleteness(it).isCompleteForExact,
    ).length;
    const canSaveCurrent =
      completeness.canSaveDraft ||
      (fileBased && req.title.trim().length >= 3 && activeAttachments.length > 0);

    const updateField = <K extends keyof SelectionRequest>(
      key: K,
      value: SelectionRequest[K],
    ) => {
      if (!detailCanWrite) return;
      setValidationError(null);
      setDraftRequest((prev) =>
        prev && prev.id === req.id ? { ...prev, [key]: value } : { ...req, [key]: value },
      );
    };

    const addAttachments = (next: RequestAttachmentRef[]) => {
      if (!detailCanWrite || next.length === 0) return;
      const merged = [...activeAttachments];
      for (const att of next) {
        if (!merged.some((x) => x.id === att.id)) {
          merged.push(att);
        }
      }
      updateField('attachments', merged);
    };

    const removeAttachment = (attId: string) => {
      if (!detailCanWrite) return;
      updateField(
        'attachments',
        activeAttachments.filter((a) => a.id !== attId),
      );
    };

    const updateItem = (
      itemId: string,
      patch: Partial<RequestEquipmentItem>,
    ) => {
      if (!detailCanWrite) return;
      setValidationError(null);
      const nextItems = req.items.map((item) =>
        item.id === itemId ? { ...item, ...patch } : item,
      );
      setDraftRequest((prev) =>
        prev && prev.id === req.id ? { ...prev, items: nextItems } : { ...req, items: nextItems },
      );
    };

    const addEmptyItem = () => {
      if (!detailCanWrite) return;
      const nextNum = req.items.length + 1;
      const newItem: RequestEquipmentItem = {
        id: `item-${Date.now()}`,
        systemTag: `П${nextNum}`,
        category: 'ahu',
        airflowM3h: undefined,
        pressurePa: undefined,
        execution: 'Уточняется',
        heaterType: 'Уточняется',
        quantity: 1,
      };
      setDraftRequest((prev) =>
        prev && prev.id === req.id
          ? { ...prev, items: [...prev.items, newItem] }
          : { ...req, items: [...req.items, newItem] },
      );
    };

    const removeItem = (itemId: string) => {
      if (!detailCanWrite) return;
      const nextItems = req.items.filter((i) => i.id !== itemId);
      setDraftRequest((prev) =>
        prev && prev.id === req.id ? { ...prev, items: nextItems } : { ...req, items: nextItems },
      );
    };

    const handleSaveAsDraft = () => {
      if (!detailCanWrite) return;
      if (!canSaveCurrent) {
        setValidationError(
          'Укажите название заявки (минимум 3 символа) и добавьте хотя бы одну позицию или файл.',
        );
        return;
      }
      onUpdateRequest({
        ...req,
        allowPartialData: true,
        updatedAt: new Date().toISOString(),
      });
      showNotice('Черновик сохранён. Вы можете вернуться и дополнить заявку позже.');
    };

    const handleSubmitPreliminary = () => {
      if (!detailCanWrite) return;
      if (!canSaveCurrent) {
        setValidationError(
          'Укажите название заявки (минимум 3 символа) и добавьте хотя бы одну позицию или файл.',
        );
        return;
      }
      const nowIso = new Date().toISOString();
      setBaselineItemsByReq((prev) => ({ ...prev, [req.id]: req.items }));
      onUpdateRequest({
        ...req,
        status: 'preliminary',
        completenessLevel: 'preliminary',
        allowPartialData: true,
        turn: 'veza',
        updatedAt: nowIso,
        vezaEngineerComment:
          req.vezaEngineerComment ??
          (fileBased
            ? 'Быстрая заявка по файлам принята в работу ВЕЗА. Инженер изучит прикреплённые документы и подготовит подбор.'
            : 'Заявка принята с неполными данными. Поля со статусами «Определит инженер» и «Будет позже» взяты в проработку ВЕЗА.'),
      });
      showNotice(
        'Отправлено в ВЕЗА с текущими данными (предварительный уровень). Ход передан инженеру ВЕЗА.',
      );
    };

    const handleSubmitExact = () => {
      if (!detailCanWrite) return;
      if (!completeness.canSubmitExact) {
        setValidationError(
          `Для окончательного подбора не хватает параметров: ${completeness.missingSummary.join(', ')}. Заполните их или отправьте заявку на предварительный подбор с любыми данными.`,
        );
        return;
      }
      const nowIso = new Date().toISOString();
      setBaselineItemsByReq((prev) => ({ ...prev, [req.id]: req.items }));
      onUpdateRequest({
        ...req,
        status: 'exact_review',
        completenessLevel: 'final',
        allowPartialData: false,
        turn: 'veza',
        updatedAt: nowIso,
        vezaEngineerComment:
          'Полный комплект исходных данных передан инженеру подбора для окончательного подбора, выпуска ТКП и BIM-моделей.',
      });
      showNotice('Заявка с полными данными отправлена на окончательный подбор и выпуск ТКП.');
    };

    const handleSubmitSupplementRevision = () => {
      if (!detailCanWrite) return;
      const prevItems = baselineItemsByReq[req.id] ?? [];
      const diff =
        prevItems.length > 0
          ? computeRequestRevisionDiff(prevItems, req.items)
          : ['Уточнены исходные данные по позициям и вложениям заявки'];
      const nextRev = (req.revision ?? 1) + 1;
      const nowIso = new Date().toISOString();
      const snapshot = {
        revision: nextRev,
        savedAt: nowIso,
        savedBy: 'Проектировщик',
        summary: `Дополнение ред. ${nextRev} (${diff.length} изм.)`,
        changes: diff.length > 0 ? diff : ['Обновлены примечания к заявке'],
      };
      setBaselineItemsByReq((prev) => ({ ...prev, [req.id]: req.items }));
      onUpdateRequest({
        ...req,
        revision: nextRev,
        revisions: [snapshot, ...(req.revisions ?? [])],
        turn: 'veza',
        updatedAt: nowIso,
      });
      showNotice(`Отправлена редакция ${nextRev} с разницей изменений (${snapshot.changes.length}).`);
    };

    const handlePartialSubmit = async () => {
      if (!detailCanWrite || !onSplitPartialRequest) return;
      const validIds = selectedItemIds.filter((id) => req.items.some((i) => i.id === id));
      if (validIds.length === 0) {
        setValidationError('Отметьте галочками позиции, которые нужно отправить сейчас.');
        return;
      }
      await onSplitPartialRequest({
        sourceRequestId: req.id,
        selectedItemIds: validIds,
        targetStatus: 'preliminary',
      });
      setSelectedItemIds([]);
      showNotice(`Отправлено позиций: ${validIds.length}. Остальные остались в черновике.`);
    };

    const toggleItemSelect = (id: string) => {
      setSelectedItemIds((prev) =>
        prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
      );
    };

    const updateItemFieldState = (
      itemId: string,
      field: 'airflowM3h' | 'pressurePa' | 'temps' | 'heaterType' | 'execution',
      nextState: RequestFieldState,
    ) => {
      const target = req.items.find((i) => i.id === itemId);
      if (!target) return;
      updateItem(itemId, {
        fieldStates: { ...(target.fieldStates ?? {}), [field]: nextState },
      });
    };

    return (
      <div className="p-4 flex flex-col gap-4 overflow-y-auto min-h-0">
        {/* Шапка карточки заявки (Stitch v2 _7) */}
        <div className="flex flex-wrap items-start justify-between gap-3 pb-3.5 border-b border-[var(--line)]">
          <div className="min-w-0 flex-1">
            {compact && (
              <button
                type="button"
                onClick={() => {
                  setValidationError(null);
                  onSelectRequest(null);
                }}
                className="mb-2 h-7 px-2 -ml-1 rounded-[6px] inline-flex items-center gap-1 text-[12px] font-medium text-[var(--text-2)] hover:text-[var(--text)] hover:bg-[var(--hover)] cursor-pointer"
              >
                <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
                <span>К списку заявок</span>
                <span className="font-mono-tech tabular-nums text-[var(--text-3)]">({requests.length})</span>
              </button>
            )}

            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono-tech text-[15px] font-semibold tabular-nums text-[var(--text)]">
                {formatRequestCode(req.code)}
              </span>
              <span className="font-mono-tech tabular-nums text-[11px] font-semibold px-1.5 h-5 rounded-[4px] bg-[var(--side)] border border-[var(--line)] text-[var(--text-2)] inline-flex items-center">
                ред. {req.revision ?? 1}
              </span>
              <span
                role="status"
                className={`h-5 px-2 rounded-[4px] inline-flex items-center gap-1.5 text-[12px] font-medium whitespace-nowrap ${statusBadge.pill}`}
              >
                <span className={`w-1.5 h-1.5 rounded-full ${statusBadge.dot}`} aria-hidden="true" />
                {REQUEST_EXTERNAL_LABELS[coreStatus]}
              </span>
              <span
                data-testid="request-turn-badge"
                className={`h-5 px-2 rounded-[4px] inline-flex items-center text-[12px] font-medium whitespace-nowrap ${
                  isDesignerTurn(coreStatus)
                    ? 'bg-[var(--amber-soft)] text-[var(--amber-text)]'
                    : 'bg-[var(--sky-soft)] text-[var(--sky-text)]'
                }`}
              >
                {isDesignerTurn(coreStatus) ? 'Ход проектировщика' : 'Ход ВЕЗА'}
              </span>
              {req.creationMode && (
                <span className="h-5 px-2 rounded-[4px] bg-[var(--side)] border border-[var(--line)] text-[11px] font-medium text-[var(--text-2)] inline-flex items-center whitespace-nowrap">
                  {CREATION_MODE_LABELS[req.creationMode]}
                </span>
              )}
              {!detailCanWrite && (
                <span className="inline-flex items-center gap-1 h-5 px-2 rounded-[4px] bg-[var(--side)] border border-[var(--line)] text-[11px] font-medium text-[var(--text-3)] whitespace-nowrap">
                  <Lock className="w-3 h-3" aria-hidden="true" />
                  {canWriteBase ? 'Только чтение' : 'Только чтение'}
                </span>
              )}
            </div>

            <p className="text-[13px] text-[var(--text-2)] mt-1">
              {req.title || 'Без названия'}
              {reqProject ? ` · ${reqProject.shortName || reqProject.name}` : ''}
              {reqProject?.curatorName ? ` · Инженер ВЕЗА: ${reqProject.curatorName}` : ''}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onDiscussRequestInChat(req)}
              className="h-8 px-3 rounded-[6px] border border-[var(--line-2)] bg-[var(--surface)] hover:bg-[var(--hover)] inline-flex items-center gap-1.5 text-[13px] font-medium text-[var(--text)] whitespace-nowrap transition-colors cursor-pointer"
            >
              <MessageSquare className="w-3.5 h-3.5 text-[var(--accent-text)]" aria-hidden="true" />
              <span>Обсудить в чате</span>
            </button>
            {detailCanWrite && (
              <button
                type="button"
                onClick={() => {
                  onDeleteRequest(req.id);
                  onSelectRequest(null);
                }}
                aria-label={`Удалить заявку ${req.code}`}
                className="w-8 h-8 inline-flex items-center justify-center text-[var(--text-3)] hover:text-[var(--rose-text)] hover:bg-[var(--hover)] rounded-[6px] border border-[var(--line)] transition-colors cursor-pointer"
              >
                <Trash2 className="w-4 h-4" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>

        {/* SLA блок (3 колонки, Stitch v2 _7) */}
        <div className="bg-[var(--side)] border border-[var(--line)] rounded-[8px] p-3 grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <div className="text-[12px] font-medium text-[var(--text-2)]">Срок / SLA ВЕЗА</div>
            <div
              className={`font-mono-tech text-[13px] font-semibold tabular-nums mt-0.5 ${
                activeDue || isDesignerTurn(coreStatus)
                  ? 'text-[var(--amber-text)]'
                  : 'text-[var(--text)]'
              }`}
            >
              {activeDue ? `до ${activeDue}` : formatRelativeTimeRu(req.updatedAt)}
            </div>
          </div>
          <div>
            <div className="text-[12px] font-medium text-[var(--text-2)]">Позиций систем</div>
            <div className="font-mono-tech text-[13px] font-semibold tabular-nums text-[var(--text)] mt-0.5">
              {pluralRu(req.items.length, 'система', 'системы', 'систем')}
              {!fileBased && req.items.length > 0 ? (
                <span className="text-[var(--text-2)] font-normal">
                  {' '}· готово {readyItemsCount}/{req.items.length}
                </span>
              ) : null}
            </div>
          </div>
          <div>
            <div className="text-[12px] font-medium text-[var(--text-2)]">Вложений с диска</div>
            <div className="font-mono-tech text-[13px] font-semibold tabular-nums text-[var(--text)] mt-0.5">
              {pluralRu(activeAttachments.length, 'файл', 'файла', 'файлов')}
            </div>
          </div>
        </div>

        {/* Рабочий поток ВЕЗА (для отправленных заявок) */}
        {!isDraft && (
          <DesignerRequestFlow
            key={req.id}
            request={req as ExtendedSelectionRequest}
            canWrite={canWriteBase}
            onDiscuss={() => onDiscussRequestInChat(req)}
            onStatusChanged={() => {
              onRefresh?.();
            }}
          />
        )}

        {/* Полоса полноты исходных данных (для не-файловых заявок) */}
        {!fileBased && (
          <div className="rounded-[6px] border border-[var(--line)] bg-[var(--surface)] p-3 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
              <span className="font-semibold text-[var(--text)]">
                Полнота исходных данных:{' '}
                <span className="font-mono-tech tabular-nums">
                  {completeness.percent}% ({completeness.filledFields}/{completeness.totalFields})
                </span>
              </span>
              <span className="font-mono-tech tabular-nums text-[11px] text-[var(--text-3)]">
                Обновлено {formatDateTimeRu(req.updatedAt)}
              </span>
            </div>
            <div className="w-full h-1.5 bg-[var(--line)] rounded-full overflow-hidden">
              <div
                className={`h-full rounded-full transition-all ${
                  completeness.percent === 100
                    ? 'bg-[var(--green)]'
                    : completeness.canSubmitPreliminary
                      ? 'bg-[var(--accent)]'
                      : 'bg-[var(--amber)]'
                }`}
                style={{ width: `${completeness.percent}%` }}
              />
            </div>
            {completeness.missingSummary.length > 0 ? (
              <p className="text-[12px] leading-[16px] text-[var(--text-2)]">
                Не заполнены:{' '}
                <strong className="font-semibold text-[var(--amber-text)]">
                  {completeness.missingSummary.join(', ')}
                </strong>
                .{' '}
                {completeness.canSubmitPreliminary
                  ? 'Расход воздуха задан — заявку уже можно отправить на предварительный подбор и дополнить позже.'
                  : 'Задайте хотя бы расход воздуха L (м³/ч) для предварительной оценки.'}
              </p>
            ) : (
              <p className="text-[12px] leading-[16px] text-[var(--green-text)] font-medium">
                Все параметры заполнены — заявка готова для точного подбора и выпуска ТКП.
              </p>
            )}
          </div>
        )}

        {/* Комментарий инженера ВЕЗА */}
        {req.vezaEngineerComment && (
          <div className="p-3 bg-[var(--accent-soft)] border border-[var(--line)] rounded-[6px] text-[12px] text-[var(--text)] space-y-1">
            <p className="font-semibold text-[var(--accent-text)]">Комментарий инженера ВЕЗА</p>
            <p className="leading-[18px] text-[var(--text-2)]">{req.vezaEngineerComment}</p>
          </div>
        )}

        {/* Ошибки валидации и уведомления */}
        {validationError && (
          <div
            role="alert"
            className="p-3 bg-[var(--rose-soft)] border border-[var(--line)] rounded-[6px] flex items-start gap-2 text-[12px] text-[var(--rose-text)]"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{validationError}</span>
          </div>
        )}

        {actionNotice && (
          <div
            role="status"
            aria-live="polite"
            className="p-3 bg-[var(--green-soft)] border border-[var(--line)] rounded-[6px] flex items-start gap-2 text-[12px] text-[var(--green-text)]"
          >
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{actionNotice}</span>
          </div>
        )}

        {/* Основные реквизиты */}
        <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
          <div className="sm:col-span-7">
            <label htmlFor="req-title" className="block text-[12px] font-medium text-[var(--text-2)] mb-1">
              Название заявки / черновика
            </label>
            <input
              id="req-title"
              type="text"
              disabled={!detailCanWrite}
              value={req.title}
              onChange={(e) => updateField('title', e.target.value)}
              placeholder="Напр. Приточные установки П1–П4 (ВЕРОСА-200)"
              className={FIELD_MD}
            />
          </div>
          <div className="sm:col-span-5">
            <label htmlFor="req-project" className="block text-[12px] font-medium text-[var(--text-2)] mb-1">
              Привязка к проекту
            </label>
            <select
              id="req-project"
              disabled={!detailCanWrite}
              value={req.projectId}
              onChange={(e) => updateField('projectId', e.target.value)}
              className={FIELD_MD}
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Таблица позиций в заявке (Stitch v2 _7) + редактируемые параметры */}
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-[13px] font-semibold text-[var(--text)] flex items-center gap-1.5">
              <span>Позиции в заявке</span>
              <span className="font-mono-tech tabular-nums text-[11px] font-semibold px-1.5 py-0.5 rounded-[4px] bg-[var(--side)] border border-[var(--line)] text-[var(--text-2)]">
                {req.items.length}
              </span>
            </h3>
            {detailCanWrite && (
              <button
                type="button"
                onClick={addEmptyItem}
                className="h-7 px-2.5 rounded-[6px] border border-[var(--line-2)] bg-[var(--surface)] hover:bg-[var(--hover)] text-[var(--text)] text-[12px] font-medium inline-flex items-center gap-1 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5 text-[var(--accent-text)]" aria-hidden="true" />
                <span>Добавить систему</span>
              </button>
            )}
          </div>

          {req.items.length === 0 ? (
            <div className="p-5 text-center bg-[var(--side)] border border-[var(--line)] rounded-[8px] text-[12px] text-[var(--text-2)]">
              {fileBased
                ? 'Заявка оформлена по прикреплённым файлам без таблиц систем. При необходимости вы можете добавить позиции оборудования вручную.'
                : 'В заявке нет позиций. Добавьте систему вручную или прикрепите файлы ХОВС / ТЗ.'}
            </div>
          ) : (
            <>
              <div className="border border-[var(--line)] rounded-[8px] overflow-x-auto bg-[var(--surface)]">
                <table className="w-full border-collapse text-left">
                  <thead className="bg-[var(--side)] border-b border-[var(--line)]">
                    <tr>
                      <th className="px-3 py-2 text-[12px] font-medium text-[var(--text-2)] whitespace-nowrap">
                        Система
                      </th>
                      <th className="px-3 py-2 text-[12px] font-medium text-[var(--text-2)] whitespace-nowrap">
                        Серия / тип ВЕЗА
                      </th>
                      <th className="px-3 py-2 text-[12px] font-medium text-[var(--text-2)] text-right whitespace-nowrap">
                        Расход, м³/ч
                      </th>
                      <th className="px-3 py-2 text-[12px] font-medium text-[var(--text-2)] text-right whitespace-nowrap">
                        Напор, Па
                      </th>
                      <th className="px-3 py-2 text-[12px] font-medium text-[var(--text-2)] text-right whitespace-nowrap">
                        Кол-во
                      </th>
                      <th className="px-3 py-2 text-[12px] font-medium text-[var(--text-2)] whitespace-nowrap">
                        Статус
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--line)]">
                    {req.items.map((item) => {
                      const report = evaluateItemCompleteness(item);
                      return (
                        <tr
                          key={`row-${item.id}`}
                          className={`hover:bg-[var(--hover)] transition-colors ${
                            !report.isCompleteForExact ? 'bg-[var(--amber-soft)]/25' : ''
                          }`}
                        >
                          <td className="px-3 py-2 text-[13px] font-semibold font-mono-tech text-[var(--text)] whitespace-nowrap">
                            {item.systemTag || '—'}
                          </td>
                          <td className="px-3 py-2 text-[13px] text-[var(--text-2)]">
                            {item.modelHint || formatCategoryShort(item.category)}
                          </td>
                          <td className="px-3 py-2 font-mono-tech text-[13px] tabular-nums text-right text-[var(--text)] whitespace-nowrap">
                            {typeof item.airflowM3h === 'number'
                              ? item.airflowM3h.toLocaleString('ru-RU')
                              : '—'}
                          </td>
                          <td className="px-3 py-2 font-mono-tech text-[13px] tabular-nums text-right text-[var(--text)] whitespace-nowrap">
                            {typeof item.pressurePa === 'number'
                              ? item.pressurePa.toLocaleString('ru-RU')
                              : '—'}
                          </td>
                          <td className="px-3 py-2 font-mono-tech text-[12px] tabular-nums text-right text-[var(--text-2)] whitespace-nowrap">
                            {item.quantity} шт.
                          </td>
                          <td className="px-3 py-2 min-w-[160px]">
                            <span
                              className={`inline-flex items-center px-2 py-0.5 rounded-[4px] text-[11px] font-medium ${
                                report.isCompleteForExact
                                  ? 'bg-[var(--green-soft)] text-[var(--green-text)]'
                                  : 'bg-[var(--amber-soft)] text-[var(--amber-text)]'
                              }`}
                            >
                              {report.isCompleteForExact
                                ? 'Полные'
                                : `Уточняется: ${report.missingLabels.join(', ')}`}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Редактируемые карточки параметров позиций */}
              {detailCanWrite && (
                <div className="space-y-2.5">
                  {req.items.map((item) => {
                    const report = evaluateItemCompleteness(item);
                    const needsThermal = item.category === 'ahu' || item.category === 'heater';
                    const missingPressure = !(
                      typeof item.pressurePa === 'number' && item.pressurePa > 0
                    );

                    return (
                      <div
                        key={item.id}
                        className="bg-[var(--surface)] border border-[var(--line)] rounded-[6px] p-3 space-y-2.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[var(--line)]">
                          <div className="flex items-center gap-2 text-[12px]">
                            {isDraft && req.items.length > 1 && (
                              <input
                                type="checkbox"
                                aria-label={`Выбрать систему ${item.systemTag} для частичной отправки`}
                                checked={selectedItemIds.includes(item.id)}
                                onChange={() => toggleItemSelect(item.id)}
                                className="accent-[var(--accent)] cursor-pointer"
                              />
                            )}
                            <span className="font-semibold text-[var(--text)] text-[13px]">
                              Система <span className="font-mono-tech">{item.systemTag || '—'}</span>
                            </span>
                            <span aria-hidden="true" className="text-[var(--line-2)]">·</span>
                            <span className="text-[var(--text-2)]">
                              {formatCategoryShort(item.category)}
                              {item.modelHint ? ` (${item.modelHint})` : ''}
                            </span>
                          </div>

                          <div className="flex items-center gap-2">
                            <span
                              className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-[4px] text-[11px] font-medium ${
                                report.isCompleteForExact
                                  ? 'bg-[var(--green-soft)] text-[var(--green-text)]'
                                  : 'bg-[var(--amber-soft)] text-[var(--amber-text)]'
                              }`}
                            >
                              <span
                                className={`w-1.5 h-1.5 rounded-full ${
                                  report.isCompleteForExact ? 'bg-[var(--green)]' : 'bg-[var(--amber)]'
                                }`}
                                aria-hidden="true"
                              />
                              {report.isCompleteForExact
                                ? 'Данные полные'
                                : `Уточняется: ${report.missingLabels.join(', ')}`}
                            </span>
                            <button
                              type="button"
                              onClick={() => removeItem(item.id)}
                              aria-label={`Удалить позицию ${item.systemTag}`}
                              className="w-7 h-7 inline-flex items-center justify-center text-[var(--text-3)] hover:text-[var(--rose-text)] hover:bg-[var(--hover)] rounded-[6px] transition-colors cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                            </button>
                          </div>
                        </div>

                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 items-end">
                          <div>
                            <label
                              htmlFor={`tag-${item.id}`}
                              className="block text-[11px] font-medium text-[var(--text-3)] mb-1 whitespace-nowrap"
                            >
                              Марка системы
                            </label>
                            <input
                              id={`tag-${item.id}`}
                              type="text"
                              value={item.systemTag}
                              onChange={(e) => updateItem(item.id, { systemTag: e.target.value })}
                              className={`${FIELD_SM} font-mono-tech`}
                            />
                          </div>

                          <div>
                            <label
                              htmlFor={`cat-${item.id}`}
                              className="block text-[11px] font-medium text-[var(--text-3)] mb-1 whitespace-nowrap"
                            >
                              Оборудование
                            </label>
                            <select
                              id={`cat-${item.id}`}
                              value={item.category}
                              onChange={(e) =>
                                updateItem(item.id, {
                                  category: e.target.value as EquipmentCategory,
                                })
                              }
                              className={FIELD_SM}
                            >
                              <option value="ahu">ЦК ВЕРОСА</option>
                              <option value="fan">Вентилятор</option>
                              <option value="valve">Клапан</option>
                              <option value="heater">Завеса / АВО</option>
                            </select>
                          </div>

                          <div>
                            <label
                              htmlFor={`airflow-${item.id}`}
                              className="block text-[11px] font-medium text-[var(--text-2)] mb-1 whitespace-nowrap"
                            >
                              Расход L, м³/ч *
                            </label>
                            <input
                              id={`airflow-${item.id}`}
                              type="number"
                              min={0}
                              step={100}
                              value={item.airflowM3h ?? ''}
                              onChange={(e) =>
                                updateItem(item.id, {
                                  airflowM3h: e.target.value ? Number(e.target.value) : undefined,
                                })
                              }
                              placeholder="Напр. 6500"
                              className={`${FIELD_SM} font-mono-tech tabular-nums text-right`}
                            />
                          </div>

                          <div>
                            <div className="flex items-center justify-between gap-1 mb-1">
                              <label
                                htmlFor={`pressure-${item.id}`}
                                className="text-[11px] font-medium text-[var(--text-3)] whitespace-nowrap"
                              >
                                Напор ΔP, Па
                              </label>
                              <select
                                aria-label={`Состояние напора для ${item.systemTag}`}
                                data-testid={`field-state-pressure-${item.systemTag}`}
                                value={
                                  item.fieldStates?.pressurePa ??
                                  (missingPressure ? 'later' : 'specified')
                                }
                                onChange={(e) =>
                                  updateItemFieldState(
                                    item.id,
                                    'pressurePa',
                                    e.target.value as RequestFieldState,
                                  )
                                }
                                className="h-5 px-1 min-w-0 flex-1 max-w-[92px] text-ellipsis text-[10px] rounded-[4px] border border-[var(--line)] bg-[var(--side)] text-[var(--text-2)]"
                              >
                                {(Object.keys(REQUEST_FIELD_STATE_META) as RequestFieldState[]).map(
                                  (stKey) => (
                                    <option key={stKey} value={stKey}>
                                      {REQUEST_FIELD_STATE_META[stKey].shortLabel}
                                    </option>
                                  ),
                                )}
                              </select>
                            </div>
                            <input
                              id={`pressure-${item.id}`}
                              type="number"
                              min={0}
                              step={20}
                              value={item.pressurePa ?? ''}
                              onChange={(e) => {
                                const val = e.target.value ? Number(e.target.value) : undefined;
                                updateItem(item.id, {
                                  pressurePa: val,
                                  fieldStates: {
                                    ...(item.fieldStates ?? {}),
                                    pressurePa: val ? 'specified' : item.fieldStates?.pressurePa ?? 'later',
                                  },
                                });
                              }}
                              placeholder={
                                item.fieldStates?.pressurePa === 'engineer'
                                  ? 'Определит инженер ВЕЗА'
                                  : item.fieldStates?.pressurePa === 'not_needed'
                                    ? 'Не нужно'
                                    : 'Будет позже'
                              }
                              className={`${FIELD_SM} font-mono-tech tabular-nums text-right ${
                                missingPressure ? 'bg-[var(--amber-soft)] border-[var(--amber)]' : ''
                              }`}
                            />
                          </div>
                        </div>

                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 items-end">
                          <div>
                            <label
                              htmlFor={`exec-${item.id}`}
                              className="block text-[11px] font-medium text-[var(--text-3)] mb-1"
                            >
                              Исполнение
                            </label>
                            <select
                              id={`exec-${item.id}`}
                              value={item.execution ?? 'Уточняется'}
                              onChange={(e) =>
                                updateItem(item.id, {
                                  execution: e.target.value as ExecutionType,
                                })
                              }
                              className={FIELD_SM}
                            >
                              {EXECUTIONS.map((ex) => (
                                <option key={ex} value={ex}>
                                  {ex}
                                </option>
                              ))}
                            </select>
                          </div>

                          {needsThermal ? (
                            <>
                              <div>
                                <label
                                  htmlFor={`heater-${item.id}`}
                                  className="block text-[11px] font-medium text-[var(--text-3)] mb-1"
                                >
                                  Нагреватель
                                </label>
                                <select
                                  id={`heater-${item.id}`}
                                  value={item.heaterType ?? 'Уточняется'}
                                  onChange={(e) =>
                                    updateItem(item.id, {
                                      heaterType: e.target.value as HeaterType,
                                    })
                                  }
                                  className={FIELD_SM}
                                >
                                  {HEATERS.map((h) => (
                                    <option key={h} value={h}>
                                      {h}
                                    </option>
                                  ))}
                                </select>
                              </div>

                              <div>
                                <label
                                  htmlFor={`twinter-${item.id}`}
                                  className="block text-[11px] font-medium text-[var(--text-3)] mb-1"
                                >
                                  t° нар / прит, °C
                                </label>
                                <div className="flex items-center gap-1">
                                  <input
                                    id={`twinter-${item.id}`}
                                    type="number"
                                    aria-label={`Наружная температура для ${item.systemTag}`}
                                    value={item.winterTempC ?? ''}
                                    onChange={(e) =>
                                      updateItem(item.id, {
                                        winterTempC: e.target.value ? Number(e.target.value) : undefined,
                                      })
                                    }
                                    placeholder="-26"
                                    className={`${FIELD_SM} w-1/2 font-mono-tech tabular-nums text-right`}
                                  />
                                  <input
                                    type="number"
                                    aria-label={`Приточная температура для ${item.systemTag}`}
                                    value={item.supplyTempC ?? ''}
                                    onChange={(e) =>
                                      updateItem(item.id, {
                                        supplyTempC: e.target.value ? Number(e.target.value) : undefined,
                                      })
                                    }
                                    placeholder="+20"
                                    className={`${FIELD_SM} w-1/2 font-mono-tech tabular-nums text-right`}
                                  />
                                </div>
                              </div>
                            </>
                          ) : (
                            <div className="col-span-2">
                              <label
                                htmlFor={`model-${item.id}`}
                                className="block text-[11px] font-medium text-[var(--text-3)] mb-1"
                              >
                                Ориентир по модели ВЕЗА
                              </label>
                              <input
                                id={`model-${item.id}`}
                                type="text"
                                value={item.modelHint ?? ''}
                                onChange={(e) => updateItem(item.id, { modelHint: e.target.value })}
                                placeholder="Напр. КРОС-5,6 или ВРАН-6,3"
                                className={FIELD_SM}
                              />
                            </div>
                          )}

                          <div>
                            <label
                              htmlFor={`qty-${item.id}`}
                              className="block text-[11px] font-medium text-[var(--text-3)] mb-1"
                            >
                              Кол-во, шт.
                            </label>
                            <input
                              id={`qty-${item.id}`}
                              type="number"
                              min={1}
                              value={item.quantity}
                              onChange={(e) =>
                                updateItem(item.id, {
                                  quantity: Math.max(1, Number(e.target.value) || 1),
                                })
                              }
                              className={`${FIELD_SM} font-mono-tech tabular-nums text-right`}
                            />
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>

        {/* Прикреплённые файлы (Stitch v2 _7 + IDEA-07 облачные ссылки и лимит 10 МБ) */}
        <div className="flex flex-col gap-2.5 p-3.5 rounded-[8px] border border-[var(--line)] bg-[var(--surface)]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-[12px] font-medium text-[var(--text-2)] flex items-center gap-1.5">
              <span>Прикреплённые файлы</span>
              <span className="font-mono-tech tabular-nums text-[11px] font-semibold px-1.5 py-0.5 rounded-[4px] bg-[var(--side)] border border-[var(--line)] text-[var(--text-2)]">
                {activeAttachments.length}
              </span>
            </h3>

            {detailCanWrite && (
              <div className="flex flex-wrap items-center gap-2">
                <label className="h-7 px-2.5 rounded-[6px] border border-[var(--line-2)] bg-[var(--surface)] text-[var(--text)] text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer hover:bg-[var(--hover)]">
                  <Upload className="w-3.5 h-3.5 text-[var(--text-2)]" aria-hidden="true" />
                  <span>С компьютера (до {MAX_UPLOAD_LABEL})</span>
                  <input
                    type="file"
                    multiple
                    className="hidden"
                    onChange={(e) => {
                      const list = Array.from(e.target.files ?? []);
                      e.target.value = '';
                      const validFiles: File[] = [];
                      const oversizedFiles: File[] = [];
                      for (const f of list) {
                        if (isFileTooLarge(f.size)) {
                          oversizedFiles.push(f);
                        } else {
                          validFiles.push(f);
                        }
                      }
                      if (oversizedFiles.length > 0) {
                        const first = oversizedFiles[0];
                        setDetailOversizedNotice({ fileName: first.name, sizeBytes: first.size });
                        setDetailCloudModalOpen(true);
                      }
                      if (validFiles.length === 0) return;

                      setDetailUploadError(null);
                      setDetailUploadingCount((c) => c + validFiles.length);
                      const targetProjectId = req.projectId;
                      const targetRequestId = req.id;

                      void (async () => {
                        for (const f of validFiles) {
                          try {
                            const uploaded = await uploadAttachmentFile(targetProjectId, f, {
                              folder: '05_requests_kp',
                              requestId: targetRequestId,
                            });
                            const ref: RequestAttachmentRef = {
                              id: `up-${uploaded.fileId}`,
                              fileId: uploaded.fileId,
                              storageKey: uploaded.storageKey,
                              name: uploaded.name || f.name,
                              mime: uploaded.mime || f.type || 'application/octet-stream',
                              sizeBytes: uploaded.sizeBytes || f.size,
                              source: 'upload',
                              storageKind: 'file',
                              folder: '05_requests_kp',
                            };
                            setDraftRequest((prev) => {
                              const base = prev && prev.id === targetRequestId ? prev : req;
                              const currentAtts = base.attachments ?? [];
                              if (currentAtts.some((x) => x.id === ref.id)) return base;
                              return { ...base, attachments: [...currentAtts, ref] };
                            });
                          } catch (err) {
                            setDetailUploadError(
                              err instanceof Error
                                ? err.message
                                : `Не удалось загрузить файл «${f.name}».`,
                            );
                          } finally {
                            setDetailUploadingCount((c) => Math.max(0, c - 1));
                          }
                        }
                      })();
                    }}
                  />
                </label>
                <button
                  type="button"
                  onClick={() => setDetailDiskPickerOpen((v) => !v)}
                  className="h-7 px-2.5 rounded-[6px] border border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-text)] text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer hover:bg-[var(--sel)]"
                >
                  <FolderOpen className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>С диска проекта</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setDetailOversizedNotice(null);
                    setDetailCloudModalOpen(true);
                  }}
                  className="h-7 px-2.5 rounded-[6px] border border-[var(--line-2)] bg-[var(--surface)] text-[var(--text)] text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer hover:bg-[var(--hover)]"
                >
                  <Cloud className="w-3.5 h-3.5 text-[var(--sky-text)]" aria-hidden="true" />
                  <span>Прикрепить ссылку</span>
                </button>
              </div>
            )}
          </div>

          {detailUploadingCount > 0 && (
            <div className="font-mono-tech text-[11px] tabular-nums px-2.5 py-1.5 rounded-[6px] border border-[var(--line)] bg-[var(--amber-soft)] text-[var(--amber-text)]">
              Загрузка файлов на сервер ({detailUploadingCount})...
            </div>
          )}

          {detailUploadError && (
            <div
              role="alert"
              className="px-2.5 py-1.5 rounded-[6px] border border-[var(--line-2)] bg-[var(--rose-soft)] text-[12px] text-[var(--rose-text)]"
            >
              {detailUploadError}
            </div>
          )}

          {detailCanWrite && detailDiskPickerOpen && (
            <div className="p-2.5 rounded-[6px] border border-[var(--line)] bg-[var(--side)] space-y-1.5">
              <div className="text-[12px] font-medium text-[var(--text-2)]">
                Выберите файлы с виртуального диска проекта:
              </div>
              {activeProjectFiles.length === 0 ? (
                <div className="text-[12px] text-[var(--text-3)]">
                  На диске проекта пока нет файлов.
                </div>
              ) : (
                activeProjectFiles.map((pf) => {
                  const pfIsCloud = isExternalLinkRecord(pf);
                  const pfMeta = pfIsCloud ? getCloudProviderMeta(pf.externalProvider) : null;
                  return (
                    <button
                      key={pf.id}
                      type="button"
                      onClick={() => addAttachments([toRequestAttachmentFromDisk(pf)])}
                      className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-[6px] bg-[var(--surface)] border border-[var(--line)] text-[12px] hover:bg-[var(--hover)] cursor-pointer"
                    >
                      <span className="inline-flex items-center gap-2 min-w-0 truncate text-[var(--text)]">
                        {renderAttachmentIcon(pf.name, pf.mime, pfIsCloud)}
                        <span className="truncate">{pf.name}</span>
                        {pfMeta && (
                          <span
                            className={`px-1.5 py-0.5 rounded-[4px] text-[10.5px] font-medium shrink-0 ${getProviderBadgeClasses(pfMeta.badgeTone)}`}
                          >
                            {pfMeta.shortLabel} ↗
                          </span>
                        )}
                        {pf.declaredSizeLabel && (
                          <span className="font-mono-tech text-[11px] tabular-nums text-[var(--text-3)] shrink-0">
                            {pf.declaredSizeLabel}
                          </span>
                        )}
                      </span>
                      <span className="text-[var(--accent-text)] font-medium font-mono-tech tabular-nums shrink-0 ml-2">
                        + Прикрепить (ред. {pf.currentRevision})
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          )}

          {activeAttachments.length === 0 ? (
            <p className="text-[12px] text-[var(--text-3)]">
              Файлы не прикреплены. Вы можете приложить ХОВС, ТЗ или PDF-планы с компьютера (до {MAX_UPLOAD_LABEL}), с диска проекта или по ссылке из облака.
            </p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {activeAttachments.map((att) => {
                const isCloud = att.source === 'external_link' || isExternalLinkRecord(att);
                if (isCloud) {
                  const providerMeta = getCloudProviderMeta(att.externalProvider);
                  const urlCopied = copiedKey === `url:${att.id}`;
                  const noteCopied = copiedKey === `note:${att.id}`;
                  return (
                    <div
                      key={att.id}
                      className="w-full flex flex-col gap-1.5 px-2.5 py-2 rounded-[6px] border border-[var(--line)] bg-[var(--side)] text-[12px]"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2 min-w-0 flex-1">
                          <Cloud className="w-3.5 h-3.5 text-[var(--sky-text)] shrink-0" aria-hidden="true" />
                          <button
                            type="button"
                            onClick={() =>
                              openCloudLinkSafely(
                                att.externalUrl,
                                att.externalProvider,
                                att.name,
                                setConfirmTarget,
                              )
                            }
                            title={att.externalUrl}
                            className="font-medium text-[var(--text)] hover:text-[var(--accent-text)] hover:underline truncate max-w-[240px] text-left cursor-pointer"
                          >
                            {att.name}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              openCloudLinkSafely(
                                att.externalUrl,
                                att.externalProvider,
                                att.name,
                                setConfirmTarget,
                              )
                            }
                            className={`h-5 px-1.5 rounded-[4px] text-[10.5px] font-medium inline-flex items-center whitespace-nowrap cursor-pointer hover:brightness-95 transition-all ${getProviderBadgeClasses(providerMeta.badgeTone)}`}
                          >
                            {providerMeta.shortLabel} ↗
                          </button>
                          {att.declaredSizeLabel && (
                            <span className="font-mono-tech text-[11px] tabular-nums text-[var(--text-2)] whitespace-nowrap">
                              {att.declaredSizeLabel}
                            </span>
                          )}
                          {att.linkStatus === 'access_issue' && (
                            <span className="h-5 px-1.5 rounded-[4px] bg-[var(--amber-soft)] text-[var(--amber-text)] text-[10.5px] font-medium inline-flex items-center whitespace-nowrap">
                              Нет доступа
                            </span>
                          )}
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          {att.externalUrl && (
                            <button
                              type="button"
                              onClick={() => handleCopyText(`url:${att.id}`, att.externalUrl)}
                              className="h-6 px-2 rounded-[4px] border border-[var(--line)] bg-[var(--surface)] hover:bg-[var(--hover)] text-[11px] font-medium text-[var(--text-2)] hover:text-[var(--text)] inline-flex items-center gap-1 transition-colors cursor-pointer"
                            >
                              {urlCopied ? (
                                <Check className="w-3 h-3 text-[var(--green-text)]" aria-hidden="true" />
                              ) : (
                                <Copy className="w-3 h-3" aria-hidden="true" />
                              )}
                              <span>{urlCopied ? 'Скопировано' : 'Копировать ссылку'}</span>
                            </button>
                          )}
                          {detailCanWrite && (
                            <button
                              type="button"
                              onClick={() => removeAttachment(att.id)}
                              className="text-[var(--rose-text)] hover:underline text-[11px] font-medium shrink-0 cursor-pointer"
                            >
                              Убрать
                            </button>
                          )}
                        </div>
                      </div>

                      {att.accessNote && (
                        <div className="flex flex-wrap items-center justify-between gap-2 pl-5 pt-1 border-t border-[var(--line)]/60 text-[11.5px] text-[var(--text-2)]">
                          <span className="inline-flex items-center gap-1.5 min-w-0">
                            <Lock className="w-3 h-3 text-[var(--text-3)] shrink-0" aria-hidden="true" />
                            <span className="truncate">Доступ / пароль: {att.accessNote}</span>
                          </span>
                          <button
                            type="button"
                            onClick={() => handleCopyText(`note:${att.id}`, att.accessNote)}
                            className="h-5 px-1.5 rounded-[4px] border border-[var(--line)] bg-[var(--surface)] hover:bg-[var(--hover)] text-[10.5px] font-medium text-[var(--text-2)] hover:text-[var(--text)] inline-flex items-center gap-1 shrink-0 cursor-pointer"
                          >
                            {noteCopied ? (
                              <Check className="w-2.5 h-2.5 text-[var(--green-text)]" aria-hidden="true" />
                            ) : (
                              <Copy className="w-2.5 h-2.5" aria-hidden="true" />
                            )}
                            <span>{noteCopied ? 'Скопировано' : 'Копировать пароль'}</span>
                          </button>
                        </div>
                      )}
                    </div>
                  );
                }

                const serverFileId =
                  att.fileId ||
                  (att.storageKey && !att.storageKey.startsWith('disk/') ? att.storageKey : undefined);
                const downloadHref = serverFileId
                  ? getAttachmentDownloadUrl(req.projectId, serverFileId)
                  : null;

                return (
                  <div
                    key={att.id}
                    className="h-8 px-2.5 rounded-[6px] border border-[var(--line)] bg-[var(--side)] inline-flex items-center gap-2 text-[12px] max-w-full"
                  >
                    {renderAttachmentIcon(att.name, att.mime)}
                    {downloadHref ? (
                      <a
                        href={downloadHref}
                        download={att.name}
                        target="_blank"
                        rel="noopener noreferrer"
                        title={`Скачать ${att.name}`}
                        className="font-medium text-[var(--text)] hover:text-[var(--accent-text)] hover:underline truncate max-w-[200px]"
                      >
                        {att.name}
                      </a>
                    ) : (
                      <span className="font-medium text-[var(--text)] truncate max-w-[200px]">
                        {att.name}
                      </span>
                    )}
                    {att.sizeBytes > 0 && (
                      <span className="font-mono-tech text-[11px] tabular-nums text-[var(--text-3)] shrink-0">
                        {formatFileSizeRu(att.sizeBytes)}
                      </span>
                    )}
                    <span className="font-mono-tech text-[11px] tabular-nums text-[var(--text-2)] shrink-0">
                      {att.source === 'project_disk' ? `ред. ${att.revision ?? 1}` : 'ПК'}
                    </span>
                    {downloadHref && (
                      <a
                        href={downloadHref}
                        download={att.name}
                        target="_blank"
                        rel="noopener noreferrer"
                        title={`Скачать ${att.name}`}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--accent-text)] hover:underline shrink-0"
                      >
                        <Download className="w-3 h-3" aria-hidden="true" />
                        <span>Скачать</span>
                      </a>
                    )}
                    {detailCanWrite && (
                      <button
                        type="button"
                        onClick={() => removeAttachment(att.id)}
                        className="text-[var(--rose-text)] hover:underline text-[11px] font-medium shrink-0 cursor-pointer"
                      >
                        Убрать
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Комментарий для инженера ВЕЗА */}
        <div>
          <label htmlFor="req-note" className="block text-[12px] font-medium text-[var(--text-2)] mb-1">
            Комментарий для инженера ВЕЗА
          </label>
          <textarea
            id="req-note"
            rows={2}
            disabled={!detailCanWrite}
            value={req.engineerNote}
            onChange={(e) => updateField('engineerNote', e.target.value)}
            placeholder="Например: условия монтажа, ограничения венткамеры, что уточняется..."
            className="w-full p-2.5 text-[13px] bg-[var(--surface)] border border-[var(--line-2)] rounded-[6px] text-[var(--text)] placeholder:text-[var(--text-3)] focus:outline-none focus:border-[var(--accent)] disabled:opacity-65"
          />
        </div>

        {/* История редакций */}
        {req.revisions && req.revisions.length > 0 && (
          <article
            data-testid="request-revisions-diff"
            className="p-3.5 rounded-[8px] bg-[var(--surface)] border border-[var(--line)] space-y-2 text-[12px]"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[13px] font-semibold text-[var(--text)]">
                История редакций и дополнений
              </span>
              <span className="font-mono-tech tabular-nums text-[12px] text-[var(--text-2)]">
                Редакций: {req.revisions.length}
              </span>
            </div>
            <div className="space-y-2">
              {req.revisions.slice(0, 3).map((rev) => (
                <div
                  key={rev.revision}
                  className="p-2.5 rounded-[6px] bg-[var(--side)] border border-[var(--line)]"
                >
                  <div className="flex items-center justify-between gap-2 text-[12px]">
                    <span className="font-mono-tech tabular-nums font-medium text-[var(--text)]">
                      ред. {rev.revision} · {rev.summary}
                    </span>
                    <span className="font-mono-tech tabular-nums text-[11px] text-[var(--text-3)]">
                      {formatDateTimeRu(rev.savedAt)}
                    </span>
                  </div>
                  <ul className="mt-1.5 list-disc pl-4 text-[12px] text-[var(--text-2)] space-y-0.5">
                    {rev.changes.map((c, idx) => (
                      <li key={idx}>{c}</li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </article>
        )}

        {/* Панель действий */}
        <div className="pt-3 border-t border-[var(--line)] flex flex-wrap items-center justify-between gap-2">
          {detailCanWrite ? (
            <div className="flex flex-wrap items-center gap-2">
              {isDraft ? (
                <>
                  <button
                    type="button"
                    data-testid="req-submit-prelim-btn"
                    onClick={handleSubmitPreliminary}
                    className="h-8 px-3 rounded-[6px] border border-[var(--accent)] bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-on)] text-[12px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                  >
                    <Send className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Отправить с любыми данными (предв.)</span>
                  </button>

                  {onSplitPartialRequest &&
                    req.items.length > 1 &&
                    selectedItemIds.length > 0 && (
                      <button
                        type="button"
                        data-testid="req-submit-partial-btn"
                        onClick={() => void handlePartialSubmit()}
                        className="h-8 px-3 rounded-[6px] border border-[var(--sky)]/35 bg-[var(--sky-soft)] text-[var(--sky-text)] text-[12px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                      >
                        <Send className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Отправить выбранные ({selectedItemIds.length})</span>
                      </button>
                    )}

                  <button
                    type="button"
                    data-testid="req-submit-exact-btn"
                    onClick={handleSubmitExact}
                    className={`h-8 px-3 rounded-[6px] border text-[12px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                      completeness.canSubmitExact
                        ? 'bg-[var(--green-soft)] text-[var(--green-text)] border-[var(--green)]/40 hover:bg-[var(--sel)]'
                        : 'bg-[var(--surface)] hover:bg-[var(--hover)] text-[var(--text)] border-[var(--line-2)]'
                    }`}
                  >
                    <Check className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Окончательный подбор / КП</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleSaveAsDraft}
                    className="h-8 px-3 rounded-[6px] border border-[var(--line-2)] bg-[var(--surface)] hover:bg-[var(--hover)] text-[var(--text)] text-[12px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                  >
                    <FilePenLine className="w-3.5 h-3.5 text-[var(--text-2)]" aria-hidden="true" />
                    <span>Сохранить черновик</span>
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  data-testid="req-supplement-revision-btn"
                  onClick={handleSubmitSupplementRevision}
                  className="h-8 px-3 rounded-[6px] border border-[var(--accent)] bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-on)] text-[12px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Дополнить редакцией (ред. {(req.revision ?? 1) + 1})</span>
                </button>
              )}
            </div>
          ) : (
            <span className="text-[12px] text-[var(--text-3)]">
              {canWriteBase
                ? 'Заявка завершена, править её уже нельзя.'
                : 'Изменение заявки недоступно для вашей роли.'}
            </span>
          )}
        </div>
      </div>
    );
  };

  const detailModals = (
    <>
      <CloudLinkModal
        open={detailCloudModalOpen}
        mode="create"
        oversizedNotice={detailOversizedNotice}
        onClose={() => {
          setDetailCloudModalOpen(false);
          setDetailOversizedNotice(null);
        }}
        onSubmit={handleDetailCloudLinkSubmit}
      />
      <ExternalLinkConfirmModal
        target={confirmTarget}
        onClose={() => setConfirmTarget(null)}
      />
    </>
  );

  // Компактный режим с выбранной заявкой: показываем карточку во всю ширину
  if (compact && explicitActiveRequest && activeRequest) {
    return (
      <div className="flex flex-col bg-[var(--surface)] border border-[var(--line)] rounded-[8px] overflow-hidden">
        {renderDetailPane(activeRequest)}
        {detailModals}
      </div>
    );
  }

  // СОСТОЯНИЕ 1: Шапка (44px) + Полоса фильтров без скроллбара + Split (список слева / карточка справа)
  return (
    <div className="flex flex-col h-full min-h-0 bg-[var(--surface)] border border-[var(--line)] rounded-[8px] overflow-hidden">
      {/* Шапка раздела (44px, Stitch v2 _7) */}
      <div className="min-h-[44px] px-4 py-2 border-b border-[var(--line)] bg-[var(--surface)] flex flex-wrap items-center justify-between gap-3 flex-none">
        <div className="flex flex-wrap items-center gap-2.5 min-w-0">
          <h1 className="text-[15px] font-semibold leading-[20px] text-[var(--text)] truncate">
            Заявки на подбор и КП
            {activeFilterProject
              ? ` · ${activeFilterProject.shortName || activeFilterProject.name}`
              : ''}
          </h1>
          <span className="px-2 h-5 rounded-[4px] bg-[var(--side)] border border-[var(--line)] font-mono-tech text-[11px] font-semibold tabular-nums text-[var(--text-2)] inline-flex items-center whitespace-nowrap">
            {pluralRu(projectRequests.length, 'заявка', 'заявки', 'заявок')}
          </span>
          {needsYou > 0 && (
            <span className="h-5 px-2 rounded-[4px] bg-[var(--amber-soft)] text-[var(--amber-text)] text-[12px] font-medium inline-flex items-center whitespace-nowrap">
              Ход за вами: <span className="font-mono-tech tabular-nums ml-1">{needsYou}</span>
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-full sm:w-56 min-w-[160px]">
            <Search
              className="w-3.5 h-3.5 text-[var(--text-3)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Поиск по #З-, системе, файлу..."
              aria-label="Поиск заявок и черновиков"
              className="w-full h-8 pl-8 pr-2.5 text-[12px] bg-[var(--surface)] border border-[var(--line-2)] rounded-[6px] text-[var(--text)] placeholder:text-[var(--text-3)] focus:outline-none focus:border-[var(--accent)]"
            />
          </div>

          {canWrite && (
            <button
              type="button"
              data-testid="new-request-btn"
              onClick={handleOpenComposer}
              className="h-8 px-3 rounded-[6px] bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-on)] text-[13px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
              <span>Новая заявка</span>
            </button>
          )}
        </div>
      </div>

      {/* Полоса фильтров по статусам (без скроллбара и сжатия, Stitch v2 _7) */}
      <div
        role="tablist"
        aria-label="Фильтр заявок по статусу"
        className="px-4 py-2 border-b border-[var(--line)] bg-[var(--side)] flex items-center gap-1.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden flex-none"
      >
        {GROUPS.map((tab) => {
          const count = tab.id === 'all' ? projectRequests.length : groupCounts[tab.id] ?? 0;
          const isActive = statusFilter === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={(e) => {
                setStatusFilter(tab.id);
                e.currentTarget.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
              }}
              className={`shrink-0 whitespace-nowrap h-7 px-3 rounded-[6px] text-[12px] font-medium transition-colors inline-flex items-center gap-1.5 cursor-pointer ${
                isActive
                  ? 'bg-[var(--surface)] border border-[var(--line)] text-[var(--text)]'
                  : 'border border-transparent text-[var(--text-2)] hover:bg-[var(--hover)] hover:text-[var(--text)]'
              }`}
            >
              <span>{tab.label}</span>
              <span className="font-mono-tech tabular-nums text-[11px] text-[var(--text-3)]">
                ({count})
              </span>
            </button>
          );
        })}

        {projectFilterId && onClearProjectFilter && (
          <button
            type="button"
            onClick={onClearProjectFilter}
            className="ml-auto shrink-0 whitespace-nowrap h-7 px-2.5 rounded-[6px] border border-[var(--accent)]/40 bg-[var(--accent-soft)] text-[var(--accent-text)] text-[12px] font-medium hover:underline cursor-pointer"
          >
            Показать все проекты
          </button>
        )}
      </div>

      {/* Split: слева список заявок, справа карточка заявки */}
      <div
        className={`flex-1 min-h-0 grid grid-cols-1 ${
          compact ? '' : 'lg:grid-cols-12'
        }`}
      >
        {/* Левая панель: список заявок */}
        <div
          className={`${
            compact ? '' : 'lg:col-span-5 lg:border-r'
          } border-b lg:border-b-0 border-[var(--line)] divide-y divide-[var(--line)] overflow-y-auto bg-[var(--surface)]`}
        >
          {filteredRequests.length === 0 ? (
            <div className="p-8 text-center space-y-2.5">
              <p className="text-[13px] font-semibold text-[var(--text)]">
                Заявок по выбранному фильтру нет
              </p>
              <p className="text-[12px] text-[var(--text-2)]">
                Создайте заявку из систем проекта, прикрепите файлы ХОВС / ТЗ или задайте параметры вручную.
              </p>
              {canWrite && (
                <button
                  type="button"
                  onClick={handleOpenComposer}
                  className="mt-1 h-8 px-3 rounded-[6px] bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-on)] text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Новая заявка</span>
                </button>
              )}
            </div>
          ) : (
            filteredRequests.map((req) => {
              const coreStatus = resolveCoreStatus(req as ExtendedSelectionRequest);
              const statusBadge = getStatusBadgeClasses(coreStatus);
              const due =
                coreStatus === 'submitted' || coreStatus === 'accepted' || coreStatus === 'returned'
                  ? formatDeadlineInZone(req.dueAt)
                  : null;
              const reqAttachments = req.attachments ?? [];
              const fileBased = isFileBasedRequest(req);
              const isSelected = activeRequest?.id === req.id;

              return (
                <button
                  key={req.id}
                  type="button"
                  onClick={() => onSelectRequest(req.id)}
                  className={`w-full text-left px-4 py-3 flex flex-col gap-1 transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-[var(--sel)]'
                      : 'hover:bg-[var(--hover)]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="font-mono-tech text-[13px] font-medium tabular-nums text-[var(--text)]">
                        {formatRequestCode(req.code)}
                      </span>
                      {(req.revision ?? 1) > 1 && (
                        <span className="font-mono-tech text-[10px] font-semibold tabular-nums px-1.5 py-0.5 rounded-[4px] bg-[var(--side)] border border-[var(--line)] text-[var(--text-2)]">
                          ред. {req.revision}
                        </span>
                      )}
                    </div>
                    <span
                      className={`h-5 px-2 rounded-[4px] inline-flex items-center text-[12px] font-medium whitespace-nowrap shrink-0 ${statusBadge.pill}`}
                    >
                      {REQUEST_EXTERNAL_LABELS[coreStatus]}
                    </span>
                  </div>

                  <div className="text-[13px] font-semibold text-[var(--text)] leading-[20px] truncate">
                    {req.title || 'Без названия'}
                  </div>

                  <div className="flex items-center justify-between gap-2 text-[12px] text-[var(--text-2)]">
                    <span className="truncate">
                      {fileBased
                        ? `По файлам · ${pluralRu(reqAttachments.length, 'файл', 'файла', 'файлов')}`
                        : `${pluralRu(req.items.length, 'система', 'системы', 'систем')} · ${pluralRu(reqAttachments.length, 'файл', 'файла', 'файлов')}`}
                    </span>
                    <span className="inline-flex items-center gap-1 font-mono-tech text-[11px] tabular-nums text-[var(--text-3)] shrink-0">
                      <Clock className="w-3 h-3" aria-hidden="true" />
                      {due ? `SLA ${due}` : formatRelativeTimeRu(req.updatedAt)}
                    </span>
                  </div>
                </button>
              );
            })
          )}
        </div>

        {/* Правая панель: карточка выбранной заявки (в split-режиме) */}
        {!compact && (
          <div className="lg:col-span-7 flex flex-col min-h-0 bg-[var(--surface)]">
            {activeRequest ? (
              renderDetailPane(activeRequest)
            ) : (
              <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-2">
                <p className="text-[13px] font-semibold text-[var(--text)]">
                  Выберите заявку из списка слева
                </p>
                <p className="text-[12px] text-[var(--text-2)] max-w-sm">
                  Здесь отображаются SLA-статус, таблица позиций оборудования, вложения с виртуального диска и действия по заявке.
                </p>
              </div>
            )}
          </div>
        )}
      </div>
      {detailModals}
    </div>
  );
};
