import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_LIMITS, DEFAULT_LIMIT_SETTINGS, canAddPositions, canSubmitRequest, checkAddPositions, checkSubmit } from './limits';

test('3 активные заявки и 10 позиций по умолчанию', () => {
  assert.equal(canSubmitRequest(2).allowed, true);
  const no = canSubmitRequest(3);
  assert.ok(!no.allowed);
  assert.equal(no.code, 'active_requests_limit');
  assert.equal(no.limit, 3);
  assert.equal(canAddPositions(9).allowed, true);
  const p = canAddPositions(10);
  assert.ok(!p.allowed && p.code === 'positions_limit');
  assert.equal(canAddPositions(8, 3).allowed, false);
  assert.equal(canAddPositions(8, 2).allowed, true);
});

test('значения настраиваются', () => {
  const l = { ...DEFAULT_LIMITS, maxActiveRequests: 5, maxPositionsPerRequest: 20 };
  assert.equal(canSubmitRequest(4, l).allowed, true);
  assert.equal(canAddPositions(19, 1, l).allowed, true);
  assert.equal(canAddPositions(20, 1, l).allowed, false);
});

// --- два режима лимитов ---


const usage = (p: Partial<{ designerActiveRequests: number; positionsInRequest: number; organizationPositionsInWork: number }> = {}) => ({
  designerActiveRequests: 0,
  positionsInRequest: 1,
  organizationPositionsInWork: 0,
  ...p,
});

test('режим designer: активные заявки и позиции в заявке, как раньше', () => {
  const s = DEFAULT_LIMIT_SETTINGS;
  assert.equal(s.mode, 'designer');
  assert.equal(checkSubmit(s, usage({ designerActiveRequests: 2 })).allowed, true);
  const no = checkSubmit(s, usage({ designerActiveRequests: 3 }));
  assert.ok(!no.allowed && no.code === 'active_requests_limit');
  // Отправка заявки с 11 позициями — тоже отказ (в обход добавления по одной).
  const big = checkSubmit(s, usage({ positionsInRequest: 11 }));
  assert.ok(!big.allowed && big.code === 'positions_limit');
  assert.equal(checkAddPositions(s, usage({ positionsInRequest: 9 })).allowed, true);
  const full = checkAddPositions(s, usage({ positionsInRequest: 10 }));
  assert.ok(!full.allowed && full.code === 'positions_limit');
  // Организация в этом режиме не считается.
  assert.equal(checkAddPositions(s, usage({ organizationPositionsInWork: 500 })).allowed, true);
});

test('режим organization: позиции в работе на организацию, заявки и позиции в заявке не ограничены', () => {
  const s = { ...DEFAULT_LIMIT_SETTINGS, mode: 'organization' as const };
  assert.equal(s.organizationPositionsInWork, 30);
  assert.equal(checkSubmit(s, usage({ designerActiveRequests: 9, positionsInRequest: 12, organizationPositionsInWork: 18 })).allowed, true);
  // 18 в работе + 12 новых = 30 — ровно предел, ещё можно.
  assert.equal(checkSubmit(s, usage({ positionsInRequest: 12, organizationPositionsInWork: 18 })).allowed, true);
  const over = checkSubmit(s, usage({ positionsInRequest: 13, organizationPositionsInWork: 18 }));
  assert.ok(!over.allowed && over.code === 'organization_positions_limit');
  assert.equal(over.limit, 30);
  // Добавление: учитывает и позиции самой заявки.
  assert.equal(checkAddPositions(s, usage({ positionsInRequest: 10, organizationPositionsInWork: 19 })).allowed, true);
  assert.equal(checkAddPositions(s, usage({ positionsInRequest: 10, organizationPositionsInWork: 20 })).allowed, false);
  assert.equal(checkAddPositions(s, usage({ positionsInRequest: 10, organizationPositionsInWork: 15 }), 6).allowed, false);
});

test('числа лимитов задаются настройками в обоих режимах', () => {
  const d = { ...DEFAULT_LIMIT_SETTINGS, designerActiveRequests: 5, designerPositionsPerRequest: 20 };
  assert.equal(checkSubmit(d, usage({ designerActiveRequests: 4, positionsInRequest: 20 })).allowed, true);
  assert.equal(checkSubmit(d, usage({ designerActiveRequests: 5 })).allowed, false);
  const o = { ...DEFAULT_LIMIT_SETTINGS, mode: 'organization' as const, organizationPositionsInWork: 100 };
  assert.equal(checkAddPositions(o, usage({ positionsInRequest: 1, organizationPositionsInWork: 98 })).allowed, true);
  assert.equal(checkAddPositions(o, usage({ positionsInRequest: 2, organizationPositionsInWork: 98 })).allowed, false);
});

test('checkSubmit (designer): сообщение о превышении позиций показывает реальное число', () => {
  const r = checkSubmit(DEFAULT_LIMIT_SETTINGS, { designerActiveRequests: 0, positionsInRequest: 12, organizationPositionsInWork: 0 });
  assert.ok(!r.allowed && r.code === 'positions_limit');
  if (!r.allowed) {
    assert.equal(r.current, 12);
    assert.match(r.message, /сейчас 12/);
  }
});
