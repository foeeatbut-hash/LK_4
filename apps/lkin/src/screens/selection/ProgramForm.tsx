import React, { useEffect, useState } from 'react';
import type { InputField, ProgramDescriptor, ProgramInput } from '@veza/selection';

function buildRaw(fields: InputField[], init?: ProgramInput): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of fields) { const v = init?.[f.key] ?? f.default; out[f.key] = v === undefined ? '' : String(v); }
  return out;
}

export const ProgramForm: React.FC<{ descriptor: ProgramDescriptor; initialInput?: ProgramInput; disabled?: boolean; onSubmit: (input: ProgramInput) => void }> = ({ descriptor, initialInput, disabled, onSubmit }) => {
  const [raw, setRaw] = useState<Record<string, string>>(() => buildRaw(descriptor.fields, initialInput));
  const [errors, setErrors] = useState<Record<string, string>>({});
  useEffect(() => { setRaw(buildRaw(descriptor.fields, initialInput)); setErrors({}); }, [descriptor.id, initialInput]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const nextErr: Record<string, string> = {};
    const parsed: ProgramInput = {};
    for (const f of descriptor.fields) {
      const s = (raw[f.key] ?? '').trim();
      if (!s) { if (f.required) nextErr[f.key] = 'Обязательное поле'; continue; }
      if (f.type === 'number') {
        const n = Number(s.replace(',', '.'));
        if (!Number.isFinite(n)) nextErr[f.key] = 'Введите число';
        else if (f.min !== undefined && n < f.min) nextErr[f.key] = `Не меньше ${f.min}`;
        else if (f.max !== undefined && n > f.max) nextErr[f.key] = `Не больше ${f.max}`;
        else parsed[f.key] = n;
      } else parsed[f.key] = s;
    }
    setErrors(nextErr);
    if (Object.keys(nextErr).length === 0) onSubmit(parsed);
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-3" noValidate>
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
        {descriptor.fields.map((f) => (
          <label key={f.key} className="flex flex-col gap-1 text-xs">
            <span>{f.label}{f.unit ? ` (${f.unit})` : ''}{f.required ? ' *' : ''}</span>
            {f.type === 'choice' ? (
              <select value={raw[f.key] ?? ''} disabled={disabled} onChange={(e) => setRaw((p) => ({ ...p, [f.key]: e.target.value }))} className="fx-input">
                {!f.required && <option value="">—</option>}
                {(f.options ?? []).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            ) : (
              <input type="number" step="any" disabled={disabled} value={raw[f.key] ?? ''} onChange={(e) => setRaw((p) => ({ ...p, [f.key]: e.target.value }))} className="fx-input" />
            )}
            {errors[f.key] && <span className="text-rose-500">{errors[f.key]}</span>}
          </label>
        ))}
      </div>
      <button type="submit" disabled={disabled} className="fx-btn fx-btn-primary fx-btn-sm">Подобрать</button>
    </form>
  );
};
