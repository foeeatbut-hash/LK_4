/** Слова и цвет состояния узла: одни и те же в списке, на линиях и в карточке */
import type { NodeState, SchemeNode, SchemeUnit } from '../../lib/e3Scheme';
import { count } from '../../lib/plural';
import type { Tone } from '../ui';

export const NODE_STATE: Record<NodeState, { tone: Tone; text: string }> = {
  one: { tone: 'emerald', text: 'Решение подобрано' }, picked: { tone: 'sky', text: 'Решение выбрано вручную' }, many: { tone: 'amber', text: 'Подходит несколько решений' },
  none: { tone: 'rose', text: 'Решения нет' }, covered: { tone: 'slate', text: 'Рисует другой узел' }, off: { tone: 'slate', text: 'Не выгружается' },
};
export const nodeTitle = (n: Pick<SchemeNode, 'label' | 'name' | 'cls'>): string => n.label || n.name || n.cls;

export function unitState(u: SchemeUnit): { tone: Tone; text: string } {
  if (u.problem) return { tone: 'rose', text: 'Не выгрузить' };
  if (u.missing.length) return { tone: 'amber', text: `Без решения: ${count(u.missing.length, 'узел', 'узла', 'узлов')}` };
  if (u.changed) return { tone: 'sky', text: 'Изменилась после выгрузки' };
  return u.done ? { tone: 'emerald', text: 'Выгружена' } : { tone: 'emerald', text: 'Готова' };
}
