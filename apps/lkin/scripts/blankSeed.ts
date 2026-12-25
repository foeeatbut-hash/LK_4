/** Придуманные данные в базе для проверок программы «Бланки»: проект, два шкафа, вентиляторы и клапан */
const spec = (groups: Record<string, Array<[string, string, string?]>>) => JSON.stringify({ groups: Object.entries(groups).map(([title, list]) => ({ title, params: list.map(([key, value, unit]) => ({ key, value, unit: unit || '' })) })) });

export async function seedBlanks(db: any, projectId = 'P1'): Promise<void> {
  await db.project.create({ data: { id: projectId, name: 'Блок 1', code: 'ПР-07', customer: 'АЭС' } });
  const el = async (sys: string, id: string, name: string, tag: string, more: any = {}) => {
    await db.componentElement.create({ data: { id, name, monoblockId: `${sys}-m`, role: 'БЛОК', ...more, itemCode: more.itemCode || id } });
    if (tag) await db.tag.create({ data: { id: `t-${id}`, identifier: tag, projectId, brand: more.brandOfTag, componentElements: { connect: { id } }, codeKey: tag } });
  };
  for (const [sys, name] of [['s1', 'П1'], ['s2', 'П2']]) {
    await db.equipmentSystem.create({ data: { id: sys, name, projectId } });
    await db.monoblock.create({ data: { id: `${sys}-m`, name: 'М1', systemId: sys } });
    await el(sys, `${sys}-u`, 'Установка', name === 'П1' ? 'AHU-1' : 'AHU-2', { itemCode: '__unit__' });
  }
  await el('s1', 'e-cab', 'Шкаф управления ШКВАЛ', 'ШУ-01', { role: 'ПРОЧЕЕ', specs: spec({ Питание: [['Номинальный ток', '63', 'А'], ['Напряжение', '400', 'В']] }) });
  await el('s1', 'e-fan', 'Вентилятор ВСК', 'В-01', { role: 'ВЕНТИЛЯТОР', specs: spec({ Двигатель: [['Мощность', '7,5', 'кВт']] }), overrides: JSON.stringify({ 'Двигатель||Мощность': '11' }) });
  await el('s1', 'e-valve', 'Клапан Гермик', 'КЛ-01', { role: 'КЛАПАН', specs: spec({ Размеры: [['Сечение', '600×400', 'мм']] }) });
  await el('s1', 'e-drive', 'Привод', 'М-01', { role: 'ПРИВОД', parentElementId: 'e-valve' });
  await el('s2', 'e-cab2', 'Щит автоматики', 'ШУ-02', { role: 'ПРОЧЕЕ', specs: spec({ Питание: [['Номинальный ток', '', 'А']] }) });
  await el('s2', 'e-fan2', 'Вентилятор канальный', 'В-02', { role: 'ВЕНТИЛЯТОР', specs: spec({ Двигатель: [['Мощность', '3', 'кВт']] }) });
  // Отдельный шкаф, заведённый только тегом; на холсте под ним висит вентилятор второй установки
  await db.tag.create({ data: { id: 't-far', identifier: 'ШУ-10', projectId, codeKey: 'ШУ-10', brand: 'ШКВАЛ-В-11', metadata: JSON.stringify({ connections: ['t-e-fan2'], descriptions: [{ id: '1', text: 'Шкаф насосной', status: 'actual' }] }) } });
}
export const PASSPORT = JSON.stringify({
  lk: 'blank/1', name: 'Паспорт шкафа', group: 'Шкафы', for: 'ШКАФ', mode: 'each', format: 'word', file: 'Паспорт {{it.tag}}',
  header: [{ p: '{{project.code}}' }], footer: [{ p: 'Лист {{doc.page}} из {{doc.pages}}' }],
  body: [{ h: 'Шкаф {{it.tag}}', size: 1 }, { p: 'Ток {{it.[Номинальный ток] | unit}}. Место: {{ask(\'Место\', \'щитовая\')}}. {{doc.date}}' },
    { table: { head: ['№', 'Тег', 'Мощность'], each: 'it.links', row: ['{{n}}', '{{row.tag}}', '{{row.[Мощность] | empty=dash}}'], empty: 'Нет' } }],
});
