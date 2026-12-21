import React from 'react';

/** Компактная метка версии приложения из package.json (например, «beta 2.0.0»). */
export const AppVersionBadge: React.FC<{ className?: string }> = ({ className = '' }) => {
  const label = typeof __APP_VERSION_LABEL__ !== 'undefined' ? __APP_VERSION_LABEL__ : 'beta 2.0.0';
  return (
    <span
      title={`Версия приложения: ${label}`}
      className={`inline-flex items-center h-5 px-1.5 font-mono-tech text-[11px] font-medium tabular-nums rounded bg-[var(--side)] text-[var(--text-2)] border border-[var(--line)] whitespace-nowrap shrink-0 ${className}`.trim()}
    >
      {label}
    </span>
  );
};
