import { roleTitleOf } from '../../lib/roles';
import React from 'react';
import { Avatar } from '../ui';
import { BellOff, Bell, CornerDownRight, Download, ExternalLink, Link as LinkIcon, Paperclip, Pin, Radio, Search, Users, X } from 'lucide-react';
import type { ChatAttachment, ChatGroup, ChatMessage, ChatUser } from '../../store/chatStore';
import FileBadge from '../ui/FileBadge';
import { ICON_SIZE } from '../../lib/metrics';
import { decodeShare } from '../../lib/shareLink';
import { fileKindOf } from './chatFolders';
import { loadLinks, loadPins } from './messengerApi';

/**
 * Панель справа (M1, доска 2): сведения о разговоре, ветка или поиск.
 * Сведения — шапка с названием и действиями («Без звука», «Поиск») и вкладки
 * «Участники / Файлы / Ссылки / Закреплённые / Теги» по всей истории, а не по
 * загруженной странице. Файлы делятся на чертежи, таблицы и изображения.
 */
export type ChatInfoTab = 'members' | 'files' | 'links' | 'pins' | 'tags';

interface Props {
  open: boolean;
  sidebarHiddenOnMobile?: boolean;
  peer: ChatUser | null;
  group: ChatGroup | null;
  title: string;
  tab: ChatInfoTab;
  onTabChange: (tab: ChatInfoTab) => void;
  selectedTag: any | null;
  onClearTag: () => void;
  onOpenTag: (tag: string) => void;
  onOpenEquipment: (id: string) => void;
  conversationId: string;
  conversationType: 'DIRECT' | 'GROUP';
  onlineIds: string[];
  onOpenFile: (path: string) => void;
  onDownloadFile: (path: string, name: string) => void;
  formatBytes: (bytes: number) => string;
  onClose: () => void;
  muted: boolean;
  onToggleMute: () => void;
  onOpenSearch: () => void;
  onJumpTo: (id: string) => void;
  onShareClick: (token: string) => void;
  /** Ветка или поиск вместо сведений */
  override?: { title: string; body: React.ReactNode } | null;
  /** Меняется при закреплении — перечитать вкладку закреплённых */
  pinsVersion?: string;
}

