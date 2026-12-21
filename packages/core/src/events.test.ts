import assert from 'node:assert/strict';
import { test } from 'node:test';
import { eventForViewer, stripInternal, visibleTo, type DomainEvent } from './events';

const ev = (visibility: DomainEvent['visibility'], payload?: Record<string, unknown>): DomainEvent => ({
  type: 'message.sent',
  actor: { id: 'u1', role: 'designer' },
  at: '2026-11-27T06:00:00Z',
  projectId: 'p1',
  subject: { kind: 'message', id: 'm1' },
  visibility,
  ...(payload ? { payload } : {}),
});

test('видимость all / veza_only / author_only', () => {
  const author = { id: 'u1', role: 'designer' as const };
  const other = { id: 'u2', role: 'designer' as const };
  const engineer = { id: 'e1', role: 'engineer' as const };
  assert.equal(visibleTo(ev('all'), other), true);
  assert.equal(visibleTo(ev('veza_only'), author), false);
  assert.equal(visibleTo(ev('veza_only'), engineer), true);
  assert.equal(visibleTo(ev('author_only'), author), true);
  assert.equal(visibleTo(ev('author_only'), other), false);
  assert.equal(visibleTo(ev('author_only'), engineer), false);
  assert.equal(visibleTo({ ...ev('all'), visibility: 'zzz' as never }, author), false);
});

test('stripInternal убирает цены, заметки, нагрузку, баллы и уверенность', () => {
  const payload = {
    text: 'ok',
    price: 100,
    unitPrice: 5,
    internalNote: 'x',
    internal_notes: ['y'],
    staffNote: 's',
    profitMargin: 0.25,
    password: 'p',
    accessToken: 'tok',
    apiSecret: 'sec',
    load: 3,
    engineerWorkload: 2,
    difficultyScore: 7,
    aiConfidence: 0.9,
    confidence: 0.5,
    items: [{ id: 1, cost: 10, name: 'n' }],
    nested: { deep: { totalCost: 1, keep: 2 } },
  };
  const copy = JSON.stringify(payload);
  assert.deepEqual(stripInternal(payload), {
    text: 'ok',
    items: [{ id: 1, name: 'n' }],
    nested: { deep: { keep: 2 } },
  });
  assert.equal(JSON.stringify(payload), copy, 'исходный объект не меняется');
});

test('stripInternal не режет инженерные margin/notes и безобидные поля с похожими буквами', () => {
  const p = {
    payload: 1,
    download: 2,
    upload: 3,
    margin: { kind: 'pressure', percent: 12, text: 'Запас 12 %' },
    notes: ['Проверить скорость на выходе'],
    name: 'n',
  };
  assert.deepEqual(stripInternal(p), p);
});

test('eventForViewer: проектировщику чистим нагрузку, сотруднику отдаём как есть', () => {
  const e = ev('all', { text: 't', price: 1 });
  const d = eventForViewer(e, { id: 'u2', role: 'designer' });
  assert.deepEqual(d?.payload, { text: 't' });
  const s = eventForViewer(e, { id: 'e1', role: 'engineer' });
  assert.deepEqual(s?.payload, { text: 't', price: 1 });
  assert.equal(eventForViewer(ev('veza_only'), { id: 'u2', role: 'designer' }), null);
});
