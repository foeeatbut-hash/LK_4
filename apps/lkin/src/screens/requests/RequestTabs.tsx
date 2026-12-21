import React from 'react';

export interface RequestTabItem<T extends string> { id: T; label: string; count?: number }

// Единая навигация вкладок экрана заявок: подчёркивание активной, счётчик справа, стрелки переключают.
export function RequestTabs<T extends string>({ tabs, value, onChange, label }: { tabs: Array<RequestTabItem<T>>; value: T | null; onChange: (id: T) => void; label: string }) {
  const onKey = (e: React.KeyboardEvent, idx: number) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    const next = tabs[(idx + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
    onChange(next.id);
    (e.currentTarget.parentElement?.querySelector(`[data-tab="${next.id}"]`) as HTMLElement | null)?.focus();
  };
  return (
    <div role="tablist" aria-label={label} className="flex items-end gap-4 border-b border-[var(--flux-line)] px-4">
      {tabs.map((t, i) => {
        const active = t.id === value;
        return (
          <button
            key={t.id} type="button" role="tab" data-tab={t.id} aria-selected={active} tabIndex={active ? 0 : -1}
            onClick={() => onChange(t.id)} onKeyDown={(e) => onKey(e, i)}
            className={`relative -mb-px h-9 text-[13px] border-b-2 transition-colors ${active ? 'border-[var(--flux-accent)] text-[var(--flux-text)] font-semibold' : 'border-transparent text-[var(--flux-text-muted)] hover:text-[var(--flux-text)]'}`}
          >
            {t.label}
            {t.count !== undefined && <span className="ml-1.5 tabular-nums text-[11px] font-normal text-[var(--flux-text-muted)]">{t.count}</span>}
          </button>
        );
      })}
    </div>
  );
}
