import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CALC_PROGRAMS,
  ESTIMATE_SOURCE,
  MANUAL_SOURCE,
  buildInitialFieldsForProgram,
  deriveCalcMode,
  deriveCalcState,
  detachFieldSourcesForCalc,
  detectSourceDrifts,
  fieldsToValueMap,
  getCalcProgramById,
  getCompatibleSourcesForField,
  parseCalcTableExcelBlock,
  parseFieldInputWithUnits,
  type CalcContext,
} from './calcCore';
import {
  applyCalculationToSystem,
  archiveCalculation,
  detachCalculationFromChain,
  fetchCabinetBootstrap,
  resetMockDb,
  saveCalculation,
  saveProjectSystems,
  setApiSimConfig,
  switchCurrentUser,
} from '../api/local';
import type { CalcField } from '../types/hvac';

test('parseFieldInputWithUnits handles Russian decimals, thousands, unit conversions, and invalid input', () => {
  assert.equal(parseFieldInputWithUnits('4,5 тыс м3/ч', 'airflow'), 4500);
  assert.equal(parseFieldInputWithUnits('6 500 м³/ч', 'airflow'), 6500);
  assert.equal(parseFieldInputWithUnits('1000 л/с', 'airflow'), 3600);
  assert.equal(parseFieldInputWithUnits('1,25 кПа', 'pressure'), 1250);
  assert.equal(parseFieldInputWithUnits('−24 °C', 'temp'), -24);
  assert.equal(parseFieldInputWithUnits('3,4 м', 'length'), 3.4);
  assert.equal(parseFieldInputWithUnits('0,6 м', 'dimension'), 600);
  assert.equal(parseFieldInputWithUnits('—', 'airflow'), null);
  assert.equal(parseFieldInputWithUnits('abc', 'airflow'), null);
});

test('parseFieldInputWithUnits: mixed separators and mm Hg', () => {
  assert.equal(parseFieldInputWithUnits('1.234,5', 'airflow'), 1234.5);
  assert.equal(parseFieldInputWithUnits('1,234.5', 'airflow'), 1234.5);
  assert.equal(parseFieldInputWithUnits('1.234.567', 'airflow'), 1234567);
  assert.equal(parseFieldInputWithUnits('4,5', 'airflow'), 4.5);
  // 750 мм рт. ст. = 99,99 кПа
  const baro = parseFieldInputWithUnits('750 мм рт. ст.', 'baro');
  assert.ok(baro !== null && Math.abs(baro - 99.992) < 0.01);
});

test('heatCool program: new calculations use 20 °C air basis, saved ones keep the legacy mean density', async () => {
  const heat = getCalcProgramById('heatCool');
  assert.ok(heat.fields.some((f) => f.key === 'airflowBasis' && f.defaultValue === 'standard'));
  const base = {
    mode: 'heating',
    airflowM3h: 4500,
    outdoorTempC: -19,
    supplyTempC: 18,
    coolantPreset: 'water_95_70',
    waterSupplyC: 95,
    waterReturnC: 70,
  };
  const ctx = { project: undefined, systemTag: 'П1', rooms: [], systems: [], calculations: [], catalog: [] } as unknown as CalcContext;
  const fresh = heat.compute({ ...base, airflowBasis: 'standard' }, [], ctx);
  const legacy = heat.compute(base, [], ctx);
  const kw = (r: typeof fresh) => r.outputs.find((o) => o.key === 'thermalPowerKw')!.value as number;
  assert.ok(Math.abs(kw(fresh) - 55.97) < 0.1);
  assert.ok(kw(legacy) > 59 && kw(legacy) < 61); // ρ при −0,5 °C
});

