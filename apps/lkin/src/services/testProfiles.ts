import React from 'react';

/**
 * Встроенные тестовые профили: список приходит с сервера только пока режим включён
 * (server/testProfiles.ts). На боевом сервере ответ пуст — панель и метка не показываются.
 */
export interface TestProfileInfo { symbol: string; title: string; role: string; password: string }

let cached: Promise<TestProfileInfo[]> | null = null;

export function loadTestProfiles(): Promise<TestProfileInfo[]> {
  cached ??= fetch('/api/test-profiles', { credentials: 'same-origin' })
    .then(r => (r.ok ? r.json() : null))
    .then(body => (body?.enabled && Array.isArray(body.profiles) ? (body.profiles as TestProfileInfo[]) : []))
    .catch(() => []);
  return cached;
}

export function useTestProfiles(): TestProfileInfo[] {
  const [list, setList] = React.useState<TestProfileInfo[]>([]);
  React.useEffect(() => {
    let alive = true;
    void loadTestProfiles().then(l => { if (alive) setList(l); });
    return () => { alive = false; };
  }, []);
  return list;
}
