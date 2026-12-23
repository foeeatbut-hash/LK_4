import { roleTitleOf } from '../../lib/roles';
import React from 'react';
import { Avatar, IconBtn } from '../ui';
import { Archive, AtSign, BellOff, FileText, MessageSquare, MoreHorizontal, Pencil, Pin, Plus, Radio, Search, Users } from 'lucide-react';
import type { ChatGroup, ChatUser } from '../../store/chatStore';
import { matchUsers } from '../../lib/chatSearch';
import { employeeMatchesQuery } from './chatFilters';
import { BUILTIN_FOLDERS, archivedRows, folderUnread, rowsOfFolder, type ChatKind, type CustomFolder } from './chatFolders';
import { searchFiles, searchMessages, type FileHit, type MessageHit } from './messengerApi';
import FolderEditor from './FolderEditor';

/**
 * Список разговоров нового Мессенджера (M1, доска 2 макета).
 *
 * Сверху — папки строкой вкладок с числом непрочитанного (разговоры «без
 * звука» не считаются). Строка разговора — две строки и кружок: имя, время,
 * последнее сообщение или красное «Черновик:», знак «@», где упомянули вас,
 * закреп и «без звука». Поиск один на всё: разговоры, люди, сообщения, файлы.
 */

export interface ChatIndexRow {
  id: string;
  type: 'DIRECT' | 'GROUP';
  title: string;
  peerId?: string;
  groupId?: string;
  lastMessage: string;
  lastMessageAt: string | null;
  unreadCount: number;
  kind?: ChatKind;
  projectId?: string | null;
  hasRequests?: boolean;
  mention?: boolean;
  lastReadAt?: string | null;
  pinned?: boolean;
  pinnedAt?: string | null;
  muted?: boolean;
  archived?: boolean;
  draft?: { text: string; replyToId?: string | null; updatedAt?: string } | null;
}

/** Результат поиска, по которому открывается разговор на нужном сообщении */
export interface HistorySearchResult {
  chatId: string;
  messageId: string;
  snippet: string;
  createdAt: string;
  type: 'DIRECT' | 'GROUP';
  title: string;
  peerId?: string;
  groupId?: string;
}

export type MessengerSection = 'chats' | 'employees';

function chatTime(value: string | null | undefined): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const today = new Date();
  const yesterday = new Date(today); yesterday.setDate(today.getDate() - 1);
  if (date.toDateString() === today.toDateString()) return date.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  if (date.toDateString() === yesterday.toDateString()) return 'вчера';
  return date.toLocaleDateString('ru-RU', { day: '2-digit', month: 'short' });
}

/** Текст без служебных токенов ссылок — для строки списка */
const preview = (text: string) => String(text || '').replace(/\[\[s:[A-Za-z0-9_\-]+\]\]/g, 'ссылка').replace(/\s+/g, ' ').trim();

interface Props {
  users: ChatUser[];
  groups: ChatGroup[];
  currentUserId?: string;
  hiddenOnMobile?: boolean;
  activeKey: string | null;
  unreadByKey: Record<string, number>;
  onlineIds: string[];
  chatIndex: ChatIndexRow[];
  chatIndexReady: boolean;
  folders: CustomFolder[];
  typingKeys: Record<string, string>;
  section: MessengerSection;
  onSectionChange: (value: MessengerSection) => void;
  query: string;
  onQueryChange: (value: string) => void;
  onCreateGroup: () => void;
  onOpenDirect: (id: string) => void;
  onOpenGroup: (id: string) => void;
  onOpenSearchResult: (result: HistorySearchResult) => void;
  onSetting: (chatKey: string, patch: { pinned?: boolean; muted?: boolean; archived?: boolean }) => void;
  onFoldersChanged: () => void;
}

