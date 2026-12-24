import React from 'react';
import { useTestProfiles, type TestProfileInfo } from '../../services/testProfiles';

/**
 * «Тестовые профили»: вход в один щелчок, пока программу проверяют. Список приходит с
 * сервера, только если там включён тестовый режим; вход идёт тем же маршрутом, что обычный.
 */
export default function TestProfilesPanel({ busy, onPick }: { busy: boolean; onPick: (profile: TestProfileInfo) => void }) {
  const profiles = useTestProfiles();
  if (!profiles.length) return null;
  return (
    <div className="mt-4 pt-4 border-t border-slate-200 dark:border-slate-800" data-test-profiles>
      <p className="text-xs font-semibold text-slate-600 dark:text-slate-400 mb-2">Тестовые профили</p>
      <div className="flex flex-wrap gap-2">
        {profiles.map(p => (
          <button key={p.symbol} type="button" disabled={busy} onClick={() => onPick(p)} data-test-profile={p.symbol} title={`${p.symbol} · ${p.password}`} className="fx-btn">
            {p.title}
          </button>
        ))}
      </div>
    </div>
  );
}
