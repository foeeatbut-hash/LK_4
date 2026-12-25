/**
 * Каталог изделий: общая база, база проекта, поиск, отбор подходящего, разбор марок.
 *
 * Чистый модуль без экрана и без базы данных: им пользуются экран «Каталога»
 * (src/store/productStore.ts) и сервер (server/products.ts), а через них и другие
 * программы. Готовые изделия лежат в data.json и едут вместе с программой; в базе
 * данных хранится только то, что внесли люди (таблица CatalogProduct).
 */
import type { Catalog, Family, Component, ValveValues } from '../model.js';
import { textOf, withDefaults } from '../model.js';
import { buildDesignation, parseDesignation } from '../designation.js';
import { describe } from '../describe.js';
import { matchDescription } from '../match.js';
import { detectorsFor, seedCatalog } from '../seed.js';
import { veza2026Pack } from '../packs/veza2026.js';
import { ADDED, MOTORS } from './added.js';

export type Range = [number, number];
/** Название и значение вместе с единицей */
export type Fact = [string, string];
/** Название, значение, единица */
export type FactParts = [string, string, string];
export type Base = 'common' | 'project';

/** Запись, внесённая человеком: строка таблицы CatalogProduct */
export interface ProductRecord {
  id: string;
  version: number;
  base: Base;
  /** Какую общую запись заменяет в проекте; пусто, если изделие самостоятельное */
  baseId: string;
  brand: string;
  title: string;
  maker: string;
  section: string;
  subsection: string;
  note: string;
  url: string;
  /** Характеристики перечислены целиком. Иначе это только отличия от общей записи */
  full: boolean;
  facts: Fact[];
}

export interface Product {
  id: string;
  brand: string;
  title: string;
  maker: string;
  /** Номер раздела в ProductLibrary.sections */
  section: number;
  /** Подразделы, первый главный */
  groups: string[];
  facts: Fact[];
  /** Дополнительные строки, не попавшие в основные */
  extra: Fact[];
  /** Значения для отбора: «Назначение», «Исполнение» */
  filters: Record<string, string[]>;
  /** Строки описания со страницы изготовителя */
  points: string[];
  note: string;
  /** Изделия, которые изготовитель ставит рядом */
  related: string[];
  /** Номера документов в ProductBase.docs */
  docs: number[];
  /** Семейства с правилами обозначения: по ним собирается и читается марка */
  families: Family[];
  /** Буква вида изделия, см. KIND */
  letter: string;
  flow: Range | null;
  pressure: Range | null;
  path: string;
  url: string;
  /** Марка, с которой сняты характеристики */
  sample: string;
  /** Характеристики сняты с одной марки из расчёта: другим маркам серии они не годятся */
  oneMark: boolean;
  base: Base;
  /** Общая запись, вместо которой действует эта */
  replaces: string;
  record: ProductRecord | null;
  /** Весь текст для поиска и отдельно марка с названием */
  text: string;
  head: string;
}

export interface Section { title: string; subs: string[] }
/** вид (k каталог, r руководство, s сертификат, m модель), название, адрес, размер в байтах */
export type ProductDoc = [string, string, string, number];

interface RawItem {
  id: string; t: string; b: string; s: number; g: string[]; l?: string; p?: string; d?: string; f?: Fact[]; ex?: Fact[]; a?: string[];
  x?: Record<string, string[]>; r?: string[]; doc?: number[]; fl?: Range; pr?: Range; eb?: string; xml?: number | boolean;
}
export interface ProductData { secs: [string, string[]][]; docs: ProductDoc[]; items: RawItem[] }

/** Что изделие отвечает другим программам */
export interface ProductCard {
  id: string; base: Base; from: string; maker: string; brand: string; name: string; kind: string; sect: string[]; url: string;
  values: FactParts[];
}
export interface FactGroup { title: string; rows: FactParts[] }
export interface ProductMatch extends ProductCard { series: string; exact: boolean; groups: FactGroup[]; note: string }
export interface ProductDetails extends ProductCard { productId: string; title: string; size: string; groups: FactGroup[]; ready: boolean }
export interface FoundCard extends ProductCard { why: Fit; rank: number }
export type Target = string | { kind: string; brand?: string };
/** Не подходит, подходит по виду, так указано у изготовителя */
export type Fit = '' | 'type' | 'site';
export interface FindQuery { q?: string; to?: Target; kind?: string; maker?: string; sect?: string; base?: 'all' | Base; limit?: number }

