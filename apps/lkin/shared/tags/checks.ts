/** Проверка тегов: что не так и что мешает выдать. */
import { className, depthOf, letterOf, parentCode } from './classes.js';
import type { TagModel } from './model.js';
import type { TagRow } from './types.js';

export interface TagIssue { row: TagRow; error: boolean; text: string }

/** Какие приборы программа ждёт у агрегата */
export const EXPECTED: Array<[string, string, string, string, string]> = [
  ['Фильтр', 'PDS', 'Реле перепада', 'Обязателен', 'Видно, что фильтр загрязнён'],
  ['Электронагреватель', 'PDS', 'Поток воздуха', 'Обязателен', 'Без потока ТЭНы не включатся'],
  ['Вентилятор', 'M', 'Двигатель', 'Обязателен', 'Без него вентилятор не укомплектован'],
];

export function checkTags(m: TagModel): TagIssue[] {
  const out: TagIssue[] = [], seen = new Map<string, TagRow>(), kids = new Map<string, Set<string>>();
  const live = m.rows.filter((r) => r.state !== 'void');
  for (const r of live) if (depthOf(r.code) > 1) { const up = parentCode(r.code); (kids.get(up) ?? kids.set(up, new Set()).get(up)!).add(letterOf(r.code)); }
  for (const r of live) {
    const error = (text: string) => out.push({ row: r, error: true, text }), warn = (text: string) => out.push({ row: r, error: false, text });
    const c = letterOf(r.code), has = (l: string) => kids.get(r.code)?.has(l) ?? false;
    if (r.question === 'gone') error('Позиции больше нет, решите, что с тегом');
    if (r.question === 'brand') error(`Не решено: ${r.brand} → ${r.questionTo}`);
    if (r.question === 'type') error(`Не решено: в «Оборудовании» это теперь ${className(r.questionTo).toLowerCase()}`);
    if (r.kept === 'gone') warn('Тег оставлен, хотя позиции в «Оборудовании» нет');
    if (m.solo && !r.proj && !r.code.includes('-')) warn(`Нет тега: обозначение ${r.nick || 'установки'} не подходит, впишите тег в «Теги проекта», «Сразу, по списку»`);
    if (r.proj) {
      const other = seen.get(r.proj);
      if (other) error(`Тег ${r.proj} уже стоит${m.solo ? ' в другом месте' : ` на ${m.own(other.code)}`}`); else seen.set(r.proj, r);
    }
    // Позиции из спецификации приходят без деталей: ждать от них приборы рано
    if (r.brought || m.root(r)?.brought) continue;
    if (c === 'F' && !has('PDS')) warn('У фильтра нет реле перепада');
    if (c === 'V' && r.code[0] !== 'Z' && !has('M')) warn('У вентилятора нет двигателя');
    if (c === 'N' && has('EK') && !has('PDS')) warn('У электронагревателя нет контроля потока');
  }
  return out.sort((a, b) => Number(b.error) - Number(a.error));
}
/** Пока вопрос открыт, позицию не утверждают и не выдают */
export const canApprove = (r: TagRow, solo: boolean): boolean => r.state === 'draft' && !r.question && !(solo && !r.proj);
