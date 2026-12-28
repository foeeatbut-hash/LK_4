/** Карточки изделий: серия стоит на одной карточке, модели — кнопками. */
import { Check, FileText, Scale } from 'lucide-react';
import { allFacts, plural, type Product, type ProductLibrary } from '../../../../catalog/products/library';
import { cardFacts, seriesOf, titleWithoutBrand } from './view';

const GAP = 12, MIN = 248, PAD = 16;

export function CompareButton({ product, picked, onClick }: { product: Product; picked: boolean; onClick: () => void }) {
  const label = `${picked ? 'Не сравнивать' : 'Сравнить'} ${product.brand}`;
  return <button type="button" className="fx-ibtn" aria-pressed={picked} aria-label={label} title={label} onClick={onClick}>{picked ? <Check /> : <Scale />}</button>;
}

/** Кнопка модели в серии */
export function ModelButton({ product, current, fits = true, onClick }: { product: Product; current?: boolean; fits?: boolean; onClick: () => void }) {
  const own = product.base === 'project';
  return <button type="button" className="cat-model" data-own={own || undefined} aria-pressed={current} disabled={!fits} onClick={onClick}
    title={product.brand + (own ? ', в проекте свои данные' : fits ? '' : ', не подходит под отбор')}>{seriesOf(product).tail}</button>;
}

interface Props {
  library: ProductLibrary; groups: Product[][]; matched: Set<string>; picked: string[]; width: number;
  factOrder: (group: Product[]) => string[]; onOpen: (o: Product) => void; onCompare: (o: Product) => void;
}

export default function ProductCards({ groups, width, ...rest }: Props) {
  const columns = Math.max(1, Math.floor((width - 2 * PAD + GAP) / (MIN + GAP))), inner = (width - 2 * PAD - GAP * (columns - 1)) / columns - 26;
  return <div className="cat-grid">{groups.map((g) => <Card key={seriesOf(g[0]).key} group={g} room={inner} {...rest} />)}</div>;
}

function Card({ library, group, matched, picked, room, factOrder, onOpen, onCompare }: Omit<Props, 'groups' | 'width'> & { group: Product[]; room: number }) {
  const many = group.length > 1, o = group.find((x) => matched.has(x.id)) || group[0], brand = many ? seriesOf(o).name : o.brand, on = picked.includes(o.id);
  const title = titleWithoutBrand(o, brand), place = [o.maker, o.groups[0]].filter(Boolean).join(' · '), known = allFacts(o).length;
  const own = group.some((x) => x.base === 'project'), docs = new Set(group.flatMap((x) => x.docs)).size || (o.url ? 1 : 0);
  return <article className="cat-card" data-picked={on || undefined}>
    <button type="button" className="cat-open" onClick={() => onOpen(o)}>
      <span className="cat-card-top"><span className="cat-mark truncate" title={brand}>{brand}</span>
        {own && <span className="fx-st fx-st-warn" title={many ? 'У части моделей в проекте свои данные' : o.replaces ? 'В проекте иначе, чем в общей базе' : 'Есть только в проекте'}>{o.replaces || many ? 'в проекте иначе' : 'только в проекте'}</span>}</span>
      <span className="cat-name" title={title}>{title}</span>
    </button>
    <div className="cat-note truncate" title={place}>{place}</div>
    <dl className="cat-facts">{cardFacts(library, group, o, factOrder(group)).map((f) => <FactRow key={f.label} label={f.label} value={f.value} changed={f.changed} />)}</dl>
    {many && <Models group={group} matched={matched} room={room} onOpen={onOpen} />}
    <div className="cat-foot"><span>{many ? plural(group.length, 'модель', 'модели', 'моделей') : known ? plural(known, 'характеристика', 'характеристики', 'характеристик') : 'без характеристик'}</span>
      {docs > 0 && <span title="Документы"><FileText />{docs}</span>}</div>
    <div className="cat-pick"><CompareButton product={o} picked={on} onClick={() => onCompare(o)} /></div>
  </article>;
}

function FactRow({ label, value, changed }: { label: string; value: string; changed?: boolean }) {
  return <><dt title={label}>{label}</dt><dd title={value} data-changed={changed || undefined}>{value}</dd></>;
}

/** Сколько моделей входит в строку карточки; подходящие под отбор видны первыми, остальные под «+N» */
function Models({ group, matched, room, onOpen }: { group: Product[]; matched: Set<string>; room: number; onOpen: (o: Product) => void }) {
  const size = (o: Product) => seriesOf(o).tail.length * 7.6 + 18, take = new Set<string>();
  if (group.reduce((sum, o) => sum + size(o), 0) <= room) group.forEach((o) => take.add(o.id));
  else {
    let used = 40;
    for (const o of [...group].sort((a, b) => +matched.has(b.id) - +matched.has(a.id))) { used += size(o); if (used > room) break; take.add(o.id); }
  }
  const rest = group.filter((o) => !take.has(o.id));
  return <div className="cat-models" role="group" aria-label="Модели">
    {group.filter((o) => take.has(o.id)).map((o) => <ModelButton key={o.id} product={o} fits={matched.has(o.id)} onClick={() => onOpen(o)} />)}
    {rest.length > 0 && <button type="button" className="cat-model" data-rest title={`Ещё: ${rest.map((o) => seriesOf(o).tail).join(', ')}`} onClick={() => onOpen(rest.find((o) => matched.has(o.id)) || rest[0])}>+{rest.length}</button>}
  </div>;
}
