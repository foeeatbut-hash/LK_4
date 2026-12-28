/**
 * Подтверждённые ошибки учёта оборудования.
 *
 * Набор собран по контрольным случаям задания (G01–G27). Проверяются те, что
 * не требуют исходных бланков: синтетические G22–G26 и смысловые правила,
 * ради которых правился словарь. Случаи, привязанные к настоящим документам
 * (S001, S007, S016–S019 и каталоги), здесь НЕ проверяются — самих файлов в
 * переданном архиве нет, и объявлять их пройденными было бы неправдой.
 *
 * Каждая проверка названа тем, что ломалось у человека, а не именем функции:
 * «два привода на клапан не удваивают клапан» понятнее, чем имя функции.
 *
 * Запуск: npx tsx scripts/test-equipment-model.ts
 */

import { convert, unitInfo, unitInfoFor, unitDimensions } from '../src/import/valueGrammar';
import {
  equipmentColumns, buildEquipmentExchange, byTag, type ExchangeComponent,
} from '../src/lib/equipmentExchange';

let failed = 0;
const ok = (name: string, cond: boolean, detail?: unknown) =>
  cond
    ? console.log('  ✓', name)
    : (failed++, console.error('  ✗', name, detail === undefined ? '' : JSON.stringify(detail).slice(0, 300)));

const item = (over: Partial<ExchangeComponent> = {}): ExchangeComponent => ({
  id: 'i1', itemCode: 'К1', name: 'Вентилятор', equipType: 'fan',
  groups: [], systemName: 'С1', monoblockName: 'M1', ...over,
});

console.log('G22. Разные единицы в одном столбце приводятся к одной');
{
  // Столбец «Расход воздуха, м³/ч» получал 3600 и 1 — и это было одно и то же
  // значение. Ни сложить, ни отсортировать такой столбец нельзя
  const items = [
    item({ id: 'a', groups: [{ title: 'Аэродинамика', params: [{ key: 'Расход воздуха', value: '3600', unit: 'м3/ч' }] }] }),
    item({ id: 'b', groups: [{ title: 'Аэродинамика', params: [{ key: 'Расход воздуха', value: '1', unit: 'м3/с' }] }] }),
  ];
  const cols = equipmentColumns(items);
  const table = buildEquipmentExchange(items, cols);
  const at = cols.findIndex(c => c.key.startsWith('param:'));
  ok('столбец один', cols.filter(c => c.key.startsWith('param:')).length === 1);
  ok('в шапке единица столбца', /м3\/ч/.test(cols[at].label), cols[at].label);
  ok('3600 м³/ч остаётся 3600', table.rows[0][at] === '3600', table.rows[0][at]);
  ok('1 м³/с пересчитан в 3600', table.rows[1][at] === '3600', table.rows[1][at]);
  ok('нерешаемых мест нет', table.problems.length === 0, table.problems);
}

console.log('\nG22a. Несовместимую величину не выписываем молча');
{
  // кВт и кВА — разные величины. Пересчитать их друг в друга нельзя без
  // коэффициента мощности, и выписать одно вместо другого — ошибка сметы
  const items = [
    item({ id: 'a', groups: [{ title: 'Электрика', params: [{ key: 'Мощность', value: '1.13', unit: 'кВА' }] }] }),
    item({ id: 'b', groups: [{ title: 'Электрика', params: [{ key: 'Мощность', value: '4', unit: 'Вт' }] }] }),
  ];
  const cols = equipmentColumns(items);
  const table = buildEquipmentExchange(items, cols);
  ok('ошибка подготовки названа', table.problems.length === 1, table.problems);
  ok('сказано, что именно не сходится',
    /разные величины/.test(table.problems[0]?.why || ''), table.problems[0]);
  ok('кВт в Вт переводится', convert(1, 'квт', 'вт') === 1000);
  ok('кВА в кВт не переводится', convert(1, 'ква', 'квт') === null);
}

console.log('\nG25. Один и тот же клапан не задваивается в выгрузке');
{
  // Клапан виден и в составе установки, и в категории клапанов. Это две
  // строки представления и ОДНА физическая позиция
  const same = item({ id: 'valve-1', name: 'КЕДР-С', equipType: 'valve', tags: [{ identifier: 'V-1' }] });
  const table = buildEquipmentExchange([same, same], equipmentColumns([same]));
  const idAt = equipmentColumns([same]).findIndex(c => c.key === 'instanceId');
  const ids = new Set(table.rows.map(r => r[idAt]));
  ok('код позиции один и тот же', ids.size === 1, [...ids]);
  ok('по нему повтор и виден', table.rows.length === 2 && ids.size === 1);
}

console.log('\nG03/G25a. Четыре тега — четыре строки, один код позиции');
{
  const four = item({
    id: 'fan-1', name: 'ОСА-Е466', equipType: 'fan',
    tags: [{ identifier: '3700-H04-BL-001A' }, { identifier: '3700-H04-BL-001B' },
      { identifier: '3700-H04-BL-001C' }, { identifier: '3700-H04-BL-001D' }],
  });
  const rows = byTag([four]);
  ok('строк четыре', rows.length === 4, rows.length);
  ok('в каждой ровно один тег', rows.every(r => (r.tags || []).length === 1));
  ok('код позиции общий', new Set(rows.map(r => r.id)).size === 1);
  const cols = equipmentColumns([four]);
  const table = buildEquipmentExchange([four], cols);
  const tagAt = cols.findIndex(c => c.key === 'tag');
  ok('теги не слиты запятой в одну ячейку',
    table.rows.every(r => !r[tagAt].includes(',')), table.rows.map(r => r[tagAt]));
}

console.log('\nG06. Длительность нагрева — не температура');
{
  // «нагрев 300 с» становился температурой 300 °C с высокой уверенностью:
  // в онтологии «с» означала градусы, а секунд не было вовсе
  ok('«с» сама по себе неоднозначна', unitInfo('с') === null);
  ok('и это названо обеими величинами',
    unitDimensions('с').sort().join(',') === 'duration,temp', unitDimensions('с'));
  ok('поле длительности читает секунды', unitInfoFor('с', 'duration')?.dim === 'duration');
  ok('поле температуры читает градусы', unitInfoFor('с', 'temp')?.dim === 'temp');
  ok('«сек» — однозначно длительность', unitInfo('сек')?.dim === 'duration');
  ok('«°C» — однозначно температура', unitInfo('°c')?.dim === 'temp');
  ok('секунды в минуты переводятся', convert(300, 'сек', 'мин') === 5);
  ok('секунды в градусы — нет', convert(300, 'сек', '°c') === null);
}

console.log('\n§9. Величины, которые нельзя путать');
{
  ok('кВт и кВА — разные размерности',
    unitInfo('квт')?.dim !== unitInfo('ква')?.dim);
  ok('Па и мм вод. ст. переводятся друг в друга',
    Math.abs((convert(1, 'мм вод ст', 'па') || 0) - 9.80665) < 1e-9);
}

console.log(failed ? `\nПРОВАЛОВ: ${failed}` : '\nВСЕ ТЕСТЫ ПРОЙДЕНЫ');
process.exit(failed ? 1 : 0);
