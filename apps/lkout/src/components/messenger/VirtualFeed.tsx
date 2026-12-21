// Лента с окном рендера: в DOM только то, что видно, плюс запас. Высоты строк
// неизвестны заранее, поэтому их меряют и запоминают; пока не измерены, берётся
// оценка. При смене высот выше экрана лента подстраивает прокрутку, чтобы
// читаемое место не уезжало (при подгрузке вверх и при догрузке картинок).
import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { FeedRow } from '../../utils/chatView';

const ESTIMATE: Record<FeedRow['kind'], number> = { day: 44, unread: 40, system: 40, message: 84 };
const OVERSCAN = 520;
const NEAR_TOP = 360;
const AT_BOTTOM = 48;
const INTENT_MS = 900;

export interface ViewportInfo {
  /** Индексы строк, видимых хотя бы частично. */
  first: number;
  last: number;
  atBottom: boolean;
  /** Первая строка выше экрана или ниже? Нужно для «к первому непрочитанному». */
  scrollTop: number;
}

export interface FeedHandle {
  scrollToBottom: () => void;
  scrollToKey: (key: string, align?: 'start' | 'center') => boolean;
  isRowAbove: (key: string) => boolean;
}

interface Props {
  rows: FeedRow[];
  resetKey: string;
  renderRow: (row: FeedRow, index: number) => React.ReactNode;
  hasMoreBefore: boolean;
  hasMoreAfter: boolean;
  onLoadOlder: () => void;
  onLoadNewer: () => void;
  onViewport: (v: ViewportInfo) => void;
  ariaLabel: string;
  /** Первоначальное положение: низ, строка или без вмешательства. */
  initial: { type: 'bottom' } | { type: 'key'; key: string } | null;
  className?: string;
}

