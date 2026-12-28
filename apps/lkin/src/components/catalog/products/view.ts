/** Что показать в «Каталоге» при выбранных базе, поиске и отборе. Без разметки: экран только рисует готовое. */
import { PARTS, allFacts, cap, diffFacts, formatNumber, formatRange, up, type Base, type Hit, type Product, type ProductLibrary, type Range } from '../../../../catalog/products/library';

export type Scope = 'all' | Base;
export type Kind = '' | 'item' | 'part';
export type Sort = '' | 'brand' | 'maker' | 'facts';

/** Отбор и порядок: всё, от чего зависит список */
export interface Query {
  base: Scope; q: string; kind: Kind;
  /** Раздел по названию: номера сдвигаются, когда коллега добавляет свой раздел */
  section: string; sub: string; maker: string;
  filters: Record<string, string>; flow: string; pressure: string;
  /** Показывать и те изделия, у которых расход или давление не указаны */
  withoutNumbers: boolean;
  sort: Sort;
}
export const EMPTY_QUERY: Query = { base: 'all', q: '', kind: '', section: '', sub: '', maker: '', filters: {}, flow: '', pressure: '', withoutNumbers: false, sort: '' };

export interface NavItem { title: string; count: number }
export interface NavSection extends NavItem { index: number; short: string; subs: NavItem[] }
export interface Facet { key: string; value: string; options: { value: string; count: number }[] }

export interface CatalogView {
  items: number; parts: number;
  /** Сколько найдено и по какому порядку листать */
  sequence: string[];
  kinds: Record<Kind, number>;
  allCount: number; sections: NavSection[]; makers: NavItem[];
  hits: Hit[];
  /** Числа, прочитанные из строки поиска */
  flow: number; pressure: number;
  hasFlow: boolean; hasPressure: boolean;
  facets: Facet[];
  /** Сколько изделий без расхода или давления осталось за отбором */
  unknown: number;
  groups: Product[][]; matched: Set<string>;
  /** Какие характеристики ставить на карточку: частые у соседей и разные */
  factOrder: (group: Product[]) => string[];
  clean: boolean;
}

/** Короткие имена разделов для узкой левой колонки */
const SHORT = ['Установки', 'Вентиляторы', 'Холод', 'Тепло', 'Люки и фонари', 'Клапаны и сеть', 'Автоматика', 'Отопление', 'Канальное', 'Морское', 'Приводы'];
export const sectionName = (library: ProductLibrary, index: number) => SHORT[index] || library.sections[index].title;

const numeric = (a: string, b: string) => a.localeCompare(b, 'ru', { numeric: true });
const digits = (s: string) => +s.replace(/\D/g, '');
function tally<T>(list: T[], key: (x: T) => string): Map<string, number> {
  const out = new Map<string, number>();
  for (const x of list) out.set(key(x), (out.get(key(x)) || 0) + 1);
  return out;
}

// ── Серии ──────────────────────────────────────────────────────────

/** AIRMATE-800, AIRMATE-1200 … стоят на одной карточке: хвост модели начинается с цифры */
export function seriesOf(o: Product): { key: string; name: string; tail: string } {
  const m = o.maker && o.maker !== 'Не указан' ? /^(.*?[A-Za-zА-Яа-яЁё])([\s-]*)(\d\S*)$/.exec(o.brand) : null;
  return m ? { key: [o.section, o.groups.join('/'), o.maker, m[1]].join('|'), name: m[1], tail: m[3] } : { key: o.id, name: o.brand, tail: '' };
}
export function groupSeries(list: Product[]): Product[][] {
  const groups = new Map<string, Product[]>();
  for (const o of list) { const { key } = seriesOf(o), g = groups.get(key); if (g) g.push(o); else groups.set(key, [o]); }
  return [...groups.values()].map((g) => (g.length > 1 ? g.sort((a, b) => numeric(a.brand, b.brand)) : g));
}
/** Вид изделия без повтора марки: она уже крупно стоит выше */
export function titleWithoutBrand(o: Product, brand: string): string {
  let t = o.title.split(o.brand).join(' ');
  for (const w of [o.maker, ...brand.split(' ')]) if (w && w.length > 1) t = t.split(w).join(' ');
  t = t.replace(/(^|\s)(модель|серия|типа)(\s.*)?$/, '').replace(/\s+/g, ' ').replace(/ ,/g, ',').replace(/^[\s,]+|[\s,]+$/g, '');
  return t.length > 3 ? t : o.title;
}

