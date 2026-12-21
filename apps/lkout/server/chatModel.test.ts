import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ChatMessage } from '../src/types/hvac';
import {
  ClockSync,
  EMPTY_SYNC,
  MAX_AUTO_RETRIES,
  advanceReadMarker,
  applyPage,
  backoffDelay,
  canEditMessage,
  compareMessages,
  createPending,
  firstUnreadSeq,
  mergeMessages,
  normalizeMessages,
  patchPending,
  readByPeer,
  selectPage,
  shouldAutoRetry,
  unreadMessages,
  type SyncMessage,
} from './chatModel';

function msg(seq: number, extra: Partial<ChatMessage> = {}): ChatMessage {
  return {
    id: `m${seq}`,
    sender: 'veza',
    authorId: 'veza-1',
    authorName: 'Сергей',
    timestamp: new Date(Date.UTC(2026, 10, 24, 8, 0, seq)).toISOString(),
    text: `текст ${seq}`,
    seq,
    rev: seq,
    ...extra,
  };
}

const range = (n: number): ChatMessage[] => Array.from({ length: n }, (_, i) => msg(i + 1));

// ---------- порядок и дубли ----------

test('порядок — по seq, а не по времени: часы сервера могут «идти назад»', () => {
  const a = msg(1, { timestamp: '2026-11-24T10:00:00.000Z' });
  const b = msg(2, { timestamp: '2026-11-24T09:00:00.000Z' });
  assert.deepEqual(mergeMessages([], [b, a]).map((m) => m.id), ['m1', 'm2']);
});

test('одинаковое время: порядок задаёт seq', () => {
  const t = '2026-11-24T10:00:00.000Z';
  const merged = mergeMessages([], [msg(3, { timestamp: t }), msg(1, { timestamp: t }), msg(2, { timestamp: t })]);
  assert.deepEqual(merged.map((m) => m.seq), [1, 2, 3]);
});

test('повторная доставка того же сообщения не даёт дубля', () => {
  const once = mergeMessages([], [msg(1), msg(2)]);
  const twice = mergeMessages(once, [msg(2), msg(1), msg(2)]);
  assert.equal(twice.length, 2);
});

test('неподтверждённое заменяется серверной копией по clientId', () => {
  const p = createPending({
    clientId: 'c1',
    text: 'привет',
    author: { id: 'u1', name: 'Анна' },
    atMs: Date.parse('2026-11-24T10:00:00Z'),
  });
  const list = mergeMessages([msg(1), p], []);
  assert.equal(list[1].pending?.state, 'sending');
  const server = msg(2, { clientId: 'c1', authorId: 'u1', sender: 'user', text: 'привет' });
  const after = mergeMessages(list, [server]);
  assert.equal(after.length, 2);
  assert.equal(after[1].id, 'm2');
  assert.equal(after[1].pending, undefined);
});

test('неподтверждённые идут после подтверждённых даже при «будущем» времени сервера', () => {
  const p = createPending({ clientId: 'c1', text: 'x', author: { id: 'u', name: 'А' }, atMs: 0 });
  const sorted = [p, msg(5, { timestamp: '2030-01-01T00:00:00.000Z' })].sort(compareMessages);
  assert.equal(sorted[0].id, 'm5');
});

test('версии: старая копия новую не затирает, удалённое не оживает', () => {
  const v3 = msg(1, { rev: 3, text: 'правка', editedAt: '2026-11-24T09:00:00.000Z' });
  const v1 = msg(1, { rev: 1 });
  assert.equal(mergeMessages([v3], [v1])[0].text, 'правка');
  assert.equal(mergeMessages([v1], [v3])[0].text, 'правка');
  const dead = msg(1, { rev: 4, text: '', deletedAt: '2026-11-24T10:00:00.000Z' });
  const stale = msg(1, { rev: 3, text: 'правка' });
  const merged = mergeMessages([dead], [stale]);
  assert.ok(merged[0].deletedAt);
  // равная версия: побеждает удалённое
  const alive = msg(1, { rev: 4, text: 'живое' });
  assert.ok(mergeMessages([dead], [alive])[0].deletedAt);
});

test('patchPending: смена состояния и снятие', () => {
  const p = createPending({ clientId: 'c1', text: 'x', author: { id: 'u', name: 'А' }, atMs: 0 });
  const failed = patchPending([p], 'c1', { state: 'failed', error: 'нет связи' });
  assert.equal(failed[0].pending?.state, 'failed');
  assert.equal(patchPending(failed, 'c1', null).length, 0);
});

// ---------- повтор отправки ----------

