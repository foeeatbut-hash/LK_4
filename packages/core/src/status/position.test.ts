import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  applyPositionTransition,
  canPositionTransition,
  isPreliminary,
  markStaleIfChanged,
  type PositionState,
} from './position';

const at = '2026-11-27T06:00:00Z';
const eng = { id: 'e1', role: 'engineer' as const };
const sys = { id: 'system', role: 'system' as const };
const inReview: PositionState = {
  positionId: 'pos1',
  projectId: 'p1',
  status: 'in_review',
  resultVersion: 'v1',
  requirementHash: 'h1',
  updatedAt: at,
};

test('verified без разницы и причины', () => {
  const r = applyPositionTransition(inReview, { to: 'verified', actor: eng, at, resolutionLevel: 'engineer' });
  assert.ok(r.ok);
  assert.equal(r.event.type, 'position.verified');
  assert.equal(r.event.resolutionLevel, 'engineer');
  assert.equal(isPreliminary(r.state.status), false);
});

test('corrected требует разницу и причину', () => {
  let r = applyPositionTransition(inReview, { to: 'corrected', actor: eng, at, reason: 'запас' });
  assert.ok(!r.ok && r.code === 'diff_required');
  r = applyPositionTransition(inReview, { to: 'corrected', actor: eng, at, diff: 'типоразмер 50 → 63' });
  assert.ok(!r.ok && r.code === 'reason_required');
  r = applyPositionTransition(inReview, { to: 'corrected', actor: eng, at, diff: '  ', reason: 'x' });
  assert.ok(!r.ok && r.code === 'diff_required');
  r = applyPositionTransition(inReview, { to: 'corrected', actor: eng, at, diff: '50 → 63', reason: 'запас по давлению' });
  assert.ok(r.ok);
  assert.equal(r.state.diff, '50 → 63');
  assert.equal(r.event.payload?.reason, 'запас по давлению');
});

test('rejected требует причину и что делать', () => {
  let r = applyPositionTransition(inReview, { to: 'rejected', actor: eng, at, reason: 'вне кривой' });
  assert.ok(!r.ok && r.code === 'action_required');
  r = applyPositionTransition(inReview, { to: 'rejected', actor: eng, at, action: 'пересчитать' });
  assert.ok(!r.ok && r.code === 'reason_required');
  r = applyPositionTransition(inReview, { to: 'rejected', actor: eng, at, reason: 'вне кривой', action: 'выбрать другой типоразмер' });
  assert.ok(r.ok && r.state.action === 'выбрать другой типоразмер');
});

test('роли и порядок', () => {
  const designer = { id: 'u', role: 'designer' as const };
  let r = applyPositionTransition(inReview, { to: 'verified', actor: designer, at });
  assert.ok(!r.ok && r.code === 'role_forbidden');
  r = applyPositionTransition({ ...inReview, status: 'queued' }, { to: 'verified', actor: eng, at });
  assert.ok(!r.ok && r.code === 'not_allowed');
  assert.equal(canPositionTransition('verified', 'queued', 'system'), false);
});

test('решение по устаревшей версии отклоняется', () => {
  const r = applyPositionTransition(inReview, { to: 'verified', actor: eng, at, resultVersion: 'v0' });
  assert.ok(!r.ok && r.code === 'version_mismatch');
});

test('смена хэша требования переводит в stale и сбрасывает решение', () => {
  const verified: PositionState = { ...inReview, status: 'corrected', diff: 'a', reason: 'b' };
  const same = markStaleIfChanged(verified, 'h1', at);
  assert.equal(same.changed, false);
  const r = markStaleIfChanged(verified, 'h2', at);
  assert.ok(r.changed);
  assert.equal(r.state.status, 'stale');
  assert.equal(r.state.diff, undefined);
  assert.equal(r.event.type, 'requirement.changed');
  assert.equal(r.event.from, 'corrected');
  // Повторно stale не помечается.
  assert.equal(markStaleIfChanged(r.state, 'h3', at).changed, false);
  assert.equal(canPositionTransition('verified', 'stale', 'system'), true);
});

test('из stale — только в автопроверку и с новым хэшем', () => {
  const stale: PositionState = { ...inReview, status: 'stale' };
  let r = applyPositionTransition(stale, { to: 'auto_ok', actor: sys, at });
  assert.ok(!r.ok && r.code === 'hash_required');
  r = applyPositionTransition(stale, {
    to: 'auto_warn',
    actor: sys,
    at,
    recalculated: { resultVersion: 'v2', requirementHash: 'h2' },
  });
  assert.ok(r.ok);
  assert.equal(r.state.requirementHash, 'h2');
  assert.equal(r.state.resultVersion, 'v2');
  assert.equal(r.event.type, 'position.auto_checked');
  r = applyPositionTransition(stale, { to: 'verified', actor: eng, at });
  assert.ok(!r.ok && r.code === 'not_allowed');
});