/** Что видно в выбранной базе. Во «Всё» запись проекта закрывает собой общую */
export const visibleIn = (library: ProductLibrary, base: Scope, o: Product) => (base === 'all' ? !library.exceptions.has(o.id) : o.base === base);

// ── Список ─────────────────────────────────────────────────────────

export function catalogView(library: ProductLibrary, s: Query): CatalogView {
  const visible = library.items.filter((o) => visibleIn(library, s.base, o));
  const found = s.q.trim().length > 1 ? library.search(s.q) : null;
  const source = found ? found.items.filter((o) => visibleIn(library, s.base, o)) : visible;
  const flow = digits(s.flow) || found?.flow || 0, pressure = digits(s.pressure) || found?.pressure || 0;
  const section = library.sections.findIndex((x) => x.title === s.section);

  const inside = (r: Range | null, n: number) => !n || (!!r && r[0] <= n && n <= r[1]);
  const lacks = (o: Product) => (!!flow && !o.flow) || (!!pressure && !o.pressure);
  const byNumbers = (o: Product) => (inside(o.flow, flow) && inside(o.pressure, pressure))
    || (s.withoutNumbers && lacks(o) && (!o.flow || inside(o.flow, flow)) && (!o.pressure || inside(o.pressure, pressure)));
  const byKind = (o: Product, k: Kind) => !k || (o.section === PARTS) === (k === 'part');
  const bySection = (o: Product) => section < 0 || (o.section === section && (!s.sub || o.groups[0] === s.sub));
  const byMaker = (o: Product) => !s.maker || o.maker === s.maker;

  // Счётчик пункта: сколько останется после нажатия при остальном отборе
  const forKinds = source.filter((o) => bySection(o) && byMaker(o) && byNumbers(o)), ofKind = source.filter((o) => byKind(o, s.kind));
  const forNav = ofKind.filter((o) => byMaker(o) && byNumbers(o));
  const perSection = tally(forNav, (o) => String(o.section)), perSub = tally(forNav, (o) => `${o.section}|${o.groups[0]}`);
  const perMaker = tally(ofKind.filter((o) => bySection(o) && byNumbers(o)), (o) => o.maker);
  const used = new Set(library.items.flatMap((o) => [String(o.section), `${o.section}|${o.groups[0]}`]));

  // Отбор по значениям: раздел выбран слева или поиск привёл в один раздел
  const pool = ofKind.filter((o) => bySection(o) && byMaker(o)), reached = new Set(pool.map((o) => o.section));
  const facetSection = section >= 0 ? section : found && reached.size === 1 ? [...reached][0] : -1;
  const whole = facetSection < 0 ? [] : library.items.filter((o) => o.section === facetSection);
  const pass = (o: Product, skip = '') => facetSection < 0 || Object.entries(s.filters).every(([k, v]) => !v || k === skip || (o.filters[k] || []).includes(v));
  const matched = new Set(pool.filter((o) => pass(o) && byNumbers(o)).map((o) => o.id));
  const keys = [...new Set(whole.flatMap((o) => Object.keys(o.filters)))].filter((k) => k !== 'Производитель' && !/^Группа/.test(k) && !(k === 'Тип' && facetSection === 5));
  const facets = keys.map((key): Facet => {
    const count = new Map(whole.flatMap((o) => (o.filters[key] || []).map((v): [string, number] => [v, 0])));
    for (const o of pool) if (pass(o, key) && byNumbers(o)) for (const v of o.filters[key] || []) count.set(v, (count.get(v) || 0) + 1);
    return { key, value: s.filters[key] || '', options: [...count].map(([value, n]) => ({ value, count: n })).sort((a, b) => numeric(a.value, b.value)) };
  }).filter((f) => f.options.length > 1).slice(0, 4);

  // Порядок
  const facts = new Map(pool.map((o) => [o.id, new Map(allFacts(o))]));
  const byBrand = (a: Product, b: Product) => numeric(a.brand, b.brand);
  const order = s.sort === 'brand' ? byBrand : s.sort === 'maker' ? (a: Product, b: Product) => a.maker.localeCompare(b.maker, 'ru') || byBrand(a, b)
    : s.sort === 'facts' ? (a: Product, b: Product) => facts.get(b.id)!.size - facts.get(a.id)!.size : found ? null : (a: Product, b: Product) => a.section - b.section;
  const groups = groupSeries(order ? [...pool].sort(order) : pool).filter((g) => g.some((o) => matched.has(o.id)));

  const orders = new Map<number, string[]>(), names = tally(groups, (g) => seriesOf(g[0]).name);
  const sectionOrder = (index: number) => {
    let list = orders.get(index);
    if (!list) {
      const seen = new Map<string, { n: number; values: Set<string> }>();
      for (const o of pool) if (o.section === index) facts.get(o.id)!.forEach((v, k) => {
        if (v.length > 44 || /расход|давлен|климат/i.test(k)) return;
        const c = seen.get(k) || { n: 0, values: new Set() };
        c.n++; c.values.add(v); seen.set(k, c);
      });
      list = [...seen].sort((a, b) => +(b[1].values.size > 1) - +(a[1].values.size > 1) || b[1].n - a[1].n).map((x) => x[0]);
      orders.set(index, list);
    }
    return list;
  };
  const parts = visible.filter((o) => o.section === PARTS).length, many = (pick: (o: Product) => unknown) => (facetSection < 0 ? library.items : whole).filter(pick).length > 2;
  return {
    items: visible.length - parts, parts, matched, groups, facets: found?.hits.length ? [] : facets,
    sequence: groups.flatMap((g) => g.filter((o) => matched.has(o.id)).map((o) => o.id)),
    kinds: { '': forKinds.length, item: forKinds.filter((o) => byKind(o, 'item')).length, part: forKinds.filter((o) => byKind(o, 'part')).length },
    allCount: forNav.length,
    sections: library.sections.map((x, index): NavSection => ({
      index, title: x.title, short: sectionName(library, index), count: perSection.get(String(index)) || 0,
      subs: x.subs.filter((sub) => used.has(`${index}|${sub}`)).map((title) => ({ title, count: perSub.get(`${index}|${title}`) || 0 })),
    })).filter((x) => used.has(String(x.index))),
    makers: library.makers.map(([title]) => ({ title, count: perMaker.get(title) || 0 })),
    hits: (found?.hits || []).filter((h) => s.base !== 'project' || library.exceptions.has(h.product.id) || h.product.base === 'project'),
    flow: found?.flow || 0, pressure: found?.pressure || 0, hasFlow: many((o) => o.flow), hasPressure: many((o) => o.pressure),
    unknown: flow || pressure ? pool.filter((o) => pass(o) && lacks(o)).length : 0,
    factOrder: (g) => { const list = sectionOrder(g[0].section); return names.get(seriesOf(g[0]).name)! > 1 ? ['Форма сечения', ...list] : list; },
    clean: !(s.q || s.kind || section >= 0 || s.maker || Object.values(s.filters).some(Boolean) || s.flow || s.pressure),
  };
}

