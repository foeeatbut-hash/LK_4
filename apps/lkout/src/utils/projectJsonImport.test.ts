import test from 'node:test';
import assert from 'node:assert/strict';
import {
  INITIAL_PROJECTS,
  INITIAL_ROOMS,
  INITIAL_SYSTEMS,
} from '../data/seedData';
import {
  parseProjectImportJson,
  SAMPLE_PROJECT_EXPORT_JSON,
  serializeProjectToJson,
} from './projectJsonImport';

test('serializeProjectToJson and parseProjectImportJson round-trip project, rooms, and systems', () => {
  const proj = INITIAL_PROJECTS[0];
  const json = serializeProjectToJson(proj, INITIAL_ROOMS, INITIAL_SYSTEMS);
  const parsed = parseProjectImportJson(json, 'nevsky.json');

  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;

  assert.equal(parsed.data.name, proj.name);
  assert.equal(parsed.data.city, proj.city);
  assert.equal(parsed.data.stage, proj.stage);
  assert.equal(parsed.data.code, proj.code ?? '');
  assert.ok(parsed.data.rooms.length >= 1, 'should preserve project rooms');
  assert.ok(parsed.data.systems.length >= 1, 'should preserve project systems');
  assert.equal(parsed.warnings.length, 0);
});

test('parseProjectImportJson parses SAMPLE_PROJECT_EXPORT_JSON and handles flat objects safely', () => {
  const sampleRes = parseProjectImportJson(SAMPLE_PROJECT_EXPORT_JSON, 'template.json');
  assert.equal(sampleRes.ok, true);
  if (sampleRes.ok) {
    assert.equal(sampleRes.data.name, 'ТЦ «Кристалл», очередь 2');
    assert.equal(sampleRes.data.city, 'Казань');
    assert.equal(sampleRes.data.stage, 'Стадия РД');
    assert.equal(sampleRes.data.rooms.length, 2);
    assert.equal(sampleRes.data.systems.length, 2);
    assert.equal(sampleRes.data.systems[0].airflowM3h?.value, 8500);
  }

  // Flat object with unknown city produces warning & falls back to SP 131 city
  const flatRes = parseProjectImportJson(
    JSON.stringify({
      name: 'Складской корпус №4',
      city: 'НесуществующийГород',
      stage: 'Тендер',
      __proto__: { polluted: true },
    }),
    'flat.json',
  );
  assert.equal(flatRes.ok, true);
  if (flatRes.ok) {
    assert.equal(flatRes.data.name, 'Складской корпус №4');
    assert.equal(flatRes.data.stage, 'Тендер');
    assert.equal(flatRes.warnings.length, 1);
    assert.equal(({} as Record<string, unknown>).polluted, undefined);
  }
});

test('parseProjectImportJson rejects empty, malformed, or incomplete JSON with clear errors', () => {
  const emptyRes = parseProjectImportJson('');
  assert.equal(emptyRes.ok, false);

  const badSyntax = parseProjectImportJson('{ broken json');
  assert.equal(badSyntax.ok, false);

  const missingName = parseProjectImportJson(JSON.stringify({ project: { city: 'Москва' } }));
  assert.equal(missingName.ok, false);
});
