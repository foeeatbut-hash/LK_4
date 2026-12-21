import type { Role } from './roles';

// Права сотрудников ВЕЗА в LKIN (link-programs.md, раздел 6). Права выдаёт LKIN,
// ядро только хранит список и должности по умолчанию — чтобы LKIN и сервер
// LKOUT (который проверяет права из запроса сотрудника) говорили об одном.
export const PERMISSIONS = [
  'requests.view', // видеть очередь и заявки
  'requests.work', // брать, отвечать, решать по позициям
  'requests.coordinate', // назначать, переназначать, закрывать, видеть сводку
  'requests.access', // подтверждать проектировщиков, выдавать ссылки представителя
  'selection.use', // программа «Подбор»
  'designer_portal.settings', // настройки «Кабинет проектировщика»
] as const;
export type Permission = (typeof PERMISSIONS)[number];

export const STAFF_POSITIONS = ['engineer', 'coordinator', 'representative', 'administrator'] as const;
export type StaffPosition = (typeof STAFF_POSITIONS)[number];

export const STAFF_POSITION_LABELS: Record<StaffPosition, string> = {
  engineer: 'Инженер ОП',
  coordinator: 'Координатор',
  representative: 'Представитель',
  administrator: 'Администратор',
};

// Координатор — всё, что инженер, и координация; администратор — всё.
export const DEFAULT_POSITION_PERMISSIONS: Record<StaffPosition, readonly Permission[]> = {
  engineer: ['requests.view', 'requests.work', 'selection.use'],
  coordinator: ['requests.view', 'requests.work', 'selection.use', 'requests.coordinate'],
  representative: ['requests.view', 'requests.access'],
  administrator: PERMISSIONS,
};

export function isPermission(value: string): value is Permission {
  return (PERMISSIONS as readonly string[]).includes(value);
}

export function hasPermission(granted: readonly Permission[], needed: Permission): boolean {
  return granted.includes(needed);
}

export function hasAllPermissions(granted: readonly Permission[], needed: readonly Permission[]): boolean {
  return needed.every((p) => granted.includes(p));
}

// Роль в правилах переходов (status/*) по набору прав: кто может координировать —
// `coordinator`, кто работает с заявками — `engineer`, остальные в переходах не участвуют.
export function transitionRoleFor(granted: readonly Permission[]): Role | null {
  if (granted.includes('requests.coordinate')) return 'coordinator';
  if (granted.includes('requests.work')) return 'engineer';
  return null;
}

const STAFF_POSITION_ALIASES: Record<string, StaffPosition> = {
  engineer: 'engineer',
  coordinator: 'coordinator',
  representative: 'representative',
  administrator: 'administrator',
  admin: 'administrator',
};

/**
 * Нормализует должность сотрудника (`'admin'` → `'administrator'`),
 * чтобы справочник должностей LKIN и межсерверные роли LKOUT были совместимы.
 */
export function normalizeStaffPosition(value: unknown): StaffPosition | null {
  if (typeof value !== 'string') return null;
  return STAFF_POSITION_ALIASES[value.trim().toLowerCase()] ?? null;
}
