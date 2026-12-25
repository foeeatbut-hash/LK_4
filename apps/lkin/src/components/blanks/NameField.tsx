/** Имя файла: обычный текст и части в квадратных скобках — «Паспорт [Тег] от [Дата]» */
import React from 'react';
import { Plus } from 'lucide-react';
import ContextMenu from '../ContextMenu';
import { Btn, Input } from '../ui';
import { NAME_PARTS, nameToWords, wordsToName, type Names } from './names';

export default function NameField({ value, names, onChange, disabled, sample }: { value: string; names: Names; onChange: (pattern: string) => void; disabled?: boolean; sample?: string }) {
  const input = React.useRef<HTMLInputElement>(null);
  const back = React.useRef(new Map<string, string>());
  const [text, setText] = React.useState('');
  const [menu, setMenu] = React.useState<{ x: number; y: number } | null>(null);
  const sent = React.useRef<string | null>(null);
  React.useEffect(() => {
    // Своя же правка, вернувшаяся сверху: курсор и недописанная скобка остаются на месте
    if (sent.current === value) return;
    const w = nameToWords(value, names);
    back.current = w.back;
    setText(w.text);
  }, [value, names]);
  const change = (t: string) => { setText(t); const p = wordsToName(t, back.current); sent.current = p; onChange(p); };
  const insert = (label: string) => {
    const el = input.current;
    const at = el?.selectionStart ?? text.length;
    const to = el?.selectionEnd ?? at;
    const put = `${at && !/[\s_-]$/.test(text.slice(0, at)) ? ' ' : ''}[${label}]`;
    change(text.slice(0, at) + put + text.slice(to));
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(at + put.length, at + put.length); });
  };
  return (
    <div className="flex flex-col gap-1">
      <span className="fx-label">Имя файла</span>
      <div className="flex gap-1.5">
        <Input ref={input} value={text} disabled={disabled} onChange={(e) => change(e.target.value)} placeholder="Паспорт [Тег]" aria-label="Имя файла" className="min-w-0 flex-1" />
        <Btn disabled={disabled} title="Вставить тег, дату или данные проекта" onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setMenu({ x: r.left, y: r.bottom + 2 }); }}><Plus />Вставить</Btn>
      </div>
      {sample !== undefined && <span className="fx-hint truncate" title={sample}>{sample ? `Получится: ${sample}` : 'Выберите позицию, и здесь появится готовое имя'}</span>}
      {menu && <ContextMenu {...menu} onClose={() => setMenu(null)} items={NAME_PARTS.map((p) => ({ label: p.label, onClick: () => insert(p.label) }))} />}
    </div>
  );
}
