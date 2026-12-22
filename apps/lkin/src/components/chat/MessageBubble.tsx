import React from 'react';
import {
  Reply, CornerUpRight, CornerDownRight, Pin, Copy, Pencil, Trash2, MoreHorizontal, MessagesSquare,
  Download, Check, CheckCheck, Link2, Bookmark, ListChecks,
} from 'lucide-react';
import type { GroupMark } from './grouping';
import { timeOf } from './grouping';
import { GUIDE_REPLY_LABEL, GUIDE_REQUEST_LABEL, parseGuideMessage } from './guideMessage';
import FileBadge from '../ui/FileBadge';
import Popover from '../Popover';
import { ICON_SIZE } from '../../lib/metrics';
import { repliesLabel } from './chatFolders';
import { loadReaders } from './messengerApi';

/**
 * Сообщение в переписке — по доске 2 макета нового Мессенджера (M1).
 *
 * Свои — на светлой зелёной подложке, чужие — на белой, обе с тонкой рамкой:
 * залитый цветом пузырь отнимал контраст у тегов и кодов в тексте. Имя —
 * один раз на кучку (grouping.ts), в группе проекта рядом — тема.
 *
 * Действия — в меню «…» (и по правой кнопке): четыре реакции словами,
 * «Ответить» (если выделить часть текста — ответ цитирует только её),
 * «Ответить в ветке», переслать, закрепить, ссылка на сообщение, «В Избранное»,
 * изменить (своё, 48 часов), удалить.
 *
 * Отметки прочтения — только серверные (ChatRead): в личной одна галочка —
 * ушло на сервер, две — собеседник дочитал до этого места; в группе у своих
 * — «Прочитали N из M» и список по нажатию. Выдуманных статусов нет.
 */

export interface BubbleMessage {
  id: string;
  content: string;
  createdAt: string;
  senderId: string;
  sender?: { name?: string; role?: string } | null;
  guideRequest?: boolean;
  guideReply?: unknown;
  attachments?: Array<{ id: string; fileName: string; filePath: string; fileSize: number }>;
  linkedElementId?: string | null;
  linkedElement?: { id: string; name: string; itemCode: string } | null;
  replyToId?: string | null;
  replyTo?: { id: string; content: string; deletedAt?: string | null; sender?: { name?: string } | null } | null;
  editedAt?: string | null;
  pinned?: boolean;
  forwardedFrom?: string | null;
  deletedAt?: string | null;
  quoteText?: string | null;
  threadCount?: number;
  threadLastAt?: string | null;
  topic?: { title: string; hashtag: string } | null;
  receipt?: { read?: boolean; readCount?: number; total?: number } | null;
}

export interface BubbleReaction { emoji: string; count: number; mine: boolean }
export const WORD_REACTIONS = ['Принято', 'Согласен', 'Смотрю', 'Вопрос'];

interface Props {
  msg: BubbleMessage;
  isMe: boolean;
  mark: GroupMark;
  /** Личная переписка: имя собеседника уже стоит в шапке, в пузырях не нужно */
  hideNames?: boolean;
  /** Показать тему у сообщения (лента «Все темы») */
  showTopic?: boolean;
  reactions: BubbleReaction[];
  canEdit: boolean;
  selectMode?: boolean;
  selected?: boolean;
  onToggleSelect?: () => void;
  onStartSelect?: () => void;
  onReact: (label: string) => void;
  onReply: (quote: string | null) => void;
  onReplyThread?: () => void;
  onOpenThread?: () => void;
  onForward: () => void;
  onPin: () => void;
  onCopy: () => void;
  onCopyLink: () => void;
  onSave?: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onOpenEquipment: (id: string) => void;
  onOpenFile: (path: string) => void;
  onDownloadFile: (path: string, name: string) => void;
  onJumpTo?: (id: string) => void;
  formatBytes: (n: number) => string;
  children: React.ReactNode;
}

const AVATAR = 'w-7 h-7 rounded-full shrink-0 flex items-center justify-center text-2xs font-semibold select-none';

function Item({ icon: Icon, label, onClick, danger }: { icon: React.ComponentType<{ className?: string }>; label: string; onClick: () => void; danger?: boolean }) {
  return <button type="button" role="menuitem" onClick={onClick} className={`fx-menu-item ${danger ? 'is-danger' : ''}`}><Icon className="w-3.5 h-3.5" />{label}</button>;
}