// ── Карточка и страница ────────────────────────────────────────────

export interface CardFact { label: string; value: string; changed?: boolean }
export const shortRange = (r: Range | null) => (r ? (r[0] ? `${formatNumber(r[0])}–` : 'до ') + formatNumber(r[1]) : '');

/** Общее значение серии: одно на всех, короткий перечень или промежуток */
function seriesValue(group: Product[], facts: Map<string, string>[], key: string): string {
  const values = [...new Set(facts.map((f) => f.get(key)).filter((v): v is string => !!v))];
  if (values.length < 2) return values[0] || '';
  const joined = values.join(', ');
  if (values.length < 4 && joined.length < 28) return joined;
  const parsed = values.map((v) => /^([\d\s]+(?:[.,]\d+)?)(\s*[^\d\s].*)?$/.exec(v)), unit = parsed[0]?.[2] || '';
  if (parsed.some((m) => !m || (m[2] || '') !== unit)) return '';
  const numbers = parsed.map((m): [number, string] => [parseFloat(m![1].replace(/\s/g, '').replace(',', '.')), m![1].trim()]).sort((a, b) => a[0] - b[0]);
  return `${numbers[0][1]} … ${numbers.at(-1)![1]}${unit}`;
}

export function cardFacts(library: ProductLibrary, group: Product[], shown: Product, order: string[]): CardFact[] {
  const facts = group.map((o) => new Map(allFacts(o))), own = facts[group.indexOf(shown)], out: (CardFact & { key: string })[] = [], max = group.length > 1 ? 2 : 3;
  const total = (pick: (o: Product) => Range | null): Range | null => { const list = group.map(pick).filter((r): r is Range => !!r); return list.length ? [Math.min(...list.map((r) => r[0])), Math.max(...list.map((r) => r[1]))] : null; };
  for (const [key, range, unit] of [['Расход', total((o) => o.flow), 'м³/ч'], ['Давление', total((o) => o.pressure), 'Па']] as [string, Range | null, string][]) {
    const value = range ? shortRange(range) : shown.replaces ? own.get(key) : '';
    if (value) out.push({ key, label: range ? `${key}, ${unit}` : key, value });
  }
  // Сначала то, что видно целиком
  for (const longest of [19, 44]) for (const key of order) {
    if (out.length >= max || out.some((x) => x.key === key)) continue;
    const value = seriesValue(group, facts, key);
    if (value && value.length <= longest) out.push({ key, label: key, value });
  }
  // Изменённое в проекте подсвечено на своём месте, карточка не растёт
  const common = shown.replaces && group.length === 1 ? library.byId.get(shown.replaces) : null;
  if (common) {
    const changes = diffFacts(allFacts(common), allFacts(shown));
    for (const [key] of changes) { const x = out.find((y) => y.key === key); if (x) x.changed = true; }
    if (changes.length && !out.some((x) => x.changed)) { if (out.length >= max) out.pop(); out.push({ key: changes[0][0], label: changes[0][0], value: changes[0][2], changed: true }); }
  }
  return out;
}