export default function ChatSidebar(props: Props) {
  const {
    users, groups, currentUserId, hiddenOnMobile, activeKey, unreadByKey, onlineIds, chatIndex, chatIndexReady, folders, typingKeys,
    section, onSectionChange, query, onQueryChange, onCreateGroup, onOpenDirect, onOpenGroup, onOpenSearchResult, onSetting, onFoldersChanged,
  } = props;
  const [folder, setFolder] = React.useState<string>(() => localStorage.getItem('flux-chat-folder') || 'all');
  const [showArchive, setShowArchive] = React.useState(false);
  const [menuFor, setMenuFor] = React.useState<string | null>(null);
  const [editor, setEditor] = React.useState<CustomFolder | 'new' | null>(null);
  React.useEffect(() => { localStorage.setItem('flux-chat-folder', folder); }, [folder]);
  React.useEffect(() => { if (folder !== 'all' && !BUILTIN_FOLDERS.some((f) => f.id === folder) && !folders.some((f) => f.id === folder) && chatIndexReady) setFolder('all'); }, [folders, folder, chatIndexReady]);

  // Пока индекс не пришёл, список строится из групп: как раньше
  const rows: ChatIndexRow[] = chatIndexReady ? chatIndex : groups.map((g) => ({
    id: `group=${g.id}`, type: 'GROUP', title: g.name, groupId: g.id, lastMessage: '', lastMessageAt: null,
    unreadCount: unreadByKey[`group=${g.id}`] || 0, kind: g.type === 'CHANNEL' ? 'CHANNEL' : g.type === 'PROJECT' ? 'PROJECT' : 'GROUP',
  }));
  const groupOf = (id?: string) => groups.find((g) => g.id === id);
  const tabs = [...BUILTIN_FOLDERS.map((f) => ({ id: f.id, name: f.name, custom: null as CustomFolder | null })), ...folders.map((f) => ({ id: f.id, name: f.name, custom: f }))];
  const visible = rowsOfFolder(rows, folder, folders);
  const archived = archivedRows(rows);
  const open = (row: ChatIndexRow) => { setMenuFor(null); if (row.type === 'GROUP' && row.groupId) onOpenGroup(row.groupId); else if (row.peerId) onOpenDirect(row.peerId); };
  const activeCustom = folders.find((f) => f.id === folder) || null;

  const renderRow = (row: ChatIndexRow) => {
    const active = row.id === activeKey;
    const g = groupOf(row.groupId);
    const isGroup = row.type === 'GROUP';
    const typing = typingKeys[row.id];
    const draft = row.draft?.text && !active ? preview(row.draft.text) : '';
    const sub = typing ? `${typing} печатает…` : row.lastMessage ? preview(row.lastMessage)
      : row.kind === 'SAVED' ? 'Ваши заметки, ссылки и файлы' : row.kind === 'CHANNEL' ? 'Канал' : row.kind === 'PROJECT' ? 'Группа проекта' : isGroup ? `Группа · ${g?.members?.length || 0} уч.` : '';
    const peer = row.peerId ? users.find((u) => u.id === row.peerId) : null;
    return <div key={row.id} className="group/row relative">
      <button type="button" onClick={() => open(row)} aria-current={active || undefined}
        onContextMenu={(e) => { e.preventDefault(); setMenuFor(row.id); }}
        className="fx-li h-[52px] w-full text-left pr-8">
        {isGroup ? <span className="w-8 h-8 shrink-0 rounded-md flex items-center justify-center bg-slate-150 dark:bg-slate-800 text-slate-600 dark:text-slate-350" aria-hidden>
          {row.kind === 'CHANNEL' ? <Radio className="w-4 h-4" /> : <Users className="w-4 h-4" />}</span>
          : row.kind === 'SAVED' ? <span className="w-8 h-8 shrink-0 rounded-full flex items-center justify-center bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300" aria-hidden><Pin className="w-4 h-4" /></span>
          : <Avatar name={row.title || peer?.name || ''} online={!!row.peerId && onlineIds.includes(row.peerId)} />}
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1 leading-5">
            <span className={`min-w-0 flex-1 truncate ${row.unreadCount > 0 ? 'font-semibold' : ''}`}>{row.title}</span>
            {row.pinned && <Pin className="w-3 h-3 shrink-0 text-slate-400" aria-label="Закреплён" />}
            {row.muted && <BellOff className="w-3 h-3 shrink-0 text-slate-400" aria-label="Без звука" />}
            {row.lastMessageAt && <span className="shrink-0 text-xs font-normal text-slate-500 dark:text-slate-400">{chatTime(row.lastMessageAt)}</span>}
          </span>
          <span className="flex items-center gap-1 text-xs leading-4">
            <span className="min-w-0 flex-1 truncate text-slate-500 dark:text-slate-400" title={draft || sub || undefined}>
              {draft ? <><span className="text-rose-600 dark:text-rose-400">Черновик: </span>{draft}</> : sub}
            </span>
            {row.mention && !active && <span className="fx-badge fx-badge-accent shrink-0" title="Вас упомянули"><AtSign className="w-3 h-3" /></span>}
            {row.unreadCount > 0 && !active && <span className={`fx-badge shrink-0 ${row.muted ? '' : 'bg-slate-700 text-white dark:bg-slate-300 dark:text-slate-900'}`} title={`Непрочитанных: ${row.unreadCount}`}>{row.unreadCount > 99 ? '99+' : row.unreadCount}</span>}
          </span>
        </span>
      </button>
      <button type="button" aria-label="Действия с разговором" title="Действия с разговором" onClick={() => setMenuFor(menuFor === row.id ? null : row.id)}
        className="fx-ibtn absolute right-1 top-1/2 -translate-y-1/2 w-6 h-6 opacity-0 group-hover/row:opacity-100 focus:opacity-100"><MoreHorizontal className="w-4 h-4" /></button>
      {menuFor === row.id && <>
        <div className="fixed inset-0 z-40" onClick={() => setMenuFor(null)} />
        <div className="fx-pop absolute right-1 top-full z-50 w-52 py-1" role="menu">
          {!row.archived && <button type="button" role="menuitem" className="fx-menu-item" onClick={() => { setMenuFor(null); onSetting(row.id, { pinned: !row.pinned }); }}><Pin className="w-3.5 h-3.5" />{row.pinned ? 'Открепить' : 'Закрепить вверху'}</button>}
          {row.kind !== 'SAVED' && <button type="button" role="menuitem" className="fx-menu-item" onClick={() => { setMenuFor(null); onSetting(row.id, { muted: !row.muted }); }}><BellOff className="w-3.5 h-3.5" />{row.muted ? 'Включить звук' : 'Без звука'}</button>}
          <button type="button" role="menuitem" className="fx-menu-item" onClick={() => { setMenuFor(null); onSetting(row.id, { archived: !row.archived, ...(row.archived ? {} : { pinned: false }) }); }}><Archive className="w-3.5 h-3.5" />{row.archived ? 'Вернуть из архива' : 'В архив'}</button>
        </div>
      </>}
    </div>;
  };

  return <aside className={`fx-side w-56 @[700px]:w-64 @[900px]:w-80 flex flex-col shrink-0 select-none ${hiddenOnMobile ? 'hidden @[700px]:flex' : ''}`}>
    <div className="px-3 pt-3 pb-2 shrink-0 space-y-2">
      <div className="flex items-center justify-between gap-2"><h2 className="text-[15px] font-semibold text-slate-900 dark:text-white">Мессенджер</h2>
        <IconBtn label="Создать группу или канал" onClick={onCreateGroup}><Plus className="w-4 h-4" /></IconBtn></div>
      <div className="flex" role="tablist" aria-label="Раздел мессенджера">
        {([{ id: 'chats', label: 'Чаты' }, { id: 'employees', label: 'Сотрудники' }] as const).map((tab) => <button key={tab.id} type="button" role="tab" aria-selected={section === tab.id}
          onClick={() => onSectionChange(tab.id)} className={`fx-tab h-8 flex-1 justify-center ${section === tab.id ? 'is-on' : ''}`}>{tab.label}</button>)}
      </div>
      <div className="relative"><input type="search" placeholder={section === 'employees' ? 'Поиск сотрудников' : 'Поиск: чаты, люди, сообщения, файлы'}
        aria-label={section === 'employees' ? 'Поиск сотрудников' : 'Поиск по Мессенджеру'} value={query} onChange={(e) => onQueryChange(e.target.value)} className="fx-input w-full pl-7" />
        <Search className="absolute left-2 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400 pointer-events-none" /></div>
    </div>

    {section === 'chats' && !query.trim() && <div className="shrink-0 flex items-stretch border-b border-slate-200 dark:border-slate-800 px-1">
      <div className="fx-tabs flex-1 flex-wrap" role="tablist" aria-label="Папки">
        {tabs.map((t) => { const n = folderUnread(rows, t.id, folders); return <button key={t.id} type="button" role="tab" aria-selected={folder === t.id} onClick={() => setFolder(t.id)}
          className={`fx-tab h-9 px-2 ${folder === t.id ? 'is-on' : ''}`}>{t.name}{n > 0 && <span className="fx-badge">{n > 99 ? '99+' : n}</span>}</button>; })}
      </div>
      {activeCustom && <IconBtn label="Изменить папку" className="self-center w-7 h-7" onClick={() => setEditor(activeCustom)}><Pencil className="w-3.5 h-3.5" /></IconBtn>}
      <IconBtn label="Новая папка" className="self-center w-7 h-7" onClick={() => setEditor('new')}><Plus className="w-3.5 h-3.5" /></IconBtn>
    </div>}

    <div data-tour="chat-peers" className="flex-1 overflow-y-auto px-2 py-2 space-y-1">
      {section === 'chats' && query.trim() ? <SearchResults query={query} rows={rows} users={users} currentUserId={currentUserId} onlineIds={onlineIds}
        onOpenRow={open} onOpenDirect={onOpenDirect} onOpenResult={onOpenSearchResult} />
      : section === 'chats' ? <>
        {visible.length === 0 ? <p className="px-2 py-2 text-xs text-slate-500 dark:text-slate-400">{folder === 'unread' ? 'Всё прочитано.' : rows.length ? 'В этой папке разговоров нет.' : 'Разговоров пока нет — найдите сотрудника во вкладке «Сотрудники».'}</p> : visible.map(renderRow)}
        {folder === 'all' && archived.length > 0 && <>
          <button type="button" className="fx-li h-8 w-full text-left text-slate-500 dark:text-slate-400" aria-expanded={showArchive} onClick={() => setShowArchive((v) => !v)}>
            <Archive /><span className="flex-1">Архив</span><span className="fx-n">{archived.length}</span></button>
          {showArchive && archived.map(renderRow)}
        </>}
      </> : <div className="space-y-1" aria-label="Сотрудники"><div className="px-2 py-1 fx-label">Доступные сотрудники</div>
        <Employees users={users} currentUserId={currentUserId} query={query} onlineIds={onlineIds} activeKey={activeKey} onOpenDirect={onOpenDirect} />
      </div>}
    </div>
    {editor && <FolderEditor folder={editor === 'new' ? null : editor} rows={rows} onClose={() => setEditor(null)}
      onSaved={(id) => { setEditor(null); onFoldersChanged(); if (id) setFolder(id); }} onDeleted={() => { setEditor(null); setFolder('all'); onFoldersChanged(); }} />}
  </aside>;
}

