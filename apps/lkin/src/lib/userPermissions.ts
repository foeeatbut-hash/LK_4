import { DOCFLOW_PERMISSION_ALIASES } from '../../shared/docflowPermissions';
import { FEATURES, ADMIN_FEATURES, type PermMap } from './permissions';

/**
 * Личные права карточки перед записью. Запрет хранится явно: выброси его —
 * и право вернётся от должности или по умолчанию, а снятая галочка ничего не
 * запретит. Незнакомые программе ключи отбрасываются.
 */
export function cleanUserPermissions(draft: PermMap): PermMap {
  const result: PermMap = {};
  for (const f of [...FEATURES, ...ADMIN_FEATURES]) {
    // Старое имя права документооборота читается как новое, как и при проверке доступа
    const entry = draft[f.id] ?? draft[DOCFLOW_PERMISSION_ALIASES[f.id]];
    if (entry) result[f.id] = entry.enabled ? { enabled: true, until: entry.until ?? null } : { enabled: false, until: null };
  }
  return result;
}
