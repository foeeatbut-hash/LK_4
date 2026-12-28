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

/**
 * Порядок позиций по ходу воздуха: моноблок, блок, подпозиции блока.
 *
 * Строки установки приходят по алфавиту тега (byTagOrder), а у подпозиций
 * sourceOrder считается внутри своего блока — ни то ни другое не ход воздуха.
 * Ход воздуха — номер моноблока, затем позиция блока («2.3»), затем порядок
 * подпозиции в блоке. Возвращает номер позиции по её id.
 */
export function flowOrder(items: ExchangeComponent[]): Map<string, number> {
  const nat = (a: string, b: string) => a.localeCompare(b, 'ru', { numeric: true, sensitivity: 'base' });
  const blockOf = (it: ExchangeComponent) => String(it.itemCode || '').split('/')[0];
  const sorted = items.map((it, i) => ({ it, i })).sort((a, b) =>
    nat(String(a.it.monoblockName || ''), String(b.it.monoblockName || ''))
    || nat(blockOf(a.it), blockOf(b.it))
    || (a.it.sourceOrder || 0) - (b.it.sourceOrder || 0)
    || a.i - b.i);
  return new Map(sorted.map((x, n) => [String(x.it.id), n + 1]));
}

/**
 * Линия позиции из расчёта: часть установки ВЕРОСА с назначением «приток» или
 * «вытяжка» (server/vezaXml.ts, раздел «Линия установки»). Пусто — расчёт не
 * сказал, и линию решает раскладка по типу и названию, как раньше.
 */
export function flowLineOf(it: ExchangeComponent): 'supply' | 'exhaust' | undefined {
  const g = (it.groups || []).find((x) => x.title === 'Линия установки');
  const v = String(g?.params?.find((p: any) => p.key === 'Назначение')?.value || '').toLowerCase();
  return v.startsWith('прит') ? 'supply' : v.startsWith('вытяж') ? 'exhaust' : undefined;
}