function Employees({ users, currentUserId, query, onlineIds, activeKey, onOpenDirect }: { users: ChatUser[]; currentUserId?: string; query: string; onlineIds: string[]; activeKey: string | null; onOpenDirect: (id: string) => void }) {
  const people = matchUsers(users, currentUserId, '').filter((person) => employeeMatchesQuery(person as ChatUser & { department?: string }, query));
  if (!people.length) return <p className="px-2 py-2 text-xs text-slate-500 dark:text-slate-400">Сотрудники по запросу не найдены.</p>;
  return <>{people.map((person) => <button key={person.id} type="button" onClick={() => onOpenDirect(person.id)} aria-current={activeKey === `from=${person.id}` || undefined} className="fx-li h-10 w-full text-left">
    <Avatar name={person.name} online={onlineIds.includes(person.id)} /><span className="min-w-0 flex-1"><span className="block truncate leading-5">{person.name}</span><span className="block truncate text-xs leading-4 text-slate-500 dark:text-slate-400">{person.symbol} · {roleTitleOf(person.role)}</span></span>
  </button>)}</>;
}

/** Общий поиск: разговоры и люди — сразу из списка, сообщения и файлы — с сервера по всей доступной истории */
function SearchResults({ query, rows, users, currentUserId, onlineIds, onOpenRow, onOpenDirect, onOpenResult }: {
  query: string; rows: ChatIndexRow[]; users: ChatUser[]; currentUserId?: string; onlineIds: string[];
  onOpenRow: (row: ChatIndexRow) => void; onOpenDirect: (id: string) => void; onOpenResult: (r: HistorySearchResult) => void;
}) {
  const q = query.trim().toLocaleLowerCase('ru-RU');
  const [messages, setMessages] = React.useState<MessageHit[]>([]);
  const [total, setTotal] = React.useState(0);
  const [files, setFiles] = React.useState<FileHit[]>([]);
  const [state, setState] = React.useState<'idle' | 'loading' | 'error'>('idle');
  React.useEffect(() => {
    const controller = new AbortController();
    setState('loading');
    const timer = window.setTimeout(async () => {
      try {
        const [m, f] = await Promise.all([searchMessages(query.trim(), { signal: controller.signal }), searchFiles(query.trim(), undefined, controller.signal)]);
        setMessages(m.results || []); setTotal(m.total || 0); setFiles(f.items || []); setState('idle');
      } catch (err: any) { if (err?.name !== 'AbortError') setState('error'); }
    }, 250);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [query]);
  const chats = rows.filter((r) => r.title.toLocaleLowerCase('ru-RU').includes(q)).slice(0, 8);
  const known = new Set(rows.map((r) => r.peerId).filter(Boolean));
  const people = matchUsers(users, currentUserId, '').filter((p) => !known.has(p.id) && employeeMatchesQuery(p as ChatUser & { department?: string }, query)).slice(0, 8);
  const head = (label: string, n?: number) => <div className="px-2 pt-2 pb-1 fx-label">{label}{n !== undefined ? ` · ${n}` : ''}</div>;
  return <div aria-label="Результаты поиска">
    {head('Чаты', chats.length)}
    {chats.length ? chats.map((r) => <button key={r.id} type="button" className="fx-li h-9 w-full text-left" onClick={() => onOpenRow(r)}>
      {r.type === 'GROUP' ? <Users /> : <Avatar name={r.title} online={!!r.peerId && onlineIds.includes(r.peerId)} />}<span className="min-w-0 flex-1 truncate">{r.title}</span></button>)
      : <p className="px-2 text-xs text-slate-500 dark:text-slate-400">Нет</p>}
    {people.length > 0 && <>{head('Люди', people.length)}{people.map((p) => <button key={p.id} type="button" className="fx-li h-9 w-full text-left" onClick={() => onOpenDirect(p.id)}>
      <Avatar name={p.name} online={onlineIds.includes(p.id)} /><span className="min-w-0 flex-1 truncate">{p.name}</span></button>)}</>}
    {head('Сообщения', total)}
    {state === 'loading' && !messages.length && <p className="px-2 text-xs text-slate-500 dark:text-slate-400">Поиск…</p>}
    {state === 'error' && <p className="px-2 text-xs text-rose-700 dark:text-rose-300">Поиск по истории сейчас недоступен.</p>}
    {state === 'idle' && !messages.length && <p className="px-2 text-xs text-slate-500 dark:text-slate-400">Нет</p>}
    {messages.map((m) => <button key={m.messageId} type="button" className="fx-li h-auto min-h-[44px] w-full text-left py-1" onClick={() => onOpenResult(m)}>
      <MessageSquare /><span className="min-w-0 flex-1"><span className="flex gap-2 leading-5"><span className="min-w-0 flex-1 truncate">{m.title || 'Разговор'}</span><span className="shrink-0 text-xs text-slate-500 dark:text-slate-400">{chatTime(m.createdAt)}</span></span>
        <span className="block truncate text-xs leading-4 text-slate-500 dark:text-slate-400">{preview(m.snippet)}</span></span></button>)}
    {head('Файлы', files.length)}
    {state === 'idle' && !files.length && <p className="px-2 text-xs text-slate-500 dark:text-slate-400">Нет</p>}
    {files.map((f) => {
      const result: HistorySearchResult = { chatId: f.chatId, messageId: f.messageId, snippet: f.fileName, createdAt: f.createdAt, type: f.chatId.startsWith('group=') ? 'GROUP' : 'DIRECT', title: f.title,
        ...(f.chatId.startsWith('group=') ? { groupId: f.chatId.slice(6) } : { peerId: f.chatId.slice(5) }) };
      return <button key={f.id} type="button" className="fx-li h-auto min-h-[44px] w-full text-left py-1" onClick={() => onOpenResult(result)}>
        <FileText /><span className="min-w-0 flex-1"><span className="block truncate leading-5 font-mono text-xs">{f.fileName}</span><span className="block truncate text-xs leading-4 text-slate-500 dark:text-slate-400">{f.title} · {f.sender}</span></span></button>;
    })}
  </div>;
}