export interface CompareRow { label: string; values: string[]; differs: boolean }
export function compareRows(list: Product[]): CompareRow[] {
  const rows = new Map<string, string[]>();
  const add = (key: string, i: number, value: string) => { const row = rows.get(key) || list.map(() => ''); row[i] ||= value; rows.set(key, row); };
  list.forEach((o, i) => {
    add('Наименование', i, o.title); add('Подраздел', i, o.groups[0]);
    if (o.flow) add('Расход', i, `${formatRange(o.flow)} м³/ч`);
    if (o.pressure) add('Давление', i, `${formatRange(o.pressure)} Па`);
    for (const [k, v] of Object.entries(o.filters)) if (k !== 'Производитель') add(k, i, v.join(', '));
    for (const [k, v] of o.facts) add(/^расход/i.test(k) ? 'Расход' : cap(k), i, v);
    add('База', i, o.base === 'project' ? 'проекта' : 'общая');
  });
  return [...rows].sort((a, b) => b[1].filter(Boolean).length - a[1].filter(Boolean).length)
    .map(([label, values]) => ({ label, values: values.map((x) => x || 'нет данных'), differs: new Set(values).size > 1 }));
}

/** Характеристики страницы: у исключения видно, что было в общей базе */
export interface PageFact { label: string; value: string; was?: string }
export function pageFacts(o: Product, common: Product | null): PageFact[] {
  const out: PageFact[] = [['Производитель', o.maker], ...allFacts(o)].filter((x) => x[1]).map(([label, value]) => ({ label, value }));
  if (!common) return out;
  for (const [label, before, after] of diffFacts(allFacts(common), allFacts(o))) {
    const row = out.find((x) => up(x.label) === up(label));
    if (row) row.was = `в общей ${before}`; else if (after === 'нет') out.push({ label, value: 'нет', was: `в общей ${before}` });
  }
  return out;
}
