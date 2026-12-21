import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  Check,
  Cloud,
  FileText,
  FolderOpen,
  HardDrive,
  Link2,
  ListPlus,
  Paperclip,
  Search,
  Send,
  Upload,
  X,
} from 'lucide-react';
import type {
  ChatAttachment,
  ChatParticipant,
  ProjectFileFolder,
  ProjectFileRecord,
  SelectionRequest,
} from '../../types/hvac';
import {
  applySuggestion,
  filterByNameQuery,
  formatBytes,
  requestNumberOf,
  tokenizeText,
  triggerAt,
  type TriggerMatch,
} from '../../utils/chatView';
import {
  filterProjectFiles,
  getCloudProviderMeta,
  isExternalLinkRecord,
  isFileTooLarge,
  MAX_UPLOAD_LABEL,
  PROJECT_DISK_FOLDERS,
  toChatAttachmentFromDisk,
} from '../../utils/projectFiles';
import {
  CloudLinkModal,
  type CloudLinkDraft,
  type OversizedFileNotice,
} from '../CloudLinkModal';
import { MAX_TEXT_LENGTH } from '../../../server/chatModel';
import { FileProblem, MAX_FILE_BYTES, MAX_FILES, MAX_MESSAGE_BYTES, prepareFile, type PreparedFile } from './files';
import type { SendInput } from './useThreadSync';

export const PROJECT_FILES_STORAGE_KEY = 'veza_project_files_v1';

export interface SelectedDiskAttachment {
  key: string;
  fileId: string;
  name: string;
  folder: ProjectFileFolder;
  folderLabel: string;
  revision: number;
  sizeBytes: number;
  sizeLabel: string;
}

export interface ComposerHandle {
  addFiles: (files: File[]) => void;
  focus: () => void;
  setText: (text: string) => void;
}

interface Props {
  threadId: string;
  projectId?: string | null;
  projectFiles?: ProjectFileRecord[];
  participants: ChatParticipant[];
  requests: SelectionRequest[];
  meId: string;
  replyTo: { id: string; authorName: string; text: string } | null;
  editing: boolean;
  placeholder?: string;
  isAiMode?: boolean;
  onCancelReply: () => void;
  onSend: (input: SendInput) => void;
  onEditLast: () => void;
  onProblem: (text: string) => void;
}

const TEMPLATES = [
  'Прошу прикинуть габариты ВЕРОСА по расходу, напор ΔP пришлю после увязки сети.',
  'Направьте, пожалуйста, BIM-модель (.rfa) и чертёж в DWG.',
  'Дополнили напор в заявке — можно переходить к точному подбору и ТКП.',
];

const DRAFT_PREFIX = 'veza_chat_draft_v1:';

function readDraft(threadId: string): string {
  try {
    return window.localStorage.getItem(DRAFT_PREFIX + threadId) ?? '';
  } catch {
    return '';
  }
}

function writeDraft(threadId: string, text: string): void {
  try {
    if (text) window.localStorage.setItem(DRAFT_PREFIX + threadId, text);
    else window.localStorage.removeItem(DRAFT_PREFIX + threadId);
  } catch {
    // хранилище недоступно — черновик живёт только в поле
  }
}

function readStoredProjectFiles(): ProjectFileRecord[] {
  try {
    const raw = window.localStorage.getItem(PROJECT_FILES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as ProjectFileRecord[]) : [];
  } catch {
    return [];
  }
}

function folderLabelOf(folder: ProjectFileFolder): string {
  return PROJECT_DISK_FOLDERS.find((f) => f.id === folder)?.label ?? folder;
}

function formatDiskAttachmentLine(att: SelectedDiskAttachment): string {
  return `📎 Из диска проекта: ${att.name} [ред. ${att.revision} · ${att.folderLabel} · ${att.sizeLabel}]`;
}

interface Suggestion {
  key: string;
  label: string;
  hint?: string;
  insert: string;
}