/** Готовый ответ поиска: изделие с уже прочитанной маркой */
export interface Hit { product: Product; label: string; brand: string; detail: string; values: ValveValues | null; familyId: string; free: string }
export interface SearchResult { hits: Hit[]; items: Product[]; flow: number; pressure: number }

export const NO_MAKER = 'Не указан';
/** Раздел приводов и частей установок */
export const PARTS = 10;
const MARINE = 9;

export const KIND: Record<string, string> = {
  V: 'ВЕНТИЛЯТОР', K: 'КЛАПАН', F: 'ФИЛЬТР', N: 'НАГРЕВАТЕЛЬ', X: 'ОХЛАДИТЕЛЬ', R: 'РЕКУПЕРАТОР', G: 'ШУМОГЛУШИТЕЛЬ', S: 'ОБВЯЗКА',
  M: 'ПРИВОД', U: 'УСТАНОВКА', Z: 'ЗАВЕСА', A: 'ЩИТ', D: 'ДАТЧИК', E: 'ДВИГАТЕЛЬ', C: 'ПРЕОБРАЗОВАТЕЛЬ ЧАСТОТЫ', O: 'ОСНАЩЕНИЕ',
};
const ALIAS: Record<string, string> = { 'ЭЛЕКТРОДВИГАТЕЛЬ': 'ДВИГАТЕЛЬ', 'УЗЕЛ РЕГУЛИРУЮЩИЙ': 'ОБВЯЗКА', 'БЛОК': 'СЕКЦИЯ', 'МОНОБЛОК': 'СЕКЦИЯ' };

/**
 * Что к чему подходит. Только по виду: точной совместимости в данных нет.
 * words — слова, которые должны быть в названии.
 */
const FIT: Record<string, { letters?: string; group?: string; section?: number; words?: RegExp }[]> = {
  'КЛАПАН': [{ letters: 'M' }, { group: 'Комплектующие клапанов' }],
  'ПРИВОД': [{ group: 'Комплектующие клапанов' }],
  'ФИЛЬТР': [{ letters: 'D', words: /ПЕРЕПАД|ДАВЛЕН/ }, { letters: 'O', words: /СВЕТИЛЬН/ }],
  'ВЕНТИЛЯТОР': [{ letters: 'E' }, { letters: 'C' }, { letters: 'D', words: /ПЕРЕПАД|ДАВЛЕН/ }, { group: 'Дополнительное оборудование', section: 1 }, { letters: 'A', words: /ВЕНТИЛЯТОР/ }, { letters: 'O' }],
  'ДВИГАТЕЛЬ': [{ letters: 'C' }],
  'НАГРЕВАТЕЛЬ': [{ letters: 'S' }, { letters: 'D', words: /ТЕРМОСТАТ|ТЕМПЕРАТУР/ }],
  'ОХЛАДИТЕЛЬ': [{ letters: 'S' }, { letters: 'D', words: /ТЕМПЕРАТУР/ }],
  'РЕКУПЕРАТОР': [{ letters: 'S' }, { letters: 'D', words: /ПЕРЕПАД|ТЕМПЕРАТУР/ }],
  'ОБВЯЗКА': [{ letters: 'D', words: /ТЕМПЕРАТУР/ }],
  'СЕКЦИЯ': [{ letters: 'KVFNXRGSDO' }],
  'УСТАНОВКА': [{ letters: 'KVFNXRGSDOA' }],
};

/** Вид изделия по названию: от него зависит, куда его предложить */
const LETTER_BY_TITLE: [string, RegExp][] = [
  ['D', /ДАТЧИК|РЕЛЕ (ПЕРЕПАДА|ДАВЛ|ДИФФ)|ТЕРМОСТАТ|ПРЕССОСТАТ/], ['C', /ЧАСТОТН|ПРЕОБРАЗОВАТЕЛЬ ЧАСТОТЫ/], ['E', /ДВИГАТЕЛ/],
  ['M', /^(ЭЛЕКТРО)?ПРИВОД/], ['K', /КЛАПАН|ЗАСЛОНК|ЗАДВИЖК/], ['V', /ВЕНТИЛЯТОР/], ['F', /ФИЛЬТР/], ['N', /НАГРЕВАТЕЛ/], ['X', /ОХЛАДИТЕЛ/],
  ['R', /РЕКУПЕРАТОР/], ['G', /ШУМОГЛУШ/], ['S', /УЗЕЛ (ОБВЯЗ|РЕГУЛ)/], ['M', /ПРИВОД/], ['Z', /ЗАВЕС/], ['A', /ЩИТ|ШКАФ УПР/], ['U', /УСТАНОВКА (ПРИТ|ВЫТ|ВЕНТ)/],
];
const letterOf = (title: string) => LETTER_BY_TITLE.find(([, re]) => re.test(up(title)))?.[0] || '';

