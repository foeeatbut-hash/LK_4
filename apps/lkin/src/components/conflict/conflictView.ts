/**
 * Отказ записи, как его показывают формы: текст и перечень «было → стало».
 * Рисует его `RefusalView`. Текст приходит от сервера готовым (словарь `lib/refusalTexts`).
 */
import type { FieldChange } from '../../lib/recordChanges';
import type { ChangedBy, WriteResult } from './versionedWrite';

/**
 * - `conflict` — запись изменили; есть перечень (он может быть пустым: показанное не затронуто);
 * - `gone` — запись уже удалили; `open` — открыта у коллеги (перечня нет, текст сервера);
 * - `plain` — любой другой отказ (занятый тег, нет права, сеть): прежняя строка текста.
 */
export type RefusalKind = 'conflict' | 'gone' | 'open' | 'plain';

export interface Refusal {
  kind: RefusalKind;
  message: string;
  changes?: FieldChange[];
  /** Кто изменил запись последним — строка «Изменил: …» под текстом; нет — строки нет */
  changedBy?: ChangedBy | null;
}

/** Обычная строка отказа без перечня: проверка формы, отказ сервера по иной причине. */
export const plainRefusal = (message: string): Refusal => ({ kind: 'plain', message });

/** Нужно ли после отказа перечитать дерево: запись изменили или исчезла — экран устарел; чужая занятость и сеть его не меняют. */
export const needsReread = (result: WriteResult): boolean => result.kind === 'conflict' || result.kind === 'gone';
