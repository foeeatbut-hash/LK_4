import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Calculator,
  CircleDashed,
  FilePenLine,
  FolderKanban,
  MessageSquare,
  Pin,
  PinOff,
  Plus,
  Search,
  Settings2,
  SlidersHorizontal,
  Sparkles,
  X,
} from 'lucide-react';
import type {
  ChatThread,
  HvacProject,
  SavedCalculation,
  SelectionRequest,
  VezaCatalogUnit,
  WorkspaceSection,
} from '../../types/hvac';
import { formatRelativeTimeRu, formatShortDateRu } from '../../utils/timeFormat';
import {
  partitionProjectsForMenu,
  searchWorkspace,
  type GlobalSearchHit,
} from '../../utils/workspaceTabs';

function pluralRu(n: number, one: string, few: string, many: string): string {
  const abs = Math.abs(n) % 100;
  const last = abs % 10;
  if (abs > 10 && abs < 20) return `${n} ${many}`;
  if (last > 1 && last < 5) return `${n} ${few}`;
  if (last === 1) return `${n} ${one}`;
  return `${n} ${many}`;
}

/* ──────────────────────────────────────────────────────────────────────────
 * 1. ProjectMenuPopover — 400 px popover per docs/lkout/tz/tz-2.md §1.1 (Ctrl+P)
 * ────────────────────────────────────────────────────────────────────────── */

interface ProjectMenuPopoverProps {
  open: boolean;
  projects: HvacProject[];
  currentProjectId: string | null;
  pinnedProjectIds: string[];
  recentProjectIds: string[];
  requests: SelectionRequest[];
  calculations: SavedCalculation[];
  threads: ChatThread[];
  canCreateProject: boolean;
  onClose: () => void;
  onSelectProject: (projectId: string | null) => void;
  onTogglePin: (projectId: string) => void;
  onOpenProjectSection: (section: WorkspaceSection, projectId: string | null) => void;
  onOpenNewProject: () => void;
}