// ── Текст и числа ──────────────────────────────────────────────────

export const up = (s?: string | null) => (s || '').toUpperCase().replace(/Ё/g, 'Е');
/** Марка без пробелов и с одним видом знака «x»: так сравниваются обозначения */
export const flat = (s?: string | null) => up(s).replace(/[\s®]/g, '').replace(/[X×]/g, 'Х');
export const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
export const formatNumber = (n: number) => (n < 100 && n % 1 ? String(n).replace('.', ',') : String(Math.round(n))).replace(/\B(?=(\d{3})+$)/g, ' ');
export const formatRange = (r: Range | null) => (r ? (r[0] ? `${formatNumber(r[0])} … ` : 'до ') + formatNumber(r[1]) : '');
export function plural(n: number, one: string, few: string, many: string): string {
  const d = n % 10, h = n % 100;
  return `${n} ${d === 1 && h !== 11 ? one : d > 1 && d < 5 && (h < 12 || h > 14) ? few : many}`;
}
export function rangeOf(value: string): Range | null {
  const m = String(value).replace(/(\d)[ \u00a0](?=\d{3})/g, '$1').replace(/,/g, '.').match(/(\d+(?:\.\d+)?)\s*(?:…|\.{2,3}|-|–|—|до)\s*(\d+(?:\.\d+)?)/);
  return m && +m[2] > +m[1] ? [+m[1], +m[2]] : null;
}
const units = (s: string) => s.replace(/м3/g, 'м³').replace(/м2/g, 'м²');

const STOP = new Set('ДЛЯ НА ИЗ ПО ОТ ДО И В С СО НУЖЕН НУЖНА НУЖНО НУЖНЫ МНЕ ШТ ПОД ЧТОБЫ ПРИ ИЛИ КАКОЙ ПОДОБРАТЬ РАСХОД ДАВЛЕНИЕ МОЖНО'.split(' '));
const stem = (w: string) => (w.length > 7 ? w.slice(0, -3) : w.length > 5 ? w.slice(0, -2) : w.length > 4 ? w.slice(0, -1) : w);

/** Одно и то же изделие: совпали марка и изготовитель */
export const sameProduct = (a: { brand: string; maker: string }, b: { brand: string; maker: string }) =>
  flat(a.brand) === flat(b.brand) && flat(a.maker) === flat(b.maker);

/** Все характеристики изделия одним списком */
export function allFacts(o: Product): Fact[] {
  const list = o.facts.map((x): Fact => [x[0], x[1]]);
  if (o.pressure && !list.some((x) => /^давлен/i.test(x[0]))) list.unshift(['Давление', `${formatRange(o.pressure)} Па`]);
  if (o.flow && !list.some((x) => /^расход/i.test(x[0]))) list.unshift(['Расход', `${formatRange(o.flow)} м³/ч`]);
  for (const [k, v] of Object.entries(o.filters)) {
    if (k !== 'Производитель' && !/^Группа/.test(k) && !list.some((x) => x[0] === k)) list.push([k, v.join(', ')]);
  }
  return list.concat(o.extra.map((x): Fact => [x[0], x[1]]));
}

/** Отличия: название, было, стало */
export function diffFacts(before: Fact[], after: Fact[]): [string, string, string][] {
  const a = new Map(before), b = new Map(after);
  return [...new Set([...a.keys(), ...b.keys()])].filter((k) => (a.get(k) || '') !== (b.get(k) || '')).map((k) => [k, a.get(k) || 'нет', b.get(k) || 'нет']);
}

