/** Поле, в которое выбирают параметр: показывает его имя словами, по нажатию открывает список */
import React from 'react';
import { ChevronDown } from 'lucide-react';
import Popover from '../../Popover';
import { chipLabel } from '../names';
import ParamPicker, { type Pickable, type PickBase } from './ParamPicker';

export default function PickButton({ value, onPick, label, base }: { value: string; onPick: (p: Pickable) => void; label: string; base: PickBase }) {
  const [at, setAt] = React.useState<HTMLElement | null>(null);
  return (
    <>
      <button type="button" aria-label={label} aria-expanded={!!at} onClick={(e) => setAt(at ? null : e.currentTarget)} className="fx-input flex min-w-0 flex-1 items-center gap-1 text-left">
        <span className={`min-w-0 flex-1 truncate ${value ? '' : 'text-slate-400'}`}>{value ? chipLabel(value, base.names) : 'Выберите параметр'}</span>
        <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-400" />
      </button>
      {at && <Popover anchor={at} onClose={() => setAt(null)} label={label}><ParamPicker {...base} onPick={(p) => { onPick(p); setAt(null); }} className="h-[360px] w-[320px]" /></Popover>}
    </>
  );
}
