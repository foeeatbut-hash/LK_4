import React, { useMemo, useState } from 'react';
import { CATALOG_SNAPSHOT, PROGRAM_IDS, PROGRAMS, type ProgramDescriptor, type ProgramId, type ProgramInput, type SelectResult, type Variant } from '@veza/selection';
import { CompareView } from './CompareView';
import { ProgramForm } from './ProgramForm';
import { VariantsTable } from './VariantsTable';

const CLASS_LABEL: Record<ProgramDescriptor['equipmentClass'], string> = { fan: 'Вентиляторы', valve: 'Клапаны', heater: 'Нагреватели' };

export default function SelectionScreen() {
  const [programId, setProgramId] = useState<ProgramId>(PROGRAM_IDS[0]!);
  const [result, setResult] = useState<SelectResult | null>(null);
  const [selected, setSelected] = useState<Variant | null>(null);
  const [comparePair, setComparePair] = useState<[Variant, Variant] | null>(null);

  const grouped = useMemo(() => {
    const map: Record<ProgramDescriptor['equipmentClass'], ProgramDescriptor[]> = { fan: [], valve: [], heater: [] };
    for (const id of PROGRAM_IDS) map[PROGRAMS[id].descriptor.equipmentClass].push(PROGRAMS[id].descriptor);
    return map;
  }, []);

  const descriptor = PROGRAMS[programId].descriptor;
  const handleRun = (input: ProgramInput) => {
    const res = PROGRAMS[programId].select(input, CATALOG_SNAPSHOT);
    setResult(res); setSelected(res.variants[0] ?? null); setComparePair(null);
  };

  return (
    <div className="flex h-full bg-[var(--flux-surface)] text-[var(--flux-text)]">
      <aside className="w-56 shrink-0 border-r border-[var(--flux-line)] p-3 space-y-3 overflow-auto">
        <div className="text-sm font-semibold">Подбор</div>
        {(['fan', 'valve', 'heater'] as const).map((cls) => (
          <div key={cls} className="space-y-1">
            <div className="text-[11px] font-medium text-[var(--flux-text-muted)]">{CLASS_LABEL[cls]}</div>
            {grouped[cls].map((d) => (
              <button key={d.id} type="button" onClick={() => { setProgramId(d.id); setResult(null); setSelected(null); setComparePair(null); }}
                className={`w-full text-left px-2 py-1 rounded text-xs ${programId === d.id ? 'bg-emerald-600/20 font-medium' : 'hover:bg-[var(--flux-hover)]'}`}>
                {d.title}
              </button>
            ))}
          </div>
        ))}
      </aside>
      <main className="flex-1 min-w-0 p-4 space-y-4 overflow-auto">
        <ProgramForm descriptor={descriptor} onSubmit={handleRun} />
        {result && <VariantsTable variants={result.variants} warnings={result.warnings} selectedModelId={selected?.modelId} onSelect={setSelected} onCompare={(a, b) => setComparePair([a, b])} onOpenCatalogPage={() => {}} />}
        {comparePair && <CompareView left={comparePair[0]} right={comparePair[1]} onClose={() => setComparePair(null)} />}
      </main>
    </div>
  );
}