const UNIT = /^((?:до |от )?[-+]?\d[\d\s.,…+-]*?)\s*(мм|м³\/ч|м³|м²|м\/с|м|кг|кВт|Вт|кВ·А|Па|кПа|МПа|бар|В|А|Гц|об\/мин|Н·м|°C|°С|%|с|л|шт)$/;
const splitUnit = ([k, v]: Fact): FactParts => { const m = v.match(UNIT); return m ? [k, m[1].trim(), m[2]] : [k, v, '']; };
const valuesOf = (groups: FactGroup[]) => groups.flatMap((g) => g.rows);

// ── Готовые изделия ────────────────────────────────────────────────

/** Готовая часть каталога. Собирается один раз и служит всем проектам */
export interface ProductBase {
  items: Product[]; sections: Section[]; docs: ProductDoc[];
  families: Family[]; byFamily: Map<string, Product[]>; catalog: Catalog;
}

const blank = (o: Partial<Product> & Pick<Product, 'id' | 'brand' | 'title' | 'section' | 'groups'>): Product => ({
  maker: '', facts: [], extra: [], filters: {}, points: [], note: '', related: [], docs: [], families: [], letter: '', flow: null, pressure: null,
  path: '', url: '', sample: '', oneMark: false, base: 'common', replaces: '', record: null, text: '', head: '', ...o,
});

function index(o: Product, sections: Section[]): Product {
  o.filters = { 'Производитель': [o.maker || NO_MAKER], ...o.filters };
  o.text = up([o.brand, o.title, sections[o.section].title, ...o.groups, ...Object.values(o.filters).flat(), ...o.facts.map((x) => x.join(' ')), ...o.points, o.maker].join(' '));
  o.head = up([o.brand, o.title, ...o.groups].join(' '));
  return o;
}

function fromComponent(c: Component): Product {
  const actuator = c.kind === 'actuator';
  const group = !actuator ? 'Комплектующие клапанов' : (c.facts as any)?.springReturn ? 'Приводы с возвратной пружиной' : 'Приводы без пружины';
  const facts = (c.specs || []).map((s): Fact => [textOf(s.label), textOf(s.value) + (s.unit ? ` ${s.unit}` : '')]).filter((x) => x[1]);
  return blank({ id: `c:${c.id}`, brand: c.code, title: textOf(c.title), section: PARTS, groups: [group], facts, letter: actuator ? 'M' : '', maker: c.manufacturer || '' });
}

/** Несколько моделей на одной странице изготовителя */
const SEVERAL: Record<string, string[]> = { 'ТЮЛЬПАН': ['ТЮЛЬПАН-1', 'ТЮЛЬПАН-2', 'ТЮЛЬПАН-3'], 'КПУ-2Н': ['КПУ-2Н', 'КПУ-2НМЕТРО'] };

export function buildProductBase(data: ProductData): ProductBase {
  const catalog = seedCatalog();
  const families = [...catalog.families, ...veza2026Pack.families.filter((f) => f.classId === 'fan' && f.params.length)];
  const sections: Section[] = data.secs.map(([title, subs]) => ({ title: title.replace('Оборудование одобренное', 'Оборудование, одобренное'), subs: subs.slice() }));
  sections[0].title = 'Вентиляционные установки';
  sections[6].subs.push('Датчики и реле', 'Преобразователи частоты');
  sections[MARINE].title = 'Морское исполнение (РМРС и РКО)';
  sections.push({ title: 'Приводы и части установок', subs: ['Приводы с возвратной пружиной', 'Приводы без пружины', 'Части установок ВЕРОСА', 'Комплектующие клапанов', 'Электродвигатели'] });

  const items = data.items.map((r) => blank({
    id: r.id, brand: r.b, title: r.t, section: r.s, groups: r.s === PARTS ? ['Части установок ВЕРОСА'] : r.g, facts: r.f, extra: r.ex, filters: r.x, points: r.a,
    note: r.d, related: r.r, docs: r.doc, letter: r.l, flow: r.fl, pressure: r.pr, path: r.p, sample: r.eb, oneMark: !!r.xml, maker: 'ВЕЗА',
  }));
  items.push(...catalog.components.map(fromComponent));
  items.push(...ADDED.map((m) => blank({
    id: `m:${m.brand}`, brand: m.brand, title: m.title, section: m.section, groups: [m.group], letter: m.letter, maker: m.maker, facts: m.facts, url: m.url,
    note: m.url ? '' : 'Взято из XML расчёта установок. Характеристик там нет.',
  })));
  items.push(...MOTORS.map(([brand, facts]) => blank({
    id: `e:${brand}`, brand, title: `Электродвигатель вентилятора, ${facts[1][1]}`, section: PARTS, groups: ['Электродвигатели'], letter: 'E', maker: NO_MAKER, facts,
    note: 'Характеристики взяты из XML расчёта установок ВЕРОСА.',
  })));

  const byCode = new Map(families.map((f) => [flat(f.code), f]));
  const byFamily = new Map<string, Product[]>();
  for (const o of items) {
    // Необязательные поля в data.json пропущены, а не пусты
    o.facts = (o.facts || []).map(([k, v]): Fact => [k, units(String(v))]);
    o.points = (o.points || []).map(units);
    o.extra ||= []; o.filters ||= {}; o.related ||= []; o.docs ||= []; o.note ||= ''; o.letter ||= ''; o.path ||= ''; o.sample ||= ''; o.flow ||= null; o.pressure ||= null;
    o.maker ||= 'ВЕЗА';
    if (o.section < MARINE) {
      o.families = o.brand.split(' / ').flatMap((m) => SEVERAL[flat(m)] || [m]).map((m) => byCode.get(flat(m))!).filter(Boolean);
      for (const f of o.families) byFamily.set(f.id, [...(byFamily.get(f.id) || []), o]);
    }
    index(o, sections);
  }
  return { items, sections, docs: data.docs, families, byFamily, catalog };
}

