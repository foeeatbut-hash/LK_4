import type { Request, Response } from 'express';
import { actorMay } from './projectAccess.js';
import { roleGrantsOf } from './routes/members.js';

/**
 * Права Оборудования внутри обработчика — вторая защита после общей таблицы
 * (server/permRoutes.ts). Маршрут, не попавший в таблицу, открыт всем, кто
 * видит проект (находки E2, E-new1, R2S-2, R2S-4): поэтому каждый маршрут
 * записи проверяет своё право и сам, а не только надеется на таблицу.
 */
export const EQUIPMENT_PERM_TITLES: Record<string, string> = {
  'equipment.manage': 'Правка характеристик оборудования',
  'equipment.import': 'Импорт из бланков',
  'tags.manage': 'Создание и правка тегов',
  'e3.export': 'Выгрузка в E3.series',
};

export function equipmentPermText(perm: string): string {
  return `Нужно право «${EQUIPMENT_PERM_TITLES[perm] || perm}»`;
}

/** Есть ли у вошедшего это право (администратору — всегда). */
export async function mayEquipment(req: Request, perm = 'equipment.manage'): Promise<boolean> {
  return actorMay((req as any).authUser, roleGrantsOf, perm);
}

/**
 * Отказ 403 без права. Возвращает true, если ответ уже отправлен и обработчику
 * дальше идти не нужно. Несколько прав — нужны все.
 */
export async function refuseWithoutEquipment(req: Request, res: Response, ...perms: string[]): Promise<boolean> {
  for (const perm of perms.length ? perms : ['equipment.manage']) {
    if (!(await mayEquipment(req, perm))) {
      res.status(403).json({ error: equipmentPermText(perm), code: 'PERMISSION_REQUIRED', permission: perm });
      return true;
    }
  }
  return false;
}

/** То же для обработчиков, которые отвечают на ошибки через throw: бросает { status: 403 }. */
export async function assertEquipmentPerm(req: Request, ...perms: string[]): Promise<void> {
  for (const perm of perms.length ? perms : ['equipment.manage']) {
    if (!(await mayEquipment(req, perm))) throw Object.assign(new Error(equipmentPermText(perm)), { status: 403, code: 'PERMISSION_REQUIRED' });
  }
}
