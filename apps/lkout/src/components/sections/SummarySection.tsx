import { isDesignerTurn, resolveCoreStatus, type ExtendedSelectionRequest } from './DesignerRequestFlow';
import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  Calculator,
  Calendar,
  CheckCircle2,
  Clock,
  FilePenLine,
  FolderKanban,
  MessageSquare,
  Plus,
  SlidersHorizontal,
  ThermometerSnowflake,
} from 'lucide-react';
import type {
  AuditEvent,
  ChatThread,
  HvacProject,
  SavedCalculation,
  SelectionRequest,
  UserProfile,
  WorkspaceSection,
} from '../../types/hvac';
import { isDraftRequest, scopeRequestsByProject } from '../../utils/requestScope';
import { formatRelativeTimeRu, formatShortDateRu, pluralRu } from '../../utils/timeFormat';

interface SummarySectionProps {
  currentUser: UserProfile;
  activeProject: HvacProject | null;
  projects: HvacProject[];
  requests: SelectionRequest[];
  calculations: SavedCalculation[];
  threads: ChatThread[];
  events: AuditEvent[];
  onOpenSection: (section: WorkspaceSection, options?: { beside?: boolean }) => void;
  onOpenRequest: (requestId: string, beside?: boolean) => void;
  onOpenThread: (threadId: string, beside?: boolean) => void;
  onCreateDraft: () => void;
}

