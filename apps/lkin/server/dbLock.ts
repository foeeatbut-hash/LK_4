/**
 * «Только один сразу» на всю базу.
 *
 * У каждого сотрудника свой сервер, общая только база, поэтому очередь или Map
 * в памяти соседний компьютер не останавливает. Замок держит сама база отдельным
 * сеансом: программа упала или пропала сеть — сеанс кончился, замок снят.
 *
 * Внутри работы можно открывать транзакции и писать как обычно. Не берите второй
 * замок внутри первого: два компьютера, взявшие их в разном порядке, будут ждать
 * друг друга до конца срока.
 */
import { getPrisma } from './context.js';
import { namedLockOf } from './schemaRuntime.js';

const queues = new Map<string, Promise<unknown>>();

/**
 * Выполнить работу под замком `name`. Не достался за `waitMs` — ошибка DB_BUSY (409).
 * Свои запросы этого компьютера сначала встают в очередь в памяти: так на одно имя
 * уходит не больше одного соединения с базой.
 */
export async function withDbLock<T>(name: string, work: () => Promise<T>, waitMs = 20_000): Promise<T> {
  const lock = namedLockOf(getPrisma());
  const run = (queues.get(name) || Promise.resolve()).then(() => (lock ? lock(name, waitMs, work) : work()));
  const tail = run.catch(() => undefined);
  queues.set(name, tail);
  try { return await run; } finally { if (queues.get(name) === tail) queues.delete(name); }
}
