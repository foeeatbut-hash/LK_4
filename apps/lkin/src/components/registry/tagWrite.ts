/**
 * Запись этапов закупки в тег: только ключ `procurement` и версия, которую экран читал.
 *
 * Тег с тех пор изменился: сервер отвечает 409 (`VERSION_CONFLICT`) и присылает текущий тег, экран заменяет им свою
 * копию и показывает перечень «было → стало» (changeRules.ts, tagRefusal.ts). Слияние и сверка — server/tagWrite.ts.
 * Сами теги создаёт и меняет программа «Теги» (store/projectTags.ts).
 */
import type { Dispatch, SetStateAction } from 'react';
import { outcomeOf, refusalOf, needsReread, type TagOutcome, type TagRefusal } from './tagRefusal';
import type { TagNames } from './changeRules';

export interface TagWriteDeps {
  setTags: Dispatch<SetStateAction<any[]>>;
  addToast: (message: string, type?: 'success' | 'error' | 'info') => void;
  /** Карточка тега держит своё отдельное состояние: при конфликте ей тоже нужна свежая копия */
  onFresh?: (tag: any) => void;
  /** Показать отказ с перечнем «было → стало» (в карточке на месте, у правки без формы — окном); нет — тост с текстом сервера */
  onRefusal?: (refusal: TagRefusal, tag: any) => void;
  /** Имена вместо идентификаторов для перечня: связи, поля справочника, этапы */
  names?: () => TagNames;
  /** Перечитать теги, когда экран устарел (тег изменили или удалили) */
  reload?: () => void;
}

/** Отказ показан как «изменили»: набранное человеком экрану сбрасывать нельзя, оно ещё нужно для повтора */
let lastKept = false;
export const lastWriteKeptInput = (): boolean => lastKept;
/** Последняя запись принята: «Сохранено» после отказа было бы неправдой */
let lastSaved = true;
export const lastWriteSaved = (): boolean => lastSaved;

/**
 * Версии, полученные от сервера после собственных записей этого окна. Копия
 * тега в списке обновляется не мгновенно, а вторая правка того же тега не должна
 * получить конфликт с первой.
 */
const known = new Map<string, string | null>();
/** Записи одного тега идут по очереди: вторая, отправленная до ответа на первую, ушла бы со старой версией. */
const queue = new Map<string, Promise<unknown>>();

const later = (a: string | null | undefined, b: string | null | undefined): string | null | undefined => {
  if (a === undefined) return b;
  if (b === undefined) return a;
  if (a === null) return b;
  if (b === null) return a;
  return Date.parse(a) >= Date.parse(b) ? a : b;
};

/** Версия тега, как её знает это окно: своя запись обгоняет копию списка. */
export const versionOf = (tag: any): string | null | undefined => later(tag?.updatedAt, known.get(tag?.id));

/** Принять версии из ответа сервера (после массовой записи) и обновить копии в списке. */
export function rememberVersions(list: Array<{ id: string; updatedAt: string | null }> | undefined, setTags?: TagWriteDeps['setTags']): void {
  if (!Array.isArray(list)) return;
  const byId = new Map(list.map((v) => [v.id, v.updatedAt]));
  for (const [id, at] of byId) known.set(id, at);
  setTags?.((prev) => prev.map((t) => (byId.has(t.id) ? { ...t, updatedAt: byId.get(t.id) } : t)));
}

/**
 * Отправить запись тега: по очереди для одного тега, с версией, которую экран
 * читал; конфликт и ошибка превращаются в понятный тост, а не в тихую потерю.
 */
async function send(tag: any, url: string, method: 'PUT' | 'PATCH', payload: Record<string, unknown>, deps: TagWriteDeps): Promise<boolean> {
  const id = String(tag?.id || '');
  const run = async (): Promise<boolean> => {
    try {
      const version = versionOf(tag);
      // Запись с экрана берётся ДО подмены свежей копией: перечень сравнивает с тем, что человек видел
      const outcome = await outcomeOf(() => fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...payload, ...(version !== undefined ? { version } : {}) }),
      }));
      lastKept = outcome.kind === 'conflict' || outcome.kind === 'gone';
      lastSaved = outcome.kind === 'ok';
      if (outcome.kind !== 'ok') {
        const refusal = refusalOf(outcome, tag, deps.names?.() || {}, 'Не удалось сохранить изменения');
        if (outcome.kind === 'conflict' && outcome.current) {
          const fresh = outcome.current;
          known.set(id, fresh.updatedAt ?? null);
          // Свежая копия вместо устаревшей; связи с оборудованием (equipment, componentElements) в ответе нет — они остаются прежние
          deps.setTags((prev) => prev.map((t) => (t.id === id ? { ...t, ...fresh, parsedMetadata: undefined, __procMeta: undefined } : t)));
          deps.onFresh?.(fresh);
        }
        if (needsReread(outcome)) deps.reload?.();
        if (refusal) {
          if (deps.onRefusal && refusal.kind !== 'plain') deps.onRefusal(refusal, tag);
          else deps.addToast(refusal.message, outcome.kind === 'conflict' || outcome.kind === 'gone' ? 'info' : 'error');
        }
        return false;
      }
      const saved = outcome.data?.tag;
      if (saved) rememberVersions([{ id, updatedAt: saved.updatedAt ?? null }], deps.setTags);
      return true;
    } catch (err) {
      lastSaved = false;
      console.error('Не удалось сохранить тег:', err);
      deps.addToast('Не удалось сохранить изменения', 'error');
      return false;
    }
  };

  const turn = (queue.get(id) || Promise.resolve()).then(run, run);
  queue.set(id, turn);
  return turn;
}

/**
 * Закупка тега — отдельным запросом, который меняет только ключ `procurement`
 * (server/routes/tagProcurement.ts): комментарии и связи, добавленные коллегой
 * за время работы экрана, остаются.
 */
export async function saveProcurement(tag: any, procurement: unknown, deps: TagWriteDeps): Promise<boolean> {
  const id = String(tag?.id || '');
  if (!id) return true;
  return send(tag, `/api/tags/${id}/procurement`, 'PATCH', { procurement }, deps);
}

/**
 * Массовая запись metadata (`bulk-metadata`). Каждая запись несёт `version` — то, что
 * видел экран; раскладка (только x, y) версию не требует. «Всё или ничего»: хоть один
 * тег изменён или удалён — сервер не записал ничего и прислал `changed` / `gone`.
 */
export function bulkMetadataRequest(updates: Array<{ id: string; metadata: unknown }>, shown: Map<string, any>, extra: Record<string, unknown> = {}): Promise<TagOutcome> {
  const withVersion = updates.map((u) => {
    const v = versionOf(shown.get(u.id));
    return v === undefined ? u : { ...u, version: v };
  });
  return outcomeOf(() => fetch('/api/tags/bulk-metadata', {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ updates: withVersion, ...extra }),
  }));
}