export const SummarySection: React.FC<SummarySectionProps> = ({
  currentUser,
  activeProject,
  projects,
  requests,
  calculations,
  threads,
  events,
  onOpenSection,
  onOpenRequest,
  onOpenThread,
  onCreateDraft,
}) => {
  const [scope, setScope] = useState<'current' | 'all'>(
    activeProject ? 'current' : 'all',
  );

  const filterByProject = <T extends { projectId?: string }>(list: T[]): T[] => {
    if (scope === 'all' || !activeProject) return list;
    return list.filter((item) => item.projectId === activeProject.id);
  };

  const scopedRequests = useMemo(
    () => scopeRequestsByProject(requests, scope === 'all' ? null : activeProject?.id),
    [requests, scope, activeProject],
  );
  const scopedCalcs = useMemo(() => filterByProject(calculations), [calculations, scope, activeProject]);
  const scopedThreads = useMemo(() => filterByProject(threads), [threads, scope, activeProject]);
  const scopedEvents = useMemo(() => {
    if (scope === 'all' || !activeProject) return events;
    return events.filter((ev) => !ev.projectId || ev.projectId === activeProject.id);
  }, [events, scope, activeProject]);

  const projectById = useMemo(
    () => new Map(projects.map((p) => [p.id, p])),
    [projects],
  );

  // "Ход за вами" — items requiring action from the current user
  const myTurnItems = useMemo(() => {
    const out: {
      id: string;
      dotTone: 'amber' | 'sky' | 'green';
      title: string;
      detail: string;
      projectLabel?: string;
      actionLabel: string;
      onAction: () => void;
    }[] = [];

    for (const req of scopedRequests) {
      const proj = projectById.get(req.projectId);
      // Ход у проектировщика: черновик, вопрос инженера, готовый результат.
      const core = resolveCoreStatus(req as ExtendedSelectionRequest);
      const isMyTurn = isDesignerTurn(core);

      if (!isMyTurn) continue;
      out.push({
        id: `turn-req-${req.id}`,
        dotTone: core === 'published' ? 'sky' : 'amber',
        title: `${req.code} · ${req.title}`,
        detail:
          core === 'published'
            ? 'Результат готов — примите его или верните с замечаниями'
            : core === 'draft'
              ? `Черновик · ${req.items.length} поз. · можно отправить с неполными данными`
              : 'Инженер задал вопрос — ответьте в переписке',
        projectLabel: scope === 'all' ? proj?.shortName || proj?.name : undefined,
        actionLabel: core === 'draft' ? 'Дополнить' : core === 'published' ? 'Принять результат' : 'Ответить',
        onAction: () => onOpenRequest(req.id, false),
      });
    }

    for (const thread of scopedThreads) {
      const proj = projectById.get(thread.projectId);
      const hasUnread = thread.unreadCount > 0;
      const isTurn = thread.turn === 'designer';
      if (!hasUnread && !isTurn) continue;
      const last = thread.messages[thread.messages.length - 1];
      out.push({
        id: `turn-thr-${thread.id}`,
        dotTone: 'green',
        title: thread.subject,
        detail: last
          ? `${last.authorName}: ${last.text.slice(0, 96)}${last.text.length > 96 ? '…' : ''}`
          : 'Ожидает ответа',
        projectLabel: scope === 'all' ? proj?.shortName || proj?.name : undefined,
        actionLabel: 'Ответить',
        onAction: () => onOpenThread(thread.id, false),
      });
    }

    return out;
  }, [scopedRequests, scopedThreads, projectById, scope, onOpenRequest, onOpenThread]);

  const draftRequests = useMemo(
    () => scopedRequests.filter(isDraftRequest),
    [scopedRequests],
  );

  const staleCalcsCount = useMemo(
    () => scopedCalcs.filter((c) => c.stale).length,
    [scopedCalcs],
  );

  const unreadMessagesCount = useMemo(
    () => scopedThreads.reduce((s, t) => s + t.unreadCount, 0),
    [scopedThreads],
  );

  const requestStats = useMemo(() => {
    let published = 0;
    let inWork = 0;
    let drafts = 0;
    for (const req of scopedRequests) {
      const core = resolveCoreStatus(req as ExtendedSelectionRequest);
      if (core === 'draft') drafts += 1;
      else if (core === 'published') published += 1;
      else inWork += 1;
    }
    const total = scopedRequests.length;
    return {
      total,
      published,
      inWork,
      drafts,
      publishedPct: total > 0 ? Math.round((published / total) * 100) : 0,
      inWorkPct: total > 0 ? Math.round((inWork / total) * 100) : 0,
      draftsPct: total > 0 ? Math.round((drafts / total) * 100) : 0,
    };
  }, [scopedRequests]);

  // Готовность — доля заявок, по которым подбор ВЕЗА готов: опубликован, принят или
  // закрыт. Наличие проекта и отправка заявки её не поднимают. Заявок нет — считать нечего.
  const readiness = useMemo(() => {
    let done = 0;
    let myTurn = 0;
    for (const req of scopedRequests) {
      const core = resolveCoreStatus(req as ExtendedSelectionRequest);
      if (core === 'published' || core === 'approved' || core === 'closed') done += 1;
      else if (isDesignerTurn(core)) myTurn += 1;
    }
    const total = scopedRequests.length;
    const share = (n: number) => (total > 0 ? (n / total) * 100 : 0);
    return {
      hasProject: Boolean(activeProject) || projects.length > 0,
      total,
      done,
      pct: Math.round(share(done)),
      greenWidth: share(done),
      amberWidth: share(myTurn),
      pendingWidth: share(total - done - myTurn),
    };
  }, [activeProject, projects.length, scopedRequests]);

  const isCurrentScope = scope === 'current' && Boolean(activeProject);

  return (
    <div className="space-y-4">
      {/* Шапка раздела (DESIGN.md: 15px title, segmented scope switch, single primary CTA) */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[var(--line)]">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-[15px] leading-5 font-semibold text-[var(--text)] truncate">
              {isCurrentScope && activeProject
                ? `Сводка · ${activeProject.shortName || activeProject.name}`
                : 'Сводка по всем проектам'}
            </h2>
            {isCurrentScope && activeProject && (
              <span className="px-2 py-0.5 rounded-[4px] bg-[var(--side)] border border-[var(--line)] font-mono-tech text-[11px] font-semibold text-[var(--text-2)]">
                {activeProject.stage}
              </span>
            )}
          </div>
          <p className="text-xs text-[var(--text-2)] mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
            {isCurrentScope && activeProject ? (
              <>
                {activeProject.code && (
                  <span className="font-mono-tech">{activeProject.code}</span>
                )}
                {activeProject.code && <span aria-hidden="true">·</span>}
                <span>{activeProject.city}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono-tech tabular-nums">{activeProject.winterDesignTempC} °C</span>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums">выдача до {formatShortDateRu(activeProject.deadline)}</span>
              </>
            ) : (
              <span className="tabular-nums">
                Доступно проектов: {projects.length}
              </span>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {activeProject && (
            <div
              role="group"
              aria-label="Область сводки"
              className="inline-flex items-center p-0.5 rounded-[6px] border border-[var(--line-2)] bg-[var(--side)]"
            >
              <button
                type="button"
                aria-pressed={scope === 'current'}
                onClick={() => setScope('current')}
                className={`h-6 px-2.5 text-xs font-medium rounded-[4px] transition-colors cursor-pointer whitespace-nowrap ${
                  scope === 'current'
                    ? 'bg-[var(--surface)] text-[var(--text)]'
                    : 'text-[var(--text-2)] hover:text-[var(--text)]'
                }`}
              >
                Текущий проект
              </button>
              <button
                type="button"
                aria-pressed={scope === 'all'}
                onClick={() => setScope('all')}
                className={`h-6 px-2.5 text-xs font-medium rounded-[4px] transition-colors cursor-pointer whitespace-nowrap ${
                  scope === 'all'
                    ? 'bg-[var(--surface)] text-[var(--text)]'
                    : 'text-[var(--text-2)] hover:text-[var(--text)]'
                }`}
              >
                Все проекты
              </button>
            </div>
          )}

          {currentUser.role !== 'designer_viewer' && (
            <button
              type="button"
              onClick={onCreateDraft}
              className="inline-flex items-center gap-1.5 h-7 px-3 text-[13px] font-medium rounded-[6px] border border-[var(--accent)] bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-on)] transition-colors cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Новый черновик</span>
            </button>
          )}
        </div>
      </div>

      {/* 1. Готовность к выпуску + сегментированный прогресс-бар (Stitch 1_summary) */}
      <section
        aria-labelledby="summary-readiness-heading"
        className="rounded-[8px] border border-[var(--line)] bg-[var(--side)] p-4 flex flex-col gap-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <h3
              id="summary-readiness-heading"
              className="text-[13px] leading-5 font-semibold text-[var(--text)]"
            >
              {isCurrentScope && activeProject
                ? `Готовность к выпуску · ${activeProject.stage}`
                : 'Готовность по портфелю проектов'}
            </h3>
            {readiness.total > 0 && <span
              title="Доля заявок, по которым подбор ВЕЗА готов"
              className={`px-2 py-0.5 rounded-[4px] font-mono-tech text-[11px] font-semibold tabular-nums ${
                readiness.pct === 100
                  ? 'bg-[var(--green-soft)] text-[var(--green-text)]'
                  : 'bg-[var(--amber-soft)] text-[var(--amber-text)]'
              }`}
            >
              {readiness.pct}%
            </span>}
            <span className="hidden sm:inline text-xs text-[var(--text-2)]">
              {readiness.total > 0
                ? `Подбор готов по ${readiness.done} из ${readiness.total} ${pluralRu(readiness.total, 'заявки', 'заявок', 'заявок')} · `
                : 'Заявок ещё нет · '}
              {myTurnItems.length > 0
                ? `требуют решения: ${myTurnItems.length} ${pluralRu(myTurnItems.length, 'задача', 'задачи', 'задач')}`
                : 'открытых задач на вашей стороне нет'}
            </span>
          </div>

          <button
            type="button"
            onClick={() => onOpenSection('selection')}
            className="h-7 px-3 rounded-[6px] border border-[var(--line-2)] bg-[var(--surface)] hover:bg-[var(--hover)] text-[var(--text)] inline-flex items-center gap-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
          >
            <span>Подбор оборудования</span>
            <ArrowRight className="w-3.5 h-3.5 text-[var(--text-2)]" aria-hidden="true" />
          </button>
        </div>

        {/* Сегментированная шкала прогресса */}
        <div
          className="h-1.5 w-full rounded-full bg-[var(--line)] overflow-hidden flex gap-0.5"
          aria-hidden="true"
        >
          {readiness.greenWidth > 0 && (
            <div
              className="h-full bg-[var(--accent)]"
              style={{ width: `${readiness.greenWidth}%` }}
            />
          )}
          {readiness.amberWidth > 0 && (
            <div
              className="h-full bg-[var(--amber)]"
              style={{ width: `${readiness.amberWidth}%` }}
            />
          )}
          {readiness.pendingWidth > 0 && (
            <div
              className="h-full bg-[var(--sky)] opacity-35"
              style={{ width: `${readiness.pendingWidth}%` }}
            />
          )}
        </div>

        {/* 4 этапа рабочего процесса */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
          <button
            type="button"
            onClick={() => onOpenSection('projects')}
            className="rounded-[6px] border border-[var(--line)] bg-[var(--surface)] hover:bg-[var(--hover)] hover:border-[var(--line-2)] p-3 flex items-center justify-between gap-2 text-left transition-colors cursor-pointer"
          >
            <div className="min-w-0">
              <div className="text-[11px] font-semibold text-[var(--text-2)]">1 · Исходные данные</div>
              <div className="text-[13px] font-semibold text-[var(--text)] truncate mt-0.5">
                {isCurrentScope && activeProject
                  ? `СП 131 · ${activeProject.city}`
                  : `${projects.length} ${pluralRu(projects.length, 'объект', 'объекта', 'объектов')}`}
              </div>
            </div>
            <span className={`px-2 py-0.5 rounded-[4px] text-xs font-medium shrink-0 ${readiness.hasProject ? 'bg-[var(--green-soft)] text-[var(--green-text)]' : 'bg-[var(--sky-soft)] text-[var(--sky-text)]'}`}>
              {readiness.hasProject ? 'Готово' : 'Нет'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => onOpenSection('calculations')}
            className={`rounded-[6px] border bg-[var(--surface)] hover:bg-[var(--hover)] p-3 flex items-center justify-between gap-2 text-left transition-colors cursor-pointer ${
              staleCalcsCount > 0 ? 'border-[var(--amber)]' : 'border-[var(--line)] hover:border-[var(--line-2)]'
            }`}
          >
            <div className="min-w-0">
              <div
                className={`text-[11px] font-semibold ${
                  staleCalcsCount > 0 ? 'text-[var(--amber-text)]' : 'text-[var(--text-2)]'
                }`}
              >
                2 · Расчёты ОВиК
              </div>
              <div className="text-[13px] font-semibold text-[var(--text)] font-mono-tech tabular-nums truncate mt-0.5">
                {scopedCalcs.length} {pluralRu(scopedCalcs.length, 'расчёт', 'расчёта', 'расчётов')}
              </div>
            </div>
            <span
              className={`px-2 py-0.5 rounded-[4px] text-xs font-medium shrink-0 tabular-nums ${
                staleCalcsCount > 0
                  ? 'bg-[var(--amber-soft)] text-[var(--amber-text)]'
                  : scopedCalcs.length > 0
                    ? 'bg-[var(--green-soft)] text-[var(--green-text)]'
                    : 'bg-[var(--sky-soft)] text-[var(--sky-text)]'
              }`}
            >
              {staleCalcsCount > 0
                ? `Устарело: ${staleCalcsCount}`
                : scopedCalcs.length > 0
                  ? 'Актуально'
                  : 'Ожидание'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => onOpenSection('requests')}
            className={`rounded-[6px] border bg-[var(--surface)] hover:bg-[var(--hover)] p-3 flex items-center justify-between gap-2 text-left transition-colors cursor-pointer ${
              draftRequests.length > 0 ? 'border-[var(--amber)]' : 'border-[var(--line)] hover:border-[var(--line-2)]'
            }`}
          >
            <div className="min-w-0">
              <div
                className={`text-[11px] font-semibold ${
                  draftRequests.length > 0 ? 'text-[var(--amber-text)]' : 'text-[var(--text-2)]'
                }`}
              >
                3 · Заявки ВЕЗА
              </div>
              <div className="text-[13px] font-semibold text-[var(--text)] font-mono-tech tabular-nums truncate mt-0.5">
                {scopedRequests.length} всего · {draftRequests.length} черн.
              </div>
            </div>
            <span
              className={`px-2 py-0.5 rounded-[4px] text-xs font-medium shrink-0 ${
                draftRequests.length > 0
                  ? 'bg-[var(--amber-soft)] text-[var(--amber-text)]'
                  : scopedRequests.length > 0
                    ? 'bg-[var(--green-soft)] text-[var(--green-text)]'
                    : 'bg-[var(--sky-soft)] text-[var(--sky-text)]'
              }`}
            >
              {draftRequests.length > 0 ? 'В работе' : scopedRequests.length > 0 ? 'Отправлено' : 'Нет заявок'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => onOpenSection('communication')}
            className="rounded-[6px] border border-[var(--line)] bg-[var(--surface)] hover:bg-[var(--hover)] hover:border-[var(--line-2)] p-3 flex items-center justify-between gap-2 text-left transition-colors cursor-pointer"
          >
            <div className="min-w-0">
              <div className="text-[11px] font-semibold text-[var(--text-2)]">4 · Переписка и согласование</div>
              <div className="text-[13px] font-semibold text-[var(--text)] font-mono-tech tabular-nums truncate mt-0.5">
                {scopedThreads.length} {pluralRu(scopedThreads.length, 'тема', 'темы', 'тем')} · {unreadMessagesCount} {pluralRu(unreadMessagesCount, 'новое', 'новых', 'новых')}
              </div>
            </div>
            <span
              className={`px-2 py-0.5 rounded-[4px] text-xs font-medium shrink-0 ${
                unreadMessagesCount > 0
                  ? 'bg-[var(--amber-soft)] text-[var(--amber-text)]'
                  : 'bg-[var(--sky-soft)] text-[var(--sky-text)]'
              }`}
            >
              {unreadMessagesCount > 0 ? 'Ответить' : 'Спокойно'}
            </span>
          </button>
        </div>
      </section>

      {/* 2. Основная 12-колоночная сетка: 8 колонок действий и черновиков + 4 колонки телеметрии и ленты */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-start">
        {/* Левая колонка (8/12): Ход за вами + Черновики заявок */}
        <div className="lg:col-span-8 flex flex-col gap-3">
          {/* Карточка: Ход за вами */}
          <section
            aria-labelledby="summary-turn-heading"
            className="rounded-[8px] border border-[var(--line)] bg-[var(--surface)] p-4 flex flex-col gap-3"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className={`w-2 h-2 rounded-full shrink-0 ${
                    myTurnItems.length > 0 ? 'bg-[var(--amber)]' : 'bg-[var(--green)]'
                  }`}
                  aria-hidden="true"
                />
                <h3
                  id="summary-turn-heading"
                  className="text-[13px] leading-5 font-semibold text-[var(--text)]"
                >
                  Ход за вами
                </h3>
              </div>
              <span
                className={`px-2 py-0.5 rounded-[4px] font-mono-tech text-[11px] font-semibold tabular-nums ${
                  myTurnItems.length > 0
                    ? 'bg-[var(--amber-soft)] text-[var(--amber-text)]'
                    : 'bg-[var(--green-soft)] text-[var(--green-text)]'
                }`}
              >
                {myTurnItems.length}{' '}
                {pluralRu(myTurnItems.length, 'задача', 'задачи', 'задач')}
              </span>
            </div>

            {myTurnItems.length === 0 ? (
              <div className="rounded-[6px] border border-[var(--line)] bg-[var(--side)] px-3 py-3 flex items-center gap-2 text-xs text-[var(--text-2)]">
                <CheckCircle2 className="w-4 h-4 text-[var(--green)] shrink-0" aria-hidden="true" />
                <span>Ничего не ждёт вашего ответа.</span>
              </div>
            ) : (
              <ul className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                {myTurnItems.map((item) => (
                  <li
                    key={item.id}
                    className="rounded-[6px] border border-[var(--line)] bg-[var(--side)] p-3 flex flex-col justify-between gap-2.5 hover:border-[var(--line-2)] transition-colors"
                  >
                    <div className="flex flex-col gap-1 min-w-0">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                              item.dotTone === 'amber'
                                ? 'bg-[var(--amber)]'
                                : item.dotTone === 'sky'
                                  ? 'bg-[var(--sky)]'
                                  : 'bg-[var(--green)]'
                            }`}
                            aria-hidden="true"
                          />
                          <button
                            type="button"
                            onClick={item.onAction}
                            className="text-left text-[13px] leading-5 font-semibold text-[var(--text)] hover:text-[var(--accent-text)] truncate cursor-pointer"
                          >
                            {item.title}
                          </button>
                        </div>
                        {item.projectLabel && (
                          <span className="px-1.5 py-0.5 rounded-[4px] bg-[var(--surface)] border border-[var(--line)] text-[11px] font-medium text-[var(--text-2)] shrink-0 max-w-[120px] truncate">
                            {item.projectLabel}
                          </span>
                        )}
                      </div>
                      <p className="text-xs leading-4 text-[var(--text-2)] pl-3.5 line-clamp-2">
                        {item.detail}
                      </p>
                    </div>

                    <div className="flex items-center gap-2 pl-3.5">
                      <button
                        type="button"
                        onClick={item.onAction}
                        className={`h-7 px-2.5 text-xs font-medium rounded-[6px] border transition-colors cursor-pointer whitespace-nowrap ${
                          item.dotTone === 'sky'
                            ? 'border-[var(--accent)] bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-on)]'
                            : 'border-[var(--line-2)] bg-[var(--surface)] hover:bg-[var(--hover)] text-[var(--text)]'
                        }`}
                      >
                        {item.actionLabel}
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* Карточка: Черновики заявок */}
          <section
            aria-labelledby="summary-drafts-heading"
            className="rounded-[8px] border border-[var(--line)] bg-[var(--surface)] p-4 flex flex-col gap-3"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h3
                  id="summary-drafts-heading"
                  className="text-[13px] leading-5 font-semibold text-[var(--text)]"
                >
                  Черновики заявок
                </h3>
                <span className="font-mono-tech text-[11px] font-semibold text-[var(--text-2)] tabular-nums">
                  {draftRequests.length}{' '}
                  {pluralRu(draftRequests.length, 'черновик', 'черновика', 'черновиков')}
                </span>
              </div>
              <button
                type="button"
                onClick={() => onOpenSection('requests')}
                className="inline-flex items-center gap-1 text-xs font-medium text-[var(--accent-text)] hover:underline cursor-pointer tabular-nums"
              >
                <span>Все заявки ({scopedRequests.length})</span>
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>

            {draftRequests.length === 0 ? (
              <div className="rounded-[6px] border border-[var(--line)] bg-[var(--side)] px-3 py-3 text-xs text-[var(--text-2)]">
                Открытых черновиков нет.
              </div>
            ) : (
              <ul className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                {draftRequests.map((req) => (
                  <li
                    key={req.id}
                    className="rounded-[6px] border border-[var(--line)] bg-[var(--side)] p-3 flex items-center justify-between gap-2.5 hover:border-[var(--line-2)] transition-colors"
                  >
                    <button
                      type="button"
                      onClick={() => onOpenRequest(req.id, false)}
                      className="min-w-0 flex-1 text-left cursor-pointer"
                    >
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="px-1.5 py-0.5 rounded-[4px] bg-[var(--surface)] border border-[var(--line)] font-mono-tech text-[11px] font-semibold text-[var(--text-2)] whitespace-nowrap shrink-0">
                          {req.code}
                        </span>
                        <span className="text-[13px] leading-5 font-semibold text-[var(--text)] hover:text-[var(--accent-text)] truncate">
                          {req.title}
                        </span>
                      </div>
                      <p className="text-xs text-[var(--text-2)] mt-1 tabular-nums">
                        {req.items.length} поз. · обновлено {formatRelativeTimeRu(req.updatedAt)}
                      </p>
                    </button>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => onOpenRequest(req.id, true)}
                        className="h-7 px-2.5 rounded-[6px] border border-[var(--line-2)] bg-[var(--surface)] hover:bg-[var(--hover)] text-xs font-medium text-[var(--text-2)] hover:text-[var(--text)] whitespace-nowrap cursor-pointer transition-colors"
                      >
                        Рядом
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        {/* Правая колонка (4/12): Показатели объекта, Климат и Лента событий */}
        <div className="lg:col-span-4 flex flex-col gap-3">
          {/* Карточка: Показатели объекта */}
          <section
            aria-labelledby="summary-project-today-heading"
            className="rounded-[8px] border border-[var(--line)] bg-[var(--surface)] p-4 flex flex-col gap-3.5"
          >
            <div className="flex items-center justify-between gap-2">
              <h3
                id="summary-project-today-heading"
                className="text-[13px] leading-5 font-semibold text-[var(--text)]"
              >
                Показатели объекта
              </h3>
              <span className="font-mono-tech text-[11px] font-semibold text-[var(--text-2)] truncate max-w-[140px]">
                {isCurrentScope && activeProject
                  ? activeProject.shortName || activeProject.name
                  : `Все (${projects.length})`}
              </span>
            </div>

            {/* 2x2 KPI-плитки */}
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => onOpenSection('projects')}
                className="rounded-[6px] border border-[var(--line)] bg-[var(--side)] hover:bg-[var(--hover)] hover:border-[var(--line-2)] p-2.5 text-left transition-colors cursor-pointer"
              >
                <div className="flex items-center justify-between gap-1 text-[11px] font-semibold text-[var(--text-2)]">
                  <span>Проекты</span>
                  <FolderKanban className="w-3.5 h-3.5 text-[var(--text-3)] shrink-0" aria-hidden="true" />
                </div>
                <div className="font-mono-tech text-[15px] leading-5 font-semibold tabular-nums text-[var(--text)] mt-1">
                  {projects.length}
                </div>
                <div className="text-[11px] text-[var(--text-3)] mt-0.5">
                  {pluralRu(projects.length, 'активный', 'активных', 'активных')}
                </div>
              </button>

              <button
                type="button"
                onClick={() => onOpenSection('calculations')}
                className="rounded-[6px] border border-[var(--line)] bg-[var(--side)] hover:bg-[var(--hover)] hover:border-[var(--line-2)] p-2.5 text-left transition-colors cursor-pointer"
              >
                <div className="flex items-center justify-between gap-1 text-[11px] font-semibold text-[var(--text-2)]">
                  <span>Расчёты ОВиК</span>
                  <Calculator className="w-3.5 h-3.5 text-[var(--text-3)] shrink-0" aria-hidden="true" />
                </div>
                <div className="font-mono-tech text-[15px] leading-5 font-semibold tabular-nums text-[var(--text)] mt-1">
                  {scopedCalcs.length}
                </div>
                <div
                  className={`text-[11px] mt-0.5 tabular-nums ${
                    staleCalcsCount > 0 ? 'text-[var(--amber-text)] font-medium' : 'text-[var(--text-3)]'
                  }`}
                >
                  {staleCalcsCount > 0
                    ? `устарело: ${staleCalcsCount}`
                    : pluralRu(scopedCalcs.length, 'сохранённый', 'сохранённых', 'сохранённых')}
                </div>
              </button>

              <button
                type="button"
                onClick={() => onOpenSection('requests')}
                className="rounded-[6px] border border-[var(--line)] bg-[var(--side)] hover:bg-[var(--hover)] hover:border-[var(--line-2)] p-2.5 text-left transition-colors cursor-pointer"
              >
                <div className="flex items-center justify-between gap-1 text-[11px] font-semibold text-[var(--text-2)]">
                  <span>Заявки</span>
                  <FilePenLine className="w-3.5 h-3.5 text-[var(--text-3)] shrink-0" aria-hidden="true" />
                </div>
                <div className="font-mono-tech text-[15px] leading-5 font-semibold tabular-nums text-[var(--text)] mt-1">
                  {scopedRequests.length}
                </div>
                <div className="text-[11px] text-[var(--text-3)] mt-0.5 tabular-nums">
                  {draftRequests.length} черн.
                </div>
              </button>

              <button
                type="button"
                onClick={() => onOpenSection('communication')}
                className="rounded-[6px] border border-[var(--line)] bg-[var(--side)] hover:bg-[var(--hover)] hover:border-[var(--line-2)] p-2.5 text-left transition-colors cursor-pointer"
              >
                <div className="flex items-center justify-between gap-1 text-[11px] font-semibold text-[var(--text-2)]">
                  <span>Сообщения</span>
                  <MessageSquare className="w-3.5 h-3.5 text-[var(--text-3)] shrink-0" aria-hidden="true" />
                </div>
                <div className="font-mono-tech text-[15px] leading-5 font-semibold tabular-nums text-[var(--text)] mt-1">
                  {scopedThreads.length}
                </div>
                <div
                  className={`text-[11px] mt-0.5 tabular-nums ${
                    unreadMessagesCount > 0 ? 'text-[var(--amber-text)] font-medium' : 'text-[var(--text-3)]'
                  }`}
                >
                  {unreadMessagesCount} новых
                </div>
              </button>
            </div>

            {/* Пропорциональная полоса статусов заявок */}
            {requestStats.total > 0 && (
              <div className="flex flex-col gap-2 pt-2.5 border-t border-[var(--line)]">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-[var(--text-2)] tabular-nums">
                    Статус заявок ({requestStats.total})
                  </span>
                  <button
                    type="button"
                    onClick={() => onOpenSection('requests')}
                    className="font-medium text-[var(--accent-text)] hover:underline cursor-pointer"
                  >
                    Реестр →
                  </button>
                </div>
                <div
                  className="h-2 w-full rounded-full overflow-hidden flex gap-0.5 bg-[var(--line)]"
                  aria-hidden="true"
                >
                  {requestStats.publishedPct > 0 && (
                    <div
                      className="h-full bg-[var(--accent)]"
                      style={{ width: `${requestStats.publishedPct}%` }}
                    />
                  )}
                  {requestStats.inWorkPct > 0 && (
                    <div
                      className="h-full bg-[var(--sky)]"
                      style={{ width: `${requestStats.inWorkPct}%` }}
                    />
                  )}
                  {requestStats.draftsPct > 0 && (
                    <div
                      className="h-full bg-[var(--amber)]"
                      style={{ width: `${requestStats.draftsPct}%` }}
                    />
                  )}
                </div>
                <div className="flex items-center justify-between text-[11px] font-semibold text-[var(--text-2)] tabular-nums">
                  <span>{requestStats.published} готово</span>
                  <span>{requestStats.inWork} в работе</span>
                  <span>{requestStats.drafts} черн.</span>
                </div>
              </div>
            )}

            {/* Быстрые переходы */}
            <div className="grid grid-cols-2 gap-2 pt-2.5 border-t border-[var(--line)]">
              <button
                type="button"
                onClick={() => onOpenSection('calculations')}
                className="h-7 px-2.5 rounded-[6px] border border-[var(--line-2)] bg-[var(--side)] hover:bg-[var(--hover)] text-xs font-medium text-[var(--text)] inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
              >
                <Calculator className="w-3.5 h-3.5 text-[var(--text-2)]" aria-hidden="true" />
                <span>Расчёты</span>
              </button>
              <button
                type="button"
                onClick={() => onOpenSection('selection')}
                className="h-7 px-2.5 rounded-[6px] border border-[var(--line-2)] bg-[var(--side)] hover:bg-[var(--hover)] text-xs font-medium text-[var(--text)] inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
              >
                <SlidersHorizontal className="w-3.5 h-3.5 text-[var(--text-2)]" aria-hidden="true" />
                <span>Подбор ВЕЗА</span>
              </button>
            </div>
          </section>

          {/* Карточка: Климат и сроки (для активного проекта) */}
          {activeProject && (
            <section className="rounded-[8px] border border-[var(--line)] bg-[var(--surface)] p-4 flex flex-col gap-2.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-[13px] leading-5 font-semibold text-[var(--text)]">
                  Климат и расчёты
                </h3>
                <span
                  className={`px-2 py-0.5 rounded-[4px] text-xs font-medium ${
                    staleCalcsCount > 0
                      ? 'bg-[var(--amber-soft)] text-[var(--amber-text)]'
                      : 'bg-[var(--green-soft)] text-[var(--green-text)]'
                  }`}
                >
                  {staleCalcsCount > 0 ? `Устарело: ${staleCalcsCount}` : 'Актуально'}
                </span>
              </div>
              <div className="text-xs leading-4 text-[var(--text-2)] space-y-1">
                <p className="flex items-center gap-1.5">
                  <ThermometerSnowflake className="w-3.5 h-3.5 text-[var(--text-3)] shrink-0" aria-hidden="true" />
                  <span>
                    СП 131 · {activeProject.city} (
                    <span className="font-mono-tech tabular-nums">{activeProject.winterDesignTempC} °C</span>)
                  </span>
                </p>
                <p className="flex items-center gap-1.5">
                  <Calendar className="w-3.5 h-3.5 text-[var(--text-3)] shrink-0" aria-hidden="true" />
                  <span className="tabular-nums">
                    Выдача проекта: {formatShortDateRu(activeProject.deadline)}
                  </span>
                </p>
              </div>
            </section>
          )}

          {/* Карточка: Лента событий */}
          <section
            aria-labelledby="summary-events-heading"
            className="rounded-[8px] border border-[var(--line)] bg-[var(--surface)] p-4 flex flex-col gap-2.5"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h3
                  id="summary-events-heading"
                  className="text-[13px] leading-5 font-semibold text-[var(--text)]"
                >
                  Лента событий
                </h3>
                <span className="font-mono-tech text-[11px] font-semibold text-[var(--text-3)] tabular-nums">
                  {scopedEvents.length}
                </span>
              </div>
              <button
                type="button"
                onClick={() => onOpenSection('communication')}
                className="text-xs font-medium text-[var(--accent-text)] hover:underline cursor-pointer"
              >
                Чат →
              </button>
            </div>

            {scopedEvents.length === 0 ? (
              <p className="text-xs text-[var(--text-2)] py-2 border-t border-[var(--line)]">
                Событий по выбранному фильтру пока нет.
              </p>
            ) : (
              <ul className="divide-y divide-[var(--line)] border-t border-[var(--line)]">
                {scopedEvents.slice(0, 8).map((ev) => {
                  const proj = ev.projectId ? projectById.get(ev.projectId) : undefined;
                  return (
                    <li
                      key={ev.id}
                      className="py-2 flex items-start justify-between gap-2.5 text-xs"
                    >
                      <div className="min-w-0 flex-1 leading-4">
                        <span className="font-medium text-[var(--text)]">{ev.actorName}</span>
                        <span className="text-[var(--text-2)]"> — {ev.summary}</span>
                        {scope === 'all' && proj && (
                          <span className="text-[var(--text-3)]"> · {proj.shortName || proj.name}</span>
                        )}
                      </div>
                      <time
                        dateTime={ev.at}
                        className="inline-flex items-center gap-1 font-mono-tech text-[11px] text-[var(--text-3)] whitespace-nowrap shrink-0 tabular-nums"
                      >
                        <Clock className="w-3 h-3" aria-hidden="true" />
                        {formatRelativeTimeRu(ev.at)}
                      </time>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};
