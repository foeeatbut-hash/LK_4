/**
 * Детерминизм расчёта логики на TypeScript: часы стоят, случайность идёт только от зерна входа, так что тот же вход
 * даёт тот же выход (как у Python и WebAssembly). Один код на два места: `compute` формы (worker.ts) и метод для других
 * программ (modules/compute/tsWorker.ts).
 */
export async function withDeterminism<T>(seed: unknown, run: () => Promise<T> | T): Promise<T> {
  const RealDate = Date, realRandom = Math.random, realNow = performance.now.bind(performance);
  let a = (Number(seed) | 0) >>> 0;
  Math.random = () => { a = (a + 0x9e3779b9) >>> 0; let t = a ^ (a >>> 16); t = Math.imul(t, 0x21f0aaad); t ^= t >>> 15; t = Math.imul(t, 0x735a2d97); return ((t ^ (t >>> 15)) >>> 0) / 4294967296; };
  // Функция-конструктор, а не класс: `Date()` без `new` должен вернуть строку, как у настоящего Date, — класс
  // при таком вызове бросал TypeError, и расчёт падал как CRASH (M11). Intl и getTimezoneOffset не подменяются:
  // это пояс компьютера, а не время (см. docs/methodology/03-programs/modules.md)
  const FrozenDate = function (this: unknown, ...args: any[]) {
    if (!new.target) return new RealDate(0).toString();
    return args.length === 0 ? new RealDate(0) : new (RealDate as any)(...args);
  } as unknown as DateConstructor;
  (FrozenDate as any).prototype = RealDate.prototype;
  (FrozenDate as any).now = () => 0;
  (FrozenDate as any).parse = RealDate.parse;
  (FrozenDate as any).UTC = RealDate.UTC;
  (globalThis as any).Date = FrozenDate;
  performance.now = () => 0;
  try { return await run(); }
  finally { Math.random = realRandom; (globalThis as any).Date = RealDate; performance.now = realNow; }
}
