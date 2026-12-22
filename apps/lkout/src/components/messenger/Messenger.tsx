import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ChevronLeft,
  Download,
  ExternalLink,
  MessageSquare,
  Pin,
  Search,
  WifiOff,
  X,
} from 'lucide-react';
import type { HashtagRef } from '@veza/core';
import { createChatTopic, fetchChatThreads, searchChat } from '../../api';
import type { ChatSearchHit } from '../../api/chat';
import { canEditMessage, unreadMessages, type SyncMessage } from '../../../server/chatModel';
import type {
  ChatAttachment,
  ChatThread,
  HvacProject,
  ProjectFileCategory,
  ProjectFileRecord,
  SelectionRequest,
  UserProfile,
} from '../../types/hvac';
import { buildRows, requestNumberOf, type FeedRow } from '../../utils/chatView';
import { addExternalLinkRevision, addFileRevision, routeFolderForSource } from '../../utils/projectFiles';
import { Composer, PROJECT_FILES_STORAGE_KEY, type ComposerHandle } from './Composer';
import { downloadAttachment, loadAttachmentBlob, type PreparedFile } from './files';
import { HelperView, type HelperTarget } from './Helper';
import { MessageItem, type ItemActions } from './MessageItem';
import {
  ThreadList,
  type ListFilter,
  type MsgSection,
} from './ThreadList';
import type { SendInput } from './useThreadSync';
import { useThreadSync } from './useThreadSync';
import { VirtualFeed, type FeedHandle, type ViewportInfo } from './VirtualFeed';

export interface MessengerProps {
  threads: ChatThread[];
  projects: HvacProject[];
  requests: SelectionRequest[];
  currentUser: Pick<UserProfile, 'id' | 'name' | 'initials' | 'roleLabel'>;
  activeThreadId: string;
  prefillMessage?: string | null;
  onConsumePrefill?: () => void;
  onSelectThread: (threadId: string) => void;
  /** Открыть заявку (и позицию в ней) в соседней панели. */
  onOpenRequest: (requestId: string, position?: number) => void;
  /** Прочитанное изменилось: обновить метки непрочитанного в кабинете. */
  onChanged: () => void;
  /** Опциональный список файлов виртуального диска проекта. */
  projectFiles?: ProjectFileRecord[];
  /** Опциональный колбэк при автоиндексации вложений из чата. */
  onProjectFilesChange?: (next: ProjectFileRecord[]) => void;
  /** Опциональный начальный раздел сообщений. */
  initialSection?: MsgSection;
  /** Опциональный активный проект кабинета. */
  activeProjectId?: string;
}

const NARROW_PX = 768;
const SUMMARY_POLL_MS = 15_000;
function isSupportBackendThread(t: ChatThread): boolean {
  return t.topicKind === 'support';
}