test('deriveCalcMode and deriveCalcState follow TZ-2 §2.2 and §2.4 rules', () => {
  const manualFields: CalcField[] = [
    { key: 'airflowM3h', value: 4500, unit: 'м³/ч', source: { ...MANUAL_SOURCE } },
  ];
  const linkedFields: CalcField[] = [
    {
      key: 'airflowM3h',
      value: 4500,
      unit: 'м³/ч',
      source: { kind: 'system', refId: 'sys-p1', label: 'система П1' },
    },
  ];
  const estimateFields: CalcField[] = [
    {
      key: 'airflowM3h',
      value: 4500,
      unit: 'м³/ч',
      source: { ...ESTIMATE_SOURCE },
      estimated: true,
    },
  ];

  assert.equal(deriveCalcMode(null, manualFields), 'quick');
  assert.equal(deriveCalcMode('proj-nevsky', manualFields), 'project');
  assert.equal(deriveCalcMode('proj-nevsky', linkedFields), 'linked');

  assert.equal(
    deriveCalcState({
      hasSavedRevision: false,
      isDirty: true,
      drifts: [],
      fields: manualFields,
    }),
    'draft',
  );
  assert.equal(
    deriveCalcState({
      hasSavedRevision: true,
      isDirty: false,
      drifts: [],
      fields: linkedFields,
    }),
    'actual',
  );
  assert.equal(
    deriveCalcState({
      hasSavedRevision: true,
      isDirty: false,
      drifts: [],
      fields: estimateFields,
    }),
    'preliminary',
  );
  assert.equal(
    deriveCalcState({
      hasSavedRevision: true,
      isDirty: false,
      drifts: [
        {
          fieldKey: 'airflowM3h',
          fieldLabel: 'Расход воздуха L',
          fromValue: 6500,
          toValue: 7200,
          unit: 'м³/ч',
          source: { kind: 'system', refId: 'sys-p1', label: 'система П1' },
        },
      ],
      fields: linkedFields,
    }),
    'stale',
  );
  assert.equal(
    deriveCalcState({
      archived: true,
      hasSavedRevision: true,
      isDirty: false,
      drifts: [],
      fields: linkedFields,
    }),
    'archived',
  );
});

test('getCompatibleSourcesForField filters strictly by unit family and detectSourceDrifts flags live changes', async () => {
  resetMockDb();
  setApiSimConfig({ latencyMs: 0 });
  const boot = await fetchCabinetBootstrap();
  const project = boot.projects[0];
  const ctx: CalcContext = {
    project,
    systemTag: 'П1',
    rooms: boot.rooms,
    systems: boot.systems,
    calculations: boot.calculations,
    catalog: boot.catalog,
  };

  const airflowSources = getCompatibleSourcesForField('airflow', ctx);
  assert.ok(airflowSources.length > 0);
  assert.ok(airflowSources.every((s) => s.unit === 'м³/ч'));

  const tempSources = getCompatibleSourcesForField('temp', ctx);
  assert.ok(tempSources.length > 0);
  assert.ok(tempSources.every((s) => s.unit === '°C'));

  const aero = getCalcProgramById('aero');
  const fields: CalcField[] = [
    {
      key: 'airflowM3h',
      value: 5000, // stale compared to sys-p1 live value 6500
      unit: 'м³/ч',
      source: { kind: 'system', refId: 'sys-nevsky-p1', label: 'система П1' },
    },
  ];
  const drifts = detectSourceDrifts(fields, aero.fields, ctx);
  assert.equal(drifts.length, 1);
  assert.equal(drifts[0].fromValue, 5000);
  assert.equal(drifts[0].toValue, 6500);
});

test('parseCalcTableExcelBlock parses TSV with Russian commas and shorthand units', () => {
  const airEx = getCalcProgramById('airExchange');
  assert.ok(airEx.tableSpec);
  const { rows } = parseCalcTableExcelBlock(airEx.tableSpec.sampleTsv, airEx.tableSpec);
  assert.equal(rows.length, 3);
  assert.equal(rows[0].no, '201');
  assert.equal(rows[0].areaM2, 180);
  assert.equal(rows[0].heightM, 3.4);
  assert.equal(rows[0].people, 32);

  const aero = getCalcProgramById('aero');
  assert.ok(aero.tableSpec);
  const aeroParsed = parseCalcTableExcelBlock(aero.tableSpec.sampleTsv, aero.tableSpec);
  assert.equal(aeroParsed.rows.length, 4);
  assert.equal(aeroParsed.rows[0].airflow, 4500);
  assert.equal(aeroParsed.rows[0].size, '600×400');
  assert.equal(aeroParsed.rows[3].branch, 'О1');
});