test('пауза растёт вдвое, не больше 30 с, разброс в пределах 20 %', () => {
  assert.equal(backoffDelay(1, () => 0.5), 1000);
  assert.equal(backoffDelay(2, () => 0.5), 2000);
  assert.equal(backoffDelay(5, () => 0.5), 16000);
  assert.equal(backoffDelay(9, () => 0.5), 30000);
  assert.equal(backoffDelay(3, () => 0), 3200);
  assert.equal(backoffDelay(3, () => 1), 4800);
  assert.equal(backoffDelay(0, () => 0.5), 1000);
});

test('повторяем только при обрыве связи и не бесконечно', () => {
  assert.equal(shouldAutoRetry('NETWORK', 1), true);
  assert.equal(shouldAutoRetry('NETWORK', MAX_AUTO_RETRIES), false);
  assert.equal(shouldAutoRetry('VALIDATION', 0), false);
  assert.equal(shouldAutoRetry('FORBIDDEN', 0), false);
});

// ---------- часы ----------

test('поправка на часы берётся по самому короткому ответу', () => {
  const c = new ClockSync();
  // часы браузера отстают на 5 с: сервер 1000_000, браузер 995_000
  c.observe(1_000_300, 995_000, 995_600); // rtt 600, offset 5000
  c.observe(1_000_050, 995_000, 995_100); // rtt 100, offset 5000
  c.observe(1_002_000, 995_000, 996_000); // rtt 1000, offset 6500 — хуже
  assert.equal(Math.round(c.offsetMs), 5000);
  assert.equal(Math.round(c.now(995_000)), 1_000_000);
});

test('нелепые измерения игнорируются', () => {
  const c = new ClockSync();
  c.observe(NaN, 0, 10);
  c.observe(5, 100, 50); // отрицательный rtt
  c.observe(5, 0, 90_000); // слишком долго
  assert.equal(c.offsetMs, 0);
});

// ---------- прочитанное ----------

test('непрочитанное: чужие после отметки, без своих, удалённых и служебных', () => {
  const list = [
    msg(1),
    msg(2, { authorId: 'me', sender: 'user' }),
    msg(3),
    msg(4, { deletedAt: '2026-11-24T10:00:00.000Z' }),
    msg(5, { kind: 'system' }),
    msg(6, { internal: true }),
    msg(7),
  ];
  const scope = { viewerId: 'me' };
  assert.deepEqual(unreadMessages(list, 1, scope).map((m) => m.seq), [3, 7]);
  assert.equal(firstUnreadSeq(list, 1, scope), 3);
  assert.equal(firstUnreadSeq(list, 7, scope), null);
  assert.deepEqual(unreadMessages(list, 5, { viewerId: 'me', seesInternal: true }).map((m) => m.seq), [6, 7]);
});

test('отметка прочтения: только вперёд, не дальше последнего, повтор безвреден', () => {
  assert.equal(advanceReadMarker(3, 5, 10), 5);
  assert.equal(advanceReadMarker(5, 3, 10), 5);
  assert.equal(advanceReadMarker(3, 99, 10), 10);
  assert.equal(advanceReadMarker(advanceReadMarker(3, 5, 10), 5, 10), 5);
  assert.equal(advanceReadMarker(3, NaN, 10), 3);
});

test('галочка «прочитано» по отметке другой стороны', () => {
  assert.equal(readByPeer(msg(3), 3), true);
  assert.equal(readByPeer(msg(4), 3), false);
  const p = createPending({ clientId: 'c', text: 'x', author: { id: 'u', name: 'А' }, atMs: 0 });
  assert.equal(readByPeer(p, 100), false);
});

// ---------- страницы ----------

test('последняя страница и подгрузка вверх без пропусков и повторов', () => {
  const all = range(120);
  const last = selectPage(all, { limit: 50 });
  assert.deepEqual([last.items[0].seq, last.items.at(-1)?.seq], [71, 120]);
  assert.equal(last.hasMoreBefore, true);
  assert.equal(last.hasMoreAfter, false);
  const prev = selectPage(all, { beforeSeq: 71, limit: 50 });
  assert.deepEqual([prev.items[0].seq, prev.items.at(-1)?.seq], [21, 70]);
  const first = selectPage(all, { beforeSeq: 21, limit: 50 });
  assert.deepEqual([first.items[0].seq, first.items.at(-1)?.seq], [1, 20]);
  assert.equal(first.hasMoreBefore, false);
});

test('короткая и пустая история', () => {
  assert.deepEqual(selectPage([], { limit: 10 }), { items: [], hasMoreBefore: false, hasMoreAfter: false });
  const s = selectPage(range(3), { limit: 10 });
  assert.equal(s.items.length, 3);
  assert.equal(s.hasMoreBefore, false);
  assert.equal(selectPage(range(3), { beforeSeq: 1 }).items.length, 0);
});

