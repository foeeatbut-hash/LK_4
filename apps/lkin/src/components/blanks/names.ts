/** Данные проекта в виде, который нужен языку параметров, и имя файла словами вместо выражений */
import { labelOf, readChip } from '../../../office/blank/lang';
import type { BlankData, BlankProjectField } from '../../../office/blank/types';

export interface Names { classes: Map<string, string>; project: Map<string, BlankProjectField> }
export const namesOf = (d: BlankData | null): Names => ({ classes: new Map((d?.classes || []).map((c) => [c.id, c.title])), project: new Map((d?.project || []).map((f) => [f.code, f])) });

/** Что чаще всего ставят в имя файла */
export const NAME_PARTS: Array<{ raw: string; label: string }> = [
  { raw: 'it.tag', label: 'Тег' }, { raw: 'it.name', label: 'Наименование' }, { raw: 'it.brand', label: 'Марка' }, { raw: 'it.unit.name', label: 'Установка' },
  { raw: 'project.code', label: 'Код проекта' }, { raw: 'project.name', label: 'Название проекта' }, { raw: 'doc.date', label: 'Дата' }, { raw: 'doc.index', label: 'Номер по порядку' }, { raw: 'doc.name', label: 'Название шаблона' },
];
const MARK = /\{\{([^}]*)\}\}/g;

/** «Паспорт {{it.tag}}» → «Паспорт [Тег]». Второй возврат — чем было каждое слово в скобках */
export function nameToWords(pattern: string, names: Names): { text: string; back: Map<string, string> } {
  const back = new Map<string, string>(NAME_PARTS.map((p) => [p.label, p.raw]));
  const text = pattern.replace(MARK, (_m, src: string) => {
    const raw = src.trim();
    const known = NAME_PARTS.find((p) => p.raw === raw)?.label;
    let label = known || labelOf(raw, names).replace(/[[\]]/g, '');
    for (let n = 2; back.has(label) && back.get(label) !== raw; n++) label = `${label.replace(/ \d+$/, '')} ${n}`;
    back.set(label, raw);
    return `[${label}]`;
  });
  return { text, back };
}
/** Обратно. Слово в скобках, которого программа не знает, остаётся текстом */
export const wordsToName = (text: string, back: Map<string, string>): string =>
  text.replace(/\[([^\]]*)\]/g, (all, w: string) => { const k = [...back.keys()].find((x) => x.toLowerCase() === w.trim().toLowerCase()); return k ? `{{${back.get(k)}}}` : all; });

/** Подпись квадратика, как её увидят в документе */
export const chipLabel = (raw: string, names: Names): string => readChip(raw).opt.name || labelOf(raw, names);
