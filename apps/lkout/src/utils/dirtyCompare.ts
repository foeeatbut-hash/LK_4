/**
 * Стабильная сериализация значений форм для проверки «есть ли несохранённые правки».
 * Сравнивает именно значения (а не факт касания поля): если вернуть прежнее значение,
 * сериализация снова совпадёт с исходной и признак несохранённого снимется.
 */
function normalize(value: unknown): unknown {
  if (value === undefined || value === null) return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' || typeof value === 'boolean') return value;
  if (Array.isArray(value)) return value.map(normalize);
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const v = (value as Record<string, unknown>)[key];
      if (v !== undefined) out[key] = normalize(v);
    }
    return out;
  }
  return String(value);
}

export function stableSerialize(value: unknown): string {
  return JSON.stringify(normalize(value));
}

export function valuesEqual(a: unknown, b: unknown): boolean {
  return stableSerialize(a) === stableSerialize(b);
}
