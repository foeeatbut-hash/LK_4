/**
 * Набранное в карточке проекта. Хранятся только тронутые поля, каждое с тем значением,
 * которое человек видел, когда начал его править: нетронутые поля поэтому обновляются
 * сами, а правку коллеги в том же поле замечает сервер. Без React: проверяется отдельно.
 */
import type { ProjectCardChanges, ProjectCardField, ProjectFieldConflict } from '../../../shared/projectCard';
import type { FieldChange } from '../../lib/recordChanges';

/** Как значение выглядит в поле ввода: у числа запятая вместо точки */
export const inputValue = (field: Pick<ProjectCardField, 'type' | 'value'>): string => (field.type === 'number' ? field.value.replace('.', ',') : field.value);

export const shownValue = (field: ProjectCardField, typed: ProjectCardChanges): string => typed[field.code]?.value ?? inputValue(field);

export function typeInto(typed: ProjectCardChanges, field: ProjectCardField, value: string): ProjectCardChanges {
  const next = { ...typed };
  // Вернули как было: правки нет. Пробелы по краям не срезаем — иначе не набрать второе слово
  if (value === inputValue(field)) delete next[field.code];
  else next[field.code] = { was: typed[field.code]?.was ?? field.value, value };
  return next;
}

/** После отказа человек видел чужие значения в перечне: повторное «Сохранить» запишет его правки поверх */
export function acceptConflicts(typed: ProjectCardChanges, conflicts: ProjectFieldConflict[], fields: ProjectCardField[]): ProjectCardChanges {
  const current = new Map(fields.map((f) => [f.code, f.value]));
  return Object.fromEntries(Object.entries(typed).map(([code, change]) =>
    [code, conflicts.some((c) => c.code === code) ? { ...change, was: current.get(code) ?? change.was } : change]));
}

export const conflictChanges = (conflicts: ProjectFieldConflict[]): FieldChange[] =>
  conflicts.map((c) => ({ label: c.title, was: c.was || '—', now: c.now || '—' }));
