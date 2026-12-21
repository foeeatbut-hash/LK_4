import type { KeyValue, Variant } from './types';

export interface VariantDiffItem {
  field: string;
  was: string;
  now: string;
}

const fmtVal = (kv?: KeyValue): string =>
  kv ? `${kv.value}${kv.unit ? ` ${kv.unit}` : ''}` : '—';

export function diffVariant(a: Variant, b: Variant): VariantDiffItem[] {
  const out: VariantDiffItem[] = [];
  const push = (field: string, was: string, now: string): void => {
    if (was !== now) out.push({ field, was, now });
  };

  push('Модель', a.designation, b.designation);
  if ((a.execution ?? '') !== (b.execution ?? '')) {
    push('Исполнение', a.execution || '—', b.execution || '—');
  }
  if ((a.margin?.text ?? '') !== (b.margin?.text ?? '')) {
    push('Запас', a.margin?.text ?? '—', b.margin?.text ?? '—');
  }

  const mapA = new Map<string, KeyValue>(a.values.map((v) => [v.key, v]));
  const mapB = new Map<string, KeyValue>(b.values.map((v) => [v.key, v]));
  const keys: string[] = [];
  for (const v of a.values) keys.push(v.key);
  for (const v of b.values) if (!mapA.has(v.key)) keys.push(v.key);

  for (const key of keys) {
    const va = mapA.get(key);
    const vb = mapB.get(key);
    const label = vb?.label ?? va?.label ?? key;
    push(label, fmtVal(va), fmtVal(vb));
  }
  return out;
}
