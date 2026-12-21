import React from 'react';
import { applyPwaUpdate, dismissPwaUpdate, usePwaState } from '../lib/pwa';

export default function PwaUpdateToast() {
  const pwa = usePwaState();
  if (!pwa.updateAvailable) return null;
  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-4 right-4 z-50 flex items-center gap-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs text-slate-800 dark:text-slate-100 shadow-sm"
    >
      <span>Доступна новая версия</span>
      <button
        type="button"
        onClick={applyPwaUpdate}
        className="fx-btn fx-btn-primary text-xs px-2.5 py-1"
      >
        Обновить
      </button>
      <button
        type="button"
        onClick={dismissPwaUpdate}
        aria-label="Скрыть"
        className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 px-1"
      >
        ×
      </button>
    </div>
  );
}
