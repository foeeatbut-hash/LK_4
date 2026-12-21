import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  DEFAULT_POSITION_PERMISSIONS,
  PERMISSIONS,
  STAFF_POSITIONS,
  STAFF_POSITION_LABELS,
  hasAllPermissions,
  hasPermission,
  isPermission,
  normalizeStaffPosition,
  transitionRoleFor,
} from './permissions';

test('шесть прав и четыре должности из раздела 6', () => {
  assert.equal(PERMISSIONS.length, 6);
  assert.deepEqual([...STAFF_POSITIONS], ['engineer', 'coordinator', 'representative', 'administrator']);
  assert.equal(STAFF_POSITION_LABELS.engineer, 'Инженер ОП');
});

test('должности по умолчанию', () => {
  const d = DEFAULT_POSITION_PERMISSIONS;
  assert.deepEqual([...d.engineer], ['requests.view', 'requests.work', 'selection.use']);
  assert.deepEqual([...d.representative], ['requests.view', 'requests.access']);
  // Координатор — всё, что инженер, и координация.
  for (const p of d.engineer) assert.ok(d.coordinator.includes(p));
  assert.ok(d.coordinator.includes('requests.coordinate'));
  assert.ok(!d.coordinator.includes('requests.access'));
  assert.ok(!d.coordinator.includes('designer_portal.settings'));
  // Администратор — всё.
  assert.deepEqual([...d.administrator].sort(), [...PERMISSIONS].sort());
});

test('проверки прав и роль для переходов', () => {
  const eng = DEFAULT_POSITION_PERMISSIONS.engineer;
  assert.equal(hasPermission(eng, 'requests.work'), true);
  assert.equal(hasPermission(eng, 'requests.coordinate'), false);
  assert.equal(hasAllPermissions(DEFAULT_POSITION_PERMISSIONS.coordinator, ['requests.view', 'requests.coordinate']), true);
  assert.equal(isPermission('requests.view'), true);
  assert.equal(isPermission('requests.delete'), false);
  assert.equal(transitionRoleFor(DEFAULT_POSITION_PERMISSIONS.engineer), 'engineer');
  assert.equal(transitionRoleFor(DEFAULT_POSITION_PERMISSIONS.coordinator), 'coordinator');
  assert.equal(transitionRoleFor(DEFAULT_POSITION_PERMISSIONS.representative), null);
});

test('normalizeStaffPosition принимает admin и administrator', () => {
  assert.equal(normalizeStaffPosition('admin'), 'administrator');
  assert.equal(normalizeStaffPosition('administrator'), 'administrator');
  assert.equal(normalizeStaffPosition('engineer'), 'engineer');
  assert.equal(normalizeStaffPosition('unknown'), null);
});
