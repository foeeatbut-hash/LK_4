/**
 * Плашка «Теги: черновик · N» у установки в «Оборудовании» и адрес «Открыть в Тегировании»
 * (part2, «Процесс», этап 4). Чисто: читают окно и наборы проверок.
 */
export interface SystemTags { unit: { id: string; fullCode: string } | null; total: number; drafts: number }

/** Адрес «Тегирования» с установкой (или просто вкладка «Установки», если тегов ещё нет) */
export const taggingHrefOf = (unitId?: string | null): string => `/tagging?${new URLSearchParams(unitId ? { tab: 'units', position: unitId } : { tab: 'units' }).toString()}`;

/** Текст плашки: черновики — жёлтая «Теги: черновик · N» */
export function systemTagsText(s: SystemTags): { text: string; warn: boolean } {
  if (!s.unit) return { text: 'Тегов у установки ещё нет: их присваивают в «Тегировании»', warn: false };
  if (s.drafts) return { text: `Теги: черновик · ${s.drafts}`, warn: true };
  return { text: `Теги утверждены · ${s.total}`, warn: false };
}
