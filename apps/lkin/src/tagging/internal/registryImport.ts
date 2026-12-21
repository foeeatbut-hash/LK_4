/**
 * Импорт тегов проектировщика (реестр в Excel или XML; решено 20.12 — PDF, Word и CSV не
 * принимаются): чтение строк, приведение к одному виду, проверка файла и сопоставление с
 * позициями LKIN (specs/tagging-design.md, «Импорт тегов проектировщика: подробно»).
 *
 * Ничего не пишет: на выходе — строки с найденной позицией, оценкой и цветом. Применяет их
 * пакет на сервере после проверки человеком.
 *
 *  • исходное значение ячейки хранится как есть, рядом — приведённое и список исправлений;
 *  • кириллические двойники не заменяются молча: строка жёлтая с подсказкой «похоже на…»;
 *  • повтор тега с разными данными — «повтор в файле», в сопоставление не идёт;
 *  • «Итого», «Всего», номера граф — пропускаются с причиной;
 *  • пороги: зелёный — от 0,85 и отрыв от второго кандидата от 0,15; жёлтый — 0,6–0,85 или
 *    отрыв меньше 0,15; красный — ниже 0,6. Изменённое значение у пары никогда не зелёное.
 */
import { internalKeyOf, twinsOf } from './format';

export type Field = 'tag' | 'vendorTag' | 'name' | 'system' | 'parent' | 'type' | 'flow' | 'power' | 'note' | 'ignore';
export const FIELD_TITLE: Record<Field, string> = {
  tag: 'Тег', vendorTag: 'Тег поставщика', name: 'Наименование', system: 'Марка системы', parent: 'Установка, родитель',
  type: 'Тип, модель', flow: 'Расход', power: 'Мощность', note: 'Примечание', ignore: 'Не брать',
};

const SYNONYMS: Array<[Field, RegExp]> = [
  ['vendorTag', /тег\s*поставщика|vendor\s*tag|внутренн/i],
  ['tag', /^(тег|tag\s*no\.?|tag|kks|код\s*kks|позиционное\s+обозначение|обозначение|таг|таг-номер)$/i],
  ['parent', /установк|parent|родител|unit/i],
  ['system', /марка\s*систем|^систем|system/i],
  ['name', /наименован|description|service|назначени/i],
  ['type', /^тип|модель|model|type|марка$/i],
  ['flow', /расход|^l\b|air\s*flow|м3\/ч|м³\/ч/i],
  ['power', /мощност|^n\b|квт|power/i],
  ['note', /примечан|note|remark/i],
];

export interface NormalCell { raw: string; norm: string; fixes: string[]; twin?: string }

/** Приведение ячейки: NFC, обрезка, неразрывный пробел, невидимые знаки, тире; двойники — только подсказкой */
export function normalizeCell(value: unknown): NormalCell {
  const raw = value === null || value === undefined ? '' : String(value);
  const fixes: string[] = [];
  let s = raw.normalize('NFC');
  if (/[\u00A0\u2007\u202F]/.test(s)) { s = s.replace(/[\u00A0\u2007\u202F]/g, ' '); fixes.push('неразрывный пробел → обычный'); }
  if (/[\u200B-\u200D\uFEFF\u2060]/.test(s)) { s = s.replace(/[\u200B-\u200D\uFEFF\u2060]/g, ''); fixes.push('убраны невидимые знаки'); }
  if (s !== s.trim()) { s = s.trim(); fixes.push('пробелы по краям'); }
  if (/[–—‑]/.test(s)) { s = s.replace(/[–—‑]/g, '-'); fixes.push('тире → дефис'); }
  const tw = twinsOf(s);
  return { raw, norm: s, fixes, ...(tw.positions.length && /[A-Za-z0-9]/.test(s) ? { twin: tw.suggestion } : {}) };
}

/** Ключ сравнения тега: регистр и пробелы между уровнями KKS не различаются */
export const compareKey = (s: string): string => internalKeyOf(String(s || '').replace(/\s+/g, ''));

export interface ColumnGuess { index: number; header: string; field: Field }

