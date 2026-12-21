import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  DEFAULT_PROJECT_FOLDER_TEMPLATE,
  INTERNAL_FOLDER_NAME,
  designerMayAccess,
  isInternalFolderName,
} from './contracts';

const mine = ['p1', 'p2'];

test('шаблон папки проекта содержит внутреннюю папку, помеченную скрытой', () => {
  const internal = DEFAULT_PROJECT_FOLDER_TEMPLATE.filter((f) => f.internal);
  assert.deepEqual(internal.map((f) => f.name), [INTERNAL_FOLDER_NAME]);
  assert.ok(DEFAULT_PROJECT_FOLDER_TEMPLATE.length > 1);
});

test('проектировщик видит свои проекты и обычные подпапки', () => {
  assert.equal(designerMayAccess('p1', mine), true);
  assert.equal(designerMayAccess('p1/Расчёты', mine), true);
  assert.equal(designerMayAccess('p2/Документы/КП.pdf', mine), true);
  assert.equal(designerMayAccess('p1\\Расчёты\\a.xlsx', mine), true);
  assert.equal(designerMayAccess('p1/Расчёты/', mine), true);
});

test('чужой проект и пустой путь — нет', () => {
  assert.equal(designerMayAccess('p3/Расчёты', mine), false);
  assert.equal(designerMayAccess('', mine), false);
  assert.equal(designerMayAccess('p1', []), false);
  assert.equal(designerMayAccess('Расчёты', mine), false);
});

test('«ВЕЗА (внутреннее)» — никогда, на любой глубине и в любой записи', () => {
  assert.equal(designerMayAccess('p1/ВЕЗА (внутреннее)', mine), false);
  assert.equal(designerMayAccess('p1/ВЕЗА (внутреннее)/цены.xlsx', mine), false);
  assert.equal(designerMayAccess('p1/Документы/ВЕЗА (внутреннее)/x', mine), false);
  assert.equal(designerMayAccess('p1/веза  (Внутреннее)', mine), false);
  assert.equal(designerMayAccess('p1\\ВЕЗА (внутреннее)\\x', mine), false);
  assert.equal(isInternalFolderName('ВЕЗА (внутреннее)'.normalize('NFD')), true);
});

test('обход через .. и пустые сегменты — нет', () => {
  assert.equal(designerMayAccess('p1/../p3/x', mine), false);
  assert.equal(designerMayAccess('p1/Расчёты/../ВЕЗА (внутреннее)', mine), false);
  assert.equal(designerMayAccess('p1//Расчёты', mine), false);
  assert.equal(designerMayAccess('./p1', mine), false);
});
