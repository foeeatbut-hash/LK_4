/**
 * Перечень «Поле: было → стало» при отказе по версии (решение владельца).
 *
 * Без браузера и службы: сравнение src/lib/recordChanges.ts на голых объектах.
 *
 * Запуск: npx tsx scripts/test-record-changes.ts
 */
import assert from 'node:assert/strict';
import { changesBetween, shownValue, EMPTY_SHOWN } from '../src/lib/recordChanges';

let passed = 0;
const same = (name: string, actual: unknown, expected: unknown) => { assert.deepEqual(actual, expected, name); passed++; console.log(`  ✓ ${name}`); };

console.log('1. Общее сравнение');
same('записи равны — перечня нет', changesBetween({ a: 1 }, { a: 1 }, [{ label: 'А', value: (r) => r.a }]), []);
same('простое поле: было и стало', changesBetween({ a: 'x' }, { a: 'y' }, [{ label: 'А', value: (r) => r.a }]), [{ label: 'А', was: 'x', now: 'y' }]);
same('пустое — прочерк, в обе стороны', changesBetween({ a: '' }, { a: 'y' }, [{ label: 'А', value: (r) => r.a }]), [{ label: 'А', was: EMPTY_SHOWN, now: 'y' }]);
same('пробелы вокруг значения — не изменение', changesBetween({ a: ' x ' }, { a: 'x' }, [{ label: 'А', value: (r) => r.a }]), []);
same('число 0 — значение, а не пусто', changesBetween({ a: 0 }, { a: null }, [{ label: 'А', value: (r) => r.a }]), [{ label: 'А', was: '0', now: EMPTY_SHOWN }]);
same('значения для показа', [shownValue(null), shownValue(undefined), shownValue('  '), shownValue(true), shownValue(false), shownValue([1, 'b']), shownValue([])], [EMPTY_SHOWN, EMPTY_SHOWN, EMPTY_SHOWN, 'да', 'нет', '1, b', EMPTY_SHOWN]);
same('нет показанной записи или текущей — сравнивать нечего', [changesBetween(null, { a: 1 }, [{ label: 'А', value: (r) => r.a }]), changesBetween({ a: 1 }, null, [{ label: 'А', value: (r) => r.a }]), changesBetween('x', {}, [])], [[], [], []]);
same('развёрнутое поле: одна строка на изменённую', changesBetween(
  { list: [1, 2] }, { list: [1, 3, 4] },
  [{ label: 'Список', rows: (r) => r.list.map((n: number) => ({ label: `№${n}`, value: 'есть' })) }],
), [{ label: '№2', was: 'есть', now: EMPTY_SHOWN }, { label: '№3', was: EMPTY_SHOWN, now: 'есть' }, { label: '№4', was: EMPTY_SHOWN, now: 'есть' }]);
same('правило без полей не даёт перечня', changesBetween({ a: 1 }, { a: 2 }, []), []);

console.log(`\nПройдено проверок: ${passed}`);
