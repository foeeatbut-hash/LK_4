/**
 * Одна проверка права по функции для всего сервера: общий шлюз, enforce,
 * mayFeature и синхронный userCan (S1). Раньше userCan смотрел только на
 * личные права, а шлюз и enforce — на «должности + личное». Окно (can в
 * src/lib/permissions.ts) показывало право, выданное должностью, а сервер на
 * части маршрутов (Общий диск, журнал, E3, каталог, обращения) отвечал 403.
 */
import { entryOf } from '../src/lib/permissions.js';
import { administratorPermission } from './accessPolicy.js';

type PermMap = Record<string, any>;

/** Разрешает ли набор прав функцию на момент `now` (сроки — по надёжному времени, S13). */
export function permAllowsAt(perms: PermMap, feature: string, now: number): boolean {
  const e = entryOf(perms, feature) || (feature === 'project.manage' ? perms['project.create'] : null);
  if (!e || !e.enabled) return false;
  if (e.until && new Date(e.until).getTime() < now) return false;
  return true;
}

/**
 * Может ли сотрудник: владелец — всегда; отключённый или просроченный профиль —
 * никогда, и администратор тоже (U14: раньше роль проверялась раньше срока);
 * администратор — всё, кроме admin.*, которые выдаёт владелец; остальные — по набору прав.
 */
export function userMayAt(user: any, perms: PermMap, feature: string, now: number, clockTampered = false): boolean {
  if (!user) return false;
  if (user.role === 'OWNER') return true;
  if (user.isActive === false) return false;
  if (user.validUntil && (clockTampered || new Date(user.validUntil).getTime() < now)) return false;
  if (user.role === 'ADMIN') {
    if (feature.startsWith('admin.')) return administratorPermission(user, feature, now);
    // S8: галочка владельца «Управление проектами» у администратора теперь действует
    return feature === 'project.manage' ? administratorPermission(user, 'admin.projects.manage', now) : true;
  }
  return permAllowsAt(perms, feature, now);
}
