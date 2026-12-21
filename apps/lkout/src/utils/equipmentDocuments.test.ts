import test from 'node:test';
import assert from 'node:assert/strict';
import type { EquipmentPosition, HvacProject, SelectionRequest } from '../types/hvac';
import {
  buildHovsRows,
  buildSpecificationRows,
  buildUnifiedProjectPositions,
  computeRequestRevisionDiff,
  generateHovsExcelHtml,
  generateSpecExcelHtml,
} from './equipmentDocuments';

const PROJECT: HvacProject = {
  id: 'proj-1',
  name: 'БЦ «Невский Квартал»',
  code: '2026-ОВ-118',
  city: 'Санкт-Петербург',
  stage: 'Стадия П',
  winterDesignTempC: -24,
  deadline: '2026-12-18',
  curatorName: 'Демо Инженер',
  systemsSummary: ['П1', 'В2'],
  description: 'Тест',
};

const ROOF_FAN_POS: EquipmentPosition = {
  id: 'pos-v2',
  projectId: 'proj-1',
  systemTag: 'В2',
  kind: 'Вентилятор крышный радиальный',
  model: 'КРОС-6-071',
  series: 'КРОС',
  execution: 'Уличное (У1)',
  params: [
    { key: 'airflowM3h', value: 4500, unit: 'м³/ч', source: { kind: 'calc', label: 'Аэродинамика В2' } },
    { key: 'pressurePa', value: 380, unit: 'Па', source: { kind: 'calc', label: 'Аэродинамика В2' } },
  ],
  qty: 1,
  unit: 'шт.',
  massKg: 94,
  supplier: 'ВЕЗА',
  state: 'selected',
  verification: 'verified',
  operatingPoint: {
    airflowM3h: 4500,
    pressurePa: 380,
    motorPowerKw: '1,1 кВт',
    noiseDbA: 64,
  },
  accessories: [
    {
      id: 'acc-cup-1',
      name: 'Стакан монтажный утеплённый',
      model: 'СТАМ-071',
      qty: 1,
      unit: 'шт.',
      needed: true,
      origin: 'module',
      supplier: 'ВЕЗА',
      massKg: 38,
    },
    {
      id: 'acc-valve-1',
      name: 'Клапан обратный КОП',
      model: 'КОП-071',
      qty: 1,
      unit: 'шт.',
      needed: false, // unchecked by designer — must NOT appear in specification
      origin: 'module',
      supplier: 'ВЕЗА',
      massKg: 9,
    },
  ],
  docs: [],
};

test('Step 1.9 acceptance: roof fan appears as ONE system row in HOVS and WITH mounting cup "к поз. N" in Specification', () => {
  const hovs = buildHovsRows({
    project: PROJECT,
    positions: [ROOF_FAN_POS],
    systems: [],
    rooms: [],
    calculations: [],
  });
  assert.equal(hovs.length, 1);
  assert.equal(hovs[0].systemTag, 'В2');
  assert.equal(hovs[0].unit?.value, 'КРОС-6-071');
  assert.equal(hovs[0].fan.L?.value, 4500);

  const spec = buildSpecificationRows([ROOF_FAN_POS]);
  // 1 parent row + 1 checked accessory (unchecked КОП excluded)
  assert.equal(spec.length, 2);
  assert.equal(spec[0].pos, '1');
  assert.equal(spec[0].isAccessory, false);
  assert.equal(spec[0].typeMark, 'КРОС-6-071');

  assert.equal(spec[1].pos, '1.1');
  assert.equal(spec[1].isAccessory, true);
  assert.equal(spec[1].typeMark, 'СТАМ-071');
  assert.ok(spec[1].note.includes('к поз. 1'));

  // Excel HTML generators escape & render valid tables
  const hovsHtml = generateHovsExcelHtml(PROJECT, hovs);
  const specHtml = generateSpecExcelHtml(PROJECT, spec);
  assert.ok(hovsHtml.includes('ГОСТ 21.602-2016'));
  assert.ok(hovsHtml.includes('КРОС-6-071'));
  assert.ok(specHtml.includes('ГОСТ 21.110-2013'));
  assert.ok(specHtml.includes('к поз. 1'));
});

test('buildUnifiedProjectPositions deduplicates by systemTag and computeRequestRevisionDiff lists changes', () => {
  const req: SelectionRequest = {
    id: 'req-1',
    code: 'ЗВ-2026-0418',
    title: 'Заявка тест',
    projectId: 'proj-1',
    status: 'draft',
    allowPartialData: true,
    createdAt: '2026-11-24T08:00:00.000Z',
    updatedAt: '2026-11-24T09:00:00.000Z',
    engineerNote: '',
    items: [
      { id: 'i1', systemTag: 'В2', category: 'fan', airflowM3h: 4500, quantity: 1 }, // duplicate of ROOF_FAN_POS
      { id: 'i2', systemTag: 'П3', category: 'ahu', airflowM3h: 3200, quantity: 1 }, // new draft position
    ],
  };

  const unified = buildUnifiedProjectPositions('proj-1', [ROOF_FAN_POS], [req]);
  assert.equal(unified.length, 2);
  const tags = unified.map((u) => u.systemTag);
  assert.ok(tags.includes('В2'));
  assert.ok(tags.includes('П3'));
  const p3 = unified.find((u) => u.systemTag === 'П3');
  assert.equal(p3?.state, 'draft');

  const diff = computeRequestRevisionDiff(req.items, [
    { ...req.items[0], pressurePa: 410 },
    { ...req.items[1], airflowM3h: 3600 },
  ]);
  assert.equal(diff.length, 2);
  assert.ok(diff[0].includes('В2') && diff[0].includes('410'));
  assert.ok(diff[1].includes('П3') && diff[1].includes('3600'));
});
