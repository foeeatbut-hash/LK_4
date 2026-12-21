/**
 * Совместная правка Офиса: проверки пакетов и пределы сеанса (C3, C19, C28, S12).
 *
 * Без базы и без сокетов: чистые части. Поведение обработчиков с отметкой
 * проверки и подменой курсоров — в test-office-bus.ts (два сервера на SQLite).
 */
import assert from 'node:assert/strict';
import * as Y from 'yjs';
import { Awareness, encodeAwarenessUpdate } from 'y-protocols/awareness';
import { hasBadFileId, PACKET_CHECK_MS } from '../server/officeSockets';
import { JournalBudget, awarenessClients, MAX_SESSION_BYTES } from '../server/officeCollab';
import { SheetShared } from '../server/officeSheetCollab';
import { sessionGate, SESSION_CHECK_MS } from '../server/sessionSockets';

let passed = 0;
const ok = (c: unknown, what: string) => { assert.ok(c, what); passed++; console.log(`✓ ${what}`); };

async function main() {
  // ── C3: fileId не строкой ──
  ok(hasBadFileId({ fileId: ['abc'] }), 'fileId массивом — отказ');
  ok(hasBadFileId({ fileId: 5 }) && hasBadFileId({ fileId: { id: 'x' } }), 'fileId числом или объектом — отказ');
  ok(!hasBadFileId({ fileId: 'abc' }) && !hasBadFileId({}) && !hasBadFileId({ fileId: null }) && !hasBadFileId(undefined), 'строка, нет поля, null — пропуск');
  ok(hasBadFileId([{ fileId: 'abc' }]), 'пакет-массив с fileId — отказ');
  ok(PACKET_CHECK_MS <= 2000, 'удачная проверка пакета годится не дольше 2 с');

  // ── C28: предел объёма сеанса ──
  const b = new JournalBudget(100);
  ok(b.take('f', 'k1', 60) && b.take('f', 'k1', 40), 'в пределах — принимается');
  ok(!b.take('f', 'k1', 1), 'сверх предела — отказ');
  ok(b.take('f', 'k2', 100), 'новый сеанс (другой ключ) — счёт с нуля');
  ok(b.take('g', 'k1', 100), 'у другого файла свой счёт');
  ok(MAX_SESSION_BYTES >= 64 * 1024 * 1024 && Number.isFinite(MAX_SESSION_BYTES), 'предел по умолчанию задан и конечен');

  // Таблица: журнал переполнен по объёму — понятный отказ, в шину не пишем
  let published = 0;
  const fakeBus: any = {
    on: () => {}, session: async () => ({ key: 'K' }),
    publish: async () => { published++; return published; },
  };
  const sheets = new SheetShared(fakeBus, { room: () => {} } as any);
  (sheets as any).budget = new JournalBudget(200);
  const op = { id: 'sheet.mutation.set-range-values', params: { v: 'x'.repeat(10) }, sheets: {} };
  ok('seq' in (await sheets.push('f', 'K', op, 's1', { actorId: 'u' })), 'правка Таблицы в пределах принята');
  const full: any = await sheets.push('f', 'K', { ...op, params: { v: 'x'.repeat(300) } }, 's1', { actorId: 'u' });
  ok(/переполнен/.test(full.error || '') && published === 1, 'сверх объёма — «журнал переполнен», в шину не записано');

  // ── C19: номера курсоров в обновлении ──
  const d1 = new Y.Doc(), d2 = new Y.Doc();
  const a1 = new Awareness(d1), a2 = new Awareness(d2);
  a1.setLocalState({ user: { name: 'А' } }); a2.setLocalState({ user: { name: 'Б' } });
  ok(JSON.stringify(awarenessClients(encodeAwarenessUpdate(a1, [d1.clientID]))) === JSON.stringify([d1.clientID]), 'номер своего курсора читается из обновления');
  const u2 = encodeAwarenessUpdate(a2, [d2.clientID]);
  ok(awarenessClients(u2)?.[0] === d2.clientID, 'и у другого окна — свой');
  ok(awarenessClients(new Uint8Array([5, 1])) === null, 'испорченное обновление — null');

  // ── S12: проверка сессии запоминается ненадолго ──
  let calls = 0, valid = true, local = true, t = 0;
  const gate = sessionGate({ validate: async () => { calls++; return valid ? { id: 'u' } : null; }, verify: () => (local ? 'u' : null) } as any, 'tok', () => t);
  await gate.check(); await gate.check(); await gate.check();
  ok(calls === 1, 'пакеты подряд — один запрос к базе, а не на каждый');
  t += SESSION_CHECK_MS + 1;
  await gate.check();
  ok(calls === 2, 'после срока — снова в базу');
  local = false;
  let refused = false; try { await gate.check(); } catch { refused = true; }
  ok(refused && calls === 2, 'отзыв этим сервером виден сразу, без базы');
  local = true; valid = false; gate.reset();
  refused = false; try { await gate.check(); } catch { refused = true; }
  ok(refused, 'отзыв в базе после сброса — отказ');
  ok(SESSION_CHECK_MS <= 2000, 'проверка сессии годится не дольше 2 с');

  console.log(`✓ Офис, проверки пакетов и пределы: ${passed} проверок пройдено`);
}
// Шина Офиса держит таймеры: выходим явно
main().then(() => process.exit(0), (e) => { console.error('✗', e); process.exit(1); });
