import assert from 'node:assert/strict';
import test from 'node:test';
import type { EquipmentPosition, HvacProject } from '../../src/types/hvac';
import { buildDocFilename, PRELIMINARY_BANNER, PRELIMINARY_NOTE, prepareHovsForm, prepareSpecificationForm } from './forms';
import { buildXlsxBuffer, verifyXlsxBuffer } from './xlsx';
import { buildPdfBuffer, verifyPdfBuffer } from './pdf';

const PROJECT: HvacProject = {
  id: 'proj-30', code: '2026-ОВ-118', name: 'БЦ «Северный парк», корп. 2', city: 'Санкт-Петербург',
  stage: 'Стадия РД', gip: 'А. К. Смирнов', winterDesignTempC: -24, deadline: '2026-12-20',
  curatorName: 'Демо Инженер', systemsSummary: [], description: 'Тестовый проект на 30 позиций',
};

function makePositions(count: number): EquipmentPosition[] {
  return Array.from({ length: count }, (_, idx) => {
    const n = idx + 1;
    const isPrelim = n % 5 === 0;
    return {
      id: `pos-${n}`, projectId: PROJECT.id, systemTag: n % 2 === 0 ? `В${n}` : `П${n}`,
      kind: n % 2 === 0 ? 'Вентилятор крышный радиальный' : 'Приточная установка',
      model: n % 2 === 0 ? `КРОС-6-0${50 + n}` : `ВЕРОСА-300-${100 + n}`,
      series: n % 2 === 0 ? 'КРОС' : 'ВЕРОСА', execution: 'Общепромышленное',
      params: [
        { key: 'airflowM3h', value: 2000 + n * 150, unit: 'м³/ч', source: { kind: 'calc', label: 'Расчёт' } },
        { key: 'pressurePa', value: 250 + n * 10, unit: 'Па', source: { kind: 'calc', label: 'Расчёт' } },
      ],
      qty: 1, unit: 'шт.', massKg: 60 + n * 2, supplier: 'ВЕЗА',
      state: isPrelim ? 'preliminary' : 'selected', verification: isPrelim ? 'auto_ok' : 'verified',
      operatingPoint: { airflowM3h: 2000 + n * 150, pressurePa: 250 + n * 10, motorPowerKw: '1,5 кВт' },
      accessories: n === 1 ? [
        { id: 'acc-1', name: 'Стакан монтажный утеплённый', model: 'СТАМ-071', qty: 1, unit: 'шт.', needed: true, origin: 'module', supplier: 'ВЕЗА', massKg: 34 },
        { id: 'acc-2', name: 'Клапан обратный', model: 'КОП-071', qty: 1, unit: 'шт.', needed: false, origin: 'module', supplier: 'ВЕЗА', massKg: 8 },
      ] : [],
      docs: [],
    };
  });
}

test('R21: выгрузка 30 позиций в XLSX и PDF читается обратно с кириллицей, Изм. и пометками', async () => {
  const positions = makePositions(30);
  assert.equal(buildDocFilename(PROJECT.code, 'spec', 3, 'xlsx', '2026-11-27'), '2026-ОВ-118_Спецификация_Изм3_2026-11-27.xlsx');
  const specForm = prepareSpecificationForm({ project: PROJECT, positions, revision: 3, dateIso: '2026-11-27' });
  assert.equal(specForm.rows.length, 31);
  assert.equal(specForm.stamp.revisionLabel, 'Изм. 3');
  assert.equal(specForm.stamp.preliminaryNotice, PRELIMINARY_BANNER);
  assert.ok(specForm.rows.some((r) => r.note.includes('к поз. 1')));
  assert.ok(specForm.rows.some((r) => r.note.includes(PRELIMINARY_NOTE)));

  const hovsForm = prepareHovsForm({ project: PROJECT, positions, revision: 3, dateIso: '2026-11-27' });
  assert.equal(hovsForm.rows.length, 30);

  const specRead = await verifyXlsxBuffer(await buildXlsxBuffer(specForm));
  assert.equal(specRead.sheetName, 'Спецификация');
  assert.ok(specRead.rowCount >= 35);
  assert.ok(specRead.texts.some((t) => t.includes('Изм. 3')));
  assert.ok(specRead.texts.some((t) => t.includes(PRELIMINARY_NOTE)));

  const hovsRead = await verifyXlsxBuffer(await buildXlsxBuffer(hovsForm));
  assert.equal(hovsRead.sheetName, 'ХОВС');
  assert.ok(hovsRead.texts.some((t) => t.includes('ВЕРОСА-300-101')));

  const specPdfRead = await verifyPdfBuffer(await buildPdfBuffer(specForm));
  assert.ok(specPdfRead.pageCount >= 2);
  assert.ok(specPdfRead.title?.includes('Изм. 3'));
  assert.equal(specPdfRead.subject, PRELIMINARY_BANNER);

  const hovsPdfRead = await verifyPdfBuffer(await buildPdfBuffer(hovsForm));
  assert.ok(hovsPdfRead.pageCount >= 2);
});
