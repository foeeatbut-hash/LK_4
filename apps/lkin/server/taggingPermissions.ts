/**
 * Права «Тегирования» по маршрутам записи: таблица для общего слоя
 * (server/permRoutes.ts). Чтение открыто всем, у кого есть доступ к проекту.
 * Тонкие проверки (исключения, применение к настоящим тегам) — в самих маршрутах.
 */
import type { PermRule } from './permRoutes.js';

const P = '^\\/api\\/projects\\/[^/]+\\/tagging';
const re = (tail: string) => new RegExp(`${P}${tail}`);
const WRITE = /^(POST|PUT|PATCH|DELETE)$/;

export const TAGGING_PERM_RULES: PermRule[] = [
  // публикация и архив — отдельное право, правила идут выше общего правила схем
  { method: /^POST$/, path: re('\\/schemes\\/[^/]+\\/versions\\/[^/]+\\/(publish|archive)\\/?$'), perm: 'tagging.publish', title: 'Публикация схем' },
  { method: /^POST$/, path: re('\\/migrations\\/[^/]+\\/(apply|rollback|apply-registry)\\/?$'), perm: 'tagging.migrate', title: 'Миграция тегов' },
  { method: /^(POST|DELETE)$/, path: re('\\/items\\/[^/]+\\/override\\/?$'), perm: 'tagging.override', title: 'Исключения из правил' },
  // Внутренний реестр тегов (…/tagging/lk/…): применение и откат пакета реестра — миграция,
  // справочник кодов классов — схемы и справочники, остальное (позиции, утверждение, выдача) — правка
  { method: /^POST$/, path: re('\\/lk\\/import\\/[^/]+\\/(apply|rollback)\\/?$'), perm: 'tagging.migrate', title: 'Миграция тегов' },
  { method: WRITE, path: re('\\/lk\\/classes(\\/|$)'), perm: 'tagging.scheme', title: 'Схемы и справочники' },
  // новая версия маски проектных тегов («сменилась маска») — тот, у кого право на схемы (part2)
  { method: WRITE, path: re('\\/lk\\/masks(\\/|$)'), perm: 'tagging.scheme', title: 'Схемы и справочники' },
  { method: WRITE, path: re('\\/lk(\\/|$)'), perm: 'tagging.edit', title: 'Стенд проверки' },
  // E6: «четыре глаза» выключает тот, кто утверждает схемы (обработчик проверяет то же)
  { method: /^PUT$/, path: re('\\/settings\\/?$'), perm: 'tagging.publish', title: 'Публикация схем' },
  { method: WRITE, path: re('\\/(schemes|dictionaries|bindings|packages|transfer)(\\/|$)'), perm: 'tagging.scheme', title: 'Схемы и справочники' },
  // стенд: позиции, ввоз, пробные миграции; расчёт и проверка ничего не пишут, но идут POST-ом
  { method: WRITE, path: re('\\/(items|import|migrations|counters|generate|seed-demo)(\\/|$)'), perm: 'tagging.edit', title: 'Стенд проверки' },
];