export const Composer = forwardRef<ComposerHandle, Props>(function Composer(
  {
    threadId,
    projectId = null,
    projectFiles,
    participants,
    requests,
    meId,
    replyTo,
    editing,
    placeholder,
    isAiMode = false,
    onCancelReply,
    onSend,
    onEditLast,
    onProblem,
  },
  ref,
) {
  const [text, setText] = useState('');
  const [files, setFiles] = useState<PreparedFile[]>([]);
  const [diskFiles, setDiskFiles] = useState<SelectedDiskAttachment[]>([]);
  const [cloudLinks, setCloudLinks] = useState<ChatAttachment[]>([]);
  const [reqAtt, setReqAtt] = useState<ChatAttachment | null>(null);
  const [menu, setMenu] = useState<null | 'attach' | 'disk' | 'templates'>(null);
  const [cloudModalOpen, setCloudModalOpen] = useState(false);
  const [oversizedNotice, setOversizedNotice] = useState<OversizedFileNotice | null>(null);

  // Состояние пикера «Из файлов проекта»
  const [storedFiles, setStoredFiles] = useState<ProjectFileRecord[]>(() => readStoredProjectFiles());
  const [diskScope, setDiskScope] = useState<'project' | 'all'>(projectId ? 'project' : 'all');
  const [diskFolder, setDiskFolder] = useState<ProjectFileFolder | 'all'>('all');
  const [diskQuery, setDiskQuery] = useState('');
  const [revChoice, setRevChoice] = useState<Record<string, number>>({});

  const [caret, setCaret] = useState(0);
  const [active, setActive] = useState(0);
  const [suppress, setSuppress] = useState<string | null>(null);
  const area = useRef<HTMLTextAreaElement | null>(null);
  const fileInput = useRef<HTMLInputElement | null>(null);
  const filesRef = useRef(files);
  filesRef.current = files;
  const threadRef = useRef(threadId);

  const availableDiskFiles = useMemo(
    () => (projectFiles && projectFiles.length > 0 ? projectFiles : storedFiles),
    [projectFiles, storedFiles],
  );

  // Обновление списка файлов из localStorage при открытии пикера и при внешних событиях
  const refreshStoredFiles = useCallback(() => {
    setStoredFiles(readStoredProjectFiles());
  }, []);

  useEffect(() => {
    const onUpdated = () => refreshStoredFiles();
    window.addEventListener('veza:project-files-updated', onUpdated);
    window.addEventListener('storage', onUpdated);
    return () => {
      window.removeEventListener('veza:project-files-updated', onUpdated);
      window.removeEventListener('storage', onUpdated);
    };
  }, [refreshStoredFiles]);

  useEffect(() => {
    if (menu === 'disk') {
      refreshStoredFiles();
      setDiskScope(projectId ? 'project' : 'all');
    }
  }, [menu, projectId, refreshStoredFiles]);

  // Черновик своей темы.
  useEffect(() => {
    threadRef.current = threadId;
    setText(readDraft(threadId));
    setFiles([]);
    setDiskFiles([]);
    setCloudLinks([]);
    setReqAtt(null);
    setMenu(null);
    setCloudModalOpen(false);
    setOversizedNotice(null);
  }, [threadId]);

  useEffect(() => {
    const t = setTimeout(() => {
      if (threadRef.current === threadId) writeDraft(threadId, text);
    }, 300);
    return () => clearTimeout(t);
  }, [text, threadId]);

  // Высота поля растёт с текстом, но не выше шести строк.
  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 152)}px`;
  }, [text]);

  const addFiles = useCallback(
    async (list: File[]) => {
      const startThreadId = threadRef.current;
      for (const f of list) {
        if (threadRef.current !== startThreadId) return;
        if (f.size > MAX_FILE_BYTES || isFileTooLarge(f.size)) {
          setOversizedNotice({ fileName: f.name, sizeBytes: f.size });
          setCloudModalOpen(true);
          setMenu(null);
          continue;
        }
        try {
          const prepared = await prepareFile(f, filesRef.current);
          if (threadRef.current !== startThreadId) return;
          filesRef.current = [...filesRef.current, prepared];
          setFiles((prev) => [...prev, prepared]);
        } catch (e) {
          if (threadRef.current !== startThreadId) return;
          onProblem(e instanceof FileProblem ? e.message : 'Не удалось добавить файл.');
        }
      }
    },
    [onProblem],
  );

  const handleAddCloudLink = useCallback(
    (draft: CloudLinkDraft) => {
      const providerMeta = getCloudProviderMeta(draft.provider);
      const metaParts = [providerMeta.label, draft.declaredSizeLabel].filter(Boolean);
      const att: ChatAttachment = {
        type: 'external_link',
        refId: `ext-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
        label: draft.name,
        meta: metaParts.join(' · ') || providerMeta.label,
        mime: 'text/x-uri',
        size: 0,
        storage: 'local',
        projectId: projectId ?? undefined,
        storageKind: 'external_link',
        externalUrl: draft.url,
        externalProvider: draft.provider,
        declaredSizeLabel: draft.declaredSizeLabel,
        accessNote: draft.accessNote,
        linkStatus: 'active',
      };
      setCloudLinks((prev) => [...prev, att]);
      setCloudModalOpen(false);
      setOversizedNotice(null);
      requestAnimationFrame(() => area.current?.focus());
    },
    [projectId],
  );

  useImperativeHandle(
    ref,
    () => ({
      addFiles: (l) => void addFiles(l),
      focus: () => area.current?.focus(),
      setText: (t) => {
        setText(t);
        requestAnimationFrame(() => {
          area.current?.focus();
          area.current?.setSelectionRange(t.length, t.length);
        });
      },
    }),
    [addFiles],
  );

  const filteredDiskFiles = useMemo(
    () =>
      filterProjectFiles(availableDiskFiles, {
        scope: diskScope,
        projectId,
        folder: diskFolder,
        query: diskQuery,
      }),
    [availableDiskFiles, diskScope, projectId, diskFolder, diskQuery],
  );

  const toggleDiskFile = (file: ProjectFileRecord) => {
    const chosenRevNum = revChoice[file.id] ?? file.currentRevision;
    const rev = file.revisions.find((r) => r.revision === chosenRevNum) ?? file.revisions[0];
    const key = `${file.id}:r${chosenRevNum}`;
    if (isExternalLinkRecord(file)) {
      const fileForRev: ProjectFileRecord = rev
        ? {
            ...file,
            currentRevision: chosenRevNum,
            revisions: [rev, ...file.revisions.filter((r) => r.revision !== chosenRevNum)],
            externalUrl: rev.externalUrl ?? file.externalUrl,
            externalProvider: rev.externalProvider ?? file.externalProvider,
            declaredSizeLabel: rev.declaredSizeLabel ?? file.declaredSizeLabel,
            accessNote: rev.accessNote ?? file.accessNote,
          }
        : file;
      const diskAtt = toChatAttachmentFromDisk(fileForRev);
      const attWithKey: ChatAttachment = { ...diskAtt, refId: key };
      setCloudLinks((prev) =>
        prev.some((x) => x.refId === key || (x.fileId === file.id && x.revision === chosenRevNum))
          ? prev.filter((x) => x.refId !== key && !(x.fileId === file.id && x.revision === chosenRevNum))
          : [...prev, attWithKey],
      );
      return;
    }
    setDiskFiles((prev) => {
      if (prev.some((x) => x.key === key)) {
        return prev.filter((x) => x.key !== key);
      }
      const sizeBytes = rev?.sizeBytes ?? 0;
      return [
        ...prev,
        {
          key,
          fileId: file.id,
          name: file.name,
          folder: file.folder,
          folderLabel: folderLabelOf(file.folder),
          revision: chosenRevNum,
          sizeBytes,
          sizeLabel: formatBytes(sizeBytes),
        },
      ];
    });
  };

  // ----- подсказки «@» и «#» -----
  const match: TriggerMatch | null = useMemo(() => {
    const m = triggerAt(text, caret);
    if (!m) return null;
    return suppress === `${m.start}:${m.trigger}` ? null : m;
  }, [text, caret, suppress]);

  const suggestions: Suggestion[] = useMemo(() => {
    if (!match) return [];
    if (match.trigger === '@') {
      return filterByNameQuery(
        participants.filter((p) => p.id !== meId),
        match.query,
      )
        .slice(0, 6)
        .map((p) => ({ key: p.id, label: p.name, hint: p.role, insert: `@${p.name}` }));
    }
    const q = match.query.toLowerCase().replace(/^з-?/, '');
    const out: Suggestion[] = [];
    for (const r of requests) {
      const n = requestNumberOf(r.code);
      if (n === null) continue;
      if (q && !String(n).includes(q) && !match.query.toLowerCase().startsWith('з')) continue;
      out.push({ key: `r${r.id}`, label: `#З-${n}`, hint: r.title, insert: `#З-${n}` });
    }
    const n0 = requests[0] ? Math.max(1, requests[0].items.length) : 0;
    for (let i = 1; i <= Math.min(n0, 4); i += 1) {
      if (!match.query || 'поз'.startsWith(match.query.toLowerCase().replace(/-.*$/, '').slice(0, 3))) {
        out.push({ key: `p${i}`, label: `#поз-${i}`, hint: 'Позиция заявки', insert: `#поз-${i}` });
      }
    }
    return out.slice(0, 6);
  }, [match, participants, requests, meId]);

  useEffect(() => setActive(0), [match?.query, match?.trigger]);

  const pick = (s: Suggestion) => {
    if (!match) return;
    const r = applySuggestion(text, match, caret, s.insert);
    setText(r.text);
    requestAnimationFrame(() => {
      area.current?.focus();
      area.current?.setSelectionRange(r.caret, r.caret);
      setCaret(r.caret);
    });
  };

  const diskBlock = useMemo(
    () => (diskFiles.length > 0 ? diskFiles.map(formatDiskAttachmentLine).join('\n') : ''),
    [diskFiles],
  );
  const composedText = useMemo(() => {
    const trimmed = text.trim();
    if (!diskBlock) return trimmed;
    return trimmed ? `${trimmed}\n${diskBlock}` : diskBlock;
  }, [text, diskBlock]);

  const canSend =
    (composedText.length > 0 || files.length > 0 || cloudLinks.length > 0 || reqAtt !== null) &&
    composedText.length <= MAX_TEXT_LENGTH;

  const submit = () => {
    if (!canSend) return;
    const names = tokenizeText(composedText, participants).filter((t) => t.kind === 'mention');
    const mentions = [...new Set(names.map((t) => (t.kind === 'mention' ? t.userId : '')).filter(Boolean))];
    const pendingAttachments: ChatAttachment[] = [
      ...(reqAtt ? [reqAtt] : []),
      ...cloudLinks,
    ];
    onSend({
      text: composedText,
      replyToId: replyTo?.id,
      mentions: mentions.length ? mentions : undefined,
      attachments: pendingAttachments.length > 0 ? pendingAttachments : undefined,
      files: files.length ? files : undefined,
    });
    setText('');
    setFiles([]);
    setDiskFiles([]);
    setCloudLinks([]);
    setReqAtt(null);
    setMenu(null);
    setCloudModalOpen(false);
    setOversizedNotice(null);
    writeDraft(threadId, '');
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (match && suggestions.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActive((a) => (a + 1) % suggestions.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActive((a) => (a - 1 + suggestions.length) % suggestions.length);
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        pick(suggestions[active]);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setSuppress(`${match.start}:${match.trigger}`);
        return;
      }
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      submit();
      return;
    }
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      submit();
      return;
    }
    if (e.key === 'Escape') {
      if (menu) setMenu(null);
      else if (replyTo) onCancelReply();
      return;
    }
    if (e.key === 'ArrowUp' && text === '' && !editing) {
      e.preventDefault();
      onEditLast();
    }
  };

  const onPaste = (e: React.ClipboardEvent) => {
    const list = Array.from(e.clipboardData.files);
    if (list.length > 0) {
      e.preventDefault();
      void addFiles(list);
    }
  };

  const listId = `chat-suggest-${threadId}`;
  const hasPendingChips = files.length > 0 || diskFiles.length > 0 || cloudLinks.length > 0 || reqAtt !== null;
  const effectivePlaceholder =
    placeholder ??
    (isAiMode
      ? 'Спросить Подручного ВЕЗА (СП 60, ВЕРОСА, подбор, расход/ΔP)...'
      : 'Написать сообщение (@упоминание, #система, #заявка)...');

  return (
    <div className="border-t border-[var(--line)] bg-[var(--side)] px-3 sm:px-4 py-2.5 relative">
      {/* Цитата ответа */}
      {replyTo && (
        <div className="mb-2 flex items-start gap-2 border-l-2 border-[var(--accent)] pl-2.5 text-[11px] bg-[var(--surface)] border border-[var(--line)] rounded-r-[6px] py-1.5 pr-1.5">
          <div className="min-w-0 flex-1">
            <p className="font-semibold text-[var(--accent-text)] truncate">Ответ: {replyTo.authorName}</p>
            <p className="text-[var(--text-2)] truncate">{replyTo.text}</p>
          </div>
          <button
            type="button"
            onClick={onCancelReply}
            aria-label="Отменить ответ"
            className="p-1 rounded-[4px] text-[var(--text-3)] hover:text-[var(--text)] hover:bg-[var(--hover)] cursor-pointer"
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Чипы выбранных вложений перед отправкой */}
      {hasPendingChips && (
        <ul className="mb-2 flex flex-wrap gap-1.5" aria-label="Вложения к сообщению">
          {reqAtt && (
            <li className="inline-flex items-center gap-1.5 rounded-[6px] border border-[var(--line-2)] bg-[var(--surface)] pl-2 pr-1 py-1 text-[11px] max-w-full">
              <FileText className="w-3.5 h-3.5 text-[var(--accent-text)] shrink-0" aria-hidden="true" />
              <span className="truncate font-medium text-[var(--text)]">{reqAtt.label}</span>
              <button
                type="button"
                onClick={() => setReqAtt(null)}
                aria-label={`Убрать ${reqAtt.label}`}
                className="p-0.5 rounded-[4px] text-[var(--text-3)] hover:text-[var(--text)] hover:bg-[var(--hover)] cursor-pointer"
              >
                <X className="w-3 h-3" aria-hidden="true" />
              </button>
            </li>
          )}

          {diskFiles.map((df) => (
            <li
              key={df.key}
              className="inline-flex items-center gap-1.5 rounded-[6px] border border-[var(--accent)]/40 bg-[var(--surface)] pl-2 pr-1 py-1 text-[11px] max-w-full"
            >
              <FolderOpen className="w-3.5 h-3.5 text-[var(--accent-text)] shrink-0" aria-hidden="true" />
              <span className="truncate max-w-[180px] font-medium text-[var(--text)]">{df.name}</span>
              <span className="px-1 py-0 rounded-[4px] bg-[var(--green-soft)] text-[var(--green-text)] font-mono-tech tabular-nums text-[10px] font-semibold shrink-0">
                ред. {df.revision}
              </span>
              <span className="text-[var(--text-3)] font-mono-tech tabular-nums shrink-0">{df.sizeLabel}</span>
              <button
                type="button"
                onClick={() => setDiskFiles((l) => l.filter((x) => x.key !== df.key))}
                aria-label={`Убрать ${df.name}`}
                className="p-0.5 rounded-[4px] text-[var(--text-3)] hover:text-[var(--text)] hover:bg-[var(--hover)] cursor-pointer"
              >
                <X className="w-3 h-3" aria-hidden="true" />
              </button>
            </li>
          ))}

          {cloudLinks.map((cl) => {
            const providerMeta = getCloudProviderMeta(cl.externalProvider);
            return (
              <li
                key={cl.refId}
                className="inline-flex items-center gap-1.5 rounded-[6px] border border-[var(--sky)]/35 bg-[var(--surface)] pl-2 pr-1 py-1 text-[11px] max-w-full"
              >
                <Cloud className="w-3.5 h-3.5 text-[var(--sky-text)] shrink-0" aria-hidden="true" />
                <span className="px-1.5 py-0 rounded-[4px] bg-[var(--sky-soft)] text-[var(--sky-text)] text-[10px] font-semibold shrink-0">
                  {providerMeta.shortLabel}
                </span>
                <span className="truncate max-w-[180px] font-medium text-[var(--text)]" title={cl.label}>
                  {cl.label}
                </span>
                {cl.declaredSizeLabel && (
                  <span className="text-[var(--text-3)] font-mono-tech tabular-nums shrink-0">
                    {cl.declaredSizeLabel}
                  </span>
                )}
                {cl.revision && (
                  <span className="px-1 py-0 rounded-[4px] bg-[var(--green-soft)] text-[var(--green-text)] font-mono-tech tabular-nums text-[10px] font-semibold shrink-0">
                    ред. {cl.revision}
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => setCloudLinks((l) => l.filter((x) => x.refId !== cl.refId))}
                  aria-label={`Убрать ссылку ${cl.label}`}
                  className="p-0.5 rounded-[4px] text-[var(--text-3)] hover:text-[var(--text)] hover:bg-[var(--hover)] cursor-pointer"
                >
                  <X className="w-3 h-3" aria-hidden="true" />
                </button>
              </li>
            );
          })}

          {files.map((f) => (
            <li
              key={f.id}
              className="inline-flex items-center gap-1.5 rounded-[6px] border border-[var(--line-2)] bg-[var(--surface)] pl-1.5 pr-1 py-1 text-[11px] max-w-full"
            >
              {f.preview ? (
                <img src={f.preview} alt="" className="w-6 h-6 object-cover rounded-[4px] shrink-0" />
              ) : (
                <Upload className="w-3.5 h-3.5 ml-0.5 text-[var(--text-3)] shrink-0" aria-hidden="true" />
              )}
              <span className="truncate max-w-[160px] font-medium text-[var(--text)]">{f.name}</span>
              <span className="text-[var(--text-3)] font-mono-tech tabular-nums shrink-0">{f.sizeLabel}</span>
              <span className="hidden sm:inline px-1 rounded-[4px] bg-[var(--accent-soft)] text-[var(--accent-text)] text-[10px] font-semibold shrink-0">
                → 06 Переписка
              </span>
              <button
                type="button"
                onClick={() => setFiles((l) => l.filter((x) => x.id !== f.id))}
                aria-label={`Убрать ${f.name}`}
                className="p-0.5 rounded-[4px] text-[var(--text-3)] hover:text-[var(--text)] hover:bg-[var(--hover)] cursor-pointer"
              >
                <X className="w-3 h-3" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}

      {/* Подсказки @упоминаний и #хэштегов */}
      {match && suggestions.length > 0 && (
        <ul
          id={listId}
          role="listbox"
          aria-label={match.trigger === '@' ? 'Упомянуть' : 'Хэштег'}
          className="absolute left-3 sm:left-4 bottom-full mb-1.5 z-20 w-[min(340px,calc(100%-24px))] rounded-[8px] border border-[var(--line-2)] bg-[var(--surface)] shadow-[var(--shadow-pop)] py-1"
        >
          {suggestions.map((s, i) => (
            <li key={s.key} role="option" aria-selected={i === active}>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(s)}
                className={`w-full text-left px-3 py-1.5 text-[12px] cursor-pointer ${
                  i === active ? 'bg-[var(--sel)]' : 'hover:bg-[var(--hover)]'
                }`}
              >
                <span className="font-semibold text-[var(--text)]">{s.label}</span>
                {s.hint && <span className="ml-2 text-[var(--text-3)] truncate">{s.hint}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}

      {/* Пикер «Из файлов проекта» (виртуальный диск veza_project_files_v1) */}
      {menu === 'disk' && (
        <div
          role="dialog"
          aria-label="Выбор файлов с виртуального диска проекта"
          className="absolute left-3 sm:left-4 right-3 sm:right-auto bottom-full mb-2 z-30 sm:w-[440px] rounded-[8px] border border-[var(--line-2)] bg-[var(--surface)] shadow-[var(--shadow-pop)] overflow-hidden"
        >
          <div className="px-3 py-2 border-b border-[var(--line)] bg-[var(--side)] flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              <HardDrive className="w-4 h-4 text-[var(--accent-text)] shrink-0" aria-hidden="true" />
              <span className="text-[12px] font-semibold text-[var(--text)] truncate">Из файлов проекта</span>
            </div>
            <button
              type="button"
              onClick={() => setMenu(null)}
              aria-label="Закрыть выбор файлов проекта"
              className="p-1 rounded-[4px] text-[var(--text-3)] hover:text-[var(--text)] hover:bg-[var(--hover)] cursor-pointer"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>

          <div className="p-2.5 border-b border-[var(--line)] space-y-2 bg-[var(--surface)]">
            <div className="flex items-center gap-1.5">
              {projectId && (
                <div className="inline-flex rounded-[6px] border border-[var(--line)] bg-[var(--side)] p-0.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => setDiskScope('project')}
                    className={`px-2 py-0.5 rounded-[4px] text-[11px] font-medium cursor-pointer ${
                      diskScope === 'project'
                        ? 'bg-[var(--accent-soft)] text-[var(--accent-text)] font-semibold'
                        : 'text-[var(--text-2)] hover:text-[var(--text)]'
                    }`}
                  >
                    Проект
                  </button>
                  <button
                    type="button"
                    onClick={() => setDiskScope('all')}
                    className={`px-2 py-0.5 rounded-[4px] text-[11px] font-medium cursor-pointer ${
                      diskScope === 'all'
                        ? 'bg-[var(--accent-soft)] text-[var(--accent-text)] font-semibold'
                        : 'text-[var(--text-2)] hover:text-[var(--text)]'
                    }`}
                  >
                    Все файлы
                  </button>
                </div>
              )}

              <select
                aria-label="Папка диска"
                value={diskFolder}
                onChange={(e) => setDiskFolder(e.target.value as ProjectFileFolder | 'all')}
                className="flex-1 min-w-0 h-7 px-2 text-[11px] rounded-[6px] border border-[var(--line-2)] bg-[var(--side)] text-[var(--text)] focus:outline-none focus:border-[var(--accent)]"
              >
                <option value="all">Все папки (01–06)</option>
                {PROJECT_DISK_FOLDERS.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="relative flex items-center">
              <Search className="w-3.5 h-3.5 absolute left-2.5 text-[var(--text-3)] pointer-events-none" aria-hidden="true" />
              <input
                type="search"
                value={diskQuery}
                onChange={(e) => setDiskQuery(e.target.value)}
                placeholder="Фильтр по имени, системе, коду заявки..."
                className="w-full h-7 pl-8 pr-2.5 text-[12px] rounded-[6px] border border-[var(--line-2)] bg-[var(--side)] text-[var(--text)] focus:outline-none focus:border-[var(--accent)]"
              />
            </div>
          </div>

          <div className="max-h-60 overflow-y-auto pane-scroll divide-y divide-[var(--line)]">
            {filteredDiskFiles.length === 0 ? (
              <div className="p-4 text-center text-[12px] text-[var(--text-2)]">
                <p className="font-medium text-[var(--text)]">Файлы не найдены</p>
                <p className="mt-1 text-[11px] text-[var(--text-3)]">
                  Загрузите файлы с компьютера в чат или в раздел «Файлы» — они появятся здесь автоматически.
                </p>
              </div>
            ) : (
              filteredDiskFiles.map((file) => {
                const chosenRevNum = revChoice[file.id] ?? file.currentRevision;
                const rev = file.revisions.find((r) => r.revision === chosenRevNum) ?? file.revisions[0];
                const key = `${file.id}:r${chosenRevNum}`;
                const isCloud = isExternalLinkRecord(file);
                const selected = isCloud
                  ? cloudLinks.some((x) => x.refId === key || (x.fileId === file.id && x.revision === chosenRevNum))
                  : diskFiles.some((x) => x.key === key);
                const cloudMeta = isCloud
                  ? getCloudProviderMeta(rev?.externalProvider ?? file.externalProvider)
                  : null;
                const cloudSize = rev?.declaredSizeLabel ?? file.declaredSizeLabel;

                return (
                  <div
                    key={file.id}
                    className={`px-3 py-2 flex items-center gap-2 transition-colors ${
                      selected ? 'bg-[var(--accent-soft)]/50' : 'hover:bg-[var(--hover)]'
                    }`}
                  >
                    {isCloud ? (
                      <Cloud className="w-4 h-4 text-[var(--sky-text)] shrink-0" aria-hidden="true" />
                    ) : (
                      <FileText className="w-4 h-4 text-[var(--text-3)] shrink-0" aria-hidden="true" />
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="text-[12px] font-semibold text-[var(--text)] truncate" title={file.name}>
                        {file.name}
                      </p>
                      <p className="text-[11px] text-[var(--text-3)] truncate">
                        {folderLabelOf(file.folder)}
                        {isCloud && cloudMeta
                          ? ` · ${cloudMeta.label}${cloudSize ? ` · ${cloudSize}` : ''}`
                          : rev
                            ? ` · ${formatBytes(rev.sizeBytes)}`
                            : ''}
                      </p>
                    </div>

                    {file.revisions.length > 1 ? (
                      <select
                        aria-label={`Ревизия файла ${file.name}`}
                        value={chosenRevNum}
                        onChange={(e) =>
                          setRevChoice((prev) => ({ ...prev, [file.id]: Number(e.target.value) }))
                        }
                        className="h-6 px-1.5 text-[11px] font-mono-tech tabular-nums rounded-[4px] border border-[var(--line-2)] bg-[var(--surface)] text-[var(--text)] shrink-0"
                      >
                        {file.revisions.map((r) => (
                          <option key={r.revision} value={r.revision}>
                            ред. {r.revision}
                            {r.revision === file.currentRevision ? ' (акт.)' : ''}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <span className="px-1.5 py-0.5 rounded-[4px] bg-[var(--green-soft)] text-[var(--green-text)] font-mono-tech tabular-nums text-[10px] font-semibold shrink-0">
                        ред. {file.currentRevision}
                      </span>
                    )}

                    <button
                      type="button"
                      onClick={() => toggleDiskFile(file)}
                      className={`h-7 px-2 rounded-[6px] text-[11px] font-semibold inline-flex items-center gap-1 shrink-0 cursor-pointer border ${
                        selected
                          ? 'bg-[var(--accent)] border-[var(--accent)] text-[var(--accent-on)]'
                          : 'bg-[var(--surface)] border-[var(--line-2)] text-[var(--text)] hover:bg-[var(--hover)]'
                      }`}
                    >
                      {selected ? (
                        <>
                          <Check className="w-3 h-3" aria-hidden="true" />
                          <span>Выбран</span>
                        </>
                      ) : (
                        <span>Прикрепить</span>
                      )}
                    </button>
                  </div>
                );
              })
            )}
          </div>

          <div className="px-3 py-2 border-t border-[var(--line)] bg-[var(--side)] flex items-center justify-between gap-2">
            <span className="text-[11px] text-[var(--text-3)]">
              Выбрано с диска:{' '}
              <strong className="font-mono-tech tabular-nums text-[var(--text)]">
                {diskFiles.length + cloudLinks.filter((cl) => Boolean(cl.fileId)).length}
              </strong>
            </span>
            <button
              type="button"
              onClick={() => {
                setMenu(null);
                area.current?.focus();
              }}
              className="h-7 px-2.5 rounded-[6px] bg-[var(--accent)] text-[var(--accent-on)] text-[11px] font-semibold hover:bg-[var(--accent-hover)] cursor-pointer"
            >
              Готово
            </button>
          </div>
        </div>
      )}

      {/* Основная строка ввода */}
      <div className="flex items-end gap-2">
        {/* Меню скрепки «Прикрепить файл» (Stitch Delivery G) */}
        <div className="relative shrink-0">
          <button
            type="button"
            onClick={() => setMenu((m) => (m === 'attach' ? null : 'attach'))}
            aria-label="Прикрепить файл"
            title="Прикрепить файл (с компьютера или из диска проекта)"
            aria-haspopup="menu"
            aria-expanded={menu === 'attach' || menu === 'disk'}
            className={`h-9 w-9 grid place-items-center rounded-[6px] border cursor-pointer ${
              menu === 'attach' || menu === 'disk' || hasPendingChips
                ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-text)]'
                : 'border-[var(--line-2)] bg-[var(--surface)] text-[var(--text-2)] hover:bg-[var(--hover)]'
            }`}
          >
            <Paperclip className="w-4 h-4" aria-hidden="true" />
          </button>

          {menu === 'attach' && (
            <div
              role="menu"
              className="absolute bottom-full mb-2 left-0 z-20 w-72 rounded-[8px] border border-[var(--line-2)] bg-[var(--surface)] shadow-[var(--shadow-pop)] overflow-hidden"
            >
              <div className="px-3 py-2 border-b border-[var(--line)] bg-[var(--side)] flex items-center justify-between gap-2">
                <span className="text-[12px] font-semibold text-[var(--text)]">Прикрепить файл</span>
                <span className="px-1.5 py-0.5 rounded-[4px] bg-[var(--accent-soft)] text-[var(--accent-text)] text-[10px] font-semibold">
                  → 06 Переписка
                </span>
              </div>

              <div className="p-1.5 flex flex-col gap-1">
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenu(null);
                    fileInput.current?.click();
                  }}
                  className="w-full text-left px-2.5 py-2 rounded-[6px] hover:bg-[var(--hover)] flex items-start gap-2.5 cursor-pointer"
                >
                  <Upload className="w-4 h-4 text-[var(--text-2)] mt-0.5 shrink-0" aria-hidden="true" />
                  <span className="min-w-0 flex-1">
                    <span className="block text-[12px] font-semibold text-[var(--text)]">
                      С компьютера (до {MAX_UPLOAD_LABEL})
                    </span>
                    <span className="block text-[11px] text-[var(--text-3)]">
                      до {MAX_UPLOAD_LABEL} на файл (до {Math.round(MAX_MESSAGE_BYTES / (1024 * 1024))} МБ всего, до {MAX_FILES} файлов) · автосохранение в диск
                    </span>
                  </span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => setMenu('disk')}
                  className="w-full text-left px-2.5 py-2 rounded-[6px] bg-[var(--accent-soft)]/50 hover:bg-[var(--accent-soft)] border border-[var(--accent)]/25 flex items-start gap-2.5 cursor-pointer"
                >
                  <FolderOpen className="w-4 h-4 text-[var(--accent-text)] mt-0.5 shrink-0" aria-hidden="true" />
                  <span className="min-w-0 flex-1">
                    <span className="block text-[12px] font-semibold text-[var(--accent-text)]">
                      С диска проекта
                    </span>
                    <span className="block text-[11px] text-[var(--text-2)]">
                      Виртуальный диск проекта · выбор ревизии
                    </span>
                  </span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenu(null);
                    setOversizedNotice(null);
                    setCloudModalOpen(true);
                  }}
                  className="w-full text-left px-2.5 py-2 rounded-[6px] bg-[var(--sky-soft)]/50 hover:bg-[var(--sky-soft)] border border-[var(--sky)]/35 flex items-start gap-2.5 cursor-pointer"
                >
                  <Link2 className="w-4 h-4 text-[var(--sky-text)] mt-0.5 shrink-0" aria-hidden="true" />
                  <span className="min-w-0 flex-1">
                    <span className="block text-[12px] font-semibold text-[var(--sky-text)]">
                      Прикрепить ссылку
                    </span>
                    <span className="block text-[11px] text-[var(--text-2)]">
                      Яндекс Диск, Google Диск, Облако Mail, OneDrive (&gt; {MAX_UPLOAD_LABEL})
                    </span>
                  </span>
                </button>
              </div>

              {requests.length > 0 && (
                <div className="border-t border-[var(--line)] p-1.5">
                  <p className="px-2 py-1 text-[11px] font-semibold text-[var(--text-3)]">Ссылка на заявку проекта</p>
                  {requests.slice(0, 5).map((r) => (
                    <button
                      key={r.id}
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setReqAtt({
                          type: 'request',
                          refId: r.id,
                          label: `${r.code} · ${r.title.slice(0, 40)}`,
                          meta: `${r.items.length} поз.`,
                        });
                        setMenu(null);
                        area.current?.focus();
                      }}
                      className="w-full text-left px-2 py-1.5 rounded-[5px] text-[12px] text-[var(--text)] hover:bg-[var(--hover)] truncate cursor-pointer"
                    >
                      <span className="font-mono-tech font-medium text-[var(--accent-text)]">{r.code}</span>
                      <span className="text-[var(--text-2)]"> — {r.title}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          <input
            ref={fileInput}
            type="file"
            multiple
            hidden
            onChange={(e) => {
              void addFiles(Array.from(e.target.files ?? []));
              e.target.value = '';
            }}
          />
        </div>

        {/* Шаблоны сообщений */}
        <div className="relative shrink-0">
          <button
            type="button"
            onClick={() => setMenu((m) => (m === 'templates' ? null : 'templates'))}
            aria-label="Шаблоны сообщений"
            title="Быстрые инженерные шаблоны"
            aria-haspopup="menu"
            aria-expanded={menu === 'templates'}
            className={`h-9 w-9 grid place-items-center rounded-[6px] border cursor-pointer ${
              menu === 'templates'
                ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-text)]'
                : 'border-[var(--line-2)] bg-[var(--surface)] text-[var(--text-2)] hover:bg-[var(--hover)]'
            }`}
          >
            <ListPlus className="w-4 h-4" aria-hidden="true" />
          </button>
          {menu === 'templates' && (
            <div
              role="menu"
              className="absolute bottom-full mb-2 left-0 z-20 w-72 rounded-[8px] border border-[var(--line-2)] bg-[var(--surface)] shadow-[var(--shadow-pop)] py-1"
            >
              <p className="px-3 py-1.5 text-[11px] font-semibold text-[var(--text-3)] border-b border-[var(--line)]">
                Быстрые шаблоны
              </p>
              {TEMPLATES.map((t) => (
                <button
                  key={t}
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setText((cur) => (cur ? `${cur}\n${t}` : t));
                    setMenu(null);
                    area.current?.focus();
                  }}
                  className="w-full text-left px-3 py-2 text-[12px] text-[var(--text)] hover:bg-[var(--hover)] cursor-pointer"
                >
                  {t}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Поле ввода */}
        <label htmlFor={`chat-input-${threadId}`} className="sr-only">
          Сообщение
        </label>
        <textarea
          ref={area}
          id={`chat-input-${threadId}`}
          rows={1}
          value={text}
          maxLength={MAX_TEXT_LENGTH + 200}
          onChange={(e) => {
            setText(e.target.value);
            setCaret(e.target.selectionStart ?? e.target.value.length);
            setSuppress(null);
          }}
          onSelect={(e) => setCaret((e.target as HTMLTextAreaElement).selectionStart ?? 0)}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          placeholder={effectivePlaceholder}
          title="Enter — отправить, Shift+Enter — новая строка"
          aria-describedby={`chat-hint-${threadId}`}
          aria-autocomplete="list"
          aria-controls={match && suggestions.length ? listId : undefined}
          className="flex-1 min-w-0 resize-none px-3 py-2 text-[13px] leading-5 bg-[var(--surface)] text-[var(--text)] border border-[var(--line-2)] rounded-[6px] focus:outline-none focus:border-[var(--accent)] placeholder:text-[var(--text-3)]"
          style={{ maxHeight: 152 }}
        />

        {/* Кнопка «Отправить» */}
        <button
          type="button"
          onClick={submit}
          disabled={!canSend}
          aria-label="Отправить"
          className="h-9 px-3.5 inline-flex items-center gap-1.5 text-[13px] font-medium text-[var(--accent-on)] bg-[var(--accent)] hover:bg-[var(--accent-hover)] disabled:opacity-45 disabled:cursor-not-allowed rounded-[6px] cursor-pointer shrink-0"
        >
          <Send className="w-3.5 h-3.5" aria-hidden="true" />
          <span className="hidden sm:inline">Отправить</span>
        </button>
      </div>

      <p id={`chat-hint-${threadId}`} className="sr-only">
        Enter отправляет сообщение, Shift+Enter переносит строку, стрелка вверх в пустом поле правит последнее своё сообщение.
      </p>

      {composedText.length > MAX_TEXT_LENGTH - 400 && (
        <p
          className={`mt-1 text-[11px] font-mono-tech tabular-nums text-right ${
            composedText.length > MAX_TEXT_LENGTH ? 'text-[var(--rose-text)]' : 'text-[var(--text-3)]'
          }`}
        >
          {composedText.length} / {MAX_TEXT_LENGTH}
        </p>
      )}

      <CloudLinkModal
        open={cloudModalOpen}
        mode="create"
        oversizedNotice={oversizedNotice}
        onClose={() => {
          setCloudModalOpen(false);
          setOversizedNotice(null);
        }}
        onSubmit={handleAddCloudLink}
      />
    </div>
  );
});