// ── Записи людей поверх готовых ────────────────────────────────────

/** Запись проекта поверх общей: всё, чего она не касается, остаётся как в общей */
function overlay(r: ProductRecord, p: Product, sections: Section[]): Product {
  const given = r.facts.filter((x) => x[0] && x[1]).map((x): Fact => [x[0], x[1]]), before = allFacts(p);
  const facts = r.full ? given : before.map((x) => given.find((y) => flat(y[0]) === flat(x[0])) || x).concat(given.filter((y) => !before.some((x) => flat(x[0]) === flat(y[0]))));
  const has = (k: string) => facts.find((y) => y[0] === k);
  const filters: Record<string, string[]> = {};
  for (const k of Object.keys(p.filters)) if (k !== 'Производитель' && has(k)) filters[k] = has(k)![1].split(', ');
  const range = (k: string, was: Range | null) => (has(k) ? rangeOf(has(k)![1]) : null) || (has(k) && !r.full ? was : null);
  return index({
    ...p, id: r.id, record: r, base: 'project', replaces: p.id, filters, flow: range('Расход', p.flow), pressure: range('Давление', p.pressure),
    extra: [], oneMark: false, facts: facts.filter((y) => !filters[y[0]]),
  }, sections);
}

function standalone(r: ProductRecord, sections: Section[]): Product {
  let section = sections.findIndex((x) => flat(x.title) === flat(r.section));
  if (section < 0) section = sections.push({ title: r.section, subs: [] }) - 1;
  const wanted = r.subsection || 'Без подраздела', known = sections[section].subs.find((x) => flat(x) === flat(wanted));
  if (!known) sections[section].subs.push(wanted);
  const facts = r.facts.filter((x) => x[0] && x[1]).map((x): Fact => [x[0], x[1]]);
  const range = (name: RegExp, unit: RegExp) => { const x = facts.find((y) => name.test(y[0]) && (unit.test(y[0]) || unit.test(y[1]))); return x ? rangeOf(x[1]) : null; };
  return index(blank({
    id: r.id, record: r, base: r.base, title: r.title || r.brand, brand: r.brand || r.title, section, groups: [known || wanted], facts, letter: letterOf(r.title),
    maker: r.maker, note: r.note, url: r.url, flow: range(/расход|производительн/i, /м[³3]\/ч/), pressure: range(/давлен/i, /Па/),
  }), sections);
}

export class ProductLibrary {
  readonly sections: Section[];
  readonly items: Product[];
  readonly byId: Map<string, Product>;
  /** Запись проекта по id общей записи, которую она заменяет */
  readonly exceptions: Map<string, Product>;
  /** Изготовители и число изделий, сначала крупные */
  readonly makers: [string, number][];
  private readonly marks: [string, Product][];

