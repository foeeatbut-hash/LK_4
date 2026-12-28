/**
 * Позиции проекта для подбора типового решения (e3/solutionSelect.ts).
 *
 * Модуль подбора чистый и данных не ищет: значения источников читаются тем же
 * правилом, что и ячейки атрибутов E3 (equipmentCell), иначе подбор и таблица
 * атрибутов видели бы у одной позиции разные числа.
 */
import { DEFAULT_FEATURES } from '../../e3/solutionDefaults';
import type { E3Position, E3RuleSource } from '../../e3/solutionTypes';
import { equipmentCell, equipmentCellChecked, type ExchangeComponent } from './equipmentExchange';

const paramForSelection = (it: ExchangeComponent, s: Extract<E3RuleSource, { kind: 'param' }>): string => {
  const cell = equipmentCellChecked(it, 'e3:x', s.unit || '', { kind: 'param', name: s.name, ...(s.unit ? { unit: s.unit } : {}) });
  return cell.problem ? '' : cell.text;
};

/** «Влево» решает не признак, а линия: на вытяжке такой вариант ставит сама сборка файла (e3/unitrJson.ts). Без ответа «нет»
 *  каждое решение, у которого он есть, подходило бы дважды и выбиралось руками */
const NOT_TURNED: Record<string, string> = Object.fromEntries(DEFAULT_FEATURES.filter((f) => f.kind === 'layout' && f.id.endsWith('.turn')).map((f) => [f.id, 'нет']));

export function toPositions(items: ExchangeComponent[]): E3Position[] {
  return items.map((it) => ({
    id: String(it.id || ''),
    cls: String(it.cls || 'ПРОЧЕЕ'),
    layout: NOT_TURNED,
    ...(it.role ? { role: it.role } : {}),
    ...(it.parentElementId ? { parentElementId: it.parentElementId } : {}),
    ...((it.tags || [])[0]?.identifier ? { tag: it.tags![0].identifier } : {}),
    ...(it.parentTag ? { parentTag: it.parentTag } : {}),
    read: (s: E3RuleSource) => (s.kind === 'field' ? equipmentCell(it, 'e3:x', '', { kind: 'field', key: s.key })
      // Число, которое не пересчиталось в единицу правила (единица не распознана или
      // другой величины), для подбора неизвестно — иначе порог сравнивал бы не то (R2E-3)
      : s.kind === 'param' ? paramForSelection(it, s) : ''),
  }));
}