/** Шапка: блок строк над первыми данными (почти всё — текст), многоэтажная склеивается сверху вниз */
export function detectHeader(rows: string[][]): { headerRows: number; headers: string[] } {
  const limit = Math.min(rows.length, 12);
  let best = 0, bestScore = -1;
  for (let i = 0; i < limit; i++) {
    const cells = (rows[i] || []).map((c) => String(c || '').trim()).filter(Boolean);
    if (!cells.length) continue;
    const score = cells.filter((c) => SYNONYMS.some(([, re]) => re.test(c))).length;
    if (score > bestScore) { bestScore = score; best = i; }
  }
  // строка номеров граф «1 2 3 4» под шапкой — тоже шапка
  let headerRows = best + 1;
  const next = rows[headerRows] || [];
  if (next.length && next.filter(Boolean).every((c, i) => String(c).trim() === String(i + 1))) headerRows++;
  const width = Math.max(0, ...rows.slice(0, headerRows).map((r) => r.length));
  const headers: string[] = [];
  for (let c = 0; c < width; c++) {
    const parts: string[] = [];
    for (let r = 0; r <= best; r++) { const v = String(rows[r]?.[c] || '').trim(); if (v && parts[parts.length - 1] !== v) parts.push(v); }
    headers.push(parts.join(' / '));
  }
  return { headerRows, headers };
}

/** Столбцы по заголовку (словарь синонимов), затем по содержимому: столбец, где больше всего похожих на тег */
export function guessColumns(headers: string[], sample: string[][]): ColumnGuess[] {
  const out: ColumnGuess[] = headers.map((h, index) => {
    const last = h.split(' / ').pop() || h;
    const hit = SYNONYMS.find(([, re]) => re.test(last) || re.test(h));
    return { index, header: h, field: hit ? hit[0] : 'ignore' };
  });
  if (!out.some((c) => c.field === 'tag')) {
    let bestCol = -1, bestN = 0;
    for (let c = 0; c < headers.length; c++) {
      const n = sample.filter((r) => /^[A-Z0-9]+([-_.][A-Z0-9]+)+$/i.test(String(r[c] || '').trim())).length;
      if (n > bestN) { bestN = n; bestCol = c; }
    }
    if (bestCol >= 0) out[bestCol] = { ...out[bestCol], field: 'tag' };
  }
  // одно поле — один столбец: второй такой же становится «не брать»
  const seen = new Set<Field>();
  for (const c of out) { if (c.field !== 'ignore' && seen.has(c.field)) c.field = 'ignore'; else seen.add(c.field); }
  return out;
}

export interface RegistryRow {
  rowNo: number;
  sheet: string;
  tag: NormalCell;
  fields: Partial<Record<Field, string>>;
  findings: string[];
  /** Строка не идёт в сопоставление (повтор с разными данными, мусор, без тега) */
  skip?: 'dup' | 'junk' | 'no-tag' | 'multi';
}

// \b в JS не видит границу кириллического слова — граница задаётся явно
const JUNK = /^(итого|всего|total|подпись|разработал|проверил|н\.\s*контр|утвердил|изм\.|лист)(?![а-яёa-z])/i;

/** Строки реестра по выбранным столбцам: повторы, мусор, строки-разделы, несколько тегов в строке */
export function readRegistryRows(rows: string[][], columns: ColumnGuess[], headerRows: number, sheet = ''): RegistryRow[] {
  const col = (f: Field) => columns.find((c) => c.field === f)?.index ?? -1;
  const tagCol = col('tag');
  const out: RegistryRow[] = [];
  let section = '';
  for (let r = headerRows; r < rows.length; r++) {
    const cells = rows[r] || [];
    if (!cells.some((c) => String(c || '').trim())) continue;
    const fields: Partial<Record<Field, string>> = {};
    for (const c of columns) if (c.field !== 'ignore' && c.field !== 'tag') { const v = normalizeCell(cells[c.index]).norm; if (v) fields[c.field] = v; }
    const tag = normalizeCell(tagCol >= 0 ? cells[tagCol] : '');
    const filled = cells.filter((c) => String(c || '').trim()).length;
    const row: RegistryRow = { rowNo: r + 1, sheet, tag, fields, findings: [...tag.fixes.map((f) => `исправлено: ${f}`)] };
    const first = String(cells.find((c) => String(c || '').trim()) || '').trim();
    if (JUNK.test(first) || (filled && cells.filter(Boolean).every((c, i) => String(c).trim() === String(i + 1)))) { row.skip = 'junk'; row.findings.push('пропущено: итог, подпись или номера граф'); out.push(row); continue; }
    if (!tag.norm) {
      // Строка-раздел: заполнено только наименование — признак для строк ниже
      if (filled === 1 && fields.name) { section = fields.name; continue; }
      row.skip = 'no-tag'; row.findings.push('без тега: может быть позицией, которой тег ещё не дали'); out.push(row); continue;
    }
    if (section && !fields.system) fields.system = section;
    if (/[,;]\s*\S|\s\.\.\.\s|…/.test(tag.norm)) { row.skip = 'multi'; row.findings.push('несколько тегов в строке: разбейте строку'); out.push(row); continue; }
    if (tag.twin) row.findings.push(`похоже на ${tag.twin}: в теге кириллица`);
    out.push(row);
  }
  // Повторы: одинаковые строки склеиваются, разные — обе «повтор в файле»
  const byKey = new Map<string, RegistryRow[]>();
  for (const r of out) if (!r.skip) { const k = compareKey(r.tag.norm); (byKey.get(k) || byKey.set(k, []).get(k)!).push(r); }
  for (const list of byKey.values()) {
    if (list.length < 2) continue;
    const same = list.every((x) => JSON.stringify(x.fields) === JSON.stringify(list[0].fields));
    list.forEach((x, i) => {
      if (same && i > 0) { x.skip = 'dup'; x.findings.push(`повтор строки ${list[0].rowNo}, склеено`); }
      else if (!same) { x.skip = 'dup'; x.findings.push(`повтор в файле: тот же тег в строках ${list.map((y) => y.rowNo).join(', ')} с разными данными`); }
    });
  }
  return out;
}

