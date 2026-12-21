// Встроенные тестовые профили: список приходит с сервера, только когда тестовый режим включён.
// В боевом режиме и без сервера (браузерный мок) ответа нет — панель и метка не показываются.
import { apiUrl } from './http';

export interface TestProfileInfo {
  id?: string;
  code?: string;
  role: string;
  roleLabel?: string;
  title: string;
  position?: string;
  name?: string;
  section?: string;
  email: string;
  password: string;
  orgName?: string;
}

const DESIGNER_ONLY_ROLES: ReadonlySet<string> = new Set([
  'designer_owner',
  'designer_member',
  'designer_viewer',
]);

let cached: Promise<TestProfileInfo[]> | null = null;

export function loadTestProfiles(): Promise<TestProfileInfo[]> {
  cached ??= (async () => {
    try {
      const res = await fetch(apiUrl('/api/test-profiles'), { credentials: 'same-origin' });
      if (!res.ok) return [];
      const body = (await res.json()) as { enabled?: boolean; profiles?: TestProfileInfo[] };
      if (!body.enabled || !Array.isArray(body.profiles)) return [];
      return body.profiles.filter(
        (p) => Boolean(p && typeof p.role === 'string' && DESIGNER_ONLY_ROLES.has(p.role)),
      );
    } catch {
      return [];
    }
  })();
  return cached;
}
