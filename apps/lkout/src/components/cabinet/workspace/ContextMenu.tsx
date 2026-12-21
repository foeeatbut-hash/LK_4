import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

export interface ContextMenuItem {
  id: string;
  label: string;
  hint?: string;
  icon?: React.ReactNode;
  disabled?: boolean;
  danger?: boolean;
  separatorBefore?: boolean;
  onSelect: () => void;
}

interface ContextMenuProps {
  x: number;
  y: number;
  label: string;
  items: ContextMenuItem[];
  onClose: () => void;
}

/** Небольшое контекстное меню у курсора: стрелки, Enter, Esc, клик снаружи. */
export const ContextMenu: React.FC<ContextMenuProps> = ({ x, y, label, items, onClose }) => {
  const ref = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState({ left: x, top: y });
  const enabled = items.filter((i) => !i.disabled);
  const [active, setActive] = useState(0);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setPos({
      left: Math.max(8, Math.min(x, window.innerWidth - r.width - 8)),
      top: Math.max(8, Math.min(y, window.innerHeight - r.height - 8)),
    });
    el.focus();
  }, [x, y]);

  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const onBlur = () => onClose();
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('blur', onBlur);
    window.addEventListener('resize', onBlur);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('resize', onBlur);
    };
  }, [onClose]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onClose();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((i) => (i + 1) % Math.max(1, enabled.length));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => (i - 1 + enabled.length) % Math.max(1, enabled.length));
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      const item = enabled[active];
      if (item) {
        onClose();
        item.onSelect();
      }
    } else if (e.key === 'Tab') {
      e.preventDefault();
      onClose();
    }
  };

  return createPortal(
    <div
      ref={ref}
      role="menu"
      aria-label={label}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      onContextMenu={(e) => e.preventDefault()}
      className="ws-menu fixed z-[70] min-w-[220px] max-w-[300px] p-1 bg-[var(--surface)] border border-[var(--line-2)] rounded-lg outline-none"
      style={{ left: pos.left, top: pos.top, boxShadow: 'var(--shadow-pop)' }}
    >
      {items.map((item) => {
        const idx = enabled.indexOf(item);
        const isActive = idx === active && !item.disabled;
        return (
          <React.Fragment key={item.id}>
            {item.separatorBefore && (
              <div className="my-1 h-px bg-[var(--line)]" role="separator" />
            )}
            <button
              type="button"
              role="menuitem"
              disabled={item.disabled}
              onMouseEnter={() => idx >= 0 && setActive(idx)}
              onClick={() => {
                onClose();
                item.onSelect();
              }}
              className={`w-full px-2.5 py-1.5 rounded-md text-left text-xs flex items-center gap-2 transition-colors ${
                item.disabled
                  ? 'text-[var(--text-3)] cursor-not-allowed'
                  : item.danger
                    ? `text-[var(--rose-text)] cursor-pointer ${isActive ? 'bg-[var(--rose-soft)]' : ''}`
                    : `text-[var(--text)] cursor-pointer ${isActive ? 'bg-[var(--sel)]' : ''}`
              }`}
            >
              <span className="w-3.5 h-3.5 shrink-0 text-[var(--text-3)] flex items-center justify-center">
                {item.icon}
              </span>
              <span className="flex-1 min-w-0 truncate">{item.label}</span>
              {item.hint && (
                <span className="text-[10px] text-[var(--text-3)] font-mono-tech whitespace-nowrap">
                  {item.hint}
                </span>
              )}
            </button>
          </React.Fragment>
        );
      })}
    </div>,
    document.body,
  );
};
