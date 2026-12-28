/**
 * «Данные E3 изменились»: одно событие окна на любую запись справочника
 * атрибутов, каталога решений и значений позиций. На него подписан раздел
 * «Нет данных» — список пробелов пересчитывается сразу, без перезагрузки.
 */
const EVENT = 'flux:e3-changed';

export interface E3ChangedDetail { entity?: 'attributes' | 'solutions' | 'profile' | 'layout' | 'json'; projectId?: string }

export const notifyE3Changed = (detail?: E3ChangedDetail): void => {
  try { window.dispatchEvent(new CustomEvent(EVENT, { detail })); } catch (_) { /* вне окна (тесты) сообщать некому */ }
};

/** Подписка; возвращает отписку */
export function onE3Changed(fn: (detail?: E3ChangedDetail) => void): () => void {
  const listener = (event: Event) => fn((event as CustomEvent<E3ChangedDetail | undefined>).detail);
  window.addEventListener(EVENT, listener);
  return () => window.removeEventListener(EVENT, listener);
}

/** Состав или теги проекта изменили здесь или на другом компьютере: события «Оборудования» и «Тегов» */
export function onProjectEquipment(projectId: string, fn: () => void): () => void {
  let timer = 0;
  // Загрузка файлов даёт события подряд: читаем проект один раз, когда они улеглись
  const listener = (event: Event) => {
    const from = (event as CustomEvent<{ projectId?: string } | undefined>).detail?.projectId;
    if (from && from !== projectId) return;
    window.clearTimeout(timer);
    timer = window.setTimeout(fn, 300);
  };
  const names = ['socket:equipment:changed', 'socket:tags:changed'];
  for (const name of names) window.addEventListener(name, listener);
  return () => { window.clearTimeout(timer); for (const name of names) window.removeEventListener(name, listener); };
}
