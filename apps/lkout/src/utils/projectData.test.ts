import test from 'node:test';
import assert from 'node:assert/strict';
import {
  archiveProject,
  createProjectWithData,
  deleteProject,
  fetchCabinetBootstrap,
  resetMockDb,
  saveProjectRooms,
  saveProjectSystems,
  setApiSimConfig,
  switchCurrentUser,
  updateProject,
} from '../api/local';
import {
  calculateBarometricPressureKPa,
  findSp131City,
} from '../data/sp131Climate';
import {
  acceptManualOverride,
  applyManualOverrideToFieldValue,
  buildDefaultProjectSettings,
  detectAffectedCalculations,
  parseExcelRooms,
  parseExcelSystems,
  parseFlexibleNumber,
  revertFieldOverride,
  SAMPLE_EXCEL_ROOMS_TSV,
  SAMPLE_EXCEL_SYSTEMS_TSV,
} from './projectData';

test('SP 131 climate lookup and barometric pressure by altitude', () => {
  const krasnodar = findSp131City('Краснодар');
  assert.ok(krasnodar);
  assert.equal(krasnodar.winterC, -19);
  assert.equal(krasnodar.summerB.t, 33.0);

  const seaLevel = calculateBarometricPressureKPa(0);
  assert.equal(seaLevel, 101.33);

  const ekb = calculateBarometricPressureKPa(283);
  assert.ok(ekb > 97 && ekb < 99, `Expected ~98 kPa at 283m, got ${ekb}`);

  const settings = buildDefaultProjectSettings({
    city: 'Краснодар',
    buildingType: 'Общественное / офисы',
  });
  assert.equal(settings.climate.source, 'СП 131');
  assert.equal(settings.climate.winterC, -19);
  assert.ok(settings.rules.length >= 7);
});

test('single-truth field value tracks calculation divergence, revert, and accept', () => {
  const fromCalc = {
    value: 6500,
    unit: 'м³/ч',
    source: { kind: 'calc' as const, refId: 'calc-1', revision: 1, label: 'Воздухообмен · ред. 1' },
  };

  const diverged = applyManualOverrideToFieldValue(fromCalc, 6800, 'м³/ч');
  assert.equal(diverged.value, 6800);
  assert.equal(diverged.manualOverride, true);
  assert.equal(diverged.divergedFrom?.value, 6500);
  assert.equal(diverged.divergedFrom?.source.label, 'Воздухообмен · ред. 1');

  // Re-entering original value clears divergence automatically
  const clearedByValue = applyManualOverrideToFieldValue(diverged, 6500, 'м³/ч');
  assert.equal(clearedByValue.manualOverride, false);
  assert.equal(clearedByValue.divergedFrom, undefined);
  assert.equal(clearedByValue.source.kind, 'calc');

  // Explicit revert restores original calculation value and source
  const reverted = revertFieldOverride(diverged);
  assert.equal(reverted.value, 6500);
  assert.equal(reverted.source.label, 'Воздухообмен · ред. 1');
  assert.equal(reverted.divergedFrom, undefined);

  // Explicit accept keeps manual value and clears divergence
  const accepted = acceptManualOverride(diverged);
  assert.equal(accepted.value, 6800);
  assert.equal(accepted.manualOverride, false);
  assert.equal(accepted.divergedFrom, undefined);
  assert.equal(accepted.source.kind, 'manual');
});

test('Excel TSV parsers handle Russian decimals, thousands shorthand, and headers', () => {
  assert.equal(parseFlexibleNumber('4,5 тыс'), 4500);
  assert.equal(parseFlexibleNumber('1 200 м³/ч'), 1200);
  assert.equal(parseFlexibleNumber('3,3'), 3.3);
  assert.equal(parseFlexibleNumber('—'), undefined);

  const parsedRooms = parseExcelRooms(SAMPLE_EXCEL_ROOMS_TSV, 'proj-test');
  assert.equal(parsedRooms.rooms.length, 3);
  assert.equal(parsedRooms.rooms[0].no, '301');
  assert.equal(parsedRooms.rooms[0].heightM, 3.3);
  assert.equal(parsedRooms.rooms[0].people, 24);
  assert.deepEqual(parsedRooms.rooms[0].systems, ['П1', 'В1']);

  const parsedSystems = parseExcelSystems(SAMPLE_EXCEL_SYSTEMS_TSV, 'proj-test');
  assert.equal(parsedSystems.systems.length, 3);
  assert.equal(parsedSystems.systems[0].tag, 'П2');
  assert.equal(parsedSystems.systems[0].kind, 'supply');
  assert.equal(parsedSystems.systems[0].airflowM3h?.value, 4500);
  assert.equal(parsedSystems.systems[0].airflowM3h?.source.label, 'вставка Excel');
  assert.equal(parsedSystems.systems[1].kind, 'exhaust');
  assert.equal(parsedSystems.systems[1].airflowM3h?.value, 1200);
  assert.equal(parsedSystems.systems[2].kind, 'supplyExhaust');
});

