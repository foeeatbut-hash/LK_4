/** Файл Excel загрузки тегов: собрать шаблон и прочитать заполненный. О проекте и базе здесь не знают. */
import type { RestRow, SheetBase, SheetColumns, SheetItem, SheetRow } from '../../shared/tags/excel.js';

export type BuildRow = Pick<RestRow, 'unit' | 'name' | 'no' | 'tag' | 'id' | 'why'> & Partial<Pick<SheetItem, 'own' | 'spec' | 'at'>>;
export interface BuildInput {
  project: { id: string; code: string; name: string };
  rows: BuildRow[];
  /** Значения на момент выгрузки, уходят на скрытый лист */
  base: SheetBase;
  /** Показать серый столбец «Тег компании» */
  own: boolean;
  /** Файл «Осталось исправить»: последним видимым столбцом причина */
  rest: boolean;
}
export interface ReadSheet {
  /** Выгружен отсюда: скрытый лист на месте */
  ours: boolean;
  projectId: string;
  projectName: string;
  heads: string[];
  columns: SheetColumns;
  rows: SheetRow[];
  base: SheetBase;
  sample: string[][];
}
export async function buildSheet(input: BuildInput): Promise<Buffer> { void input; throw new Error('не готово'); }
export async function readSheet(bytes: Buffer, columns?: SheetColumns): Promise<ReadSheet> { void bytes; void columns; throw new Error('не готово'); }
