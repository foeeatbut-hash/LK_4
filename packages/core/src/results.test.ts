import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildVersion, canApproveVersion, canPublish, diffVersions, type ResultPosition } from './results';

test('results: canPublish требует хотя бы одну позицию с решением', () => {
  assert.equal(canPublish([]).ok, false);
  assert.equal(canPublish([{ positionId: 'p1', status: 'waiting' }]).ok, false);
  assert.equal(
    canPublish([
      { positionId: 'p1', status: 'verified' },
      { positionId: 'p2', status: 'waiting' },
    ]).ok,
    true,
  );
});

test('results: buildVersion увеличивает номер и не изменяет прошлую версию', () => {
  const input1: ResultPosition[] = [
    { positionId: 'p1', status: 'verified', hash: 'h1' },
    { positionId: 'p2', status: 'waiting' },
  ];
  const v1 = buildVersion(null, input1, {
    requestId: 'req_1',
    createdAt: '2026-11-27T10:00:00Z',
    createdBy: 'eng_1',
  });
  const v1Snapshot = JSON.stringify(v1);
  assert.equal(v1.n, 1);
  assert.equal(canApproveVersion(v1).ok, false);

  // Мутация входного массива не влияет на v1
  input1[0]!.status = 'rejected';
  assert.equal(JSON.stringify(v1), v1Snapshot);

  const v2 = buildVersion(
    v1,
    [
      { positionId: 'p1', status: 'verified', hash: 'h1' },
      { positionId: 'p2', status: 'corrected', reason: 'Запас по давлению', diff: [{ field: 'model', was: 'A', now: 'B' }] },
      { positionId: 'p3', status: 'verified' },
    ],
    {
      requestId: 'req_1',
      createdAt: '2026-11-27T11:00:00Z',
      createdBy: 'eng_1',
      note: 'Изм. 2',
    },
  );
  assert.equal(v2.n, 2);
  assert.equal(canApproveVersion(v2).ok, true);
  assert.equal(JSON.stringify(v1), v1Snapshot);

  const diff = diffVersions(v1, v2);
  assert.deepEqual(diff, [
    { positionId: 'p2', change: 'changed' },
    { positionId: 'p3', change: 'added' },
  ]);
});
