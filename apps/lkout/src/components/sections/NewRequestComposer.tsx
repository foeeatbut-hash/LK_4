import React, { useState } from 'react';
import {
  ArrowLeft,
  Check,
  Cloud,
  Copy,
  File,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  Lock,
  Paperclip,
  Plus,
  Trash2,
  Upload,
} from 'lucide-react';
import type {
  HvacProject,
  HvacSystem,
  ProjectFileFolder,
  ProjectFileRecord,
  RequestAttachmentRef,
  RequestCreationMode,
} from '../../types/hvac';
import { uploadAttachmentFile } from '../../api/files';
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

export interface NewRequestDraftPayload {
  title: string;
  taskKind: 'selection' | 'verify' | 'kp' | 'consult';
  mode: RequestCreationMode;
  comment: string;
  selectedSystemIds: string[];
  manualItems: { tag: string; airflowM3h: string; pressurePa: string; notes: string }[];
  attachments: RequestAttachmentRef[];
}

export interface NewRequestComposerProps {
  project: HvacProject | null;
  systems: HvacSystem[];
  projectFiles: ProjectFileRecord[];
  orgPositionsUsed: number;
  orgPositionsLimit: number;
  slaHintText: string;
  initialAttachments?: RequestAttachmentRef[];
  projects?: HvacProject[];
  onChangeProject?: (projectId: string) => void;
  onAddExternalLink?: (
    draft: CloudLinkDraft,
    folder: ProjectFileFolder,
    projectId: string | null,
  ) => ProjectFileRecord | void;
  onBack: () => void;
  onSaveDraft: (payload: NewRequestDraftPayload) => void;
  onSubmit: (payload: NewRequestDraftPayload) => void;
}

const MODE_TABS: ReadonlyArray<{ id: RequestCreationMode; label: string }> = [
  { id: 'from_systems', label: 'Из систем проекта' },
  { id: 'by_files', label: 'По файлам (быстрая заявка)' },
  { id: 'manual_params', label: 'Ручной ввод параметров' },
];

function renderAttachmentIcon(name: string, mime: string, isCloud?: boolean) {
  if (isCloud) {
    return <Cloud className="w-4 h-4 text-[var(--sky-text)] shrink-0" aria-hidden="true" />;
  }
  const lower = name.toLowerCase();
  if (lower.endsWith('.xlsx') || lower.endsWith('.xls') || lower.endsWith('.csv') || mime.includes('spreadsheet')) {
    return <FileSpreadsheet className="w-4 h-4 text-[var(--accent-text)] shrink-0" aria-hidden="true" />;
  }
  if (lower.endsWith('.pdf') || mime.includes('pdf')) {
    return <FileText className="w-4 h-4 text-[var(--sky-text)] shrink-0" aria-hidden="true" />;
  }
  return <File className="w-4 h-4 text-[var(--text-2)] shrink-0" aria-hidden="true" />;
}

