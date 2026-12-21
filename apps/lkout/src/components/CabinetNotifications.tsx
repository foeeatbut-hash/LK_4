import React, { useEffect, useId, useRef, useState } from 'react';
import {
  AlertCircle,
  Bell,
  Check,
  CheckCheck,
  CheckCircle2,
  EyeOff,
  FilePenLine,
  MessageSquare,
  Paperclip,
  Send,
  X,
} from 'lucide-react';
import {
  filterNotifications,
  isNotificationUnread,
  type CabinetNotificationItem,
  type NotificationCounts,
  type NotificationFilter,
  type NotificationTarget,
} from '../utils/notifications';

interface CabinetNotificationsProps {
  open: boolean;
  items: CabinetNotificationItem[];
  counts: NotificationCounts;
  readRevisions: Record<string, string>;
  dismissedRevisions: Record<string, string>;
  triggerRef?: React.RefObject<HTMLButtonElement | null>;
  onClose: () => void;
  onMarkRead: (item: CabinetNotificationItem) => void;
  onDismiss: (item: CabinetNotificationItem) => void;
  onMarkAllRead: () => void;
  onOpenTarget: (item: CabinetNotificationItem, mode: 'here' | 'beside') => void;
  onOpenAllRequests: () => void;
}

function DraftIcon({ item }: { item: CabinetNotificationItem }) {
  if (item.tone === 'amber' && item.statusLabel.startsWith('Нужны данные')) {
    return (
      <span className="w-8 h-8 rounded-lg bg-[var(--amber-soft)] border border-[var(--line)] text-[var(--amber-text)] flex items-center justify-center shrink-0">
        <AlertCircle className="w-4 h-4" aria-hidden="true" />
      </span>
    );
  }
  if (item.tone === 'sky') {
    return (
      <span className="w-8 h-8 rounded-lg bg-[var(--sky-soft)] border border-[var(--line)] text-[var(--sky-text)] flex items-center justify-center shrink-0">
        <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
      </span>
    );
  }
  if (item.tone === 'green') {
    return (
      <span className="w-8 h-8 rounded-lg bg-[var(--green-soft)] border border-[var(--line)] text-[var(--green-text)] flex items-center justify-center shrink-0">
        <Send className="w-4 h-4" aria-hidden="true" />
      </span>
    );
  }
  return (
    <span className="w-8 h-8 rounded-lg bg-[var(--side)] border border-[var(--line)] text-[var(--text-2)] flex items-center justify-center shrink-0">
      <FilePenLine className="w-4 h-4" aria-hidden="true" />
    </span>
  );
}

function toneDotClass(tone: CabinetNotificationItem['tone']): string {
  switch (tone) {
    case 'green':
      return 'bg-[var(--green)]';
    case 'amber':
      return 'bg-[var(--amber)]';
    case 'sky':
      return 'bg-[var(--sky)]';
    default:
      return 'bg-[var(--text-3)]';
  }
}

function toneTextClass(tone: CabinetNotificationItem['tone']): string {
  switch (tone) {
    case 'green':
      return 'text-[var(--green-text)]';
    case 'amber':
      return 'text-[var(--amber-text)]';
    case 'sky':
      return 'text-[var(--sky-text)]';
    default:
      return 'text-[var(--text-2)]';
  }
}

