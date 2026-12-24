/**
 * Повтор одиночных запросов, которым просто не повезло.
 *
 *  • Чтение после обрыва соединения: сервер базы закрыл простаивавшее соединение,
 *    и первый запрос после паузы падал бы у человека на глазах. Чтение ничего не
 *    меняет — повторяем один раз на новом соединении.
 *  • Одиночная запись после взаимной блокировки: база откатила её целиком.
 *
 * Запись после обрыва НЕ повторяется: она могла успеть лечь в базу, и повтор создал
 * бы двойника. Внутри открытой транзакции не повторяется ничего: блокировка отменила
 * её всю, решать должен тот, кто её открыл.
 */
import { isDbDeadlock, isDbReset } from './dbError.js';

const READS = new Set(['findUnique', 'findUniqueOrThrow', 'findFirst', 'findFirstOrThrow', 'findMany', 'count', 'aggregate', 'groupBy']);
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Работа, которую при взаимной блокировке можно начать заново: база отменила её целиком */
export async function retryDeadlock<T>(work: () => Promise<T>, attempts = 4): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try { return await work(); }
    catch (error) {
      if (attempt >= attempts || !isDbDeadlock(error)) throw error;
      // Случайная пауза разводит двух соперников: без неё они столкнулись бы снова
      await pause(attempt * 40 + Math.random() * 80);
    }
  }
}

export function withDbRetry<T>(client: T): T {
  return (client as any).$extends({
    name: 'lkin-db-retry',
    query: {
      $allModels: {
        $allOperations: async ({ operation, args, query, __internalParams }: any) => {
          if (__internalParams?.transaction) return query(args);
          if (!READS.has(operation)) return retryDeadlock(() => query(args));
          const started = Date.now();
          try { return await query(args); }
          // Долгое ожидание — база недоступна целиком, второй заход лишь удвоил бы его
          catch (error) { if (Date.now() - started > 3000 || !isDbReset(error)) throw error; return query(args); }
        },
      },
    },
  }) as T;
}
