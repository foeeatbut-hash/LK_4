// Открытая тема: загрузка, опрос изменений, отправка с повтором, правка,
// удаление, закрепление, отметка прочтения. Правила порядка и слияния — в
// server/chatSync.ts; здесь только связь с сервером и таймеры.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ApiError,
  deleteChatMessage,
  editChatMessage,
  fetchChatMessages,
  markChatRead,
  pinChatMessage,
  postChatMessage,
} from '../../api';
import type { ChatPageResult } from '../../api/chat';
import {
  ClockSync,
  EMPTY_SYNC,
  applyPage,
  backoffDelay,
  createPending,
  firstUnreadSeq,
  patchPending,
  shouldAutoRetry,
  type PageMode,
  type SyncErrorCode,
  type SyncMessage,
  type ThreadSyncState,
} from '../../../server/chatModel';
import type { ChatAttachment, ChatMessage, ChatThread } from '../../types/hvac';
import type { PreparedFile } from './files';

export interface Me {
  id: string;
  name: string;
  initials?: string;
  role?: string;
}

export interface ThreadMeta {
  myReadSeq: number;
  peerReadSeq: number;
  unreadCount: number;
  mentionUnread: number;
  lastSeq: number;
  closedAt?: string;
  turn?: ChatThread['turn'];
  /** Закреплённые по последнему полному ответу сервера. */
  pinned: ChatMessage[];
}

export interface SendInput {
  text: string;
  replyToId?: string;
  mentions?: string[];
  /** Живые ссылки (заявка). */
  attachments?: ChatAttachment[];
  files?: PreparedFile[];
}

interface OutboxEntry {
  threadId: string;
  message: SyncMessage;
  input: SendInput;
  attempts: number;
  timer?: ReturnType<typeof setTimeout>;
}

const POLL_VISIBLE_MS = 4000;
const POLL_HIDDEN_MS = 20_000;
const PAGE = 40;

function codeOf(e: unknown): SyncErrorCode {
  return e instanceof ApiError ? e.code : 'NETWORK';
}

function messageOf(e: unknown): string {
  return e instanceof Error && e.message ? e.message : 'Не получилось. Повторите.';
}

function metaFrom(res: ChatPageResult, prev?: ThreadMeta): ThreadMeta {
  return {
    myReadSeq: Math.max(prev?.myReadSeq ?? 0, res.myReadSeq),
    peerReadSeq: Math.max(prev?.peerReadSeq ?? 0, res.peerReadSeq),
    unreadCount: res.unreadCount,
    mentionUnread: res.mentionUnread,
    lastSeq: Math.max(prev?.lastSeq ?? 0, res.lastSeq),
    closedAt: res.closedAt,
    turn: res.turn,
    pinned: res.pinned ?? prev?.pinned ?? [],
  };
}

function metaFromThread(t: ChatThread): ThreadMeta {
  return {
    myReadSeq: t.myReadSeq ?? 0,
    peerReadSeq: t.peerReadSeq ?? 0,
    unreadCount: t.unreadCount,
    mentionUnread: t.mentionUnread ?? 0,
    lastSeq: t.lastSeq ?? 0,
    closedAt: t.closedAt,
    turn: t.turn,
    pinned: t.messages.filter((m) => m.pinnedAt && !m.deletedAt),
  };
}

