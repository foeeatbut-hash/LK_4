import React from 'react';
import { Send } from 'lucide-react';
import { threadListeners, useChatStore, type ChatMessage, type ChatUser } from '../../store/chatStore';
import { useToastStore } from '../../store/toastStore';
import { timeOf } from './grouping';
import { decodeShare } from '../../lib/shareLink';
import { loadLinks, loadThread, searchFiles, searchMessages, type FileHit, type MessageHit } from './messengerApi';
import type { HistorySearchResult } from './ChatSidebar';

/**
 * Ветка обсуждения и окно поиска — в панели справа (M1, доска 2).
 * Ветка перечитывается тем же опросом, что и лента: ответ, написанный на
 * другом компьютере (другом сервере на общей базе), появится без сокета.
 */
export function ThreadPanel({ rootId, me, render, canPost }: {
  rootId: string; me: string; canPost: boolean;
  render: (msg: ChatMessage) => React.ReactNode;
}) {
  const { addToast } = useToastStore();
  const [root, setRoot] = React.useState<ChatMessage | null>(null);
  const [replies, setReplies] = React.useState<ChatMessage[]>([]);
  const [text, setText] = React.useState('');
  const [toFeed, setToFeed] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const reload = React.useCallback(() => loadThread(rootId).then((b) => { setRoot(b.root); setReplies(b.replies || []); }).catch(() => setRoot(null)), [rootId]);
  React.useEffect(() => {
    void reload();
    const timer = window.setInterval(() => { if (!document.hidden) void reload(); }, 12000);
    const listen = (m: ChatMessage) => { if (m.threadRootId === rootId) setReplies((cur) => cur.some((x) => x.id === m.id) ? cur : [...cur, m]); };
    threadListeners.add(listen);
    return () => { window.clearInterval(timer); threadListeners.delete(listen); };
  }, [rootId, reload]);
  const send = async () => {
    if (!text.trim() || busy) return;
    setBusy(true);
    try {
      const sent = await useChatStore.getState().sendMessage(me, text, null, null, [], null, false, { threadRootId: rootId, threadInFeed: toFeed });
      if (sent) setReplies((cur) => cur.some((x) => x.id === sent.id) ? cur : [...cur, sent]);
      setText('');
    } catch (e: any) { addToast(e.message || 'Не удалось отправить ответ', 'error'); }
    finally { setBusy(false); }
  };
  if (!root) return <p className="p-3 text-xs text-slate-500 dark:text-slate-400">Загрузка ветки…</p>;
  const row = (m: ChatMessage) => <div key={m.id} className="px-3 py-2">
    <div className="flex items-baseline gap-2 text-xs"><span className="font-medium text-emerald-700 dark:text-emerald-400">{m.senderId === me ? 'Вы' : m.sender?.name}</span><span className="text-slate-500 dark:text-slate-400">{timeOf(m.createdAt)}</span></div>
    <div className="text-[13px] leading-5">{m.deletedAt ? <span className="text-slate-500 dark:text-slate-400">Сообщение удалено</span> : render(m)}</div>
  </div>;
  return <div className="flex flex-col min-h-0 flex-1">
    <div className="border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">{row(root)}</div>
    <div className="px-3 py-1 fx-label">{replies.length ? `Ответов: ${replies.length}` : 'Ответов пока нет'}</div>
    <div className="flex-1 overflow-y-auto">{replies.map(row)}</div>
    {canPost && <div className="p-2 border-t border-slate-200 dark:border-slate-800 space-y-1">
      <textarea value={text} onChange={(e) => setText(e.target.value)} rows={2} placeholder="Ответить в ветке" aria-label="Ответить в ветке" className="fx-input w-full h-auto py-1 resize-none"
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send(); } }} />
      <div className="flex items-center gap-2">
        <label className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 flex-1"><input type="checkbox" checked={toFeed} onChange={(e) => setToFeed(e.target.checked)} />Показать ответ и в общей ленте</label>
        <button type="button" className="fx-btn fx-btn-primary fx-btn-sm" disabled={busy || !text.trim()} onClick={() => void send()}><Send className="w-3.5 h-3.5" />Отправить</button>
      </div>
    </div>}
  </div>;
}

