import React, { useMemo, useState } from 'react';
import {
  AtSign,
  Building2,
  ClipboardList,
  Cpu,
  Gauge,
  Headphones,
  Megaphone,
  MessageCircle,
  MessageSquare,
  MessagesSquare,
  Plus,
  Search,
  Terminal,
  Wind,
  X,
} from 'lucide-react';
import type { ChatThread, HvacProject } from '../../types/hvac';
import type { ChatSearchHit } from '../../api/chat';
import { formatRelativeTimeRu } from '../../utils/timeFormat';
import { highlightParts } from '../../utils/chatView';

export type MsgSection = 'support' | 'project' | 'ai';
export type ListFilter = 'all' | 'unread' | 'turn';
export type ProjectDiscussionGroup =
  | 'Треды и чаты'
  | 'Инженеры ОВ'
  | 'Инженеры КИПиА'
  | 'Теплоснабжение и ХОВС';

export const PROJECT_DISCUSSION_GROUPS: ProjectDiscussionGroup[] = [
  'Треды и чаты',
  'Инженеры ОВ',
  'Инженеры КИПиА',
  'Теплоснабжение и ХОВС',
];

export interface LocalThreadSummary {
  id: string;
  section: MsgSection;
  projectId?: string;
  group: string;
  kind: 'group' | 'subthread' | 'support' | 'ai';
  icon?: 'air' | 'cpu' | 'valve' | 'forum' | 'chat' | 'support' | 'ai';
  title: string;
  crumb: string;
  badge?: string;
  badgeTone?: 'amber' | 'green' | 'sky' | 'accent' | 'neutral';
  metaRight?: string;
  preview: string;
  updatedAt: string;
  unreadCount?: number;
}

interface Props {
  activeSection: MsgSection;
  onSelectSection: (section: MsgSection) => void;
  threads: ChatThread[];
  supportBackendThreads: ChatThread[];
  localThreads: LocalThreadSummary[];
  projects: HvacProject[];
  selectedProjectId: string;
  onSelectProjectId: (projectId: string) => void;
  activeId: string;
  query: string;
  onQuery: (q: string) => void;
  filter: ListFilter;
  onFilter: (f: ListFilter) => void;
  hits: ChatSearchHit[];
  searching: boolean;
  onSelectBackend: (id: string) => void;
  onSelectLocal: (id: string) => void;
  onCreateDiscussion: (title: string, group: ProjectDiscussionGroup) => void;
  onCreateSupportTicket: (title: string) => void;
  onCreateAiChat: () => void;
  onOpenHit: (hit: ChatSearchHit) => void;
  meId: string;
}

function lastOf(t: ChatThread) {
  return [...t.messages].reverse().find((m) => !m.deletedAt && m.kind !== 'system') ?? t.messages[t.messages.length - 1];
}

function Highlight({ text, q }: { text: string; q: string }) {
  return (
    <>
      {highlightParts(text, q).map((p, i) =>
        p.hit ? (
          <mark key={i} className="bg-[var(--amber-soft)] text-[var(--text)] rounded-[3px] px-0.5">
            {p.text}
          </mark>
        ) : (
          <React.Fragment key={i}>{p.text}</React.Fragment>
        ),
      )}
    </>
  );
}

function badgeToneClass(tone?: LocalThreadSummary['badgeTone']): string {
  switch (tone) {
    case 'amber':
      return 'bg-[var(--amber-soft)] text-[var(--amber-text)]';
    case 'green':
      return 'bg-[var(--green-soft)] text-[var(--green-text)]';
    case 'sky':
      return 'bg-[var(--sky-soft)] text-[var(--sky-text)]';
    case 'accent':
      return 'bg-[var(--accent-soft)] text-[var(--accent-text)]';
    default:
      return 'bg-[var(--side)] border border-[var(--line)] text-[var(--text-2)]';
  }
}