export const VirtualFeed = forwardRef<FeedHandle, Props>(function VirtualFeed(
  { rows, resetKey, renderRow, hasMoreBefore, hasMoreAfter, onLoadOlder, onLoadNewer, onViewport, ariaLabel, initial, className },
  ref,
) {
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const heights = useRef(new Map<string, number>());
  const [version, setVersion] = useState(0);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportH, setViewportH] = useState(600);
  const stick = useRef(true);
  const anchor = useRef<{ key: string; top: number } | null>(null);
  const intent = useRef<{ key: string | 'bottom'; align: 'start' | 'center'; until: number } | null>(null);
  const lastReset = useRef<string | null>(null);
  const rafBump = useRef<number | null>(null);
  const lastInfo = useRef<string>('');

  const cb = useRef({ onLoadOlder, onLoadNewer, onViewport, hasMoreBefore, hasMoreAfter });
  cb.current = { onLoadOlder, onLoadNewer, onViewport, hasMoreBefore, hasMoreAfter };

  const { tops, total } = useMemo(() => {
    const out = new Array<number>(rows.length);
    let y = 0;
    for (let i = 0; i < rows.length; i += 1) {
      out[i] = y;
      y += heights.current.get(rows[i].key) ?? ESTIMATE[rows[i].kind];
    }
    return { tops: out, total: y };
    // `version` — признак того, что измерения изменились
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, version]);

  const heightOf = useCallback(
    (i: number) => heights.current.get(rows[i].key) ?? ESTIMATE[rows[i].kind],
    [rows],
  );

  const indexAt = useCallback(
    (y: number): number => {
      let lo = 0;
      let hi = rows.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (tops[mid] <= y) lo = mid;
        else hi = mid - 1;
      }
      return Math.max(0, lo);
    },
    [rows.length, tops],
  );

  const applyScroll = useCallback((top: number) => {
    const el = scrollerRef.current;
    if (!el) return;
    el.scrollTop = Math.max(0, top);
  }, []);

  // ----- измерение строк -----
  const observer = useRef<ResizeObserver | null>(null);
  if (!observer.current && typeof ResizeObserver !== 'undefined') {
    observer.current = new ResizeObserver((entries) => {
      let changed = false;
      for (const e of entries) {
        const key = (e.target as HTMLElement).dataset.key;
        if (!key) continue;
        const h = Math.round(e.borderBoxSize?.[0]?.blockSize ?? e.contentRect.height);
        if (h > 0 && heights.current.get(key) !== h) {
          heights.current.set(key, h);
          changed = true;
        }
      }
      if (changed && rafBump.current === null) {
        rafBump.current = requestAnimationFrame(() => {
          rafBump.current = null;
          setVersion((v) => v + 1);
        });
      }
    });
  }
  const measureRef = useCallback((el: HTMLDivElement | null) => {
    if (!el) return undefined;
    observer.current?.observe(el);
    return () => observer.current?.unobserve(el);
  }, []);

  useEffect(() => {
    return () => {
      observer.current?.disconnect();
      observer.current = null;
      if (rafBump.current !== null) {
        cancelAnimationFrame(rafBump.current);
        rafBump.current = null;
      }
    };
  }, []);

  // ----- смена темы: всё с нуля -----
  useLayoutEffect(() => {
    if (lastReset.current === resetKey) return;
    lastReset.current = resetKey;
    heights.current = new Map();
    anchor.current = null;
    stick.current = initial?.type !== 'key';
    intent.current = initial
      ? { key: initial.type === 'bottom' ? 'bottom' : initial.key, align: 'start', until: Date.now() + INTENT_MS }
      : null;
    lastInfo.current = '';
    setVersion((v) => v + 1);
  }, [resetKey, initial]);

  // ----- после каждого изменения строк или высот -----
  useLayoutEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const vh = el.clientHeight;
    if (vh !== viewportH) setViewportH(vh);

    const now = Date.now();
    const it = intent.current;
    if (it && now < it.until) {
      if (it.key === 'bottom') {
        applyScroll(total - vh);
        stick.current = true;
      } else {
        const idx = rows.findIndex((r) => r.key === it.key);
        if (idx >= 0) {
          const h = heightOf(idx);
          const target = it.align === 'center' ? tops[idx] - (vh - h) / 2 : tops[idx] - 56;
          applyScroll(target);
          stick.current = false;
        }
      }
      anchor.current = null;
      return;
    }
    if (it) intent.current = null;

    if (stick.current && !cb.current.hasMoreAfter) {
      applyScroll(total - vh);
      return;
    }
    // Удерживаем читаемое место: строка-якорь должна остаться на том же расстоянии от края.
    const a = anchor.current;
    if (a) {
      const idx = rows.findIndex((r) => r.key === a.key);
      if (idx >= 0 && Math.abs(tops[idx] - a.top) > 0.5) {
        applyScroll(el.scrollTop + (tops[idx] - a.top));
        anchor.current = { key: a.key, top: tops[idx] };
      }
    }
  }, [rows, tops, total, version, viewportH, applyScroll, heightOf]);

  // ----- прокрутка пользователем -----
  const reportViewport = useCallback(
    (top: number, vh: number) => {
      if (rows.length === 0) return;
      const first = indexAt(top);
      const last = indexAt(top + vh - 1);
      const atBottom = total - (top + vh) <= AT_BOTTOM && !cb.current.hasMoreAfter;
      const sig = `${first}:${last}:${atBottom}`;
      if (sig === lastInfo.current) return;
      lastInfo.current = sig;
      cb.current.onViewport({ first, last, atBottom, scrollTop: top });
    },
    [rows.length, indexAt, total],
  );

  const onScroll = useCallback(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const top = el.scrollTop;
    setScrollTop(top);
    if (rows.length > 0) {
      const first = indexAt(top);
      anchor.current = { key: rows[first].key, top: tops[first] };
    }
    stick.current = total - (top + el.clientHeight) <= AT_BOTTOM && !cb.current.hasMoreAfter;
    if (top < NEAR_TOP && cb.current.hasMoreBefore) cb.current.onLoadOlder();
    if (total - (top + el.clientHeight) < NEAR_TOP && cb.current.hasMoreAfter) cb.current.onLoadNewer();
    reportViewport(top, el.clientHeight);
  }, [rows, tops, total, indexAt, reportViewport]);

  const cancelIntent = useCallback(() => {
    intent.current = null;
  }, []);

  // Высота окна: следим за размером ленты.
  const sizeObserver = useRef<ResizeObserver | null>(null);
  const scrollerCb = useCallback(
    (el: HTMLDivElement | null) => {
      scrollerRef.current = el;
      sizeObserver.current?.disconnect();
      if (el && typeof ResizeObserver !== 'undefined') {
        sizeObserver.current = new ResizeObserver(() => {
          setViewportH(el.clientHeight);
          if (stick.current) el.scrollTop = el.scrollHeight;
        });
        sizeObserver.current.observe(el);
      }
    },
    [],
  );

  // Положение отдаём наверх и после изменения строк (например, пришло новое).
  useLayoutEffect(() => {
    const el = scrollerRef.current;
    if (el) reportViewport(el.scrollTop, el.clientHeight);
  }, [rows, version, reportViewport]);

  useImperativeHandle(
    ref,
    () => ({
      scrollToBottom: () => {
        intent.current = { key: 'bottom', align: 'start', until: Date.now() + INTENT_MS };
        stick.current = true;
        applyScroll(total);
        setVersion((v) => v + 1);
      },
      scrollToKey: (key, align = 'center') => {
        const idx = rows.findIndex((r) => r.key === key);
        if (idx < 0) return false;
        intent.current = { key, align, until: Date.now() + INTENT_MS };
        stick.current = false;
        const el = scrollerRef.current;
        const vh = el?.clientHeight ?? 0;
        applyScroll(align === 'center' ? tops[idx] - (vh - heightOf(idx)) / 2 : tops[idx] - 56);
        setVersion((v) => v + 1);
        return true;
      },
      isRowAbove: (key) => {
        const idx = rows.findIndex((r) => r.key === key);
        const el = scrollerRef.current;
        if (idx < 0 || !el) return false;
        return tops[idx] + heightOf(idx) <= el.scrollTop;
      },
    }),
    [rows, tops, heightOf, applyScroll],
  );

  // ----- окно -----
  const from = rows.length ? indexAt(Math.max(0, scrollTop - OVERSCAN)) : 0;
  const to = rows.length ? Math.min(rows.length - 1, indexAt(scrollTop + viewportH + OVERSCAN)) : -1;
  const visible: React.ReactNode[] = [];
  for (let i = from; i <= to; i += 1) {
    const row = rows[i];
    visible.push(
      <div
        key={row.key}
        data-key={row.key}
        ref={measureRef}
        className="absolute left-0 right-0"
        style={{ top: tops[i] }}
      >
        {renderRow(row, i)}
      </div>,
    );
  }

  return (
    <div
      ref={scrollerCb}
      onScroll={onScroll}
      onWheel={cancelIntent}
      onTouchStart={cancelIntent}
      onPointerDown={cancelIntent}
      onKeyDown={cancelIntent}
      role="log"
      aria-live="polite"
      aria-relevant="additions"
      aria-label={ariaLabel}
      tabIndex={0}
      className={`overflow-y-auto pane-scroll focus-visible:outline-offset-[-2px] ${className ?? ''}`}
      style={{ overflowAnchor: 'none' }}
    >
      <div className="relative" style={{ height: total }}>
        {visible}
      </div>
    </div>
  );
});