export default function ChatInfoPanel({
  open, sidebarHiddenOnMobile = false, peer, group, title, tab, onTabChange, selectedTag, onClearTag, onOpenTag,
  onOpenEquipment, conversationId, conversationType, onlineIds, onOpenFile, onDownloadFile, formatBytes, onClose,
  muted, onToggleMute, onOpenSearch, onJumpTo, onShareClick, override, pinsVersion,
}: Props) {
  if (!open || (!peer && !group)) return null;
  const tabs: Array<{ id: ChatInfoTab; label: string }> = [
    ...(group ? [{ id: 'members' as const, label: 'Участники' }] : []),
    { id: 'files', label: 'Файлы' }, { id: 'links', label: 'Ссылки' }, { id: 'pins', label: 'Закреплённые' }, { id: 'tags', label: 'Теги' },
  ];
  const current = tabs.some((t) => t.id === tab) ? tab : tabs[0].id;
  const mobileOffset = sidebarHiddenOnMobile ? 'left-0 @[700px]:left-64 @[900px]:left-80' : 'left-56 @[700px]:left-64 @[900px]:left-80';
  const mobileWidth = sidebarHiddenOnMobile
    ? 'w-[min(20rem,100%)] @[700px]:w-[min(20rem,calc(100%-16rem))] @[900px]:w-[min(20rem,calc(100%-20rem))]'
    : 'w-[min(20rem,calc(100%-14rem))] @[700px]:w-[min(20rem,calc(100%-16rem))] @[900px]:w-[min(20rem,calc(100%-20rem))]';
  const kindLabel = peer ? (peer.id === conversationId && title === 'Избранное' ? 'Видите только вы' : `${roleTitleOf(peer.role)} · таб. ${peer.symbol}`)
    : group?.type === 'PROJECT' ? `Группа проекта · ${group.members?.length ?? 0} участников` : group?.type === 'CHANNEL' ? 'Канал' : `Группа · ${group?.members?.length ?? 0} участников`;

  return (
    <>
      <button type="button" aria-label="Закрыть панель" onClick={onClose}
        className={`absolute inset-y-0 ${mobileOffset} right-0 z-20 bg-slate-950/20 @[1000px]:hidden`} />
      <aside className={`absolute inset-y-0 right-0 z-30 ${mobileWidth} border-l border-slate-200 dark:border-slate-800 flex flex-col bg-slate-50 dark:bg-slate-900 select-none shrink-0 overflow-y-auto @[1000px]:static @[1000px]:left-auto @[1000px]:z-auto @[1000px]:w-80 @[1000px]:bg-slate-50/50 @[1000px]:dark:bg-slate-900/40`}>
        <div className="sticky top-0 z-10 flex items-center h-11 px-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900">
          <span className="min-w-0 flex-1 truncate text-[13px] font-semibold">{override ? override.title : selectedTag ? 'Карточка тега' : 'Сведения'}</span>
          <button type="button" className="fx-ibtn" aria-label="Закрыть панель" title="Закрыть панель" onClick={selectedTag && !override ? onClearTag : onClose}><X className="w-4 h-4" /></button>
        </div>
        {override ? override.body : selectedTag ? <div className="p-4 space-y-4 text-left">
            <div><h4 className="text-sm font-semibold text-slate-800 dark:text-white">{selectedTag.name}</h4><p className="text-xs text-slate-500 dark:text-slate-400">Код узла: {selectedTag.itemCode}</p></div>
            <dl className="space-y-2 text-xs">
              <div><dt className="fx-label">Тип оборудования</dt><dd className="text-slate-800 dark:text-slate-300">{selectedTag.type || 'Спецификация MAX'}</dd></div>
              {selectedTag.monoblock?.name && <div><dt className="fx-label">Моноблок</dt><dd className="text-slate-800 dark:text-slate-300">{selectedTag.monoblock.name}</dd></div>}
              {selectedTag.monoblock?.system?.name && <div><dt className="fx-label">Система</dt><dd className="text-slate-800 dark:text-slate-300">{selectedTag.monoblock.system.name}</dd></div>}
            </dl>
            <button type="button" onClick={() => onOpenEquipment(selectedTag.id)} className="fx-btn fx-btn-primary w-full justify-center"><LinkIcon className="w-3.5 h-3.5" />Открыть оборудование</button>
          </div> : <>
          <div className="px-3 py-3 border-b border-slate-200 dark:border-slate-800">
            <div className="flex items-center gap-2">
              {group ? <span className="w-8 h-8 rounded-md flex items-center justify-center bg-slate-150 dark:bg-slate-800 text-slate-600 dark:text-slate-350 shrink-0">{group.type === 'CHANNEL' ? <Radio className="w-4 h-4" /> : <Users className="w-4 h-4" />}</span>
                : <Avatar name={title} online={!!peer && onlineIds.includes(peer.id)} />}
              <div className="min-w-0"><div className="truncate font-medium">{title}</div><div className="truncate text-xs text-slate-500 dark:text-slate-400">{kindLabel}{group?.project ? ` · ${group.project.name}` : ''}</div></div>
            </div>
            <div className="flex gap-1 mt-2">
              {title !== 'Избранное' && <button type="button" className="fx-btn fx-btn-sm" onClick={onToggleMute}>{muted ? <Bell className="w-3.5 h-3.5" /> : <BellOff className="w-3.5 h-3.5" />}{muted ? 'Включить звук' : 'Без звука'}</button>}
              <button type="button" className="fx-btn fx-btn-sm" onClick={onOpenSearch}><Search className="w-3.5 h-3.5" />Поиск</button>
            </div>
          </div>
          <div className="sticky top-11 z-10 flex min-w-0 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 px-2">
            <div className="flex min-w-0 flex-1 overflow-x-auto" role="tablist" aria-label="Сведения о разговоре">
              {tabs.map((item) => <button key={item.id} type="button" role="tab" aria-selected={current === item.id}
                onClick={() => onTabChange(item.id)} className={`fx-tab h-9 flex-none whitespace-nowrap px-2 ${current === item.id ? 'is-on' : ''}`}>{item.label}</button>)}
            </div>
          </div>
          {current === 'files' ? <FilesTab conversationId={conversationId} conversationType={conversationType} onOpenFile={onOpenFile} onDownloadFile={onDownloadFile} formatBytes={formatBytes} />
            : current === 'tags' ? <TagsTab conversationId={conversationId} conversationType={conversationType} onOpenTag={onOpenTag} />
            : current === 'links' ? <LinksTab conversationId={conversationId} conversationType={conversationType} onJumpTo={onJumpTo} onShareClick={onShareClick} />
            : current === 'pins' ? <PinsTab conversationId={conversationId} conversationType={conversationType} onJumpTo={onJumpTo} version={pinsVersion} />
            : <div className="flex-1 p-2 space-y-1">
              {(group?.members || []).map((member) => <div key={member.id} className="fx-li h-10"><Avatar name={member.name} online={onlineIds.includes(member.id)} /><span className="min-w-0 flex-1"><span className="block truncate">{member.name}{group?.ownerId === member.id ? ' · владелец' : ''}</span><span className={`block truncate text-xs ${onlineIds.includes(member.id) ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-500 dark:text-slate-400'}`}>{roleTitleOf(member.role)} · {onlineIds.includes(member.id) ? 'в сети' : 'не в сети'}</span></span></div>)}
              {!group?.members?.length && <p className="p-2 text-xs text-slate-500 dark:text-slate-400">Состав группы недоступен.</p>}
            </div>}
        </>}
      </aside>
    </>
  );
}