function LocalIcon({ icon, active }: { icon?: LocalThreadSummary['icon']; active: boolean }) {
  const cls = 'w-3.5 h-3.5 mt-0.5 shrink-0';
  switch (icon) {
    case 'air':
      return <Wind className={`${cls} text-[var(--accent-text)]`} aria-hidden="true" />;
    case 'cpu':
      return <Cpu className={`${cls} text-[var(--sky-text)]`} aria-hidden="true" />;
    case 'valve':
      return <Gauge className={`${cls} text-[var(--text-2)]`} aria-hidden="true" />;
    case 'ai':
      return <Terminal className={`${cls} text-[var(--accent-text)]`} aria-hidden="true" />;
    case 'support':
      return <Headphones className={`${cls} text-[var(--sky-text)]`} aria-hidden="true" />;
    case 'chat':
      return <MessageCircle className={`${cls} text-[var(--text-2)]`} aria-hidden="true" />;
    default:
      return (
        <MessagesSquare
          className={`${cls} ${active ? 'text-[var(--accent-text)]' : 'text-[var(--amber-text)]'}`}
          aria-hidden="true"
        />
      );
  }
}

export const ThreadList: React.FC<Props> = ({
  activeSection,
  onSelectSection,
  threads,
  supportBackendThreads,
  localThreads,
  projects,
  selectedProjectId,
  onSelectProjectId,
  activeId,
  query,
  onQuery,
  filter,
  onFilter,
  hits,
  searching,
  onSelectBackend,
  onSelectLocal,
  onCreateDiscussion,
  onCreateSupportTicket,
  onCreateAiChat,
  onOpenHit,
  meId,
}) => {
  const [newFormOpen, setNewFormOpen] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newGroup, setNewGroup] = useState<ProjectDiscussionGroup>('Треды и чаты');

  const [newSupportOpen, setNewSupportOpen] = useState(false);
  const [newSupportTitle, setNewSupportTitle] = useState('');

  const q = query.trim().toLowerCase();

  // Счётчики для бейджа вкладки «Проект» и подфильтров
  const projectCounts = useMemo(() => {
    let unread = 0;
    let turn = 0;
    for (const t of threads) {
      if (t.unreadCount > 0) unread += t.unreadCount;
      if (!t.closedAt && t.turn === 'designer') turn += 1;
    }
    return { unread, turn, badge: unread > 0 ? unread : turn };
  }, [threads]);

  const supportUnread = useMemo(
    () => supportBackendThreads.reduce((acc, t) => acc + t.unreadCount, 0),
    [supportBackendThreads],
  );

  // Реальные треды проекта с учётом выбранного проекта, подфильтра и поиска
  const projectBackendThreads = useMemo(() => {
    const stamp = (t: ChatThread) => Date.parse(lastOf(t)?.timestamp ?? t.updatedAt) || 0;
    return threads
      .filter((t) => {
        if (selectedProjectId !== 'all' && t.projectId && t.projectId !== selectedProjectId) return false;
        if (filter === 'unread' && t.unreadCount === 0) return false;
        if (filter === 'turn' && (t.closedAt || t.turn !== 'designer')) return false;
        if (!q) return true;
        const last = lastOf(t);
        const proj = projects.find((p) => p.id === t.projectId);
        return `${t.subject} ${t.hashtag ?? ''} ${t.vezaSpecialist} ${t.section ?? ''} ${proj?.name ?? ''} ${proj?.shortName ?? ''} ${last?.text ?? ''}`
          .toLowerCase()
          .includes(q);
      })
      .sort((a, b) => Number(Boolean(a.closedAt)) - Number(Boolean(b.closedAt)) || stamp(b) - stamp(a));
  }, [threads, selectedProjectId, filter, q, projects]);

  const matchesLocalQuery = (item: LocalThreadSummary) => {
    if (!q) return true;
    return `${item.title} ${item.group} ${item.crumb} ${item.preview} ${item.badge ?? ''}`.toLowerCase().includes(q);
  };

  const projectGroups = useMemo(
    () =>
      localThreads.filter(
        (t) =>
          t.section === 'project' &&
          t.kind === 'group' &&
          (selectedProjectId === 'all' || !t.projectId || t.projectId === selectedProjectId) &&
          matchesLocalQuery(t),
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [localThreads, selectedProjectId, q],
  );

  const projectSubthreads = useMemo(
    () =>
      localThreads.filter(
        (t) =>
          t.section === 'project' &&
          t.kind === 'subthread' &&
          (selectedProjectId === 'all' || !t.projectId || t.projectId === selectedProjectId) &&
          matchesLocalQuery(t),
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [localThreads, selectedProjectId, q],
  );

  const supportLocals = useMemo(
    () => localThreads.filter((t) => t.section === 'support' && matchesLocalQuery(t)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [localThreads, q],
  );

  const filteredSupportBackend = useMemo(() => {
    if (!q) return supportBackendThreads;
    return supportBackendThreads.filter((t) => {
      const last = lastOf(t);
      return `${t.subject} ${t.hashtag ?? ''} ${t.vezaSpecialist} ${last?.text ?? ''}`.toLowerCase().includes(q);
    });
  }, [supportBackendThreads, q]);

  const aiLocals = useMemo(
    () => localThreads.filter((t) => t.section === 'ai' && matchesLocalQuery(t)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [localThreads, q],
  );

  const activeProject = projects.find((p) => p.id === selectedProjectId);
  const activeProjectLabel =
    selectedProjectId === 'all'
      ? 'Все проекты'
      : activeProject?.shortName || activeProject?.name || projects[0]?.shortName || projects[0]?.name || 'Проект ОВиК';

  const handleSubmitDiscussion = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newTitle.trim();
    if (!trimmed) return;
    onCreateDiscussion(trimmed, newGroup);
    setNewTitle('');
    setNewGroup('Треды и чаты');
    setNewFormOpen(false);
  };

  const handleSubmitSupport = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newSupportTitle.trim();
    if (!trimmed) return;
    onCreateSupportTicket(trimmed);
    setNewSupportTitle('');
    setNewSupportOpen(false);
  };

  const renderBackendItem = (t: ChatThread, idx: number) => {
    const last = lastOf(t);
    const active = t.id === activeId;
    const preview = last
      ? `${last.authorId === meId ? 'Вы' : last.authorName.split(/\s+/)[0]}: ${
          last.deletedAt
            ? 'сообщение удалено'
            : last.text || (last.attachments?.[0] ?? last.attachment)?.label || 'вложение'
        }`
      : 'Сообщений пока нет';
    const waitingMe = !t.closedAt && t.turn === 'designer';
    const waitingVeza = !t.closedAt && t.turn === 'veza';
    const proj = selectedProjectId === 'all' ? projects.find((p) => p.id === t.projectId) : undefined;
    const IconComp = t.requestId ? ClipboardList : idx === 0 ? Megaphone : MessageSquare;

    return (
      <li key={t.id}>
        <button
          type="button"
          onClick={() => onSelectBackend(t.id)}
          aria-current={active ? 'true' : undefined}
          aria-label={`${t.subject}${t.unreadCount ? `, непрочитанных: ${t.unreadCount}` : ''}`}
          className={`w-full text-left rounded-[6px] p-2 flex flex-col gap-0.5 cursor-pointer transition-colors ${
            active
              ? 'border border-[var(--line)] bg-[var(--surface)] shadow-[0_1px_2px_rgba(16,33,25,0.04)]'
              : 'border border-transparent hover:bg-[var(--hover)]'
          } ${t.closedAt ? 'opacity-70' : ''}`}
        >
          <div className="flex items-start justify-between gap-2">
            <span className="min-w-0 flex-1 flex items-start gap-1.5">
              <IconComp
                className={`w-3.5 h-3.5 mt-0.5 shrink-0 ${
                  waitingMe
                    ? 'text-[var(--amber-text)]'
                    : active
                      ? 'text-[var(--accent-text)]'
                      : 'text-[var(--text-2)]'
                }`}
                aria-hidden="true"
              />
              <span
                className={`min-w-0 flex-1 text-[13px] leading-snug line-clamp-2 ${
                  t.unreadCount || active ? 'font-semibold text-[var(--text)]' : 'font-semibold text-[var(--text)]'
                }`}
              >
                <Highlight text={t.subject} q={q} />
              </span>
            </span>

            {waitingMe ? (
              <span className="shrink-0 px-1.5 py-0.5 rounded-[4px] bg-[var(--amber-soft)] text-[var(--amber-text)] text-[10px] leading-[14px] font-semibold">
                Ждут вас
              </span>
            ) : t.closedAt ? (
              <span className="shrink-0 px-1.5 py-0.5 rounded-[4px] bg-[var(--side)] border border-[var(--line)] text-[var(--text-3)] text-[10px] leading-[14px] font-medium">
                Закрыта
              </span>
            ) : last ? (
              <time
                dateTime={last.timestamp}
                className="shrink-0 text-[11px] text-[var(--text-2)] font-mono-tech tabular-nums mt-0.5"
              >
                {formatRelativeTimeRu(last.timestamp)}
              </time>
            ) : null}
          </div>

          <div className="pl-5 flex items-center gap-1.5">
            <span className="min-w-0 flex-1 text-[12px] leading-4 text-[var(--text-2)] truncate">{preview}</span>
            {(t.mentionUnread ?? 0) > 0 && (
              <span
                className="shrink-0 px-1 py-0.5 rounded-[4px] bg-[var(--amber-soft)] text-[var(--amber-text)]"
                title="Вас упомянули"
              >
                <AtSign className="w-3 h-3" aria-label="Вас упомянули" />
              </span>
            )}
            {t.unreadCount > 0 && (
              <span className="shrink-0 min-w-[18px] h-[18px] px-1 grid place-items-center rounded-[4px] bg-[var(--amber-soft)] text-[var(--amber-text)] text-[10px] font-semibold font-mono-tech tabular-nums">
                {t.unreadCount}
              </span>
            )}
          </div>

          {(t.hashtag || waitingVeza || proj) && (
            <div className="pl-5 flex items-center justify-between gap-2 text-[11px] leading-[14px] text-[var(--text-3)] mt-0.5">
              <span className="flex items-center gap-1.5 min-w-0 truncate">
                {proj && <span className="truncate text-[var(--text-2)]">{proj.shortName || proj.name}</span>}
                {t.hashtag && (
                  <span className="font-mono-tech text-[var(--accent-text)] font-medium">{t.hashtag}</span>
                )}
                {waitingVeza && (
                  <span className="px-1.5 py-0 rounded-[4px] bg-[var(--sky-soft)] text-[var(--sky-text)] text-[10px] font-medium">
                    Ждём ВЕЗА
                  </span>
                )}
              </span>
              {waitingMe && last && (
                <time
                  dateTime={last.timestamp}
                  className="shrink-0 font-mono-tech tabular-nums text-[10px] text-[var(--text-3)]"
                >
                  {formatRelativeTimeRu(last.timestamp)}
                </time>
              )}
            </div>
          )}
        </button>
      </li>
    );
  };

  const renderLocalItem = (item: LocalThreadSummary) => {
    const active = item.id === activeId;
    return (
      <li key={item.id}>
        <button
          type="button"
          onClick={() => onSelectLocal(item.id)}
          aria-current={active ? 'true' : undefined}
          className={`w-full text-left rounded-[6px] p-2 flex flex-col gap-0.5 cursor-pointer transition-colors ${
            active
              ? 'border border-[var(--line)] bg-[var(--surface)] shadow-[0_1px_2px_rgba(16,33,25,0.04)]'
              : 'border border-transparent hover:bg-[var(--hover)]'
          }`}
        >
          <div className="flex items-start justify-between gap-2">
            <span className="min-w-0 flex-1 flex items-start gap-1.5">
              <LocalIcon icon={item.icon} active={active} />
              <span className="min-w-0 flex-1 text-[13px] leading-snug font-semibold text-[var(--text)] line-clamp-2">
                <Highlight text={item.title} q={q} />
              </span>
            </span>

            {item.badge ? (
              <span
                className={`shrink-0 px-1.5 py-0.5 rounded-[4px] text-[10px] leading-[14px] font-semibold ${badgeToneClass(item.badgeTone)}`}
              >
                {item.badge}
              </span>
            ) : item.metaRight ? (
              <span className="shrink-0 text-[11px] font-mono-tech tabular-nums text-[var(--text-2)] mt-0.5">
                {item.metaRight}
              </span>
            ) : null}
          </div>

          <span className="pl-5 text-[12px] leading-4 text-[var(--text-2)] truncate">
            <Highlight text={item.preview} q={q} />
          </span>
        </button>
      </li>
    );
  };

  const sections: Array<{
    id: MsgSection;
    label: string;
    Icon: React.ComponentType<{ className?: string }>;
    badge?: number;
  }> = [
    { id: 'support', label: 'Поддержка', Icon: Headphones, badge: supportUnread },
    { id: 'project', label: 'Проект', Icon: Building2, badge: projectCounts.badge },
    { id: 'ai', label: 'Подручный', Icon: Terminal },
  ];

  return (
    <div className="flex flex-col h-full min-h-0 bg-[var(--side)]">
      {/* 3 главных раздела: Поддержка / Проект / Подручный + поиск (Stitch Screen 8) */}
      <div className="p-2.5 border-b border-[var(--line)] bg-[var(--surface)] flex flex-col gap-2">
        <div
          role="tablist"
          aria-label="Разделы сообщений"
          className="grid grid-cols-3 gap-1 p-1 rounded-[6px] bg-[var(--side)] border border-[var(--line)]"
        >
          {sections.map(({ id, label, Icon, badge }) => {
            const on = activeSection === id;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={on}
                onClick={() => onSelectSection(id)}
                className={`h-8 px-1.5 rounded-[5px] flex items-center justify-center gap-1.5 text-[12px] leading-4 cursor-pointer transition-colors ${
                  on
                    ? 'bg-[var(--accent-soft)] text-[var(--accent-text)] font-semibold'
                    : 'text-[var(--text-2)] hover:bg-[var(--hover)] font-medium'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{label}</span>
                {badge !== undefined && badge > 0 && (
                  <span className="px-1 rounded-[4px] bg-[var(--amber-soft)] text-[var(--amber-text)] font-mono-tech tabular-nums text-[10px] leading-[14px] font-semibold shrink-0">
                    {badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <div className="relative flex items-center">
          <Search className="w-3.5 h-3.5 absolute left-2.5 text-[var(--text-2)] pointer-events-none" aria-hidden="true" />
          <label htmlFor="chat-list-search" className="sr-only">
            Поиск по тредам, группам, людям
          </label>
          <input
            id="chat-list-search"
            type="search"
            value={query}
            onChange={(e) => onQuery(e.target.value)}
            placeholder="Поиск по тредам, группам, людям..."
            className="w-full h-7 pl-8 pr-7 text-[12px] bg-[var(--side)] text-[var(--text)] border border-[var(--line-2)] rounded-[6px] focus:outline-none focus:border-[var(--accent)] placeholder:text-[var(--text-3)]"
          />
          {query && (
            <button
              type="button"
              onClick={() => onQuery('')}
              aria-label="Очистить поиск"
              className="absolute right-1.5 p-0.5 rounded-[4px] text-[var(--text-3)] hover:text-[var(--text)] hover:bg-[var(--hover)] cursor-pointer"
            >
              <X className="w-3 h-3" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {/* Раздел 1: ПРОЕКТ */}
      {activeSection === 'project' && (
        <nav aria-label="Проектные треды и группы" className="flex-1 overflow-y-auto pane-scroll p-2.5 flex flex-col gap-3">
          {/* Переключатель активного проекта + кнопка «+ Обсуждение» */}
          <div className="px-2 py-1.5 rounded-[6px] border border-[var(--line)] bg-[var(--surface)] flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0 flex-1">
              <span className="w-2 h-2 rounded-full bg-[var(--accent)] shrink-0" aria-hidden="true" />
              {projects.length > 1 ? (
                <select
                  aria-label="Выбор проекта"
                  value={selectedProjectId}
                  onChange={(e) => onSelectProjectId(e.target.value)}
                  className="min-w-0 flex-1 bg-transparent border-0 p-0 pr-4 text-[13px] font-semibold text-[var(--text)] focus:outline-none truncate cursor-pointer"
                >
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.shortName || p.name}
                    </option>
                  ))}
                  <option value="all">Все проекты ({projects.length})</option>
                </select>
              ) : (
                <span className="text-[13px] font-semibold text-[var(--text)] truncate">{activeProjectLabel}</span>
              )}
            </div>
            <button
              type="button"
              onClick={() => setNewFormOpen((o) => !o)}
              aria-expanded={newFormOpen}
              className="h-6 px-2 rounded-[5px] border border-[var(--line-2)] bg-[var(--side)] hover:bg-[var(--hover)] text-[var(--text)] inline-flex items-center gap-1 text-[11px] font-medium shrink-0 cursor-pointer"
            >
              <Plus className="w-3 h-3" aria-hidden="true" />
              <span>Обсуждение</span>
            </button>
          </div>

          {/* Инлайн-форма создания обсуждения */}
          {newFormOpen && (
            <form
              onSubmit={handleSubmitDiscussion}
              className="rounded-[6px] border border-[var(--accent)]/40 bg-[var(--surface)] p-2 flex flex-col gap-2"
            >
              <input
                type="text"
                autoFocus
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="Тема обсуждения (например, Баланс В1–В6)..."
                className="h-7 px-2 rounded-[5px] border border-[var(--line-2)] bg-[var(--side)] text-[var(--text)] text-[12px] focus:outline-none focus:border-[var(--accent)] placeholder:text-[var(--text-3)]"
              />
              <div className="flex items-center gap-1.5">
                <select
                  aria-label="Группа обсуждения"
                  value={newGroup}
                  onChange={(e) => setNewGroup(e.target.value as ProjectDiscussionGroup)}
                  className="flex-1 min-w-0 h-7 px-2 rounded-[5px] border border-[var(--line-2)] bg-[var(--side)] text-[var(--text)] text-[11px] font-medium focus:outline-none focus:border-[var(--accent)]"
                >
                  {PROJECT_DISCUSSION_GROUPS.map((g) => (
                    <option key={g} value={g}>
                      {g}
                    </option>
                  ))}
                </select>
                <button
                  type="submit"
                  disabled={!newTitle.trim()}
                  className="h-7 px-2.5 rounded-[5px] bg-[var(--accent)] hover:bg-[var(--accent-hover)] disabled:opacity-45 text-[var(--accent-on)] text-[11px] font-semibold cursor-pointer shrink-0"
                >
                  Создать
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setNewFormOpen(false);
                    setNewTitle('');
                  }}
                  className="h-7 px-2 rounded-[5px] border border-[var(--line-2)] text-[var(--text-2)] hover:bg-[var(--hover)] text-[11px] font-medium cursor-pointer shrink-0"
                >
                  Отмена
                </button>
              </div>
            </form>
          )}

          {/* Компактный фильтр по непрочитанным / ждущим ответа */}
          {(projectCounts.unread > 0 || projectCounts.turn > 0 || filter !== 'all') && (
            <div className="flex items-center gap-1 px-0.5">
              {(
                [
                  { id: 'all', label: 'Все' },
                  { id: 'unread', label: `Новые${projectCounts.unread ? ` · ${projectCounts.unread}` : ''}` },
                  { id: 'turn', label: `Ждут вас${projectCounts.turn ? ` · ${projectCounts.turn}` : ''}` },
                ] as Array<{ id: ListFilter; label: string }>
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => onFilter(f.id)}
                  className={`h-6 px-2 rounded-[5px] text-[11px] font-medium cursor-pointer transition-colors ${
                    filter === f.id
                      ? 'bg-[var(--accent-soft)] text-[var(--accent-text)] font-semibold'
                      : 'text-[var(--text-2)] hover:bg-[var(--hover)]'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          )}

          {/* Главные треды проекта (реальные треды бэкенда) */}
          <section aria-label="Главные треды проекта" className="flex flex-col gap-1">
            <div className="px-2 flex items-center justify-between">
              <span className="text-[11px] font-semibold text-[var(--text-2)]">Главные треды проекта</span>
              <span className="font-mono-tech tabular-nums text-[11px] text-[var(--text-2)]">
                {projectBackendThreads.length}
              </span>
            </div>
            {projectBackendThreads.length === 0 ? (
              <p className="px-2 py-1.5 text-[12px] text-[var(--text-3)]">
                {q || filter !== 'all' ? 'Подходящих тредов не найдено.' : 'Активных тредов по заявкам пока нет.'}
              </p>
            ) : (
              <ul className="flex flex-col gap-1">{projectBackendThreads.map((t, i) => renderBackendItem(t, i))}</ul>
            )}
          </section>

          {/* Проектные группы (Инженеры ОВ, КИПиА, Теплоснабжение и ХОВС) */}
          {projectGroups.length > 0 && (
            <section aria-label="Проектные группы" className="flex flex-col gap-1">
              <div className="px-2 flex items-center justify-between">
                <span className="text-[11px] font-semibold text-[var(--text-2)]">Проектные группы</span>
                <span className="font-mono-tech tabular-nums text-[11px] text-[var(--text-2)]">
                  {projectGroups.length}
                </span>
              </div>
              <ul className="flex flex-col gap-1">{projectGroups.map(renderLocalItem)}</ul>
            </section>
          )}

          {/* Треды и чаты внутри проекта (созданные обсуждения и личные чаты) */}
          {projectSubthreads.length > 0 && (
            <section aria-label="Треды и чаты внутри проекта" className="flex flex-col gap-1">
              <div className="px-2 flex items-center justify-between">
                <span className="text-[11px] font-semibold text-[var(--text-2)]">Треды и чаты внутри проекта</span>
                <span className="font-mono-tech tabular-nums text-[11px] text-[var(--text-2)]">
                  {projectSubthreads.length}
                </span>
              </div>
              <ul className="flex flex-col gap-1">{projectSubthreads.map(renderLocalItem)}</ul>
            </section>
          )}

          {/* Глобальные результаты поиска по сообщениям */}
          {q.length >= 2 && (
            <section aria-label="Найдено в сообщениях" className="flex flex-col gap-1">
              <div className="px-2 py-1 flex items-center justify-between text-[11px] font-semibold text-[var(--text-2)]">
                <span>В сообщениях</span>
                <span className="font-mono-tech tabular-nums text-[var(--text-3)]">
                  {searching ? 'ищем…' : hits.length}
                </span>
              </div>
              {!searching && hits.length === 0 && (
                <p className="px-2 py-1.5 text-[12px] text-[var(--text-2)]">Ничего не найдено.</p>
              )}
              <ul className="flex flex-col gap-1">
                {hits.map((h) => {
                  const t = threads.find((x) => x.id === h.threadId);
                  return (
                    <li key={`${h.threadId}:${h.messageId}`}>
                      <button
                        type="button"
                        onClick={() => onOpenHit(h)}
                        className="w-full text-left rounded-[6px] border border-[var(--line)] bg-[var(--surface)] px-2.5 py-2 hover:bg-[var(--hover)] cursor-pointer transition-colors"
                      >
                        <span className="flex justify-between gap-2 text-[11px] text-[var(--text-3)]">
                          <span className="truncate font-medium">{t?.subject ?? 'Тема'}</span>
                          <time dateTime={h.timestamp} className="shrink-0 font-mono-tech tabular-nums">
                            {formatRelativeTimeRu(h.timestamp)}
                          </time>
                        </span>
                        <span className="block text-[12px] text-[var(--text)] mt-0.5 line-clamp-2">
                          <span className="font-semibold">{h.authorName.split(/\s+/)[0]}: </span>
                          <Highlight text={h.snippet} q={q} />
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
        </nav>
      )}

      {/* Раздел 2: ПОДДЕРЖКА */}
      {activeSection === 'support' && (
        <nav aria-label="Служба поддержки ВЕЗА" className="flex-1 overflow-y-auto pane-scroll p-2.5 flex flex-col gap-2">
          <div className="px-1.5 flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-[var(--text-2)]">Служба поддержки ВЕЗА</span>
            <div className="flex items-center gap-1.5 shrink-0">
              <span className="px-1.5 py-0.5 rounded-[4px] bg-[var(--green-soft)] text-[var(--green-text)] text-[10px] leading-[14px] font-semibold font-mono-tech tabular-nums">
                SLA 15 мин
              </span>
              <button
                type="button"
                onClick={() => setNewSupportOpen((o) => !o)}
                className="h-6 px-1.5 rounded-[5px] border border-[var(--line-2)] bg-[var(--surface)] hover:bg-[var(--hover)] text-[var(--text)] inline-flex items-center gap-0.5 text-[11px] font-medium cursor-pointer"
                title="Новое обращение в поддержку"
              >
                <Plus className="w-3 h-3" aria-hidden="true" />
              </button>
            </div>
          </div>

          {newSupportOpen && (
            <form
              onSubmit={handleSubmitSupport}
              className="rounded-[6px] border border-[var(--accent)]/40 bg-[var(--surface)] p-2 flex flex-col gap-2"
            >
              <input
                type="text"
                autoFocus
                value={newSupportTitle}
                onChange={(e) => setNewSupportTitle(e.target.value)}
                placeholder="Тема обращения (напр., Напор ВЕРОСА-200)..."
                className="h-7 px-2 rounded-[5px] border border-[var(--line-2)] bg-[var(--side)] text-[var(--text)] text-[12px] focus:outline-none focus:border-[var(--accent)]"
              />
              <div className="flex justify-end gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setNewSupportOpen(false);
                    setNewSupportTitle('');
                  }}
                  className="h-7 px-2 rounded-[5px] border border-[var(--line-2)] text-[var(--text-2)] hover:bg-[var(--hover)] text-[11px] font-medium cursor-pointer"
                >
                  Отмена
                </button>
                <button
                  type="submit"
                  disabled={!newSupportTitle.trim()}
                  className="h-7 px-2.5 rounded-[5px] bg-[var(--accent)] hover:bg-[var(--accent-hover)] disabled:opacity-45 text-[var(--accent-on)] text-[11px] font-semibold cursor-pointer"
                >
                  Создать
                </button>
              </div>
            </form>
          )}

          {filteredSupportBackend.length > 0 && (
            <ul className="flex flex-col gap-1">{filteredSupportBackend.map((t, i) => renderBackendItem(t, i))}</ul>
          )}

          <ul className="flex flex-col gap-1">{supportLocals.map(renderLocalItem)}</ul>

          {filteredSupportBackend.length === 0 && supportLocals.length === 0 && (
            <p className="px-2 py-3 text-[12px] text-[var(--text-3)] text-center">Обращений по запросу не найдено.</p>
          )}
        </nav>
      )}

      {/* Раздел 3: ПОДРУЧНЫЙ (ИИ-ассистент ВЕЗА) */}
      {activeSection === 'ai' && (
        <nav aria-label="ИИ-ассистент Подручный" className="flex-1 overflow-y-auto pane-scroll p-2.5 flex flex-col gap-2">
          <div className="px-1.5 flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-[var(--text-2)]">ИИ-ассистент Подручный</span>
            <div className="flex items-center gap-1.5 shrink-0">
              <span className="px-1.5 py-0.5 rounded-[4px] bg-[var(--accent-soft)] text-[var(--accent-text)] text-[10px] leading-[14px] font-semibold">
                СП 60 · ВЕЗА
              </span>
              <button
                type="button"
                onClick={onCreateAiChat}
                className="h-6 px-1.5 rounded-[5px] border border-[var(--line-2)] bg-[var(--surface)] hover:bg-[var(--hover)] text-[var(--text)] inline-flex items-center gap-0.5 text-[11px] font-medium cursor-pointer"
                title="Новый диалог с Подручным"
              >
                <Plus className="w-3 h-3" aria-hidden="true" />
              </button>
            </div>
          </div>

          <ul className="flex flex-col gap-1">{aiLocals.map(renderLocalItem)}</ul>

          {aiLocals.length === 0 && (
            <p className="px-2 py-3 text-[12px] text-[var(--text-3)] text-center">Диалогов по запросу не найдено.</p>
          )}
        </nav>
      )}
    </div>
  );
};