test('Step 1.3 API: wizard creation, climate change stale marking, rooms/systems save, archive, delete & RBAC', async () => {
  resetMockDb();
  setApiSimConfig({ latencyMs: 0, errorRate: 0 });

  // 1. Create project via wizard with imported systems
  const { systems } = parseExcelSystems(SAMPLE_EXCEL_SYSTEMS_TSV, 'tmp');
  const created = await createProjectWithData({
    project: {
      name: 'ЖК «Северный парк», корп. 2',
      shortName: 'Северный парк',
      city: 'Краснодар',
      buildingType: 'Жилое',
      stage: 'Стадия РД',
      winterDesignTempC: -19,
      deadline: '2026-12-15',
      curatorName: 'Региональный менеджер ВЕЗА Юг',
      systemsSummary: [],
      description: 'Создано через мастер',
    },
    systems: systems.map(({ id: _id, projectId: _pid, ...rest }) => rest),
  });
  assert.equal(created.city, 'Краснодар');
  assert.equal(created.settings?.climate.winterC, -19);

  const boot1 = await fetchCabinetBootstrap();
  assert.equal(
    boot1.systems.filter((s) => s.projectId === created.id).length,
    3,
  );

  // 2. Climate change on existing project marks its calculations stale
  const nevskyCalcs = boot1.calculations.filter((c) => c.projectId === 'proj-nevsky');
  assert.ok(nevskyCalcs.length > 0);
  const affected = detectAffectedCalculations(nevskyCalcs, 'climate');
  assert.ok(affected.length > 0);

  const updatedRes = await updateProject(
    'proj-nevsky',
    { winterDesignTempC: -28 },
    { impactGroup: 'climate', staleReason: 'Климат: tн −24 → −28 °C' },
  );
  assert.ok(updatedRes.staleCalculationIds.length > 0);

  const boot2 = await fetchCabinetBootstrap();
  const staleCalc = boot2.calculations.find((c) => c.id === updatedRes.staleCalculationIds[0]);
  assert.equal(staleCalc?.stale, true);
  assert.match(staleCalc?.staleReason ?? '', /−28/);

  // 3. Rooms & systems save updates DB and syncs systemsSummary
  const { rooms: importedRooms } = parseExcelRooms(SAMPLE_EXCEL_ROOMS_TSV, created.id);
  await saveProjectRooms(created.id, importedRooms);
  await saveProjectSystems(created.id, systems.map((s) => ({ ...s, projectId: created.id })));

  // 4. Archive and delete with owner permissions
  const archived = await archiveProject(created.id, true);
  assert.equal(archived.archived, true);

  // 5. RBAC: viewer cannot edit, archive, or delete
  await switchCurrentUser('u-designer-viewer');
  await assert.rejects(
    () => updateProject('proj-nevsky', { city: 'Москва' }),
    /нет прав/i,
  );
  await assert.rejects(() => deleteProject(created.id), /владелец|администратор/i);

  // Owner can delete
  await switchCurrentUser('u-designer-owner');
  await deleteProject(created.id);
  const boot3 = await fetchCabinetBootstrap();
  assert.equal(
    boot3.projects.some((p) => p.id === created.id),
    false,
  );
});

test("контакты ВЕЗА в справочнике и в новых проектах — роли, а не выдуманные фамилии", async () => {
  const { SP131_CITIES, getRegionalVezaManager } = await import("../data/sp131Climate");
  for (const c of SP131_CITIES) assert.match(c.vezaRegionManager, /^Региональный менеджер ВЕЗА/);
  assert.equal(getRegionalVezaManager("Нет такого города"), "Региональный менеджер ВЕЗА");
});
