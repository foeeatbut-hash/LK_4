import React from 'react';
import { ArrowRight } from 'lucide-react';
import { useTestProfiles, type TestProfileInfo } from '../../services/testProfiles';

/**
 * «Тестовые профили»: список готовых учётных записей с входом в один щелчок.
 * Показывается, только пока на сервере включён тестовый режим; вход идёт той же формой и тем же маршрутом.
 */
export default function TestProfilesPanel({ busy, onPick }: { busy: boolean; onPick: (profile: TestProfileInfo) => void }) {
  const profiles = useTestProfiles();
  if (!profiles.length) return null;
  return (
    <div className="mt-5 pt-4 border-t border-slate-200 dark:border-slate-800" data-test-profiles>
      <p className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-2">Быстрый вход</p>
      <ul className="border border-slate-200 dark:border-slate-800 rounded-lg divide-y divide-slate-200 dark:divide-slate-800 overflow-hidden">
        {profiles.map(p => (
          <li key={p.symbol}>
            <button
              type="button"
              disabled={busy}
              onClick={() => onPick(p)}
              data-test-profile={p.symbol}
              className="w-full flex items-center justify-between gap-3 px-3 py-2 text-left bg-slate-50 dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800/60 disabled:opacity-60 disabled:cursor-not-allowed transition-ui cursor-pointer"
            >
              <span className="min-w-0">
                <span className="block text-xs font-semibold text-slate-700 dark:text-slate-100 truncate">{p.title}</span>
                <span className="block data text-2xs text-slate-400 dark:text-slate-500 truncate">{p.symbol} · {p.password}</span>
              </span>
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-400 shrink-0">
                Войти <ArrowRight className="w-3.5 h-3.5" />
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