export const ProjectMenuPopover: React.FC<ProjectMenuPopoverProps> = ({
  open,
  projects,
  currentProjectId,
  pinnedProjectIds,
  recentProjectIds,
  requests,
  calculations,
  threads,
  canCreateProject,
  onClose,
  onSelectProject,
  onTogglePin,
  onOpenProjectSection,
  onOpenNewProject,
}) => {
  const [query, setQuery] = useState('');
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) {
      setQuery('');
      return;
    }
    const timer = window.setTimeout(() => {
      searchInputRef.current?.focus();
    }, 10);
    return () => window.clearTimeout(timer);
  }, [open]);

  const menu = useMemo(
    () =>
      partitionProjectsForMenu(
        projects,
        currentProjectId,
        pinnedProjectIds,
        recentProjectIds,
        query,
      ),
    [projects, currentProjectId, pinnedProjectIds, recentProjectIds, query],
  );

  const projectMetrics = useMemo(() => {
    const map = new Map<
      string,
      { drafts: number; totalRequests: number; calcs: number; unread: number }
    >();
    for (const p of projects) {
      const pReqs = requests.filter((r) => r.projectId === p.id);
      const pCalcs = calculations.filter((c) => c.projectId === p.id);
      const pThreads = threads.filter((t) => t.projectId === p.id);
      map.set(p.id, {
        drafts: pReqs.filter((r) => r.status === 'draft').length,
        totalRequests: pReqs.length,
        calcs: pCalcs.length,
        unread: pThreads.reduce((s, t) => s + t.unreadCount, 0),
      });
    }
    return map;
  }, [projects, requests, calculations, threads]);

  if (!open) return null;

  const renderRow = (p: HvacProject, isPinned: boolean) => {
    const m = projectMetrics.get(p.id);
    const attention = (m?.drafts ?? 0) + (m?.unread ?? 0);
    return (
      <div
        key={p.id}
        className="group flex items-center justify-between gap-1 px-2 py-1.5 rounded-lg hover:bg-[var(--hover)] transition-colors"
      >
        <button
          type="button"
          role="menuitemradio"
          aria-checked={false}
          onClick={() => {
            onSelectProject(p.id);
            onClose();
          }}
          className="flex-1 min-w-0 flex items-center gap-2.5 text-left cursor-pointer"
        >
          <span
            className="w-2.5 h-2.5 rounded-[3px] rotate-45 shrink-0"
            style={{ backgroundColor: p.color ?? 'var(--accent)' }}
            aria-hidden="true"
          />
          <div className="min-w-0 flex-1">
            <p className="text-xs font-medium text-[var(--text)] truncate">
              {p.shortName || p.name}
            </p>
            <p className="text-[11px] text-[var(--text-3)] truncate">
              {p.city} · {p.stage}
              {attention > 0 ? ` · ${attention} ждёт вас` : ''}
            </p>
          </div>
        </button>

        <div className="flex items-center gap-1 shrink-0">
          {attention > 0 && (
            <span
              className="w-1.5 h-1.5 rounded-full bg-[var(--amber)]"
              title={`${attention} задач требуют внимания`}
              aria-hidden="true"
            />
          )}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onTogglePin(p.id);
            }}
            aria-label={
              isPinned
                ? `Открепить проект ${p.shortName || p.name}`
                : `Закрепить проект ${p.shortName || p.name}`
            }
            title={isPinned ? 'Открепить' : 'Закрепить проект'}
            className={`p-1 rounded transition-opacity cursor-pointer ${
              isPinned
                ? 'text-[var(--accent)] hover:bg-[var(--accent-soft)]'
                : 'text-[var(--text-3)] hover:text-[var(--text)] sm:opacity-0 sm:group-hover:opacity-100 focus-visible:opacity-100'
            }`}
          >
            {isPinned ? (
              <PinOff className="w-3.5 h-3.5" aria-hidden="true" />
            ) : (
              <Pin className="w-3.5 h-3.5" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>
    );
  };

  const currentMetrics = menu.current ? projectMetrics.get(menu.current.id) : undefined;

  return (
    <div
      role="dialog"
      aria-label="Меню проектов"
      className="absolute right-0 top-[calc(100%+6px)] w-[400px] max-w-[calc(100vw-20px)] bg-[var(--surface)] border border-[var(--line-2)] rounded-xl overflow-hidden z-50"
      style={{ boxShadow: 'var(--shadow-pop)' }}
    >
      {/* Search bar (auto-focused on Ctrl+P) */}
      <div className="p-2.5 border-b border-[var(--line)]">
        <div className="relative flex items-center">
          <Search
            className="w-3.5 h-3.5 text-[var(--text-3)] absolute left-2.5 pointer-events-none"
            aria-hidden="true"
          />
          <input
            ref={searchInputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Найти проект по названию, шифру или городу…"
            aria-label="Найти проект"
            className="w-full h-8 pl-8 pr-12 text-xs bg-[var(--side)] border border-[var(--line)] rounded-lg text-[var(--text)] placeholder:text-[var(--text-3)] focus:outline-none focus:border-[var(--accent)]"
          />
          <kbd className="hidden sm:inline-block absolute right-2 px-1.5 py-0.5 text-[10px] font-mono-tech text-[var(--text-3)] bg-[var(--surface)] border border-[var(--line)] rounded">
            Ctrl+P
          </kbd>
        </div>
      </div>

      <div className="max-h-[70vh] overflow-y-auto divide-y divide-[var(--line)]">
        {/* Current project card */}
        {menu.current && (
          <div className="p-3 bg-[var(--side)]/60 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-medium text-[var(--text-3)]">
                Текущий проект
              </span>
              <button
                type="button"
                onClick={() => onTogglePin(menu.current!.id)}
                className="inline-flex items-center gap-1 text-[11px] text-[var(--text-3)] hover:text-[var(--accent)] cursor-pointer"
              >
                {pinnedProjectIds.includes(menu.current.id) ? (
                  <>
                    <PinOff className="w-3 h-3" aria-hidden="true" />
                    <span>Открепить</span>
                  </>
                ) : (
                  <>
                    <Pin className="w-3 h-3" aria-hidden="true" />
                    <span>Закрепить</span>
                  </>
                )}
              </button>
            </div>

            <div className="flex items-start gap-2.5">
              <span
                className="w-2.5 h-2.5 mt-1 rounded-[3px] rotate-45 shrink-0"
                style={{ backgroundColor: menu.current.color ?? 'var(--accent)' }}
                aria-hidden="true"
              />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-[var(--text)] leading-snug">
                  {menu.current.name}
                </p>
                <p className="text-xs text-[var(--text-2)] mt-0.5">
                  {menu.current.code ? `${menu.current.code} · ` : ''}
                  {menu.current.city} · {menu.current.stage}
                </p>
                <p className="text-[11px] text-[var(--text-2)] mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  <span className="inline-flex items-center gap-1">
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        (currentMetrics?.drafts ?? 0) > 0
                          ? 'bg-[var(--amber)]'
                          : 'bg-[var(--green)]'
                      }`}
                      aria-hidden="true"
                    />
                    <span>
                      {pluralRu(currentMetrics?.drafts ?? 0, 'черновик', 'черновика', 'черновиков')}
                    </span>
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {pluralRu(currentMetrics?.calcs ?? 0, 'расчёт', 'расчёта', 'расчётов')}
                  </span>
                  {(currentMetrics?.unread ?? 0) > 0 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="text-[var(--accent-text)] font-medium">
                        {pluralRu(
                          currentMetrics!.unread,
                          'новое сообщ.',
                          'новых сообщ.',
                          'новых сообщ.',
                        )}
                      </span>
                    </>
                  )}
                </p>
                {menu.current.deadline && (
                  <p className="text-[11px] text-[var(--text-3)] mt-0.5">
                    Выдача —{' '}
                    <span className="font-mono-tech">
                      {formatShortDateRu(menu.current.deadline)}
                    </span>
                  </p>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              <button
                type="button"
                onClick={() => {
                  onOpenProjectSection('project_settings', menu.current!.id);
                  onClose();
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-[var(--text)] bg-[var(--surface)] hover:bg-[var(--hover)] border border-[var(--line-2)] rounded-md cursor-pointer"
              >
                <Settings2 className="w-3 h-3 text-[var(--text-3)]" aria-hidden="true" />
                <span>Настройки проекта</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onOpenProjectSection('requests', menu.current!.id);
                  onClose();
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-[var(--text)] bg-[var(--surface)] hover:bg-[var(--hover)] border border-[var(--line-2)] rounded-md cursor-pointer"
              >
                <FilePenLine className="w-3 h-3 text-[var(--text-3)]" aria-hidden="true" />
                <span>Заявки</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onOpenProjectSection('communication', menu.current!.id);
                  onClose();
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-[var(--text)] bg-[var(--surface)] hover:bg-[var(--hover)] border border-[var(--line-2)] rounded-md cursor-pointer"
              >
                <MessageSquare className="w-3 h-3 text-[var(--text-3)]" aria-hidden="true" />
                <span>Сообщения</span>
              </button>
            </div>
          </div>
        )}

        {/* Pinned projects */}
        {menu.pinned.length > 0 && (
          <div className="p-2">
            <p className="px-2 py-1 text-[11px] font-medium text-[var(--text-3)]">
              Закреплённые
            </p>
            <div className="space-y-0.5">
              {menu.pinned.map((p) => renderRow(p, true))}
            </div>
          </div>
        )}

        {/* Recent projects */}
        {menu.recent.length > 0 && (
          <div className="p-2">
            <p className="px-2 py-1 text-[11px] font-medium text-[var(--text-3)]">
              Недавние
            </p>
            <div className="space-y-0.5">
              {menu.recent.map((p) => renderRow(p, false))}
            </div>
          </div>
        )}

        {menu.totalMatches === 0 && (
          <div className="p-4 text-center text-xs text-[var(--text-3)]">
            Проекты по запросу «{query}» не найдены.
          </div>
        )}

        {/* No-project mode for quick calculations */}
        <div className="p-2">
          <button
            type="button"
            role="menuitemradio"
            aria-checked={currentProjectId === null}
            onClick={() => {
              onSelectProject(null);
              onClose();
            }}
            className={`w-full px-2.5 py-2 rounded-lg text-left flex items-center gap-2.5 text-xs transition-colors cursor-pointer ${
              currentProjectId === null
                ? 'bg-[var(--sel)] text-[var(--accent)] font-semibold'
                : 'text-[var(--text-2)] hover:text-[var(--text)] hover:bg-[var(--hover)]'
            }`}
          >
            <CircleDashed className="w-4 h-4 shrink-0" aria-hidden="true" />
            <div className="min-w-0">
              <p className="truncate">Без проекта — быстрые расчёты</p>
              <p className="text-[11px] text-[var(--text-3)] font-normal truncate">
                Результат потом можно сохранить в любой проект
              </p>
            </div>
          </button>
        </div>
      </div>

      {/* Footer: + Новый проект & Все проекты */}
      <div className="px-3 py-2 bg-[var(--side)] border-t border-[var(--line)] flex items-center justify-between gap-2">
        {canCreateProject ? (
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenNewProject();
            }}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-[var(--accent-on)] bg-[var(--accent)] hover:bg-[var(--accent-hover)] rounded-md transition-colors cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Новый проект</span>
          </button>
        ) : (
          <span className="text-[11px] text-[var(--text-3)]">Только просмотр</span>
        )}
        <button
          type="button"
          onClick={() => {
            onClose();
            onOpenProjectSection('projects', currentProjectId);
          }}
          className="inline-flex items-center gap-1 px-2 py-1.5 text-xs font-medium text-[var(--accent-text)] hover:bg-[var(--accent-soft)] rounded-md transition-colors cursor-pointer"
        >
          <span>Все проекты</span>
          <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
};

/* ──────────────────────────────────────────────────────────────────────────
 * 2. GlobalSearchModal — Command Search (Ctrl+K)
 * ────────────────────────────────────────────────────────────────────────── */

interface GlobalSearchModalProps {
  open: boolean;
  projects: HvacProject[];
  requests: SelectionRequest[];
  calculations: SavedCalculation[];
  threads: ChatThread[];
  catalog: VezaCatalogUnit[];
  onClose: () => void;
  onSelectHit: (hit: GlobalSearchHit, beside: boolean) => void;
}

const KIND_LABELS: Record<GlobalSearchHit['kind'], string> = {
  section: 'Раздел',
  project: 'Проект',
  request: 'Заявка',
  calculation: 'Расчёт',
  thread: 'Переписка',
  catalog: 'Каталог',
};

export const GlobalSearchModal: React.FC<GlobalSearchModalProps> = ({
  open,
  projects,
  requests,
  calculations,
  threads,
  catalog,
  onClose,
  onSelectHit,
}) => {
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) {
      setQuery('');
      setSelectedIndex(0);
      return;
    }
    const t = window.setTimeout(() => inputRef.current?.focus(), 10);
    return () => window.clearTimeout(t);
  }, [open]);

  const hits = useMemo(
    () =>
      searchWorkspace(query, {
        projects,
        requests,
        calculations,
        threads,
        catalog,
      }),
    [query, projects, requests, calculations, threads, catalog],
  );

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  if (!open) return null;

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIndex((i) => (hits.length ? (i + 1) % hits.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIndex((i) => (hits.length ? (i - 1 + hits.length) % hits.length : 0));
    } else if (e.key === 'Enter' && hits[selectedIndex]) {
      e.preventDefault();
      onSelectHit(hits[selectedIndex], e.shiftKey);
      onClose();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[1px] flex items-start justify-center px-4 pt-16 sm:pt-24"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Поиск по кабинету ВЕЗА"
        onKeyDown={handleKeyDown}
        className="w-full max-w-[560px] bg-[var(--surface)] border border-[var(--line-2)] rounded-xl overflow-hidden"
        style={{ boxShadow: 'var(--shadow-pop)' }}
      >
        <div className="px-3.5 py-2.5 border-b border-[var(--line)] flex items-center gap-2.5">
          <Search className="w-4 h-4 text-[var(--text-3)] shrink-0" aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Поиск проектов, заявок, расчётов, оборудования ВЕЗА…"
            aria-label="Поиск по кабинету"
            className="flex-1 min-w-0 bg-transparent text-sm text-[var(--text)] placeholder:text-[var(--text-3)] focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть поиск"
            className="p-1 text-[var(--text-3)] hover:text-[var(--text)] rounded cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div className="max-h-[360px] overflow-y-auto p-1.5">
          {hits.length === 0 ? (
            <p className="py-8 text-center text-xs text-[var(--text-3)]">
              По запросу «{query}» ничего не найдено.
            </p>
          ) : (
            <ul className="space-y-0.5">
              {hits.map((hit, idx) => {
                const active = idx === selectedIndex;
                return (
                  <li
                    key={hit.id}
                    className={`flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg transition-colors ${
                      active ? 'bg-[var(--sel)]' : 'hover:bg-[var(--hover)]'
                    }`}
                  >
                    <button
                      type="button"
                      onMouseEnter={() => setSelectedIndex(idx)}
                      onClick={(e) => {
                        onSelectHit(hit, e.shiftKey || e.ctrlKey || e.metaKey);
                        onClose();
                      }}
                      className="flex-1 min-w-0 text-left flex items-center gap-2.5 cursor-pointer"
                    >
                      <span className="px-1.5 py-0.5 text-[10px] font-medium text-[var(--text-2)] bg-[var(--side)] border border-[var(--line)] rounded shrink-0">
                        {KIND_LABELS[hit.kind]}
                      </span>
                      <div className="min-w-0">
                        <p className="text-xs font-medium text-[var(--text)] truncate">
                          {hit.title}
                        </p>
                        <p className="text-[11px] text-[var(--text-3)] truncate">
                          {hit.subtitle}
                        </p>
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="px-3.5 py-2 bg-[var(--side)] border-t border-[var(--line)] flex items-center justify-between text-[11px] text-[var(--text-3)]">
          <span>Enter — открыть · Shift+Enter или Shift+клик — рядом</span>
          <span>Esc — закрыть</span>
        </div>
      </div>
    </div>
  );
};

/* ──────────────────────────────────────────────────────────────────────────
 * 3. QuickMessagesDrawer — Slide-over messages panel (💬 button per §1 & 1.10)
 * ────────────────────────────────────────────────────────────────────────── */

interface QuickMessagesDrawerProps {
  open: boolean;
  threads: ChatThread[];
  projects: HvacProject[];
  currentProjectId: string | null;
  onClose: () => void;
  onOpenThread: (threadId: string, beside: boolean) => void;
  onOpenAllMessages: (beside: boolean) => void;
}

export const QuickMessagesDrawer: React.FC<QuickMessagesDrawerProps> = ({
  open,
  threads,
  projects,
  currentProjectId,
  onClose,
  onOpenThread,
  onOpenAllMessages,
}) => {
  const [onlyCurrent, setOnlyCurrent] = useState(Boolean(currentProjectId));

  useEffect(() => {
    setOnlyCurrent(Boolean(currentProjectId));
  }, [currentProjectId, open]);

  if (!open) return null;

  const projectMap = new Map(projects.map((p) => [p.id, p]));
  const visibleThreads =
    onlyCurrent && currentProjectId
      ? threads.filter((t) => t.projectId === currentProjectId)
      : threads;

  return (
    <div
      role="dialog"
      aria-label="Быстрый просмотр сообщений ВЕЗА"
      className="fixed top-[52px] right-0 bottom-0 w-[380px] max-w-[100vw] bg-[var(--surface)] border-l border-[var(--line-2)] z-40 flex flex-col"
      style={{ boxShadow: 'var(--shadow-pop)' }}
    >
      <div className="px-4 py-3 border-b border-[var(--line)] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <MessageSquare className="w-4 h-4 text-[var(--accent)] shrink-0" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-[var(--text)] truncate">
            Сообщения ВЕЗА
          </h2>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть панель сообщений"
            className="p-1 text-[var(--text-3)] hover:text-[var(--text)] rounded cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      {currentProjectId && (
        <div className="px-4 py-2 border-b border-[var(--line)] bg-[var(--side)] flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setOnlyCurrent(true)}
            className={`px-2.5 py-1 text-[11px] font-medium rounded-md cursor-pointer ${
              onlyCurrent
                ? 'bg-[var(--surface)] text-[var(--text)] border border-[var(--line-2)]'
                : 'text-[var(--text-2)] hover:text-[var(--text)]'
            }`}
          >
            Текущий проект
          </button>
          <button
            type="button"
            onClick={() => setOnlyCurrent(false)}
            className={`px-2.5 py-1 text-[11px] font-medium rounded-md cursor-pointer ${
              !onlyCurrent
                ? 'bg-[var(--surface)] text-[var(--text)] border border-[var(--line-2)]'
                : 'text-[var(--text-2)] hover:text-[var(--text)]'
            }`}
          >
            Все ({threads.length})
          </button>
        </div>
      )}

      <div className="flex-1 overflow-y-auto divide-y divide-[var(--line)]">
        {visibleThreads.length === 0 ? (
          <div className="p-6 text-center text-xs text-[var(--text-3)]">
            По выбранному проекту пока нет переписок с инженером ВЕЗА.
          </div>
        ) : (
          visibleThreads.map((t) => {
            const proj = projectMap.get(t.projectId);
            const last = t.messages[t.messages.length - 1];
            return (
              <div
                key={t.id}
                className="p-3.5 hover:bg-[var(--hover)] transition-colors space-y-1.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenThread(t.id, false);
                    }}
                    className="text-left min-w-0 flex-1 cursor-pointer"
                  >
                    <p className="text-xs font-semibold text-[var(--text)] truncate">
                      {t.subject}
                    </p>
                    <p className="text-[11px] text-[var(--text-3)] truncate">
                      {proj?.shortName || proj?.name || 'Проект'} · {t.vezaSpecialist}
                    </p>
                  </button>
                  {t.unreadCount > 0 && (
                    <span className="px-1.5 py-0.5 rounded bg-[var(--accent)] text-[var(--accent-on)] font-mono-tech text-[10px] font-semibold shrink-0">
                      {t.unreadCount}
                    </span>
                  )}
                </div>

                {last && (
                  <p className="text-xs text-[var(--text-2)] line-clamp-2">
                    <span className="font-medium text-[var(--text)]">{last.authorName}:</span>{' '}
                    {last.text}
                  </p>
                )}

                <div className="flex items-center justify-between pt-0.5 text-[11px]">
                  <span className="text-[var(--text-3)] font-mono-tech">
                    {last ? formatRelativeTimeRu(last.timestamp) : ''}
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenThread(t.id, false);
                      }}
                      className="font-medium text-[var(--accent-text)] hover:underline cursor-pointer"
                    >
                      Открыть
                    </button>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      <div className="p-3 border-t border-[var(--line)] bg-[var(--side)]">
        <button
          type="button"
          onClick={() => {
            onClose();
            onOpenAllMessages(false);
          }}
          className="w-full py-2 text-xs font-semibold text-[var(--text)] bg-[var(--surface)] hover:bg-[var(--hover)] border border-[var(--line-2)] rounded-lg cursor-pointer"
        >
          Открыть в рабочей панели
        </button>
      </div>
    </div>
  );
};

/* ──────────────────────────────────────────────────────────────────────────
 * 4. QuickContextPopover — ✦ contextual quick actions (placeholder before Stage 3)
 * ────────────────────────────────────────────────────────────────────────── */

interface QuickContextPopoverProps {
  open: boolean;
  currentProject: HvacProject | null;
  activeSectionLabel: string;
  canWrite: boolean;
  onClose: () => void;
  onCreateDraft: () => void;
  onOpenSection: (section: WorkspaceSection, beside: boolean) => void;
}

export const QuickContextPopover: React.FC<QuickContextPopoverProps> = ({
  open,
  currentProject,
  activeSectionLabel,
  canWrite,
  onClose,
  onCreateDraft,
  onOpenSection,
}) => {
  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-label="Быстрые действия и контекст"
      className="absolute right-0 top-[calc(100%+6px)] w-80 max-w-[calc(100vw-20px)] bg-[var(--surface)] border border-[var(--line-2)] rounded-xl p-3.5 space-y-3 z-50"
      style={{ boxShadow: 'var(--shadow-pop)' }}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text)]">
          <Sparkles className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />
          <span>Помощник ВЕЗА · контекст</span>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Закрыть панель быстрых действий"
          className="p-1 text-[var(--text-3)] hover:text-[var(--text)] rounded cursor-pointer"
        >
          <X className="w-3.5 h-3.5" aria-hidden="true" />
        </button>
      </div>

      <div className="p-2.5 bg-[var(--side)] border border-[var(--line)] rounded-lg text-[11px] text-[var(--text-2)] space-y-0.5">
        <p>
          Проект:{' '}
          <strong className="text-[var(--text)]">
            {currentProject ? currentProject.shortName || currentProject.name : 'Без проекта'}
          </strong>
        </p>
        <p>
          Активная вкладка: <strong className="text-[var(--text)]">{activeSectionLabel}</strong>
        </p>
      </div>

      <div className="space-y-1">
        {canWrite && (
          <button
            type="button"
            onClick={() => {
              onClose();
              onCreateDraft();
            }}
            className="w-full px-2.5 py-2 text-left text-xs font-medium text-[var(--text)] hover:bg-[var(--hover)] rounded-lg flex items-center gap-2 cursor-pointer"
          >
            <FilePenLine className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />
            <span>Создать черновик заявки в текущем проекте</span>
          </button>
        )}
        <button
          type="button"
          onClick={() => {
            onClose();
            onOpenSection('calculations', false);
          }}
          className="w-full px-2.5 py-2 text-left text-xs font-medium text-[var(--text)] hover:bg-[var(--hover)] rounded-lg flex items-center gap-2 cursor-pointer"
        >
          <Calculator className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />
          <span>Открыть расчёты ОВиК</span>
        </button>
        <button
          type="button"
          onClick={() => {
            onClose();
            onOpenSection('selection', false);
          }}
          className="w-full px-2.5 py-2 text-left text-xs font-medium text-[var(--text)] hover:bg-[var(--hover)] rounded-lg flex items-center gap-2 cursor-pointer"
        >
          <SlidersHorizontal className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />
          <span>Открыть подбор оборудования</span>
        </button>
        <button
          type="button"
          onClick={() => {
            onClose();
            onOpenSection('communication', true);
          }}
          className="w-full px-2.5 py-2 text-left text-xs font-medium text-[var(--text)] hover:bg-[var(--hover)] rounded-lg flex items-center gap-2 cursor-pointer"
        >
          <FolderKanban className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />
          <span>Задать вопрос инженеру ВЕЗА</span>
        </button>
      </div>

      <p className="text-[11px] text-[var(--text-3)] pt-2 border-t border-[var(--line)] leading-relaxed">
        Локальная инженерная модель помощника на сервере ВЕЗА подключается на Этапе 3.
      </p>
    </div>
  );
};