function Readers({ id, anchor, onClose }: { id: string; anchor: HTMLElement | null; onClose: () => void }) {
  const [data, setData] = React.useState<Awaited<ReturnType<typeof loadReaders>> | null>(null);
  const [error, setError] = React.useState(false);
  React.useEffect(() => { loadReaders(id).then(setData).catch(() => setError(true)); }, [id]);
  const t = (iso: string) => new Date(iso).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  return <Popover anchor={anchor} onClose={onClose} align="right" label="Кто прочитал" className="w-60 p-2 text-xs">
      {error ? <p className="text-rose-700 dark:text-rose-300">Список недоступен.</p> : !data ? <p className="text-slate-500 dark:text-slate-400">Загрузка…</p> : <>
        <div className="fx-label mb-1">Прочитали</div>
        {data.read.length ? data.read.map((r) => <div key={r.id} className="flex justify-between gap-2 py-0.5"><span className="truncate">{r.name}</span><span className="text-slate-500 dark:text-slate-400">{t(r.at)}</span></div>) : <p className="text-slate-500 dark:text-slate-400">Пока никто</p>}
        {data.unread.length > 0 && <><div className="fx-label mt-2 mb-1">Не прочитали</div>{data.unread.map((r) => <div key={r.id} className="truncate py-0.5">{r.name}</div>)}</>}
      </>}
  </Popover>;
}

