import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeftRight, PanelRightClose, PanelRightOpen, X } from 'lucide-react';
import type { WorkspaceTab } from '../../../utils/workspaceTabs';
import {
  SPLIT_SNAPS,
  DEFAULT_RATIO,
  getPrimaryTab,
  getSecondaryTab,
  nextSnap,
  ratioBounds,
  snapRatio,
  type PaneId,
  type WorkspaceLayout,
} from '../../../utils/workspaceLayout';
import { prefersReducedMotion } from './useMediaQuery';

type IconType = React.ComponentType<{ className?: string; 'aria-hidden'?: boolean | 'true' | 'false' }>;

export interface PaneDescriptor {
  label: string;
  Icon: IconType;
  /** Имя проекта в шапке панели; null — раздел не привязан к проекту. */
  projectName: string | null;
  projectColor: string | null;
}

export interface ChooserOption {
  id: string;
  label: string;
  hint?: string;
  Icon: IconType;
  onChoose: () => void;
}

interface SplitWorkspaceProps {
  layout: WorkspaceLayout;
  /** Окно уже порога (< 1100 px): одна панель, быстрое переключение. */
  narrow: boolean;
  containerRef: React.RefObject<HTMLDivElement | null>;
  describe: (tab: WorkspaceTab) => PaneDescriptor;
  renderStrip: (tab: WorkspaceTab) => React.ReactNode;
  renderBody: (tab: WorkspaceTab, pane: PaneId, single: boolean) => React.ReactNode;
  chooserOptions: ChooserOption[];
  /** Куда упадёт перетаскиваемая вкладка (подсветка), null — никуда. */
  dropZone: PaneId | null;
  dropLabel: string;
  onFocusPane: (pane: PaneId) => void;
  onRatioChange: (ratio: number) => void;
  onSwap: () => void;
  onCloseSecondary: () => void;
  onToggleCollapsed: (collapsed: boolean) => void;
}

const EXIT_MS = 200;
const SWAP_LABEL = 'Поменять панели местами (Ctrl+Shift+\\)';
const CLOSE_LABEL = 'Закрыть вторую панель (Ctrl+\\)';

const PaneButton: React.FC<{
  label: string;
  onClick: () => void;
  children: React.ReactNode;
}> = ({ label, onClick, children }) => (
  <button
    type="button"
    onClick={onClick}
    title={label}
    aria-label={label}
    className="p-1.5 text-[var(--text-3)] hover:text-[var(--text)] hover:bg-[var(--hover)] rounded transition-colors cursor-pointer"
  >
    {children}
  </button>
);

