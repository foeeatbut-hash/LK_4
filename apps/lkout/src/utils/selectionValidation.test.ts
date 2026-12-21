import test from 'node:test';
import assert from 'node:assert/strict';
import type { EquipmentPosition, HvacProject } from '../types/hvac';
import {
  canPositionEnterKp,
  evaluateKpReadiness,
  evaluatePositionValidation,
  sortEngineerReviewQueue,
} from './selectionValidation';

const SAMPLE_PROJECT: HvacProject = {
  id: 'proj-test',
  name: 'БЦ Тест',
  city: 'Санкт-Петербург',
  stage: 'Стадия П',
  winterDesignTempC: -24,
  deadline: '2026-12-20',
  curatorName: 'Демо Инженер',
  systemsSummary: ['П1', 'ДУ1'],
  description: 'Тест',
  settings: {
    climate: {
      winterC: -24,
      summerA: { t: 22.8, i: 49 },
      summerB: { t: 25.1, i: 52.8 },
      pressureKPa: 101.2,
      altitudeM: 12,
      source: 'СП 131',
    },
    indoor: {
      Офис: { tWinter: 20, tSummer: 24, noiseDbA: 40 },
    },
    rules: [{ key: 'pressureReservePct', label: 'Запас по напору', value: 10, unit: '%', setBy: 'Тест', at: '2026-11-01' }],
    milestones: [],
    color: '#1A7F37',
  },
};

function makeStandardPosition(overrides: Partial<EquipmentPosition> = {}): EquipmentPosition {
  return {
    id: 'pos-std-1',
    projectId: 'proj-test',
    systemTag: 'П1',
    kind: 'Приточная установка ВЕРОСА',
    model: 'ВЕРОСА-300-075',
    execution: 'Общепромышленное',
    params: [
      { key: 'airflowM3h', value: 6500, unit: 'м³/ч', source: { kind: 'calc', label: 'Аэродинамика' } },
      { key: 'pressurePa', value: 420, unit: 'Па', source: { kind: 'calc', label: 'Аэродинамика' } },
    ],
    qty: 1,
    unit: 'шт.',
    supplier: 'ВЕЗА',
    state: 'selected',
    operatingPoint: {
      airflowM3h: 6500,
      pressurePa: 420,
      loadPercent: 72,
      motorPowerKw: '3,0 кВт',
      noiseDbA: 58,
    },
    accessories: [
      { id: 'acc-1', name: 'Шкаф автоматики ШАУ', qty: 1, unit: 'компл.', needed: true, origin: 'module', supplier: 'ВЕЗА' },
      { id: 'acc-2', name: 'Шумоглушитель ГТП', qty: 1, unit: 'шт.', needed: true, origin: 'module', supplier: 'ВЕЗА' },
    ],
    docs: [],
    ...overrides,
  };
}

test('Step 1.7 policy=full queues even clean standard position and blocks KP until engineer verifies', () => {
  const pos = makeStandardPosition();
  const record = evaluatePositionValidation(pos, SAMPLE_PROJECT, 'full', {
    nowIso: '2026-11-24T10:00:00.000Z',
  });

  assert.equal(record.autoStatus, 'auto_ok');
  assert.equal(record.status, 'queued');
  assert.ok(record.dueAt);

  const posQueued: EquipmentPosition = { ...pos, verification: record.status, verificationRecord: record };
  assert.equal(canPositionEnterKp(posQueued, 'full').allowed, false);
  assert.equal(evaluateKpReadiness([posQueued], 'full').ready, false);

  const posVerified: EquipmentPosition = {
    ...posQueued,
    verification: 'verified',
    verificationRecord: { ...record, status: 'verified', reviewedBy: 'Демо Инженер' },
  };
  assert.equal(canPositionEnterKp(posVerified, 'full').allowed, true);
  assert.equal(evaluateKpReadiness([posVerified], 'full').ready, true);
});

test('Step 1.7 policy=risk passes clean standard unit automatically, but ALWAYS queues smoke/ДУ, large units, and preliminary selections', () => {
  // Clean standard unit -> auto_ok (NOT queued)
  const cleanPos = makeStandardPosition();
  const cleanRec = evaluatePositionValidation(cleanPos, SAMPLE_PROJECT, 'risk', {
    sampleRoll: 0.9,
    nowIso: '2026-11-24T10:00:00.000Z',
  });
  assert.equal(cleanRec.status, 'auto_ok');
  assert.equal(cleanRec.riskReasons.length, 0);
  assert.equal(
    canPositionEnterKp({ ...cleanPos, verification: cleanRec.status, verificationRecord: cleanRec }, 'risk').allowed,
    true,
  );

  // Smoke exhaust ДУ1 -> ALWAYS queued under risk
  const smokePos = makeStandardPosition({
    id: 'pos-du1',
    systemTag: 'ДУ1',
    kind: 'Вентилятор дымоудаления',
    model: 'КРОС-ДУ-071',
    execution: 'Дымоудаление (ДУ)',
    accessories: [
      { id: 'acc-cup', name: 'Стакан монтажный СТАМ-071', qty: 1, unit: 'шт.', needed: true, origin: 'module', supplier: 'ВЕЗА' },
    ],
  });
  const smokeRec = evaluatePositionValidation(smokePos, SAMPLE_PROJECT, 'risk', {
    sampleRoll: 0.9,
  });
  assert.equal(smokeRec.status, 'queued');
  assert.ok(smokeRec.riskReasons.some((r) => r.includes('Противодымная')));

  // Large unit >= 15 000 m³/h -> ALWAYS queued under risk
  const largePos = makeStandardPosition({
    id: 'pos-large',
    systemTag: 'П3',
    operatingPoint: { airflowM3h: 18500, pressurePa: 520, loadPercent: 76, noiseDbA: 60 },
  });
  const largeRec = evaluatePositionValidation(largePos, SAMPLE_PROJECT, 'risk', {
    sampleRoll: 0.9,
  });
  assert.equal(largeRec.status, 'queued');
  assert.ok(largeRec.riskReasons.some((r) => r.includes('Крупная установка')));

  // Queue sorter puts smoke/ДУ ahead of standard queued items
  const queue = sortEngineerReviewQueue([
    { ...largePos, verification: largeRec.status, verificationRecord: largeRec },
    { ...smokePos, verification: smokeRec.status, verificationRecord: smokeRec },
  ]);
  assert.equal(queue[0].systemTag, 'ДУ1');
});
