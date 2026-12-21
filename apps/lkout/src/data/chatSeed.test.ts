import assert from 'node:assert/strict';
import test from 'node:test';
import { buildInitialThreads } from './chatSeed';

test('демо-переписка: время не уходит назад по seq, seq идут подряд', () => {
  for (const t of buildInitialThreads()) {
    let prevTime = 0;
    t.messages.forEach((m, i) => {
      assert.equal(m.seq, i + 1, `${t.id}: seq подряд`);
      const ts = Date.parse(m.timestamp);
      assert.ok(ts >= prevTime, `${t.id}: сообщение ${m.id} раньше предыдущего`);
      prevTime = ts;
    });
  }
});
