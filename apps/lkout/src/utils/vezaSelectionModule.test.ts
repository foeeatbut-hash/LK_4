import test from 'node:test';
import assert from 'node:assert/strict';
import { VEZA_CATALOG } from '../data/seedData';
import {
  acceptSelectionVariant,
  createRequirementFromCalc,
  fetchCabinetBootstrap,
  reopenStaleRequirement,
  resetMockDb,
  saveCalculation,
  setApiSimConfig,
} from '../api/local';
import {
  buildPositionFromSelection,
  runVezaSelectionModule,
} from './vezaSelectionModule';

test('VEZA selection module contract returns ranked variants with reasons, accessories, docs, and versions', () => {
  const req = {
    id: 'req-test-p1',
    projectId: 'proj-nevsky',
    systemTag: 'П1',
    category: 'ahu',
    revision: 1,
    params: [
      {
        key: 'airflowM3h',
        value: 6500,
        unit: 'м³/ч',
        source: { kind: 'calc' as const, refId: 'calc-1', revision: 2, label: 'Аэродинамика · ред. 2' },
      },
      {
        key: 'pressurePa',
        value: 340,
        unit: 'Па',
        source: { kind: 'calc' as const, refId: 'calc-1', revision: 2, label: 'Аэродинамика · ред. 2' },
      },
    ],
    limits: ['Предел шума в помещении ≤ 40 дБА'],
    state: 'waiting' as const,
    sourceCalcId: 'calc-1',
    sourceCalcTitle: 'Аэродинамика сети',
    sourceCalcRevision: 2,
  };

  const resp = runVezaSelectionModule({ requirement: req }, VEZA_CATALOG);
  assert.equal(resp.moduleId, 'verosa-web');
  assert.ok(resp.moduleVersion.startsWith('v'));
  assert.ok(resp.catalogVersion.length >= 4);
  assert.ok(resp.variants.length >= 1, 'should return at least one catalog variant');

  const top = resp.variants[0];
  assert.equal(top.recommended, true);
  assert.ok(top.reason.length > 10, 'variant must include an engineering reason');
  assert.ok(top.accessories.length >= 3, 'AHU module should return accessories');
  assert.ok(top.docs.some((d) => d.kind === 'pdf'), 'should include PDF selection sheet');
  assert.ok(top.docs.some((d) => d.kind === 'rfa' || d.kind === 'dwg'), 'should include BIM/CAD docs');

  const position = buildPositionFromSelection({
    requirement: req,
    moduleResponse: resp,
    variant: top,
  });
  assert.equal(position.systemTag, 'П1');
  assert.equal(position.requirementId, 'req-test-p1');
  assert.equal(position.requirementRevision, 1);
  assert.equal(position.sourceCalcId, 'calc-1');
  assert.equal(position.sourceCalcRevision, 2);
  assert.equal(position.moduleVersion, resp.moduleVersion);
  assert.equal(position.catalogVersion, resp.catalogVersion);
  assert.equal(position.state, 'selected');
});

test('Step 1.6 API: calc -> requirement -> position remembers revision, and calc update marks requirement & position stale', async () => {
  setApiSimConfig({ latencyMs: 0, errorRate: 0 });
  resetMockDb();

  // 1. Create requirement from Aerodynamics П1 (calc-1 rev 2)
  const req = await createRequirementFromCalc({
    projectId: 'proj-nevsky',
    systemTag: 'П1',
    category: 'ahu',
    airflowM3h: 6500,
    pressurePa: 340,
    sourceCalcId: 'calc-1',
    sourceCalcTitle: 'Магистраль П1 (офисная часть 2–5 эт.)',
    sourceCalcRevision: 2,
  });
  assert.equal(req.systemTag, 'П1');
  assert.equal(req.revision, 1);
  assert.equal(req.state, 'waiting');

  // 2. Accept top module variant -> Position П1 created with full traceability
  const moduleResp = runVezaSelectionModule({ requirement: req }, VEZA_CATALOG);
  const { requirement: reqAfter, position } = await acceptSelectionVariant({
    requirementId: req.id,
    unitId: moduleResp.variants[0].unitId,
  });
  assert.equal(reqAfter.state, 'selected');
  assert.equal(reqAfter.positionId, position.id);
  assert.equal(position.requirementId, req.id);
  assert.equal(position.requirementRevision, 1);
  assert.equal(position.sourceCalcId, 'calc-1');
  assert.equal(position.sourceCalcRevision, 2);
  assert.equal(position.state, 'selected');

  // 3. Updating source calc-1 to rev 3 marks both Requirement and Position as stale
  const bootBefore = await fetchCabinetBootstrap();
  const calc1 = bootBefore.calculations.find((c) => c.id === 'calc-1');
  assert.ok(calc1);
  await saveCalculation({
    ...calc1,
    airflowM3h: 7100,
    estimatedPressurePa: 390,
    summary: 'Обновлено: L = 7 100 м³/ч, Pсв = 390 Па',
  });

  const bootAfter = await fetchCabinetBootstrap();
  const staleReq = bootAfter.requirements.find((r) => r.id === req.id);
  const stalePos = bootAfter.positions.find((p) => p.id === position.id);
  assert.equal(staleReq?.state, 'stale');
  assert.equal(stalePos?.state, 'stale');
  assert.ok(stalePos?.staleReason?.includes('ред. 3'));

  // 4. Reopening stale requirement syncs new airflow/pressure and bumps requirement revision to 2
  const syncedReq = await reopenStaleRequirement(req.id);
  assert.equal(syncedReq.state, 'waiting');
  assert.equal(syncedReq.revision, 2);
  assert.equal(syncedReq.sourceCalcRevision, 3);
  const syncedL = syncedReq.params.find((p) => p.key === 'airflowM3h')?.value;
  assert.equal(syncedL, 7100);
});