test('размер страницы ограничен', () => {
  assert.equal(selectPage(range(300), { limit: 9999 }).items.length, 100);
  assert.equal(selectPage(range(300), { limit: -5 }).items.length, 1);
  assert.equal(selectPage(range(300), { limit: NaN }).items.length, 40);
});

test('окно вокруг сообщения, у краёв окно сдвигается', () => {
  const all = range(100);
  const mid = selectPage(all, { aroundSeq: 50, limit: 20 });
  assert.deepEqual([mid.items[0].seq, mid.items.at(-1)?.seq], [40, 59]);
  assert.equal(mid.hasMoreBefore && mid.hasMoreAfter, true);
  const top = selectPage(all, { aroundSeq: 2, limit: 20 });
  assert.deepEqual([top.items[0].seq, top.items.at(-1)?.seq], [1, 20]);
  assert.equal(top.hasMoreBefore, false);
  const bottom = selectPage(all, { aroundSeq: 100, limit: 20 });
  assert.equal(bottom.items.at(-1)?.seq, 100);
  assert.equal(bottom.hasMoreAfter, false);
});

test('окно вокруг пропавшего seq берёт ближайшее следующее', () => {
  const all = range(10).filter((m) => m.seq !== 5);
  const w = selectPage(all, { aroundSeq: 5, limit: 4 });
  assert.ok(w.items.some((m) => m.seq === 6));
});

test('опрос по rev: изменённое, по порядку версий, с продолжением', () => {
  const all = range(10).map((m) => ({ ...m }));
  all[2].rev = 20; // правка
  all[5].rev = 21; // удаление
  const d = selectPage(all, { sinceRev: 10 });
  assert.deepEqual(d.items.map((m) => m.seq), [3, 6]);
  assert.equal(d.hasMoreAfter, false);
  const part = selectPage(all, { sinceRev: 0, limit: 4 });
  assert.equal(part.items.length, 4);
  assert.equal(part.hasMoreAfter, true);
  assert.deepEqual(selectPage(all, { sinceRev: 21 }).items, []);
});

test('подгрузка вниз после перехода к найденному', () => {
  const all = range(30);
  const down = selectPage(all, { afterSeq: 10, limit: 10 });
  assert.deepEqual([down.items[0].seq, down.items.at(-1)?.seq], [11, 20]);
  assert.equal(down.hasMoreAfter, true);
  assert.equal(down.hasMoreBefore, true);
});

// ---------- состояние темы ----------

test('applyPage: последняя страница, потом подгрузка вверх и опрос', () => {
  const all = range(100);
  const lastPage = selectPage(all, { limit: 40 });
  let st = applyPage(EMPTY_SYNC, { messages: lastPage.items, rev: 100, ...lastPage }, 'latest');
  assert.equal(st.messages.length, 40);
  assert.equal(st.hasMoreBefore, true);
  const older = selectPage(all, { beforeSeq: 61, limit: 40 });
  st = applyPage(st, { messages: older.items, rev: 100, ...older }, 'older');
  assert.equal(st.messages.length, 80);
  assert.equal(st.messages[0].seq, 21);
  // опрос: правка 70 и новое 101
  const changed = [msg(70, { rev: 101, text: 'правка' }), msg(101, { rev: 102 })];
  st = applyPage(st, { messages: changed, rev: 102, hasMoreBefore: false, hasMoreAfter: false }, 'delta');
  assert.equal(st.messages.find((m) => m.seq === 70)?.text, 'правка');
  assert.equal(st.messages.at(-1)?.seq, 101);
  assert.equal(st.rev, 102);
  // тот же ответ ещё раз — без изменений
  const again = applyPage(st, { messages: changed, rev: 102, hasMoreBefore: false, hasMoreAfter: false }, 'delta');
  assert.equal(again.messages.length, st.messages.length);
});

test('applyPage: ответы опроса вразнобой курсор не отодвигают назад', () => {
  const base = applyPage(EMPTY_SYNC, { messages: range(5), rev: 5, hasMoreBefore: false, hasMoreAfter: false }, 'latest');
  const newer = applyPage(base, { messages: [msg(6, { rev: 9 })], rev: 9, hasMoreBefore: false, hasMoreAfter: false }, 'delta');
  const stale = applyPage(newer, { messages: [msg(3, { rev: 7 })], rev: 7, hasMoreBefore: false, hasMoreAfter: false }, 'delta');
  assert.equal(stale.rev, 9);
});

