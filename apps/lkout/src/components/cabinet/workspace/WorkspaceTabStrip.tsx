import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleDashed,
  Columns2,
  PanelLeft,
  PanelRight,
  X,
} from 'lucide-react';
import type { WorkspaceTab } from '../../../utils/workspaceTabs';
import {
  paneOfTab,
  resolveDropZone,
  type PaneId,
  type WorkspaceLayout,
} from '../../../utils/workspaceLayout';
import { ContextMenu, type ContextMenuItem } from './ContextMenu';

type IconType = React.ComponentType<{ className?: string; 'aria-hidden'?: boolean | 'true' | 'false' }>;

export interface TabDescriptor {
  label: string;
  Icon: IconType;
  tooltip: string;
  scoped: boolean;
  projectName: string | null;
  projectColor: string | null;
  showProjectHint: boolean;
  isForeign: boolean;
}

interface WorkspaceTabStripProps {
  layout: WorkspaceLayout;
  narrow: boolean;
  describe: (tab: WorkspaceTab) => TabDescriptor;
  workspaceRef: React.RefObject<HTMLDivElement | null>;
  onActivate: (tabId: string) => void;
  onClose: (tabId: string) => void;
  onPlace: (tabId: string, pane: PaneId) => void;
  onToggleSplit: () => void;
  onDropZoneChange: (zone: PaneId | null) => void;
}

const DRAG_THRESHOLD_PX = 5;
const SCROLL_STEP_PX = 180;

/** Значок «этот раздел виден слева / справа». */
const PaneGlyph: React.FC<{ pane: PaneId; focused: boolean }> = ({ pane, focused }) => {
  const Glyph = pane === 'primary' ? PanelLeft : PanelRight;
  return (
    <Glyph
      className={`w-3 h-3 shrink-0 ${focused ? 'text-[var(--accent)]' : 'text-[var(--text-3)]'}`}
      aria-hidden="true"
    />
  );
};