  constructor(readonly source: ProductBase, records: ProductRecord[] = []) {
    this.sections = source.sections.map((x) => ({ title: x.title, subs: x.subs.slice() }));
    const common = records.filter((r) => r.base === 'common').map((r) => standalone(r, this.sections));
    this.byId = new Map([...source.items, ...common].map((o) => [o.id, o]));
    const project = records.filter((r) => r.base === 'project').map((r) => {
      const p = r.baseId ? this.byId.get(r.baseId) : undefined;
      return p ? overlay(r, p, this.sections) : standalone(r, this.sections);
    });
    for (const o of project) this.byId.set(o.id, o);
    this.items = [...this.byId.values()];
    this.exceptions = new Map(project.filter((o) => o.replaces).map((o) => [o.replaces, o]));

    const makers = new Map<string, number>();
    for (const o of this.items) if (o.maker && !o.replaces) makers.set(o.maker, (makers.get(o.maker) || 0) + 1);
    this.makers = [...makers].sort((a, b) => b[1] - a[1]);
    this.marks = [...project, ...this.items.filter((o) => o.base !== 'project')].filter((o) => o.section !== MARINE)
      .flatMap((o) => o.brand.split(' / ').concat(o.letter === 'M' && /-\d+$/.test(o.brand) ? [o.brand.replace(/-\d+$/, '')] : []).map((m): [string, Product] => [flat(m), o]))
      .filter((x) => x[0].length > 2).sort((a, b) => b[0].length - a[0].length);
  }

  /** Что действует в проекте вместо общей записи */
  effective(o: Product): Product { return this.exceptions.get(o.id) || o; }
  kindOf(o: Product): string { return KIND[o.letter] || ''; }
  sourceOf(o: Product): string { return o.url || o.record?.url || (o.path ? `https://www.veza.ru/produktsiya/${o.path}` : ''); }
  factsOf(o: Product): FactParts[] { return allFacts(o).map(splitUnit); }

  /** Изделие по полному обозначению: серия стоит в начале строки */
  byBrand(brand: string, letter?: string): Product | null {
    const s = flat(brand).replace(/^БАК/, '');
    if (!s) return null;
    if (s.startsWith('ВЕКТОР')) return this.byId.get('vector-standart') || null;
    const hit = this.marks.find(([m, o]) => {
      const next = s.charAt(m.length), end = m.charAt(m.length - 1);
      return s.startsWith(m) && !/[А-ЯA-Z]/.test(next) && !(/\d/.test(end) && /\d/.test(next)) && (!letter || !o.letter || o.letter === letter);
    });
    return hit ? hit[1] : null;
  }

  /** Круглый или прямоугольный клапан: у изготовителя это разные страницы */
  private forFamily(familyId: string, values?: ValveValues | null): Product | undefined {
    const list = this.source.byFamily.get(familyId) || [];
    return (values?.D ? list.find((o) => /kr[uo]g/.test(o.path || o.id)) : list.find((o) => /pryam/.test(o.path || o.id))) || list[0];
  }

  parse(families: Family[], brand: string) { return parseDesignation(families, brand).find((x) => x.complete) || null; }