export const SplitWorkspace: React.FC<SplitWorkspaceProps> = ({
  layout,
  narrow,
  containerRef,
  describe,
  renderStrip,
  renderBody,
  chooserOptions,
  dropZone,
  dropLabel,
  onFocusPane,
  onRatioChange,
  onSwap,
  onCloseSecondary,
  onToggleCollapsed,
}) => {
  const primary = getPrimaryTab(layout);
  const secondary = getSecondaryTab(layout);
  const wideOpen = layout.splitOpen && !narrow;
  const collapsed = wideOpen && layout.collapsed;

  /* ── Выход второй панели: держим её 200 мс, пока основная расширяется ── */
  const [leavingTab, setLeavingTab] = useState<WorkspaceTab | null>(null);
  const [leaving, setLeaving] = useState(false);
  const lastSecondaryRef = useRef<WorkspaceTab | null>(null);
  if (secondary) lastSecondaryRef.current = secondary;
  const wasOpenRef = useRef(wideOpen);
  useEffect(() => {
    const was = wasOpenRef.current;
    wasOpenRef.current = wideOpen;
    if (wideOpen) {
      setLeaving(false);
      return;
    }
    if (was && !prefersReducedMotion()) {
      setLeavingTab(lastSecondaryRef.current);
      setLeaving(true);
      const t = window.setTimeout(() => setLeaving(false), EXIT_MS);
      return () => window.clearTimeout(t);
    }
  }, [wideOpen]);

  /* ── Перетаскивание разделителя (pointer capture, без перерисовки разделов) ── */
  const dragRef = useRef<{ rect: DOMRect; bounds: { min: number; max: number } } | null>(null);
  const [live, setLive] = useState<{ ratio: number; snapped: number | null } | null>(null);
  const liveRef = useRef(live);
  liveRef.current = live;

  const boundsNow = () => {
    const w = containerRef.current?.getBoundingClientRect().width ?? 0;
    return ratioBounds(w);
  };

  const onDividerPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const host = containerRef.current;
    if (!host) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const rect = host.getBoundingClientRect();
    dragRef.current = { rect, bounds: ratioBounds(rect.width) };
    setLive({ ratio: layout.ratio, snapped: null });
  };
  const onDividerPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d) return;
    const raw = ((e.clientX - d.rect.left) / d.rect.width) * 100;
    const s = snapRatio(raw, d.bounds);
    setLive((prev) =>
      prev && prev.ratio === s.ratio && prev.snapped === s.snapped
        ? prev
        : { ratio: s.ratio, snapped: s.snapped },
    );
  };
  const endDividerDrag = (e: React.PointerEvent<HTMLDivElement>, commit: boolean) => {
    if (!dragRef.current) return;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // указатель уже отпущен
    }
    dragRef.current = null;
    const final = liveRef.current;
    setLive(null);
    if (commit && final) onRatioChange(final.ratio);
  };
  const onDividerKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 10 : 2;
    const b = boundsNow();
    let next: number | null = null;
    if (e.key === 'ArrowLeft') next = layout.ratio - step;
    else if (e.key === 'ArrowRight') next = layout.ratio + step;
    else if (e.key === 'Home') next = DEFAULT_RATIO;
    else if (e.key === 'Enter' || e.key === ' ') next = nextSnap(layout.ratio);
    if (next === null) return;
    e.preventDefault();
    onRatioChange(snapRatio(next, b, 0.9).ratio);
  };

  /* ── Содержимое панелей: мемоизировано, чтобы разделитель не перерисовывал разделы ── */
  const secondaryForRender = secondary ?? (leaving ? leavingTab : null);
  const primaryBody = useMemo(
    () => renderBody(primary, 'primary', !layout.splitOpen),
    [renderBody, primary, layout.splitOpen],
  );
  const secondaryBody = useMemo(
    () => (secondaryForRender ? renderBody(secondaryForRender, 'secondary', false) : null),
    [renderBody, secondaryForRender],
  );

  const ratio = live?.ratio ?? layout.ratio;
  const visiblePane: PaneId = narrow && layout.splitOpen ? layout.focus : 'primary';

  /* ── Части ── */
  const renderHeader = (tab: WorkspaceTab, pane: PaneId, focused: boolean, actions: React.ReactNode) => {
    const d = describe(tab);
    return (
      <div
        className={`ws-pane-head h-9 shrink-0 pl-4 pr-2 border-b border-[var(--line)] flex items-center justify-between gap-2 ${
          focused ? 'bg-[var(--surface)]' : 'bg-[var(--side)]'
        }`}
      >
        <div className="flex items-center gap-2 min-w-0">
          <d.Icon className="w-3.5 h-3.5 text-[var(--text-3)] shrink-0" aria-hidden="true" />
          <h2
            className={`text-xs font-bold truncate transition-colors ${
              focused ? 'text-[var(--text)]' : 'text-[var(--text-2)]'
            }`}
          >
            {d.label}
          </h2>
          {d.projectName && (
            <span className="inline-flex items-center gap-1.5 min-w-0 text-[11px] text-[var(--text-3)]">
              <span
                className="w-1.5 h-1.5 rounded-[1.5px] rotate-45 shrink-0"
                style={{ backgroundColor: d.projectColor ?? 'var(--accent)' }}
                aria-hidden="true"
              />
              <span className="truncate max-w-[180px]">{d.projectName}</span>
            </span>
          )}
        </div>
        <div className="flex items-center gap-0.5 shrink-0" data-pane-actions={pane}>
          {actions}
        </div>
      </div>
    );
  };

  const renderPaneShell = (
    pane: PaneId,
    tab: WorkspaceTab,
    body: React.ReactNode,
    opts: { single: boolean; className?: string; style?: React.CSSProperties; exiting?: boolean },
  ) => {
    const focused = !layout.splitOpen || layout.focus === pane;
    const split = layout.splitOpen;
    const actions =
      pane === 'primary' ? (
        split ? (
          <PaneButton label={SWAP_LABEL} onClick={onSwap}>
            <ArrowLeftRight className="w-3.5 h-3.5" aria-hidden="true" />
          </PaneButton>
        ) : null
      ) : (
        <>
          <PaneButton label={SWAP_LABEL} onClick={onSwap}>
            <ArrowLeftRight className="w-3.5 h-3.5" aria-hidden="true" />
          </PaneButton>
          {!narrow && (
            <PaneButton label="Свернуть вторую панель" onClick={() => onToggleCollapsed(true)}>
              <PanelRightClose className="w-3.5 h-3.5" aria-hidden="true" />
            </PaneButton>
          )}
          <PaneButton label={CLOSE_LABEL} onClick={onCloseSecondary}>
            <X className="w-3.5 h-3.5" aria-hidden="true" />
          </PaneButton>
        </>
      );
    return (
      <section
        aria-label={`${pane === 'primary' ? 'Основная' : 'Вторая'} панель: ${describe(tab).label}`}
        data-pane={pane}
        data-focused={focused && split ? 'true' : 'false'}
        onPointerDownCapture={() => onFocusPane(pane)}
        onFocusCapture={() => onFocusPane(pane)}
        className={`ws-pane flex flex-col min-w-0 min-h-0 bg-[var(--surface)] ${opts.className ?? ''}`}
        style={opts.style}
      >
        <div
          className={`h-[2px] shrink-0 transition-colors duration-150 ${
            split && focused ? 'bg-[var(--accent)]' : 'bg-transparent'
          }`}
        />
        {renderHeader(tab, pane, focused || !split, actions)}
        {renderStrip(tab)}
        <div key={tab.id} className="ws-content flex-1 min-h-0 overflow-y-auto p-4 sm:p-5 pane-scroll">
          <div className={opts.single ? 'max-w-[1200px] mx-auto' : ''}>{body}</div>
        </div>
      </section>
    );
  };

  const renderChooser = (hidden = false) => (
    <section
      aria-label="Вторая панель: выбор раздела"
      data-pane="secondary"
      data-focused={layout.focus === 'secondary' ? 'true' : 'false'}
      onPointerDownCapture={() => onFocusPane('secondary')}
      onFocusCapture={() => onFocusPane('secondary')}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          onCloseSecondary();
        }
      }}
      className={`ws-pane ws-pane-secondary flex-col min-w-0 min-h-0 flex-1 bg-[var(--surface)] ${hidden ? 'hidden' : 'flex'}`}
    >
      <div
        className={`h-[2px] shrink-0 ${layout.focus === 'secondary' ? 'bg-[var(--accent)]' : 'bg-transparent'}`}
      />
      <div className="h-9 shrink-0 pl-4 pr-2 border-b border-[var(--line)] flex items-center justify-between">
        <h2 className="text-xs font-bold text-[var(--text)]">Вторая панель</h2>
        <PaneButton label="Закрыть вторую панель (Esc)" onClick={onCloseSecondary}>
          <X className="w-3.5 h-3.5" aria-hidden="true" />
        </PaneButton>
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto p-5 pane-scroll">
        <div className="max-w-[420px]">
          <p className="text-sm font-semibold text-[var(--text)]">Что открыть рядом?</p>
          <p className="mt-1 text-xs text-[var(--text-2)]">
            Выберите раздел или перетащите вкладку на правую половину экрана.
          </p>
          <ul className="mt-4 space-y-1">
            {chooserOptions.map((o, i) => (
              <li key={o.id}>
                <button
                  type="button"
                  autoFocus={i === 0}
                  onClick={o.onChoose}
                  className="w-full flex items-center gap-3 px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--surface)] hover:bg-[var(--hover)] hover:border-[var(--line-2)] text-left transition-colors cursor-pointer"
                >
                  <o.Icon className="w-4 h-4 text-[var(--accent)] shrink-0" aria-hidden="true" />
                  <span className="min-w-0">
                    <span className="block text-xs font-semibold text-[var(--text)] truncate">{o.label}</span>
                    {o.hint && (
                      <span className="block text-[11px] text-[var(--text-3)] truncate">{o.hint}</span>
                    )}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );

  /* ── Узкое окно: одна панель + быстрое переключение ── */
  if (narrow) {
    const showingSecondary = layout.splitOpen && visiblePane === 'secondary';
    return (
      <div ref={containerRef} className="relative flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden">
        {layout.splitOpen && (
          <div
            role="tablist"
            aria-label="Две панели"
            className="shrink-0 bg-[var(--surface)] border-b border-[var(--line)] px-3 py-1.5 flex items-center gap-1.5"
          >
            {(['primary', 'secondary'] as PaneId[]).map((p, i) => {
              const tab = p === 'primary' ? primary : secondary;
              const active = visiblePane === p;
              return (
                <button
                  key={p}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => onFocusPane(p)}
                  className={`flex-1 py-1.5 px-2 text-xs font-semibold rounded-md transition-colors truncate cursor-pointer ${
                    active
                      ? 'bg-[var(--sel)] text-[var(--accent-text)]'
                      : 'bg-[var(--side)] text-[var(--text-2)] hover:text-[var(--text)]'
                  }`}
                >
                  {i + 1} · {tab ? describe(tab).label : 'Выбрать раздел'}
                </button>
              );
            })}
            <button
              type="button"
              onClick={onCloseSecondary}
              aria-label="Закрыть вторую панель"
              title="Закрыть вторую панель"
              className="p-1.5 text-[var(--text-3)] hover:text-[var(--text)] rounded cursor-pointer"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        )}
        {renderPaneShell('primary', primary, primaryBody, {
          single: !layout.splitOpen,
          className: `flex-1 ${showingSecondary ? 'hidden' : 'flex'}`,
        })}
        {layout.splitOpen &&
          (secondary
            ? renderPaneShell('secondary', secondary, secondaryBody, {
                single: false,
                className: `flex-1 ${showingSecondary ? 'flex' : 'hidden'}`,
              })
            : renderChooser(!showingSecondary))}
      </div>
    );
  }

  /* ── Широкое окно ── */
  const showSecondary = wideOpen || leaving;
  const primaryBasis = collapsed
    ? 'calc(100% - 36px)'
    : showSecondary && wideOpen
      ? 'var(--ws-ratio)'
      : '100%';

  const snapsInRange = SPLIT_SNAPS;

  return (
    <div
      ref={containerRef}
      data-testid="split-workspace"
      data-split={layout.splitOpen ? 'open' : 'closed'}
      data-dragging={live ? 'true' : 'false'}
      className="ws-split relative flex-1 min-w-0 min-h-0 flex flex-row overflow-hidden"
      style={{ '--ws-ratio': `${ratio}%` } as React.CSSProperties}
    >
      {renderPaneShell('primary', primary, primaryBody, {
        single: !layout.splitOpen,
        className: 'ws-pane-primary shrink-0 grow-0',
        style: { flexBasis: primaryBasis },
      })}

      {showSecondary && (
        <>
          {wideOpen && !secondary ? (
            <div className={`ws-pane-secondary flex-1 min-w-0 ${collapsed ? 'hidden' : 'flex'}`}>
              {renderChooser()}
            </div>
          ) : secondaryForRender ? (
            <div
              className={`ws-pane-secondary flex-1 min-w-0 border-l border-[var(--line)] ${
                collapsed ? 'hidden' : 'flex'
              } ${leaving && !wideOpen ? 'ws-leaving' : ''}`}
            >
              {renderPaneShell('secondary', secondaryForRender, secondaryBody, {
                single: false,
                className: 'flex-1',
              })}
            </div>
          ) : null}
        </>
      )}

      {collapsed && secondary && (
        <button
          type="button"
          onClick={() => onToggleCollapsed(false)}
          aria-label={`Развернуть вторую панель: ${describe(secondary).label}`}
          title="Развернуть вторую панель"
          className="ws-rail w-9 shrink-0 border-l border-[var(--line)] bg-[var(--side)] hover:bg-[var(--hover)] flex flex-col items-center gap-3 pt-3 transition-colors cursor-pointer"
        >
          <PanelRightOpen className="w-4 h-4 text-[var(--text-3)]" aria-hidden="true" />
          <span
            className="text-[11px] font-semibold text-[var(--text-2)] whitespace-nowrap"
            style={{ writingMode: 'vertical-rl' }}
          >
            {describe(secondary).label}
          </span>
        </button>
      )}

      {wideOpen && !collapsed && (
        <div
          role="separator"
          data-testid="split-pane-divider"
          aria-orientation="vertical"
          aria-label="Ширина панелей"
          aria-valuemin={ratioBounds(containerRef.current?.clientWidth ?? 0).min}
          aria-valuemax={ratioBounds(containerRef.current?.clientWidth ?? 0).max}
          aria-valuenow={Math.round(ratio)}
          aria-valuetext={`${Math.round(ratio)} на ${Math.round(100 - ratio)}`}
          tabIndex={0}
          title="Потяните, чтобы изменить ширину. Двойной клик — 50/50"
          data-active={live ? 'true' : 'false'}
          data-snapped={live?.snapped != null ? 'true' : 'false'}
          onPointerDown={onDividerPointerDown}
          onPointerMove={onDividerPointerMove}
          onPointerUp={(e) => endDividerDrag(e, true)}
          onPointerCancel={(e) => endDividerDrag(e, false)}
          onLostPointerCapture={(e) => {
            if (dragRef.current) endDividerDrag(e, true);
          }}
          onDoubleClick={() => onRatioChange(snapRatio(DEFAULT_RATIO, boundsNow()).ratio)}
          onKeyDown={(e) => {
            if (e.key === 'Escape' && live) {
              dragRef.current = null;
              setLive(null);
              return;
            }
            onDividerKeyDown(e);
          }}
          className="ws-divider"
        >
          <span className="ws-divider-line" aria-hidden="true" />
          <span className="ws-divider-grip" aria-hidden="true" />
          {live && (
            <span className="ws-divider-badge" aria-hidden="true">
              {Math.round(live.ratio)} / {Math.round(100 - live.ratio)}
            </span>
          )}
        </div>
      )}

      {live && (
        <div className="ws-ticks" aria-hidden="true">
          {snapsInRange.map((s) => (
            <span
              key={s}
              className="ws-tick"
              data-on={live.snapped === s ? 'true' : 'false'}
              style={{ left: `${s}%` }}
            />
          ))}
        </div>
      )}

      {dropZone && (
        <div
          aria-hidden="true"
          className="ws-drop"
          data-zone={dropZone}
          style={
            dropZone === 'secondary'
              ? { left: `${layout.ratio}%`, right: 0 }
              : { left: 0, width: `${layout.ratio}%` }
          }
        >
          <span className="ws-drop-label">{dropLabel}</span>
        </div>
      )}
    </div>
  );
};