export const CabinetNotifications: React.FC<CabinetNotificationsProps> = ({
  open,
  items,
  counts,
  readRevisions,
  dismissedRevisions,
  triggerRef,
  onClose,
  onMarkRead,
  onDismiss,
  onMarkAllRead,
  onOpenTarget,
  onOpenAllRequests,
}) => {
  const [filter, setFilter] = useState<NotificationFilter>('all');
  const [onlyUnread, setOnlyUnread] = useState(false);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const titleId = useId();
  const panelId = useId();
  const wasOpenRef = useRef(false);

  // Move focus into dialog on open, restore to trigger button on close
  useEffect(() => {
    if (open) {
      wasOpenRef.current = true;
      requestAnimationFrame(() => {
        closeBtnRef.current?.focus();
      });
    } else if (wasOpenRef.current) {
      wasOpenRef.current = false;
      triggerRef?.current?.focus();
    }
  }, [open, triggerRef]);

  // Single Escape handler
  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  const visibleItems = filterNotifications(
    items,
    filter,
    onlyUnread,
    readRevisions,
    dismissedRevisions,
  );

  const tabs: { id: NotificationFilter; label: string; unread: number }[] = [
    { id: 'all', label: 'Все', unread: counts.totalUnread },
    { id: 'draft', label: 'Заявки', unread: counts.draftUnread },
    { id: 'message', label: 'Сообщения', unread: counts.messageUnread },
  ];

  const handleTabKeyDown = (e: React.KeyboardEvent, idx: number) => {
    let nextIdx = idx;
    if (e.key === 'ArrowRight') nextIdx = (idx + 1) % tabs.length;
    else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + tabs.length) % tabs.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = tabs.length - 1;
    else return;

    e.preventDefault();
    setFilter(tabs[nextIdx].id);
    tabRefs.current[nextIdx]?.focus();
  };

  return (
    <>
      {/* Screen-reader live region for unread notification count changes */}
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {counts.totalUnread > 0
          ? `Непрочитанных уведомлений: ${counts.totalUnread}`
          : 'Все уведомления прочитаны'}
      </div>

      {open && (
        <>
          <div
            className="fixed inset-0 z-40 bg-black/15 dark:bg-black/35"
            onClick={onClose}
            aria-hidden="true"
          />

          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            className="fixed top-[56px] right-3 max-sm:left-2 max-sm:right-2 max-sm:w-auto z-50 w-[430px] max-w-[calc(100vw-16px)] max-h-[calc(100dvh-72px)] bg-[var(--surface)] border border-[var(--line-2)] rounded-xl shadow-[var(--shadow-pop)] flex flex-col overflow-hidden text-[var(--text)]"
          >
            {/* Header */}
            <header className="px-4 py-3 border-b border-[var(--line)] flex items-center justify-between gap-3 bg-[var(--surface)]">
              <div className="flex items-center gap-2 min-w-0">
                <Bell className="w-4 h-4 text-[var(--accent-text)] shrink-0" aria-hidden="true" />
                <h2 id={titleId} className="text-sm font-semibold text-[var(--text)] truncate">
                  Уведомления
                </h2>
                {counts.totalUnread > 0 && (
                  <span className="text-xs font-medium text-[var(--accent-text)] tabular-nums whitespace-nowrap">
                    · {counts.totalUnread} новых
                  </span>
                )}
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {counts.totalUnread > 0 && (
                  <button
                    type="button"
                    onClick={onMarkAllRead}
                    className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-[var(--text-2)] hover:text-[var(--accent-text)] hover:bg-[var(--hover)] rounded-md transition-colors cursor-pointer whitespace-nowrap"
                    title="Отметить все уведомления прочитанными"
                  >
                    <CheckCheck className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Прочитать все</span>
                  </button>
                )}
                <button
                  ref={closeBtnRef}
                  type="button"
                  onClick={onClose}
                  aria-label="Закрыть уведомления"
                  className="p-1.5 text-[var(--text-2)] hover:text-[var(--text)] hover:bg-[var(--hover)] rounded-md transition-colors cursor-pointer"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
            </header>

            {/* Category filter tabs with keyboard arrow support */}
            <div className="px-4 pt-2 border-b border-[var(--line)] bg-[var(--side)]">
              <div
                role="tablist"
                aria-label="Фильтр уведомлений"
                className="flex items-center gap-4 -mb-px overflow-x-auto"
              >
                {tabs.map((tab, idx) => {
                  const active = filter === tab.id;
                  return (
                    <button
                      key={tab.id}
                      ref={(el) => {
                        tabRefs.current[idx] = el;
                      }}
                      id={`${panelId}-tab-${tab.id}`}
                      type="button"
                      role="tab"
                      tabIndex={active ? 0 : -1}
                      aria-selected={active}
                      aria-controls={panelId}
                      onClick={() => setFilter(tab.id)}
                      onKeyDown={(e) => handleTabKeyDown(e, idx)}
                      className={`pb-2 text-xs whitespace-nowrap border-b-2 cursor-pointer inline-flex items-center gap-1.5 transition-colors ${
                        active
                          ? 'border-[var(--accent)] text-[var(--text)] font-semibold'
                          : 'border-transparent text-[var(--text-2)] font-medium hover:text-[var(--text)]'
                      }`}
                    >
                      <span>{tab.label}</span>
                      {tab.unread > 0 && (
                        <span
                          className={`text-[11px] tabular-nums font-semibold ${
                            active ? 'text-[var(--accent-text)]' : 'text-[var(--text-3)]'
                          }`}
                        >
                          {tab.unread}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Quiet sub-toolbar */}
            <div className="px-4 py-2 border-b border-[var(--line)] flex items-center justify-between gap-2 text-xs text-[var(--text-2)] bg-[var(--surface)]">
              <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={onlyUnread}
                  onChange={(e) => setOnlyUnread(e.target.checked)}
                  className="accent-[var(--accent)] w-3.5 h-3.5 rounded cursor-pointer"
                />
                <span>Только непрочитанные</span>
              </label>
              <span className="tabular-nums text-[11px] text-[var(--text-3)]">
                Показано: {visibleItems.length}
              </span>
            </div>

            {/* Feed Tabpanel */}
            <div
              id={panelId}
              role="tabpanel"
              aria-labelledby={`${panelId}-tab-${filter}`}
              className="flex-1 overflow-y-auto pane-scroll divide-y divide-[var(--line)]"
            >
              {visibleItems.length === 0 ? (
                <div className="py-12 px-6 text-center">
                  <div className="w-10 h-10 rounded-full bg-[var(--accent-soft)] text-[var(--accent-text)] flex items-center justify-center mx-auto mb-3">
                    <Check className="w-5 h-5" aria-hidden="true" />
                  </div>
                  <p className="text-sm font-semibold text-[var(--text)]">
                    {onlyUnread ? 'Все уведомления прочитаны' : 'Нет событий в этом разделе'}
                  </p>
                  <p className="text-xs text-[var(--text-2)] mt-1">
                    Изменения по заявкам и сообщения появляются здесь из журнала событий.
                  </p>
                  {onlyUnread && (
                    <button
                      type="button"
                      onClick={() => setOnlyUnread(false)}
                      className="mt-3 text-xs font-semibold text-[var(--accent-text)] hover:underline cursor-pointer"
                    >
                      Показать все уведомления
                    </button>
                  )}
                </div>
              ) : (
                visibleItems.map((item) => {
                  const unread = isNotificationUnread(item, readRevisions);
                  const isMessage = item.category === 'message';

                  return (
                    <article
                      key={item.baseKey}
                      className={`px-4 py-3.5 transition-colors ${
                        unread
                          ? 'bg-[var(--accent-soft)]/55 hover:bg-[var(--accent-soft)]/80'
                          : 'bg-[var(--surface)] hover:bg-[var(--hover)]'
                      }`}
                    >
                      <div className="flex items-start gap-3">
                        {/* Left Visual Anchor */}
                        {isMessage && item.author ? (
                          <span
                            className="w-8 h-8 rounded-full bg-[var(--accent)] text-[var(--accent-on)] text-xs font-semibold flex items-center justify-center shrink-0 tracking-tight"
                            title={`${item.author.name} · ${item.author.role}`}
                          >
                            {item.author.initials}
                          </span>
                        ) : (
                          <DraftIcon item={item} />
                        )}

                        {/* Body */}
                        <div className="min-w-0 flex-1">
                          {/* Status dot + explicit word label & timestamp */}
                          <div className="flex items-center justify-between gap-2 mb-0.5">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span
                                className={`w-1.5 h-1.5 rounded-full shrink-0 ${toneDotClass(item.tone)}`}
                                aria-hidden="true"
                              />
                              {item.code && (
                                <span className="font-mono-tech text-[11px] font-semibold text-[var(--text)] shrink-0">
                                  {item.code}
                                </span>
                              )}
                              <span
                                className={`text-[11px] font-medium truncate ${toneTextClass(item.tone)}`}
                              >
                                {item.statusLabel}
                              </span>
                            </div>
                            <time
                              dateTime={item.whenIso || undefined}
                              className="text-[11px] text-[var(--text-3)] whitespace-nowrap shrink-0 tabular-nums"
                            >
                              {item.when}
                            </time>
                          </div>

                          {/* Primary clickable body */}
                          <button
                            type="button"
                            onClick={(e) => onOpenTarget(item, e.shiftKey || e.ctrlKey || e.metaKey ? 'beside' : 'here')}
                            className="text-left w-full group cursor-pointer rounded"
                          >
                            <p className="text-[13px] font-semibold text-[var(--text)] group-hover:text-[var(--accent-text)] transition-colors leading-snug">
                              {item.title}
                              {isMessage && item.author && (
                                <span className="font-normal text-[var(--text-2)]">
                                  {' '}
                                  · {item.author.role}
                                </span>
                              )}
                            </p>
                            <p className="text-[11px] text-[var(--text-2)] mt-0.5 truncate">
                              {item.subtitle}
                            </p>
                            <p className="text-xs text-[var(--text-2)] mt-1.5 leading-relaxed line-clamp-2">
                              {item.detail}
                            </p>
                          </button>

                          {/* Explicit attachment flag or meta note */}
                          {item.metaNote && (
                            <div className="mt-1.5 flex items-center gap-1 text-[11px] text-[var(--text-2)]">
                              {item.hasAttachment && (
                                <Paperclip
                                  className="w-3 h-3 text-[var(--text-3)] shrink-0"
                                  aria-hidden="true"
                                />
                              )}
                              <span className="truncate">{item.metaNote}</span>
                            </div>
                          )}

                          {/* Action Row */}
                          <div className="mt-2.5 flex items-center justify-between gap-2">
                            <div className="flex items-center gap-3">
                              <button
                                type="button"
                                onClick={() => onOpenTarget(item, 'here')}
                                className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--accent-text)] hover:underline cursor-pointer whitespace-nowrap"
                              >
                                {isMessage ? (
                                  <>
                                    <MessageSquare className="w-3 h-3" aria-hidden="true" />
                                    <span>Перейти в чат</span>
                                  </>
                                ) : (
                                  <span>Открыть заявку</span>
                                )}
                              </button>
                            </div>

                            <div className="flex items-center gap-2 shrink-0">
                              {unread && (
                                <button
                                  type="button"
                                  onClick={() => onMarkRead(item)}
                                  className="text-[11px] font-medium text-[var(--text-3)] hover:text-[var(--accent-text)] cursor-pointer whitespace-nowrap"
                                  title="Отметить прочитанным"
                                >
                                  Прочитано
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => onDismiss(item)}
                                aria-label={`Скрыть уведомление: ${item.title}`}
                                title="Скрыть уведомление"
                                className="p-1 text-[var(--text-3)] hover:text-[var(--text)] hover:bg-[var(--hover)] rounded cursor-pointer"
                              >
                                <EyeOff className="w-3 h-3" aria-hidden="true" />
                              </button>
                            </div>
                          </div>
                        </div>
                      </div>
                    </article>
                  );
                })
              )}
            </div>

            {/* Footer */}
            <footer className="px-4 py-2.5 border-t border-[var(--line)] bg-[var(--side)] flex items-center justify-between gap-3 text-xs">
              <span className="text-[var(--text-2)] truncate">
                Прочитано синхронизируется по пользователю
              </span>
              <button
                type="button"
                onClick={onOpenAllRequests}
                className="font-semibold text-[var(--accent-text)] hover:underline whitespace-nowrap cursor-pointer shrink-0"
              >
                Все заявки
              </button>
            </footer>
          </section>
        </>
      )}
    </>
  );
};

export type { NotificationTarget };
