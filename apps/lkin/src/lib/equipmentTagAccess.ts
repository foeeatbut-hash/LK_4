import { can, type PermUser } from './permissions';

/**
 * Кнопки привязки тега к позиции в «Оборудовании» («+ тег», «×» у тега,
 * «Привязать тег…» в дереве).
 *
 * Сервер (server/permRoutes.ts и server/routes/equipmentEdit.ts, находка E2)
 * пускает привязку, отвязку и «завести и привязать» только при двух правах:
 * «Правка характеристик оборудования» и «Создание и правка тегов». Раньше окно
 * показывало кнопки всем, и человек с одним правом получал отказ уже после
 * нажатия. Теперь кнопки — только при обоих правах, а при одном из двух —
 * короткая подсказка, какого права не хватает.
 */
export interface EquipmentTagAccess {
  canBind: boolean;
  /** Пусто, если кнопки есть или у человека нет ни одного из двух прав (только чтение). */
  hint: string;
}

export const EQUIPMENT_TAG_PERMS = ['equipment.manage', 'tags.manage'] as const;

const TITLES: Record<(typeof EQUIPMENT_TAG_PERMS)[number], string> = {
  'equipment.manage': 'Правка характеристик оборудования',
  'tags.manage': 'Создание и правка тегов',
};

export function equipmentTagAccess(user: PermUser | null | undefined): EquipmentTagAccess {
  const missing = EQUIPMENT_TAG_PERMS.filter(perm => !can(user, perm));
  if (missing.length === 0) return { canBind: true, hint: '' };
  if (missing.length === EQUIPMENT_TAG_PERMS.length) return { canBind: false, hint: '' };
  return { canBind: false, hint: `Привязать тег можно с правом «${TITLES[missing[0]]}»` };
}