test('declarative program registry computes formulas, project rule checks, i-d diagram, and explicit errors', async () => {
  resetMockDb();
  setApiSimConfig({ latencyMs: 0 });
  const boot = await fetchCabinetBootstrap();
  const ctx: CalcContext = {
    project: boot.projects[0],
    systemTag: 'П1',
    rooms: boot.rooms,
    systems: boot.systems,
    calculations: boot.calculations,
    catalog: boot.catalog,
  };

  assert.equal(CALC_PROGRAMS.length, 4);

  // Aero high velocity triggers rule check with 1-click fix patch + Altshul formula trace
  const aero = getCalcProgramById('aero');
  const aeroFields = buildInitialFieldsForProgram(aero, ctx, { autoLinkProject: true });
  const aeroRes = aero.compute(fieldsToValueMap(aeroFields), [], ctx);
  assert.ok(aeroRes.outputs.length >= 4);
  assert.ok(aeroRes.formulas.length >= 3);
  assert.ok(aeroRes.formulas.some((f) => /Альтшуль/.test(f.title)));
  const vRule = aeroRes.ruleChecks.find((r) => r.ruleKey === 'v_main');
  assert.ok(vRule);
  assert.equal(vRule.status, 'fail'); // 6500 m3/h in 600x400 = 7.52 m/s > 6.5 m/s rule
  assert.ok(vRule.fixPatch && vRule.fixLabel);

  // Heater invalid temp returns error instead of silent 0
  const heat = getCalcProgramById('heatCool');
  const badHeat = heat.compute(
    {
      mode: 'heating',
      airflowM3h: 4500,
      outdoorTempC: 25,
      supplyTempC: 18,
      coolantPreset: 'water_95_70',
      waterSupplyC: 95,
      waterReturnC: 70,
    },
    [],
    ctx,
  );
  assert.ok(badHeat.error);

  // i-d diagram program returns Mollier data & benchmark values (55.9 kW winter, 45 kW / 20 kg/h summer)
  const idProg = getCalcProgramById('id');
  const idFields = buildInitialFieldsForProgram(idProg, ctx, { autoLinkProject: false });
  const idRes = idProg.compute(fieldsToValueMap(idFields), [], ctx);
  assert.equal(idRes.error, undefined);
  assert.ok(idRes.mollierData);
  assert.ok(idRes.mollierData.heatingPowerKw >= 55.6 && idRes.mollierData.heatingPowerKw <= 56.2);
  assert.ok(idRes.mollierData.coolingPowerKw >= 44.5 && idRes.mollierData.coolingPowerKw <= 45.6);
  assert.ok(idRes.mollierData.condensateKgH >= 19.6 && idRes.mollierData.condensateKgH <= 20.8);
  assert.ok(idRes.systemExport?.heatKw && idRes.systemExport?.coolKw);
});