  search(query: string): SearchResult {
    const out: SearchResult = { hits: [], items: [], flow: 0, pressure: 0 }, text = query.trim(), whole = flat(text);
    if (whole.length < 2) return out;

    // 1. Обозначение целиком
    const parsed = text.length > 8 && text.includes('-') ? this.parse(this.source.families, text) : null;
    if (parsed) {
      const family = this.source.families.find((x) => x.id === parsed.familyId)!, product = this.forFamily(family.id, parsed.values);
      if (product) out.hits.push({ product, label: 'Обозначение прочитано целиком', brand: buildDesignation(family, parsed.values).text, detail: product.title, values: parsed.values, familyId: family.id, free: '' });
    } else if (text.length > 8 && /\d/.test(text) && !/\s.*\s/.test(text)) {
      const product = this.byBrand(text);
      if (product && flat(product.brand) !== whole) out.hits.push({ product, label: `Узнана серия ${product.brand}`, brand: text, detail: 'Обозначение будет принято целиком, как написано', values: null, familyId: '', free: text });
    }
    if (out.hits.length) {
      const p = out.hits[0].product;
      out.items = this.items.filter((o) => o.section !== MARINE && o.groups[0] === p.groups[0] && o.section === p.section && o.letter === p.letter);
      return out;
    }

    // 2. Числа
    let rest = up(text);
    const number = (re: RegExp) => { const m = rest.match(re); if (!m) return 0; rest = rest.replace(m[0], ' '); return +m[1].replace(/\s/g, ''); };
    out.flow = number(/(\d[\d\s]*)\s*(?:М3|М³|КУБ)[^\s,;]*/);
    out.pressure = number(/(\d[\d\s]*)\s*ПА(?![А-Я])/);

    // 3. Описание клапана обычными словами
    if (/КЛАПАН|DAMPER/.test(rest) && /\d/.test(rest)) {
      const found = matchDescription(this.source.catalog, describe(text, detectorsFor('valve')), { limit: 6 }).filter((x) => !x.rejected).slice(0, 3);
      found.forEach((x, i) => {
        const family = this.source.families.find((y) => y.id === x.familyId)!, product = this.forFamily(family.id, x.values);
        if (product) out.hits.push({ product, label: `${i ? 'Тоже подходит' : 'Подходит по описанию'}: ${family.code}`, brand: x.designation || family.code, detail: x.reasons.filter((r) => r.status === 'match').slice(0, 4).map((r) => r.text).join(', ') || product.title, values: x.values, familyId: family.id, free: '' });
      });
    }

    // 4. Слова
    const words = rest.replace(/[.,;:()«»"]/g, ' ').split(/\s+/).filter((w) => w && !STOP.has(w) && (w.length > 1 || /\d/.test(w))).map(stem);
    const score = (o: Product): number => {
      if (flat(o.brand).startsWith(whole)) return 100;
      let sum = words.length ? 0 : 1;
      for (const w of words) { const n = up(o.brand).includes(w) ? 6 : o.head.includes(w) ? 3 : o.text.includes(w) ? 1 : 0; if (!n) return 0; sum += n; }
      return sum;
    };
    let scored = this.items.map((o): [Product, number] => [o, score(o)]).filter((x) => x[1] > 0);
    if (!scored.length && words.length > 1 && out.hits.length) {
      const p = out.hits[0].product;
      scored = this.items.filter((o) => o.section === p.section && o.groups[0] === p.groups[0]).map((o) => [o, 1]);
    }
    if (!words.length && !out.flow && !out.pressure) scored = [];
    out.items = scored.sort((a, b) => b[1] - a[1] || +(a[0].section === MARINE) - +(b[0].section === MARINE)).map((x) => x[0]);
    return out;
  }

  // ── Для других программ ──────────────────────────────────────────

  card(o: Product): ProductCard {
    return { id: o.id, base: o.base, from: o.replaces, maker: o.maker, brand: o.brand, name: o.title, kind: this.kindOf(o), sect: [this.sections[o.section].title, ...o.groups], url: this.sourceOf(o), values: this.factsOf(o) };
  }

  /** Всё, что видно в проекте: запись проекта закрывает собой общую */
  all(): ProductCard[] { return this.items.filter((o) => !this.exceptions.has(o.id)).map((o) => this.card(o)); }

  /** Подходит ли изделие к элементу. to: вид элемента или вид с его маркой */
  fit(id: string | Product, to: Target): Fit {
    const o = typeof id === 'string' ? this.byId.get(id) : id;
    if (!o) return '';
    const near = typeof to !== 'string' && to.brand ? this.byBrand(to.brand) : null;
    if (near && near.related.includes(o.replaces || o.id) && near.letter !== o.letter) return 'site';
    return this.rank(o, to) >= 0 ? 'type' : '';
  }

  /** Место в списке подходящего: меньше значит нужнее; -1 не подходит */
  private rank(o: Product, to: Target): number {
    return (FIT[kindName(typeof to === 'string' ? to : to.kind)] || []).findIndex((r) =>
      (!r.letters || (!!o.letter && r.letters.includes(o.letter))) && (!r.group || o.groups.includes(r.group)) && (r.section === undefined || r.section === o.section) && (!r.words || r.words.test(o.head)));
  }

  /** q слова или марка; to к чему добавить; kind искать сам вид, для замены */
  find(query: FindQuery = {}): FoundCard[] {
    const base = query.base || 'all', q = (query.q || '').trim(), found = q.length > 1 ? this.search(q) : null;
    const seen = new Set<string>(), out: FoundCard[] = [], outside = (r: Range | null, n: number) => !!n && !!r && !(r[0] <= n && n <= r[1]);
    for (const x of found ? [...found.hits.map((h) => h.product), ...found.items] : this.items) {
      const o = base === 'all' ? this.effective(x) : x;
      if (seen.has(o.id) || (base !== 'all' && o.base !== base)) continue;
      seen.add(o.id);
      if (query.maker && o.maker !== query.maker) continue;
      if (query.kind && this.kindOf(o) !== kindName(query.kind)) continue;
      if (query.sect && this.sections[o.section].title !== query.sect && !o.groups.includes(query.sect)) continue;
      if (found && (outside(o.flow, found.flow) || outside(o.pressure, found.pressure))) continue;
      const why = query.to ? this.fit(o, query.to) : '';
      if (query.to && !why) continue;
      out.push({ ...this.card(o), why, rank: query.to ? this.rank(o, query.to) : 0 });
    }
    const marine = (r: FoundCard) => +/^Морское/.test(r.sect[0]);
    return out.sort((x, y) => +(y.why === 'site') - +(x.why === 'site') || marine(x) - marine(y) || (query.to && !found ? x.rank - y.rank : 0)).slice(0, query.limit || 1000);
  }

  /**
   * Марка из XML. exact — марка совпала или разобрана целиком; иначе это только
   * похожая серия, и её подтверждает человек.
   */
  match(query: string | { brand: string }): ProductMatch | null {
    const brand = (typeof query === 'string' ? query : query?.brand || '').trim(), common = brand ? this.byBrand(brand) : null;
    if (!common) return null;
    const o = this.effective(common), parsed = o.families.length && brand.includes('-') ? this.parse(o.families, brand) : null;
    const same = [...o.brand.split(' / '), o.sample].some((m) => flat(m) === flat(brand)), exact = !!parsed || same;
    const decoded = parsed ? this.decode(this.source.families.find((x) => x.id === parsed.familyId)!, parsed.values) : [];
    const alien = !same && o.oneMark, known = alien ? [] : this.factsOf(o).filter((x) => !decoded.some((y) => y[0] === x[0]));
    const groups = [{ title: 'Из марки', rows: decoded }, { title: 'По каталогу', rows: known }].filter((g) => g.rows.length);
    return { ...this.card(o), brand, series: o.brand, exact, groups, values: valuesOf(groups),
      note: exact ? '' : alien ? `Серия ${o.brand} в каталоге есть, но характеристики там для другой марки` : `Похожее изделие: ${o.brand}` };
  }

  /** Что записано в марке, словами */
  decode(f: Family, values: ValveValues): FactParts[] {
    const all = withDefaults(f, values || {});
    return f.params.filter((p) => all[p.key] !== undefined && all[p.key] !== '').map((p) => {
      const raw = String(all[p.key]), label = textOf((p.values || []).find((x) => x.code === raw)?.label);
      return [cap(textOf(p.label)), label || raw, p.unit || (p.size ? 'мм' : '')];
    });
  }

  /** Запись для «Оборудования». brand: полная марка, если она уже известна */
  product(id: string | Product, brand?: string): ProductDetails | null {
    const o = typeof id === 'string' ? this.byId.get(id) : id;
    if (!o) return null;
    const m = brand && flat(brand) !== flat(o.brand) ? this.match(brand) : null, hit = m && (m.id === o.id || m.from === o.id || m.id === o.replaces) ? m : null;
    const groups = hit ? hit.groups : [{ title: 'По каталогу', rows: this.factsOf(o) }].filter((g) => g.rows.length);
    const mm = (re: RegExp) => (hit ? groups.flatMap((g) => g.rows).find((y) => re.test(y[0]) && y[2] === 'мм')?.[1] : '') || '';
    const w = mm(/^Ширина/), h = mm(/^Высота/), d = mm(/^Диаметр/);
    return { ...this.card(o), productId: o.id, title: o.title, brand: brand || o.brand.split(' / ')[0], size: w && h ? `${w}×${h}` : d ? `Ø${d}` : '', groups, values: valuesOf(groups), ready: !o.families.length || !!hit?.exact };
  }
}

const kindName = (kind: string) => ALIAS[up(kind)] || up(kind);