/** Строки из XML: элементы, у которых есть поле тега (атрибут или вложенный элемент) */
export function rowsFromXmlObject(root: unknown): string[][] {
  const TAG_KEYS = /^(@_)?(tag|tagno|tag_no|kks|designation|обозначение|тег|позиция)$/i;
  const records: Array<Record<string, string>> = [];
  const walk = (node: any) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) { node.forEach(walk); return; }
    const flat: Record<string, string> = {};
    for (const [k, v] of Object.entries(node)) if (v !== null && typeof v !== 'object') flat[k.replace(/^@_/, '')] = String(v);
    if (Object.keys(node).some((k) => TAG_KEYS.test(k) && node[k] !== null && typeof node[k] !== 'object')) records.push(flat);
    for (const v of Object.values(node)) if (v && typeof v === 'object') walk(v);
  };
  walk(root);
  const headers = [...new Set(records.flatMap((r) => Object.keys(r)))];
  return [headers, ...records.map((r) => headers.map((h) => r[h] ?? ''))];
}

// ── Сопоставление ─────────────────────────────────────────────────────────

export interface MatchPosition {
  id: string;
  level: 'unit' | 'aggregate' | 'component';
  classCode: string;
  code: string;
  fullCode: string;
  unitName?: string;
  name?: string;
  projectTag?: string;
  flow?: number | null;
  safetyClass?: string;
}

export interface MatchResult {
  rowNo: number;
  positionId: string | null;
  score: number;
  color: 'green' | 'yellow' | 'red' | 'gray';
  rule: string;
  why: string;
  candidates: Array<{ positionId: string; score: number }>;
}