test('API revisions, system write-back, chain detach, archive, and RBAC work end-to-end', async () => {
  resetMockDb();
  setApiSimConfig({ latencyMs: 0 });

  // 1. Save new revision of calc-1 -> becomes rev 3, rev 2 archived
  const updated = await saveCalculation({
    id: 'calc-1',
    title: 'Магистраль П1 (обновлено)',
    kind: 'duct',
    program: 'aero',
    projectId: 'proj-nevsky',
    systemTag: 'П1',
    airflowM3h: 6500,
    estimatedPressurePa: 385,
    summary: 'v = 6,45 м/с · Pсв = 385 Па',
    details: { 'Напор': '385 Па' },
    inputs: [
      {
        key: 'airflowM3h',
        value: 6500,
        unit: 'м³/ч',
        source: { kind: 'system', refId: 'sys-nevsky-p1', label: 'система П1' },
      },
    ],
  });
  assert.equal(updated.revision, 3);
  assert.equal(updated.state, 'actual');
  assert.ok((updated.revisions?.length ?? 0) >= 2);
  assert.equal(updated.revisions?.[0].revision, 2);
  assert.equal(updated.revisions?.[0].state, 'archived');

  // 2. Apply calculation output back to system П1 with source revision tag
  const applied = await applyCalculationToSystem({
    projectId: 'proj-nevsky',
    systemTag: 'П1',
    calcId: updated.id,
    programTitle: 'Аэродинамика сети',
    revision: updated.revision ?? 3,
    pressurePa: 385,
  });
  assert.equal(applied.system.pressurePa?.value, 385);
  assert.equal(applied.system.pressurePa?.source.kind, 'calc');
  assert.equal(applied.system.pressurePa?.source.revision, 3);

  // 3. Create downstream calc linked to calc-1, then detach calc-1 -> downstream becomes manual keeping value
  const downstream = await saveCalculation({
    title: 'Калорифер П1 от аэродинамики',
    kind: 'heater',
    program: 'heatCool',
    projectId: 'proj-nevsky',
    systemTag: 'П1',
    airflowM3h: 6500,
    thermalPowerKw: 95,
    summary: 'Q = 95 кВт',
    details: {},
    inputs: [
      {
        key: 'airflowM3h',
        value: 6500,
        unit: 'м³/ч',
        source: { kind: 'calc', refId: 'calc-1', revision: 3, label: 'Аэродинамика · ред. 3' },
      },
    ],
  });
  const detached = await detachCalculationFromChain('calc-1');
  assert.equal(detached.affectedDownstreamCount, 1);

  const bootAfterDetach = await fetchCabinetBootstrap();
  const dsAfter = bootAfterDetach.calculations.find((c) => c.id === downstream.id);
  assert.equal(dsAfter?.inputs?.[0].value, 6500);
  assert.equal(dsAfter?.inputs?.[0].source.kind, 'manual');

  // 4. Archive calculation
  const archived = await archiveCalculation(downstream.id, true);
  assert.equal(archived.state, 'archived');

  // 5. Updating system table marks active calc-1 stale
  const sysList = bootAfterDetach.systems
    .filter((s) => s.projectId === 'proj-nevsky')
    .map((s) =>
      s.id === 'sys-nevsky-p1'
        ? { ...s, airflowM3h: { value: 7200, unit: 'м³/ч', source: { kind: 'manual' as const, label: 'вручную' } } }
        : s,
    );
  const sysSave = await saveProjectSystems('proj-nevsky', sysList, {
    staleReason: 'Расход П1 изменён 6500 → 7200 м³/ч',
  });
  assert.ok(sysSave.staleCalculationIds.includes('calc-1'));

  // 6. Pure helper test for detachFieldSourcesForCalc
  const pureDetach = detachFieldSourcesForCalc(
    [
      {
        key: 'airflowM3h',
        value: 4510,
        source: { kind: 'calc', refId: 'c-abc', label: 'Воздухообмен · ред. 3' },
      },
    ],
    'c-abc',
  );
  assert.equal(pureDetach.detachedCount, 1);
  assert.equal(pureDetach.fields[0].value, 4510);
  assert.equal(pureDetach.fields[0].source.kind, 'manual');

  // 7. RBAC: viewer cannot save or archive calculations
  await switchCurrentUser('u-designer-viewer');
  await assert.rejects(
    () => archiveCalculation('calc-1', true),
    (err: unknown) => err instanceof Error && /Нет прав/i.test(err.message),
  );
});
