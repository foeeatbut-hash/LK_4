/** Сравнение: полоса снизу поверх списка. Список под ней не сдвигается, внизу у него оставлено место. */
import { X } from 'lucide-react';
import type { Product } from '../../../../catalog/products/library';
import { Btn } from '../../ui';
import { compareRows } from './view';

export default function CompareBar({ items, open, onToggle, onOpen, onRemove, onClear }: { items: Product[]; open: boolean; onToggle: () => void; onOpen: (o: Product) => void; onRemove: (o: Product) => void; onClear: () => void }) {
  const table = open && items.length > 1;
  return <section aria-label="Сравнение" className="cat-compare">
    <div className="cat-compare-head"><b>Сравнение · {items.length}</b>
      <div className="cat-compare-items">{items.map((o) => <span key={o.id} className="cat-compare-item"><button type="button" className="cat-mark" title={o.brand} onClick={() => onOpen(o)}>{o.brand}</button>
        <button type="button" className="fx-ibtn" aria-label={`Убрать из сравнения ${o.brand}`} title={`Убрать из сравнения ${o.brand}`} onClick={() => onRemove(o)}><X /></button></span>)}</div>
      <Btn tone={table ? 'plain' : 'primary'} className="min-w-[146px]" disabled={items.length < 2} onClick={onToggle}>{items.length < 2 ? 'Отметьте ещё одно' : table ? 'Свернуть таблицу' : 'Сравнить'}</Btn>
      <Btn tone="ghost" onClick={onClear}>Очистить</Btn></div>
    {table && <div className="cat-compare-body"><table className="fx-table"><thead><tr><th style={{ width: 176 }}>Параметр</th>{items.map((o) => <th key={o.id} style={{ minWidth: 160 }}><span className="cat-mark">{o.brand}</span> {o.maker}</th>)}</tr></thead>
      <tbody>{compareRows(items).map((r) => <tr key={r.label}><td className="cat-muted">{r.label}</td>{r.values.map((v, i) => <td key={i} data-changed={r.differs || undefined}>{v}</td>)}</tr>)}</tbody></table></div>}
  </section>;
}
