import type { UserRole } from '../types/domain';

export const ROLE_TITLES: Record<UserRole, string> = {
  designer_owner: 'Проектировщик · владелец проекта',
  designer_member: 'Проектировщик · участник',
  designer_viewer: 'Проектировщик · только чтение',
  veza_engineer: 'Инженер ВЕЗА',
  veza_manager: 'Менеджер ВЕЗА',
  veza_head: 'Руководитель ВЕЗА',
  admin: 'Администратор',
};
