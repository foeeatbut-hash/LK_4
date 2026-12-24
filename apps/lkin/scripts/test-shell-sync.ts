/**
 * Рабочий стол едет за человеком: копия, обрыв связи, два компьютера, перезапуск.
 * База — в памяти, с теми же правилами версий, что у server/routes/shellState.ts.
 */
import assert from 'node:assert/strict';
import { ShellSync, type ShellTransport, type Stored } from '../src/lib/shellSync';
import { merge3 } from '../src/lib/shellMerge';

let n = 0;
const same = (what: string, got: unknown, want: unknown) => { assert.deepEqual(got, want, what); n++; };
const copy = <T,>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

function base() {
  const rows: Record<string, Record<string, Stored>> = {};
  const link = { up: true };
  const of = (user: string): ShellTransport => ({
    load: async () => { await tick(); return link.up ? copy(rows[user] || {}) : null; },
    put: async (part, version, value) => {
      await tick();
      if (!link.up) return { kind: 'later' };
      const mine = (rows[user] ||= {});
      if ((mine[part]?.version || 0) !== version) return { kind: 'conflict', current: copy(mine[part]) || null };
      mine[part] = { version: version + 1, value: copy(value) };
      return { kind: 'ok', version: version + 1 };
    },
  });
  return { rows, link, of };
}
/** Компьютер: своя память браузера, на экране — последнее показанное */
function pc(transport: ShellTransport, memory = new Map<string, string>()) {
  const shown: Record<string, any> = {};
  const from: string[] = [];
  const sync = new ShellSync(transport, { get: (k) => memory.get(k) ?? null, set: (k, v) => { memory.set(k, v); } }, 1);
  for (const part of ['windows', 'desk'] as const) sync.register(part, { conflict: part === 'desk' ? 'merge' : 'last', apply: (v, f) => { shown[part] = v; from.push(`${part}:${f}`); } });
  const save = (part: 'windows' | 'desk', v: any) => { shown[part] = v; sync.save(part, v); };
  return { sync, shown, from, save, memory };
}

async function main() {
  same('списки складываются', merge3({ a: ['x'] }, { a: ['x', 'y'] }, { a: ['x', 'z'] }), { a: ['x', 'y', 'z'] });
  same('убранное там убирается и здесь', merge3({ a: ['x', 'y'] }, { a: ['x', 'y'] }, { a: ['x'] }), { a: ['x'] });
  same('об одном поспорили — остаётся своё', merge3({ v: 1 }, { v: 2 }, { v: 3 }), { v: 2 });

  { // Перезапуск и другой компьютер
    const db = base();
    const a = pc(db.of('u'));
    await a.sync.bind('u');
    a.save('windows', { windows: [{ id: 'w1', x: 10 }] });
    same('ушло в базу', await a.sync.flush(), true);
    const again = pc(db.of('u'), a.memory);
    const binding = again.sync.bind('u');
    same('на своём компьютере стол сразу, до ответа базы', again.shown.windows, { windows: [{ id: 'w1', x: 10 }] });
    await binding;
    const b = pc(db.of('u'));
    await b.sync.bind('u');
    same('на чистом компьютере — тот же стол', b.shown.windows, { windows: [{ id: 'w1', x: 10 }] });
    const other = pc(db.of('v'), a.memory);
    await other.sync.bind('v');
    same('другой человек за этим же компьютером чужого не видит', other.shown.windows, null);
  }
  { // Обрыв
    const db = base();
    const a = pc(db.of('u'));
    await a.sync.bind('u');
    db.link.up = false;
    a.save('desk', { apps: ['/mail'] });
    same('без связи — не ушло', await a.sync.flush(200), false);
    a.sync.unbind();
    db.link.up = true;
    const again = pc(db.of('u'), a.memory);
    await again.sync.bind('u');
    await again.sync.flush();
    same('после перезапуска правка дошла', db.rows.u.desk.value, { apps: ['/mail'] });
  }
  { // Два компьютера сразу
    const db = base();
    const a = pc(db.of('u')), b = pc(db.of('u'));
    await a.sync.bind('u');
    a.save('desk', { apps: ['/x'], scale: 'M' }); await a.sync.flush();
    await b.sync.bind('u');
    a.save('desk', { apps: ['/x', '/a'], scale: 'M' }); b.save('desk', { apps: ['/x'], scale: 'L' });
    await a.sync.flush(); await b.sync.flush();
    same('значки: правки сложились', db.rows.u.desk.value, { apps: ['/x', '/a'], scale: 'L' });
    a.sync.changed('desk', db.rows.u.desk.version); await tick(20);
    same('и показались на первом', a.shown.desk, { apps: ['/x', '/a'], scale: 'L' });

    a.save('windows', { windows: [{ id: 'a' }] }); await a.sync.flush();
    const before = b.shown.windows;
    b.sync.changed('windows', 1); await tick(20);
    same('чужие окна посреди работы не всплывают', b.shown.windows, before);
    b.save('windows', { windows: [{ id: 'b' }] }); await b.sync.flush();
    same('действует последняя раскладка', db.rows.u.windows.value, { windows: [{ id: 'b' }] });
  }
  { // Открыли окно раньше, чем ответила база
    const db = base();
    db.rows.u = { windows: { version: 3, value: { windows: [{ id: 'old' }] } } };
    const a = pc(db.of('u'));
    const binding = a.sync.bind('u');
    a.save('windows', { windows: [{ id: 'new' }] });
    await binding; await a.sync.flush();
    same('новое добавилось к прежним', db.rows.u.windows.value.windows.map((w: any) => w.id).sort(), ['new', 'old']);
  }
  { // Правка во время отправки и смена человека
    const db = base();
    // Сеанс у запроса свой, как у настоящего сервера: чей он, решает вошедший
    let who = 'u';
    const session: ShellTransport = { load: () => db.of(who).load(), put: (...args) => db.of(who).put(...args) };
    const a = pc(session);
    await a.sync.bind('u');
    a.save('desk', { v: 1 }); const sending = a.sync.flush();
    await tick(); a.save('desk', { v: 2 }); await sending; await a.sync.flush();
    same('последняя правка не потерялась', db.rows.u.desk.value, { v: 2 });
    a.save('desk', { v: 3 }); void a.sync.flush(); a.sync.unbind(); who = 'v';
    await a.sync.bind('v'); await tick(20);
    same('следующему не досталось', [a.shown.desk, db.rows.v], [null, undefined]);
  }
  { // Испорченная строка
    const db = base();
    db.rows.u = { desk: { version: 5, value: null } };
    const a = pc(db.of('u'));
    await a.sync.bind('u');
    a.save('desk', { ok: 1 }); await a.sync.flush();
    same('записались поверх испорченного', db.rows.u.desk, { version: 6, value: { ok: 1 } });
  }
  console.log(`✓ стол в общей базе: ${n} проверок`);
}
main().catch((e) => { console.error('✗', e); process.exit(1); });
