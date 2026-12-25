/** Левая колонка: разделы с подразделами и изготовители. Рядом с пунктом — сколько останется после нажатия. */
import { useEffect, useRef } from 'react';
import { Box, Factory, Fan, Flame, Gauge, LayoutGrid, SlidersHorizontal, Snowflake, type LucideIcon } from 'lucide-react';
import type { CatalogView, Query } from './view';

const ICONS: LucideIcon[] = [Box, Fan, Snowflake, Flame, Box, Gauge, SlidersHorizontal, Flame, Box, Box, SlidersHorizontal];

interface Props {
  view: CatalogView; query: Query; opened: Record<string, boolean>; shown: boolean;
  onSection: (title: string, sub?: string) => void; onMaker: (title: string) => void; onAll: () => void;
}

function Item({ title, hint, count, current, open, icon: Icon, onClick }: { title: string; hint?: string; count: number; current: boolean; open?: boolean; icon?: LucideIcon; onClick: () => void }) {
  return <button type="button" className="fx-li" data-empty={(!count && !current) || undefined} aria-current={current} aria-expanded={open} title={hint || title} onClick={onClick}>
    {Icon && <Icon />}<span className="truncate">{title}</span><span className="fx-n">{count}</span></button>;
}

export default function CatalogSide({ view, query, opened, shown, onSection, onMaker, onAll }: Props) {
  // Раздел, выбранный не отсюда (после «Пополнить», по ссылке), должен быть виден
  const box = useRef<HTMLElement>(null);
  useEffect(() => { box.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest' }); }, [query.section, query.sub]);
  return <nav ref={box} aria-label="Разделы" className="fx-side cat-side" data-shown={shown || undefined}>
    <Item title="Всё оборудование" count={view.allCount} current={!query.section && !query.maker} icon={LayoutGrid} onClick={onAll} />
    <div className="fx-gh">Типы оборудования</div>
    {view.sections.map((s) => {
      const open = !!opened[s.title] && s.subs.length > 1;
      return <div key={s.title}>
        <Item title={s.short} hint={s.title} count={s.count} current={query.section === s.title && !query.sub} open={open} icon={ICONS[s.index] || Box} onClick={() => onSection(s.title)} />
        {open && <div className="cat-subs" role="group" aria-label={s.title}>{s.subs.map((x) => <Item key={x.title} title={x.title} count={x.count} current={query.section === s.title && query.sub === x.title} onClick={() => onSection(s.title, x.title)} />)}</div>}
      </div>;
    })}
    <div className="fx-gh">Изготовители</div>
    {view.makers.map((m) => <Item key={m.title} title={m.title} count={m.count} current={query.maker === m.title} icon={Factory} onClick={() => onMaker(m.title)} />)}
  </nav>;
}
