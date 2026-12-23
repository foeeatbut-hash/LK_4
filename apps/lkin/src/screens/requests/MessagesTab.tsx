import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, FileText, Link2, MessageSquare, Search, Send } from 'lucide-react';
import { validateExternalHttpsUrl } from './RequestCard';

type ThreadKind = 'support' | 'discussion' | 'request' | 'project';
type Filter = 'waiting' | 'support' | 'all';

interface ThreadItem {
  id: string; kind: ThreadKind; subject: string; projectName: string; orgName: string;
  requestId: string | null; requestCode: string | null; updatedAt: string;
  unread: number; waiting: boolean; closed: boolean;
  last: { authorName: string; fromStaff: boolean; text: string } | null;
}
interface ThreadFile { id: string; name: string; size: number; storage: 'chat' | 'link' | 'lkin'; url?: string }
interface ThreadMessage {
  id: string; seq: number; fromStaff: boolean; authorName: string; at: string; text: string;
  deleted: boolean; edited: boolean; internal: boolean; system: boolean; files: ThreadFile[];
}

const KIND_LABEL: Record<ThreadKind, string> = { support: 'Поддержка', discussion: 'Обсуждение', request: 'По заявке', project: 'По проекту' };
const FILTERS: Array<{ id: Filter; label: string }> = [{ id: 'waiting', label: 'Ждут ответа' }, { id: 'support', label: 'Поддержка' }, { id: 'all', label: 'Все' }];
const MAX_REPLY = 4000;

