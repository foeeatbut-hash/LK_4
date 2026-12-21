import React, { useState } from 'react';
import type { SourceRef, Variant, Warning } from '@veza/selection';

export const VariantsTable: React.FC<{
  variants: Variant[]; warnings: Warning[]; selectedModelId?: string; designerModelId?: string;
  onSelect: (v: Variant) => void; onCompare: (a: Variant, b: Variant) => void; onOpenCatalogPage: (s: SourceRef) => void;
}> = ({ variants, warnings, selectedModelId, designerModelId, onSelect, onCompare, onOpenCatalogPage }) => {
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const toggle = (id: string) => setCompareIds((p) => (p.includes(id) ? p.filter((x) => x !== id) : p.length >= 2 ? [p[1]!, id] : [...p, id]));

  return (
    <div className="space-y-2 text-xs">
      {warnings.length > 0 && <div className="rounded border border-amber-400/50 bg-amber-500/10 p-2">{warnings.map((w) => <div key={w.code}>{w.text}</div>)}</div>}
      <div className="flex justify-between items-center">
        <span>Вариантов: {variants.length}</span>
        <button type="button" disabled={compareIds.length !== 2} onClick={() => { const a = variants.find((v) => v.modelId === compareIds[0]); const b = variants.find((v) => v.modelId === compareIds[1]); if (a && b) onCompare(a, b); }} className="fx-btn fx-btn-sm">Сравнить ({compareIds.length}/2)</button>
      </div>
      <table className="fx-table w-full">
        <thead><tr><th>Модель</th><th>Запас</th><th>Каталог</th><th>Сравн.</th></tr></thead>
        <tbody>
          {variants.map((v) => (
            <tr key={v.modelId} onClick={() => onSelect(v)} className={`cursor-pointer ${selectedModelId === v.modelId ? 'bg-emerald-500/10' : ''}`}>
              <td><div>{v.designation}</div>{designerModelId === v.modelId && <span className="text-sky-500">вариант проектировщика</span>}</td>
              <td>{v.margin?.text ?? '—'}</td>
              <td><button type="button" onClick={(e) => { e.stopPropagation(); onOpenCatalogPage(v.source); }} className="text-sky-500 hover:underline">{v.catalogEdition} · {v.source.label}</button></td>
              <td onClick={(e) => e.stopPropagation()}><input type="checkbox" checked={compareIds.includes(v.modelId)} onChange={() => toggle(v.modelId)} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};
