/** Придуманные данные в базе для проверок программы «Бланки»: проект, два шкафа, вентиляторы и клапан */
import { randomUUID } from 'node:crypto';
import { emptyDoc } from '../equipment/units/docs';
import { posId } from '../equipment/units/ids';

type Group = [string, Array<[string, string, string]>];
const el = (t: string, l: string, name: string, brand = '', g: Group[] = []) => ({ t, row: '1', file: 'Проверка', name, brand, l, own: '', dis: '', g });
const KEYS = { unit: 's1', cab: 's1/e-cab', fan: 's1/e-fan', valve: 's1/e-valve', drive: 's1/c-drive', unit2: 's2', cab2: 's2/e-cab2', fan2: 's2/e-fan2' };
type Name = keyof typeof KEYS;
/** Ключи позиций проекта P1 так, как их знают «Бланки» */
export const EL = Object.fromEntries(Object.entries(KEYS).map(([name, key]) => [name, `el:${posId('P1', key)}`])) as Record<Name, string>;
const POWER = 'Двигатель|Мощность';

export async function seedBlanks(db: any, projectId = 'P1'): Promise<void> {
  await db.project.create({ data: { id: projectId, name: 'Блок 1', code: 'ПР-07', customer: 'АЭС' } });
  const unit = async (key: string, ord: number, name: string, els: any[], more: any = {}) => {
    const src = { o: { ...el(name, 'U', 'Установка'), own: 'U', els } };
    await db.equipmentRecord.create({ data: { projectId, key, ord, rev: randomUUID(), body: JSON.stringify({ ...emptyDoc('unit', src), ...more }) } });
  };
  await unit('s1', 1, 'П1', [
    el('e-cab', 'A', 'Шкаф управления ШКВАЛ', '', [['Питание', [['Номинальный ток', '63', 'А'], ['Напряжение', '400', 'В']]]]),
    el('e-fan', 'V', 'Вентилятор ВСК', '', [['Двигатель', [['Мощность', '7,5', 'кВт']]]]),
    el('e-valve', 'K', 'Клапан Гермик', '', [['Размеры', [['Сечение', '600×400', 'мм']]]]),
  ], { add: [{ id: KEYS.drive, l: 'Mk', name: 'Привод', brand: '', g: [], bpos: '', up: KEYS.valve }], edits: { [KEYS.fan]: { [POWER]: '11' } } });
  await unit('s2', 2, 'П2', [
    el('e-cab2', 'A', 'Щит автоматики', '', [['Питание', [['Номинальный ток', '', 'А']]]]),
    el('e-fan2', 'V', 'Вентилятор канальный', '', [['Двигатель', [['Мощность', '3', 'кВт']]]]),
  ]);
  const tags: Record<Name, string> = { unit: 'AHU-1', cab: 'ШУ-01', fan: 'В-01', valve: 'КЛ-01', drive: 'М-01', unit2: 'AHU-2', cab2: 'ШУ-02', fan2: 'В-02' };
  for (const [name, identifier] of Object.entries(tags)) await db.tag.create({ data: { id: `t-${name}`, identifier, projectId, codeKey: identifier, tagStatus: 'ok', positionId: posId(projectId, KEYS[name as Name]) } });
  // Отдельный шкаф, заведённый только тегом; на холсте под ним висит вентилятор второй установки
  await db.tag.create({ data: { id: 't-far', identifier: 'ШУ-10', projectId, codeKey: 'ШУ-10', brand: 'ШКВАЛ-В-11', metadata: JSON.stringify({ connections: ['t-fan2'], descriptions: [{ id: '1', text: 'Шкаф насосной', status: 'actual' }] }) } });
}
/** Инженер поправил мощность вентилятора первой установки */
export async function setPower(db: any, value: string, projectId = 'P1'): Promise<void> {
  const row = await db.equipmentRecord.findFirst({ where: { projectId, key: 's1' } }), doc = JSON.parse(row.body);
  doc.edits[KEYS.fan] = { [POWER]: value };
  await db.equipmentRecord.update({ where: { id: row.id }, data: { rev: randomUUID(), body: JSON.stringify(doc) } });
}
export const PASSPORT = JSON.stringify({
  lk: 'blank/1', name: 'Паспорт шкафа', group: 'Шкафы', for: 'ШКАФ', mode: 'each', format: 'word', file: 'Паспорт {{it.tag}}',
  header: [{ p: '{{project.code}}' }], footer: [{ p: 'Лист {{doc.page}} из {{doc.pages}}' }],
  body: [{ h: 'Шкаф {{it.tag}}', size: 1 }, { p: 'Ток {{it.[Номинальный ток] | unit}}. Место: {{ask(\'Место\', \'щитовая\')}}. {{doc.date}}' },
    { table: { head: ['№', 'Тег', 'Мощность'], each: 'it.links', row: ['{{n}}', '{{row.tag}}', '{{row.[Мощность] | empty=dash}}'], empty: 'Нет' } }],
});