export const WorkspaceTabStrip: React.FC<WorkspaceTabStripProps> = ({
  layout,
  narrow,
  describe,
  workspaceRef,
  onActivate,
  onClose,
  onPlace,
  onToggleSplit,
  onDropZoneChange,
}) => {
  const [menu, setMenu] = useState<{ x: number; y: number; tabId: string } | null>(null);
  const [drag, setDrag] = useState<{ tabId: string; label: string } | null>(null);
  const [overflowOpen, setOverflowOpen] = useState(false);
  const [overflowPos, setOverflowPos] = useState<{ top: number; right: number } | null>(null);
  const [scrollState, setScrollState] = useState({
    canScrollLeft: false,
    canScrollRight: false,
    isOverflowing: false,
  });

  const tabListRef = useRef<HTMLDivElement | null>(null);
  const overflowBtnRef = useRef<HTMLButtonElement | null>(null);
  const overflowMenuRef = useRef<HTMLDivElement | null>(null);
  const ghostRef = useRef<HTMLDivElement | null>(null);
  const session = useRef<{
    tabId: string;
    pointerId: number;
    startX: number;
    startY: number;
    active: boolean;
    zone: PaneId | null;
  } | null>(null);
  const suppressClick = useRef(false);

  const focusedPane: PaneId = layout.splitOpen ? layout.focus : 'primary';
  const focusedTabId =
    layout.tabs.find((t) => paneOfTab(layout, t.id) === focusedPane)?.id ?? null;

  const updateScrollState = useCallback(() => {
    const el = tabListRef.current;
    if (!el) return;
    const maxScroll = el.scrollWidth - el.clientWidth;
    const isOverflowing = maxScroll > 2;
    const canScrollLeft = el.scrollLeft > 2;
    const canScrollRight = el.scrollLeft < maxScroll - 2;
    setScrollState((prev) =>
      prev.canScrollLeft === canScrollLeft &&
      prev.canScrollRight === canScrollRight &&
      prev.isOverflowing === isOverflowing
        ? prev
        : { canScrollLeft, canScrollRight, isOverflowing },
    );
  }, []);

  // Track horizontal overflow via ResizeObserver + scroll listener
  useEffect(() => {
    const el = tabListRef.current;
    if (!el) return;
    updateScrollState();
    const onScroll = () => updateScrollState();
    el.addEventListener('scroll', onScroll, { passive: true });
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => updateScrollState());
      ro.observe(el);
    }
    window.addEventListener('resize', updateScrollState);
    return () => {
      el.removeEventListener('scroll', onScroll);
      ro?.disconnect();
      window.removeEventListener('resize', updateScrollState);
    };
  }, [updateScrollState]);

  // Re-evaluate overflow whenever tabs count or split state changes
  useEffect(() => {
    const raf = window.requestAnimationFrame(() => updateScrollState());
    return () => window.cancelAnimationFrame(raf);
  }, [layout.tabs.length, layout.splitOpen, updateScrollState]);

  // Close overflow menu if strip is no longer overflowing
  useEffect(() => {
    if (!scrollState.isOverflowing && overflowOpen) {
      setOverflowOpen(false);
    }
  }, [scrollState.isOverflowing, overflowOpen]);

  // Auto-scroll newly activated tab into view
  useEffect(() => {
    if (!focusedTabId) return;
    const container = tabListRef.current;
    if (!container) return;
    const safeId =
      typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
        ? CSS.escape(focusedTabId)
        : focusedTabId.replace(/"/g, '\\"');
    const tabBtn = container.querySelector<HTMLElement>(`[data-tab-id="${safeId}"]`);
    const target = tabBtn?.parentElement ?? tabBtn;
    target?.scrollIntoView({ behavior: 'smooth', inline: 'nearest', block: 'nearest' });
  }, [focusedTabId, layout.tabs.length]);

  // Close overflow dropdown on outside click or Escape
  useEffect(() => {
    if (!overflowOpen) return;
    const onPointerDownDoc = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (
        overflowMenuRef.current?.contains(target) ||
        overflowBtnRef.current?.contains(target)
      ) {
        return;
      }
      setOverflowOpen(false);
    };
    const onKeyDownDoc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOverflowOpen(false);
    };
    const onResize = () => setOverflowOpen(false);
    document.addEventListener('mousedown', onPointerDownDoc);
    document.addEventListener('keydown', onKeyDownDoc);
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('mousedown', onPointerDownDoc);
      document.removeEventListener('keydown', onKeyDownDoc);
      window.removeEventListener('resize', onResize);
    };
  }, [overflowOpen]);

  const handleTabListWheel = useCallback((e: React.WheelEvent<HTMLDivElement>) => {
    const el = tabListRef.current;
    if (!el) return;
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && el.scrollWidth > el.clientWidth) {
      el.scrollLeft += e.deltaY;
    }
  }, []);

  const scrollTabsBy = useCallback((delta: number) => {
    const el = tabListRef.current;
    if (!el) return;
    el.scrollBy({ left: delta, behavior: 'smooth' });
  }, []);

  const toggleOverflowMenu = useCallback(() => {
    setOverflowOpen((prev) => {
      const next = !prev;
      if (next && overflowBtnRef.current) {
        const rect = overflowBtnRef.current.getBoundingClientRect();
        setOverflowPos({
          top: rect.bottom + 6,
          right: Math.max(8, window.innerWidth - rect.right),
        });
      }
      return next;
    });
  }, []);

  const zoneAt = useCallback(
    (x: number, y: number): PaneId | null => {
      const el = workspaceRef.current;
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return resolveDropZone(
        { left: r.left, top: r.top, width: r.width, height: r.height },
        x,
        y,
        { open: layout.splitOpen, ratio: layout.ratio },
      );
    },
    [workspaceRef, layout.splitOpen, layout.ratio],
  );

  const endDrag = (commit: boolean) => {
    const s = session.current;
    session.current = null;
    setDrag(null);
    onDropZoneChange(null);
    if (s?.active) {
      suppressClick.current = true;
      window.setTimeout(() => {
        suppressClick.current = false;
      }, 0);
      if (commit && s.zone) onPlace(s.tabId, s.zone);
    }
  };

  const onPointerDown = (e: React.PointerEvent<HTMLButtonElement>, tab: WorkspaceTab) => {
    if (narrow || e.button !== 0 || e.pointerType === 'touch') return;
    session.current = {
      tabId: tab.id,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      active: false,
      zone: null,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLButtonElement>, tab: WorkspaceTab) => {
    const s = session.current;
    if (!s || s.pointerId !== e.pointerId) return;
    if (!s.active) {
      if (Math.hypot(e.clientX - s.startX, e.clientY - s.startY) < DRAG_THRESHOLD_PX) return;
      s.active = true;
      setDrag({ tabId: tab.id, label: describe(tab).label });
    }
    const g = ghostRef.current;
    if (g) g.style.transform = `translate3d(${e.clientX + 12}px, ${e.clientY + 14}px, 0)`;
    const zone = zoneAt(e.clientX, e.clientY);
    if (zone !== s.zone) {
      s.zone = zone;
      onDropZoneChange(zone);
    }
  };

  const onPointerUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!session.current || session.current.pointerId !== e.pointerId) return;
    endDrag(true);
  };

  const openMenu = (e: React.MouseEvent, tabId: string) => {
    e.preventDefault();
    setOverflowOpen(false);
    setMenu({ x: e.clientX, y: e.clientY, tabId });
  };

  const menuItems = (tabId: string): ContextMenuItem[] => {
    const shown = paneOfTab(layout, tabId);
    const alone = layout.tabs.length <= 1;
    const items: ContextMenuItem[] = [];
    items.push({
      id: 'beside',
      label: shown === 'secondary' ? 'Показана справа' : 'Открыть рядом',
      hint: 'Shift+клик',
      icon: <PanelRight className="w-3.5 h-3.5" aria-hidden="true" />,
      disabled: shown === 'secondary' || (alone && shown === 'primary'),
      onSelect: () => onPlace(tabId, 'secondary'),
    });
    items.push({
      id: 'primary',
      label: shown === 'primary' ? 'Показана слева' : 'Открыть в основной панели',
      icon: <PanelLeft className="w-3.5 h-3.5" aria-hidden="true" />,
      disabled: shown === 'primary',
      onSelect: () => onPlace(tabId, 'primary'),
    });
    items.push({
      id: 'close',
      label: 'Закрыть вкладку',
      icon: <X className="w-3.5 h-3.5" aria-hidden="true" />,
      disabled: alone,
      separatorBefore: true,
      onSelect: () => onClose(tabId),
    });
    return items;
  };

  return (
    <div className="h-9 shrink-0 bg-[var(--side)] border-b border-[var(--line)] px-3 sm:px-4 flex items-center justify-between gap-1.5 overflow-hidden">
      <div className="flex items-center gap-1 flex-1 min-w-0">
        {scrollState.isOverflowing && (
          <button
            type="button"
            onClick={() => scrollTabsBy(-SCROLL_STEP_PX)}
            disabled={!scrollState.canScrollLeft}
            aria-label="Прокрутить вкладки влево"
            title="Прокрутить вкладки влево"
            className={`w-6 h-6 rounded inline-flex items-center justify-center shrink-0 flex-none transition-colors ${
              scrollState.canScrollLeft
                ? 'text-[var(--text-2)] hover:text-[var(--text)] hover:bg-[var(--hover)] cursor-pointer'
                : 'text-[var(--text-3)] opacity-35 cursor-default'
            }`}
          >
            <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        )}

        <div
          ref={tabListRef}
          role="tablist"
          aria-label="Открытые разделы"
          onWheel={handleTabListWheel}
          className="flex items-center gap-1 flex-1 min-w-0 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {layout.tabs.map((tab) => {
            const d = describe(tab);
            const pane = paneOfTab(layout, tab.id);
            const isFocused = pane !== null && pane === focusedPane;
            const isVisible = pane !== null;
            const isDragging = drag?.tabId === tab.id;
            const projectLine = d.scoped
              ? d.projectName ?? 'без проекта'
              : null;
            return (
              <div
                key={tab.id}
                title={d.tooltip}
                className={`group inline-flex items-center gap-1.5 h-7 pl-2.5 pr-1.5 rounded-md text-xs transition-colors shrink-0 flex-none border ${
                  isFocused
                    ? 'bg-[var(--surface)] text-[var(--text)] font-semibold border-[var(--line)]'
                    : isVisible
                      ? 'bg-[var(--hover)] text-[var(--text)] border-transparent'
                      : 'text-[var(--text-2)] hover:text-[var(--text)] hover:bg-[var(--hover)] border-transparent'
                } ${isDragging ? 'opacity-50' : ''}`}
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={isFocused}
                  data-tab-id={tab.id}
                  onPointerDown={(e) => onPointerDown(e, tab)}
                  onPointerMove={(e) => onPointerMove(e, tab)}
                  onPointerUp={onPointerUp}
                  onPointerCancel={() => endDrag(false)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape' && session.current?.active) {
                      e.preventDefault();
                      endDrag(false);
                    }
                  }}
                  onContextMenu={(e) => openMenu(e, tab.id)}
                  onClick={(e) => {
                    if (suppressClick.current) return;
                    if (e.shiftKey || e.ctrlKey || e.metaKey) {
                      onPlace(tab.id, 'secondary');
                      return;
                    }
                    onActivate(tab.id);
                  }}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer select-none touch-manipulation"
                >
                  {d.scoped &&
                    (d.projectName ? (
                      <span
                        className="w-1.5 h-1.5 rounded-[1.5px] rotate-45 shrink-0"
                        style={{ backgroundColor: d.projectColor ?? 'var(--accent)' }}
                        aria-hidden="true"
                      />
                    ) : (
                      <CircleDashed className="w-3 h-3 text-[var(--text-3)] shrink-0" aria-hidden="true" />
                    ))}
                  <d.Icon className="w-3.5 h-3.5 text-[var(--text-3)] shrink-0" aria-hidden="true" />
                  <span className="whitespace-nowrap max-w-[160px] truncate">{d.label}</span>
                  {d.showProjectHint && projectLine && (
                    <span
                      className={`text-[10px] font-normal max-w-[100px] truncate shrink-0 ${
                        d.isForeign ? 'text-[var(--amber-text)]' : 'text-[var(--text-3)]'
                      }`}
                    >
                      · {projectLine}
                    </span>
                  )}
                  {layout.splitOpen && pane && <PaneGlyph pane={pane} focused={isFocused} />}
                </button>
                {layout.tabs.length > 1 && (
                  <button
                    type="button"
                    onClick={() => onClose(tab.id)}
                    aria-label={`Закрыть вкладку ${d.label}`}
                    className="p-0.5 text-[var(--text-3)] hover:text-[var(--text)] rounded shrink-0 cursor-pointer"
                  >
                    <X className="w-3 h-3" aria-hidden="true" />
                  </button>
                )}
              </div>
            );
          })}
        </div>

        {scrollState.isOverflowing && (
          <button
            type="button"
            onClick={() => scrollTabsBy(SCROLL_STEP_PX)}
            disabled={!scrollState.canScrollRight}
            aria-label="Прокрутить вкладки вправо"
            title="Прокрутить вкладки вправо"
            className={`w-6 h-6 rounded inline-flex items-center justify-center shrink-0 flex-none transition-colors ${
              scrollState.canScrollRight
                ? 'text-[var(--text-2)] hover:text-[var(--text)] hover:bg-[var(--hover)] cursor-pointer'
                : 'text-[var(--text-3)] opacity-35 cursor-default'
            }`}
          >
            <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        )}
      </div>

      <div className="flex items-center gap-1.5 shrink-0 flex-none">
        {scrollState.isOverflowing && (
          <button
            ref={overflowBtnRef}
            type="button"
            onClick={toggleOverflowMenu}
            aria-expanded={overflowOpen}
            aria-haspopup="menu"
            aria-label={`Все открытые вкладки (${layout.tabs.length})`}
            title={`Все открытые вкладки (${layout.tabs.length})`}
            className={`inline-flex items-center gap-1 h-7 px-2 text-[11px] font-medium rounded border transition-colors whitespace-nowrap shrink-0 flex-none cursor-pointer ${
              overflowOpen
                ? 'bg-[var(--sel)] border-[var(--accent)] text-[var(--accent-text)] font-semibold'
                : 'bg-[var(--surface)] border-[var(--line)] text-[var(--text-2)] hover:text-[var(--text)] hover:bg-[var(--hover)]'
            }`}
          >
            <span className="font-mono-tech text-[11px] leading-none">{layout.tabs.length}</span>
            <ChevronDown className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          </button>
        )}

        {/* Единственный переключатель «две панели» */}
        <button
          type="button"
          onClick={onToggleSplit}
          aria-pressed={layout.splitOpen}
          title={
            layout.splitOpen
              ? 'Закрыть вторую панель (Ctrl+\\)'
              : 'Открыть два раздела рядом (Ctrl+\\). Или перетащите вкладку вправо'
          }
          className={`inline-flex items-center gap-1.5 h-7 px-2 text-[11px] font-medium rounded border transition-colors whitespace-nowrap shrink-0 flex-none cursor-pointer ${
            layout.splitOpen
              ? 'bg-[var(--sel)] border-[var(--accent)] text-[var(--accent-text)] font-semibold'
              : 'bg-[var(--surface)] border-[var(--line)] text-[var(--text-2)] hover:text-[var(--text)] hover:bg-[var(--hover)]'
          }`}
        >
          <Columns2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span className="hidden sm:inline">Две панели</span>
        </button>
      </div>

      {overflowOpen &&
        overflowPos &&
        createPortal(
          <div
            ref={overflowMenuRef}
            role="menu"
            aria-label="Список открытых вкладок"
            style={{
              position: 'fixed',
              top: overflowPos.top,
              right: overflowPos.right,
              boxShadow: 'var(--shadow-pop)',
            }}
            className="z-[75] w-72 max-w-[calc(100vw-16px)] max-h-[60vh] overflow-y-auto rounded-lg bg-[var(--surface)] border border-[var(--line)] py-1.5"
          >
            <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wide text-[var(--text-3)] flex items-center justify-between">
              <span>Открытые вкладки</span>
              <span className="font-mono-tech">{layout.tabs.length}</span>
            </div>
            <div className="mt-0.5 space-y-0.5 px-1">
              {layout.tabs.map((tab) => {
                const d = describe(tab);
                const pane = paneOfTab(layout, tab.id);
                const isFocused = pane !== null && pane === focusedPane;
                const isVisible = pane !== null;
                const projectLine = d.scoped
                  ? d.projectName ?? 'без проекта'
                  : null;
                return (
                  <div
                    key={tab.id}
                    className={`flex items-center gap-1 rounded-md px-1.5 py-1 text-xs transition-colors ${
                      isFocused
                        ? 'bg-[var(--accent-soft)] text-[var(--accent-text)] font-semibold'
                        : isVisible
                          ? 'bg-[var(--hover)] text-[var(--text)]'
                          : 'text-[var(--text-2)] hover:text-[var(--text)] hover:bg-[var(--hover)]'
                    }`}
                  >
                    <button
                      type="button"
                      role="menuitem"
                      onClick={(e) => {
                        setOverflowOpen(false);
                        if (e.shiftKey || e.ctrlKey || e.metaKey) {
                          onPlace(tab.id, 'secondary');
                          return;
                        }
                        onActivate(tab.id);
                      }}
                      className="flex-1 min-w-0 flex items-center gap-2 text-left cursor-pointer"
                    >
                      <span
                        className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                          isFocused
                            ? 'bg-[var(--accent)]'
                            : isVisible
                              ? 'bg-[var(--text-3)]'
                              : 'bg-transparent'
                        }`}
                        aria-hidden="true"
                      />
                      {d.scoped &&
                        (d.projectName ? (
                          <span
                            className="w-1.5 h-1.5 rounded-[1.5px] rotate-45 shrink-0"
                            style={{ backgroundColor: d.projectColor ?? 'var(--accent)' }}
                            aria-hidden="true"
                          />
                        ) : (
                          <CircleDashed
                            className="w-3 h-3 text-[var(--text-3)] shrink-0"
                            aria-hidden="true"
                          />
                        ))}
                      <d.Icon className="w-3.5 h-3.5 text-[var(--text-3)] shrink-0" aria-hidden="true" />
                      <span className="truncate flex-1">{d.label}</span>
                      {d.showProjectHint && projectLine && (
                        <span
                          className={`text-[10px] font-normal max-w-[90px] truncate shrink-0 ${
                            d.isForeign ? 'text-[var(--amber-text)]' : 'text-[var(--text-3)]'
                          }`}
                        >
                          · {projectLine}
                        </span>
                      )}
                      {layout.splitOpen && pane && <PaneGlyph pane={pane} focused={isFocused} />}
                    </button>
                    {layout.tabs.length > 1 && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onClose(tab.id);
                        }}
                        aria-label={`Закрыть вкладку ${d.label}`}
                        title="Закрыть вкладку"
                        className="p-1 text-[var(--text-3)] hover:text-[var(--text)] rounded shrink-0 cursor-pointer"
                      >
                        <X className="w-3 h-3" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>,
          document.body,
        )}

      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          label="Действия с вкладкой"
          items={menuItems(menu.tabId)}
          onClose={() => setMenu(null)}
        />
      )}

      {drag &&
        createPortal(
          <div
            ref={ghostRef}
            aria-hidden="true"
            className="ws-ghost fixed left-0 top-0 z-[80] pointer-events-none inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md text-xs font-semibold bg-[var(--surface)] text-[var(--text)] border border-[var(--accent)]"
            style={{ boxShadow: 'var(--shadow-pop)', transform: 'translate3d(-200px,-200px,0)' }}
          >
            <PanelRight className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />
            {drag.label}
          </div>,
          document.body,
        )}
    </div>
  );
};
