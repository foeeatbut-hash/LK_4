import { isOwner } from './roles';

// Лист владельца: переводчик подключает внешние сервисы за счёт всей программы
const OWNER_SETTINGS = new Set(['translate']);

// Профиль владельца обычной правкой не меняется (PUT /api/users/:id отвечает 403)
const NOT_FOR_OWNER = new Set(['password']);

/** Видимость раздела по адресу использует то же правило, что и боковая панель. */
export function canSeeSettingsSection(section: string, user: { role?: string } | null | undefined): boolean {
  if (NOT_FOR_OWNER.has(section)) return !isOwner(user);
  return !OWNER_SETTINGS.has(section) || isOwner(user);
}

/** Закрытый прямой адрес переключается на общие настройки до показа раздела. */
export function settingsSectionFromQuery(section: string | null, user: { role?: string } | null | undefined): string {
  return section && canSeeSettingsSection(section, user) ? section : 'general';
}
