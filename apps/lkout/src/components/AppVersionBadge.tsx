import React from 'react';

/**
 * Локальный запуск на Windows: кнопка обновления в LKIN перезапускает и сервер кабинета.
 * Открытая страница узнаёт об этом по номеру запуска из /api/health и перечитывает себя.
 * Если курсор стоит в поле ввода, страница не трогается: появляется кнопка «Обновить».
 */
const LocalReload: React.FC = () => {
  const [stale, setStale] = React.useState(false);
  const local = ['localhost', '127.0.0.1'].includes(window.location.hostname);
  React.useEffect(() => {
    if (!local) return;
    let first = '';
    let mounted = true;
    const check = async () => {
      try {
        const res = await fetch('/api/health', { cache: 'no-store', signal: AbortSignal.timeout(3000) });
        const { boot } = (await res.json()) as { boot?: string };
        if (!mounted || !boot) return;
        if (!first) first = boot;
        if (boot === first) return;
        const el = document.activeElement;
        const typing = el instanceof HTMLElement && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
        if (typing) setStale(true);
        else window.location.reload();
      } catch {
        // Сервер перезапускается — следующая проверка через несколько секунд
      }
    };
    void check();
    const timer = window.setInterval(() => void check(), 5000);
    return () => {
      mounted = false;
      window.clearInterval(timer);
    };
  }, [local]);
  if (!stale) return null;
  return (
    <button
      type="button"
      title="Кабинет обновлён. Сохраните введённое и нажмите, чтобы открыть новую версию"
      onClick={() => window.location.reload()}
      className="inline-flex items-center h-5 px-1.5 text-[11px] font-medium rounded bg-emerald-700 text-white whitespace-nowrap shrink-0"
    >
      Обновить
    </button>
  );
};

/** Компактная метка версии приложения из package.json (например, «beta 2.0.0»). */
export const AppVersionBadge: React.FC<{ className?: string }> = ({ className = '' }) => {
  const label = typeof __APP_VERSION_LABEL__ !== 'undefined' ? __APP_VERSION_LABEL__ : 'beta 2.0.0';
  return (
    <>
      <span
        title={`Версия приложения: ${label}`}
        className={`inline-flex items-center h-5 px-1.5 font-mono-tech text-[11px] font-medium tabular-nums rounded bg-[var(--side)] text-[var(--text-2)] border border-[var(--line)] whitespace-nowrap shrink-0 ${className}`.trim()}
      >
        {label}
      </span>
      <LocalReload />
    </>
  );
};
