import type { ProgramInput, Variant } from './types';

// Канонический JSON: ключи по алфавиту, undefined выбрасывается — один и тот же вход
// в разном порядке даёт один хэш.
function canon(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v ?? null);
  if (Array.isArray(v)) return `[${v.map(canon).join(',')}]`;
  const o = v as Record<string, unknown>;
  const keys = Object.keys(o).filter((k) => o[k] !== undefined).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canon(o[k])}`).join(',')}}`;
}

// cyrb53: 53 бита без зависимостей и без node:crypto — пакет работает и в браузере.
function cyrb53(text: string, seed = 0): number {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}

/**
 * Хэш результата подбора для привязки версии позиции. В него входят вход,
 * модель, рабочая точка и версии программы и каталога: обновился каталог или
 * логика — хэш другой, позиция становится `stale`.
 */
export function resultHash(input: ProgramInput, variant: Variant): string {
  const text = canon({
    input,
    program: variant.programId,
    programVersion: variant.programVersion,
    catalogEdition: variant.catalogEdition,
    modelId: variant.modelId,
    execution: variant.execution,
    point: variant.operatingPoint,
    values: variant.values.map((x) => [x.key, x.value]),
  });
  return cyrb53(text).toString(16).padStart(14, '0');
}
