import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Cloud,
  Copy,
  Download,
  ExternalLink,
  File,
  FileSpreadsheet,
  FileText,
  Folder,
  FolderOpen,
  History,
  Link2,
  Lock,
  Paperclip,
  Plus,
  RefreshCw,
  Search,
  Send,
  Upload,
} from 'lucide-react';
import type {
  HvacProject,
  ProjectFileCategory,
  ProjectFileFolder,
  ProjectFileRecord,
} from '../../types/hvac';
import {
  filterProjectFiles,
  formatFileSizeRu,
  getCloudProviderMeta,
  isExternalLinkRecord,
  isFileTooLarge,
  MAX_UPLOAD_LABEL,
  PROJECT_DISK_FOLDERS,
} from '../../utils/projectFiles';
import {
  CloudLinkModal,
  ExternalLinkConfirmModal,
  openCloudLinkSafely,
  type CloudLinkDraft,
  type ExternalLinkConfirmTarget,
  type OversizedFileNotice,
} from '../CloudLinkModal';

export interface FilesSectionProps {
  activeProject: HvacProject | null;
  projects: HvacProject[];
  files: ProjectFileRecord[];
  initialScope?: 'project' | 'all';
  onUploadFile: (file: File, folder: ProjectFileFolder, projectId: string | null) => void;
  onDownloadRevision: (file: ProjectFileRecord, revision: number) => void;
  onAttachToNewRequest?: (file: ProjectFileRecord) => void;
  onSendToChat?: (file: ProjectFileRecord) => void;
  onAddExternalLink?: (
    draft: CloudLinkDraft,
    folder: ProjectFileFolder,
    projectId: string | null,
  ) => void;
  onUpdateExternalLink?: (fileId: string, draft: CloudLinkDraft) => void;
  onToggleExternalLinkStatus?: (fileId: string) => void;
}

type CloudModalState =
  | {
      open: true;
      mode: 'create';
      folder: ProjectFileFolder;
      projectId: string | null;
      oversizedNotice: OversizedFileNotice | null;
    }
  | {
      open: true;
      mode: 'revision';
      file: ProjectFileRecord;
      oversizedNotice?: OversizedFileNotice | null;
    }
  | { open: false };

const CATEGORIES: { id: ProjectFileCategory | 'all'; label: string }[] = [
  { id: 'all', label: 'Все' },
  { id: 'hovs', label: 'ХОВС' },
  { id: 'spec', label: 'Спецификации' },
  { id: 'calc', label: 'Расчёты' },
  { id: 'blank', label: 'Бланки' },
  { id: 'kp', label: 'КП' },
  { id: 'drawing', label: 'Чертежи' },
];

function formatDateRu(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}.${mm}.${yyyy}`;
}

function pluralFiles(count: number): string {
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 === 1 && mod100 !== 11) return `${count} файл`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${count} файла`;
  return `${count} файлов`;
}

function getFileSourceLabel(file: ProjectFileRecord): { label: string; tone: 'default' | 'sky' | 'accent' } {
  if (file.requestCode) {
    const code = file.requestCode.startsWith('#') ? file.requestCode : `#${file.requestCode}`;
    return { label: `Из заявки ${code}`, tone: 'sky' };
  }
  if (file.folder === '06_chat_attachments') {
    return { label: 'Из чата проекта', tone: 'default' };
  }
  if (file.systemTags && file.systemTags.length > 0) {
    return { label: `Системы: ${file.systemTags.join(', ')}`, tone: 'accent' };
  }
  return { label: 'Загружен вручную', tone: 'default' };
}

function getProviderBadgeClass(tone: 'sky' | 'accent' | 'amber' | 'neutral'): string {
  switch (tone) {
    case 'sky':
      return 'bg-[var(--sky-soft)] text-[var(--sky-text)] border-[var(--sky-border,var(--line))]';
    case 'amber':
      return 'bg-[var(--amber-soft)] text-[var(--amber-text)] border-[var(--amber-border,var(--line))]';
    case 'accent':
      return 'bg-[var(--accent-soft)] text-[var(--accent-text)] border-[var(--accent)]/30';
    default:
      return 'bg-[var(--side)] text-[var(--text-2)] border-[var(--line-2)]';
  }
}

function renderFileIcon(file: ProjectFileRecord) {
  if (isExternalLinkRecord(file)) {
    return (
      <Cloud
        className={`w-4 h-4 shrink-0 ${
          file.linkStatus === 'access_issue'
            ? 'text-[var(--amber-text)]'
            : 'text-[var(--sky-text)]'
        }`}
        aria-hidden="true"
      />
    );
  }
  const lower = file.name.toLowerCase();
  if (
    lower.endsWith('.xlsx') ||
    lower.endsWith('.xls') ||
    lower.endsWith('.csv') ||
    file.mime.includes('spreadsheet')
  ) {
    return <FileSpreadsheet className="w-4 h-4 text-[var(--accent-text)] shrink-0" aria-hidden="true" />;
  }
  if (lower.endsWith('.pdf') || file.mime.includes('pdf')) {
    return <FileText className="w-4 h-4 text-[var(--sky-text)] shrink-0" aria-hidden="true" />;
  }
  return <File className="w-4 h-4 text-[var(--text-2)] shrink-0" aria-hidden="true" />;
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fallback below
  }
  try {
    const el = document.createElement('textarea');
    el.value = text;
    el.setAttribute('readonly', '');
    el.style.position = 'fixed';
    el.style.opacity = '0';
    document.body.appendChild(el);
    el.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(el);
    return ok;
  } catch {
    return false;
  }
}