function makeClientId(): string {
  const c = globalThis.crypto as Crypto | undefined;
  if (c?.randomUUID) return c.randomUUID();
  return `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** Закреплённые: список сервера, поправленный тем, что мы уже видим в ленте. */
export function derivePinned(server: ChatMessage[], loaded: SyncMessage[]): ChatMessage[] {
  const map = new Map<string, ChatMessage>();
  for (const m of server) map.set(m.id, m);
  for (const m of loaded) {
    if (m.pinnedAt && !m.deletedAt) map.set(m.id, m);
    else map.delete(m.id);
  }
  return [...map.values()].sort((a, b) => Date.parse(a.pinnedAt ?? '') - Date.parse(b.pinnedAt ?? ''));
}

export interface ThreadSync {
  state: ThreadSyncState;
  meta: ThreadMeta;
  pinned: ChatMessage[];
  /** Первое непрочитанное на момент открытия темы; линия в ленте не прыгает при чтении. */
  openUnread: { fromSeq: number | null; count: number };
  /** Для какой темы сейчас лежат сообщения (при смене темы на кадр остаются старые). */
  loadedFor: string;
  loading: boolean;
  loadError: string | null;
  online: boolean;
  pollError: string | null;
  /** Поправка часов браузера относительно сервера, мс. */
  clockOffsetMs: number;
  send: (input: SendInput) => Promise<void>;
  retry: (clientId: string) => void;
  discard: (clientId: string) => void;
  edit: (id: string, text: string) => Promise<string | null>;
  remove: (id: string) => Promise<string | null>;
  pin: (id: string, pinned: boolean) => Promise<string | null>;
  loadOlder: () => Promise<void>;
  loadNewer: () => Promise<void>;
  jumpToLatest: () => Promise<void>;
  /** Подгружает окно вокруг сообщения, если его нет в ленте. */
  ensureLoaded: (seq: number) => Promise<boolean>;
  markReadUpTo: (seq: number) => void;
  reload: () => void;
}

export function useThreadSync(thread: ChatThread | null, me: Me, onReadChange: () => void): ThreadSync {
  const threadId = thread?.id ?? '';
  const [state, setState] = useState<ThreadSyncState>(EMPTY_SYNC);
  const [meta, setMeta] = useState<ThreadMeta>({ myReadSeq: 0, peerReadSeq: 0, unreadCount: 0, mentionUnread: 0, lastSeq: 0, pinned: [] });
  const [openUnread, setOpenUnread] = useState<{ fromSeq: number | null; count: number }>({ fromSeq: null, count: 0 });
  const [loadedFor, setLoadedFor] = useState('');
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine));
  const [pollError, setPollError] = useState<string | null>(null);
  const [clockOffsetMs, setClockOffsetMs] = useState(0);

  const stateRef = useRef(state);
  stateRef.current = state;
  const metaRef = useRef(meta);
  metaRef.current = meta;
  const idRef = useRef(threadId);
  idRef.current = threadId;
  const meRef = useRef(me);
  meRef.current = me;
  const onlineRef = useRef(online);
  onlineRef.current = online;
  const onReadRef = useRef(onReadChange);
  onReadRef.current = onReadChange;
  const clock = useRef(new ClockSync());
  // Неотправленное живёт, пока открыта вкладка: смена темы отправку не обрывает.
  const outbox = useRef(new Map<string, OutboxEntry>());
  const loadingOlder = useRef(false);
  const readTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const readTarget = useRef(0);
  const [reloadTick, setReloadTick] = useState(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      for (const entry of outbox.current.values()) {
        if (entry.timer) clearTimeout(entry.timer);
        entry.timer = undefined;
      }
    };
  }, []);

  const apply = useCallback((id: string, page: ChatPageResult, mode: PageMode) => {
    if (idRef.current !== id) return;
    setState((s) =>
      applyPage(s, { messages: page.messages, rev: page.rev, hasMoreBefore: page.hasMoreBefore, hasMoreAfter: page.hasMoreAfter }, mode),
    );
    setMeta((m) => metaFrom(page, m));
  }, []);

  const timed = useCallback(async <T extends ChatPageResult>(call: () => Promise<T>): Promise<T> => {
    const sentAt = Date.now();
    const res = await call();
    clock.current.observe(Date.parse(res.serverNow), sentAt, Date.now());
    setClockOffsetMs(clock.current.offsetMs);
    return res;
  }, []);

  // ----- открытие темы -----
  useEffect(() => {
    if (!thread) return undefined;
    const id = thread.id;
    const scope = { viewerId: meRef.current.id };
    const start: ThreadSyncState = applyPage(
      EMPTY_SYNC,
      { messages: thread.messages, rev: thread.rev ?? 0, hasMoreBefore: Boolean(thread.hasMoreBefore), hasMoreAfter: false },
      'latest',
    );
    // Окно из списка может не дойти до непрочитанного: тогда это видно по отметке.
    const fromSeq = firstUnreadSeq(start.messages, thread.myReadSeq ?? 0, scope);
    const waiting = [...outbox.current.values()].filter((e) => e.threadId === id).map((e) => e.message);
    setState(waiting.length ? { ...start, messages: [...start.messages, ...waiting] } : start);
    setMeta(metaFromThread(thread));
    setOpenUnread({ fromSeq, count: thread.unreadCount });
    setLoadedFor(id);
    setLoadError(null);
    setPollError(null);
    setLoading(true);
    let cancelled = false;

    (async () => {
      try {
        const needAround = thread.unreadCount > 0 && fromSeq === null && (thread.myReadSeq ?? 0) < (thread.lastSeq ?? 0);
        const latest = await timed(() => fetchChatMessages(id, needAround ? { aroundSeq: (thread.myReadSeq ?? 0) + 1, limit: PAGE } : { limit: PAGE }));
        if (cancelled) return;
        setState((s) =>
          applyPage(s, { messages: latest.messages, rev: latest.rev, hasMoreBefore: latest.hasMoreBefore, hasMoreAfter: latest.hasMoreAfter }, needAround ? 'around' : 'latest'),
        );
        setMeta((m) => metaFrom(latest, m));
        if (thread.unreadCount > 0 || latest.unreadCount > 0) {
          const f = firstUnreadSeq(latest.messages, latest.myReadSeq, scope);
          setOpenUnread({ fromSeq: f, count: latest.unreadCount });
        }
      } catch (e) {
        if (!cancelled) setLoadError(messageOf(e));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
    // Тема открывается заново только при смене id или по «Повторить».
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [thread?.id, reloadTick]);

  // ----- связь -----
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);

  // ----- опрос изменений -----
  useEffect(() => {
    if (!threadId) return undefined;
    let stop = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let failures = 0;
    const id = threadId;

    const pollOnce = async () => {
      for (let guard = 0; guard < 5; guard += 1) {
        const sinceRev = stateRef.current.rev;
        const res = await timed(() => fetchChatMessages(id, { sinceRev, limit: 100 }));
        if (stop || idRef.current !== id) return;
        apply(id, res, 'delta');
        if (!res.hasMoreAfter) return;
      }
    };

    const tick = async () => {
      if (stop) return;
      let next = document.hidden ? POLL_HIDDEN_MS : POLL_VISIBLE_MS;
      if (!onlineRef.current) {
        next = 3000;
      } else {
        try {
          await pollOnce();
          if (stop) return;
          failures = 0;
          setPollError(null);
        } catch (e) {
          if (stop) return;
          failures += 1;
          setPollError(messageOf(e));
          next = Math.max(next, backoffDelay(failures + 1));
        }
      }
      if (!stop) timer = setTimeout(() => void tick(), next);
    };
    timer = setTimeout(() => void tick(), POLL_VISIBLE_MS);
    const onVisible = () => {
      if (!document.hidden && timer) {
        clearTimeout(timer);
        timer = setTimeout(() => void tick(), 200);
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      stop = true;
      if (timer) clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [threadId, apply, timed, reloadTick]);

  // ----- отправка -----
  const deliverRef = useRef<(clientId: string) => Promise<void>>(async () => undefined);

  const deliver = useCallback(
    async (clientId: string) => {
      if (!mountedRef.current) return;
      const entry = outbox.current.get(clientId);
      if (!entry) return;
      const id = entry.threadId;
      if (entry.timer) clearTimeout(entry.timer);
      entry.timer = undefined;
      if (!onlineRef.current) {
        setState((s) => ({
          ...s,
          messages: patchPending(s.messages, clientId, { state: 'sending', error: 'Нет связи. Отправим, когда она появится.', retryAt: undefined }),
        }));
        return;
      }
      entry.attempts += 1;
      const attempts = entry.attempts;
      setState((s) => ({ ...s, messages: patchPending(s.messages, clientId, { state: 'sending', attempts, error: undefined, retryAt: undefined }) }));
      try {
        const { input } = entry;
        const res = await timed(() =>
          postChatMessage(id, {
            text: input.text,
            clientId,
            replyToId: input.replyToId,
            mentions: input.mentions,
            attachments: input.attachments,
            files: input.files?.map((f) => ({ name: f.name, mime: f.mime, dataBase64: f.dataBase64, preview: f.preview })),
          }),
        );
        outbox.current.delete(clientId);
        if (!mountedRef.current) return;
        apply(id, res, 'merge');
        onReadRef.current();
      } catch (e) {
        if (!mountedRef.current) return;
        const code = codeOf(e);
        if (shouldAutoRetry(code, attempts)) {
          const delay = backoffDelay(attempts);
          entry.timer = setTimeout(() => void deliverRef.current(clientId), delay);
          setState((s) => ({
            ...s,
            messages: patchPending(s.messages, clientId, { state: 'sending', attempts, error: 'Нет связи, повторим отправку.', retryAt: Date.now() + delay }),
          }));
        } else {
          setState((s) => ({ ...s, messages: patchPending(s.messages, clientId, { state: 'failed', attempts, error: messageOf(e), retryAt: undefined }) }));
        }
      }
    },
    [apply, timed],
  );
  deliverRef.current = deliver;

  // Связь вернулась: всё, что ждало, уходит сразу.
  useEffect(() => {
    if (!online) return;
    for (const [clientId, entry] of outbox.current) {
      if (entry.timer) clearTimeout(entry.timer);
      entry.attempts = Math.min(entry.attempts, 3);
      void deliverRef.current(clientId);
    }
  }, [online]);

  const jumpToLatest = useCallback(async () => {
    const id = idRef.current;
    const res = await timed(() => fetchChatMessages(id, { limit: PAGE }));
    apply(id, res, 'latest');
  }, [apply, timed]);

  const send = useCallback(
    async (input: SendInput) => {
      const id = idRef.current;
      if (!id) return;
      if (stateRef.current.hasMoreAfter) {
        try {
          await jumpToLatest();
        } catch {
          // остаёмся в окне: сообщение всё равно уйдёт, а лента догрузится опросом
        }
      }
      const clientId = makeClientId();
      const nowMs = clock.current.now(Date.now());
      const localAtt: ChatAttachment[] = [
        ...(input.attachments ?? []),
        ...(input.files ?? []).map<ChatAttachment>((f) => ({
          type: f.preview ? 'image' : 'file',
          refId: `local:${clientId}:${f.name}`,
          label: f.name,
          meta: f.sizeLabel,
          mime: f.mime,
          size: f.size,
          preview: f.preview,
        })),
      ];
      const pending = createPending({
        clientId,
        text: input.text.trim(),
        author: meRef.current,
        atMs: nowMs,
        replyToId: input.replyToId,
        mentions: input.mentions,
        attachments: localAtt.length ? localAtt : undefined,
      });
      outbox.current.set(clientId, { threadId: id, message: pending, input, attempts: 0 });
      setState((s) => ({ ...s, messages: [...s.messages, pending] }));
      await deliver(clientId);
    },
    [deliver, jumpToLatest],
  );

  const retry = useCallback(
    (clientId: string) => {
      const entry = outbox.current.get(clientId);
      if (!entry) return;
      entry.attempts = 0;
      void deliver(clientId);
    },
    [deliver],
  );

  const discard = useCallback((clientId: string) => {
    const entry = outbox.current.get(clientId);
    if (entry?.timer) clearTimeout(entry.timer);
    outbox.current.delete(clientId);
    setState((s) => ({ ...s, messages: patchPending(s.messages, clientId, null) }));
  }, []);

  // ----- правка, удаление, закрепление -----
  const edit = useCallback(
    async (messageId: string, text: string): Promise<string | null> => {
      const id = idRef.current;
      const before = stateRef.current.messages.find((m) => m.id === messageId);
      if (!before) return 'Сообщение не найдено.';
      const trimmed = text.trim();
      setState((s) => ({
        ...s,
        messages: s.messages.map((m) => (m.id === messageId ? { ...m, text: trimmed, editedAt: new Date().toISOString() } : m)),
      }));
      try {
        const res = await timed(() => editChatMessage(id, messageId, trimmed));
        apply(id, res, 'merge');
        return null;
      } catch (e) {
        if (idRef.current === id) {
          setState((s) => ({ ...s, messages: s.messages.map((m) => (m.id === messageId ? before : m)) }));
        }
        return messageOf(e);
      }
    },
    [apply, timed],
  );

  const remove = useCallback(
    async (messageId: string): Promise<string | null> => {
      const id = idRef.current;
      try {
        const res = await timed(() => deleteChatMessage(id, messageId));
        apply(id, res, 'merge');
        return null;
      } catch (e) {
        return messageOf(e);
      }
    },
    [apply, timed],
  );

  const pin = useCallback(
    async (messageId: string, pinned: boolean): Promise<string | null> => {
      const id = idRef.current;
      try {
        const res = await timed(() => pinChatMessage(id, messageId, pinned));
        apply(id, res, 'merge');
        return null;
      } catch (e) {
        return messageOf(e);
      }
    },
    [apply, timed],
  );

  // ----- подгрузка -----
  const loadOlder = useCallback(async () => {
    const id = idRef.current;
    const s = stateRef.current;
    if (loadingOlder.current || !s.hasMoreBefore) return;
    const first = s.messages.find((m) => m.seq !== undefined);
    if (!first) return;
    loadingOlder.current = true;
    try {
      const res = await timed(() => fetchChatMessages(id, { beforeSeq: first.seq, limit: PAGE }));
      apply(id, res, 'older');
    } finally {
      loadingOlder.current = false;
    }
  }, [apply, timed]);

  const loadNewer = useCallback(async () => {
    const id = idRef.current;
    const s = stateRef.current;
    if (!s.hasMoreAfter) return;
    const last = [...s.messages].reverse().find((m) => m.seq !== undefined);
    if (!last) return;
    const res = await timed(() => fetchChatMessages(id, { afterSeq: last.seq, limit: PAGE }));
    apply(id, res, 'newer');
  }, [apply, timed]);

  const ensureLoaded = useCallback(
    async (seq: number): Promise<boolean> => {
      const id = idRef.current;
      if (stateRef.current.messages.some((m) => m.seq === seq)) return true;
      try {
        const res = await timed(() => fetchChatMessages(id, { aroundSeq: seq, limit: PAGE }));
        apply(id, res, 'around');
        return res.messages.some((m) => m.seq === seq);
      } catch {
        return false;
      }
    },
    [apply, timed],
  );

  // ----- прочитано -----
  const markReadUpTo = useCallback((seq: number) => {
    if (!idRef.current || seq <= metaRef.current.myReadSeq || seq <= readTarget.current) return;
    readTarget.current = seq;
    if (readTimer.current) clearTimeout(readTimer.current);
    readTimer.current = setTimeout(async () => {
      readTimer.current = null;
      const id = idRef.current;
      const upTo = readTarget.current;
      try {
        const res = await markChatRead(id, upTo);
        if (idRef.current !== id) return;
        setMeta((m) => metaFrom(res, m));
        onReadRef.current();
      } catch {
        // не вышло: попробуем при следующем движении ленты
        readTarget.current = 0;
      }
    }, 500);
  }, []);

  useEffect(() => {
    readTarget.current = 0;
    return () => {
      if (readTimer.current) clearTimeout(readTimer.current);
      readTimer.current = null;
    };
  }, [threadId]);

  const reload = useCallback(() => {
    setReloadTick((n) => n + 1);
  }, []);

  const pinned = useMemo(() => derivePinned(meta.pinned, state.messages), [meta.pinned, state.messages]);

  return {
    state,
    meta,
    pinned,
    openUnread,
    loadedFor,
    loading,
    loadError,
    online,
    pollError,
    clockOffsetMs,
    send,
    retry,
    discard,
    edit,
    remove,
    pin,
    loadOlder,
    loadNewer,
    jumpToLatest,
    ensureLoaded,
    markReadUpTo,
    reload,
  };
}
