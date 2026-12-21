import test from 'node:test';
import assert from 'node:assert/strict';
import type { SelectionRequest } from '../types/hvac';
import { isDraftRequest, scopeRequestsByProject } from './requestScope';

const mk = (id: string, projectId: string, status: string, coreStatus?: string) =>
  ({ id, projectId, status, coreStatus, items: [], code: id, title: id }) as unknown as SelectionRequest;

test('заявки проекта и черновики считаются одинаково для сводки и раздела «Заявки»', () => {
  const requests = [
    mk('r1', 'p1', 'draft'),
    mk('r2', 'p1', 'preliminary', 'draft'),
    mk('r3', 'p2', 'draft'),
    mk('r4', 'p2', 'exact_review'),
  ];
  const p1 = scopeRequestsByProject(requests, 'p1');
  assert.deepEqual(p1.map((r) => r.id), ['r1', 'r2']);
  // Статус ядра draft — черновик, даже если сырое поле status другое
  assert.equal(p1.filter(isDraftRequest).length, 2);
  assert.equal(scopeRequestsByProject(requests, null).length, 4);
  assert.equal(scopeRequestsByProject(requests, 'нет-такого').length, 0);
  assert.equal(requests.filter(isDraftRequest).length, 3);
});
