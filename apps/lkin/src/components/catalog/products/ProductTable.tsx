/** «Список»: те же изделия строками таблицы. */
import type { Product } from '../../../../catalog/products/library';
import { CompareButton } from './ProductCards';
import { shortRange, titleWithoutBrand } from './view';

export default function ProductTable({ items, picked, onOpen, onCompare }: { items: Product[]; picked: string[]; onOpen: (o: Product) => void; onCompare: (o: Product) => void }) {
  return <table className="fx-table cat-table">
    <thead><tr><th style={{ width: '19%' }}>Марка</th><th>Наименование</th><th style={{ width: '13%' }} className="cat-maker">Изготовитель</th><th style={{ width: '17%' }} className="cat-wide">Подраздел</th>
      <th style={{ width: 132 }} className="cat-num">Расход, м³/ч</th><th style={{ width: 104 }} className="cat-num">Давление, Па</th><th style={{ width: 92 }} className="cat-num cat-wide">Документы</th><th style={{ width: 44 }} aria-label="Сравнение" /></tr></thead>
    <tbody>{items.map((o) => <tr key={o.id}>
      <td><button type="button" className="cat-link cat-mark" title={o.brand} onClick={() => onOpen(o)}>{o.brand}</button>{o.base === 'project' && <span className="fx-st fx-st-warn cat-tag">проект</span>}</td>
      <td title={o.title}>{titleWithoutBrand(o, o.brand)}</td><td className="cat-maker" title={o.maker}>{o.maker}</td><td className="cat-wide" title={o.groups[0]}>{o.groups[0]}</td>
      <td className="cat-num">{shortRange(o.flow)}</td><td className="cat-num">{shortRange(o.pressure)}</td><td className="cat-num cat-wide">{o.docs.length || (o.url ? 1 : '')}</td>
      <td><CompareButton product={o} picked={picked.includes(o.id)} onClick={() => onCompare(o)} /></td></tr>)}</tbody>
  </table>;
}
