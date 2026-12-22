/** Повторный ввоз расчёта «Изменять сразу» не стирает группу «КИП», которую ведёт инженер в E3Flux. */
import assert from 'node:assert/strict';
import { specsKeepingKip } from '../server/equipmentImport';
import { kipOf, withKip } from '../e3/attributeUpload';

const group = (title: string, value: string) => ({ title, params: [{ key: 'Расход', value, unit: 'м³/ч' }] }) as any;
const before = withKip(JSON.stringify({ groups: [group('Вентилятор', '1000')] }), [{ attr: 'Сигнал', after: '4-20 мА' }]);
const file = JSON.stringify({ groups: [group('Вентилятор', '1200')] });

const after = specsKeepingKip(JSON.parse(before).groups, file);
assert.equal(kipOf(after)['Сигнал'], '4-20 мА', 'значение КИП осталось');
assert.equal(JSON.parse(after).groups[0].params[0].value, '1200', 'расчётное значение взято из файла');
assert.equal(JSON.parse(after).groups.length, 2, 'лишних групп нет');
assert.equal(specsKeepingKip([group('Вентилятор', '1')], file), file, 'без КИП характеристики пишутся как в файле');
console.log('4 проверки пройдено');
