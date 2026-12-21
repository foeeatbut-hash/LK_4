import React, { useMemo } from 'react';
import { diffVariant, type KeyValue, type Variant } from '@veza/selection';
import { X } from 'lucide-react';

const fmt = (kv?: KeyValue) => (kv ? `${kv.value}${kv.unit ? ` ${kv.unit}` : ''}` : '—');

export const CompareView: React.FC<{ left: Variant; right: Variant; leftLabel?: string; rightLabel?: string; onClose?: () => void }> = ({ left, right, leftLabel = 'Вариант 1', rightLabel = 'Вариант 2', onClose }) => {
  const diffs = useMemo(() => diffVariant(left, right), [left, right]);
  const rows = useMemo(() => {
    const list = [
      { label: 'Модель', a: left.designation, b: right.designation },
      { label: 'Запас', a: left.margin?.text ?? '—', b: right.margin?.text ?? '—' },
    ];
    const mapA = new Map(left.values.map((v) => [v.key, v]));
    const mapB = new Map(right.values.map((v) => [v.key, v]));
    const seen = new Set<string>();
    for (const v of [...left.values, ...right.values]) {
      if (seen.has(v.key)) continue;
      seen.add(v.key);
      list.push({ label: v.label, a: fmt(mapA.get(v.key)), b: fmt(mapB.get(v.key)) });
    }
    return list;
  }, [left, right]);

  return (
    <div className="rounded-lg border border-slate-700 bg-slate-900 text-slate-100 overflow-hidden text-xs">
      <div className="flex items-center justify-between px-3 py-2 border-b border-slate-700">
        <span className="font-medium">Сравнение ({diffs.length} отл.)</span>
        {onClose && <button type="button" onClick={onClose}><X className="w-4 h-4" /></button>}
      </div>
      <table className="w-full border-collapse">
        <thead><tr className="border-b border-slate-700 text-left text-slate-400"><th className="p-2">Параметр</th><th className="p-2">{leftLabel}</th><th className="p-2">{rightLabel}</th></tr></thead>
        <tbody>{rows.map((r) => <tr key={r.label} className={`border-b border-slate-800 ${r.a !== r.b ? 'bg-amber-500/10' : ''}`}><td className="p-2">{r.label}</td><td className="p-2">{r.a}</td><td className="p-2">{r.b}</td></tr>)}</tbody>
      </table>
    </div>
  );
};
