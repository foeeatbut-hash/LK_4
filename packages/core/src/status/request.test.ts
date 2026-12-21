import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  REQUEST_STATUSES,
  applyTransition,
  canTransition,
  externalRequestLabel,
  isActiveRequestStatus,
  type RequestState,
} from './request';

const base: RequestState = { requestId: 'r1', projectId: 'p1', status: 'draft', updatedAt: '2026-11-27T05:00:00Z' };
const at = '2026-11-27T06:00:00Z';

test('внешние названия есть у каждого статуса', () => {
  for (const s of REQUEST_STATUSES) assert.ok(externalRequestLabel(s).length > 0);
  assert.equal(externalRequestLabel('waiting_designer'), 'Нужен ваш ответ');
  assert.equal(externalRequestLabel('pending_confirmation'), 'Отправлена · ждёт подтверждения доступа');
});

test('роли: проектировщик отправляет, инженер принимает, координатор подменяет инженера', () => {
  assert.equal(canTransition('draft', 'submitted', 'designer'), true);
  assert.equal(canTransition('draft', 'submitted', 'engineer'), false);
  assert.equal(canTransition('submitted', 'accepted', 'engineer'), true);
  assert.equal(canTransition('submitted', 'accepted', 'coordinator'), true);
  assert.equal(canTransition('submitted', 'accepted', 'designer'), false);
  assert.equal(canTransition('waiting_designer', 'accepted', 'designer'), true);
  assert.equal(canTransition('published', 'approved', 'engineer'), false);
});

test('закрытая заявка никуда не переходит', () => {
  for (const to of REQUEST_STATUSES) {
    for (const role of ['designer', 'engineer', 'coordinator', 'system'] as const) {
      assert.equal(canTransition('closed', to, role), false);
    }
  }
});

test('applyTransition: новое состояние и событие, исходное не меняется', () => {
  const r = applyTransition(base, { to: 'submitted', actor: { id: 'u1', role: 'designer' }, at });
  assert.ok(r.ok);
  assert.equal(r.state.status, 'submitted');
  assert.equal(r.state.updatedAt, at);
  assert.equal(base.status, 'draft');
  assert.equal(r.event.type, 'request.submitted');
  assert.equal(r.event.from, 'draft');
  assert.equal(r.event.to, 'submitted');
  assert.equal(r.event.visibility, 'all');
  assert.deepEqual(r.event.subject, { kind: 'request', id: 'r1' });
});

test('applyTransition: коды ошибок', () => {
  const d = { id: 'u1', role: 'designer' as const };
  const fail = (s: RequestState, to: never, actor = d) => applyTransition(s, { to, actor, at });
  let r = fail(base, 'draft' as never);
  assert.ok(!r.ok && r.code === 'same_status');
  r = fail(base, 'published' as never);
  assert.ok(!r.ok && r.code === 'not_allowed');
  r = applyTransition({ ...base, status: 'submitted' }, { to: 'accepted', actor: d, at });
  assert.ok(!r.ok && r.code === 'role_forbidden');
  r = applyTransition({ ...base, status: 'nope' as never }, { to: 'accepted', actor: d, at });
  assert.ok(!r.ok && r.code === 'unknown_status');
});

test('полный путь заявки с паузой и возвратом', () => {
  const steps: Array<[RequestState['status'], 'designer' | 'engineer' | 'system']> = [
    ['pending_confirmation', 'designer'],
    ['submitted', 'system'],
    ['accepted', 'engineer'],
    ['waiting_designer', 'engineer'],
    ['accepted', 'designer'],
    ['published', 'engineer'],
    ['returned', 'designer'],
    ['accepted', 'engineer'],
    ['published', 'engineer'],
    ['approved', 'designer'],
    ['closed', 'system'],
  ];
  let s = base;
  for (const [to, role] of steps) {
    const r = applyTransition(s, { to, actor: { id: 'x', role }, at });
    assert.ok(r.ok, `${s.status} → ${to}`);
    s = r.state;
  }
  assert.equal(s.status, 'closed');
});

test('активные статусы для лимита', () => {
  assert.equal(isActiveRequestStatus('draft'), false);
  assert.equal(isActiveRequestStatus('submitted'), true);
  assert.equal(isActiveRequestStatus('waiting_designer'), true);
  assert.equal(isActiveRequestStatus('published'), true);
  assert.equal(isActiveRequestStatus('approved'), false);
  assert.equal(isActiveRequestStatus('closed'), false);
});