export default function MessageBubble({
  msg, isMe, mark, hideNames, showTopic, reactions, canEdit, selectMode, selected, onToggleSelect, onStartSelect,
  onReact, onReply, onReplyThread, onOpenThread, onForward, onPin, onCopy, onCopyLink, onSave, onEdit, onDelete,
  onOpenEquipment, onOpenFile, onDownloadFile, onJumpTo, formatBytes, children,
}: Props) {
  const [menu, setMenu] = React.useState(false);
  const [readers, setReaders] = React.useState(false);
  const textRef = React.useRef<HTMLDivElement>(null);
  // Меню и список прочитавших рисуются поверх окна (Popover), а не внутри сообщения:
  // строка переписки обрезает всё, что выходит за её высоту (content-visibility)
  const menuBtn = React.useRef<HTMLButtonElement>(null);
  const readersBtn = React.useRef<HTMLButtonElement>(null);
  const closeMenu = React.useCallback(() => setMenu(false), []);
  const closeReaders = React.useCallback(() => setReaders(false), []);
  const quoteRef = React.useRef<string | null>(null);
  const name = isMe ? 'Вы' : (msg.sender?.name || 'Сотрудник');
  const guide = parseGuideMessage(msg.content, { guideRequest: msg.guideRequest, guideReply: !!msg.guideReply && msg.sender?.role === 'SERVICE' });
  // Выделенный в этом пузыре кусок текста запоминаем до того, как клик снимет выделение
  const grabSelection = () => {
    const sel = window.getSelection();
    const text = sel && !sel.isCollapsed ? sel.toString().trim() : '';
    quoteRef.current = text && textRef.current && sel?.anchorNode && textRef.current.contains(sel.anchorNode) && msg.content.includes(text) ? text.slice(0, 500) : null;
  };
  const act = (fn?: () => void) => () => { setMenu(false); fn?.(); };
  const corner = mark.last ? (isMe ? 'rounded-br-md' : 'rounded-bl-md') : '';
  const deleted = !!msg.deletedAt;

  return (
    <div id={`msg-${msg.id}`} onClick={selectMode ? onToggleSelect : undefined}
      className={`flux-lazy-item group flex items-end gap-2 rounded-xl ${isMe ? 'flex-row-reverse' : ''} ${mark.last ? 'mb-2' : 'mb-0.5'} ${selectMode ? 'cursor-pointer' : ''} ${selected ? 'bg-emerald-50/70 dark:bg-emerald-950/30' : ''}`}>
      {selectMode && <input type="checkbox" checked={!!selected} onChange={onToggleSelect} onClick={(e) => e.stopPropagation()} aria-label="Выбрать сообщение" className="self-center shrink-0" />}
      {mark.last ? <div className={`${AVATAR} ${isMe ? 'bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300' : 'bg-slate-150 dark:bg-slate-800 text-slate-600 dark:text-slate-350'}`}>{(msg.sender?.name || 'С').charAt(0)}</div>
        : <div className={`${AVATAR} invisible`} aria-hidden />}

      <div className={`relative max-w-[min(72%,600px)] min-w-0 flex flex-col ${isMe ? 'items-end' : 'items-start'}`}
        onContextMenu={(e) => { if (selectMode || deleted) return; e.preventDefault(); grabSelection(); setMenu(true); }}>
        {mark.first && !isMe && (!hideNames || (showTopic && msg.topic)) && <span className="px-1 pb-0.5 text-xs select-none">
          {!hideNames && <span className="font-medium text-emerald-700 dark:text-emerald-400">{name}</span>}
          {showTopic && msg.topic && <span className="text-slate-500 dark:text-slate-400">{!hideNames ? ' · ' : ''}{msg.topic.hashtag}</span>}
        </span>}

        {!selectMode && !deleted && <button ref={menuBtn} type="button" aria-label="Действия с сообщением" aria-haspopup="menu" aria-expanded={menu} title="Действия" onMouseDown={grabSelection} onClick={() => setMenu((v) => !v)}
          className={`absolute top-0 z-20 fx-ibtn w-6 h-6 opacity-0 group-hover:opacity-100 focus:opacity-100 ${isMe ? 'right-full mr-1' : 'left-full ml-1'}`}><MoreHorizontal className="w-4 h-4" /></button>}
        {menu && !selectMode && !deleted && <Popover anchor={menuBtn.current} onClose={closeMenu} align={isMe ? 'right' : 'left'} label="Действия с сообщением" className="w-56 py-1">
            <div className="flex flex-wrap gap-1 px-2 pb-1.5 pt-0.5 border-b border-slate-100 dark:border-slate-800 mb-1">
              {WORD_REACTIONS.map((w) => <button key={w} type="button" onClick={act(() => onReact(w))} className="fx-btn fx-btn-sm">{w}</button>)}
            </div>
            <Item icon={Reply} label={quoteRef.current ? 'Ответить на выделенное' : 'Ответить'} onClick={act(() => onReply(quoteRef.current))} />
            {onReplyThread && <Item icon={MessagesSquare} label="Ответить в ветке" onClick={act(onReplyThread)} />}
            <Item icon={CornerUpRight} label="Переслать" onClick={act(onForward)} />
            <Item icon={Pin} label={msg.pinned ? 'Открепить' : 'Закрепить'} onClick={act(onPin)} />
            <Item icon={Link2} label="Ссылка на сообщение" onClick={act(onCopyLink)} />
            {onSave && <Item icon={Bookmark} label="В Избранное" onClick={act(onSave)} />}
            <Item icon={Copy} label="Копировать текст" onClick={act(onCopy)} />
            {onStartSelect && <Item icon={ListChecks} label="Выбрать несколько" onClick={act(onStartSelect)} />}
            {isMe && canEdit && <Item icon={Pencil} label="Изменить" onClick={act(onEdit)} />}
            <Item icon={Trash2} label="Удалить" onClick={act(onDelete)} danger />
        </Popover>}

        {deleted ? <div className={`rounded-xl ${corner} px-3 py-1.5 text-xs text-slate-500 dark:text-slate-400 border border-dashed border-slate-300 dark:border-slate-700 select-none`}>
          Сообщение удалено <span className="ml-2">{timeOf(msg.createdAt)}</span>
          <button type="button" className="ml-2 underline decoration-dotted" onClick={onDelete} title="Убрать строку из своей ленты">убрать у меня</button>
        </div> : <div className={`relative rounded-xl ${corner} px-3 py-2 text-[13px] leading-5 min-w-0 max-w-full break-words overflow-hidden border text-slate-800 dark:text-slate-100 ${
          guide.kind === 'reply' ? 'bg-white dark:bg-slate-850 border-l-2 border-l-emerald-600 dark:border-l-emerald-400 border-slate-200 dark:border-slate-800'
            : isMe ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-900' : 'bg-white dark:bg-slate-850 border-slate-200 dark:border-slate-800'}`}>
          {guide.kind && <div className="mb-1 text-xs font-medium text-emerald-700 dark:text-emerald-400">{guide.kind === 'reply' ? GUIDE_REPLY_LABEL : GUIDE_REQUEST_LABEL}</div>}
          {msg.forwardedFrom && <div className="mb-1 text-xs font-medium flex items-center gap-1 select-none text-sky-700 dark:text-sky-400"><CornerUpRight className="w-3 h-3" /> Переслано от {msg.forwardedFrom}</div>}
          {msg.replyTo && <button type="button" onClick={(e) => { e.stopPropagation(); onJumpTo?.(msg.replyTo!.id); }} title="Перейти к сообщению"
            className="mb-1.5 w-full text-left pl-2 pr-1 py-0.5 rounded-md border-l-2 border-emerald-500 bg-slate-50 dark:bg-slate-900/60 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer transition-ui">
            <span className="block text-xs font-medium truncate text-emerald-700 dark:text-emerald-400"><CornerDownRight className="w-3 h-3 inline mr-1 -mt-0.5" />{msg.replyTo.sender?.name || 'Сообщение'}</span>
            <span className="block text-xs truncate text-slate-500 dark:text-slate-400">{msg.replyTo.deletedAt ? 'Сообщение удалено' : msg.quoteText ? `«${msg.quoteText}»` : (msg.replyTo.content || '').slice(0, 120) || 'Вложение'}</span>
          </button>}

          <div ref={textRef}>{children}</div>

          {msg.linkedElement && <button type="button" onClick={() => onOpenEquipment(msg.linkedElementId!)} className="mt-2 text-left block w-full p-2 rounded-md cursor-pointer transition-ui bg-slate-50 dark:bg-slate-900/60 hover:bg-slate-100 dark:hover:bg-slate-800">
            <span className="block text-xs text-slate-500 dark:text-slate-400">Оборудование</span>
            <span className="block text-xs font-medium">{msg.linkedElement.name}</span>
            <span className="block text-xs font-mono text-slate-500 dark:text-slate-400">{msg.linkedElement.itemCode}</span>
          </button>}

          {msg.attachments && msg.attachments.length > 0 && <div className="mt-2 space-y-1">
            {msg.attachments.map((f) => <div key={f.id} className="w-full flex items-center justify-between gap-2 p-2 rounded-md transition-ui bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800">
              <button type="button" onClick={() => onOpenFile(f.filePath)} title="Открыть" className="flex-1 min-w-0 text-left flex items-center gap-2 cursor-pointer">
                <FileBadge file={f.fileName} size={ICON_SIZE.row} />
                <span className="min-w-0"><span className="block text-xs font-mono truncate">{f.fileName}</span><span className="block text-xs text-slate-500 dark:text-slate-400">{formatBytes(f.fileSize)}</span></span>
              </button>
              <button type="button" onClick={() => onDownloadFile(f.filePath, f.fileName)} aria-label={`Скачать ${f.fileName}`} title="Скачать" data-chat-download className="fx-ibtn shrink-0"><Download className="w-3.5 h-3.5" /></button>
            </div>)}
          </div>}

          <span className="float-right ml-2 mt-1 flex items-center gap-1 select-none translate-y-0.5 text-xs text-slate-500 dark:text-slate-400">
            {msg.editedAt && <span title={`Изменено ${new Date(msg.editedAt).toLocaleString('ru-RU')}`}>изменено</span>}
            {msg.pinned && <Pin className="w-3 h-3 text-amber-500" aria-label="Закреплено" />}
            <span>{timeOf(msg.createdAt)}</span>
            {isMe && msg.receipt?.read !== undefined && (msg.receipt.read
              ? <CheckCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" aria-label="Прочитано" />
              : <Check className="w-3.5 h-3.5" aria-label="Отправлено" />)}
          </span>
          <span className="clear-both block" />
        </div>}

        {!deleted && reactions.length > 0 && <div className={`flex flex-wrap gap-1 mt-1 ${isMe ? 'justify-end' : ''}`}>
          {reactions.map((r) => <button key={r.emoji} type="button" onClick={() => onReact(r.emoji)} title={r.mine ? 'Убрать реакцию' : 'Поставить такую же'}
            className={`h-6 px-2 rounded border text-xs flex items-center gap-1 cursor-pointer transition-ui ${r.mine ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-500 text-emerald-800 dark:text-emerald-300' : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-350 hover:bg-slate-50 dark:hover:bg-slate-800'}`}>
            <span>{r.emoji}</span><span className="tabular-nums">· {r.count}</span>
          </button>)}
        </div>}

        {!deleted && ((msg.threadCount || 0) > 0 || (isMe && msg.receipt?.total)) && <div className={`relative flex items-center gap-3 mt-1 text-xs ${isMe ? 'justify-end' : ''}`}>
          {(msg.threadCount || 0) > 0 && <button type="button" onClick={onOpenThread} className="text-emerald-700 dark:text-emerald-400 hover:underline flex items-center gap-1">
            <MessagesSquare className="w-3.5 h-3.5" />{repliesLabel(msg.threadCount || 0)}{msg.threadLastAt ? ` · последний ${timeOf(msg.threadLastAt)}` : ''}</button>}
          {isMe && !!msg.receipt?.total && <button ref={readersBtn} type="button" onClick={() => setReaders((v) => !v)} aria-expanded={readers} className="text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-300 flex items-center gap-1">
            {msg.receipt.readCount === msg.receipt.total ? <CheckCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" /> : <Check className="w-3.5 h-3.5" />}
            Прочитали {msg.receipt.readCount || 0} из {msg.receipt.total}</button>}
          {readers && <Readers id={msg.id} anchor={readersBtn.current} onClose={closeReaders} />}
        </div>}
      </div>
    </div>
  );
}

/** Плашка с датой посередине переписки. */
export function DayDivider({ label }: { label: string }) {
  return (
    <div className="sticky top-1 z-10 flex justify-center py-2 pointer-events-none select-none">
      <span className="px-3 py-0.5 rounded-full text-xs font-medium bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300">
        {label}
      </span>
    </div>
  );
}
