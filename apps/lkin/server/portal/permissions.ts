import {
  DEFAULT_POSITION_PERMISSIONS,
  PERMISSIONS,
  STAFF_POSITION_LABELS,
  type ActorRef,
  type Permission,
  type ServiceStaffRole,
  type StaffPosition,
} from '@veza/core';

export interface PortalUserLike {
  id: string;
  name?: string | null;
  firstName?: string | null;
  lastName?: string | null;
  role?: string | null;
  position?: string | null;
  isActive?: boolean;
  validUntil?: string | Date | null;
  permissions?: string | null;
}

export interface PermEntryLike {
  enabled?: boolean;
  until?: string | null;
}

export interface PortalFeatureDef {
  id: Permission;
  group: string;
  label: string;
  desc: string;
  risky?: boolean;
}

export const PORTAL_FEATURE_DEFS: readonly PortalFeatureDef[] = [
  { id: 'requests.view', group: 'Заявки проектировщиков', label: 'Просмотр заявок', desc: 'Видеть очередь и карточки заявок' },
  { id: 'requests.work', group: 'Заявки проектировщиков', label: 'Работа с заявками', desc: 'Принимать, отвечать, решать по позициям и публиковать' },
  { id: 'requests.coordinate', group: 'Заявки проектировщиков', label: 'Координация заявок', desc: 'Назначать, переназначать, закрывать и смотреть сводку' },
  { id: 'requests.access', group: 'Заявки проектировщиков', label: 'Доступ проектировщиков', desc: 'Подтверждать анкеты и выдавать ссылки представителя', risky: true },
  { id: 'selection.use', group: 'Подбор', label: 'Программа «Подбор»', desc: 'Выполнять подбор оборудования и сохранять исправления' },
  { id: 'designer_portal.settings', group: 'Кабинет проектировщика', label: 'Настройки кабинета', desc: 'Менять политику проверки, лимиты, сроки и календарь', risky: true },
];

export function defaultPermissionsForPosition(position?: string | null): readonly Permission[] {
  const norm = String(position || '').trim().toLowerCase();
  for (const key of Object.keys(STAFF_POSITION_LABELS) as StaffPosition[]) {
    if (STAFF_POSITION_LABELS[key].toLowerCase() === norm || key === norm) {
      return DEFAULT_POSITION_PERMISSIONS[key];
    }
  }
  return [];
}

export function resolvePortalPermissions(
  user: PortalUserLike | null | undefined,
  effectivePerms: Record<string, PermEntryLike>,
  nowMs = Date.now(),
): Permission[] {
  if (!user || user.isActive === false) return [];
  if (user.role === 'OWNER' || user.role === 'ADMIN') return [...PERMISSIONS];
  if (user.validUntil && new Date(user.validUntil).getTime() < nowMs) return [];

  const granted: Permission[] = [];
  for (const perm of PERMISSIONS) {
    const entry = effectivePerms[perm];
    if (!entry?.enabled) continue;
    if (entry.until && new Date(entry.until).getTime() < nowMs) continue;
    granted.push(perm);
  }
  return granted;
}

// Роль для LKOUT по набору прав: старшее право побеждает.
export function resolveStaffRole(granted: readonly Permission[]): ServiceStaffRole | null {
  if (granted.includes('designer_portal.settings')) return 'admin';
  if (granted.includes('requests.coordinate')) return 'coordinator';
  if (granted.includes('requests.work')) return 'engineer';
  if (granted.includes('requests.access') || granted.includes('requests.view')) return 'representative';
  return null;
}

export function buildStaffActor(user: PortalUserLike, granted: readonly Permission[]): ActorRef | null {
  const role = resolveStaffRole(granted);
  if (!role) return null;
  const fullName =
    String(user.name || '').trim() ||
    [user.lastName, user.firstName].filter(Boolean).join(' ').trim() ||
    String(user.id);
  return { kind: 'staff', staffId: String(user.id), name: fullName, role };
}

export function requiredPermissionForPortalRoute(method: string, subPath: string): Permission {
  const m = method.toUpperCase();
  const p = subPath.replace(/^\/+|\/+$/g, '').toLowerCase();

  if ((m === 'PUT' || m === 'POST' || m === 'PATCH') && (p === 'settings' || p.startsWith('settings/'))) {
    return 'designer_portal.settings';
  }
  if (p === 'access' || p.startsWith('access/') || p === 'rep-links' || p.startsWith('rep-links/')) {
    return 'requests.access';
  }
  if (m === 'POST' && /^requests\/[^/]+\/(assign|close)$/.test(p)) {
    return 'requests.coordinate';
  }
  if (
    m === 'POST' &&
    (/^requests\/[^/]+\/(accept|ask|publish)$/.test(p) || /^positions\/[^/]+\/(take|decide)$/.test(p) ||
      /^threads\/[^/]+\/(reply|read)$/.test(p))
  ) {
    return 'requests.work';
  }
  // Сводка пилота — для координатора (вкладка «Сводка» видна по этому праву).
  if (m === 'GET' && (p === 'summary' || p.startsWith('summary/') || p === 'engineers')) return 'requests.coordinate';
  if (m === 'GET' || m === 'HEAD') return 'requests.view';
  return 'requests.work';
}