type Kind = 'msg' | 'files' | 'tags' | 'links';

export function SearchPanel({ chatKey, chatTitle, people, onOpenResult, onShareClick, onOpenTag }: {
  chatKey: string; chatTitle: string; people: ChatUser[];
  onOpenResult: (r: HistorySearchResult) => void; onShareClick: (token: string) => void; onOpenTag: (tag: string) => void;
}) {
  const [q, setQ] = React.useState('');
  const [scope, setScope] = React.useState<'chat' | 'all'>('chat');
  const [kind, setKind] = React.useState<Kind>('msg');
  const [author, setAuthor] = React.useState('');
  const [period, setPeriod] = React.useState<'all' | 'week' | 'month'>('all');
  const [msgs, setMsgs] = React.useState<MessageHit[]>([]);
  const [total, setTotal] = React.useState(0);
  const [files, setFiles] = React.useState<FileHit[]>([]);
  const [links, setLinks] = React.useState<Array<{ messageId: string; value: string; internal: boolean; sender: string }>>([]);
  const [tags, setTags] = React.useState<Array<{ identifier: string; messageIds: string[] }>>([]);
  const [state, setState] = React.useState<'idle' | 'loading' | 'error'>('idle');
  const conv = chatKey.startsWith('group=') ? { type: 'GROUP' as const, id: chatKey.slice(6) } : { type: 'DIRECT' as const, id: chatKey.slice(5) };
  React.useEffect(() => {
    const query = q.trim();
    if (!query) { setMsgs([]); setFiles([]); setLinks([]); setTags([]); setTotal(0); return; }
    const controller = new AbortController();
    const since = period === 'all' ? undefined : new Date(Date.now() - (period === 'week' ? 7 : 31) * 86400000).toISOString();
    const chatId = scope === 'chat' ? chatKey : undefined;
    setState('loading');
    const timer = window.setTimeout(async () => {
      try {
        const needle = query.toLocaleLowerCase('ru-RU');
        if (kind === 'msg') { const b = await searchMessages(query, { chatId, senderId: author || undefined, since, signal: controller.signal }); setMsgs(b.results || []); setTotal(b.total || 0); }
        else if (kind === 'files') setFiles((await searchFiles(query, chatId, controller.signal)).items || []);
        else if (kind === 'links') setLinks(((await loadLinks(conv.type, conv.id)).items || []).filter((l) => (l.internal ? decodeShare(l.value)?.l || '' : l.value).toLocaleLowerCase('ru-RU').includes(needle)));
        else {
          const res = await fetch(`/api/chat/tags?type=${conv.type}&conversationId=${encodeURIComponent(conv.id)}`, { signal: controller.signal });
          const body = await res.json().catch(() => ({}));
          setTags((body.items || []).filter((t: any) => String(t.identifier).toLocaleLowerCase('ru-RU').includes(needle)));
        }
        setState('idle');
      } catch (e: any) { if (e?.name !== 'AbortError') setState('error'); }
    }, 250);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [q, scope, kind, author, period, chatKey]);
  const toResult = (chatId: string, messageId: string, title: string, createdAt: string, snippet: string): HistorySearchResult => ({
    chatId, messageId, snippet, createdAt, title, type: chatId.startsWith('group=') ? 'GROUP' : 'DIRECT', ...(chatId.startsWith('group=') ? { groupId: chatId.slice(6) } : { peerId: chatId.slice(5) }),
  });
  const onlyHere = kind === 'tags' || kind === 'links';
  return <div className="p-3 space-y-2 select-text">
    <input type="search" autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Что ищем" aria-label="Что ищем" className="fx-input w-full" />
    <div className="fx-segctl" role="group" aria-label="Где искать">
      <button type="button" aria-pressed={scope === 'chat' || onlyHere} onClick={() => setScope('chat')}>В этом разговоре</button>
      <button type="button" aria-pressed={scope === 'all' && !onlyHere} disabled={onlyHere} onClick={() => setScope('all')}>Во всех</button>
    </div>
    <div className="fx-seg" role="group" aria-label="Что искать">
      {([['msg', 'Сообщения'], ['files', 'Файлы'], ['tags', 'Теги'], ['links', 'Ссылки']] as const).map(([id, label]) => <button key={id} type="button" aria-pressed={kind === id} onClick={() => setKind(id)}>{label}</button>)}
    </div>
    {kind === 'msg' && <div className="grid grid-cols-2 gap-2">
      <label className="text-xs"><span className="fx-label block">Автор</span><select className="fx-input w-full" value={author} onChange={(e) => setAuthor(e.target.value)}>
        <option value="">Любой</option>{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
      <label className="text-xs"><span className="fx-label block">Период</span><select className="fx-input w-full" value={period} onChange={(e) => setPeriod(e.target.value as any)}>
        <option value="all">Всё время</option><option value="week">Неделя</option><option value="month">Месяц</option></select></label>
    </div>}
    {onlyHere && <p className="text-xs text-slate-500 dark:text-slate-400">Теги и ссылки ищутся в разговоре «{chatTitle}».</p>}
    {state === 'error' && <p className="text-xs text-rose-700 dark:text-rose-300">Поиск сейчас недоступен.</p>}
    {q.trim() && state === 'idle' && <p className="fx-label">Найдено: {kind === 'msg' ? total : kind === 'files' ? files.length : kind === 'links' ? links.length : tags.length}</p>}
    <div className="space-y-1">
      {kind === 'msg' && msgs.map((m) => <button key={m.messageId} type="button" className="fx-li h-auto min-h-[44px] py-1 w-full text-left" onClick={() => onOpenResult(m)}>
        <span className="min-w-0 flex-1"><span className="flex gap-2"><span className="min-w-0 flex-1 truncate">{m.title || chatTitle}</span><span className="text-xs text-slate-500 dark:text-slate-400">{new Date(m.createdAt).toLocaleDateString('ru-RU')}</span></span>
          <span className="block text-xs text-slate-600 dark:text-slate-300 line-clamp-2">{m.snippet.replace(/\[\[s:[A-Za-z0-9_\-]+\]\]/g, 'ссылка')}</span></span></button>)}
      {kind === 'files' && files.map((f) => <button key={f.id} type="button" className="fx-li h-auto min-h-[44px] py-1 w-full text-left" onClick={() => onOpenResult(toResult(f.chatId, f.messageId, f.title, f.createdAt, f.fileName))}>
        <span className="min-w-0 flex-1"><span className="block truncate font-mono text-xs">{f.fileName}</span><span className="block truncate text-xs text-slate-500 dark:text-slate-400">{f.title} · {f.sender}</span></span></button>)}
      {kind === 'links' && links.map((l, i) => <button key={`${l.messageId}-${i}`} type="button" className="fx-li h-auto min-h-[44px] py-1 w-full text-left" onClick={() => (l.internal ? onShareClick(l.value) : window.open(l.value, '_blank', 'noopener'))}>
        <span className="min-w-0 flex-1"><span className="block truncate">{l.internal ? decodeShare(l.value)?.l || 'Ссылка LK-in' : l.value}</span><span className="block truncate text-xs text-slate-500 dark:text-slate-400">{l.sender}</span></span></button>)}
      {kind === 'tags' && tags.map((t) => <button key={t.identifier} type="button" className="fx-li h-9 w-full text-left" onClick={() => onOpenTag(t.identifier)}>
        <span className="min-w-0 flex-1 truncate font-mono text-xs">{t.identifier}</span><span className="fx-n">{t.messageIds.length}</span></button>)}
    </div>
  </div>;
}
