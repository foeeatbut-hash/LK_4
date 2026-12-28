/** «Пополнить таблицей»: строки из Excel превращаются в записи каталога. Назначение столбцов угадывается, человек его правит. */
import { flat, sameProduct, up, type Base, type Fact, type ProductLibrary, type ProductRecord } from './library.js';

export type ColumnRole = 'brand' | 'title' | 'maker' | 'section' | 'subsection' | 'url' | 'fact' | 'skip';
export const ROLES: [ColumnRole, string][] = [
  ['brand', 'Марка'], ['title', 'Название'], ['maker', 'Производитель'], ['section', 'Раздел'], ['subsection', 'Подраздел'], ['url', 'Ссылка на документ'], ['fact', 'Характеристика'], ['skip', 'Не брать'],
];
export interface Table { head: string[]; roles: ColumnRole[]; rows: string[][] }
export type ImportRecord = Omit<ProductRecord, 'id' | 'version' | 'base'> & { id?: string; version?: number };
export interface ImportPlan {
  add: ImportRecord[];
  update: ImportRecord[];
  /** Строки, которым не назван раздел */
  noSection: ImportRecord[];
  nameless: number;
  repeated: number;
}

export const SAMPLE = [
  'Раздел\tПодраздел\tНаименование\tМарка\tПроизводитель\tРасход, м³/ч\tНапор, м\tПитание',
  'Насосы\tЦиркуляционные\tНасос циркуляционный\tНЦ-25-60\tПример-завод\t0,5 … 4\t6\t230 В',
  'Насосы\tЦиркуляционные\tНасос циркуляционный\tНЦ-32-80\tПример-завод\t1 … 9\t8\t230 В',
  'Датчики\tТемпературы\tДатчик температуры канальный\tДТК-200\tПример-прибор\t\t\t24 В',
  'Клапаны и сетевые элементы\tВоздушные клапаны\tКлапан обратный круглый\tКОК-250\tПример-завод\t\t\t',
].join('\n');

function roleOf(header: string): ColumnRole {
  const s = up(header);
  if (/ПОДРАЗДЕЛ|ГРУППА/.test(s)) return 'subsection';
  if (/РАЗДЕЛ|КАТЕГОР/.test(s)) return 'section';
  if (/МАРК|АРТИКУЛ|ОБОЗНАЧ|МОДЕЛЬ/.test(s)) return 'brand';
  if (/НАИМЕН|НАЗВАН|ИЗДЕЛИЕ/.test(s)) return 'title';
  if (/ПРОИЗВ|ИЗГОТОВ|БРЕНД|ЗАВОД/.test(s) && !/ПРОИЗВОДИТЕЛЬНОСТЬ/.test(s)) return 'maker';
  if (/ССЫЛК|HTTP|ПАСПОРТ/.test(s)) return 'url';
  return 'fact';
}

export function readTable(text: string): Table {
  const lines = text.split(/\r?\n/).filter((x) => x.trim());
  if (!lines.length) return { head: [], roles: [], rows: [] };
  const separator = !lines[0].includes('\t') && lines[0].includes(';') ? ';' : '\t';
  const cells = lines.map((x) => x.split(separator).map((c) => c.trim()));
  // Первая строка — заголовки, если хоть один столбец по ней узнаётся
  const named = cells[0].some((h) => roleOf(h) !== 'fact'), width = Math.max(...cells.map((r) => r.length));
  const head = Array.from({ length: width }, (_, i) => (named && cells[0][i]) || `Столбец ${i + 1}`);
  const used = new Set<ColumnRole>();
  const roles = head.map((h, i): ColumnRole => {
    let role: ColumnRole = named ? roleOf(h) : (['brand', 'title', 'maker'] as ColumnRole[])[i] || 'fact';
    if (used.has(role)) role = 'fact';
    used.add(role);
    return role;
  });
  return { head, roles, rows: named ? cells.slice(1) : cells };
}

/** Общая запись с той же маркой: запись проекта ляжет поверх неё */
export function commonTwin(library: ProductLibrary, r: { brand: string; title: string; maker: string }) {
  const me = { brand: r.brand.trim() || r.title.trim(), maker: r.maker.trim() };
  return me.brand ? library.items.find((o) => o.base === 'common' && sameProduct(o, me)) || null : null;
}

/** Что получится из таблицы: новые изделия, обновления своих записей, пропуски */
export function planImport(library: ProductLibrary, table: Table, roles: ColumnRole[], base: Base, defaultSection: string): ImportPlan {
  const plan: ImportPlan = { add: [], update: [], noSection: [], nameless: 0, repeated: 0 }, taken = new Set<string>();
  for (const row of table.rows) {
    const r: ImportRecord = { baseId: '', brand: '', title: '', maker: '', section: '', subsection: '', note: '', url: '', full: false, facts: [] as Fact[] };
    roles.forEach((role, i) => {
      const value = row[i] || '';
      if (!value || role === 'skip') return;
      if (role === 'fact') r.facts.push([table.head[i], value]);
      else if (role === 'url') r.url = /^https?:\/\//i.test(value) ? value : '';
      else r[role] = value;
    });
    if (!r.brand && !r.title) { plan.nameless++; continue; }
    const twin = commonTwin(library, r);
    if (base === 'project' && twin) r.baseId = twin.id;
    r.section ||= (base === 'project' && twin ? library.sections[twin.section].title : '') || defaultSection.trim();
    if (!r.section) { plan.noSection.push(r); continue; }
    const me = { brand: r.brand || r.title, maker: r.maker }, key = `${flat(me.brand)}|${flat(me.maker)}`;
    if (taken.has(key)) { plan.repeated++; continue; }
    taken.add(key);
    const old = library.items.find((o) => o.base === base && sameProduct(o, me));
    if (!old) plan.add.push(r);
    else if (old.record) plan.update.push({ ...r, id: old.record.id, version: old.record.version, note: old.record.note, url: r.url || old.record.url, baseId: old.record.baseId });
    else plan.repeated++;
  }
  return plan;
}