function inferFileCategory(name: string, mime: string): ProjectFileCategory {
  const lower = name.toLowerCase();
  if (/\.(dwg|dxf|rvt|rfa|ifc|png|jpe?g|webp|gif)$/.test(lower) || mime.startsWith('image/')) {
    return 'drawing';
  }
  if (/\.(xlsx|xls|csv)$/.test(lower)) {
    return 'spec';
  }
  if (/кп|kp|ткп/i.test(lower)) {
    return 'kp';
  }
  if (/расч|calc/i.test(lower)) {
    return 'calc';
  }
  return 'other';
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

export const Messenger: React.FC<MessengerProps> = ({
  threads,
  projects,
  requests,
  currentUser,
  activeThreadId,
  prefillMessage,
  onConsumePrefill,
  onSelectThread,
  onOpenRequest,
  onChanged,
  projectFiles,
  onProjectFilesChange,
  initialSection,
  activeProjectId,
}) => {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const feedRef = useRef<FeedHandle | null>(null);
  const composerRef = useRef<ComposerHandle | null>(null);
  const prevPropThreadRef = useRef<string>(activeThreadId);

  const [height, setHeight] = useState<number>(580);
  const [narrow, setNarrow] = useState(false);
  const [mobileView, setMobileView] = useState<'list' | 'conv'>('list');
  const [summaries, setSummaries] = useState<ChatThread[]>(threads);

  const [activeSection, setActiveSection] = useState<MsgSection>(() => {
    if (initialSection) return initialSection;
    if (typeof window !== 'undefined') {
      const h = (window.location.hash || '').replace('#', '');
      if (h === 'support' || h === 'ai' || h === 'project') return h;
    }
    return 'project';
  });

  const [selectedProjectId, setSelectedProjectId] = useState<string>(() => {
    if (activeProjectId) return activeProjectId;
    const activeT = threads.find((t) => t.id === activeThreadId);
    if (activeT?.projectId) return activeT.projectId;
    return projects[0]?.id ?? 'all';
  });

  const me = useMemo(
    () => ({ id: currentUser.id, name: currentUser.name, initials: currentUser.initials, role: currentUser.roleLabel }),
    [currentUser.id, currentUser.name, currentUser.initials, currentUser.roleLabel],
  );

  const activeProjectObj = useMemo(
    () => projects.find((p) => p.id === selectedProjectId) ?? projects[0],
    [projects, selectedProjectId],
  );
  const [helperTarget, setHelperTarget] = useState<HelperTarget>('chat');

  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<ListFilter>('all');
  const [globalHits, setGlobalHits] = useState<ChatSearchHit[]>([]);
  const [globalSearching, setGlobalSearching] = useState(false);

  const [searchOpen, setSearchOpen] = useState(false);
  const [inQuery, setInQuery] = useState('');
  const [inHits, setInHits] = useState<ChatSearchHit[]>([]);
  const [pinsOpen, setPinsOpen] = useState(false);
  const [pinIdx, setPinIdx] = useState(0);

  const [replyTo, setReplyTo] = useState<SyncMessage | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editText, setEditText] = useState('');
  const [confirmDelete, setConfirmDelete] = useState<SyncMessage | null>(null);
  const [actionsId, setActionsId] = useState<string | null>(null);
  const [flashKey, setFlashKey] = useState<string | null>(null);
  const [jumpKey, setJumpKey] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [lightbox, setLightbox] = useState<{ label: string; url: string | null; error?: string } | null>(null);
  const lightboxReqIdRef = useRef(0);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      lightboxReqIdRef.current += 1;
    };
  }, []);
  const closeLightbox = () => {
    lightboxReqIdRef.current += 1;
    setLightbox(null);
  };
  const [dragging, setDragging] = useState(false);
  const [now, setNow] = useState(() => new Date());
  const [view, setView] = useState<{ atBottom: boolean; maxSeq: number; unreadAbove: boolean; unreadBelow: number }>({
    atBottom: true,
    maxSeq: 0,
    unreadAbove: false,
    unreadBelow: 0,
  });

  // Синхронизация при внешнем переключении activeThreadId из кабинета (например, из заявки)
  useEffect(() => {
    if (activeThreadId && activeThreadId !== prevPropThreadRef.current) {
      prevPropThreadRef.current = activeThreadId;
      const target = summaries.find((t) => t.id === activeThreadId) ?? threads.find((t) => t.id === activeThreadId);
      if (target) {
        setActiveSection(isSupportBackendThread(target) ? 'support' : 'project');
        if (target.projectId) setSelectedProjectId(target.projectId);
        setMobileView('conv');
      }
    }
  }, [activeThreadId, summaries, threads]);

  useEffect(() => {
    if (activeProjectId && projects.some((p) => p.id === activeProjectId)) {
      setSelectedProjectId(activeProjectId);
    }
  }, [activeProjectId, projects]);

  const { projectBackendAll, supportBackendAll } = useMemo(() => {
    const proj: ChatThread[] = [];
    const sup: ChatThread[] = [];
    for (const t of summaries) {
      if (isSupportBackendThread(t)) sup.push(t);
      else proj.push(t);
    }
    return { projectBackendAll: proj, supportBackendAll: sup };
  }, [summaries]);

  const backendActiveId = summaries.some((t) => t.id === activeThreadId) ? activeThreadId : (summaries[0]?.id ?? '');
  const summary = summaries.find((t) => t.id === backendActiveId) ?? null;
  const full = threads.find((t) => t.id === backendActiveId) ?? summary;

  const onReadChange = useCallback(() => {
    onChanged();
    void fetchChatThreads()
      .then((l) => setSummaries((prev) => mergeSummaries(prev, l)))
      .catch(() => undefined);
  }, [onChanged]);

  const sync = useThreadSync(full, me, onReadChange);
  const thread = summary;
  const closed = Boolean(sync.meta.closedAt ?? thread?.closedAt);
  const participants = thread?.participants ?? full?.participants ?? [];

  // ----- размеры -----
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return undefined;
    const scroller = el.closest('.overflow-y-auto') as HTMLElement | null;
    const measure = () => {
      setNarrow(el.clientWidth < NARROW_PX);
      if (scroller) {
        const cs = getComputedStyle(scroller);
        const h = scroller.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
        setHeight(Math.max(500, Math.floor(h)));
      } else {
        setHeight(Math.max(500, window.innerHeight - 200));
      }
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    if (scroller) ro.observe(scroller);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(t);
  }, []);

  // ----- список тем -----
  useEffect(() => {
    setSummaries((prev) => mergeSummaries(prev, threads));
  }, [threads]);

  useEffect(() => {
    let stop = false;
    const tick = () => {
      if (stop || document.hidden) return;
      fetchChatThreads()
        .then((l) => !stop && setSummaries((prev) => mergeSummaries(prev, l)))
        .catch(() => undefined);
    };
    const t = setInterval(tick, SUMMARY_POLL_MS);
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, []);

  // Поиск по всем темам (бэкенд).
  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setGlobalHits([]);
      setGlobalSearching(false);
      return undefined;
    }
    setGlobalSearching(true);
    let cancelled = false;
    const t = setTimeout(() => {
      searchChat(q)
        .then((h) => !cancelled && setGlobalHits(h))
        .catch(() => !cancelled && setGlobalHits([]))
        .finally(() => !cancelled && setGlobalSearching(false));
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [query]);

  // Поиск внутри темы.
  useEffect(() => {
    const q = inQuery.trim();
    if (!searchOpen || !backendActiveId || (q.length < 2 && !q.startsWith('#'))) {
      setInHits([]);
      return undefined;
    }
    let cancelled = false;
    const t = setTimeout(() => {
      searchChat(q, backendActiveId)
        .then((h) => !cancelled && setInHits(h))
        .catch(() => !cancelled && setInHits([]));
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [inQuery, searchOpen, backendActiveId]);

  // Смена темы сбрасывает временное состояние.
  useEffect(() => {
    setReplyTo(null);
    setEditingId(null);
    setSearchOpen(false);
    setInQuery('');
    setPinsOpen(false);
    setPinIdx(0);
    setActionsId(null);
    setConfirmDelete(null);
    setView({ atBottom: true, maxSeq: 0, unreadAbove: false, unreadBelow: 0 });
  }, [backendActiveId]);

  // Предзаполнение текста (например, из расчёта).
  useEffect(() => {
    if (prefillMessage) {
      composerRef.current?.setText(prefillMessage);
      onConsumePrefill?.();
    }
  }, [prefillMessage, onConsumePrefill, backendActiveId]);

  const toastTimerRef = useRef<number | null>(null);
  const flashTimerRef = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
      if (flashTimerRef.current !== null) window.clearTimeout(flashTimerRef.current);
    },
    [],
  );

  const showToast = useCallback((text: string) => {
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    setToast(text);
    toastTimerRef.current = window.setTimeout(() => {
      toastTimerRef.current = null;
      setToast((t) => (t === text ? null : t));
    }, 4500);
  }, []);

  /** Единая последовательная автоиндексация файлов с ПК и облачных ссылок из переписки в виртуальный диск (06 Переписка и вложения). */
  const indexChatMessageAssets = useCallback(
    (
      uploaded: PreparedFile[] | undefined,
      attachments: ChatAttachment[] | undefined,
      meta: { id: string; subject: string; projectId?: string | null; hashtag?: string },
    ): ChatAttachment[] | undefined => {
      const filesToIndex = uploaded ?? [];
      const externalAtts = (attachments ?? []).filter(
        (a) =>
          (a.type === 'external_link' || a.storageKind === 'external_link' || Boolean(a.externalUrl)) &&
          Boolean(a.externalUrl),
      );
      if (filesToIndex.length === 0 && externalAtts.length === 0) return attachments;

      try {
        const base: ProjectFileRecord[] =
          projectFiles && projectFiles.length > 0 ? [...projectFiles] : readStoredProjectFiles();
        const folder = routeFolderForSource('chat');
        const nowIso = new Date().toISOString();
        let updated = base;
        let filesAdded = 0;

        for (const f of filesToIndex) {
          updated = addFileRevision(updated, {
            id: `pf-chat-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
            projectId: meta.projectId ?? null,
            folder,
            category: inferFileCategory(f.name, f.mime),
            name: f.name,
            mime: f.mime,
            sizeBytes: f.size,
            authorName: currentUser.name,
            storageKey: `chat:${meta.id}:${f.id}`,
            nowIso,
            comment: `Вложение из переписки: ${meta.subject}`,
            requestCode: meta.hashtag,
          });
          filesAdded += 1;
        }

        const addedLinkNames: string[] = [];
        const indexedByRef = new Map<string, ProjectFileRecord>();

        for (const att of externalAtts) {
          if (!att.externalUrl) continue;
          const existingOnDisk = att.fileId ? updated.find((f) => f.id === att.fileId) : undefined;
          if (existingOnDisk) {
            indexedByRef.set(att.refId, existingOnDisk);
            continue;
          }
          const res = addExternalLinkRevision(updated, {
            projectId: att.projectId ?? meta.projectId ?? null,
            folder,
            name: att.label,
            externalUrl: att.externalUrl,
            declaredSizeLabel: att.declaredSizeLabel,
            accessNote: att.accessNote,
            authorName: currentUser.name,
            nowIso,
            comment: `Ссылка из переписки: ${meta.subject}`,
            requestCode: meta.hashtag,
          });
          updated = res.files;
          addedLinkNames.push(res.record.name);
          indexedByRef.set(att.refId, res.record);
        }

        if (filesAdded > 0 || addedLinkNames.length > 0) {
          try {
            window.localStorage.setItem(PROJECT_FILES_STORAGE_KEY, JSON.stringify(updated));
          } catch {
            // Не блокируем отправку сообщения, если localStorage переполнен или недоступен.
          }
          onProjectFilesChange?.(updated);
          window.dispatchEvent(new CustomEvent('veza:project-files-updated'));

          if (filesAdded > 0 && addedLinkNames.length > 0) {
            showToast(
              `Файлы (${filesAdded}) и ссылки (${addedLinkNames.length}) сохранены в «06 Переписка и вложения».`,
            );
          } else if (filesAdded > 0) {
            showToast(
              filesAdded === 1
                ? `Файл «${filesToIndex[0].name}» сохранён в «06 Переписка и вложения».`
                : `Файлы (${filesAdded}) сохранены в «06 Переписка и вложения».`,
            );
          } else {
            showToast(
              addedLinkNames.length === 1
                ? `Ссылка «${addedLinkNames[0]}» сохранена в «06 Переписка и вложения».`
                : `Ссылки (${addedLinkNames.length}) сохранены в «06 Переписка и вложения».`,
            );
          }
        }

        if (!attachments || indexedByRef.size === 0) return attachments;

        return attachments.map((att) => {
          const rec = indexedByRef.get(att.refId);
          if (!rec) return att;
          return {
            ...att,
            type: 'external_link',
            storageKind: 'external_link',
            fileId: att.fileId ?? rec.id,
            revision: att.revision ?? rec.currentRevision,
            externalUrl: att.externalUrl ?? rec.externalUrl,
            externalProvider: att.externalProvider ?? rec.externalProvider,
            declaredSizeLabel: att.declaredSizeLabel ?? rec.declaredSizeLabel,
            accessNote: att.accessNote ?? rec.accessNote,
            linkStatus: att.linkStatus ?? rec.linkStatus ?? 'active',
          };
        });
      } catch {
        return attachments;
      }
    },
    [currentUser.name, onProjectFilesChange, projectFiles, showToast],
  );

  // ----- переключение 3 разделов и создание обсуждений -----
  const handleSelectSection = useCallback(
    (sec: MsgSection) => {
      setActiveSection(sec);
      if (sec === 'ai') return;
      const list =
        sec === 'support'
          ? supportBackendAll
          : projectBackendAll.filter((t) => selectedProjectId === 'all' || t.projectId === selectedProjectId);
      if (list[0] && !list.some((t) => t.id === backendActiveId)) onSelectThread(list[0].id);
    },
    [projectBackendAll, supportBackendAll, selectedProjectId, backendActiveId, onSelectThread],
  );

  const createTopic = useCallback(
    async (title: string, kind: 'support' | 'discussion'): Promise<boolean> => {
      const projectId = activeProjectObj?.id;
      if (!projectId) {
        showToast('Сначала создайте проект: тема относится к проекту.');
        return false;
      }
      try {
        const created = await createChatTopic({ projectId, title, kind });
        setSummaries((prev) => [created, ...prev.filter((t) => t.id !== created.id)]);
        setSelectedProjectId(projectId);
        onSelectThread(created.id);
        setMobileView('conv');
        onChanged();
        return true;
      } catch (e) {
        showToast(e instanceof Error && e.message ? e.message : 'Не удалось создать тему.');
        return false;
      }
    },
    [activeProjectObj?.id, onSelectThread, onChanged, showToast],
  );

  // ----- строки ленты -----
  const messages = sync.loadedFor === backendActiveId ? sync.state.messages : [];

  const rows = useMemo(
    () =>
      buildRows(messages, {
        now,
        unreadFromSeq: sync.openUnread.fromSeq,
        unreadCount: sync.openUnread.count,
      }),
    [messages, now, sync.openUnread.fromSeq, sync.openUnread.count],
  );
  const scope = useMemo(() => ({ viewerId: me.id }), [me.id]);

  const clockNow = () => Date.now() + sync.clockOffsetMs;

  const onViewport = useCallback(
    (v: ViewportInfo) => {
      let maxSeq = 0;
      let unreadIdx = -1;
      for (let i = Math.max(0, v.first); i <= Math.min(rows.length - 1, v.last); i += 1) {
        const r = rows[i];
        if (r.kind === 'message' || r.kind === 'system') maxSeq = Math.max(maxSeq, r.message.seq ?? 0);
      }
      unreadIdx = rows.findIndex((r) => r.kind === 'unread');
      const below = unreadMessages(messages, maxSeq, scope).length;
      setView({ atBottom: v.atBottom, maxSeq, unreadAbove: unreadIdx >= 0 && unreadIdx < v.first, unreadBelow: below });
      if (maxSeq > 0 && !document.hidden) sync.markReadUpTo(maxSeq);
    },
    // sync.markReadUpTo устойчив
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rows, messages, scope, sync.markReadUpTo],
  );

  useEffect(() => {
    const on = () => {
      if (!document.hidden && view.maxSeq > 0) sync.markReadUpTo(view.maxSeq);
    };
    document.addEventListener('visibilitychange', on);
    return () => document.removeEventListener('visibilitychange', on);
  }, [view.maxSeq, sync]);

  // ----- переходы -----
  const [pendingJump, setPendingJump] = useState<{ threadId: string; messageId: string; seq: number } | null>(null);

  useEffect(() => {
    if (!pendingJump || sync.loadedFor !== pendingJump.threadId) return;
    let cancelled = false;
    const { messageId, seq } = pendingJump;
    setPendingJump(null);
    void sync
      .ensureLoaded(seq)
      .then((ok) => {
        if (cancelled) return;
        if (ok) setJumpKey(messageId);
        else showToast('Сообщение недоступно.');
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [pendingJump, sync, showToast]);

  useEffect(() => {
    if (!jumpKey) return;
    if (rows.some((r) => r.key === jumpKey)) {
      feedRef.current?.scrollToKey(jumpKey, 'center');
      setFlashKey(jumpKey);
      if (flashTimerRef.current !== null) window.clearTimeout(flashTimerRef.current);
      const targetKey = jumpKey;
      flashTimerRef.current = window.setTimeout(() => {
        flashTimerRef.current = null;
        setFlashKey((k) => (k === targetKey ? null : k));
      }, 1800);
      setJumpKey(null);
    }
  }, [jumpKey, rows]);

  const jumpToMessage = useCallback(
    async (id: string, seq?: number) => {
      const inList = messages.find((m) => m.id === id);
      if (!inList && seq !== undefined) {
        const ok = await sync.ensureLoaded(seq);
        if (!ok) {
          showToast('Сообщение недоступно.');
          return;
        }
      } else if (!inList) {
        showToast('Сообщение недоступно.');
        return;
      }
      setJumpKey(id);
    },
    [messages, sync, showToast],
  );

  const jumpToHit = useCallback(
    async (h: ChatSearchHit) => {
      if (h.threadId !== backendActiveId) {
        const target = summaries.find((t) => t.id === h.threadId);
        if (target) setActiveSection(isSupportBackendThread(target) ? 'support' : 'project');
        onSelectThread(h.threadId);
        setMobileView('conv');
        setPendingJump({ threadId: h.threadId, messageId: h.messageId, seq: h.seq });
        return;
      }
      await jumpToMessage(h.messageId, h.seq);
    },
    [backendActiveId, summaries, jumpToMessage, onSelectThread],
  );

  const toBottom = useCallback(async () => {
    if (sync.state.hasMoreAfter) await sync.jumpToLatest();
    feedRef.current?.scrollToBottom();
  }, [sync]);

  const openRequestByNumber = (n: number, position?: number) => {
    const pid = thread?.projectId;
    const req =
      requests.find((r) => requestNumberOf(r.code) === n && (!pid || r.projectId === pid)) ??
      requests.find((r) => requestNumberOf(r.code) === n);
    if (!req) {
      showToast(`Заявка №${n} в этом проекте не найдена.`);
      return;
    }
    onOpenRequest(req.id, position);
  };

  const onHashtag = (ref: HashtagRef, raw: string) => {
    if (ref.kind === 'request') openRequestByNumber(ref.number);
    else if (ref.kind === 'position') {
      const rid = thread?.requestId ?? requests[0]?.id;
      if (rid) onOpenRequest(rid, ref.number);
      else showToast('У этой темы нет заявки, позицию открыть нельзя.');
    } else {
      setSearchOpen(true);
      setInQuery(raw);
    }
  };

  // ----- действия над сообщениями -----
  const actions: ItemActions = {
    onReply: (m) => {
      setReplyTo(m);
      composerRef.current?.focus();
    },
    onPin: async (m) => {
      const err = await sync.pin(m.id, !m.pinnedAt);
      if (err) showToast(err);
    },
    onCopy: (m) => {
      void navigator.clipboard?.writeText(m.text).then(
        () => showToast('Текст скопирован.'),
        () => showToast('Не удалось скопировать.'),
      );
    },
    onEdit: (m) => {
      setEditingId(m.id);
      setEditText(m.text);
    },
    onDelete: (m) => setConfirmDelete(m),
    onRetry: sync.retry,
    onDiscard: sync.discard,
    onJumpTo: (id) => {
      const target = messages.find((m) => m.id === id);
      const src = messages.find((m) => m.replyToId === id);
      void jumpToMessage(id, target?.seq ?? src?.replyPreview?.seq);
    },
    onOpenRequest: (id, pos) => onOpenRequest(id, pos),
    onHashtag,
    onOpenImage: (a) => {
      const reqId = ++lightboxReqIdRef.current;
      if (a.preview) {
        setLightbox({ label: a.label, url: a.preview });
        return;
      }
      setLightbox({ label: a.label, url: null });
      loadAttachmentBlob(a.refId, {
        storage: a.storage,
        projectId: a.projectId,
        name: a.label,
        mime: a.mime,
      }).then(
        (f) => {
          if (!mountedRef.current || lightboxReqIdRef.current !== reqId) {
            if (f.url && f.url.startsWith('blob:')) URL.revokeObjectURL(f.url);
            return;
          }
          setLightbox({ label: a.label, url: f.url });
        },
        () => {
          if (!mountedRef.current || lightboxReqIdRef.current !== reqId) return;
          setLightbox({ label: a.label, url: null, error: 'Не удалось открыть изображение.' });
        },
      );
    },
    onDownload: (a) => {
      downloadAttachment(a.refId, {
        storage: a.storage,
        projectId: a.projectId,
        name: a.label,
        mime: a.mime,
      }).catch(() => showToast('Файл сохранён в папке «06 Переписка и вложения».'));
    },
    onToggleActions: (id) => setActionsId((cur) => (cur === id ? null : id)),
  };

  useEffect(
    () => () => {
      if (lightbox?.url && lightbox.url.startsWith('blob:')) URL.revokeObjectURL(lightbox.url);
    },
    [lightbox?.url],
  );

  const startEditLast = () => {
    const last = [...messages]
      .reverse()
      .find((m) => m.authorId === me.id && canEditMessage(m, me.id, clockNow()) && m.text);
    if (last) actions.onEdit(last);
  };

  const submitEdit = async () => {
    if (!editingId) return;
    const id = editingId;
    const original = messages.find((m) => m.id === id);
    setEditingId(null);
    if (!original || editText.trim() === original.text) return;

    const err = await sync.edit(id, editText);
    if (err) showToast(err);
  };

  const editor = (
    <div className="space-y-1.5 min-w-[220px]">
      <label htmlFor="chat-edit" className="sr-only">
        Изменить сообщение
      </label>
      <textarea
        id="chat-edit"
        autoFocus
        value={editText}
        onChange={(e) => setEditText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            setEditingId(null);
          } else if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            void submitEdit();
          }
        }}
        rows={Math.min(8, Math.max(2, editText.split('\n').length))}
        className="w-full resize-none px-2.5 py-1.5 text-[13px] bg-[var(--surface)] text-[var(--text)] border border-[var(--line-2)] rounded-[6px] focus:outline-none focus:border-[var(--accent)]"
      />
      <div className="flex items-center gap-2 text-[11px] text-[var(--text-3)]">
        <button
          type="button"
          onClick={() => void submitEdit()}
          className="px-2.5 py-1 rounded-[5px] bg-[var(--accent)] text-[var(--accent-on)] font-semibold cursor-pointer"
        >
          Сохранить
        </button>
        <button
          type="button"
          onClick={() => setEditingId(null)}
          className="px-2.5 py-1 rounded-[5px] border border-[var(--line-2)] bg-[var(--surface)] text-[var(--text-2)] hover:bg-[var(--hover)] cursor-pointer"
        >
          Отмена
        </button>
        <span>Enter — сохранить, Esc — отмена</span>
      </div>
    </div>
  );

  const renderRow = (row: FeedRow) => {
    switch (row.kind) {
      case 'day':
        return (
          <div className="flex justify-center py-2.5">
            <span className="px-2.5 py-0.5 rounded-[4px] text-[11px] font-medium text-[var(--text-2)] bg-[var(--side)] border border-[var(--line)]">
              {row.label}
            </span>
          </div>
        );
      case 'unread':
        return (
          <div
            className="flex items-center gap-3 px-4 py-2 text-[11px] font-semibold text-[var(--accent-text)]"
            role="separator"
            aria-label="Новые сообщения"
          >
            <span className="flex-1 h-px bg-[var(--accent)]/40" />
            <span>Новые сообщения{row.count > 0 ? ` · ${row.count}` : ''}</span>
            <span className="flex-1 h-px bg-[var(--accent)]/40" />
          </div>
        );
      case 'system':
        return <p className="px-4 py-2 text-center text-[11px] text-[var(--text-3)]">{row.message.text}</p>;
      default: {
        const m = row.message;
        return (
          <MessageItem
            message={m}
            continued={row.continued}
            endsGroup={row.endsGroup}
            meId={me.id}
            peerReadSeq={sync.meta.peerReadSeq}
            participants={participants}
            requests={requests}
            searchQuery={searchOpen ? inQuery : ''}
            flash={flashKey === m.id}
            actionsOpen={actionsId === m.id}
            canEdit={canEditMessage(m, me.id, clockNow())}
            closed={closed}
            pinnedNow={Boolean(m.pinnedAt)}
            actions={actions}
            editing={editingId === m.id}
            editor={editor}
          />
        );
      }
    }
  };

  // ----- перетаскивание файлов -----
  const hasFiles = (e: React.DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files');
  const dragProps = closed
    ? {}
    : {
        onDragEnter: (e: React.DragEvent) => hasFiles(e) && setDragging(true),
        onDragOver: (e: React.DragEvent) => {
          if (hasFiles(e)) e.preventDefault();
        },
        onDragLeave: (e: React.DragEvent) => {
          if (e.currentTarget === e.target || !e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false);
        },
        onDrop: (e: React.DragEvent) => {
          if (!hasFiles(e)) return;
          e.preventDefault();
          setDragging(false);
          composerRef.current?.addFiles(Array.from(e.dataTransfer.files));
        },
      };

  // ----- закреплённые -----
  const pins = sync.pinned;
  const pin = pins.length ? pins[Math.min(pinIdx, pins.length - 1)] : null;

  // Открытая тема показывается, только если относится к выбранной вкладке
  const showThread = thread !== null && isSupportBackendThread(thread) === (activeSection === 'support');
  // На узком экране без открытой темы показывать нечего, кроме списка
  const showList = !narrow || mobileView === 'list' || (activeSection !== 'ai' && !showThread);
  const showConv = !narrow || mobileView === 'conv';

  const project = projects.find((p) => p.id === thread?.projectId);
  const linkedRequest = thread?.requestId
    ? requests.find((r) => r.id === thread.requestId)
    : requests.find((r) => project && r.projectId === project.id);

  const headerCrumb = `${thread?.topicKind === 'support' ? 'Поддержка' : 'Проект'} · ${project?.shortName || project?.name || 'Объект'}`;
  const headerTitle = thread?.subject ?? 'Переписка';
  const headerSubtitle = [thread?.vezaSpecialist, thread?.vezaRole, thread?.vezaPhoneExt].filter(Boolean).join(' · ');

  const statusBadge = closed
      ? { label: 'Тема закрыта', cls: 'bg-[var(--side)] border border-[var(--line)] text-[var(--text-3)]' }
      : sync.meta.turn === 'designer'
        ? { label: 'Ждут вас', cls: 'bg-[var(--amber-soft)] text-[var(--amber-text)]' }
        : sync.meta.turn === 'veza'
          ? { label: 'Ждём ответа ВЕЗА', cls: 'bg-[var(--sky-soft)] text-[var(--sky-text)]' }
          : { label: 'Активно', cls: 'bg-[var(--green-soft)] text-[var(--green-text)]' };

  const composerProjectId = thread?.projectId ?? null;
  return (
    <div
      ref={rootRef}
      style={{ height }}
      className="grid grid-cols-1 md:grid-cols-12 border border-[var(--line)] rounded-[8px] overflow-hidden bg-[var(--surface)] text-[var(--text)]"
    >
      {showList && (
        <aside
          className={
            narrow
              ? 'col-span-1 min-h-0 flex flex-col bg-[var(--side)]'
              : 'md:col-span-4 border-r border-[var(--line)] bg-[var(--side)] min-h-0 flex flex-col'
          }
        >
          <ThreadList
            activeSection={activeSection}
            onSelectSection={handleSelectSection}
            threads={projectBackendAll}
            supportBackendThreads={supportBackendAll}
            projects={projects}
            selectedProjectId={selectedProjectId}
            onSelectProjectId={setSelectedProjectId}
            activeId={backendActiveId}
            query={query}
            onQuery={setQuery}
            filter={filter}
            onFilter={setFilter}
            hits={globalHits}
            searching={globalSearching}
            meId={me.id}
            onSelectBackend={(id) => {
                    onSelectThread(id);
              setMobileView('conv');
            }}
            onCreateTopic={createTopic}
            helperTarget={helperTarget}
            onSelectHelper={(target) => {
              setHelperTarget(target);
              setMobileView('conv');
            }}
            onOpenHit={(h) => void jumpToHit(h)}
          />
        </aside>
      )}

      {showConv && activeSection === 'ai' && (
        <HelperView
          target={helperTarget}
          data={{
            project: selectedProjectId === 'all' ? null : activeProjectObj ?? null,
            projects,
            requests,
            files: projectFiles ?? readStoredProjectFiles(),
          }}
          userId={me.id}
          narrow={narrow}
          onBack={() => setMobileView('list')}
          onSelect={setHelperTarget}
          onOpenRequest={(id) => onOpenRequest(id)}
        />
      )}

      {showConv && !narrow && activeSection !== 'ai' && !showThread && (
        <div className="relative md:col-span-8 min-h-0 grid place-items-center p-6 text-center text-[12px] text-[var(--text-2)]">
          <div>
            <MessageSquare className="w-6 h-6 mx-auto mb-2 text-[var(--text-3)]" aria-hidden="true" />
            <p className="text-[13px] font-semibold text-[var(--text)]">
              {activeSection === 'support' ? 'Обращений пока нет' : 'Тема не выбрана'}
            </p>
            <p className="mt-1">
              {activeSection === 'support'
                ? 'Нажмите «+» слева и напишите, что случилось.'
                : 'Выберите тему слева или создайте обсуждение.'}
            </p>
            {toast && <p role="status" className="mt-3 text-[var(--rose-text)]">{toast}</p>}
          </div>
        </div>
      )}

      {showConv && activeSection !== 'ai' && showThread && (
        <section
          aria-label={`Переписка: ${headerTitle}`}
          className={
            narrow
              ? 'relative col-span-1 min-h-0 flex flex-col bg-[var(--surface)]'
              : 'relative md:col-span-8 min-h-0 flex flex-col bg-[var(--surface)]'
          }
          {...dragProps}
        >
          {/* Шапка переписки в стиле Stitch Screen 8 */}
          <header className="min-h-[48px] flex items-center justify-between gap-3 px-3 sm:px-4 py-2 border-b border-[var(--line)] bg-[var(--surface)]">
            <div className="flex items-start gap-2 min-w-0 flex-1">
              {narrow && (
                <button
                  type="button"
                  onClick={() => setMobileView('list')}
                  aria-label="К списку тем"
                  className="mt-0.5 p-1.5 -ml-1.5 rounded-[6px] text-[var(--text-2)] hover:bg-[var(--hover)] cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" aria-hidden="true" />
                </button>
              )}
              <div className="min-w-0 flex-1 flex flex-col">
                <span className="text-[11px] leading-[14px] font-semibold text-[var(--text-2)] truncate">
                  {headerCrumb}
                </span>
                <div className="flex items-center gap-2 mt-0.5 min-w-0">
                  <h2 className="text-[15px] font-semibold leading-5 truncate" title={headerTitle}>
                    {headerTitle}
                  </h2>
                  <span
                    className={`shrink-0 px-2 py-0.5 rounded-[4px] text-[11px] leading-[14px] font-semibold ${statusBadge.cls}`}
                  >
                    {statusBadge.label}
                  </span>
                  {thread?.hashtag && (
                    <span className="hidden sm:inline shrink-0 px-1.5 py-0.5 rounded-[4px] bg-[var(--side)] border border-[var(--line)] font-mono-tech text-[11px] leading-[14px] text-[var(--text-2)]">
                      {thread.hashtag}
                    </span>
                  )}
                </div>
                {headerSubtitle && (
                  <p className="text-[12px] leading-4 text-[var(--text-2)] truncate mt-0.5">{headerSubtitle}</p>
                )}
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {linkedRequest && (
                <button
                  type="button"
                  onClick={() => onOpenRequest(linkedRequest.id)}
                  className="hidden sm:inline-flex items-center gap-1.5 h-7 px-3 rounded-[6px] border border-[var(--line-2)] bg-[var(--surface)] hover:bg-[var(--hover)] text-[12px] font-medium text-[var(--text)] cursor-pointer"
                >
                  <span>Открыть рядом с заявкой</span>
                  <ExternalLink className="w-3.5 h-3.5 text-[var(--text-2)]" aria-hidden="true" />
                </button>
              )}
              <button
                type="button"
                onClick={() => setSearchOpen((o) => !o)}
                aria-label="Поиск по теме"
                title="Поиск по сообщениям темы"
                aria-pressed={searchOpen}
                className={`h-7 w-7 grid place-items-center rounded-[6px] border cursor-pointer ${
                  searchOpen
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-text)]'
                    : 'border-[var(--line-2)] bg-[var(--surface)] text-[var(--text-2)] hover:bg-[var(--hover)]'
                }`}
              >
                <Search className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          </header>

          {/* Поиск внутри темы */}
          {searchOpen && (
            <div className="border-b border-[var(--line)] bg-[var(--side)] px-3 sm:px-4 py-2">
              <label htmlFor="chat-in-search" className="sr-only">
                Найти в теме
              </label>
              <div className="flex items-center gap-2">
                <input
                  id="chat-in-search"
                  autoFocus
                  value={inQuery}
                  onChange={(e) => setInQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      setSearchOpen(false);
                      setInQuery('');
                    } else if (e.key === 'Enter' && inHits[0]) {
                      void jumpToHit(inHits[0]);
                    }
                  }}
                  placeholder="Найти в теме: слово, файл, #тег"
                  className="flex-1 h-8 px-2.5 text-[12px] bg-[var(--surface)] border border-[var(--line-2)] rounded-[6px] focus:outline-none focus:border-[var(--accent)]"
                />
                <span className="text-[11px] font-mono-tech tabular-nums text-[var(--text-3)] shrink-0">
                  {inQuery.trim().length >= 2 || inQuery.startsWith('#') ? `${inHits.length} найдено` : ''}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setSearchOpen(false);
                    setInQuery('');
                  }}
                  aria-label="Закрыть поиск"
                  className="p-1.5 rounded-[4px] text-[var(--text-3)] hover:text-[var(--text)] hover:bg-[var(--hover)] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
              {inHits.length > 0 && (
                <ul className="mt-2 max-h-40 overflow-y-auto pane-scroll rounded-[6px] border border-[var(--line)] bg-[var(--surface)] divide-y divide-[var(--line)]">
                  {inHits.slice(0, 20).map((h) => (
                    <li key={h.messageId}>
                      <button
                        type="button"
                        onClick={() => void jumpToHit(h)}
                        className="w-full text-left px-2.5 py-1.5 text-[12px] hover:bg-[var(--hover)] cursor-pointer"
                      >
                        <span className="text-[var(--text-3)] mr-1.5">{h.authorName.split(/\s+/)[0]}</span>
                        <span className="text-[var(--text)]">{h.snippet}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {/* Закреплённые сообщения */}
          {pin && (
            <div className="border-b border-[var(--line)] bg-[var(--side)]/70 px-3 sm:px-4 py-1.5">
              <div className="flex items-center gap-2">
                <Pin className="w-3.5 h-3.5 text-[var(--accent-text)] shrink-0" aria-hidden="true" />
                <button
                  type="button"
                  onClick={() => {
                    void jumpToMessage(pin.id, pin.seq);
                    setPinIdx((i) => (i + 1) % pins.length);
                  }}
                  className="min-w-0 flex-1 text-left text-[12px] truncate cursor-pointer"
                  aria-label={`Закреплённое сообщение: ${pin.text.slice(0, 80)}. Перейти к нему`}
                >
                  <span className="font-semibold text-[var(--text)]">{pin.authorName.split(/\s+/)[0]}: </span>
                  <span className="text-[var(--text-2)]">
                    {pin.text || (pin.attachments?.[0] ?? pin.attachment)?.label}
                  </span>
                </button>
                {pins.length > 1 && (
                  <button
                    type="button"
                    onClick={() => setPinsOpen((o) => !o)}
                    aria-expanded={pinsOpen}
                    className="text-[11px] font-medium text-[var(--accent-text)] hover:underline cursor-pointer shrink-0"
                  >
                    Закреплено: {pins.length}
                  </button>
                )}
              </div>
              {pinsOpen && (
                <ul className="mt-1.5 space-y-0.5">
                  {pins.map((p) => (
                    <li key={p.id}>
                      <button
                        type="button"
                        onClick={() => void jumpToMessage(p.id, p.seq)}
                        className="w-full text-left text-[12px] truncate px-2 py-1 rounded-[4px] hover:bg-[var(--hover)] cursor-pointer"
                      >
                        <span className="font-semibold">{p.authorName.split(/\s+/)[0]}: </span>
                        <span className="text-[var(--text-2)]">{p.text}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {/* Статусы связи (для реальных тредов бэкенда) */}
          {!sync.online && (
            <div
              role="status"
              className="flex items-center gap-2 px-4 py-1.5 text-[12px] bg-[var(--amber-soft)] text-[var(--amber-text)] border-b border-[var(--line)]"
            >
              <WifiOff className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              Нет связи. Сообщения уйдут, когда она появится.
            </div>
          )}
          {sync.online && sync.pollError && (
            <div
              role="status"
              className="flex items-center gap-2 px-4 py-1.5 text-[12px] bg-[var(--amber-soft)] text-[var(--amber-text)] border-b border-[var(--line)]"
            >
              <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span className="flex-1">Сервер не отвечает, новые сообщения могут запаздывать. Пробуем снова.</span>
            </div>
          )}

          {/* Лента сообщений */}
          <div className="relative flex-1 min-h-0 bg-[var(--surface)]">
            {sync.loadError && messages.length === 0 ? (
              <div className="h-full grid place-items-center p-6 text-center">
                <div>
                  <p className="text-[13px] font-semibold text-[var(--text)]">Не удалось загрузить переписку</p>
                  <p className="text-[12px] text-[var(--text-2)] mt-1">{sync.loadError}</p>
                  <button
                    type="button"
                    onClick={sync.reload}
                    className="mt-3 px-3 h-8 text-[12px] font-medium rounded-[6px] border border-[var(--line-2)] hover:bg-[var(--hover)] cursor-pointer"
                  >
                    Повторить
                  </button>
                </div>
              </div>
            ) : messages.length === 0 && !sync.loading ? (
              <div className="h-full grid place-items-center p-6 text-center text-[12px] text-[var(--text-2)]">
                <div>
                  <p className="text-[13px] font-semibold text-[var(--text)]">В этой теме пока тихо</p>
                  <p className="mt-1">Напишите первое сообщение: инженер ВЕЗА ответит здесь.</p>
                </div>
              </div>
            ) : (
              <VirtualFeed
                ref={feedRef}
                rows={rows}
                resetKey={`${backendActiveId}|${sync.openUnread.fromSeq ?? ''}`}
                initial={sync.openUnread.fromSeq != null ? { type: 'key', key: 'unread' } : { type: 'bottom' }}
                renderRow={renderRow}
                hasMoreBefore={sync.state.hasMoreBefore}
                hasMoreAfter={sync.state.hasMoreAfter}
                onLoadOlder={() => void sync.loadOlder().catch(() => showToast('Не удалось подгрузить историю.'))}
                onLoadNewer={() => void sync.loadNewer().catch(() => undefined)}
                onViewport={onViewport}
                ariaLabel="Сообщения темы"
                className="absolute inset-0"
              />
            )}

            {view.unreadAbove && (
              <button
                type="button"
                onClick={() => feedRef.current?.scrollToKey('unread', 'start')}
                className="absolute top-2.5 left-1/2 -translate-x-1/2 px-3 h-7 rounded-full text-[12px] font-semibold bg-[var(--surface)] text-[var(--accent-text)] border border-[var(--accent)] shadow-[var(--shadow-pop)] cursor-pointer"
              >
                К первому непрочитанному
              </button>
            )}

            {!view.atBottom && messages.length > 0 && (
              <button
                type="button"
                onClick={() => void toBottom()}
                aria-label={view.unreadBelow ? `К последним сообщениям, новых: ${view.unreadBelow}` : 'К последним сообщениям'}
                className="absolute bottom-3 right-4 h-9 min-w-9 px-2.5 inline-flex items-center justify-center gap-1.5 rounded-full text-[12px] bg-[var(--surface)] text-[var(--text)] border border-[var(--line-2)] shadow-[var(--shadow-pop)] cursor-pointer"
              >
                {view.unreadBelow > 0 && (
                  <span className="font-semibold text-[var(--accent-text)] font-mono-tech tabular-nums">
                    {view.unreadBelow}
                  </span>
                )}
                <ArrowDown className="w-4 h-4" aria-hidden="true" />
              </button>
            )}

            {toast && (
              <div
                role="status"
                className="absolute bottom-3 left-1/2 -translate-x-1/2 max-w-[90%] px-3 py-1.5 rounded-[6px] text-[12px] bg-[var(--text)] text-[var(--surface)] shadow-[var(--shadow-pop)] z-20"
              >
                {toast}
              </div>
            )}

            {confirmDelete && (
              <div
                role="alertdialog"
                aria-label="Удалить сообщение"
                className="absolute inset-0 z-30 grid place-items-center bg-black/30 p-4"
              >
                <div className="w-full max-w-xs rounded-[12px] bg-[var(--surface)] border border-[var(--line-2)] p-4 shadow-[var(--shadow-win)]">
                  <p className="text-[14px] font-semibold">Удалить сообщение?</p>
                  <p className="text-[12px] text-[var(--text-2)] mt-1">
                    Оно исчезнет у обеих сторон. Вложенные файлы в папке «06 Переписка и вложения» останутся.
                  </p>
                  <div className="mt-3 flex justify-end gap-2">
                    <button
                      type="button"
                      autoFocus
                      onClick={() => setConfirmDelete(null)}
                      className="px-3 h-8 text-[12px] font-medium rounded-[6px] border border-[var(--line-2)] hover:bg-[var(--hover)] cursor-pointer"
                    >
                      Отмена
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        const m = confirmDelete;
                        setConfirmDelete(null);
                        const err = await sync.remove(m.id);
                        if (err) showToast(err);
                      }}
                      className="px-3 h-8 text-[12px] rounded-[6px] bg-[var(--rose)] text-[var(--on-primary)] font-semibold cursor-pointer"
                    >
                      Удалить
                    </button>
                  </div>
                </div>
              </div>
            )}

            {dragging && (
              <div className="absolute inset-0 z-30 grid place-items-center border-2 border-dashed border-[var(--accent)] bg-[var(--accent-soft)]/90 text-[13px] font-semibold text-[var(--accent-text)] pointer-events-none">
                Отпустите файлы, чтобы приложить к сообщению (автосохранение в 06 Переписка и вложения)
              </div>
            )}
          </div>

          {closed ? (
            <p className="px-4 py-3 text-[12px] text-[var(--text-2)] border-t border-[var(--line)] bg-[var(--side)]">
              Тема закрыта: новые сообщения в неё не добавляются.
            </p>
          ) : (
            <Composer
              ref={composerRef}
              threadId={backendActiveId}
              projectId={composerProjectId}
              projectFiles={projectFiles}
              participants={participants}
              requests={
                composerProjectId ? requests.filter((r) => r.projectId === composerProjectId) : requests
              }
              meId={me.id}
              replyTo={
                replyTo
                  ? {
                      id: replyTo.id,
                      authorName: replyTo.authorName,
                      text: replyTo.text || (replyTo.attachments?.[0]?.label ?? 'Вложение'),
                    }
                  : null
              }
              editing={editingId !== null}
              onCancelReply={() => setReplyTo(null)}
              onSend={(input) => {
                const threadMeta = thread
                  ? {
                      id: thread.id,
                      subject: thread.subject,
                      projectId: thread.projectId,
                      hashtag: thread.hashtag,
                    }
                  : null;
                const enrichedAttachments = threadMeta
                  ? indexChatMessageAssets(input.files, input.attachments, threadMeta)
                  : input.attachments;
                void sync.send({
                  ...input,
                  attachments: enrichedAttachments,
                });
                setReplyTo(null);
                feedRef.current?.scrollToBottom();
              }}
              onEditLast={startEditLast}
              onProblem={showToast}
            />
          )}
        </section>
      )}

      {/* Просмотр изображения */}
      {lightbox && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={lightbox.label}
          className="fixed inset-0 z-50 grid place-items-center bg-black/70 p-4"
          onClick={closeLightbox}
          onKeyDown={(e) => e.key === 'Escape' && closeLightbox()}
        >
          <div className="max-w-[92vw] max-h-[88vh] flex flex-col gap-2" onClick={(e) => e.stopPropagation()}>
            {lightbox.url ? (
              <img
                src={lightbox.url}
                alt={lightbox.label}
                className="max-w-full max-h-[80vh] object-contain rounded-[8px] bg-[var(--surface)]"
              />
            ) : (
              <p className="text-[13px] text-white p-6">{lightbox.error ?? 'Загружаем…'}</p>
            )}
            <div className="flex items-center justify-between text-[12px] text-white">
              <span className="truncate">{lightbox.label}</span>
              <span className="flex gap-2">
                {lightbox.url && (
                  <a
                    href={lightbox.url}
                    download={lightbox.label}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[6px] bg-white/15 hover:bg-white/25"
                  >
                    <Download className="w-3.5 h-3.5" aria-hidden="true" /> Скачать
                  </a>
                )}
                <button
                  type="button"
                  autoFocus
                  onClick={closeLightbox}
                  className="px-2.5 py-1 rounded-[6px] bg-white/15 hover:bg-white/25 cursor-pointer"
                >
                  Закрыть
                </button>
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

/** Список тем обновляется целиком: полное окно сообщений для открытия темы берётся из данных кабинета. */
function mergeSummaries(_prev: ChatThread[], next: ChatThread[]): ChatThread[] {
  return next;
}