function pluralSystems(count: number): string {
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 === 1 && mod100 !== 11) return `${count} система`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${count} системы`;
  return `${count} систем`;
}

export const NewRequestComposer: React.FC<NewRequestComposerProps> = ({
  project,
  systems,
  projectFiles,
  orgPositionsUsed,
  orgPositionsLimit,
  slaHintText,
  initialAttachments = [],
  projects,
  onChangeProject,
  onAddExternalLink,
  onBack,
  onSaveDraft,
  onSubmit,
}) => {
  const [mode, setMode] = useState<RequestCreationMode>(systems.length > 0 ? 'from_systems' : 'by_files');
  const [title, setTitle] = useState('');
  const [taskKind, setTaskKind] = useState<NewRequestDraftPayload['taskKind']>('selection');
  const [comment, setComment] = useState('');
  const [selectedSystemIds, setSelectedSystemIds] = useState<string[]>([]);
  const [manualItems, setManualItems] = useState<NewRequestDraftPayload['manualItems']>([
    { tag: 'П1', airflowM3h: '', pressurePa: '', notes: '' },
  ]);
  const [attachments, setAttachments] = useState<RequestAttachmentRef[]>(initialAttachments);
  const [diskPickerOpen, setDiskPickerOpen] = useState(false);
  const [uploadingCount, setUploadingCount] = useState(0);
  const [uploadError, setUploadError] = useState<string | null>(null);

  // IDEA-07: облачные файлы-ссылки и перехват файлов > 10 МБ
  const [cloudModalOpen, setCloudModalOpen] = useState(false);
  const [oversizedNotice, setOversizedNotice] = useState<OversizedFileNotice | null>(null);
  const [confirmTarget, setConfirmTarget] = useState<ExternalLinkConfirmTarget | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const payload: NewRequestDraftPayload = {
    title: title.trim() || `Заявка · ${project?.shortName || project?.name || 'Новый подбор'}`,
    taskKind,
    mode,
    comment: comment.trim(),
    selectedSystemIds,
    manualItems,
    attachments,
  };

  const canSend =
    (mode === 'from_systems' && selectedSystemIds.length > 0) ||
    (mode === 'by_files' && attachments.length > 0) ||
    (mode === 'manual_params' && manualItems.some((m) => m.tag.trim().length > 0));

  const pct = Math.min(100, Math.round((orgPositionsUsed / Math.max(1, orgPositionsLimit)) * 100));

  const handleCopyText = (key: string, text?: string) => {
    if (!text) return;
    void navigator.clipboard
      ?.writeText(text)
      .then(() => {
        setCopiedKey(key);
        window.setTimeout(() => {
          setCopiedKey((prev) => (prev === key ? null : prev));
        }, 1800);
      })
      .catch(() => {});
  };

  const handleLocalFilesSelected = async (filesList: FileList | null) => {
    const list = Array.from(filesList ?? []);
    if (list.length === 0) return;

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
      setOversizedNotice({ fileName: first.name, sizeBytes: first.size });
      setCloudModalOpen(true);
    }

    if (validFiles.length === 0) return;

    const targetProjectId = project?.id || projects?.[0]?.id || 'default';
    setUploadError(null);
    setUploadingCount((c) => c + validFiles.length);

    for (const f of validFiles) {
      try {
        const uploaded = await uploadAttachmentFile(targetProjectId, f, {
          folder: '05_requests_kp',
        });
        setAttachments((prev) => [
          ...prev,
          {
            id: `up-${uploaded.fileId}`,
            fileId: uploaded.fileId,
            storageKey: uploaded.storageKey,
            name: uploaded.name || f.name,
            mime: uploaded.mime || f.type || 'application/octet-stream',
            sizeBytes: uploaded.sizeBytes || f.size,
            source: 'upload' as const,
            storageKind: 'file' as const,
            folder: '05_requests_kp' as const,
          },
        ]);
      } catch (err) {
        setUploadError(
          err instanceof Error ? err.message : `Не удалось загрузить файл «${f.name}».`,
        );
      } finally {
        setUploadingCount((c) => Math.max(0, c - 1));
      }
    }
  };

  const handleCloudLinkSubmit = (draft: CloudLinkDraft) => {
    const targetProjectId = project?.id ?? null;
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

    setAttachments((prev) => (prev.some((x) => x.id === ref.id) ? prev : [...prev, ref]));
    setCloudModalOpen(false);
    setOversizedNotice(null);
  };

  const handleRevisionChange = (attId: string, nextRevision: number) => {
    setAttachments((prev) =>
      prev.map((att) => {
        if (att.id !== attId) return att;
        const diskFile = att.fileId ? projectFiles.find((pf) => pf.id === att.fileId) : undefined;
        const matchedRev = diskFile?.revisions.find((r) => r.revision === nextRevision);
        return {
          ...att,
          revision: nextRevision,
          sizeBytes: matchedRev?.sizeBytes ?? att.sizeBytes,
          externalUrl: matchedRev?.externalUrl ?? att.externalUrl,
          externalProvider: matchedRev?.externalProvider ?? att.externalProvider,
          declaredSizeLabel: matchedRev?.declaredSizeLabel ?? att.declaredSizeLabel,
          accessNote: matchedRev?.accessNote ?? att.accessNote,
        };
      }),
    );
  };

  return (
    <div className="flex flex-col h-full min-h-0 bg-[var(--surface)] text-[var(--text)] text-[13px]">
      {/* Шапка конструктора (44px, Stitch v2 _7) */}
      <div className="min-h-[44px] px-4 py-2 bg-[var(--surface)] border-b border-[var(--line)] flex flex-wrap items-center justify-between gap-3 flex-none">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onBack}
            className="h-8 px-3 rounded-[6px] border border-[var(--line-2)] bg-[var(--surface)] hover:bg-[var(--hover)] text-[12px] font-medium text-[var(--text)] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
            <span>К списку заявок</span>
          </button>
          <h2 className="text-[15px] font-semibold leading-[20px] text-[var(--text)] truncate">
            Новая заявка на подбор / КП
          </h2>
        </div>

        <div className="flex items-center gap-2 text-[12px] text-[var(--text-2)]">
          {projects && projects.length > 1 && onChangeProject ? (
            <>
              <label htmlFor="composer-project-select" className="font-medium whitespace-nowrap">
                Проект:
              </label>
              <select
                id="composer-project-select"
                value={project?.id ?? ''}
                onChange={(e) => onChangeProject(e.target.value)}
                className="h-7 px-2 text-[12px] bg-[var(--surface)] border border-[var(--line-2)] rounded-[6px] text-[var(--text)] focus:outline-none focus:border-[var(--accent)]"
              >
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.shortName || p.name}
                  </option>
                ))}
              </select>
            </>
          ) : project ? (
            <span className="font-medium whitespace-nowrap">
              Проект: <span className="text-[var(--text)]">{project.shortName || project.name}</span>
            </span>
          ) : null}
        </div>
      </div>

      {/* Тело конструктора */}
      <div className="flex-1 min-h-0 overflow-y-auto p-5 bg-[var(--surface)]">
        <div className="max-w-[1160px] w-full mx-auto grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_300px] gap-5 items-start">
          {/* Левая основная колонка */}
          <div className="flex flex-col gap-4 min-w-0">
            {/* Переключатель 3 режимов (без скроллбара и сжатия) */}
            <div
              role="tablist"
              aria-label="Режим создания заявки"
              className="inline-flex p-1 rounded-[8px] bg-[var(--side)] border border-[var(--line)] w-fit max-w-full overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
            >
              {MODE_TABS.map((tab) => {
                const isActive = mode === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    onClick={() => setMode(tab.id)}
                    className={`shrink-0 whitespace-nowrap h-8 px-3 rounded-[6px] text-[13px] font-medium transition-colors cursor-pointer ${
                      isActive
                        ? 'bg-[var(--surface)] border border-[var(--line)] text-[var(--text)] shadow-xs'
                        : 'border border-transparent text-[var(--text-2)] hover:text-[var(--text)]'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            {/* Реквизиты заявки */}
            <div className="grid grid-cols-1 sm:grid-cols-[1.4fr_1fr] gap-3">
              <div className="flex flex-col gap-1">
                <label htmlFor="composer-title" className="text-[12px] font-medium text-[var(--text-2)]">
                  Название заявки
                </label>
                <input
                  id="composer-title"
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Например: Приточные установки П1–П4 (ВЕРОСА-200)"
                  className="h-9 px-3 rounded-[6px] border border-[var(--line-2)] bg-[var(--surface)] text-[13px] text-[var(--text)] placeholder:text-[var(--text-3)] focus:outline-none focus:border-[var(--accent)]"
                />
              </div>
              <div className="flex flex-col gap-1">
                <label htmlFor="composer-task-kind" className="text-[12px] font-medium text-[var(--text-2)]">
                  Цель обращения
                </label>
                <select
                  id="composer-task-kind"
                  value={taskKind}
                  onChange={(e) => setTaskKind(e.target.value as NewRequestDraftPayload['taskKind'])}
                  className="h-9 px-3 rounded-[6px] border border-[var(--line-2)] bg-[var(--surface)] text-[13px] text-[var(--text)] focus:outline-none focus:border-[var(--accent)]"
                >
                  <option value="selection">Подбор оборудования инженером ВЕЗА</option>
                  <option value="verify">Проверка предварительного подбора</option>
                  <option value="kp">Запрос коммерческого предложения (КП)</option>
                  <option value="consult">Техническая консультация</option>
                </select>
              </div>
            </div>

            {/* Контент режима 1: Из систем проекта */}
            {mode === 'from_systems' && (
              <div className="border border-[var(--line)] rounded-[8px] overflow-hidden bg-[var(--surface)]">
                <div className="bg-[var(--side)] px-3.5 py-2 border-b border-[var(--line)] flex items-center justify-between gap-2">
                  <span className="text-[12px] font-medium text-[var(--text-2)]">
                    Выберите системы из таблицы ХОВС проекта
                  </span>
                  <span className="font-mono-tech text-[11px] font-semibold tabular-nums text-[var(--accent-text)]">
                    Выбрано: {pluralSystems(selectedSystemIds.length)}
                  </span>
                </div>

                {systems.length === 0 ? (
                  <div className="p-5 text-[12px] text-[var(--text-2)]">
                    В проекте пока нет заведённых систем — переключитесь на «По файлам (быстрая заявка)» или «Ручной ввод параметров».
                  </div>
                ) : (
                  <table className="w-full border-collapse text-left">
                    <tbody className="divide-y divide-[var(--line)]">
                      {systems.map((s) => {
                        const checked = selectedSystemIds.includes(s.id);
                        return (
                          <tr
                            key={s.id}
                            onClick={() =>
                              setSelectedSystemIds((prev) =>
                                checked ? prev.filter((x) => x !== s.id) : [...prev, s.id],
                              )
                            }
                            className={`transition-colors cursor-pointer ${
                              checked ? 'bg-[var(--sel)]' : 'hover:bg-[var(--hover)]'
                            }`}
                          >
                            <td
                              className="w-10 px-3.5 py-2.5"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                aria-label={`Выбрать систему ${s.tag}`}
                                onChange={() =>
                                  setSelectedSystemIds((prev) =>
                                    checked ? prev.filter((x) => x !== s.id) : [...prev, s.id],
                                  )
                                }
                                className="rounded-[4px] border-[var(--line-2)] accent-[var(--accent)] cursor-pointer"
                              />
                            </td>
                            <td className="px-3 py-2.5 text-[13px] font-semibold text-[var(--text)] whitespace-nowrap">
                              {s.tag}
                            </td>
                            <td className="px-3 py-2.5 text-[13px] text-[var(--text-2)]">
                              {s.place ? `Зона: ${s.place}` : s.kind}
                            </td>
                            <td className="px-3.5 py-2.5 font-mono-tech text-[13px] tabular-nums text-right text-[var(--text)] whitespace-nowrap">
                              {s.airflowM3h?.value
                                ? `${s.airflowM3h.value.toLocaleString('ru-RU')} м³/ч`
                                : 'параметры уточняются'}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </div>
            )}

            {/* Контент режима 2: По файлам */}
            {mode === 'by_files' && (
              <div className="p-4 rounded-[8px] border border-[var(--line)] bg-[var(--side)] space-y-1.5">
                <div className="text-[13px] font-semibold text-[var(--text)]">
                  Быстрая заявка по документам без ввода таблиц
                </div>
                <p className="text-[12px] leading-[18px] text-[var(--text-2)]">
                  Прикрепите ниже файл ХОВС, опросные листы, ТЗ или PDF-чертежи с компьютера (до {MAX_UPLOAD_LABEL}), с виртуального диска проекта либо ссылкой из облака. Инженер ВЕЗА разберёт исходные данные и подготовит подбор оборудования и КП.
                </p>
              </div>
            )}

            {/* Контент режима 3: Ручной ввод */}
            {mode === 'manual_params' && (
              <div className="border border-[var(--line)] rounded-[8px] overflow-hidden bg-[var(--surface)]">
                <div className="bg-[var(--side)] px-3.5 py-2 border-b border-[var(--line)] flex items-center justify-between gap-2">
                  <span className="text-[12px] font-medium text-[var(--text-2)]">
                    Параметры систем вручную
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setManualItems((prev) => [
                        ...prev,
                        { tag: `П${prev.length + 1}`, airflowM3h: '', pressurePa: '', notes: '' },
                      ])
                    }
                    className="h-7 px-2.5 rounded-[6px] border border-[var(--line-2)] bg-[var(--surface)] hover:bg-[var(--hover)] text-[12px] font-medium text-[var(--text)] inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5 text-[var(--accent-text)]" aria-hidden="true" />
                    <span>Добавить позицию</span>
                  </button>
                </div>

                <div className="p-3.5 space-y-2">
                  {manualItems.map((item, idx) => (
                    <div
                      key={idx}
                      className="grid grid-cols-1 sm:grid-cols-[84px_1fr_1fr_1.4fr_32px] gap-2 items-center"
                    >
                      <input
                        value={item.tag}
                        onChange={(e) =>
                          setManualItems((prev) =>
                            prev.map((x, i) => (i === idx ? { ...x, tag: e.target.value } : x)),
                          )
                        }
                        placeholder="П1"
                        className="h-8 px-2.5 rounded-[6px] border border-[var(--line-2)] bg-[var(--surface)] text-[12px] font-mono-tech text-[var(--text)] focus:outline-none focus:border-[var(--accent)]"
                      />
                      <input
                        type="number"
                        value={item.airflowM3h}
                        onChange={(e) =>
                          setManualItems((prev) =>
                            prev.map((x, i) => (i === idx ? { ...x, airflowM3h: e.target.value } : x)),
                          )
                        }
                        placeholder="Расход, м³/ч"
                        className="h-8 px-2.5 rounded-[6px] border border-[var(--line-2)] bg-[var(--surface)] text-[12px] font-mono-tech tabular-nums text-[var(--text)] focus:outline-none focus:border-[var(--accent)]"
                      />
                      <input
                        type="number"
                        value={item.pressurePa}
                        onChange={(e) =>
                          setManualItems((prev) =>
                            prev.map((x, i) => (i === idx ? { ...x, pressurePa: e.target.value } : x)),
                          )
                        }
                        placeholder="Напор, Па"
                        className="h-8 px-2.5 rounded-[6px] border border-[var(--line-2)] bg-[var(--surface)] text-[12px] font-mono-tech tabular-nums text-[var(--text)] focus:outline-none focus:border-[var(--accent)]"
                      />
                      <input
                        value={item.notes}
                        onChange={(e) =>
                          setManualItems((prev) =>
                            prev.map((x, i) => (i === idx ? { ...x, notes: e.target.value } : x)),
                          )
                        }
                        placeholder="Примечание (tнар, исполнение)"
                        className="h-8 px-2.5 rounded-[6px] border border-[var(--line-2)] bg-[var(--surface)] text-[12px] text-[var(--text)] focus:outline-none focus:border-[var(--accent)]"
                      />
                      <button
                        type="button"
                        aria-label="Удалить позицию"
                        onClick={() => setManualItems((prev) => prev.filter((_, i) => i !== idx))}
                        className="h-8 w-8 rounded-[6px] border border-[var(--line)] hover:bg-[var(--hover)] inline-grid place-items-center text-[var(--text-3)] hover:text-[var(--rose-text)] cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Прикрепление файлов: с ПК (до 10 МБ), с диска проекта и ссылкой из облака (IDEA-07) */}
            <div className="bg-[var(--side)] border border-[var(--line)] rounded-[8px] p-4 flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="text-[13px] font-semibold text-[var(--text)]">
                    Файлы к заявке
                  </span>
                  <span className="font-mono-tech text-[11px] tabular-nums px-1.5 h-5 rounded-[4px] bg-[var(--surface)] border border-[var(--line)] text-[var(--text-2)] inline-flex items-center">
                    {attachments.length}
                  </span>
                  {uploadingCount > 0 && (
                    <span className="font-mono-tech text-[11px] tabular-nums px-1.5 h-5 rounded-[4px] bg-[var(--amber-soft)] border border-[var(--line)] text-[var(--amber-text)] inline-flex items-center">
                      Загрузка ({uploadingCount})...
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <label className="h-8 px-3 rounded-[6px] border border-[var(--line-2)] bg-[var(--surface)] hover:bg-[var(--hover)] text-[12px] font-medium text-[var(--text)] inline-flex items-center gap-1.5 transition-colors cursor-pointer">
                    <Upload className="w-3.5 h-3.5 text-[var(--text-2)]" aria-hidden="true" />
                    <span>С компьютера (до {MAX_UPLOAD_LABEL})</span>
                    <input
                      type="file"
                      multiple
                      className="hidden"
                      onChange={(e) => {
                        void handleLocalFilesSelected(e.target.files);
                        e.target.value = '';
                      }}
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() => setDiskPickerOpen((v) => !v)}
                    className={`h-8 px-3 rounded-[6px] border text-[12px] font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                      diskPickerOpen
                        ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-text)] font-semibold'
                        : 'border-[var(--line-2)] bg-[var(--surface)] hover:bg-[var(--hover)] text-[var(--text)]'
                    }`}
                  >
                    <FolderOpen className="w-3.5 h-3.5 text-[var(--accent-text)]" aria-hidden="true" />
                    <span>С диска проекта</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setOversizedNotice(null);
                      setCloudModalOpen(true);
                    }}
                    className="h-8 px-3 rounded-[6px] border border-[var(--line-2)] bg-[var(--surface)] hover:bg-[var(--hover)] text-[12px] font-medium text-[var(--text)] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <Cloud className="w-3.5 h-3.5 text-[var(--sky-text)]" aria-hidden="true" />
                    <span>Прикрепить ссылку</span>
                  </button>
                </div>
              </div>

              {uploadError && (
                <div
                  role="alert"
                  className="px-2.5 py-2 rounded-[6px] border border-[var(--line-2)] bg-[var(--rose-soft)] text-[12px] text-[var(--rose-text)]"
                >
                  {uploadError}
                </div>
              )}

              {diskPickerOpen && (
                <div className="p-2.5 rounded-[6px] border border-[var(--line)] bg-[var(--surface)] space-y-1.5">
                  <div className="text-[12px] font-medium text-[var(--text-2)]">
                    Выберите файлы с виртуального диска проекта:
                  </div>
                  {projectFiles.length === 0 ? (
                    <div className="text-[12px] text-[var(--text-3)]">
                      На диске проекта пока нет файлов.
                    </div>
                  ) : (
                    projectFiles.map((pf) => {
                      const pfIsCloud = isExternalLinkRecord(pf);
                      const pfMeta = pfIsCloud ? getCloudProviderMeta(pf.externalProvider) : null;
                      return (
                        <button
                          key={pf.id}
                          type="button"
                          onClick={() => {
                            const ref = toRequestAttachmentFromDisk(pf);
                            setAttachments((prev) =>
                              prev.some((x) => x.id === ref.id) ? prev : [...prev, ref],
                            );
                          }}
                          className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-[6px] bg-[var(--side)] border border-[var(--line)] text-[12px] hover:bg-[var(--hover)] transition-colors cursor-pointer"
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
                          <span className="text-[var(--accent-text)] font-mono-tech text-[11px] font-semibold tabular-nums shrink-0">
                            + Прикрепить (ред. {pf.currentRevision})
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>
              )}

              {attachments.length === 0 ? (
                <div className="text-[12px] text-[var(--text-3)]">
                  Файлы до {MAX_UPLOAD_LABEL} сохраняются в папку «05 Заявки и КП» проекта; более тяжёлые файлы прикрепляйте ссылкой из облака.
                </div>
              ) : (
                <div className="space-y-2">
                  {attachments.map((att) => {
                    const isCloud = att.source === 'external_link' || isExternalLinkRecord(att);
                    const diskRecord = att.fileId
                      ? projectFiles.find((pf) => pf.id === att.fileId)
                      : undefined;

                    if (isCloud) {
                      const providerMeta = getCloudProviderMeta(att.externalProvider);
                      const urlCopied = copiedKey === `url:${att.id}`;
                      const noteCopied = copiedKey === `note:${att.id}`;
                      return (
                        <div
                          key={att.id}
                          className="flex flex-col gap-1.5 bg-[var(--surface)] border border-[var(--line)] rounded-[6px] px-3 py-2"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2 min-w-0 flex-1">
                              <Cloud className="w-4 h-4 text-[var(--sky-text)] shrink-0" aria-hidden="true" />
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
                                className="text-[13px] font-medium text-[var(--text)] hover:text-[var(--accent-text)] hover:underline truncate max-w-[260px] text-left cursor-pointer"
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
                                className={`h-5 px-2 rounded-[4px] text-[11px] font-medium inline-flex items-center whitespace-nowrap cursor-pointer hover:brightness-95 transition-all ${getProviderBadgeClasses(providerMeta.badgeTone)}`}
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
                              {diskRecord && diskRecord.revisions.length > 1 ? (
                                <select
                                  aria-label={`Выбор ревизии для ${att.name}`}
                                  value={att.revision ?? diskRecord.currentRevision}
                                  onChange={(e) => handleRevisionChange(att.id, Number(e.target.value))}
                                  className="h-7 rounded-[4px] border border-[var(--line-2)] bg-[var(--side)] font-mono-tech text-[11px] tabular-nums py-0 px-2 text-[var(--text)]"
                                >
                                  {diskRecord.revisions.map((r) => (
                                    <option key={r.revision} value={r.revision}>
                                      ред. {r.revision}
                                      {r.revision === diskRecord.currentRevision ? ' (актуальная)' : ''}
                                    </option>
                                  ))}
                                </select>
                              ) : null}

                              {att.externalUrl && (
                                <button
                                  type="button"
                                  onClick={() => handleCopyText(`url:${att.id}`, att.externalUrl)}
                                  className="h-6 px-2 rounded-[4px] border border-[var(--line)] bg-[var(--side)] hover:bg-[var(--hover)] text-[11px] font-medium text-[var(--text-2)] hover:text-[var(--text)] inline-flex items-center gap-1 transition-colors cursor-pointer"
                                >
                                  {urlCopied ? (
                                    <Check className="w-3 h-3 text-[var(--green-text)]" aria-hidden="true" />
                                  ) : (
                                    <Copy className="w-3 h-3" aria-hidden="true" />
                                  )}
                                  <span>{urlCopied ? 'Скопировано' : 'Копировать ссылку'}</span>
                                </button>
                              )}

                              <button
                                type="button"
                                onClick={() =>
                                  setAttachments((prev) => prev.filter((x) => x.id !== att.id))
                                }
                                className="text-[12px] font-medium text-[var(--rose-text)] hover:underline cursor-pointer"
                              >
                                Убрать
                              </button>
                            </div>
                          </div>

                          {att.accessNote && (
                            <div className="flex flex-wrap items-center justify-between gap-2 pl-6 pt-1 border-t border-[var(--line)]/60 text-[11.5px] text-[var(--text-2)]">
                              <span className="inline-flex items-center gap-1.5 min-w-0">
                                <Lock className="w-3 h-3 text-[var(--text-3)] shrink-0" aria-hidden="true" />
                                <span className="truncate">Доступ / пароль: {att.accessNote}</span>
                              </span>
                              <button
                                type="button"
                                onClick={() => handleCopyText(`note:${att.id}`, att.accessNote)}
                                className="h-5 px-1.5 rounded-[4px] border border-[var(--line)] bg-[var(--side)] hover:bg-[var(--hover)] text-[10.5px] font-medium text-[var(--text-2)] hover:text-[var(--text)] inline-flex items-center gap-1 shrink-0 cursor-pointer"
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

                    return (
                      <div
                        key={att.id}
                        className="flex flex-wrap items-center justify-between gap-2 bg-[var(--surface)] border border-[var(--line)] rounded-[6px] px-3 py-2"
                      >
                        <div className="flex items-center gap-2 min-w-0 flex-1">
                          {renderAttachmentIcon(att.name, att.mime)}
                          <span className="text-[13px] font-medium text-[var(--text)] truncate">
                            {att.name}
                          </span>
                          {att.sizeBytes > 0 && (
                            <span className="font-mono-tech text-[11px] tabular-nums text-[var(--text-3)] shrink-0">
                              {formatFileSizeRu(att.sizeBytes)}
                            </span>
                          )}
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          {att.source === 'project_disk' && diskRecord && diskRecord.revisions.length > 0 ? (
                            <select
                              aria-label={`Выбор ревизии для ${att.name}`}
                              value={att.revision ?? diskRecord.currentRevision}
                              onChange={(e) => handleRevisionChange(att.id, Number(e.target.value))}
                              className="h-7 rounded-[4px] border border-[var(--line-2)] bg-[var(--side)] font-mono-tech text-[11px] tabular-nums py-0 px-2 text-[var(--text)]"
                            >
                              {diskRecord.revisions.map((r) => (
                                <option key={r.revision} value={r.revision}>
                                  ред. {r.revision}
                                  {r.revision === diskRecord.currentRevision ? ' (актуальная)' : ''}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <span className="px-2 h-6 rounded-[4px] bg-[var(--side)] border border-[var(--line)] font-mono-tech text-[11px] tabular-nums text-[var(--text-2)] inline-flex items-center gap-1">
                              <Paperclip className="w-3 h-3" aria-hidden="true" />
                              {att.source === 'project_disk'
                                ? `Диск · ред. ${att.revision ?? 1}`
                                : 'С ПК'}
                            </span>
                          )}

                          <button
                            type="button"
                            onClick={() =>
                              setAttachments((prev) => prev.filter((x) => x.id !== att.id))
                            }
                            className="text-[12px] font-medium text-[var(--rose-text)] hover:underline cursor-pointer"
                          >
                            Убрать
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Комментарий инженеру ВЕЗА */}
            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="req-comment"
                className="text-[13px] font-medium text-[var(--text)]"
              >
                Комментарий инженеру ВЕЗА
              </label>
              <textarea
                id="req-comment"
                rows={3}
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                placeholder="Укажите требования по шумоизоляции, срокам поставки или комплектации автоматикой..."
                className="w-full rounded-[6px] border border-[var(--line-2)] bg-[var(--surface)] text-[var(--text)] placeholder:text-[var(--text-3)] text-[13px] p-3 focus:outline-none focus:border-[var(--accent)]"
              />
            </div>

            {/* Нижние кнопки действий */}
            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => onSaveDraft(payload)}
                className="h-9 px-4 rounded-[6px] border border-[var(--line-2)] bg-[var(--surface)] hover:bg-[var(--hover)] text-[13px] font-medium text-[var(--text)] transition-colors cursor-pointer"
              >
                Сохранить черновик
              </button>
              <button
                type="button"
                disabled={!canSend || uploadingCount > 0}
                onClick={() => onSubmit(payload)}
                className="h-9 px-4 rounded-[6px] bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-on)] text-[13px] font-medium disabled:opacity-45 disabled:cursor-not-allowed transition-colors cursor-pointer"
              >
                Отправить заявку
              </button>
            </div>
          </div>

          {/* Правая боковая сводка SLA и лимита */}
          <aside className="lg:sticky lg:top-4 p-4 rounded-[8px] border border-[var(--line)] bg-[var(--side)] space-y-3.5">
            <div className="text-[14px] font-semibold text-[var(--text)]">
              Сводка перед отправкой
            </div>

            <div className="p-3 rounded-[6px] bg-[var(--surface)] border border-[var(--line)] text-[12px] space-y-1">
              <div className="font-semibold text-[var(--text)]">Прогноз SLA ВЕЗА</div>
              <div className="text-[var(--text-2)] leading-[17px]">{slaHintText}</div>
            </div>

            <div className="p-3 rounded-[6px] bg-[var(--surface)] border border-[var(--line)] space-y-2 text-[12px]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--text-2)]">Позиций в заявке</span>
                <span className="font-mono-tech font-semibold tabular-nums text-[var(--text)]">
                  {mode === 'from_systems'
                    ? selectedSystemIds.length
                    : mode === 'manual_params'
                      ? manualItems.filter((m) => m.tag.trim().length > 0).length
                      : 0}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--text-2)]">Прикреплено файлов</span>
                <span className="font-mono-tech font-semibold tabular-nums text-[var(--text)]">
                  {attachments.length}
                </span>
              </div>
              <div className="pt-2 border-t border-[var(--line)] space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[var(--text-2)]">Лимит организации в работе</span>
                  <span className="font-mono-tech font-semibold tabular-nums text-[var(--text)]">
                    {orgPositionsUsed} / {orgPositionsLimit}
                  </span>
                </div>
                <div className="h-1.5 rounded-full bg-[var(--sel)] overflow-hidden">
                  <div className="h-full bg-[var(--accent)]" style={{ width: `${pct}%` }} />
                </div>
              </div>
            </div>

            <div className="flex flex-col gap-2">
              <button
                type="button"
                disabled={!canSend || uploadingCount > 0}
                onClick={() => onSubmit(payload)}
                className="w-full h-9 rounded-[6px] bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-on)] text-[13px] font-semibold disabled:opacity-45 disabled:cursor-not-allowed transition-colors cursor-pointer"
              >
                Отправить заявку в ВЕЗА
              </button>
              <button
                type="button"
                onClick={() => onSaveDraft(payload)}
                className="w-full h-8 rounded-[6px] border border-[var(--line-2)] bg-[var(--surface)] hover:bg-[var(--hover)] text-[12px] font-medium text-[var(--text)] transition-colors cursor-pointer"
              >
                Сохранить как черновик
              </button>
            </div>
          </aside>
        </div>
      </div>

      {/* Модалки облачной ссылки и подтверждения внешнего домена (IDEA-07) */}
      <CloudLinkModal
        open={cloudModalOpen}
        mode="create"
        oversizedNotice={oversizedNotice}
        onClose={() => {
          setCloudModalOpen(false);
          setOversizedNotice(null);
        }}
        onSubmit={handleCloudLinkSubmit}
      />
      <ExternalLinkConfirmModal
        target={confirmTarget}
        onClose={() => setConfirmTarget(null)}
      />
    </div>
  );
};
