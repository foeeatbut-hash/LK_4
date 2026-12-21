import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  DEFAULT_VERIFICATION_CONFIG,
  decideVerification,
  isSampled,
  stableFraction,
  type PositionFacts,
  type VerificationConfig,
} from './verification';

const risk: VerificationConfig = { ...DEFAULT_VERIFICATION_CONFIG, mode: 'risk', sampleRate: 0 };
const pos = (over: Partial<PositionFacts> = {}): PositionFacts => ({
  id: 'pos-1',
  traits: {},
  autoStatus: 'auto_ok',
  ...over,
});
const later = { requestOrdinal: 10 };
const codes = (d: { reasons: { code: string }[] }) => d.reasons.map((r) => r.code);

test('risk: чистая позиция идёт автоматике', () => {
  const d = decideVerification(pos(), later, risk);
  assert.equal(d.decision, 'auto');
  assert.deepEqual(d.reasons, []);
});

test('full: всё к инженеру, причина указана', () => {
  const d = decideVerification(pos(), later, { ...risk, mode: 'full' });
  assert.equal(d.decision, 'engineer');
  assert.deepEqual(codes(d), ['policy_full']);
});

test('risk: каждый пункт списка «всегда»', () => {
  const cases: Array<[Partial<PositionFacts>, string]> = [
    [{ traits: { pressurization: true } }, 'always_pressurization'],
    [{ traits: { custom: true } }, 'always_custom'],
    [{ traits: { estimatedInput: true } }, 'always_estimated_input'],
    [{ autoStatus: 'auto_warn' }, 'always_auto_warn'],
    [{ airflowM3h: 20_001 }, 'always_large_unit'],
  ];
  for (const [over, code] of cases) {
    const d = decideVerification(pos(over), later, risk);
    assert.equal(d.decision, 'engineer', code);
    assert.deepEqual(codes(d), [code]);
  }
  assert.equal(decideVerification(pos({ airflowM3h: 20_000 }), later, risk).decision, 'auto', 'ровно порог — не выше');
});

test('список «всегда» настраивается', () => {
  const cfg = { ...risk, alwaysCheck: [] as const };
  assert.equal(decideVerification(pos({ traits: { custom: true }, autoStatus: 'auto_warn' }), later, cfg).decision, 'auto');
});

test('запрещённые автоматике признаки идут инженеру при любых настройках', () => {
  const off = { ...risk, alwaysCheck: [] as const, sampleRate: 0 };
  const cases: Array<[PositionFacts['traits'], string]> = [
    [{ smoke: true }, 'forbidden_smoke'],
    [{ fireResistant: true }, 'forbidden_fire_resistant'],
    [{ ex: true }, 'forbidden_ex'],
    [{ marine: true }, 'forbidden_marine'],
  ];
  for (const [traits, code] of cases) {
    const d = decideVerification(pos({ traits }), { requestOrdinal: 99 }, off);
    assert.equal(d.decision, 'engineer');
    assert.deepEqual(codes(d), [code]);
  }
});

test('первые N заявок нового клиента', () => {
  assert.equal(decideVerification(pos(), { requestOrdinal: 3 }, risk).decision, 'engineer');
  assert.deepEqual(codes(decideVerification(pos(), { requestOrdinal: 1 }, risk)), ['new_client']);
  assert.equal(decideVerification(pos(), { requestOrdinal: 4 }, risk).decision, 'auto');
  assert.equal(decideVerification(pos(), { requestOrdinal: 4 }, { ...risk, newClientRequests: 5 }).decision, 'engineer');
});

test('выборка детерминирована и близка к заданной доле', () => {
  assert.equal(stableFraction('a'), stableFraction('a'));
  assert.equal(isSampled('pos-1', 's', 0.1), isSampled('pos-1', 's', 0.1));
  assert.equal(isSampled('x', 's', 0), false);
  assert.equal(isSampled('x', 's', 1), true);
  let hit = 0;
  const n = 20_000;
  for (let i = 0; i < n; i++) if (isSampled(`position-${i}`, 'veza', 0.1)) hit++;
  assert.ok(hit / n > 0.09 && hit / n < 0.11, `доля ${hit / n}`);
  // Другая соль — другая выборка.
  let diff = 0;
  for (let i = 0; i < 1000; i++) if (isSampled(`p${i}`, 'a', 0.1) !== isSampled(`p${i}`, 'b', 0.1)) diff++;
  assert.ok(diff > 0);
});

test('risk: выборка попадает в причины и повторяется', () => {
  const cfg = { ...risk, sampleRate: 1 };
  const a = decideVerification(pos(), later, cfg);
  assert.deepEqual(codes(a), ['sample']);
  assert.deepEqual(decideVerification(pos(), later, cfg), a);
});

test('несколько причин собираются вместе', () => {
  const d = decideVerification(pos({ traits: { ex: true, custom: true }, autoStatus: 'auto_warn' }), { requestOrdinal: 1 }, risk);
  assert.deepEqual(codes(d), ['forbidden_ex', 'always_custom', 'always_auto_warn', 'new_client']);
});