test('applyPage: усечённый опрос двигает курсор по последнему полученному', () => {
  const base = applyPage(EMPTY_SYNC, { messages: range(2), rev: 2, hasMoreBefore: false, hasMoreAfter: false }, 'latest');
  const part = applyPage(
    base,
    { messages: [msg(3, { rev: 3 }), msg(4, { rev: 4 })], rev: 50, hasMoreBefore: false, hasMoreAfter: true },
    'delta',
  );
  assert.equal(part.rev, 4);
});

test('applyPage: окно «вокруг» — новое за краем не подмешиваем; свои неотправленные сохраняем', () => {
  const p = createPending({ clientId: 'c', text: 'x', author: { id: 'u', name: 'А' }, atMs: 0 });
  const start: typeof EMPTY_SYNC = { ...EMPTY_SYNC, messages: [p] as SyncMessage[] };
  const w = selectPage(range(100), { aroundSeq: 20, limit: 20 });
  let st = applyPage(start, { messages: w.items, rev: 100, ...w }, 'around');
  assert.equal(st.hasMoreAfter, true);
  assert.equal(st.messages.at(-1)?.pending?.state, 'sending');
  st = applyPage(st, { messages: [msg(101, { rev: 101 }), msg(15, { rev: 102, text: 'п' })], rev: 102, hasMoreBefore: false, hasMoreAfter: false }, 'delta');
  assert.equal(st.messages.some((m) => m.seq === 101), false);
  assert.equal(st.messages.find((m) => m.seq === 15)?.text, 'п');
});

test('applyPage: отправленное подтверждено в «последней странице» — копии нет', () => {
  const p = createPending({ clientId: 'c', text: 'x', author: { id: 'u', name: 'А' }, atMs: 0 });
  const st0 = { ...EMPTY_SYNC, messages: [p] as SyncMessage[] };
  const st = applyPage(st0, { messages: [msg(1, { clientId: 'c', authorId: 'u' })], rev: 1, hasMoreBefore: false, hasMoreAfter: false }, 'latest');
  assert.equal(st.messages.length, 1);
  assert.equal(st.messages[0].pending, undefined);
});

// ---------- правила правки ----------

test('правка и удаление: только автор, только свежее, не служебное и не удалённое', () => {
  const now = Date.parse('2026-11-24T12:00:00Z');
  const mine = msg(1, { authorId: 'me', timestamp: '2026-11-24T08:00:00.000Z' });
  assert.equal(canEditMessage(mine, 'me', now), true);
  assert.equal(canEditMessage(mine, 'other', now), false);
  assert.equal(canEditMessage(mine, 'me', now + 24 * 3600_000), false);
  assert.equal(canEditMessage({ ...mine, deletedAt: 'x' }, 'me', now), false);
  assert.equal(canEditMessage({ ...mine, kind: 'system' }, 'me', now), false);
  assert.equal(canEditMessage({ ...mine, seq: undefined }, 'me', now), false);
});

// ---------- старые данные ----------

test('normalizeMessages: seq и rev по времени, повторный вызов ничего не меняет', () => {
  const old: ChatMessage[] = [
    { id: 'b', sender: 'veza', authorName: 'В', timestamp: '2026-11-24T11:00:00.000Z', text: '2' },
    { id: 'a', sender: 'user', authorName: 'П', timestamp: '2026-11-24T08:00:00.000Z', text: '1' },
  ];
  const n = normalizeMessages(old);
  assert.deepEqual(n.messages.map((m) => [m.id, m.seq]), [['a', 1], ['b', 2]]);
  assert.equal(n.rev, 2);
  const again = normalizeMessages(n.messages);
  assert.deepEqual(again.messages, n.messages);
  assert.equal(again.rev, 2);
});

test('applyPage merge: результат своей отправки не двигает курсор опроса', () => {
  const base = applyPage(EMPTY_SYNC, { messages: range(5), rev: 5, hasMoreBefore: false, hasMoreAfter: false }, 'latest');
  // ВЕЗА написал (rev 6), затем я (rev 7): мой ответ пришёл первым
  const mine = applyPage(base, { messages: [msg(7, { rev: 7, clientId: 'c-mine' })], rev: 7, hasMoreBefore: false, hasMoreAfter: false }, 'merge');
  assert.equal(mine.rev, 5);
  const poll = applyPage(mine, { messages: [msg(6, { rev: 6 }), msg(7, { rev: 7, clientId: 'c-mine' })], rev: 7, hasMoreBefore: false, hasMoreAfter: false }, 'delta');
  assert.deepEqual(poll.messages.map((m) => m.seq), [1, 2, 3, 4, 5, 6, 7]);
  assert.equal(poll.rev, 7);
});
