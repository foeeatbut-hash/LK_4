import test from 'node:test';
import assert from 'node:assert/strict';
import { CATALOG_SNAPSHOT } from '@veza/selection';
import { VEZA_CATALOG } from '../data/seedData';
import {
  acceptSelectionVariant,
  createRequirementFromCalc,
  resetMockDb,
  setApiSimConfig,
} from '../api/local';
import type { Requirement } from '../types/hvac';
import { selectVezaUnits } from './hvacCalculations';
import { programCatalogUnits, programForRequirement } from './vezaProgramAdapter';
import { buildPositionFromSelection, runVezaSelectionModule } from './vezaSelectionModule';

const src = { kind: 'manual' as const, label: 'введено вручную' };

function req(category: string, params: Record<string, number>, extra: Partial<Requirement> = {}): Requirement {
  return {
    id: `req-${category}`,
    projectId: 'proj-nevsky',
    systemTag: 'В1',
    category,
    revision: 1,
    params: Object.entries(params).map(([key, value]) => ({ key, value, source: src })),
    limits: [],
    state: 'waiting',
    ...extra,
  };
}

test('вентилятор: подбор идёт по программе ОСА, вариант ссылается на страницу каталога', () => {
  const resp = runVezaSelectionModule({ requirement: req('fan', { airflowM3h: 20_000, pressurePa: 600 }) }, VEZA_CATALOG);
  assert.equal(resp.moduleId, 'osa-axial');
  assert.equal(resp.isExample, false);
  assert.equal(resp.estimated, true);
  assert.match(resp.catalogEdition, /июнь 2024/);
  const top = resp.variants[0]!;
  assert.equal(top.model, 'ОСА 300-063/Б-52-Н-01100/2-У1-01'); // стр. 21 PDF, кривая 6
  assert.equal(top.sourcePage, 21);
  assert.equal(top.estimated, true);
  assert.ok(top.resultHash && top.resultHash.length === 14);
  assert.ok(top.keyValues!.some((k) => k.exact) && top.keyValues!.some((k) => !k.exact));
  assert.ok(top.docs.some((d) => d.url.includes('page=21')));
  assert.equal(top.operatingPoint.motorPowerKw, '11 кВт');
});

test('ВЕРОСА остаётся примером данных, а не расчётом по каталогу', () => {
  const resp = runVezaSelectionModule({ requirement: req('ahu', { airflowM3h: 6_500, pressurePa: 340 }) }, VEZA_CATALOG);
  assert.equal(resp.moduleId, 'verosa-web');
  assert.equal(resp.isExample, true);
  assert.ok(resp.variants.length > 0);
});

test('вентилятор без давления: программа просит давление, вариантов нет', () => {
  const resp = runVezaSelectionModule({ requirement: req('fan', { airflowM3h: 8_000 }) }, VEZA_CATALOG);
  assert.equal(resp.variants.length, 0);
  assert.match(resp.warnings.join(' '), /Не указано поле/);
});

test('клапан: вид программы определяется по требованию', () => {
  assert.equal(programForRequirement(req('valve', { airflowM3h: 3000 }), 'valve'), 'air-valve');
  assert.equal(programForRequirement(req('valve', { airflowM3h: 3000 }, { title: 'Клапан КПУ-1Н EI 90' }), 'valve'), 'fire-valve');
  assert.equal(programForRequirement(req('valve', { airflowM3h: 3000 }, { title: 'Обратный клапан на вытяжке' }), 'valve'), 'check-valve');
  const fire = runVezaSelectionModule(
    { requirement: req('valve', { airflowM3h: 3000 }, { title: 'Клапан противопожарный EI 90' }) },
    VEZA_CATALOG,
  );
  assert.equal(fire.moduleId, 'fire-valve');
  assert.ok(fire.variants.every((v) => v.traits?.fireResistant === true));
});

test('нагреватель: оценочный подбор, оценка видна в ответе', () => {
  const resp = runVezaSelectionModule({ requirement: req('heater', { airflowM3h: 10_000, heatKw: 150 }) }, VEZA_CATALOG);
  assert.equal(resp.moduleId, 'hemah-heater');
  assert.ok(resp.variants.length > 0);
  assert.ok(resp.variants.every((v) => v.estimated));
});

test('каталог кабинета: вентиляторы, клапаны и нагреватели — из снимка, придуманных моделей нет', () => {
  const nonAhu = VEZA_CATALOG.filter((u) => u.category !== 'ahu');
  assert.deepEqual(nonAhu.map((u) => u.id), programCatalogUnits().map((u) => u.id));
  assert.ok(nonAhu.every((u) => !/ВРАН|AeroBlast|ВРАВ|КРОС-5,6/.test(u.model)));
  assert.equal(nonAhu.filter((u) => u.category === 'fan').length, CATALOG_SNAPSHOT.osa.sizes.length);
  // Ручной просмотр каталога находит ОСА по расходу и давлению.
  const found = selectVezaUnits(VEZA_CATALOG, { category: 'fan', airflowM3h: 20_000, pressurePa: 600 });
  assert.ok(found.length > 0 && found.every((m) => m.unit.series === 'ОСА 300/301'));
});

test('позиция из программы помнит версию программы, издание каталога и хэш результата', () => {
  const r = req('fan', { airflowM3h: 20_000, pressurePa: 600 });
  const resp = runVezaSelectionModule({ requirement: r }, VEZA_CATALOG);
  const pos = buildPositionFromSelection({ requirement: r, moduleResponse: resp, variant: resp.variants[0]! });
  assert.equal(pos.moduleId, 'osa-axial');
  assert.equal(pos.catalogVersion, resp.catalogEdition);
  assert.equal(pos.resultHash, resp.variants[0]!.resultHash);
  assert.equal(pos.estimated, true);
  // Оценочный подбор не выдаётся за точный.
  assert.equal(pos.state, 'preliminary');
  // Хэш другой при другой точке.
  const r2 = req('fan', { airflowM3h: 21_000, pressurePa: 600 });
  const resp2 = runVezaSelectionModule({ requirement: r2 }, VEZA_CATALOG);
  assert.notEqual(resp2.variants[0]!.resultHash, resp.variants[0]!.resultHash);
});

test('API: вентиляторное требование принимается в позицию с моделью каталога ОСА', async () => {
  setApiSimConfig({ latencyMs: 0, errorRate: 0 });
  resetMockDb();
  const created = await createRequirementFromCalc({
    projectId: 'proj-nevsky',
    systemTag: 'В1',
    category: 'fan',
    airflowM3h: 20_000,
    pressurePa: 600,
  });
  const top = runVezaSelectionModule({ requirement: created }, VEZA_CATALOG).variants[0]!;
  const { position } = await acceptSelectionVariant({ requirementId: created.id, unitId: top.unitId });
  assert.equal(position.model, top.model);
  assert.match(position.model ?? '', /^ОСА 300-063/);
  assert.equal(position.moduleId, 'osa-axial');
  assert.equal(position.state, 'preliminary');
});