function PinsTab({ conversationId, conversationType, onJumpTo, version }: { conversationId: string; conversationType: 'DIRECT' | 'GROUP'; onJumpTo: (id: string) => void; version?: string }) {
  const [items, setItems] = React.useState<ChatMessage[] | null>(null);
  React.useEffect(() => { setItems(null); loadPins(conversationType, conversationId).then((b) => setItems(b.items || [])).catch(() => setItems([])); }, [conversationId, conversationType, version]);
  if (!items) return <p className="p-3 text-xs text-slate-500 dark:text-slate-400">Загрузка…</p>;
  if (!items.length) return <p className="p-3 text-xs text-slate-500 dark:text-slate-400">Закреплённых сообщений нет.</p>;
  return <div className="p-2 space-y-1">{[...items].reverse().map((m) => <button key={m.id} type="button" className="fx-li h-auto min-h-[44px] py-1 w-full text-left" onClick={() => onJumpTo(m.id)}>
    <Pin /><span className="min-w-0 flex-1"><span className="block truncate">{(m.content || '').replace(/\[\[s:[A-Za-z0-9_\-]+\]\]/g, 'ссылка') || m.attachments?.[0]?.fileName || 'Вложение'}</span>
      <span className="block truncate text-xs text-slate-500 dark:text-slate-400">{m.sender?.name} · {new Date(m.createdAt).toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit' })}</span></span></button>)}</div>;
}

function LinksTab({ conversationId, conversationType, onJumpTo, onShareClick }: { conversationId: string; conversationType: 'DIRECT' | 'GROUP'; onJumpTo: (id: string) => void; onShareClick: (token: string) => void }) {
  const [items, setItems] = React.useState<Awaited<ReturnType<typeof loadLinks>>['items'] | null>(null);
  React.useEffect(() => { setItems(null); loadLinks(conversationType, conversationId).then((b) => setItems(b.items || [])).catch(() => setItems([])); }, [conversationId, conversationType]);
  if (!items) return <p className="p-3 text-xs text-slate-500 dark:text-slate-400">Загрузка…</p>;
  if (!items.length) return <p className="p-3 text-xs text-slate-500 dark:text-slate-400">Ссылок в переписке нет.</p>;
  return <div className="p-2 space-y-1">{items.map((l, i) => {
    const label = l.internal ? decodeShare(l.value)?.l || 'Ссылка LK-in' : l.value;
    return <div key={`${l.messageId}-${i}`} className="flex items-center gap-1">
      <button type="button" className="fx-li h-auto min-h-[44px] py-1 min-w-0 flex-1 text-left" onClick={() => (l.internal ? onShareClick(l.value) : window.open(l.value, '_blank', 'noopener'))}>
        {l.internal ? <LinkIcon /> : <ExternalLink />}<span className="min-w-0 flex-1"><span className="block truncate">{label}</span><span className="block truncate text-xs text-slate-500 dark:text-slate-400">{l.internal ? 'ссылка LK-in' : 'внешняя ссылка'} · {l.sender}</span></span></button>
      <button type="button" className="fx-ibtn shrink-0" title="К сообщению" aria-label="К сообщению" onClick={() => onJumpTo(l.messageId)}><CornerDownRight className="w-3.5 h-3.5" /></button>
    </div>;
  })}</div>;
}

function TagsTab({ conversationId, conversationType, onOpenTag }: {
  conversationId: string; conversationType: 'DIRECT' | 'GROUP'; onOpenTag: (tag: string) => void;
}) {
  const [tags, setTags] = React.useState<string[]>([]);
  const [loading, setLoading] = React.useState(false);
  const [truncated, setTruncated] = React.useState(false);
  React.useEffect(() => {
    const controller = new AbortController();
    setTags([]); setLoading(true); setTruncated(false);
    const chatId = `${conversationType === 'GROUP' ? 'group' : 'from'}=${conversationId}`;
    (async () => {
      const found = new Set<string>();
      let offset = 0;
      let total = 0;
      let capped = false;
      do {
        const response = await fetch(`/api/chat/search?q=%23&chatId=${encodeURIComponent(chatId)}&limit=100&offset=${offset}`, { signal: controller.signal });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const body = await response.json();
        total = Number(body.total) || 0;
        capped = !!body.truncated;
        for (const row of body.results || []) {
          for (const match of String(row.snippet || '').matchAll(/#([a-zA-Z0-9А-Яа-я_.-]+)/g)) found.add(match[0]);
        }
        offset += (body.results || []).length;
        if (!body.results?.length) break;
        setTags([...found].sort((a, b) => a.localeCompare(b, 'ru-RU')));
      } while (!controller.signal.aborted && offset < Math.min(total, 1000));
      if (!controller.signal.aborted) setTruncated(capped);
    })().catch((error) => { if (error?.name !== 'AbortError') setTruncated(true); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [conversationId, conversationType]);
  return <div className="flex-1 p-3 space-y-1">
    {loading && tags.length === 0 && <p className="text-xs text-slate-500 dark:text-slate-400">Поиск тегов по истории…</p>}
    {!loading && tags.length === 0 && !truncated && <p className="text-xs text-slate-500 dark:text-slate-400">В истории нет ссылок на теги.</p>}
    {tags.map((tag) => <button key={tag} type="button" onClick={() => onOpenTag(tag.slice(1))} className="fx-li w-full text-left">{tag}</button>)}
    {truncated && <p className="pt-1 text-xs text-slate-500 dark:text-slate-400">Показана доступная часть истории.</p>}
  </div>;
}

function FilesTab({ conversationId, conversationType, onOpenFile, onDownloadFile, formatBytes }: {
  conversationId: string; conversationType: 'DIRECT' | 'GROUP'; onOpenFile: (path: string) => void; onDownloadFile: (path: string, name: string) => void; formatBytes: (n: number) => string;
}) {
  const [items, setItems] = React.useState<ChatAttachment[]>([]);
  const [total, setTotal] = React.useState(0);
  const [query, setQuery] = React.useState('');
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState('');
  const [offset, setOffset] = React.useState(0);
  React.useEffect(() => {
    const controller = new AbortController();
    setItems([]); setTotal(0); setOffset(0); setError(''); setLoading(true);
    fetch(`/api/chat/attachments?type=${conversationType}&conversationId=${encodeURIComponent(conversationId)}&limit=100&offset=0`, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return response.json();
      })
      .then((body) => { setItems(body.items || []); setTotal(body.total || 0); setOffset((body.items || []).length); })
      .catch((err) => { if (err?.name !== 'AbortError') setError('Список файлов недоступен.'); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [conversationId, conversationType]);
  const loadMore = async () => {
    if (loading || offset >= total) return;
    setLoading(true);
    try {
      const response = await fetch(`/api/chat/attachments?type=${conversationType}&conversationId=${encodeURIComponent(conversationId)}&limit=100&offset=${offset}`);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const body = await response.json();
      setItems((current) => [...current, ...(body.items || [])]);
      setOffset((current) => current + (body.items || []).length);
      setTotal(body.total || 0);
    } catch { setError('Не удалось загрузить следующую страницу файлов.'); }
    finally { setLoading(false); }
  };
  const [kind, setKind] = React.useState<'all' | 'draw' | 'table' | 'img'>('all');
  const visible = items.filter((item) => item.fileName.toLocaleLowerCase('ru-RU').includes(query.trim().toLocaleLowerCase('ru-RU')) && (kind === 'all' || fileKindOf(item.fileName) === kind));
  return <div className="flex-1 p-3">
    <h3 className="mb-2 flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300"><Paperclip className="w-4 h-4" />Файлы ({total})</h3>
    <input type="search" aria-label="Поиск файлов" placeholder="Найти файл" value={query} onChange={(event) => setQuery(event.target.value)} className="fx-input mb-2 w-full" />
    <div className="fx-seg mb-2" role="group" aria-label="Вид файлов">
      {([['all', 'Все'], ['draw', 'Чертежи'], ['table', 'Таблицы'], ['img', 'Изображения']] as const).map(([id, label]) => <button key={id} type="button" aria-pressed={kind === id} onClick={() => setKind(id)}>{label}</button>)}
    </div>
    {loading && items.length === 0 ? <p className="text-xs text-slate-500 dark:text-slate-400">Загрузка файлов…</p> : error && !items.length ? <p className="text-xs text-rose-700 dark:text-rose-300">{error}</p> : visible.length ? visible.map((file) => <div key={file.id} className="flex items-center gap-1"><button type="button" onClick={() => onOpenFile(file.filePath)} className="fx-li min-w-0 flex-1 text-left">
      <FileBadge file={file.fileName} size={ICON_SIZE.row} /><span className="min-w-0 flex-1 truncate">{file.fileName}</span><span className="shrink-0 text-xs text-slate-500 dark:text-slate-400">{formatBytes(file.fileSize)}</span>
    </button><button type="button" className="fx-ibtn shrink-0" aria-label={`Скачать ${file.fileName}`} title="Скачать" onClick={() => onDownloadFile(file.filePath, file.fileName)}><Download className="w-3.5 h-3.5" /></button></div>) : <p className="text-xs text-slate-500 dark:text-slate-400">Файлы не найдены.</p>}
    {offset < total && <button type="button" disabled={loading} onClick={() => void loadMore()} className="fx-btn fx-btn-sm mt-2 w-full justify-center">{loading ? 'Загрузка…' : 'Ещё файлы'}</button>}
    {error && items.length > 0 && <p className="mt-2 text-xs text-rose-700 dark:text-rose-300">{error}</p>}
  </div>;
}