/** Число из ячейки: «12 500», «1,5»; «1.500» без единицы — неоднозначно (null) */
export function numberOf(text: string | undefined): number | null {
  const s = String(text || '').replace(/\s+/g, '').replace(/[^\d.,-]/g, '');
  if (!s) return null;
  if (/^\d{1,3}\.\d{3}$/.test(s)) return null;
  const n = Number(s.replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}

const words = (s: string | undefined): Set<string> => new Set(String(s || '').toLowerCase().split(/[^a-zа-яё0-9]+/i).filter((w) => w.length > 2));
const wordShare = (a?: string, b?: string): number => {
  const A = words(a), B = words(b);
  if (!A.size || !B.size) return 0;
  let n = 0;
  for (const w of A) if (B.has(w)) n++;
  return n / Math.max(A.size, B.size);
};
const near = (a: number | null | undefined, b: number | null | undefined): number => {
  if (!a || !b) return 0;
  const d = Math.abs(a - b) / Math.max(Math.abs(a), Math.abs(b));
  return d <= 0.1 ? 1 : d <= 0.25 ? 0.5 : 0;
};

/**
 * Класс позиции по проектному тегу: последняя буквенная часть тега (10SAT60AH001_KN01 → KN)
 * переводится в наш код через таблицу соответствий (`kksToClass`, из справочника классов).
 */
export function classOfProjectTag(tag: string, kksToClass: Map<string, string>): string {
  const parts = compareKey(tag).split(/[-_.]/).filter(Boolean);
  for (let i = parts.length - 1; i >= 0; i--) {
    const m = /^([A-Z]+)\d*[A-Z]?$/.exec(parts[i]) || /\d([A-Z]{2,3})\d+[A-Z]?$/.exec(parts[i]);
    if (m) { const c = kksToClass.get(m[1]); if (c) return c; }
  }
  return '';
}

export function matchRegistry(rows: RegistryRow[], positions: MatchPosition[], opts: { kksToClass?: Map<string, string> } = {}): MatchResult[] {
  const kks = opts.kksToClass || new Map<string, string>();
  const byProjectTag = new Map<string, MatchPosition>();
  const byInternal = new Map<string, MatchPosition>();
  for (const p of positions) {
    if (p.projectTag) byProjectTag.set(compareKey(p.projectTag), p);
    byInternal.set(compareKey(p.code), p);
    byInternal.set(compareKey(p.fullCode), p);
  }
  const taken = new Set<string>();
  const out: MatchResult[] = [];
  // Сначала якоря (оценка 1,0), потом признаки — каждое правило на том, что не сопоставили раньше
  const pending: RegistryRow[] = [];
  for (const r of rows) {
    if (r.skip) { out.push({ rowNo: r.rowNo, positionId: null, score: 0, color: 'gray', rule: r.skip, why: r.findings[r.findings.length - 1] || '', candidates: [] }); continue; }
    const key = compareKey(r.tag.norm);
    const already = byProjectTag.get(key);
    if (already && !taken.has(already.id)) { taken.add(already.id); out.push({ rowNo: r.rowNo, positionId: already.id, score: 1, color: 'green', rule: 'anchor-project', why: 'Этот проектный тег уже стоит на позиции', candidates: [] }); continue; }
    const vendor = r.fields.vendorTag ? byInternal.get(compareKey(r.fields.vendorTag)) : undefined;
    if (vendor && !taken.has(vendor.id)) { taken.add(vendor.id); out.push({ rowNo: r.rowNo, positionId: vendor.id, score: 1, color: 'green', rule: 'anchor-vendor', why: `Проектировщик вернул наш тег ${vendor.fullCode} в колонке поставщика`, candidates: [] }); continue; }
    const internal = byInternal.get(key);
    if (internal) { out.push({ rowNo: r.rowNo, positionId: null, score: 0, color: 'red', rule: 'is-internal', why: `Это наш внутренний тег ${internal.fullCode}, а не проектный: узнан по базе`, candidates: [] }); continue; }
    pending.push(r);
  }
  for (const r of pending) {
    const cls = classOfProjectTag(r.tag.norm, kks);
    const flow = numberOf(r.fields.flow);
    const scored = positions.filter((p) => !taken.has(p.id) && !p.projectTag).map((p) => {
      const levelGuess = /установк|unit|ahu|пву|приточ|вытяж/i.test(`${r.fields.name || ''} ${r.tag.norm}`) ? 'unit' : '';
      const classScore = cls ? (cls === p.classCode ? 1 : 0) : (levelGuess && p.level === 'unit' ? 0.8 : 0.3);
      const nameScore = Math.max(wordShare(r.fields.name, p.name), wordShare(r.fields.name, p.unitName));
      const flowScore = near(flow, p.flow);
      const parentScore = r.fields.parent && p.unitName ? (compareKey(r.fields.parent) === compareKey(p.unitName) ? 1 : wordShare(r.fields.parent, p.unitName)) : 0;
      const score = cls && cls !== p.classCode ? 0.1 * nameScore : 0.45 * classScore + 0.25 * nameScore + 0.2 * flowScore + 0.1 * parentScore;
      return { positionId: p.id, score: Math.round(score * 100) / 100 };
    }).filter((x) => x.score > 0).sort((a, b) => b.score - a.score);
    const [best, second] = scored;
    if (!best || best.score < 0.6) { out.push({ rowNo: r.rowNo, positionId: null, score: best?.score || 0, color: 'red', rule: 'no-pair', why: 'Пары нет: позиция без проектного тега или лишняя строка реестра', candidates: scored.slice(0, 3) }); continue; }
    const gap = best.score - (second?.score || 0);
    const color: MatchResult['color'] = best.score >= 0.85 && gap >= 0.15 && !r.tag.twin ? 'green' : 'yellow';
    if (color === 'green') taken.add(best.positionId);
    const pos = positions.find((p) => p.id === best.positionId)!;
    const why = [cls ? `класс ${cls} совпал` : '', flow && pos.flow ? 'расход близок' : '', r.tag.twin ? `похоже на ${r.tag.twin}` : '', gap < 0.15 ? 'есть второй похожий кандидат' : ''].filter(Boolean).join(', ') || 'по наименованию';
    out.push({ rowNo: r.rowNo, positionId: best.positionId, score: best.score, color, rule: 'features', why, candidates: scored.slice(0, 3) });
  }
  return out.sort((a, b) => a.rowNo - b.rowNo);
}