const fmt = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
};
const newClientId = () => `r-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

interface ApiAnswer { ok?: boolean; code?: string; message?: string }

export interface MessagesTabProps {
  canReply: boolean;
  /** Меняется, когда из кабинета пришло сообщение или нажали «Обновить». */
  refreshKey: number;
  onWaitingChange: (count: number) => void;
  onOffline: (message: string | null) => void;
  onOpenRequest: (requestId: string) => void;
}

/** Переписка проектировщиков из LKOUT: обращения в поддержку, обсуждения и темы заявок. */
export const MessagesTab: React.FC<MessagesTabProps> = ({ canReply, refreshKey, onWaitingChange, onOffline, onOpenRequest }) => {
  const [filter, setFilter] = useState<Filter>('waiting');
  const [query, setQuery] = useState('');
  const [items, setItems] = useState<ThreadItem[] | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [thread, setThread] = useState<ThreadItem | null>(null);
  const [messages, setMessages] = useState<ThreadMessage[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [localTick, setLocalTick] = useState(0);
  const feedRef = useRef<HTMLDivElement>(null);
  const selectedRef = useRef<string | null>(null);
  selectedRef.current = selectedId;
  // Ключ неудачной отправки: повтор того же текста не создаст второе сообщение.
  const pendingRef = useRef<{ threadId: string; text: string; clientId: string } | null>(null);
  const draft = selectedId ? drafts[selectedId] ?? '' : '';

  const call = useCallback(async <T extends object>(path: string, init?: RequestInit): Promise<(ApiAnswer & T) | null> => {
    try {
      const res = await fetch(`/api/portal/threads${path}`, { credentials: 'include', ...init });
      const data = (await res.json().catch(() => ({}))) as ApiAnswer & T;
      if (res.status === 503 || data.code === 'PORTAL_OFFLINE') { onOffline(data.message || 'Нет связи с кабинетом проектировщика.'); return null; }
      onOffline(null);
      if (!res.ok || !data.ok) { setError(data.message || 'Не удалось загрузить сообщения.'); return null; }
      return data;
    } catch (e) {
      if ((e as Error)?.name !== 'AbortError') onOffline('Нет связи с кабинетом проектировщика.');
      return null;
    }
  }, [onOffline]);

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      const qs = new URLSearchParams({ filter });
      if (query.trim()) qs.set('q', query.trim());
      const data = await call<{ items: ThreadItem[]; waiting: number }>(`?${qs.toString()}`, { signal: controller.signal });
      if (controller.signal.aborted) return;
      if (data) { setItems(data.items); onWaitingChange(data.waiting); } else setItems((prev) => prev ?? []);
    }, query ? 250 : 0);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [filter, query, refreshKey, localTick, call, onWaitingChange]);

  useEffect(() => {
    if (!selectedId) { setThread(null); setMessages([]); return; }
    const controller = new AbortController();
    void (async () => {
      const data = await call<{ thread: ThreadItem; messages: ThreadMessage[]; hasMore: boolean }>(`/${encodeURIComponent(selectedId)}`, { signal: controller.signal });
      if (!data || controller.signal.aborted) return;
      setThread(data.thread);
      // Показанную раньше историю не теряем, когда приходит новое сообщение
      const firstSeq = data.messages[0]?.seq ?? 0;
      setMessages((prev) => (data.hasMore ? [...prev.filter((m) => m.seq < firstSeq), ...data.messages] : data.messages));
      setHasMore((prev) => (data.hasMore ? prev || firstSeq > 1 : false));
      const lastSeq = data.messages[data.messages.length - 1]?.seq ?? 0;
      if (canReply && data.thread.unread > 0) {
        const read = await call(`/${encodeURIComponent(selectedId)}/read`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ seq: lastSeq }) });
        if (read) setItems((prev) => prev?.map((t) => (t.id === selectedId ? { ...t, unread: 0 } : t)) ?? prev);
      }
    })();
    return () => controller.abort();
  }, [selectedId, refreshKey, localTick, canReply, call]);

  const lastId = messages[messages.length - 1]?.id;
  useEffect(() => { const el = feedRef.current; if (el) el.scrollTop = el.scrollHeight; }, [lastId, selectedId]);

  const open = (id: string) => {
    if (id === selectedId) return;
    setError(null); setMessages([]); setThread(null); setHasMore(false); setSelectedId(id);
  };

  const loadOlder = async () => {
    if (!selectedId || !messages.length) return;
    const id = selectedId;
    const data = await call<{ messages: ThreadMessage[]; hasMore: boolean }>(`/${encodeURIComponent(id)}?before=${messages[0].seq}`);
    if (!data || selectedRef.current !== id) return;
    setMessages((prev) => [...data.messages, ...prev]);
    setHasMore(data.hasMore);
  };

  const send = async () => {
    const text = draft.trim();
    if (!selectedId || !text || sending) return;
    const id = selectedId;
    const pending = pendingRef.current;
    const clientId = pending && pending.threadId === id && pending.text === text ? pending.clientId : newClientId();
    pendingRef.current = { threadId: id, text, clientId };
    setSending(true); setError(null);
    const data = await call(`/${encodeURIComponent(id)}/reply`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, clientId }) });
    setSending(false);
    if (!data) return;
    pendingRef.current = null;
    setDrafts((prev) => ({ ...prev, [id]: '' }));
    setLocalTick((n) => n + 1);
  };

  return (
    <div className="@container flex flex-1 min-h-0">
      <div className={`${selectedId ? 'hidden @[720px]:flex' : 'flex'} w-full @[720px]:w-[320px] shrink-0 flex-col min-h-0 @[720px]:border-r border-[var(--flux-line)]`}>
        <div className="p-3 space-y-2 border-b border-[var(--flux-line)]">
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Какие сообщения показать">
            {FILTERS.map((f) => (
              <button key={f.id} type="button" aria-pressed={filter === f.id} onClick={() => setFilter(f.id)} className={`fx-btn fx-btn-sm ${filter === f.id ? 'fx-btn-primary' : ''}`}>{f.label}</button>
            ))}
          </div>
          <div className="relative">
            <Search className="absolute left-2 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[var(--flux-text-muted)] pointer-events-none" />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Тема, проект, организация" aria-label="Поиск по сообщениям" className="fx-input h-8 w-full" style={{ paddingLeft: 28 }} />
          </div>
        </div>
        <div className="flex-1 min-h-0 overflow-y-auto">
          {items === null ? (
            <div className="p-3 space-y-2" aria-busy="true">{[0, 1, 2].map((i) => <div key={i} className="h-14 rounded bg-[var(--flux-sel)] animate-pulse" />)}</div>
          ) : items.length === 0 ? (
            <div className="fx-empty py-8"><div className="fx-empty-title">{query.trim() ? 'Ничего не найдено' : filter === 'waiting' ? 'Ответа никто не ждёт' : 'Сообщений пока нет'}</div></div>
          ) : (
            <ul className="divide-y divide-[var(--flux-line)]">
              {items.map((t) => (
                <li key={t.id}>
                  <button type="button" data-thread={t.id} aria-current={t.id === selectedId} onClick={() => open(t.id)} className={`w-full text-left px-3 py-2.5 text-[13px] ${t.id === selectedId ? 'bg-[var(--flux-sel)]' : 'hover:bg-[var(--flux-sel)]'}`}>
                    <div className="flex items-baseline justify-between gap-2">
                      <span className={`truncate ${t.unread > 0 ? 'font-semibold' : 'font-medium'}`}>{t.subject}</span>
                      <span className="shrink-0 text-[11px] tabular-nums text-[var(--flux-text-muted)]">{fmt(t.updatedAt)}</span>
                    </div>
                    <div className="truncate text-xs text-[var(--flux-text-muted)]">{[t.orgName, t.projectName].filter(Boolean).join(' · ')}</div>
                    <div className="mt-0.5 flex items-center gap-2">
                      <span className="min-w-0 flex-1 truncate text-xs text-[var(--flux-text-muted)]">{t.last ? `${t.last.authorName}: ${t.last.text}` : ''}</span>
                      {t.unread > 0 && <span className="fx-badge fx-badge-accent shrink-0 tabular-nums" aria-label={`Непрочитанных: ${t.unread}`}>{t.unread}</span>}
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <div className={`${selectedId ? 'flex' : 'hidden @[720px]:flex'} flex-1 min-w-0 flex-col min-h-0`}>
        {!selectedId ? (
          <div className="fx-empty flex-1 items-center justify-center text-center"><MessageSquare className="w-6 h-6 text-[var(--flux-text-muted)]" /><div className="fx-empty-title mt-2">Выберите сообщение слева</div></div>
        ) : (
          <>
            <div className="flex items-start gap-2 px-4 py-2.5 border-b border-[var(--flux-line)]">
              <button type="button" onClick={() => setSelectedId(null)} aria-label="К списку сообщений" className="fx-btn fx-btn-sm @[720px]:hidden shrink-0"><ArrowLeft className="w-3.5 h-3.5" /></button>
              <div className="min-w-0 flex-1">
                <div className="text-[13px] font-semibold truncate">{thread?.subject ?? 'Загрузка…'}</div>
                {thread && <div className="text-xs text-[var(--flux-text-muted)] truncate">{[KIND_LABEL[thread.kind], thread.orgName, thread.projectName].filter(Boolean).join(' · ')}</div>}
              </div>
              {thread?.requestId && <button type="button" onClick={() => onOpenRequest(thread.requestId!)} className="fx-btn fx-btn-sm shrink-0">Заявка {thread.requestCode ?? ''}</button>}
            </div>
            <div ref={feedRef} className="flex-1 min-h-0 overflow-y-auto px-4 py-3 space-y-2" role="log" aria-label="Переписка">
              {hasMore && <div className="text-center"><button type="button" onClick={() => void loadOlder()} className="fx-btn fx-btn-sm">Показать ранние</button></div>}
              {messages.map((m) => m.system ? (
                <div key={m.id} className="text-center text-xs text-[var(--flux-text-muted)]">{m.text}</div>
              ) : (
                <div key={m.id} className={`flex ${m.fromStaff ? 'justify-end' : 'justify-start'}`}>
                  <div className={`max-w-[85%] rounded-[var(--flux-radius-md)] border border-[var(--flux-line)] px-3 py-2 text-[13px] ${m.fromStaff ? 'bg-[var(--flux-sel)]' : 'bg-[var(--flux-surface)]'}`}>
                    <div className="flex flex-wrap items-baseline gap-x-2 text-xs text-[var(--flux-text-muted)]">
                      <span className="font-medium text-[var(--flux-text)]">{m.authorName}</span>
                      <span className="tabular-nums">{fmt(m.at)}</span>
                      {m.edited && !m.deleted && <span>изменено</span>}
                      {m.internal && <span>внутренняя заметка</span>}
                    </div>
                    {m.deleted ? <div className="mt-0.5 text-[var(--flux-text-muted)]">Сообщение удалено</div> : m.text && <div className="mt-0.5 whitespace-pre-wrap [overflow-wrap:anywhere]">{m.text}</div>}
                    {m.files.map((f, i) => <FileRow key={`${f.id}-${i}`} threadId={selectedId} file={f} />)}
                  </div>
                </div>
              ))}
            </div>
            {error && <div role="alert" className="px-4 py-2 fx-error">{error}</div>}
            {thread?.closed ? (
              <div className="px-4 py-3 border-t border-[var(--flux-line)] text-xs text-[var(--flux-text-muted)]">Переписка закрыта: ответить в неё нельзя.</div>
            ) : canReply ? (
              <form className="flex items-end gap-2 px-4 py-3 border-t border-[var(--flux-line)]" onSubmit={(e) => { e.preventDefault(); void send(); }}>
                <textarea
                  value={draft} maxLength={MAX_REPLY} rows={2} placeholder="Ответ проектировщику" aria-label="Ответ проектировщику"
                  onChange={(e) => { const value = e.target.value; setDrafts((prev) => ({ ...prev, [selectedId]: value })); }}
                  onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); } }}
                  className="fx-input flex-1 min-w-0 resize-none py-1.5" style={{ height: 'auto' }}
                />
                <button type="submit" disabled={sending || !draft.trim()} className="fx-btn fx-btn-primary shrink-0"><Send className="w-3.5 h-3.5 mr-1" />{sending ? 'Отправка…' : 'Ответить'}</button>
              </form>
            ) : (
              <div className="px-4 py-3 border-t border-[var(--flux-line)] text-xs text-[var(--flux-text-muted)]">Отвечать могут сотрудники с правом «Работа с заявками».</div>
            )}
          </>
        )}
      </div>
    </div>
  );
};

const FileRow: React.FC<{ threadId: string; file: ThreadFile }> = ({ threadId, file }) => {
  const size = file.size > 0 ? ` · ${Math.max(1, Math.round(file.size / 1024))} КБ` : '';
  if (file.storage === 'link') {
    const check = validateExternalHttpsUrl(file.url);
    return (
      <div className="mt-1.5 flex items-center gap-1.5 text-xs min-w-0">
        <Link2 className="w-3.5 h-3.5 shrink-0" />
        {check.ok === true
          ? <a href={check.url} target="_blank" rel="noopener noreferrer" title={check.url} className="underline truncate">{file.name} ({check.hostname})</a>
          : <span className="truncate">{file.name}: ссылка не открывается</span>}
      </div>
    );
  }
  return (
    <div className="mt-1.5 flex items-center gap-1.5 text-xs min-w-0">
      <FileText className="w-3.5 h-3.5 shrink-0" />
      {file.storage === 'lkin'
        ? <span className="truncate" title="Файл лежит в папке проекта">{file.name}{size} · в папке проекта</span>
        : <a href={`/api/portal/threads/${encodeURIComponent(threadId)}/files/${encodeURIComponent(file.id)}`} target="_blank" rel="noopener noreferrer" className="underline truncate">{file.name}{size}</a>}
    </div>
  );
};