export const FilesSection: React.FC<FilesSectionProps> = ({
  activeProject,
  projects,
  files,
  initialScope = 'project',
  onUploadFile,
  onDownloadRevision,
  onAttachToNewRequest,
  onSendToChat,
  onAddExternalLink,
  onUpdateExternalLink,
  onToggleExternalLinkStatus,
}) => {
  const [scope, setScope] = useState<'project' | 'all'>(initialScope);
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(activeProject?.id ?? null);

  useEffect(() => {
    setSelectedProjectId(activeProject?.id ?? null);
  }, [activeProject?.id]);
  const [folder, setFolder] = useState<ProjectFileFolder | 'all'>('all');
  const [category, setCategory] = useState<ProjectFileCategory | 'all'>('all');
  const [query, setQuery] = useState('');
  const [showAllRevisions, setShowAllRevisions] = useState(true);
  const [selectedFileId, setSelectedFileId] = useState<string | null>(null);
  const [cloudModal, setCloudModal] = useState<CloudModalState>({ open: false });
  const [confirmTarget, setConfirmTarget] = useState<ExternalLinkConfirmTarget | null>(null);
  const [copiedFeedback, setCopiedFeedback] = useState<{
    fileId: string;
    kind: 'link' | 'note';
  } | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const triggerCopy = async (fileId: string, kind: 'link' | 'note', text?: string) => {
    if (!text) return;
    const ok = await copyTextToClipboard(text);
    if (!ok) return;
    setCopiedFeedback({ fileId, kind });
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      setCopiedFeedback((prev) =>
        prev && prev.fileId === fileId && prev.kind === kind ? null : prev,
      );
    }, 2000);
  };

  const effectiveProjectId = scope === 'project' ? selectedProjectId ?? activeProject?.id ?? null : null;
  const effectiveProject = useMemo(
    () => projects.find((p) => p.id === effectiveProjectId) ?? activeProject ?? null,
    [projects, effectiveProjectId, activeProject],
  );

  const scopedFiles = useMemo(
    () =>
      files.filter((f) => (scope === 'all' ? true : f.projectId === effectiveProjectId)),
    [files, scope, effectiveProjectId],
  );

  const totalScopeBytes = useMemo(
    () =>
      scopedFiles.reduce(
        (sum, f) => sum + (isExternalLinkRecord(f) ? 0 : f.revisions[0]?.sizeBytes ?? 0),
        0,
      ),
    [scopedFiles],
  );

  const visibleFiles = useMemo(
    () =>
      filterProjectFiles(files, {
        scope,
        projectId: effectiveProjectId,
        folder,
        category,
        query,
      }),
    [files, scope, effectiveProjectId, folder, category, query],
  );

  const selectedFile = useMemo(
    () => visibleFiles.find((f) => f.id === selectedFileId) ?? visibleFiles[0] ?? null,
    [visibleFiles, selectedFileId],
  );

  const activeFolderLabel = useMemo(() => {
    if (folder === 'all') return 'Все папки';
    return PROJECT_DISK_FOLDERS.find((f) => f.id === folder)?.label ?? 'Папка проекта';
  }, [folder]);

  const targetUploadFolder: ProjectFileFolder = folder === 'all' ? '01_inputs' : folder;

  const openCreateCloudModal = (
    oversizedNotice: OversizedFileNotice | null = null,
    overrideFolder?: ProjectFileFolder,
    overrideProjectId?: string | null,
  ) => {
    setCloudModal({
      open: true,
      mode: 'create',
      folder: overrideFolder ?? targetUploadFolder,
      projectId: overrideProjectId !== undefined ? overrideProjectId : effectiveProjectId,
      oversizedNotice,
    });
  };

  const openRevisionCloudModal = (
    file: ProjectFileRecord,
    oversizedNotice: OversizedFileNotice | null = null,
  ) => {
    setCloudModal({
      open: true,
      mode: 'revision',
      file,
      oversizedNotice,
    });
  };

  const handlePickedFile = (
    picked: File,
    destFolder: ProjectFileFolder,
    destProjectId: string | null,
  ) => {
    if (isFileTooLarge(picked.size)) {
      openCreateCloudModal(
        { fileName: picked.name, sizeBytes: picked.size },
        destFolder,
        destProjectId,
      );
      return;
    }
    onUploadFile(picked, destFolder, destProjectId);
  };

  const handleRevisionUpload = (record: ProjectFileRecord, picked: File) => {
    if (isFileTooLarge(picked.size)) {
      openRevisionCloudModal(record, {
        fileName: picked.name,
        sizeBytes: picked.size,
      });
      return;
    }
    let uploadFile = picked;
    try {
      if (picked.name.toLowerCase() !== record.name.toLowerCase()) {
        uploadFile = new globalThis.File([picked], record.name, {
          type: picked.type || record.mime,
        });
      }
    } catch {
      uploadFile = picked;
    }
    onUploadFile(uploadFile, record.folder, record.projectId);
  };

  const handleCloudModalSubmit = (draft: CloudLinkDraft) => {
    if (!cloudModal.open) return;
    if (cloudModal.mode === 'create') {
      onAddExternalLink?.(draft, cloudModal.folder, cloudModal.projectId);
    } else {
      onUpdateExternalLink?.(cloudModal.file.id, draft);
    }
    setCloudModal({ open: false });
  };

  const selectedIsExternal = isExternalLinkRecord(selectedFile);
  const selectedLatest = selectedFile?.revisions[0];
  const selectedExternalUrl = selectedFile?.externalUrl ?? selectedLatest?.externalUrl;
  const selectedExternalProvider =
    selectedFile?.externalProvider ?? selectedLatest?.externalProvider;
  const selectedProviderMeta = selectedIsExternal
    ? getCloudProviderMeta(selectedExternalProvider)
    : null;
  const selectedAccessNote = selectedFile?.accessNote ?? selectedLatest?.accessNote;
  const selectedSizeLabel =
    selectedFile?.declaredSizeLabel ?? selectedLatest?.declaredSizeLabel ?? 'Облако';

  return (
    <div className="flex flex-col h-full min-h-0 bg-[var(--surface)] text-[var(--text)] text-[13px] border border-[var(--line)] rounded-[8px] overflow-hidden">
      {/* Шапка раздела (44px, Stitch v2 _8) */}
      <div className="min-h-[44px] px-4 py-2 border-b border-[var(--line)] bg-[var(--surface)] flex flex-wrap items-center justify-between gap-3 flex-none">
        <div className="flex flex-wrap items-center gap-2.5 min-w-0">
          <h1 className="text-[15px] font-semibold leading-[20px] text-[var(--text)] truncate">
            {scope === 'project'
              ? `Файлы проекта${effectiveProject ? ` · ${effectiveProject.shortName || effectiveProject.name}` : ''}`
              : 'Мои файлы · Все проекты'}
          </h1>
          <span className="px-2 h-5 rounded-[4px] bg-[var(--side)] border border-[var(--line)] font-mono-tech text-[11px] font-semibold text-[var(--text-2)] inline-flex items-center tabular-nums whitespace-nowrap">
            {pluralFiles(scopedFiles.length)} · {formatFileSizeRu(totalScopeBytes)}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setScope((prev) => (prev === 'project' ? 'all' : 'project'))}
            className={`h-8 px-3 rounded-[6px] border text-[12px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer ${
              scope === 'all'
                ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-text)] font-semibold'
                : 'border-[var(--line-2)] bg-[var(--surface)] text-[var(--text)] hover:bg-[var(--hover)]'
            }`}
          >
            <Cloud className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>{scope === 'all' ? 'Файлы текущего проекта' : 'Мои файлы (все проекты)'}</span>
          </button>

          <button
            type="button"
            onClick={() => openCreateCloudModal(null)}
            className="h-8 px-3 rounded-[6px] border border-[var(--line-2)] bg-[var(--surface)] hover:bg-[var(--hover)] text-[var(--text)] text-[12px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
          >
            <Link2 className="w-3.5 h-3.5 text-[var(--sky-text)] shrink-0" aria-hidden="true" />
            <span>Прикрепить ссылку</span>
          </button>

          <label className="h-8 px-3 rounded-[6px] bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-on)] text-[13px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer">
            <Upload className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>Загрузить файл</span>
            <span className="text-[11px] font-normal opacity-80">до {MAX_UPLOAD_LABEL}</span>
            <input
              type="file"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                handlePickedFile(f, targetUploadFolder, effectiveProjectId);
                e.target.value = '';
              }}
            />
          </label>
        </div>
      </div>

      {/* Основная сетка: слева папки, по центру таблица, справа карточка ревизий */}
      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[248px_minmax(0,1fr)_300px]">
        {/* Дерево папок */}
        <aside className="bg-[var(--side)] border-b lg:border-b-0 lg:border-r border-[var(--line)] p-3 overflow-y-auto flex flex-col gap-1">
          <div className="px-2 py-1 text-[11px] font-semibold text-[var(--text-2)]">
            {scope === 'project' ? 'Папки объекта' : 'Папки виртуального диска'}
          </div>

          <button
            type="button"
            onClick={() => setFolder('all')}
            className={`w-full px-2.5 py-1.5 rounded-[6px] flex items-center justify-between gap-2 text-left transition-colors cursor-pointer ${
              folder === 'all'
                ? 'bg-[var(--sel)] text-[var(--text)] font-semibold'
                : 'text-[var(--text-2)] hover:bg-[var(--hover)] font-medium'
            }`}
          >
            <span className="flex items-center gap-2 min-w-0 truncate text-[13px]">
              {folder === 'all' ? (
                <FolderOpen className="w-4 h-4 text-[var(--accent-text)] shrink-0" aria-hidden="true" />
              ) : (
                <Folder className="w-4 h-4 shrink-0" aria-hidden="true" />
              )}
              <span className="truncate">Все папки</span>
            </span>
            <span className="font-mono-tech text-[11px] font-semibold tabular-nums shrink-0">
              {scopedFiles.length}
            </span>
          </button>

          {PROJECT_DISK_FOLDERS.map((f) => {
            const count = scopedFiles.filter((x) => x.folder === f.id).length;
            const isActive = folder === f.id;
            return (
              <button
                key={f.id}
                type="button"
                onClick={() => setFolder(f.id)}
                className={`w-full px-2.5 py-1.5 rounded-[6px] flex items-center justify-between gap-2 text-left transition-colors cursor-pointer ${
                  isActive
                    ? 'bg-[var(--sel)] text-[var(--text)] font-semibold'
                    : 'text-[var(--text-2)] hover:bg-[var(--hover)] font-medium'
                }`}
              >
                <span className="flex items-center gap-2 min-w-0 truncate text-[13px]">
                  {isActive ? (
                    <FolderOpen className="w-4 h-4 text-[var(--accent-text)] shrink-0" aria-hidden="true" />
                  ) : (
                    <Folder className="w-4 h-4 shrink-0" aria-hidden="true" />
                  )}
                  <span className="truncate">{f.label}</span>
                </span>
                <span
                  className={`font-mono-tech text-[11px] font-semibold tabular-nums shrink-0 ${
                    isActive ? 'text-[var(--text)]' : 'text-[var(--text-3)]'
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}

          {scope === 'all' && projects.length > 0 && (
            <div className="pt-3 mt-2 border-t border-[var(--line)] flex flex-col gap-1">
              <div className="px-2 py-1 text-[11px] font-semibold text-[var(--text-2)]">
                Мои проекты
              </div>
              {projects.map((p) => {
                const pCount = files.filter((x) => x.projectId === p.id).length;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      setSelectedProjectId(p.id);
                      setScope('project');
                    }}
                    className="w-full px-2.5 py-1.5 rounded-[6px] flex items-center justify-between gap-2 text-left text-[12px] text-[var(--text-2)] hover:bg-[var(--hover)] hover:text-[var(--text)] transition-colors cursor-pointer"
                  >
                    <span className="truncate">{p.shortName || p.name}</span>
                    <span className="font-mono-tech text-[11px] tabular-nums text-[var(--text-3)] shrink-0">
                      {pCount}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </aside>

        {/* Таблица файлов */}
        <section className="min-w-0 p-4 flex flex-col gap-3 overflow-y-auto bg-[var(--surface)]">
          {/* Заголовок папки, поиск и фильтры категорий */}
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-2 min-w-0">
              <h2 className="text-[13px] font-semibold text-[var(--text)] truncate">
                {activeFolderLabel}
              </h2>
              <span className="font-mono-tech text-[11px] tabular-nums text-[var(--text-3)]">
                ({visibleFiles.length})
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative w-full sm:w-60 min-w-[180px]">
                <Search
                  className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-3)] pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Поиск по имени файла, системе, #З-..."
                  aria-label="Поиск файлов"
                  className="w-full h-8 pl-8 pr-3 rounded-[6px] border border-[var(--line-2)] bg-[var(--surface)] text-[13px] text-[var(--text)] placeholder:text-[var(--text-3)] focus:outline-none focus:border-[var(--accent)]"
                />
              </div>

              <label className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-[6px] border border-[var(--line)] bg-[var(--side)] text-[12px] text-[var(--text-2)] cursor-pointer select-none whitespace-nowrap">
                <input
                  type="checkbox"
                  checked={showAllRevisions}
                  onChange={(e) => setShowAllRevisions(e.target.checked)}
                  className="accent-[var(--accent)] cursor-pointer"
                />
                <span>История ревизий</span>
              </label>
            </div>
          </div>

          {/* Полоса фильтров по категориям */}
          <div
            role="tablist"
            aria-label="Фильтр по типу файла"
            className="flex items-center gap-1.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden pb-0.5"
          >
            {CATEGORIES.map((c) => {
              const isActive = category === c.id;
              return (
                <button
                  key={c.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => setCategory(c.id)}
                  className={`shrink-0 whitespace-nowrap h-7 px-2.5 rounded-[6px] border text-[12px] font-medium transition-colors cursor-pointer ${
                    isActive
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-text)] font-semibold'
                      : 'border-[var(--line)] bg-[var(--surface)] text-[var(--text-2)] hover:bg-[var(--hover)] hover:text-[var(--text)]'
                  }`}
                >
                  {c.label}
                </button>
              );
            })}
          </div>

          {visibleFiles.length === 0 ? (
            <div className="p-8 text-center rounded-[8px] border border-[var(--line)] bg-[var(--side)] space-y-3">
              <div className="space-y-1">
                <p className="text-[13px] font-semibold text-[var(--text)]">
                  В выбранной папке пока нет файлов
                </p>
                <p className="text-[12px] text-[var(--text-2)]">
                  Загрузите документ с компьютера (до {MAX_UPLOAD_LABEL}), прикрепите ссылку из облака или выгрузите расчёт, бланк подбора или ХОВС из проекта.
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                <label className="h-8 px-3 rounded-[6px] bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-on)] text-[12.5px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer">
                  <Upload className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>Загрузить файл</span>
                  <span className="text-[11px] font-normal opacity-80">до {MAX_UPLOAD_LABEL}</span>
                  <input
                    type="file"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (!f) return;
                      handlePickedFile(f, targetUploadFolder, effectiveProjectId);
                      e.target.value = '';
                    }}
                  />
                </label>
                <button
                  type="button"
                  onClick={() => openCreateCloudModal(null)}
                  className="h-8 px-3 rounded-[6px] border border-[var(--line-2)] bg-[var(--surface)] hover:bg-[var(--hover)] text-[var(--text)] text-[12.5px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer"
                >
                  <Link2 className="w-3.5 h-3.5 text-[var(--sky-text)] shrink-0" aria-hidden="true" />
                  <span>Прикрепить ссылку</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="border border-[var(--line)] rounded-[8px] overflow-x-auto bg-[var(--surface)]">
              <table className="w-full border-collapse text-left">
                <thead className="bg-[var(--side)] border-b border-[var(--line)]">
                  <tr>
                    <th className="px-3 py-2 text-[12px] font-medium text-[var(--text-2)] whitespace-nowrap">
                      Файл
                    </th>
                    <th className="px-3 py-2 text-[12px] font-medium text-[var(--text-2)] whitespace-nowrap">
                      Ревизия
                    </th>
                    <th className="px-3 py-2 text-[12px] font-medium text-[var(--text-2)] whitespace-nowrap">
                      Источник
                    </th>
                    <th className="px-3 py-2 text-[12px] font-medium text-[var(--text-2)] text-right whitespace-nowrap">
                      Размер
                    </th>
                    <th className="px-3 py-2 text-[12px] font-medium text-[var(--text-2)] text-right whitespace-nowrap">
                      Обновлён
                    </th>
                    <th className="px-3 py-2 text-[12px] font-medium text-[var(--text-2)] text-right whitespace-nowrap">
                      Действия
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--line)]">
                  {visibleFiles.map((f) => {
                    const latest = f.revisions[0];
                    const isSel = selectedFile?.id === f.id;
                    const isExternal = isExternalLinkRecord(f);
                    const providerMeta = isExternal
                      ? getCloudProviderMeta(f.externalProvider ?? latest?.externalProvider)
                      : null;
                    const externalUrl = f.externalUrl ?? latest?.externalUrl;
                    const externalProvider = f.externalProvider ?? latest?.externalProvider;
                    const hasAccessIssue = isExternal && f.linkStatus === 'access_issue';
                    const src = getFileSourceLabel(f);
                    const projectTag =
                      scope === 'all' && f.projectId
                        ? projects.find((p) => p.id === f.projectId)?.shortName ||
                          projects.find((p) => p.id === f.projectId)?.name
                        : null;

                    return (
                      <tr
                        key={f.id}
                        onClick={() => setSelectedFileId(f.id)}
                        className={`transition-colors cursor-pointer ${
                          isSel ? 'bg-[var(--sel)]' : 'hover:bg-[var(--hover)]'
                        }`}
                      >
                        <td className="px-3 py-2.5 max-w-[280px]">
                          <div className="flex items-center gap-2 min-w-0">
                            {renderFileIcon(f)}
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 min-w-0">
                                <span className="text-[13px] font-semibold text-[var(--text)] truncate">
                                  {f.name}
                                </span>
                                {hasAccessIssue && (
                                  <span className="shrink-0 inline-flex items-center gap-1 px-1.5 h-4.5 rounded-[4px] bg-[var(--amber-soft)] border border-[var(--amber-border,var(--line-2))] text-[10.5px] font-semibold text-[var(--danger-text,var(--amber-text))] whitespace-nowrap">
                                    <AlertTriangle className="w-3 h-3 shrink-0" aria-hidden="true" />
                                    Нет доступа
                                  </span>
                                )}
                              </div>
                              {projectTag && (
                                <div className="text-[11px] text-[var(--text-3)] truncate">
                                  {projectTag}
                                </div>
                              )}
                            </div>
                          </div>
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          <span
                            className={`px-1.5 h-5 rounded-[4px] font-mono-tech text-[11px] font-semibold tabular-nums inline-flex items-center ${
                              f.currentRevision > 1
                                ? 'bg-[var(--accent-soft)] text-[var(--accent-text)]'
                                : 'bg-[var(--side)] border border-[var(--line)] text-[var(--text-2)]'
                            }`}
                          >
                            ред. {f.currentRevision}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          {isExternal && providerMeta ? (
                            <span
                              className={`inline-flex items-center gap-1 px-2 h-5 rounded-[4px] border text-[11.5px] font-medium whitespace-nowrap ${getProviderBadgeClass(
                                providerMeta.badgeTone,
                              )}`}
                            >
                              {providerMeta.label} ↗
                            </span>
                          ) : (
                            <span
                              className={`text-[12px] font-medium ${
                                src.tone === 'sky'
                                  ? 'text-[var(--sky-text)]'
                                  : src.tone === 'accent'
                                    ? 'text-[var(--accent-text)]'
                                    : 'text-[var(--text-2)]'
                              }`}
                            >
                              {src.label}
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 font-mono-tech text-[12px] tabular-nums text-right text-[var(--text)] whitespace-nowrap">
                          {isExternal
                            ? f.declaredSizeLabel || latest?.declaredSizeLabel || 'Облако'
                            : formatFileSizeRu(latest?.sizeBytes ?? 0)}
                        </td>
                        <td className="px-3 py-2.5 font-mono-tech text-[12px] tabular-nums text-right text-[var(--text-2)] whitespace-nowrap">
                          {formatDateRu(f.updatedAt || latest?.createdAt)}
                        </td>
                        <td
                          className="px-3 py-2.5 text-right whitespace-nowrap"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="inline-flex items-center justify-end gap-1.5">
                            {isExternal ? (
                              <>
                                <button
                                  type="button"
                                  title="Обновить ссылку (новая ревизия)"
                                  onClick={() => openRevisionCloudModal(f)}
                                  className="h-7 px-2 rounded-[6px] border border-[var(--line-2)] bg-[var(--surface)] hover:bg-[var(--hover)] text-[12px] font-medium text-[var(--text)] inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <RefreshCw className="w-3 h-3 text-[var(--sky-text)]" aria-hidden="true" />
                                  <span>Ревизия</span>
                                </button>
                                <button
                                  type="button"
                                  aria-label={`Открыть ${f.name}`}
                                  title="Открыть в облаке"
                                  onClick={() =>
                                    openCloudLinkSafely(
                                      externalUrl,
                                      externalProvider,
                                      f.name,
                                      setConfirmTarget,
                                    )
                                  }
                                  className="h-7 px-2 rounded-[6px] border border-[var(--line)] bg-[var(--surface)] hover:bg-[var(--hover)] text-[12px] font-medium text-[var(--sky-text)] inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <span>Открыть ↗</span>
                                </button>
                              </>
                            ) : (
                              <>
                                <label
                                  title="Загрузить новую ревизию этого файла"
                                  className="h-7 px-2 rounded-[6px] border border-[var(--line-2)] bg-[var(--surface)] hover:bg-[var(--hover)] text-[12px] font-medium text-[var(--text)] inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <Plus className="w-3 h-3 text-[var(--accent-text)]" aria-hidden="true" />
                                  <span>Ревизия</span>
                                  <input
                                    type="file"
                                    className="hidden"
                                    onChange={(e) => {
                                      const picked = e.target.files?.[0];
                                      if (picked) {
                                        handleRevisionUpload(f, picked);
                                      }
                                      e.target.value = '';
                                    }}
                                  />
                                </label>
                                <button
                                  type="button"
                                  aria-label={`Скачать ${f.name}`}
                                  onClick={() => onDownloadRevision(f, f.currentRevision)}
                                  className="w-7 h-7 rounded-[6px] border border-[var(--line)] bg-[var(--surface)] hover:bg-[var(--hover)] text-[var(--text-2)] hover:text-[var(--text)] inline-flex items-center justify-center cursor-pointer"
                                >
                                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Правая панель: карточка выбранного файла и история ревизий */}
        <aside className="border-t lg:border-t-0 lg:border-l border-[var(--line)] bg-[var(--side)] p-3.5 overflow-y-auto space-y-3">
          {selectedFile ? (
            <>
              <div className="p-3.5 rounded-[8px] border border-[var(--line)] bg-[var(--surface)] space-y-3">
                <div className="flex items-start gap-2 min-w-0">
                  <div className="mt-0.5">{renderFileIcon(selectedFile)}</div>
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="font-semibold text-[13px] leading-[18px] text-[var(--text)] break-words">
                      {selectedFile.name}
                    </div>
                    <div className="text-[12px] text-[var(--text-2)] font-mono-tech tabular-nums">
                      ред. {selectedFile.currentRevision} · версий: {selectedFile.revisions.length}
                      {selectedIsExternal ? ` · ${selectedSizeLabel}` : ''}
                    </div>
                    {selectedIsExternal && selectedProviderMeta && (
                      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                        <span
                          className={`inline-flex items-center gap-1 px-2 h-5 rounded-[4px] border text-[11px] font-medium ${getProviderBadgeClass(
                            selectedProviderMeta.badgeTone,
                          )}`}
                        >
                          {selectedProviderMeta.label} ↗
                        </span>
                        {selectedFile.linkStatus === 'access_issue' && (
                          <span className="inline-flex items-center gap-1 px-2 h-5 rounded-[4px] bg-[var(--amber-soft)] border border-[var(--amber-border,var(--line-2))] text-[11px] font-semibold text-[var(--danger-text,var(--amber-text))]">
                            <AlertTriangle className="w-3 h-3 shrink-0" aria-hidden="true" />
                            Нет доступа
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                {selectedIsExternal && selectedAccessNote && (
                  <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-[6px] bg-[var(--side)] border border-[var(--line)] text-[11.5px]">
                    <div className="flex items-center gap-1.5 min-w-0 text-[var(--text-2)]">
                      <Lock className="w-3.5 h-3.5 text-[var(--text-3)] shrink-0" aria-hidden="true" />
                      <span className="truncate" title={selectedAccessNote}>
                        {selectedAccessNote}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => triggerCopy(selectedFile.id, 'note', selectedAccessNote)}
                      className="shrink-0 px-1.5 h-6 rounded-[4px] border border-[var(--line-2)] bg-[var(--surface)] hover:bg-[var(--hover)] text-[11px] font-medium text-[var(--text)] inline-flex items-center gap-1 cursor-pointer"
                    >
                      {copiedFeedback?.fileId === selectedFile.id &&
                      copiedFeedback.kind === 'note' ? (
                        <>
                          <Check className="w-3 h-3 text-[var(--accent-text)]" aria-hidden="true" />
                          <span>Скопировано</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3 h-3 text-[var(--text-3)]" aria-hidden="true" />
                          <span>Копировать</span>
                        </>
                      )}
                    </button>
                  </div>
                )}

                {selectedIsExternal ? (
                  <div className="space-y-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        openCloudLinkSafely(
                          selectedExternalUrl,
                          selectedExternalProvider,
                          selectedFile.name,
                          setConfirmTarget,
                        )
                      }
                      className="w-full h-8 rounded-[6px] bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-on)] text-[12px] font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                    >
                      <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Открыть ↗</span>
                    </button>

                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          triggerCopy(selectedFile.id, 'link', selectedExternalUrl)
                        }
                        className="h-7 px-2 rounded-[6px] border border-[var(--line-2)] bg-[var(--surface)] hover:bg-[var(--hover)] text-[11.5px] font-medium text-[var(--text)] inline-flex items-center justify-center gap-1 cursor-pointer whitespace-nowrap"
                      >
                        {copiedFeedback?.fileId === selectedFile.id &&
                        copiedFeedback.kind === 'link' ? (
                          <>
                            <Check className="w-3 h-3 text-[var(--accent-text)] shrink-0" aria-hidden="true" />
                            <span>Скопировано</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3 h-3 text-[var(--text-2)] shrink-0" aria-hidden="true" />
                            <span>Копировать ссылку</span>
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() => openRevisionCloudModal(selectedFile)}
                        className="h-7 px-2 rounded-[6px] border border-[var(--line-2)] bg-[var(--surface)] hover:bg-[var(--hover)] text-[11.5px] font-medium text-[var(--text)] inline-flex items-center justify-center gap-1 cursor-pointer whitespace-nowrap"
                      >
                        <RefreshCw className="w-3 h-3 text-[var(--sky-text)] shrink-0" aria-hidden="true" />
                        <span>Обновить ссылку</span>
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={() => onToggleExternalLinkStatus?.(selectedFile.id)}
                      className={`w-full h-7 px-2.5 rounded-[6px] border text-[11.5px] font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                        selectedFile.linkStatus === 'access_issue'
                          ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-text)] hover:brightness-95'
                          : 'border-[var(--amber-border,var(--line-2))] bg-[var(--amber-soft)]/60 text-[var(--amber-text)] hover:bg-[var(--amber-soft)]'
                      }`}
                    >
                      {selectedFile.linkStatus === 'access_issue' ? (
                        <>
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          <span>Доступ есть</span>
                        </>
                      ) : (
                        <>
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          <span>Нет доступа</span>
                        </>
                      )}
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => onDownloadRevision(selectedFile, selectedFile.currentRevision)}
                    className="w-full h-8 rounded-[6px] bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-on)] text-[12px] font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Скачать актуальную</span>
                  </button>
                )}

                {(onAttachToNewRequest || onSendToChat) && (
                  <div className="flex gap-1.5">
                    {onAttachToNewRequest && (
                      <button
                        type="button"
                        onClick={() => onAttachToNewRequest(selectedFile)}
                        className="flex-1 h-7 px-2 rounded-[6px] border border-[var(--line-2)] bg-[var(--surface)] hover:bg-[var(--hover)] text-[12px] font-medium text-[var(--text)] inline-flex items-center justify-center gap-1 cursor-pointer"
                      >
                        <Paperclip className="w-3 h-3 text-[var(--accent-text)]" aria-hidden="true" />
                        <span>В заявку</span>
                      </button>
                    )}
                    {onSendToChat && (
                      <button
                        type="button"
                        onClick={() => onSendToChat(selectedFile)}
                        className="flex-1 h-7 px-2 rounded-[6px] border border-[var(--line-2)] bg-[var(--surface)] hover:bg-[var(--hover)] text-[12px] font-medium text-[var(--text)] inline-flex items-center justify-center gap-1 cursor-pointer"
                      >
                        <Send className="w-3 h-3 text-[var(--accent-text)]" aria-hidden="true" />
                        <span>В чат</span>
                      </button>
                    )}
                  </div>
                )}
              </div>

              {showAllRevisions && (
                <div className="space-y-2">
                  <div className="px-0.5 text-[12px] font-semibold text-[var(--text)] inline-flex items-center gap-1.5">
                    <History className="w-3.5 h-3.5 text-[var(--text-2)]" aria-hidden="true" />
                    <span>
                      История ревизий{' '}
                      <span className="font-mono-tech tabular-nums text-[var(--text-2)]">
                        ({selectedFile.revisions.length})
                      </span>
                    </span>
                  </div>
                  {selectedFile.revisions.map((rev) => {
                    const isCurrent = rev.revision === selectedFile.currentRevision;
                    const isRevExternal = Boolean(rev.externalUrl);
                    const revUrl = rev.externalUrl;
                    const revProvider = rev.externalProvider;
                    const revProviderMeta = isRevExternal
                      ? getCloudProviderMeta(revProvider)
                      : null;
                    const revSizeLabel = rev.declaredSizeLabel ?? 'Облако';

                    return (
                      <div
                        key={rev.revision}
                        className="p-2.5 rounded-[6px] border border-[var(--line)] bg-[var(--surface)] text-[12px] space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono-tech tabular-nums font-semibold text-[var(--text)]">
                            ред. {rev.revision}
                            {isCurrent ? (
                              <span className="ml-1.5 px-1.5 py-0.5 rounded-[4px] bg-[var(--accent-soft)] text-[var(--accent-text)] font-sans text-[10px] font-semibold">
                                актуальная
                              </span>
                            ) : null}
                          </span>
                          <span className="font-mono-tech text-[11px] tabular-nums text-[var(--text-3)] truncate">
                            {isRevExternal ? revSizeLabel : formatFileSizeRu(rev.sizeBytes)}
                          </span>
                        </div>
                        {isRevExternal && revProviderMeta && (
                          <div className="text-[11px] font-medium text-[var(--sky-text)]">
                            {revProviderMeta.label} ↗
                          </div>
                        )}
                        <div className="text-[var(--text-2)] leading-[16px]">
                          {rev.authorName}
                          {rev.createdAt ? ` · ${formatDateRu(rev.createdAt)}` : ''}
                        </div>
                        {rev.comment && (
                          <div className="text-[var(--text-3)] text-[11px] leading-[15px]">
                            «{rev.comment}»
                          </div>
                        )}
                        {isRevExternal ? (
                          <button
                            type="button"
                            onClick={() =>
                              openCloudLinkSafely(
                                revUrl,
                                revProvider,
                                `${selectedFile.name} (ред. ${rev.revision})`,
                                setConfirmTarget,
                              )
                            }
                            className="text-[var(--sky-text)] font-medium hover:underline cursor-pointer inline-flex items-center gap-1"
                          >
                            <span>Открыть ↗</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => onDownloadRevision(selectedFile, rev.revision)}
                            className="text-[var(--accent-text)] font-medium hover:underline cursor-pointer"
                          >
                            Скачать ред. {rev.revision}
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          ) : (
            <div className="p-4 rounded-[8px] border border-[var(--line)] bg-[var(--surface)] text-[12px] text-[var(--text-2)]">
              Выберите файл в таблице, чтобы посмотреть историю ревизий и доступные действия.
            </div>
          )}
        </aside>
      </div>

      <CloudLinkModal
        open={cloudModal.open}
        mode={cloudModal.open ? cloudModal.mode : 'create'}
        currentRevision={
          cloudModal.open && cloudModal.mode === 'revision'
            ? cloudModal.file.currentRevision
            : undefined
        }
        initialUrl={
          cloudModal.open && cloudModal.mode === 'revision'
            ? cloudModal.file.externalUrl ?? cloudModal.file.revisions[0]?.externalUrl ?? ''
            : ''
        }
        initialName={
          cloudModal.open && cloudModal.mode === 'revision'
            ? cloudModal.file.name
            : ''
        }
        initialDeclaredSizeLabel={
          cloudModal.open && cloudModal.mode === 'revision'
            ? cloudModal.file.declaredSizeLabel ??
              cloudModal.file.revisions[0]?.declaredSizeLabel ??
              ''
            : ''
        }
        initialAccessNote={
          cloudModal.open && cloudModal.mode === 'revision'
            ? cloudModal.file.accessNote ??
              cloudModal.file.revisions[0]?.accessNote ??
              ''
            : ''
        }
        oversizedNotice={
          cloudModal.open ? (cloudModal.oversizedNotice ?? null) : null
        }
        onClose={() => setCloudModal({ open: false })}
        onSubmit={handleCloudModalSubmit}
      />

      <ExternalLinkConfirmModal
        target={confirmTarget}
        onClose={() => setConfirmTarget(null)}
      />
    </div>
  );
};
