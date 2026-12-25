import React, { useState, useEffect, useLayoutEffect, useRef } from 'react';
import { WindowDialog } from '../components/ui/WindowDialog';
import ImportFileChooser, { type ImportFileChooserHandle } from '../components/ImportFileChooser';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useStore } from '../store/store';
import ChatSidebar, { ChatIndexRow, HistorySearchResult, MessengerSection } from '../components/chat/ChatSidebar';
import FormattedMessage from '../components/chat/FormattedMessage';
import { PinnedBar, TopicsStrip, typingLine } from '../components/chat/ChatBars';
import { SearchPanel, ThreadPanel } from '../components/chat/RightPanels';
import { DeleteDialog, ForwardDialog } from '../components/chat/ChatDialogs';
import { useChatDraft, useReadMarker, useTyping } from '../components/chat/useMessengerSync';
import { loadPins, loadTopics, saveChatSetting, type TopicRow } from '../components/chat/messengerApi';
import type { CustomFolder } from '../components/chat/chatFolders';
import { canvasAttachment } from '../lib/chatDrawing';
import { ChatFilesStatus, useChatFiles } from '../components/chat/useChatFiles';
import { useToastStore } from '../store/toastStore';
import { usePresenceStore, presenceLabel } from '../store/presenceStore';
import { useChatStore, ChatMessage } from '../store/chatStore';
import { useShareStore } from '../store/shareStore';
import { useNotificationStore } from '../store/notificationStore';
import { decodeShare, encodeShare } from '../lib/shareLink';
import { openInProject } from '../lib/projectScope';
import { hasAdminRole } from '../lib/permissions';
import { useTagNavigationStore } from '../store/tagNavigationStore';
import MessageBubble, { DayDivider } from '../components/chat/MessageBubble';
import ChatInfoPanel, { ChatInfoTab } from '../components/chat/ChatInfoPanel';
import { GUIDE_REPLY_LABEL, GUIDE_REQUEST_LABEL, parseGuideMessage } from '../components/chat/guideMessage';
import { markGroups } from '../components/chat/grouping';
import RichChatInput, { RichChatInputHandle } from '../components/RichChatInput';
import {
  ArrowLeft, AtSign, Bell, BellOff, Bold, Code, Hash, MessageSquare, Search, Paperclip, Settings, Send, File,
  ChevronRight, ChevronLeft, X, Link as LinkIcon, Camera, Brush, Trash2, Reply, Pencil, CornerUpRight,
  Pin, Users, Radio, MoreVertical, Trash, Check, ChevronDown,
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { useModalStore } from '../store/modalStore';

import { useShallow } from 'zustand/react/shallow';
// Диалоги программы вместо системных окон Windows
const { openConfirm } = useModalStore.getState();

export default function ChatManagement() {
  const { user, activeProject, setActiveProject } = useStore(useShallow((s: ReturnType<typeof useStore.getState>) => ({ user: s.user, activeProject: s.activeProject, setActiveProject: s.setActiveProject })));
  // Непрочитанное по каждому диалогу — считает хранилище уведомлений
  const chatUnreadByKey = useNotificationStore((s) => s.chatUnreadByKey);
  const { addToast } = useToastStore();
  const navigate = useNavigate();

  const {
    messages,
    users,
    groups,
    activeReceiverId,
    activeGroupId,
    activeType,
    searchQuery,
    setSearchQuery,
    setActiveReceiverId,
    setActiveGroupId,
    fetchUsers,
    fetchGroups,
    fetchMessages,
    sendMessage,
    editMessage,
    deleteMessage,
    uploadFile,
    openFile,
    startPolling,
    stopPolling,
    pendingGroupName,
    pendingDraft,
    clearPending,
    pendingReceiverId,
    pendingInsert,
    clearPendingShare,
    hasEarlier,
    loadEarlier
  } = useChatStore();

  const refreshChatIndex = async () => {
    try {
      const res = await fetch('/api/chat/index');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = await res.json();
      setChatIndex(Array.isArray(body?.chats) ? body.chats : []);
      setChatFolders(Array.isArray(body?.folders) ? body.folders : []);
      setChatIndexReady(true);
    } catch (err) {
      console.error('[ChatManagement] Не удалось обновить список разговоров:', err);
    }
  };
  const setFocusTarget = useShareStore(s => s.setFocusTarget);

  // Переход по «поделиться-ссылке» в сообщении.
  //
  // Чат — общий раздел: в нём лежат ссылки на данные всех проектов. Ссылка на
  // чужой проект не ломается и не открывается молча — спрашивает, как и всё
  // остальное в программе (см. src/lib/projectScope.ts). Раньше здесь был свой
  // текст вопроса, отличавшийся от всех прочих.
  const handleShareClick = (token: string) => {
    const t = decodeShare(token);
    if (!t) return;
    openInProject({
      what: t.l ? `«${t.l}»` : 'Ссылка из чата',
      projectId: t.p || null,
      open: () => {
        // Тег показывает само поле «Тегов», подсвечивать на нём нечего
        if (t.r === '/registry' && t.f?.startsWith('tag:')) { navigate(`/registry?tag=${encodeURIComponent(t.f.slice(4))}`); return; }
        setFocusTarget(t); navigate(t.r);
      },
    });
  };

  const [messageText, setMessageText] = useState('');
  const [chatIndex, setChatIndex] = useState<ChatIndexRow[]>([]);
  const [chatIndexReady, setChatIndexReady] = useState(false);
  const [chatFolders, setChatFolders] = useState<CustomFolder[]>([]);
  const [searchOpenedMessage, setSearchOpenedMessage] = useState<ChatMessage | null>(null);
  const searchNavigationToken = useRef(0);
  const searchOpenedMessageRef = useRef<HTMLDivElement>(null);

  // Приём логов из виджета: выбрать группу «Ошибки» и вставить текст в поле ввода
  useEffect(() => {
    if (!pendingGroupName) return;
    const g = groups.find(gr => gr.name === pendingGroupName);
    if (g) {
      setActiveGroupId(g.id);
      if (pendingDraft) setMessageText(pendingDraft);
      clearPending();
    }
  }, [pendingGroupName, groups]);

  // Приём «поделиться-ссылки»: открыть ЛС с пользователем и вставить токен в поле.
  // Значение читаем из стора на момент выполнения — иначе StrictMode/повторный
  // запуск эффекта вставляет токен дважды.
  useEffect(() => {
    if (!pendingReceiverId) return;
    setActiveReceiverId(pendingReceiverId);
    const ins = useChatStore.getState().pendingInsert;
    if (ins) setMessageText(prev => (prev ? prev + ' ' : '') + ins);
    clearPendingShare();
  }, [pendingReceiverId]);

  // При открытии диалога — пометить его ЧАТ-уведомления прочитанными
  useEffect(() => {
    if (!user?.id) return;
    if (activeReceiverId) useNotificationStore.getState().markConversationRead(user.id, `from=${activeReceiverId}`);
    else if (activeGroupId) useNotificationStore.getState().markConversationRead(user.id, `group=${activeGroupId}`);
  }, [activeReceiverId, activeGroupId, user?.id]);

  const [replyTarget, setReplyTarget] = useState<ChatMessage | null>(null);
  // Режим F: сообщение становится запросом Flux Guide, ответ приходит в этот
  // же разговор. Сбрасывается при переходе к другому разговору (ТЗ Messenger §9.1)
  const [guideMode, setGuideMode] = useState(false);
  const [editingMessage, setEditingMessage] = useState<ChatMessage | null>(null);
  // M1: цитата выделенной части, ветка/поиск справа, выбор нескольких, окна
  const [replyQuote, setReplyQuote] = useState<string | null>(null);
  const [rightMode, setRightMode] = useState<'info' | 'thread' | 'search'>('info');
  const [threadRootId, setThreadRootId] = useState<string | null>(null);
  const [topics, setTopics] = useState<TopicRow[]>([]);
  const [pins, setPins] = useState<ChatMessage[]>([]);
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [forwardIds, setForwardIds] = useState<string[] | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ChatMessage | null>(null);
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const [stagedAttachments, setStagedAttachments] = useState<{ fileName: string; filePath: string; fileSize: number }[]>([]);
  const [selectedElementId, setSelectedElementId] = useState<string | null>(null);
  const [selectedElementName, setSelectedElementName] = useState<string | null>(null);

  // Autocomplete suggestions state
  const messageInputRef = useRef<RichChatInputHandle>(null);
  const [autocompleteSuggestions, setAutocompleteSuggestions] = useState<Array<{ text: string; description: string; elementId?: string }>>([]);
  const [isAutocompleteLoading, setIsAutocompleteLoading] = useState(false);
  const [activeTagQuery, setActiveTagQuery] = useState<string | null>(null);
  const [autocompleteIndex, setAutocompleteIndex] = useState(0);

  // Слово перед курсором приходит из rich-инпута; «#вен» → автодополнение тегов, «@ол» → упоминание
  const handleCaretWord = (word: string | null) => {
    setActiveTagQuery(word && word.startsWith('#') ? word.slice(1) : null);
    setMentionQuery(word && word.startsWith('@') ? word.slice(1) : null);
  };

  // Заменяем набираемое «#вен» на выбранный тег
  const insertTagAtCursor = (tagText: string) => {
    messageInputRef.current?.replaceWordBeforeCaret(`#${tagText} `);
    setAutocompleteSuggestions([]);
    setActiveTagQuery(null);
  };

  // UI state
  const [isRightPanelOpen, setIsRightPanelOpen] = useState(false);
  const [rightPanelTab, setRightPanelTab] = useState<ChatInfoTab>('members');
  const [guideNoticeDismissed, setGuideNoticeDismissed] = useState(() => localStorage.getItem('flux-guide-chat-visibility-seen') === '1');
  const [messengerSection, setMessengerSection] = useState<MessengerSection>('chats');
  const [showCreateGroup, setShowCreateGroup] = useState(false);
  const [showGroupSettings, setShowGroupSettings] = useState(false);
  const [showChatMenu, setShowChatMenu] = useState(false);                    // меню в шапке диалога
  // Форма создания группы/канала
  const [ngName, setNgName] = useState('');
  const [ngType, setNgType] = useState<'CUSTOM' | 'CHANNEL'>('CUSTOM');
  const [ngMembers, setNgMembers] = useState<string[]>([]);
  const [ngBusy, setNgBusy] = useState(false);
  // Форма настроек группы
  const [gsName, setGsName] = useState('');
  const [gsMembers, setGsMembers] = useState<string[]>([]);
  const [isEquipmentModalOpen, setIsEquipmentModalOpen] = useState(false);
  const [projectComponents, setProjectComponents] = useState<any[]>([]);
  const [compSearch, setCompSearch] = useState('');

  // Engineering tag viewer
  const [selectedTagElement, setSelectedTagElement] = useState<any | null>(null);

  // Snapshot Drawing states
  const [screenshotData, setScreenshotData] = useState<string | null>(null);
  const [isAnnotating, setIsAnnotating] = useState(false);
  const [isDrawing, setIsDrawing] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [isSendingMessage, setIsSendingMessage] = useState(false);
  const chatEndRef = useRef<HTMLDivElement>(null);
  const messagesContainerRef = useRef<HTMLDivElement>(null);
  // Кнопка «вниз к новым сообщениям» — показываем, когда прокручено вверх
  const [showScrollDown, setShowScrollDown] = useState(false);
  const scrollToBottom = () => chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  const lastMessageIdRef = useRef<string | null>(null);
  const fileInputRef = useRef<ImportFileChooserHandle>(null);

  const chatIndexInFlightRef = useRef(false);

  // Initial loading
  useEffect(() => {
    fetchUsers();
    fetchGroups();
    const pollChatIndex = async () => {
      if (chatIndexInFlightRef.current) return;
      chatIndexInFlightRef.current = true;
      try {
        await refreshChatIndex();
      } finally {
        chatIndexInFlightRef.current = false;
      }
    };
    void pollChatIndex();
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      void pollChatIndex();
    }, 20000);
    return () => window.clearInterval(timer);
  }, []);

  // Debounced tags/components autocomplete search
  useEffect(() => {
    if (activeTagQuery === null) {
      setAutocompleteSuggestions([]);
      setIsAutocompleteLoading(false);
      return;
    }

    const controller = new AbortController();
    const delayDebounce = setTimeout(async () => {
      try {
        setIsAutocompleteLoading(true);
        let list = [];
        const url = `/api/chat/autocomplete-tags?query=${encodeURIComponent(activeTagQuery)}&projectId=${activeProject?.id || ''}`;
        const res = await fetch(url, { signal: controller.signal });
        if (res.ok) {
          list = await res.json();
        }
        if (!controller.signal.aborted) {
          setAutocompleteSuggestions(list || []);
          setAutocompleteIndex(0);
        }
      } catch (e: any) {
        if (e?.name !== 'AbortError') {
          console.error('[Autocomplete] Error fetching tag matches:', e);
        }
      } finally {
        if (!controller.signal.aborted) {
          setIsAutocompleteLoading(false);
        }
      }
    }, 120);

    return () => {
      clearTimeout(delayDebounce);
      controller.abort();
    };
  }, [activeTagQuery, activeProject?.id]);

  // Переписку слушает общий сокет оболочки (SocketProvider) и слушает всегда.
  // Здесь остаётся только страховочный опрос открытого разговора
  useEffect(() => {
    if (user?.id) startPolling(user.id);
    return () => stopPolling();
  }, [user?.id, activeReceiverId, activeGroupId]);

  /**
   * Подгрузка ранних: держим место чтения.
   *
   * Сообщения добавляются СВЕРХУ, а браузер сохраняет scrollTop — из-за этого
   * список уезжал вниз на высоту добавленного, и инженер терял то место, где
   * читал. Запоминаем расстояние до низа и восстанавливаем его после отрисовки.
   */
  const keepAnchorRef = useRef<number | null>(null);
  const handleLoadEarlier = () => {
    const el = messagesContainerRef.current;
    keepAnchorRef.current = el ? el.scrollHeight - el.scrollTop : null;
    if (user?.id) loadEarlier(user.id);
  };
  useLayoutEffect(() => {
    const el = messagesContainerRef.current;
    if (!el || keepAnchorRef.current === null) return;
    el.scrollTop = el.scrollHeight - keepAnchorRef.current;
    keepAnchorRef.current = null;
  }, [messages]);

  // Scroll on message add: только при новых сообщениях и только если пользователь у низа
  useEffect(() => {
    // Подгрузили ранние — низ списка не менялся, доскроллить нас не должно
    if (keepAnchorRef.current !== null) return;
    const lastId = messages.length > 0 ? messages[messages.length - 1].id : null;
    if (lastId === lastMessageIdRef.current) return;
    const isFirstLoad = lastMessageIdRef.current === null;
    lastMessageIdRef.current = lastId;

    const container = messagesContainerRef.current;
    const nearBottom = !container ||
      container.scrollHeight - container.scrollTop - container.clientHeight < 160;
    const lastMsg = messages[messages.length - 1];
    const isOwn = lastMsg && lastMsg.senderId === user?.id;

    if (isFirstLoad || nearBottom || isOwn) {
      chatEndRef.current?.scrollIntoView({ behavior: isFirstLoad ? 'auto' : 'smooth' });
    }
  }, [messages]);

  // При смене собеседника/группы сбрасываем трекер последнего сообщения
  useEffect(() => {
    lastMessageIdRef.current = null;
  }, [activeReceiverId, activeGroupId]);

  // Load project equipment components for dialog picker
  useEffect(() => {
    if (activeProject && isEquipmentModalOpen) {
      fetch(`/api/projects/${activeProject.id}/systems`)
        .then(res => res.json())
        .then(data => {
          if (data.systems) {
            const comps = data.systems.flatMap((sys: any) => 
              (sys.monoblocks || []).flatMap((mono: any) => 
                (mono.components || []).map((c: any) => ({
                  ...c,
                  systemName: sys.name,
                  monoblockName: mono.name
                }))
              )
            );
            setProjectComponents(comps);
          }
        })
        .catch(err => console.error('[Chat] Error loading project components:', err));
    }
  }, [activeProject, isEquipmentModalOpen]);

  // Load screenshot onto canvas and setup standard parameters
  useEffect(() => {
    if (isAnnotating && screenshotData && canvasRef.current) {
      const canvas = canvasRef.current;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.src = screenshotData;
        img.onload = () => {
          canvas.width = img.naturalWidth || 1280;
          canvas.height = img.naturalHeight || 720;
          ctx.drawImage(img, 0, 0);
          ctx.strokeStyle = '#dc2626'; // engineering red annotation marker
          ctx.lineWidth = 4;
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
        };
      }
    }
  }, [isAnnotating, screenshotData]);

  // Поиск по людям и группам одной строкой — src/lib/chatSearch.ts
  // «Избранное» — разговор с собой: собеседник — сам человек, даже если его нет в списке сотрудников
  const activePeer = users.find(u => u.id === activeReceiverId)
    || (user && activeReceiverId === user.id ? { id: user.id, name: (user as any).name || 'Вы', symbol: (user as any).symbol || '', role: (user as any).role || '' } : undefined);
  const activeGroup = groups.find(g => g.id === activeGroupId);

  // Кто сейчас в сети. Список общий на всю программу и приходит сокетом;
  // администратор в нём наравне со всеми — скрытое присутствие начальства
  // означало бы, что одни видят, кому можно писать, а другие пишут в пустоту
  const onlineIds = usePresenceStore(s => s.online);
  const lastSeenMap = usePresenceStore(s => s.lastSeen);
  const peerOnline = !!activePeer && onlineIds.includes(activePeer.id);
  const peerSeen = activePeer ? (lastSeenMap[activePeer.id] ?? null) : null;

  // Открытый разговор на текущий момент: загрузка файла длится дольше, чем он остаётся открытым
  const activeKeyRef = useRef<string | null>(null);
  // Загрузка кусками до 500 МБ, доля и итог скачивания — в useChatFiles
  const chatFiles = useChatFiles();
  const handleFileChange = async (file: File) => {
    const key = activeKeyRef.current;
    const uploaded = await chatFiles.upload(file, () => activeKeyRef.current === key);
    if (uploaded) setStagedAttachments(prev => [...prev, { fileName: uploaded.fileName, filePath: uploaded.filePath, fileSize: uploaded.fileSize }]);
  };

  const activeConversationKey = activeType === 'DIRECT' ? activeReceiverId : activeGroupId;
  React.useEffect(() => { setGuideMode(false); }, [activeConversationKey]);

  // ── M1: ключ разговора, черновик, прочтение, «печатает», темы, закреплённые ──
  const activeTopicId = useChatStore((s) => s.activeTopicId);
  const activeKey = activeType === 'DIRECT' ? (activeReceiverId ? `from=${activeReceiverId}` : null) : (activeGroupId ? `group=${activeGroupId}` : null);
  activeKeyRef.current = activeKey;
  const activeRow = chatIndex.find((row) => row.id === activeKey) || null;
  const isSaved = !!user && activeReceiverId === user.id;
  const activeTitle = isSaved ? 'Избранное' : activePeer?.name || activeGroup?.name || '';
  const draft = useChatDraft(activeKey, messageText, setMessageText, {
    paused: !!editingMessage, replyToId: replyTarget?.id,
    draftOf: (key) => chatIndex.find((row) => row.id === key)?.draft?.text || '',
  });
  useReadMarker(messages, activeKey, activeTopicId, () => void refreshChatIndex());
  const typingNames = useTyping(activeKey, messageText, !!editingMessage || isSaved);
  const currentTopic = topics.find((t) => t.id === activeTopicId) || null;
  // Начатое в одном разговоре (правка, ответ, вложения) не переходит в другой:
  // иначе текст затирал сообщение прежнего чата, а файл уходил не тому человеку
  React.useEffect(() => {
    setEditingMessage(null); setReplyTarget(null); setStagedAttachments([]);
    setSelectedElementId(null); setSelectedElementName(null);
  }, [activeKey]);
  React.useEffect(() => {
    setRightMode('info'); setThreadRootId(null); setSelectMode(false); setSelectedIds([]); setReplyQuote(null); setTopics([]); setPins([]);
    if (activeGroupId) loadTopics(activeGroupId).then((b) => setTopics(b.topics || [])).catch(() => setTopics([]));
  }, [activeKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const pinSig = messages.filter((m) => m.pinned).map((m) => m.id).join(',');
  React.useEffect(() => {
    if (!activeKey) return;
    const [type, id] = activeKey.startsWith('group=') ? ['GROUP', activeKey.slice(6)] as const : ['DIRECT', activeKey.slice(5)] as const;
    loadPins(type, id).then((b) => setPins(b.items || [])).catch(() => setPins([]));
    if (activeGroupId) loadTopics(activeGroupId).then((b) => setTopics(b.topics || [])).catch(() => {});
  }, [activeKey, pinSig, messages.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const memberNames = (activeGroup?.members || []).filter((m) => m.id !== user?.id).map((m) => m.name);
  const mentionCandidates = mentionQuery === null || !activeGroup ? [] : [...(activeGroup.members || []).filter((m) => m.id !== user?.id).map((m) => m.name), 'все']
    .filter((n) => n.toLocaleLowerCase('ru-RU').includes(mentionQuery.toLocaleLowerCase('ru-RU'))).slice(0, 8);
  const openRight = (mode: 'info' | 'thread' | 'search') => { setRightMode(mode); setIsRightPanelOpen(true); };
  const handleSetting = (key: string, patch: { pinned?: boolean; muted?: boolean; archived?: boolean }) => {
    saveChatSetting(key, patch).then(() => refreshChatIndex()).catch((e) => addToast(e.message || 'Не удалось изменить разговор', 'error'));
  };
  // Переход из уведомления и по ссылке на сообщение: /chat?group=…, ?from=…, ?msg=…
  const [routeParams, setRouteParams] = useSearchParams();
  React.useEffect(() => {
    const g = routeParams.get('group'); const f = routeParams.get('from'); const m = routeParams.get('msg');
    if (!g && !f && !m) return;
    if (g) setActiveGroupId(g); else if (f) setActiveReceiverId(f);
    if (m) void fetch(`/api/chat/messages/${encodeURIComponent(m)}`).then(async (res) => {
      if (!res.ok) { addToast('Сообщение недоступно: его удалили или у вас нет доступа.', 'info'); return; }
      const msg = await res.json() as ChatMessage;
      if (msg.chatGroupId) setActiveGroupId(msg.chatGroupId);
      else setActiveReceiverId(msg.senderId === user?.id ? (msg.receiverId || user?.id || '') : msg.senderId);
      setSearchOpenedMessage(msg);
    });
    setRouteParams({}, { replace: true });
  }, [routeParams]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleSend = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!user) return;
    if (isSendingMessage) return;
    if (!messageText.trim() && stagedAttachments.length === 0 && !selectedElementId) {
      return;
    }

    setIsSendingMessage(true);
    const sentFrom = activeKey;
    try {
      let sentMessage: ChatMessage | null = null;
      if (editingMessage) {
        await editMessage(user.id, editingMessage.id, messageText);
        setEditingMessage(null);
      } else {
        sentMessage = await sendMessage(
          user.id,
          messageText,
          selectedElementId,
          activeProject?.id || null,
          stagedAttachments,
          replyTarget?.id || null,
          guideMode,
          { topicId: activeGroupId && activeTopicId ? activeTopicId : null, quoteText: replyTarget && replyQuote ? replyQuote : null }
        );
        setReplyTarget(null);
        setReplyQuote(null);
        draft.clear();
      }

      // Пока сообщение уходило, могли открыть другой разговор: набранное там не стираем
      if (activeKeyRef.current === sentFrom) {
        setMessageText(editingMessage ? draft.current() : '');
        setStagedAttachments([]);
        setSelectedElementId(null);
        setSelectedElementName(null);
      }
      void refreshChatIndex();

      // Режим F: вопрос адресован Flux Guide. Ответ строит СЕРВЕР (права всех
      // получателей проверяются там же) и публикуется от сервисного отправителя
      // «Flux Guide» в этот же разговор, с цитатой запроса (ТЗ Messenger §9.5;
      // Next_Steps §1). Клиент только запрашивает публикацию.
      if (guideMode && !editingMessage && messageText.trim()) {
        try {
          const requestId = sentMessage?.id || null;
          if (!requestId) throw new Error('запрос не сохранился');
          const isGroup = activeType !== 'DIRECT';
          const res = await fetch('/api/guide/chat-reply', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              type: isGroup ? 'GROUP' : 'DIRECT',
              conversationId: isGroup ? activeGroupId : activeReceiverId,
              requestMessageId: requestId,
              question: messageText,
              projectId: activeProject?.id || undefined,
            }),
          });
          const body = await res.json().catch(() => ({} as any));
          if (!res.ok) throw new Error(body?.error || `сервер ответил ${res.status}`);
          if (body?.refusal) addToast('Помощник: ответ не опубликован — проверьте доступ участников к проекту', 'info');
          void refreshChatIndex();
        } catch (err: any) {
          addToast('Помощник не ответил: ' + (err?.message || err), 'error');
        }
      }
      // Возвращаем фокус в поле — чтобы можно было сразу печатать дальше
      requestAnimationFrame(() => messageInputRef.current?.focus());
    } catch (err: any) {
      addToast('Ошибка отправки сообщения: ' + err.message, 'error');
    } finally {
      setIsSendingMessage(false);
    }
  };

  // Действия над сообщением (как в обычных мессенджерах)
  const handleStartReply = (msg: ChatMessage, quote: string | null = null) => {
    setEditingMessage(null);
    setReplyTarget(msg);
    setReplyQuote(quote);
    messageInputRef.current?.focus();
  };

  const handleStartEdit = (msg: ChatMessage) => {
    setReplyTarget(null);
    setEditingMessage(msg);
    setMessageText(msg.content);
    messageInputRef.current?.focus();
  };

  const handleCancelComposeMode = () => {
    // После правки в поле возвращается черновик разговора, а не пустота
    if (editingMessage) setMessageText(draft.current());
    setReplyTarget(null);
    setReplyQuote(null);
    setEditingMessage(null);
  };

  const handleCopyMessage = async (msg: ChatMessage) => {
    try {
      await navigator.clipboard.writeText(msg.content);
      addToast('Текст сообщения скопирован', 'success');
    } catch (e) {
      addToast('Не удалось скопировать', 'error');
    }
  };

  // Удаление по макету: «у всех» (своё) или «только у меня» — в окне выбора
  const handleDeleteMessage = async (msg: ChatMessage, mode?: 'all' | 'me') => {
    if (!user) return;
    if (!mode) { setDeleteTarget(msg); return; }
    try {
      await deleteMessage(user.id, msg.id, mode);
      addToast(mode === 'me' ? 'Сообщение скрыто у вас' : 'Сообщение удалено у всех', 'success');
    } catch (err: any) {
      addToast(err.message || 'Не удалось удалить сообщение', 'error');
    }
  };
  // Ссылка на сообщение: откроется у тех, у кого есть доступ к разговору
  const handleCopyLink = async (msg: ChatMessage) => {
    try {
      await navigator.clipboard.writeText(encodeShare({ r: `/chat?msg=${msg.id}`, l: `Сообщение · ${activeTitle}`, ty: 'text' }));
      addToast('Ссылка на сообщение скопирована. Откроет его у тех, у кого есть доступ.', 'success');
    } catch { addToast('Не удалось скопировать', 'error'); }
  };

  const {
    reactToMessage, pinMessage, forwardMessage, clearConversation,
    createGroup, updateGroup, deleteGroup,
  } = useChatStore();

  const handleReact = async (msg: ChatMessage, emoji: string) => {
    if (!user) return;
    try { await reactToMessage(user.id, msg.id, emoji); } catch (_) { addToast('Не удалось поставить реакцию', 'error'); }
  };

  const handlePin = async (msg: ChatMessage) => {
    if (!user) return;
    try {
      await pinMessage(user.id, msg.id);
      addToast(msg.pinned ? 'Сообщение откреплено' : 'Сообщение закреплено', 'success');
    } catch (_) { addToast('Не удалось изменить закрепление', 'error'); }
  };

  // Пересылка нескольких сообщений в несколько разговоров: по одному, в порядке ленты
  const handleForwardTo = async (targets: Array<{ groupId?: string; receiverId?: string }>) => {
    if (!user || !forwardIds) return;
    const ids = messages.filter((m) => forwardIds.includes(m.id)).map((m) => m.id);
    let failed = 0;
    for (const target of targets) for (const id of ids) { try { await forwardMessage(user.id, id, target); } catch { failed++; } }
    addToast(failed ? `Переслано не всё: ${failed} не прошло (нет доступа к проекту?)` : 'Переслано', failed ? 'error' : 'success');
    setForwardIds(null); setSelectMode(false); setSelectedIds([]);
    void refreshChatIndex();
  };
  const handleSaveToFavorites = async (msg: ChatMessage) => {
    if (!user) return;
    try { await forwardMessage(user.id, msg.id, { receiverId: user.id }); addToast('Сохранено в Избранное', 'success'); void refreshChatIndex(); }
    catch (err: any) { addToast(err.message || 'Не удалось сохранить', 'error'); }
  };

  const handleClearHistory = async () => {
    if (!user) return;
    setShowChatMenu(false);
    if (!await openConfirm('Очистить переписку?', 'Все сообщения и вложения в этом диалоге будут удалены у всех участников. Действие необратимо.', { confirmLabel: 'Очистить', tone: 'danger' })) return;
    try {
      await clearConversation(user.id);
      addToast('История очищена', 'success');
    } catch (_) { addToast('Не удалось очистить историю', 'error'); }
  };

  // Разбор JSON-реакций сообщения в массив { emoji, count, mine }
  const parseReactions = (msg: ChatMessage): { emoji: string; count: number; mine: boolean }[] => {
    if (!msg.reactions) return [];
    try {
      const obj = JSON.parse(msg.reactions) as Record<string, string[]>;
      return Object.entries(obj).map(([emoji, ids]) => ({
        emoji, count: ids.length, mine: !!user && ids.includes(user.id),
      }));
    } catch (_) { return []; }
  };

  const isChannel = activeGroup?.type === 'CHANNEL';
  const canPostInActive = !isChannel || (activeGroup?.ownerId === user?.id) || hasAdminRole(user as any);


  const handleEquipmentClick = (elementId: string) => {
    if (!elementId) return;
    addToast('Переход к узлу MAX-оборудования...', 'success');
    navigate(`/equipment?elementId=${elementId}`);
  };

  const formatBytes = (bytes: number, decimals = 2) => {
    if (bytes === 0) return '0 B';
    const k = 1024;
    const dm = decimals < 0 ? 0 : decimals;
    const sizes = ['B', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(dm)) + ' ' + sizes[i];
  };

  const filteredComps = projectComponents.filter(c => 
    c.name.toLowerCase().includes(compSearch.toLowerCase()) || 
    c.itemCode.toLowerCase().includes(compSearch.toLowerCase())
  );

  // Поиск — в панели справа (SearchPanel); лента показывает разговор целиком
  const visibleMessages = messages;
  const canEditMsg = (m: ChatMessage) => !m.guideRequest && Date.now() - Date.parse(m.createdAt) < 48 * 3600 * 1000;
  // Кнопка «@»: сервер отмечает упоминание меня и через @отдел/@все (M2), имя в тексте — запасной признак
  const mentionOfMe = user ? [...messages].reverse().find((m) => m.senderId !== user.id && !m.deletedAt && (m.mentionsMe || m.content.toLocaleLowerCase('ru-RU').includes(`@${user.name.toLocaleLowerCase('ru-RU')}`))) : undefined;

  // Разбивка на кучки подряд идущих сообщений одного человека (grouping.ts)
  const groupMarks = React.useMemo(() => markGroups(visibleMessages), [visibleMessages]);

  /** Перейти к сообщению, на которое отвечали, и подсветить его. */
  const jumpToMessage = (id: string) => {
    const el = document.getElementById(`msg-${id}`);
    if (!el) {
      // Сообщение выше загруженного: показываем его карточкой над лентой
      void fetch(`/api/chat/messages/${encodeURIComponent(id)}`).then(async (res) => { if (res.ok) setSearchOpenedMessage(await res.json()); else addToast('Сообщение недоступно.', 'info'); });
      return;
    }
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el.classList.add('flux-hb-flash');
    window.setTimeout(() => el.classList.remove('flux-hb-flash'), 2000);
  };

  useEffect(() => {
    if (searchOpenedMessage) searchOpenedMessageRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [searchOpenedMessage]);

  const openHistoryResult = async (result: HistorySearchResult) => {
    if (result.type === 'GROUP' && result.groupId) setActiveGroupId(result.groupId);
    else if (result.type === 'DIRECT' && result.peerId) setActiveReceiverId(result.peerId);
    else return;
    setSearchOpenedMessage(null);
    const token = ++searchNavigationToken.current;
    try {
      const response = await fetch(`/api/chat/messages/${encodeURIComponent(result.messageId)}`);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const message = await response.json();
      const current = useChatStore.getState();
      const sameConversation = result.type === 'GROUP'
        ? current.activeGroupId === result.groupId
        : current.activeReceiverId === result.peerId;
      if (token === searchNavigationToken.current && sameConversation) setSearchOpenedMessage(message as ChatMessage);
    } catch {
      if (token === searchNavigationToken.current) addToast('Не удалось открыть найденное сообщение: доступ мог измениться.', 'info');
    }
  };

  /**
   * Тег, отправленный в чат, ведёт к самой вещи, а не в раздел «вообще».
   *
   * Здесь чинились сразу две вещи. Раздел «Оборудование» открывался по адресу
   * `?elementId=`, а ждёт он `?element=` — параметр молча пропадал, и человек
   * попадал в раздел, где сам искал позицию глазами. А тег, который есть в
   * реестре, но ещё не привязан к оборудованию, объявлялся «не
   * зарегистрированным в базе»: сообщение об ошибке про тег, заведённый час
   * назад тем же человеком.
   */
  const handleTagClick = async (tag: string) => {
    try {
      const pid = activeProject?.id || '';
      const res = await fetch(`/api/chat/search-element?tag=${encodeURIComponent(tag)}${pid ? `&projectId=${encodeURIComponent(pid)}` : ''}`);
      const data = res.ok ? await res.json() : {};

      if (data.tag) {
        const projectId = data.tag.projectId || pid;
        openInProject({
          what: `Тег ${tag}`,
          projectId,
          open: () => useTagNavigationStore.getState().open({ projectId, tagId: data.tag.id, identifier: data.tag.identifier || tag }),
        });
        return;
      }
      if (data.element) {
        const linkedTag = (data.element.tags || []).find((item: any) => item.identifier?.toLocaleLowerCase() === tag.toLocaleLowerCase());
        if (linkedTag) {
          const projectId = linkedTag.projectId || pid;
          openInProject({
            what: `Тег ${tag}`,
            projectId,
            open: () => useTagNavigationStore.getState().open({ projectId, tagId: linkedTag.id, identifier: linkedTag.identifier || tag }),
          });
          return;
        }
        navigate(`/equipment?component=${encodeURIComponent(data.element.id)}`);
        return;
      }
      if (data.elsewhere) {
        openInProject({
          what: `Тег ${tag}`,
          projectId: data.elsewhere.projectId,
          open: () => useTagNavigationStore.getState().open({ projectId: data.elsewhere.projectId, tagId: data.elsewhere.id, identifier: data.elsewhere.identifier || tag }),
        });
        return;
      }
      addToast(`Тег ${tag} в этом проекте не найден — возможно, он ещё не заведён.`, 'info');
    } catch (err: any) {
      addToast('Не удалось найти тег: ' + err.message, 'error');
    }
  };

  // CAPTURE SCREENSHOT TRIGGER
  const handleCaptureScreen = async () => {
    try {
      addToast('Захват экрана в процессе...', 'info');
      let dataUrl = '';
      // Снимок экрана браузер не даёт без запроса: рисуем схему-заглушку
      // Web grid blueprint canvas simulation for cloud environments
      const canvas = document.createElement('canvas');
      canvas.width = 1200;
      canvas.height = 700;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        // grid background
        ctx.fillStyle = '#0f172a';
        ctx.fillRect(0, 0, 1200, 700);

        ctx.strokeStyle = '#1e293b';
        ctx.lineWidth = 1;
        for (let x = 0; x < 1200; x += 40) {
          ctx.beginPath();
          ctx.moveTo(x, 0);
          ctx.lineTo(x, 700);
          ctx.stroke();
        }
        for (let y = 0; y < 700; y += 40) {
          ctx.beginPath();
          ctx.moveTo(0, y);
          ctx.lineTo(1200, y);
          ctx.stroke();
        }

        // draw mechanical shapes
        ctx.strokeStyle = '#10b981';
        ctx.lineWidth = 3;
        ctx.strokeRect(300, 200, 600, 300);

        ctx.strokeStyle = '#38bdf8';
        ctx.beginPath();
        ctx.arc(600, 350, 90, 0, Math.PI * 2);
        ctx.stroke();

        ctx.fillStyle = '#f8fafc';
        ctx.font = 'bold 22px monospace';
        ctx.fillText('MAX ENGINEERING CAPTURE: SCHEMATIC AHU-2', 80, 80);
        ctx.fillStyle = '#64748b';
        ctx.font = '13px monospace';
        ctx.fillText(`Сгенерирован: ${new Date().toLocaleString()} • Web-окружение`, 80, 110);
      }
      dataUrl = canvas.toDataURL('image/png');

      setScreenshotData(dataUrl);
      setIsAnnotating(true);
      addToast('Снимок готов к нанесению аннотаций!', 'success');
    } catch (err: any) {
      addToast('Не удалось совершить захват экрана: ' + err.message, 'error');
    }
  };

  // Drawing mouse handlers for red pen canvas markings
  const handleMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!canvasRef.current) return;
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;

    const x = (e.clientX - rect.left) * scaleX;
    const y = (e.clientY - rect.top) * scaleY;

    ctx.beginPath();
    ctx.moveTo(x, y);
    setIsDrawing(true);
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!isDrawing || !canvasRef.current) return;
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;

    const x = (e.clientX - rect.left) * scaleX;
    const y = (e.clientY - rect.top) * scaleY;

    ctx.lineTo(x, y);
    ctx.stroke();
  };

  const handleMouseUp = () => {
    setIsDrawing(false);
  };

  const handleClearDrawing = () => {
    if (!canvasRef.current || !screenshotData) return;
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.src = screenshotData;
      img.onload = () => {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0);
      };
    }
  };

  const handleSendDrawing = async () => {
    if (!canvasRef.current) return;
    try {
      addToast('Заливка снимка на сетевой сервер...', 'info');
      // Превращение холста в файл — в src/lib/chatDrawing.ts
      const key = activeKeyRef.current;
      const uploaded = await canvasAttachment(canvasRef.current, uploadFile);
      if (activeKeyRef.current !== key) { addToast('Снимок не прикреплён: открыт другой разговор', 'info'); return; }
      setStagedAttachments(prev => [...prev, uploaded]);
      setIsAnnotating(false);
      setScreenshotData(null);
      addToast('Аннотированный скриншот прикреплен к сообщениям!', 'success');
    } catch (err: any) {
      addToast('Ошибка загрузки рисунка с экрана: ' + err.message, 'error');
    }
  };

  return (
    <div className="relative h-full flex overflow-hidden bg-[var(--flux-surface)] text-[13px] leading-5">
      
      <ChatSidebar
        users={users} groups={groups} currentUserId={user?.id}
        hiddenOnMobile={!!(activePeer || activeGroup)}
        activeKey={activeKey}
        unreadByKey={chatUnreadByKey} onlineIds={onlineIds}
        chatIndex={chatIndex} chatIndexReady={chatIndexReady}
        folders={chatFolders} typingKeys={activeKey && typingNames.length ? { [activeKey]: typingNames[0] } : {}}
        section={messengerSection} onSectionChange={setMessengerSection}
        query={searchQuery} onQueryChange={setSearchQuery}
        onCreateGroup={() => setShowCreateGroup(true)}
        onOpenDirect={setActiveReceiverId} onOpenGroup={setActiveGroupId}
        onOpenSearchResult={openHistoryResult}
        onSetting={handleSetting} onFoldersChanged={() => void refreshChatIndex()}
      />

      {/* Лента: шапка разговора, темы, закреплённые, сообщения, поле ввода */}
      <div className="flex-1 flex flex-col min-w-0 bg-white dark:bg-slate-900 relative">
        {(activePeer || activeGroup) ? (
          <>
            {/* Шапка разговора: 44 px, имя и «в сети / печатает…», поиск и сведения справа */}
            <div className="fx-head shrink-0 select-none justify-between">
              <div className="flex items-center gap-3 min-w-0">
                <button type="button" aria-label="Назад к чатам" title="Назад к чатам" onClick={() => setActiveReceiverId(null)} className="fx-ibtn shrink-0 @[700px]:hidden"><ArrowLeft className="w-4 h-4" /></button>
                {activeGroup ? <span className="w-8 h-8 rounded-md shrink-0 flex items-center justify-center bg-slate-150 dark:bg-slate-800 text-slate-600 dark:text-slate-350">{activeGroup.type === 'CHANNEL' ? <Radio className="w-4 h-4" /> : <Users className="w-4 h-4" />}</span>
                  : isSaved ? <span className="w-8 h-8 rounded-full shrink-0 flex items-center justify-center bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300"><Pin className="w-4 h-4" /></span>
                  : activePeer ? <span className={`fx-av ${peerOnline ? 'fx-av-online' : ''} w-8 h-8`} aria-hidden>{activePeer.name.charAt(0)}</span> : null}
                <div className="min-w-0">
                  <h3 className="text-[13px] font-semibold text-slate-800 dark:text-slate-100 leading-5 truncate">{activeTitle}</h3>
                  {/* «Печатает…» — из общей базы; иначе «в сети / был» или состав группы */}
                  <p className="text-xs leading-4 truncate">
                    {typingNames.length ? <span className="text-slate-600 dark:text-slate-300">{typingLine(typingNames)}</span>
                      : isSaved ? <span className="text-slate-500 dark:text-slate-400">Видите только вы</span>
                      : activePeer && activeType === 'DIRECT' ? <><span className={peerOnline ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-500 dark:text-slate-400'}>{presenceLabel(peerOnline, peerSeen)}</span><span className="hidden @[700px]:inline text-slate-500 dark:text-slate-400"> · таб. {activePeer.symbol}</span></>
                      : <span className="text-slate-500 dark:text-slate-400">{activeGroup?.type === 'CHANNEL' ? 'Канал' : activeGroup?.type === 'PROJECT' ? 'Группа проекта' : 'Группа'} · {activeGroup?.members?.length || 0} участников, {(activeGroup?.members || []).filter((m) => onlineIds.includes(m.id)).length} в сети</span>}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1">
                <button type="button" onClick={() => openRight('search')} className="fx-ibtn" title="Поиск" aria-label="Поиск"><Search className="w-4 h-4" /></button>
                {/* Меню разговора: без звука, настройки группы, очистка истории, удаление */}
                <div className="relative">
                  <button type="button" onClick={() => setShowChatMenu(!showChatMenu)} className="fx-ibtn" title="Действия" aria-label="Действия"><MoreVertical className="w-4 h-4" /></button>
                  {showChatMenu && (
                    <>
                      <div className="fixed inset-0 z-40" onClick={() => setShowChatMenu(false)} />
                      <div className="fx-pop absolute right-0 top-full mt-1 z-50 w-56 py-1">
                        {activeKey && !isSaved && <button type="button" onClick={() => { setShowChatMenu(false); handleSetting(activeKey, { muted: !activeRow?.muted }); }} className="fx-menu-item">
                          <BellOff className="w-3.5 h-3.5" /> {activeRow?.muted ? 'Включить звук' : 'Без звука'}
                        </button>}
                        {activeKey && <button type="button" onClick={() => { setShowChatMenu(false); handleSetting(activeKey, { pinned: !activeRow?.pinned }); }} className="fx-menu-item">
                          <Pin className="w-3.5 h-3.5" /> {activeRow?.pinned ? 'Открепить разговор' : 'Закрепить разговор'}
                        </button>}
                        {activeGroup && activeGroup.type !== 'PROJECT' && (
                          <button type="button" onClick={() => { setShowChatMenu(false); setShowGroupSettings(true); }} className="fx-menu-item">
                            <Settings className="w-3.5 h-3.5" /> Настройки {activeGroup.type === 'CHANNEL' ? 'канала' : 'группы'}
                          </button>
                        )}
                        <button type="button" onClick={handleClearHistory} className="fx-menu-item">
                          <Trash2 className="w-3.5 h-3.5" /> Очистить историю
                        </button>
                        {activeGroup && activeGroup.type !== 'PROJECT' && (activeGroup.ownerId === user?.id || hasAdminRole(user as any)) && (
                          <button type="button" onClick={async () => { setShowChatMenu(false); if (await openConfirm(`Удалить ${activeGroup.type === 'CHANNEL' ? 'канал' : 'группу'} «${activeGroup.name}»?`, 'Вся переписка и вложения будут удалены у всех участников. Действие необратимо.', { confirmLabel: 'Удалить', tone: 'danger' }) && user) { try { await deleteGroup(activeGroup.id, user.id); setActiveGroupId(null); addToast('Удалено', 'success'); } catch (e: any) { addToast(e.message, 'error'); } } }} className="fx-menu-item is-danger">
                            <Trash className="w-3.5 h-3.5" /> Удалить {activeGroup.type === 'CHANNEL' ? 'канал' : 'группу'}
                          </button>
                        )}
                      </div>
                    </>
                  )}
                </div>
                <button type="button" onClick={() => { if (isRightPanelOpen && rightMode === 'info') setIsRightPanelOpen(false); else openRight('info'); }}
                  className="fx-ibtn" aria-pressed={isRightPanelOpen && rightMode === 'info'} title="Сведения" aria-label="Сведения">
                  {isRightPanelOpen ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {/* Темы группы проекта (те же, что ведёт LK-out) и «Закреплено 1 из N» */}
            {activeGroup && user && <TopicsStrip topics={topics} active={activeTopicId} onPick={(id) => useChatStore.getState().setActiveTopicId(id, user.id)} />}
            <PinnedBar pins={pins} onJump={jumpToMessage} onShowAll={() => { setRightPanelTab('pins'); openRight('info'); }} />

            {/* Conversation Messages Lists */}
            <div
              ref={messagesContainerRef}
              onScroll={(e) => {
                const el = e.currentTarget;
                const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 200;
                setShowScrollDown(!nearBottom);
              }}
              className="flex-1 overflow-y-auto p-4 space-y-4 bg-slate-50 dark:bg-slate-950/30 relative">
              {searchOpenedMessage && (
                <article ref={searchOpenedMessageRef} className="sticky top-1 z-10 mb-3 border-l-2 border-emerald-600 dark:border-emerald-400 bg-white dark:bg-slate-850 px-3 py-2">
                  {(() => {
                    const guide = parseGuideMessage(searchOpenedMessage.content, {
                      guideRequest: searchOpenedMessage.guideRequest,
                      guideReply: !!searchOpenedMessage.guideReply && searchOpenedMessage.sender.role === 'SERVICE',
                    });
                    return <>
                      <div className="mb-1 flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                        <span className="min-w-0 flex-1 truncate">Найденное сообщение · {searchOpenedMessage.sender.name}</span>
                        {guide.kind && <span>{guide.kind === 'reply' ? GUIDE_REPLY_LABEL : GUIDE_REQUEST_LABEL}</span>}
                        <button type="button" className="fx-btn fx-btn-sm" onClick={() => setSearchOpenedMessage(null)}>Скрыть</button>
                      </div>
                      <div className="text-xs text-slate-800 dark:text-slate-100"><FormattedMessage text={guide.text} onTagClick={handleTagClick} onShareClick={handleShareClick} /></div>
                      {(searchOpenedMessage.attachments || []).map((file) => <button key={file.id} type="button" onClick={() => openFile(file.filePath)} className="fx-btn fx-btn-sm mr-1 mt-2">{file.fileName}</button>)}
                    </>;
                  })()}
                </article>
              )}
              {visibleMessages.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center p-6 text-center select-none">
                  <MessageSquare className="w-8 h-8 text-slate-300 dark:text-slate-700 mb-2 animate-bounce" />
                  <p className="text-xs text-slate-400 mt-1 max-w-xs">
                    Напечатайте текст с инженерными тегами вида <span className="font-mono text-emerald-500 font-medium">#бл2.1</span> или привяжите спецификацию
                  </p>
                </div>
              ) : (
                <>
                {/* Показываем хвост переписки; ранние подтягиваются по требованию.
                    Тянуть многолетний чат целиком на каждое событие — дорого */}
                {hasEarlier && (
                  <div className="flex justify-center py-2">
                    <button
                      onClick={handleLoadEarlier}
                      className="fx-btn fx-btn-sm"
                    >
                      Показать более ранние
                    </button>
                  </div>
                )}
                {visibleMessages.map((msg, msgIndex) => {
                  const isMe = msg.senderId === user?.id;
                  const mark = groupMarks[msgIndex];
                  return (
                    <React.Fragment key={msg.id}>
                      {mark.newDay && <DayDivider label={mark.dayLabel} />}
                      <MessageBubble
                        msg={msg as any}
                        isMe={isMe}
                        mark={mark}
                        hideNames={!activeGroupId}
                        showTopic={!!activeGroupId && !activeTopicId}
                        reactions={parseReactions(msg)}
                        canEdit={canEditMsg(msg)}
                        selectMode={selectMode}
                        selected={selectedIds.includes(msg.id)}
                        onToggleSelect={() => setSelectedIds((cur) => cur.includes(msg.id) ? cur.filter((x) => x !== msg.id) : [...cur, msg.id])}
                        onStartSelect={() => { setSelectMode(true); setSelectedIds([msg.id]); }}
                        onReact={(em) => handleReact(msg, em)}
                        onReply={(quote) => handleStartReply(msg, quote)}
                        onReplyThread={() => { setThreadRootId(msg.id); openRight('thread'); }}
                        onOpenThread={() => { setThreadRootId(msg.id); openRight('thread'); }}
                        onForward={() => setForwardIds([msg.id])}
                        onPin={() => handlePin(msg)}
                        onCopy={() => handleCopyMessage(msg)}
                        onCopyLink={() => void handleCopyLink(msg)}
                        onSave={isSaved ? undefined : () => void handleSaveToFavorites(msg)}
                        onEdit={() => handleStartEdit(msg)}
                        onDelete={() => (msg.deletedAt ? handleDeleteMessage(msg, 'me') : handleDeleteMessage(msg))}
                        onOpenEquipment={handleEquipmentClick}
                        onOpenFile={openFile}
                        onDownloadFile={chatFiles.download}
                        onJumpTo={jumpToMessage}
                        formatBytes={formatBytes}
                      >
                        <FormattedMessage text={parseGuideMessage(msg.content, {
                          guideRequest: (msg as ChatMessage & { guideRequest?: boolean }).guideRequest,
                          guideReply: !!(msg as ChatMessage & { guideReply?: unknown }).guideReply && msg.sender.role === 'SERVICE',
                        }).text} onTagClick={handleTagClick} onShareClick={handleShareClick} mentionLabels={memberNames} myName={user?.name} />
                      </MessageBubble>
                    </React.Fragment>
                  );
                })}
                </>
              )}
              {/* Кнопки «к упоминанию» и «к последним сообщениям» */}
              {(showScrollDown || (activeRow?.mention && mentionOfMe)) && (
                <div className="sticky bottom-1 z-10 flex flex-col items-end gap-2 pointer-events-none">
                  {activeRow?.mention && mentionOfMe && <button type="button" onClick={() => jumpToMessage(mentionOfMe.id)} title="К упоминанию" aria-label="К упоминанию"
                    className="pointer-events-auto w-9 h-9 rounded-full bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center text-emerald-700 dark:text-emerald-400 cursor-pointer"><AtSign className="w-4 h-4" /></button>}
                  {showScrollDown && 
                  <button type="button"
                    onClick={scrollToBottom}
                    className="pointer-events-auto w-9 h-9 rounded-full bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-500 hover:text-emerald-600 dark:hover:text-emerald-400 cursor-pointer transition-colors"
                    title="К последним сообщениям"
                  >
                    <ChevronDown className="w-5 h-5" />
                  </button>}
                </div>
              )}
              <div ref={chatEndRef} />
            </div>

            {/* В канале писать может только владелец/админ — остальным показываем заглушку */}
            {selectMode ? (
              <div className="h-14 px-4 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shrink-0 flex items-center gap-2">
                <span className="flex-1 text-[13px]">Выбрано: {selectedIds.length}</span>
                <button type="button" className="fx-btn" onClick={() => { setSelectMode(false); setSelectedIds([]); }}>Отмена</button>
                <button type="button" className="fx-btn fx-btn-primary" disabled={!selectedIds.length} onClick={() => setForwardIds(selectedIds)}><CornerUpRight className="w-3.5 h-3.5" />Переслать</button>
              </div>
            ) : currentTopic?.closed ? (
              <div className="p-4 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shrink-0 text-center text-xs text-slate-500 dark:text-slate-400">Тема «{currentTopic.title}» закрыта на запись.</div>
            ) : !canPostInActive ? (
              <div className="p-4 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shrink-0 text-center text-xs text-slate-400 dark:text-slate-500 flex items-center justify-center gap-2">
                <Radio className="w-4 h-4" /> Это канал — публиковать может только владелец или администратор.
              </div>
            ) : (
            /* Input Form Panel */
            <form onSubmit={handleSend} className="p-3 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2 shrink-0 relative">
              {(replyTarget || editingMessage) && (
                <div className="flex items-center justify-between gap-2 px-3 py-2 bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/50 rounded-lg select-none">
                  <div className="flex items-center gap-2 min-w-0">
                    {editingMessage ? (
                      <Pencil className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                    ) : (
                      <Reply className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                    )}
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-emerald-600 dark:text-emerald-400">
                        {editingMessage ? 'Изменение сообщения' : `Ответ: ${replyTarget?.sender?.name || ''}${replyQuote ? ' · цитата' : ''}`}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                        {editingMessage ? editingMessage.content.slice(0, 120) : replyQuote ? `«${replyQuote}»` : (replyTarget?.content || '').slice(0, 120)}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleCancelComposeMode}
                    className="p-1 text-slate-400 hover:text-rose-500 rounded cursor-pointer shrink-0"
                    title="Отменить"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              )}
              
              {/* Упоминание: «@» и начало имени — список участников группы, «@все» */}
              {mentionCandidates.length > 0 && (
                <div className="fx-pop absolute bottom-full left-3 mb-2 w-72 max-h-64 overflow-y-auto z-50 py-1" role="listbox" aria-label="Упомянуть">
                  <div className="px-3 py-1 fx-label">Упомянуть</div>
                  {mentionCandidates.map((n) => <button key={n} type="button" role="option" aria-selected={false} className="fx-menu-item" onClick={() => { messageInputRef.current?.replaceWordBeforeCaret(`@${n} `); setMentionQuery(null); }}>
                    <span className="fx-av" aria-hidden>{n === 'все' ? '·' : n.charAt(0)}</span><span className="truncate">{n === 'все' ? '@все — все участники' : n}</span></button>)}
                </div>
              )}

              {/* Autocomplete suggestions dropdown panel right above input bar */}
              {autocompleteSuggestions.length > 0 && (
                <div id="tag-autocomplete-dropdown" className="fx-dialog absolute bottom-full left-3 right-3 mb-2 max-h-56 dark:border-emerald-950 overflow-y-auto z-50 divide-y divide-slate-100 dark:divide-slate-900 fx-pop">
                  <div className="p-2 bg-slate-50 dark:bg-slate-900/60 text-xs font-medium text-slate-400 dark:text-slate-500 flex items-center justify-between select-none border-b border-slate-100 dark:border-slate-900">
                    <span>Подходящие теги</span>
                    <span className="font-mono text-xs opacity-80">Клавиши ↑ ↓ Enter для ввода</span>
                  </div>
                  {autocompleteSuggestions.map((sug, idx) => {
                    const active = idx === autocompleteIndex;
                    return (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => insertTagAtCursor(sug.text)}
                        onMouseEnter={() => setAutocompleteIndex(idx)}
                        className={`w-full text-left p-2.5 flex flex-col gap-1 transition-ui text-xs border-l-2 outline-hidden cursor-pointer ${
                          active 
                            ? 'bg-emerald-50 dark:bg-emerald-950/25 border-emerald-650 text-slate-900 dark:text-white font-semibold' 
                            : 'border-transparent hover:bg-slate-50 dark:hover:bg-slate-900/10 text-slate-700 dark:text-slate-350'
                        }`}
                      >
                        <span className="font-mono text-xs text-emerald-700 dark:text-emerald-400 font-medium flex items-center gap-0.5">
                          #{sug.text}
                        </span>
                        <span className="text-xs text-slate-450 dark:text-slate-500 leading-normal truncate">
                          {sug.description}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              <ChatFilesStatus uploading={chatFiles.uploading} saved={chatFiles.saved} onReveal={() => void chatFiles.reveal()} onDismiss={chatFiles.dismiss} />

              {/* Draft additions header */}
              {(stagedAttachments.length > 0 || selectedElementId) && (
                <div className="flex flex-wrap gap-2 py-1 items-center select-none">
                  {selectedElementId && (
                    <div className="flex items-center gap-1.5 px-2 py-1 bg-emerald-50 dark:bg-emerald-955/20 border border-emerald-250 dark:border-emerald-900 rounded-md text-xs text-emerald-800 dark:text-emerald-400 font-medium shrink-0">
                      <LinkIcon className="w-3.5 h-3.5 text-emerald-600" />
                      <span>Связь: {selectedElementName}</span>
                      <button 
                        type="button" 
                        onClick={() => { setSelectedElementId(null); setSelectedElementName(null); }}
                        className="p-0.5 hover:bg-emerald-100 dark:hover:bg-emerald-900 rounded cursor-pointer"
                      >
                        <X className="w-3 h-3 text-emerald-600" />
                      </button>
                    </div>
                  )}

                  {stagedAttachments.map((att, idx) => (
                    <div 
                      key={idx} 
                      className="flex items-center gap-1.5 px-2 py-1 bg-slate-105 dark:bg-slate-950/45 border border-slate-200 dark:border-slate-850 rounded-md text-xs text-slate-600 dark:text-slate-400 shrink-0"
                    >
                      <File className="w-3.5 h-3.5 text-emerald-500" />
                      <span className="truncate max-w-[120px]">{att.fileName}</span>
                      <button 
                        type="button" 
                        onClick={() => setStagedAttachments(prev => prev.filter((_, i) => i !== idx))}
                        className="p-0.5 hover:bg-slate-200 dark:hover:bg-slate-800 rounded cursor-pointer"
                      >
                        <X className="w-3 h-3 text-slate-500" />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {/* Режим F: спокойная подсказка о видимости ответа (ТЗ Messenger §9.1) */}
              {guideMode && !guideNoticeDismissed && (
                <div className="px-1 pb-1 flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 select-none">
                  <span className="min-w-0 truncate">Ответ Помощника увидят {activeType === 'DIRECT' ? 'оба собеседника' : 'участники разговора'}</span>
                  <button type="button" className="fx-btn fx-btn-sm" onClick={() => { localStorage.setItem('flux-guide-chat-visibility-seen', '1'); setGuideNoticeDismissed(true); }} title="Понятно">Понятно</button>
                </div>
              )}

              {/* Controls bar layout */}
              <div className="flex items-center gap-2">
                <ImportFileChooser ref={fileInputRef} label="Прикрепить файл" onFiles={files => { if (files[0]) void handleFileChange(files[0]); }} trigger={() => null} />
                
                {/* 1. File Upload */}
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.open()}
                  className="fx-ibtn"
                  title="Прикрепить файл чертежа"
                >
                  <Paperclip className="w-4 h-4" />
                </button>

                {/* 2. Link PDM specification */}
                <button
                  type="button"
                  onClick={() => setIsEquipmentModalOpen(true)}
                  className="fx-ibtn"
                  title="Привязать узел оборудования"
                >
                  <LinkIcon className="w-4 h-4" />
                </button>

                {/* 3. Fast Screenshot Capturer button (Camera Icon) */}
                <button
                  type="button"
                  onClick={handleCaptureScreen}
                  className="fx-ibtn"
                  title="Инженерный снимок экрана с разметкой"
                >
                  <Camera className="w-4 h-4" />
                </button>

                {/* # — тег, @ — упомянуть; жирный и моноширинный для кодов (по макету, без смайлов) */}
                <button type="button" className="fx-ibtn" title="Вставить тег" aria-label="Вставить тег" onClick={() => messageInputRef.current?.insertText('#')}><Hash className="w-4 h-4" /></button>
                {activeGroup && <button type="button" className="fx-ibtn" title="Упомянуть" aria-label="Упомянуть" onClick={() => { messageInputRef.current?.insertText('@'); setMentionQuery(''); }}><AtSign className="w-4 h-4" /></button>}
                <span className="w-px h-5 bg-slate-200 dark:bg-slate-700 hidden @[700px]:block" aria-hidden />
                <button type="button" className="fx-ibtn hidden @[700px]:inline-flex" title="Жирный" aria-label="Жирный" onClick={() => messageInputRef.current?.wrapSelection('**', '**')}><Bold className="w-4 h-4" /></button>
                <button type="button" className="fx-ibtn hidden @[700px]:inline-flex" title="Моноширинный: код тега, шифр" aria-label="Моноширинный" onClick={() => messageInputRef.current?.wrapSelection('`', '`')}><Code className="w-4 h-4" /></button>

                {/* Rich-поле ввода: ссылки-теги отображаются чипами ещё до отправки.
                    В режиме F — заметная изумрудная рамка 2px (ТЗ Messenger §3.2) */}
                <div className={`relative flex-1 min-w-0 rounded-xl ${guideMode ? 'ring-2 ring-emerald-500 dark:ring-emerald-400' : ''}`}>
                <RichChatInput
                  ref={messageInputRef}
                  value={messageText}
                  onChange={setMessageText}
                  onCaretWord={handleCaretWord}
                  onSend={() => handleSend()}
                  placeholder={guideMode ? 'Спросите Помощника…' : currentTopic ? `Сообщение в тему ${currentTopic.kind === 'general' ? currentTopic.title : currentTopic.hashtag}` : 'Сообщение · @ — упомянуть, # — тег, Shift+Enter — новая строка'}
                  onKeyDown={(e) => {
                    if (autocompleteSuggestions.length > 0) {
                      if (e.key === 'ArrowDown') {
                        e.preventDefault();
                        setAutocompleteIndex(prev => (prev + 1) % autocompleteSuggestions.length);
                      } else if (e.key === 'ArrowUp') {
                        e.preventDefault();
                        setAutocompleteIndex(prev => (prev - 1 + autocompleteSuggestions.length) % autocompleteSuggestions.length);
                      } else if (e.key === 'Enter') {
                        e.preventDefault();
                        const chosen = autocompleteSuggestions[autocompleteIndex];
                        if (chosen) {
                          insertTagAtCursor(chosen.text);
                        }
                      } else if (e.key === 'Escape') {
                        e.preventDefault();
                        setAutocompleteSuggestions([]);
                        setActiveTagQuery(null);
                      }
                    } else if (mentionCandidates.length > 0 && (e.key === 'Enter' || e.key === 'Tab')) {
                      e.preventDefault();
                      messageInputRef.current?.replaceWordBeforeCaret(`@${mentionCandidates[0]} `);
                      setMentionQuery(null);
                    } else if (e.key === 'Escape' && mentionQuery !== null) {
                      e.preventDefault();
                      setMentionQuery(null);
                    } else if (e.key === 'Escape' && (replyTarget || editingMessage)) {
                      e.preventDefault();
                      handleCancelComposeMode();
                    }
                  }}
                />
                </div>

                {/* Кнопка F перед «Отправить»: обычное сообщение ↔ вопрос Flux Guide */}
                <button
                  type="button"
                  onClick={() => setGuideMode(v => !v)}
                  aria-pressed={guideMode}
                  title={guideMode ? 'Выключить Помощника: сообщение уйдёт как обычное' : 'Спросить Помощника: ответ придёт в этот же разговор'}
                  className={`fx-ibtn shrink-0 font-bold text-xs ${guideMode ? '!bg-emerald-600 !text-white hover:!bg-emerald-500' : ''}`}
                >
                  F
                </button>

                <button
                  type="submit"
                  className="p-2 bg-emerald-650 hover:bg-emerald-800 text-white rounded-lg transition-colors cursor-pointer flex items-center justify-center shrink-0 shadow-sm"
                  title="Отправить сообщение"
                >
                  <Send className="w-4 h-4" />
                </button>
              </div>
            </form>
            )}
          </>
        ) : (
          <div className="flex-1 min-w-0 flex flex-col items-center justify-center p-4 @[700px]:p-8 text-center bg-slate-50/20 select-none">
            <MessageSquare className="w-12 h-12 text-slate-200 dark:text-slate-800 mb-4 animate-pulse" />
            <h3 className="text-sm font-semibold text-slate-800 dark:text-slate-100 mb-1">
              Выберите диалог
            </h3>
            <p className="text-xs text-slate-400 max-w-sm min-w-0 leading-relaxed text-pretty">
              Слева — группы проекта и личные диалоги. Откройте любой, чтобы переписываться, ссылаться на оборудование и отправлять файлы.
            </p>
          </div>
        )}
      </div>

      <ChatInfoPanel
        open={isRightPanelOpen}
        sidebarHiddenOnMobile={!!(activePeer || activeGroup)}
        peer={activePeer || null}
        group={activeGroup || null}
        tab={rightPanelTab}
        onTabChange={setRightPanelTab}
        selectedTag={selectedTagElement}
        onClearTag={() => setSelectedTagElement(null)}
        onOpenTag={handleTagClick}
        onOpenEquipment={handleEquipmentClick}
        conversationId={activeReceiverId || activeGroupId || ''}
        conversationType={activeGroupId ? 'GROUP' : 'DIRECT'}
        onlineIds={onlineIds}
        onOpenFile={openFile}
        onDownloadFile={chatFiles.download}
        formatBytes={formatBytes}
        onClose={() => { setIsRightPanelOpen(false); setRightMode('info'); }}
        title={activeTitle}
        muted={!!activeRow?.muted}
        onToggleMute={() => activeKey && handleSetting(activeKey, { muted: !activeRow?.muted })}
        onOpenSearch={() => openRight('search')}
        onJumpTo={jumpToMessage}
        onShareClick={handleShareClick}
        pinsVersion={pinSig}
        override={!user || !activeKey ? null : rightMode === 'thread' && threadRootId ? {
          title: 'Ветка обсуждения',
          body: <ThreadPanel key={threadRootId} rootId={threadRootId} me={user.id} canPost={canPostInActive && !currentTopic?.closed}
            render={(m) => <FormattedMessage text={m.content} onTagClick={handleTagClick} onShareClick={handleShareClick} mentionLabels={memberNames} myName={user.name} />} />,
        } : rightMode === 'search' ? {
          title: 'Поиск',
          body: <SearchPanel chatKey={activeKey} chatTitle={activeTitle} onOpenResult={openHistoryResult} onShareClick={handleShareClick} onOpenTag={handleTagClick}
            people={activeGroup ? (activeGroup.members || []) : [activePeer, users.find((u) => u.id === user.id)].filter(Boolean) as any} />,
        } : null}
      />

      {/* EQUIPMENT SELECTION PIE SYSTEM ATTACH DIALOG */}
      <AnimatePresence>
        {isEquipmentModalOpen && (
          <WindowDialog onClose={() => setIsEquipmentModalOpen(false)} label="Привязка узла к сообщению"
            className="fx-dialog w-full max-w-lg overflow-hidden flex flex-col">
              <div data-dialog-drag className="p-4 bg-slate-50 dark:bg-slate-950/40 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-semibold text-slate-800 dark:text-white flex items-center gap-1.5 font-sans">
                    <Settings className="w-4 h-4 text-emerald-600 animate-spin" style={{ animationDuration: '6s' }} />
                    Привязка узла к сообщению
                  </h3>
                  <p className="text-xs text-slate-400 mt-1">
                    Проект: {activeProject?.name || 'все проекты'}
                  </p>
                </div>
                <button 
                  type="button"
                  onClick={() => setIsEquipmentModalOpen(false)}
                  className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-white rounded-md cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-3 border-b border-slate-150 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/20">
                <div className="relative">
                  <input
                    type="text"
                    placeholder="Поиск по наименованию детали в спецификации MAX..."
                    value={compSearch}
                    onChange={(e) => setCompSearch(e.target.value)}
                    className="w-full text-xs pl-8 pr-3 py-1.5 bg-white dark:bg-slate-950 border border-slate-250 dark:border-slate-850 rounded-lg text-slate-800 dark:text-slate-100 focus:outline-hidden focus:ring-1 focus:ring-emerald-500"
                  />
                  <Search className="absolute left-2.5 top-2.5 w-3.5 h-3.5 text-slate-400" />
                </div>
              </div>

              <div className="flex-1 max-h-80 overflow-y-auto p-2 space-y-1 bg-slate-50/25">
                {filteredComps.length === 0 ? (
                  <div className="text-center py-10 text-xs text-slate-400">
                    Оборудование по спецификации не найдено.
                  </div>
                ) : (
                  filteredComps.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => {
                        setSelectedElementId(c.id);
                        setSelectedElementName(`${c.name} (${c.systemName})`);
                        setIsEquipmentModalOpen(false);
                        addToast(`Выбран узел: ${c.name}`, 'info');
                      }}
                      className="w-full text-left p-2 hover:bg-emerald-50/50 dark:hover:bg-emerald-950/10 border border-slate-100 dark:border-transparent rounded-lg cursor-pointer transition-ui flex items-center justify-between"
                    >
                      <div>
                        <p className="text-xs font-medium text-slate-805 dark:text-slate-300">
                          ⚙️ {c.name}
                        </p>
                        <p className="text-xs text-slate-400 mt-0.5">
                          Код: <span className="font-mono text-emerald-500 font-medium">{c.itemCode}</span> • Моноблок: {c.monoblockName}
                        </p>
                      </div>
                      <span className="text-xs bg-slate-100 dark:bg-slate-950 px-2 py-0.5 rounded font-medium text-slate-500 shadow-3xs">
                        {c.systemName}
                      </span>
                    </button>
                  ))
                )}
              </div>

              <div className="p-3 border-t border-slate-150 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/40 text-right shrink-0">
                <button
                  type="button"
                  onClick={() => setIsEquipmentModalOpen(false)}
                  className="fx-btn fx-btn-sm"
                >
                  Закрыть
                </button>
              </div>
            </WindowDialog>
        )}
      </AnimatePresence>

      {/* SCREENSHOT ANNOTATION CANVAS DIALOG (ФИЧА 3) */}
      <AnimatePresence>
        {isAnnotating && screenshotData && (
          <WindowDialog onClose={() => setIsAnnotating(false)} label="Аннотации снимка экрана"
            className="bg-slate-900 border border-slate-800 shadow-2xl rounded-lg w-full max-w-5xl overflow-hidden flex flex-col h-[85vh]">
              {/* Head */}
              <div data-dialog-drag className="p-4 bg-slate-950 border-b border-slate-850 flex items-center justify-between text-left shrink-0">
                <div>
                  <h3 className="text-sm font-semibold text-white flex items-center gap-1.5 font-sans">
                    <Brush className="w-4 h-4 text-rose-500 animate-pulse" />
                    Инженерные аннотации снимка экрана
                  </h3>
                  <p className="text-xs text-slate-400 mt-0.5 font-sans">
                    Зажмите и ведите курсор по снимку, чтобы нанести красные пометки карандашом
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setIsAnnotating(false);
                    setScreenshotData(null);
                  }}
                  className="p-1 text-slate-450 hover:text-white rounded-md cursor-pointer transition-colors"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Canvas Area */}
              <div className="flex-1 bg-slate-950 overflow-auto flex items-center justify-center p-4 min-h-0 relative">
                <canvas
                  ref={canvasRef}
                  onMouseDown={handleMouseDown}
                  onMouseMove={handleMouseMove}
                  onMouseUp={handleMouseUp}
                  onMouseLeave={handleMouseUp}
                  className="max-w-full max-h-full border border-slate-800 shadow-xl cursor-crosshair bg-slate-900 object-contain rounded-lg"
                />
              </div>

              {/* Toolbar Foot */}
              <div className="p-4 bg-slate-950 border-t border-slate-800 flex items-center justify-between shrink-0">
                <button
                  type="button"
                  onClick={handleClearDrawing}
                  className="fx-btn"
                >
                  <Trash2 className="w-3.5 h-3.5 text-rose-500" />
                  Сбросить рисунок
                </button>
                
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      setIsAnnotating(false);
                      setScreenshotData(null);
                    }}
                    className="fx-btn"
                  >
                    Отмена
                  </button>
                  <button
                    type="button"
                    onClick={handleSendDrawing}
                    className="fx-btn fx-btn-primary"
                  >
                    <Send className="w-3.5 h-3.5" />
                    Прикрепить к чату
                  </button>
                </div>
              </div>
            </WindowDialog>
        )}
      </AnimatePresence>

      {/* ── Модалка: создание группы/канала ── */}
      {showCreateGroup && (
        <WindowDialog onClose={() => setShowCreateGroup(false)} busy={ngBusy} label="Создать канал или группу"
          className="fx-dialog w-full max-w-md p-5">
            <div data-dialog-drag className="flex items-center justify-between mb-4">
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">Создать {ngType === 'CHANNEL' ? 'канал' : 'группу'}</h3>
              <button type="button" onClick={() => setShowCreateGroup(false)} className="p-1 text-slate-400 hover:text-rose-500 cursor-pointer"><X className="w-5 h-5" /></button>
            </div>
            <div className="grid grid-cols-2 gap-2 mb-3">
              <button type="button" onClick={() => setNgType('CUSTOM')} className={`flex items-center justify-center gap-1.5 py-2 rounded-lg border text-xs font-semibold cursor-pointer transition-colors ${ngType === 'CUSTOM' ? 'bg-emerald-600 text-white border-emerald-600' : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'}`}>
                <Users className="w-4 h-4" /> Группа
              </button>
              <button type="button" onClick={() => setNgType('CHANNEL')} className={`flex items-center justify-center gap-1.5 py-2 rounded-lg border text-xs font-semibold cursor-pointer transition-colors ${ngType === 'CHANNEL' ? 'bg-emerald-600 text-white border-emerald-600' : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'}`}>
                <Radio className="w-4 h-4" /> Канал
              </button>
            </div>
            <input type="text" value={ngName} onChange={(e) => setNgName(e.target.value)} placeholder={ngType === 'CHANNEL' ? 'Название канала' : 'Название группы'} className="w-full mb-1 px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg text-sm text-slate-800 dark:text-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500" />
            <p className="text-xs text-slate-400 mb-2">{ngType === 'CHANNEL' ? 'В канал пишет только владелец/админ, остальные читают.' : 'Участники группы могут писать и читать.'}</p>
            <div className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1">Участники ({ngMembers.length})</div>
            <div className="max-h-48 overflow-y-auto border border-slate-200 dark:border-slate-800 rounded-lg divide-y divide-slate-100 dark:divide-slate-850 mb-4">
              {users.filter(u => u.id !== user?.id).map(u => {
                const sel = ngMembers.includes(u.id);
                return (
                  <button key={u.id} type="button" onClick={() => setNgMembers(sel ? ngMembers.filter(id => id !== u.id) : [...ngMembers, u.id])} className="w-full flex items-center justify-between px-3 py-2 text-left hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer">
                    <span className="text-xs text-slate-700 dark:text-slate-300">{u.name} <span className="text-slate-400 font-mono">({u.symbol})</span></span>
                    <span className={`w-4 h-4 rounded border flex items-center justify-center ${sel ? 'bg-emerald-600 border-emerald-600' : 'border-slate-300 dark:border-slate-600'}`}>{sel && <Check className="w-3 h-3 text-white" />}</span>
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              disabled={ngBusy || !ngName.trim()}
              onClick={async () => {
                if (!user) return;
                setNgBusy(true);
                try {
                  const g = await createGroup({ name: ngName.trim(), type: ngType, memberIds: ngMembers, ownerId: user.id });
                  addToast(ngType === 'CHANNEL' ? 'Канал создан' : 'Группа создана', 'success');
                  setShowCreateGroup(false); setNgName(''); setNgMembers([]); setNgType('CUSTOM');
                  if (g) setActiveGroupId(g.id);
                } catch (e: any) { addToast(e.message || 'Не удалось создать', 'error'); }
                finally { setNgBusy(false); }
              }}
              className="fx-btn fx-btn-primary w-full"
            >
              {ngBusy ? 'Создание…' : 'Создать'}
            </button>
          </WindowDialog>
      )}

      {/* ── Пересылка: несколько сообщений, несколько разговоров; удаление «у всех / у меня» ── */}
      {forwardIds && (
        <ForwardDialog count={forwardIds.length} preview={messages.find((m) => m.id === forwardIds[0])?.content || ''}
          groups={groups} users={users} me={user?.id} onClose={() => setForwardIds(null)} onForward={handleForwardTo} />
      )}
      {deleteTarget && (
        <DeleteDialog canForAll={deleteTarget.senderId === user?.id} onClose={() => setDeleteTarget(null)}
          onDelete={async (mode) => { await handleDeleteMessage(deleteTarget, mode); setDeleteTarget(null); }} />
      )}

      {/* ── Модалка: настройки группы/канала ── */}
      {showGroupSettings && activeGroup && (
        <WindowDialog onClose={() => setShowGroupSettings(false)} label="Настройки группы"
          className="fx-dialog w-full max-w-md p-5">
            <div data-dialog-drag className="flex items-center justify-between mb-4">
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">Настройки {activeGroup.type === 'CHANNEL' ? 'канала' : 'группы'}</h3>
              <button type="button" onClick={() => setShowGroupSettings(false)} className="p-1 text-slate-400 hover:text-rose-500 cursor-pointer"><X className="w-5 h-5" /></button>
            </div>
            <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1">Название</label>
            <input type="text" defaultValue={activeGroup.name} onChange={(e) => setGsName(e.target.value)} className="w-full mb-3 px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg text-sm text-slate-800 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500" />
            <div className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1">Участники</div>
            <div className="max-h-44 overflow-y-auto border border-slate-200 dark:border-slate-800 rounded-lg divide-y divide-slate-100 dark:divide-slate-850 mb-4">
              {users.map(u => {
                const initial = (activeGroup.members || []).some(m => m.id === u.id);
                const cur = gsMembers.length ? gsMembers : (activeGroup.members || []).map(m => m.id);
                const sel = cur.includes(u.id);
                const isOwner = activeGroup.ownerId === u.id;
                return (
                  <button key={u.id} type="button" disabled={isOwner} onClick={() => { const base = gsMembers.length ? gsMembers : (activeGroup.members || []).map(m => m.id); setGsMembers(sel ? base.filter(id => id !== u.id) : [...base, u.id]); }} className={`w-full flex items-center justify-between px-3 py-2 text-left ${isOwner ? 'opacity-60' : 'hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer'}`}>
                    <span className="text-xs text-slate-700 dark:text-slate-300">{u.name} {isOwner && <span className="text-amber-500 font-semibold">· владелец</span>}</span>
                    <span className={`w-4 h-4 rounded border flex items-center justify-center ${sel ? 'bg-emerald-600 border-emerald-600' : 'border-slate-300 dark:border-slate-600'}`}>{sel && <Check className="w-3 h-3 text-white" />}</span>
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              onClick={async () => {
                if (!user) return;
                try {
                  await updateGroup(activeGroup.id, {
                    name: gsName || activeGroup.name,
                    memberIds: gsMembers.length ? gsMembers : (activeGroup.members || []).map(m => m.id),
                    userId: user.id,
                  });
                  addToast('Сохранено', 'success');
                  setShowGroupSettings(false); setGsName(''); setGsMembers([]);
                } catch (e: any) { addToast(e.message || 'Не удалось сохранить', 'error'); }
              }}
              className="fx-btn fx-btn-primary w-full"
            >
              Сохранить
            </button>
          </WindowDialog>
      )}

    </div>
  );
}
