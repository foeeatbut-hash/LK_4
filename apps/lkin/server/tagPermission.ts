import type { Request, Response } from 'express';
import { actorMay } from './projectAccess.js';
import { roleGrantsOf } from './routes/members.js';
import { isPrivilegedUser } from './accessPolicy.js';
import { AppError } from './context.js';

/**
 * Права «Тегов» и «Тегирования» внутри обработчика — вторая защита после общей
 * таблицы (server/permRoutes.ts, server/taggingPermissions.ts). Маршрут, которого
 * в таблице нет или который попал под более широкое правило, иначе открыт всем,
 * кто видит проект (находки E4, E6, E8, E11).
 */
export const TAG_PERM_TITLES: Record<string, string> = {
  'tags.manage': 'Создание и правка тегов',
  'tags.delete': 'Удаление тегов',
  'dictionaries.manage': 'Справочники и шаблоны',
  'tagging.view': 'Просмотр правил тегов',
  'tagging.edit': 'Стенд проверки',
  'tagging.scheme': 'Схемы и справочники',
  'tagging.publish': 'Публикация схем',
  'tagging.override': 'Исключения из правил',
  'tagging.migrate': 'Миграция тегов',
};

export const tagPermText = (perm: string): string => `Нужно право «${TAG_PERM_TITLES[perm] || perm}»`;

/** Есть ли у вошедшего право (администратору — всегда). Без входа (наборы без сессии) — по флагу. */
export async function mayTag(req: Request, perm: string): Promise<boolean> {
  const me = (req as any).authUser;
  return actorMay(me, roleGrantsOf, perm);
}

/** Ответ 403 без права; true — ответ уже отправлен. Несколько прав — нужны все. */
export async function refuseWithoutTagPerm(req: Request, res: Response, ...perms: string[]): Promise<boolean> {
  for (const perm of perms) {
    if (!(await mayTag(req, perm))) {
      res.status(403).json({ error: tagPermText(perm), code: 'PERMISSION_REQUIRED', permission: perm });
      return true;
    }
  }
  return false;
}

/** То же для обработчиков с `throw` (обёртка `handle` в taggingStore.ts отдаёт статус как есть). */
export async function assertTagPerm(req: Request, ...perms: string[]): Promise<void> {
  for (const perm of perms) {
    if (!(await mayTag(req, perm))) throw Object.assign(new AppError(403, tagPermText(perm)), { code: 'PERMISSION_REQUIRED' });
  }
}

/**
 * Записи библиотеки «Тегирования» (projectId = null) общие для всех проектов: правка
 * схемы или справочника библиотеки меняет разбор тегов всюду, где он подмешан (E8).
 * Поэтому их пишет только администратор — отдельного права «администратор библиотеки»
 * в каталоге прав нет (допущение: роль администратора и владельца).
 */
export function assertLibraryWriter(req: Request, recordProjectId: string | null | undefined): void {
  if (recordProjectId !== null && recordProjectId !== undefined) return;
  if (!isPrivilegedUser((req as any).authUser)) {
    throw Object.assign(new AppError(403, 'Записи общей библиотеки правит только администратор: они действуют во всех проектах'), { code: 'PERMISSION_REQUIRED' });
  }
}
