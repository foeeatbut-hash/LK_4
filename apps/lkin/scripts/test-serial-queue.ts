/**
 * Очередь правок Таблицы (server/serialQueue.ts). Проверка прав первой правки ждала
 * базу, второй — нет, и пара «убрать имя / задать имя» доходила до соавтора наоборот.
 *   npx tsx scripts/test-serial-queue.ts
 */
import { readFileSync } from 'node:fs';
import { serialQueue } from '../server/serialQueue';

let f = 0;
const ok = (n: string, c: boolean, d?: unknown) =>
  (c ? console.log('  ✓', n) : (f++, console.error('  ✗', n, d === undefined ? '' : JSON.stringify(d))));
const later = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

(async () => {
  const inOrder = serialQueue();
  const done: string[] = [];
  await Promise.all([
    inOrder(async () => { await later(30); done.push('медленная'); }),
    inOrder(async () => { done.push('быстрая'); }),
  ]);
  ok('быстрая не обгоняет медленную', done.join() === 'медленная,быстрая', done);

  let caught = '';
  const bad = inOrder(async () => { throw new Error('база недоступна'); }).catch((e) => { caught = e.message; });
  const after = await inOrder(async () => 'дальше');
  await bad;
  ok('ошибка уходит тому, кто поставил работу', caught === 'база недоступна', caught);
  ok('после ошибки очередь идёт дальше', after === 'дальше', after);

  const other = serialQueue();
  const order: string[] = [];
  await Promise.all([inOrder(async () => { await later(20); order.push('a'); }), other(async () => { order.push('b'); })]);
  ok('очереди разных окон друг друга не ждут', order.join() === 'b,a', order);

  ok('правки Таблицы проверяются по очереди',
    /packet\[0\] === 'office:x-op'\) void inOrder\(/.test(readFileSync('server/officeSockets.ts', 'utf8')));
  ok('и нумеруются по очереди', /await inOrder\(async/.test(readFileSync('server/officeSheetCollab.ts', 'utf8')));

  console.log(f ? `\nПРОВАЛОВ: ${f}` : '\nВСЕ ТЕСТЫ ПРОЙДЕНЫ');
  process.exit(f ? 1 : 0);
})();
