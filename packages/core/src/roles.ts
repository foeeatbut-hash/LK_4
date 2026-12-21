// Роли в правилах ядра. Не путать с учётными записями: это роль в конкретном
// действии. `system` — сервер (автопроверка, таймеры, подтверждения).
export const ROLES = ['designer', 'engineer', 'coordinator', 'system'] as const;
export type Role = (typeof ROLES)[number];

// Кто относится к стороне ВЕЗА. Нужно для видимости событий: проектировщик —
// одна сторона, всё остальное — другая.
export function isVezaRole(role: Role): boolean {
  return role !== 'designer';
}
