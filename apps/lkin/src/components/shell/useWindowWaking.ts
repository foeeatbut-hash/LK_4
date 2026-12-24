/** Поочерёдное открытие окон: правила — src/lib/windowWaking.ts */
import React from 'react';
import type { WinState } from '../../lib/windows';
import { WINDOWS_PART } from '../../lib/shell';
import { nextToWake, openingLog, SETTLE } from '../../lib/windowWaking';

/** Между окнами — пауза: нажатия человека не должны ждать, пока поднимется весь стол */
const PAUSE = 250;
const log = openingLog(typeof localStorage === 'undefined' ? null : localStorage, `lk_opening_${WINDOWS_PART}`);

export function useWindowWaking(windows: WinState[], top: string | null) {
  const [awake, setAwake] = React.useState<ReadonlySet<string>>(() => new Set());
  const [held, setHeld] = React.useState<ReadonlySet<string>>(() => new Set(log.stuck()));

  const wake = React.useCallback((id: string) => {
    log.begin(id);
    setTimeout(() => log.done(id), SETTLE);
    setHeld((s) => (s.has(id) ? new Set([...s].filter((x) => x !== id)) : s));
    setAwake((s) => (s.has(id) ? s : new Set(s).add(id)));
  }, []);

  // Верхнее — до показа кадра: нажали на значок, и окно открывается уже с содержимым
  React.useLayoutEffect(() => {
    if (top && !awake.has(top) && !held.has(top)) wake(top);
  }, [top, awake, held, wake]);
  const next = nextToWake(windows, awake, held);
  React.useEffect(() => {
    if (!next) return;
    const timer = setTimeout(() => wake(next), PAUSE);
    return () => clearTimeout(timer);
  }, [next, wake]);
  React.useEffect(() => {
    window.addEventListener('pagehide', log.clear);
    return () => window.removeEventListener('pagehide', log.clear);
  }, []);

  return { awake, held, wake };
}
