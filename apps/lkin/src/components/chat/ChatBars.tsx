import React from 'react';
import { ChevronDown, Pin, X } from 'lucide-react';
import type { ChatMessage } from '../../store/chatStore';
import type { TopicRow } from './messengerApi';

/**
 * Полосы над лентой (M1, доска 2): темы группы проекта и плашка закреплённых.
 *
 * Темы — те же, что ведёт LK-out (Общее, отделы, Проектировщик, «Заявка
 * З-N»): видны только доступные человеку, у каждой число непрочитанного,
 * закрытые — в конце и без поля ввода.
 */
export function TopicsStrip({ topics, active, onPick }: { topics: TopicRow[]; active: string | null; onPick: (id: string | null) => void }) {
  if (!topics.length) return null;
  return <div className="shrink-0 flex items-stretch border-b border-slate-200 dark:border-slate-800 px-2 overflow-x-auto" role="tablist" aria-label="Темы группы">
    <button type="button" role="tab" aria-selected={!active} onClick={() => onPick(null)} className={`fx-tab h-9 ${!active ? 'is-on' : ''}`}>Все темы</button>
    {topics.map((t) => <button key={t.id} type="button" role="tab" aria-selected={active === t.id} onClick={() => onPick(t.id)} title={t.title}
      className={`fx-tab h-9 ${active === t.id ? 'is-on' : ''} ${t.closed ? 'text-slate-400' : ''}`}>
      {t.kind === 'general' ? t.title : t.hashtag}{t.closed ? ' · закрыта' : ''}
      {t.unread > 0 && <span className="fx-badge">{t.unread > 99 ? '99+' : t.unread}</span>}
    </button>)}
  </div>;
}

/** «Закреплено 1 из N»: нажатие ведёт к сообщению и листает к следующему */
export function PinnedBar({ pins, onJump, onShowAll, onUnpin }: { pins: ChatMessage[]; onJump: (id: string) => void; onShowAll: () => void; onUnpin?: (msg: ChatMessage) => void }) {
  const [idx, setIdx] = React.useState(0);
  React.useEffect(() => { setIdx(0); }, [pins.length]);
  if (!pins.length) return null;
  // Свежее закреплённое — первым, как в макете
  const list = [...pins].reverse();
  const i = idx % list.length;
  const cur = list[i];
  const text = (cur.content || '').replace(/\[\[s:[A-Za-z0-9_\-]+\]\]/g, 'ссылка').replace(/\s+/g, ' ').trim() || (cur.attachments?.[0]?.fileName ?? 'Вложение');
  return <div className="shrink-0 flex items-center gap-2 px-4 h-11 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
    <Pin className="w-3.5 h-3.5 text-amber-500 shrink-0" />
    <button type="button" className="min-w-0 flex-1 text-left" onClick={() => { onJump(cur.id); setIdx(i + 1); }} title="К сообщению; следующее закреплённое — по следующему нажатию">
      <span className="block text-xs font-medium text-amber-700 dark:text-amber-400">Закреплено {i + 1} из {list.length}</span>
      <span className="block truncate text-xs text-slate-600 dark:text-slate-300">{cur.sender?.name ? `${cur.sender.name}: ` : ''}{text}</span>
    </button>
    {list.length > 1 && <button type="button" className="fx-ibtn w-7 h-7" aria-label="Следующее закреплённое" title="Следующее закреплённое" onClick={() => setIdx(i + 1)}><ChevronDown className="w-4 h-4" /></button>}
    <button type="button" className="fx-btn fx-btn-sm fx-btn-quiet" onClick={onShowAll}>Все закреплённые</button>
    {onUnpin && <button type="button" className="fx-ibtn w-7 h-7" aria-label="Открепить" title="Открепить" onClick={() => onUnpin(cur)}><X className="w-3.5 h-3.5" /></button>}
  </div>;
}

/** «Печатает…» под названием разговора: имена из базы, гаснет через несколько секунд */
export function typingLine(names: string[]): string {
  if (!names.length) return '';
  if (names.length === 1) return `${names[0]} печатает…`;
  if (names.length === 2) return `${names[0]} и ${names[1]} печатают…`;
  return 'Несколько человек печатают…';
}
