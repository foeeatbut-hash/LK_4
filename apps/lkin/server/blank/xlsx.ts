/**
 * Шаблон Excel → готовая книга.
 *
 * Параметры в ячейках записаны текстом {{…}}: полей, как в Word, у Excel нет.
 * `{{#row …}}` в любой ячейке повторяет строку, `{{#show …}}` прячет её по условию.
 *
 * Правится XML книги, а не пересобирается заново: графики, рисунки, условное
 * форматирование и всё незнакомое остаются. Повтор раздвигает лист, поэтому вслед
 * за строками едут формулы на всех листах, объединения, имена, область печати,
 * таблицы, графики и рисунки, а сумма по строке-образцу становится суммой по всем
 * строкам. Один значок {{…}} в ячейке даёт настоящее число, а не текст.
 */
import JSZip from 'jszip';
import { listOf, parse, readChip, test, valueOf, type Chip, type Ctx } from '../../office/blank/lang.js';
import type { BlankPosition, BlankValue } from '../../office/blank/types.js';
import type { FillOptions, FillResult, TemplateScan } from './docx.js';
import { attr, copy, el, esc, find, isEl, kid, kids, parseXml, raw, setAttr, textIn, writeXml, type El } from './xml.js';

const MARK = /(\{\{[\s\S]*?\}\})/;
const LAST_ROW = 1_048_576;

// ── Адреса и формулы ────────────────────────────────────────────────────────

export const colNumber = (s: string): number => [...s].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0);
export const colName = (n: number): string => { let s = ''; for (let x = n; x > 0; x = Math.floor((x - 1) / 26)) s = String.fromCharCode(65 + ((x - 1) % 26)) + s; return s; };

/** Повтор на листе: с какой строки, сколько строк в образце, сколько копий вышло */
interface Grow { at: number; size: number; n: number }
interface Where { block: Grow; copy: number }

/** Куда уехала строка; в самом повторе — его первая копия */
const moved = (row: number, grows: Grow[]): number => row + grows.reduce((s, g) => s + (g.at + g.size <= row ? (g.n - 1) * g.size : 0), 0);
const blockOf = (row: number, grows: Grow[]): Grow | undefined => grows.find((g) => row >= g.at && row < g.at + g.size);
const lastOf = (row: number, grows: Grow[]): number => { const g = blockOf(row, grows); return moved(row, grows) + (g ? (g.n - 1) * g.size : 0); };

const REF = /("(?:[^"]|"")*")|((?:'(?:[^']|'')+'|[A-Za-zА-Яа-яЁё_][\wА-Яа-яЁё.]*)!)?(?:(\$?[A-Z]{1,3})(\$?)(\d{1,7})(?::(\$?[A-Z]{1,3})(\$?)(\d{1,7}))?|(\$?)(\d{1,7}):(\$?)(\d{1,7}))(?![\w(А-Яа-яЁё.])/g;
const bare = (prefix: string): string => prefix.slice(0, -1).replace(/^'|'$/g, '').replace(/''/g, "'");

/**
 * Переписать строки в ссылках формулы. sheet — лист, где стоит формула; growOf —
 * что раздвинулось на названном листе; here — формула сама внутри повтора.
 */
export function moveFormula(f: string, sheet: string, growOf: (sheet: string) => Grow[], here?: Where): string {
  return f.replace(REF, (all, str, prefix = '', c1, d1, r1, c2, d2, r2, rd1, rr1, rd2, rr2, offset: number) => {
    if (str || (offset > 0 && /[\w$.А-Яа-яЁё]/.test(f[offset - 1]))) return all;
    const name = prefix ? bare(prefix) : sheet;
    const grows = growOf(name);
    if (!grows.length) return all;
    const inside = here && name === sheet ? here : undefined;
    const at = (row: number, fixed: boolean): number => (inside && blockOf(row, grows) === inside.block && !fixed ? moved(row, grows) + inside.copy * inside.block.size : moved(row, grows));
    const end = (row: number, fixed: boolean): number => (inside && blockOf(row, grows) === inside.block ? at(row, fixed) : lastOf(row, grows));
    if (rr1) return `${prefix}${rd1}${at(+rr1, !!rd1)}:${rd2}${end(+rr2, !!rd2)}`;
    if (r2) return `${prefix}${c1}${d1}${at(+r1, !!d1)}:${c2}${d2}${end(+r2, !!d2)}`;
    const g = blockOf(+r1, grows);
    // СУММ(D5) по одной строке-образцу: теперь строк много, и сложить нужно все
    if (g && g.n > 1 && !(inside && g === inside.block) && /[(,;]\s*$/.test(f.slice(0, offset)) && /^\s*[),;]/.test(f.slice(offset + all.length)) && !/(?:ROW|COLUMN|OFFSET|INDEX)\s*\(\s*$/i.test(f.slice(0, offset))) return `${prefix}${c1}${d1}${at(+r1, true)}:${c1}${d1}${lastOf(+r1, grows)}`;
    return `${prefix}${c1}${d1}${at(+r1, !!d1)}`;
  });
}
/** Сдвиг относительных ссылок: общая формула раскладывается по своим ячейкам */
export function shiftFormula(f: string, dr: number, dc: number): string {
  const col = (c: string) => (c[0] === '$' ? c : colName(Math.max(1, colNumber(c) + dc)));
  const row = (fixed: string, r: string) => (fixed ? r : String(Math.min(LAST_ROW, Math.max(1, Number(r) + dr))));
  return f.replace(REF, (all, str, prefix = '', c1, d1, r1, c2, d2, r2, rd1, rr1, rd2, rr2, offset: number) => {
    if (str || (offset > 0 && /[\w$.А-Яа-яЁё]/.test(f[offset - 1]))) return all;
    if (rr1) return `${prefix}${rd1}${row(rd1, rr1)}:${rd2}${row(rd2, rr2)}`;
    return `${prefix}${col(c1)}${d1}${row(d1, r1)}${r2 ? `:${col(c2)}${d2}${row(d2, r2)}` : ''}`;
  });
}
const moveRange = (ref: string, grows: Grow[]): string => ref.split(/\s+/).filter(Boolean).map((one) => {
  const m = /^(\$?[A-Z]+)(\$?)(\d+)(?::(\$?[A-Z]+)(\$?)(\d+))?$/.exec(one);
  if (!m) return one;
  const a = moved(+m[3], grows);
  const b = lastOf(+(m[6] || m[3]), grows);
  const c2 = m[4] || m[1];
  return a === b && c2 === m[1] ? `${m[1]}${m[2]}${a}${m[4] ? `:${c2}${m[5]}${b}` : ''}` : `${m[1]}${m[2]}${a}:${c2}${m[5] ?? m[2]}${b}`;
}).join(' ');

// ── Книга ───────────────────────────────────────────────────────────────────

interface Sheet { name: string; path: string; root: El; grows: Grow[] }
interface Book { zip: JSZip; workbook: El; sheets: Sheet[]; strings: string[] }

const relPath = (part: string): string => part.replace(/([^/]+)$/, '_rels/$1.rels');
const target = (part: string, t: string): string => {
  if (t[0] === '/') return t.slice(1);
  const out = part.split('/').slice(0, -1);
  for (const x of t.split('/')) if (x === '..') out.pop(); else if (x !== '.') out.push(x);
  return out.join('/');
};
async function relsOf(zip: JSZip, part: string): Promise<Array<{ id: string; type: string; path: string }>> {
  const f = zip.file(relPath(part));
  if (!f) return [];
  return find(parseXml(await f.async('string')), 'Relationship').map((r) => ({ id: attr(r, 'Id'), type: attr(r, 'Type').split('/').pop()!, path: target(part, attr(r, 'Target')) }));
}

async function openBook(bytes: Buffer): Promise<Book> {
  const zip = await JSZip.loadAsync(bytes);
  const main = 'xl/workbook.xml';
  const workbook = parseXml(await zip.file(main)!.async('string'));
  const rels = await relsOf(zip, main);
  const ss = rels.find((r) => r.type === 'sharedStrings');
  const ssFile = ss && zip.file(ss.path);
  const strings = ssFile ? kids(kids(parseXml(await ssFile.async('string')))[0], 'si').map(siText) : [];
  const sheets: Sheet[] = [];
  for (const s of find(workbook, 'sheet')) {
    const rel = rels.find((r) => r.id === attr(s, 'r:id'));
    const f = rel && rel.type === 'worksheet' ? zip.file(rel.path) : null;
    if (f) sheets.push({ name: attr(s, 'name'), path: rel!.path, root: parseXml(await f.async('string')), grows: [] });
  }
  for (const s of sheets) number(s);
  return { zip, workbook, sheets, strings };
}
/** Текст строки книги; подсказки произношения (rPh) — не текст */
const siText = (si: El): string => kids(si).map((x) => (x.n === 't' ? textIn(x) : x.n === 'r' ? kids(x, 't').map(textIn).join('') : '')).join('');
const dataOf = (s: Sheet): El => kid(kids(s.root)[0], 'sheetData')!;
const rowNo = (r: El): number => Number(attr(r, 'r'));
const colOf = (c: El): string => /^[A-Z]+/.exec(attr(c, 'r'))?.[0] || 'A';

/** Номера строк и ячеек разрешено опускать: проставляем, чтобы дальше не думать о них */
function number(s: Sheet): void {
  let r = 0;
  for (const row of kids(dataOf(s), 'row')) {
    r = rowNo(row) || r + 1;
    setAttr(row, 'r', String(r));
    let c = 0;
    for (const cell of kids(row, 'c')) {
      const at = attr(cell, 'r');
      c = at ? colNumber(/^[A-Z]+/.exec(at)![0]) : c + 1;
      if (!at) setAttr(cell, 'r', `${colName(c)}${r}`);
    }
  }
}
function cellText(c: El, strings: string[]): string {
  const t = attr(c, 't');
  if (t === 's') return strings[Number(textIn(kid(c, 'v') || el('v')))] ?? '';
  if (t === 'inlineStr') { const is = kid(c, 'is'); return is ? siText(is) : ''; }
  return t === 'str' && !kid(c, 'f') ? textIn(kid(c, 'v') || el('v')) : '';
}
const chipsIn = (s: string): Chip[] => s.split(MARK).filter((x) => x.startsWith('{{')).map((x) => readChip(x.slice(2, -2)));

/** Общие формулы — каждой ячейке свою: иначе после раздвижки их не поправить */
function unshare(s: Sheet): void {
  const masters = new Map<string, { f: string; row: number; col: number }>();
  for (const row of kids(dataOf(s), 'row')) for (const c of kids(row, 'c')) {
    const f = kid(c, 'f');
    if (!f || attr(f, 't') !== 'shared') continue;
    const si = attr(f, 'si');
    const text = textIn(f);
    const col = colNumber(colOf(c));
    if (text) masters.set(si, { f: text, row: rowNo(row), col });
    const m = masters.get(si);
    if (m) c.c[c.c.indexOf(f)] = el('f', '', [raw(esc(shiftFormula(m.f, rowNo(row) - m.row, col - m.col)))]);
  }
}

// ── Заполнение ──────────────────────────────────────────────────────────────

class Filler {
  values: BlankValue[] = [];
  constructor(private strings: string[], private opt: FillOptions) {}

  private value(chip: Chip, c: Ctx, head: boolean): { text: string; num: number | null } {
    const { ast } = parse(chip.expr);
    if (head && ast?.t === 'path' && ast.v[0].w === 'doc' && (ast.v[1]?.w === 'page' || ast.v[1]?.w === 'pages')) return { text: ast.v[1].w === 'page' ? '&P' : '&N', num: null };
    const v = valueOf(chip, c, this.opt.onEmpty);
    if (v.text) this.values.push({ n: this.values.length + 1, x: chip.raw, v: v.text, ...(c.row ? { row: c.row.key } : {}), ...(c.it ? { it: c.it.key } : {}), ...(c.n ? { i: c.n } : {}) });
    return { text: head ? v.text.replace(/&/g, '&&') : v.text, num: v.num };
  }
  /** Текст ячейки или колонтитула: значения и условия внутри него */
  text(s: string, c: Ctx, head = false): { text: string; num: number | null; alone: boolean } {
    const parts = s.split(MARK).map((x) => (x.startsWith('{{') ? readChip(x.slice(2, -2)) : x)).filter((x) => x !== '');
    const own = parts.filter((x) => typeof x === 'string' ? x.trim() !== '' : !['row', 'show'].includes(x.dir));
    const run = (list: Array<string | Chip>): string => {
      let out = '';
      for (let i = 0; i < list.length; i++) {
        const x = list[i];
        if (typeof x === 'string') { out += x; continue; }
        if (x.dir === 'if') {
          let depth = 0;
          let other = -1;
          let end = i + 1;
          for (; end < list.length; end++) { const y = list[end]; if (typeof y === 'string') continue; if (y.dir === 'if') depth++; else if (y.dir === 'else' && !depth) other = end; else if (y.dir === '/if' && !depth--) break; }
          out += test(x.expr, c) ? run(list.slice(i + 1, other < 0 ? end : other)) : other < 0 ? '' : run(list.slice(other + 1, end));
          i = end;
        } else if (!x.dir) out += this.value(x, c, head).text;
      }
      return out;
    };
    if (own.length === 1 && typeof own[0] !== 'string' && !own[0].dir) { const v = this.value(own[0], c, head); return { ...v, alone: true }; }
    return { text: run(parts).replace(/^\s+$/, ''), num: null, alone: false };
  }
  cell(c: El, x: { text: string; num: number | null; alone: boolean }): void {
    c.c = [];
    setAttr(c, 't', null);
    if (x.alone && x.num != null) { c.c = [el('v', '', [raw(String(x.num))])]; return; }
    if (!x.text) return;
    setAttr(c, 't', 'inlineStr');
    c.c = [el('is', '', [el('t', 'xml:space="preserve"', [raw(esc(x.text.replace(/\r?\n/g, '\n')))])])];
  }
  row(r: El, c: Ctx): void {
    for (const cell of kids(r, 'c')) { const s = cellText(cell, this.strings); if (s.includes('{{')) this.cell(cell, this.text(s, c)); }
  }
}

function fillSheet(s: Sheet, strings: string[], filler: Filler, c: Ctx, places: Map<El, Where>): void {
  const data = dataOf(s);
  const rows = kids(data, 'row');
  const byNo = new Map(rows.map((r) => [rowNo(r), r]));
  const chipsOf = (r: El) => kids(r, 'c').flatMap((x) => chipsIn(cellText(x, strings)));
  interface Plan { grow: Grow; list: BlankPosition[]; chip: Chip }
  const plans = new Map<number, Plan>();
  const covered = new Set<number>();
  for (const r of rows) {
    if (covered.has(rowNo(r))) continue;
    const chips = chipsOf(r);
    const rep = chips.find((x) => x.dir === 'row');
    if (!rep) continue;
    const show = chips.find((x) => x.dir === 'show');
    const list = listOf(rep, c, 'row').filter((row) => !show || test(show.expr, { ...c, row }));
    const grow = { at: rowNo(r), size: Math.min(20, Math.max(1, Number(rep.opt.rows) || 1)), n: Math.max(1, list.length) };
    for (let i = 0; i < grow.size; i++) covered.add(grow.at + i);
    plans.set(grow.at, { grow, list, chip: rep });
    s.grows.push(grow);
  }
  const place = (r: El, to: number): El => { setAttr(r, 'r', String(to)); for (const x of kids(r, 'c')) setAttr(x, 'r', `${colOf(x)}${to}`); return r; };
  const out: El[] = [];
  const merges = kid(kids(s.root)[0], 'mergeCells');
  const inBlock: Array<{ m: El; plan: Plan }> = [];
  for (const m of merges ? kids(merges, 'mergeCell') : []) {
    const [, r1, r2] = /(\d+):[A-Z]+(\d+)/.exec(attr(m, 'ref')) || [];
    const plan = [...plans.values()].find((p) => +r1 >= p.grow.at && +r2 < p.grow.at + p.grow.size);
    if (plan) inBlock.push({ m, plan });
  }
  for (const r of rows) {
    const no = rowNo(r);
    const plan = plans.get(no);
    if (!plan) {
      if (covered.has(no)) continue;
      const show = chipsOf(r).find((x) => x.dir === 'show');
      if (show && !test(show.expr, c)) {
        // Строку не удаляем: на неё могут ссылаться формулы
        for (const x of kids(r, 'c')) filler.cell(x, { text: '', num: null, alone: false });
        setAttr(r, 'hidden', '1');
      } else filler.row(r, c);
      out.push(place(r, moved(no, s.grows)));
      continue;
    }
    const { grow, list, chip } = plan;
    const made: El[] = [];
    for (let k = 0; k < grow.n; k++) for (let i = 0; i < grow.size; i++) {
      const src = byNo.get(no + i);
      if (!src) continue;
      const one = copy(src);
      if (list[k]) filler.row(one, { ...c, row: list[k], n: k + 1 });
      else kids(one, 'c').forEach((x, j) => { if (kid(x, 'f') || cellText(x, strings).includes('{{')) filler.cell(x, { text: j === 0 && !i ? chip.opt.empty || '' : '', num: null, alone: false }); });
      place(one, moved(no, s.grows) + k * grow.size + i);
      for (const x of kids(one, 'c')) places.set(x, { block: grow, copy: k });
      made.push(one);
    }
    out.push(...made);
    if (chip.opt.merge && grow.size === 1) mergeSame(s, made, chip.opt.merge);
  }
  data.c = out;
  const box = kid(kids(s.root)[0], 'mergeCells');
  if (box) {
    const mine = new Set(inBlock.map((x) => x.m));
    for (const m of kids(box, 'mergeCell')) if (!mine.has(m) && !attr(m, 'flux')) setAttr(m, 'ref', moveRange(attr(m, 'ref'), s.grows)); else setAttr(m, 'flux', null);
    for (const { m, plan } of inBlock) {
      const ref = attr(m, 'ref');
      box.c.splice(box.c.indexOf(m), 1);
      for (let k = 0; k < plan.grow.n; k++) box.c.push(el('mergeCell', `ref="${ref.replace(/\d+/g, (x) => String(moved(+x, s.grows) + k * plan.grow.size))}"`));
    }
    setAttr(box, 'count', String(kids(box).length));
  }
}

function mergeSame(s: Sheet, rows: El[], cols: string): void {
  const names = kids(rows[0] || el('row'), 'c').map(colOf);
  const add: string[] = [];
  for (const n of cols.split(',').map((x) => Number(x.trim()) - 1).filter((x) => x >= 0 && names[x])) {
    let from = 0;
    const at = (i: number) => { const c = rows[i] && kids(rows[i], 'c').find((x) => colOf(x) === names[n]); return c ? textIn(c) : ''; };
    for (let i = 1; i <= rows.length; i++) {
      if (i < rows.length && at(i) && at(i) === at(from)) continue;
      if (i - from > 1) add.push(`${names[n]}${rowNo(rows[from])}:${names[n]}${rowNo(rows[i - 1])}`);
      from = i;
    }
  }
  if (!add.length) return;
  const ws = kids(s.root)[0];
  let box = kid(ws, 'mergeCells');
  if (!box) {
    box = el('mergeCells');
    // Порядок частей листа задан схемой: объединения идут за данными, защитой и фильтром
    const after = ['sheetData', 'sheetCalcPr', 'sheetProtection', 'protectedRanges', 'scenarios', 'autoFilter', 'sortState', 'dataConsolidate', 'customSheetViews'];
    ws.c.splice(ws.c.reduce((i, x, k) => (isEl(x) && after.includes(x.n) ? k + 1 : i), 0), 0, box);
  }
  for (const ref of add) box.c.push(el('mergeCell', `ref="${ref}" flux="1"`));
}

/** Всё, что ссылается на строки листа помимо ячеек */
async function follow(book: Book): Promise<void> {
  const growOf = (name: string): Grow[] => book.sheets.find((s) => s.name.toLowerCase() === name.toLowerCase())?.grows || [];
  const formula = (e: El, sheet: string) => { e.c = [raw(esc(moveFormula(textIn(e), sheet, growOf)))]; };
  for (const d of find(book.workbook, 'definedName')) formula(d, '');
  for (const s of book.sheets) {
    const ws = kids(s.root)[0];
    for (const x of kids(ws)) {
      if (x.n === 'sheetData' || x.n === 'mergeCells') continue;
      const all = [x, ...find(x, 'conditionalFormatting'), ...find(x, 'dataValidation'), ...find(x, 'hyperlink')];
      if (['dimension', 'autoFilter', 'sortState'].includes(x.n) && attr(x, 'ref')) setAttr(x, 'ref', moveRange(attr(x, 'ref'), s.grows));
      for (const y of all) { if (attr(y, 'sqref') && y.n !== 'sheetViews') setAttr(y, 'sqref', moveRange(attr(y, 'sqref'), s.grows)); if (y.n === 'hyperlink') setAttr(y, 'ref', moveRange(attr(y, 'ref'), s.grows)); }
      for (const tag of ['formula', 'formula1', 'formula2']) for (const f of find(x, tag)) formula(f, s.name);
      if (x.n === 'rowBreaks') for (const b of kids(x, 'brk')) setAttr(b, 'id', String(lastOf(Number(attr(b, 'id')), s.grows)));
    }
    for (const rel of await relsOf(book.zip, s.path)) {
      const f = book.zip.file(rel.path);
      if (!f || (rel.type !== 'table' && rel.type !== 'drawing')) continue;
      const part = parseXml(await f.async('string'));
      if (rel.type === 'table') { for (const t of [kids(part)[0], ...find(part, 'autoFilter')]) if (attr(t, 'ref')) setAttr(t, 'ref', moveRange(attr(t, 'ref'), s.grows)); }
      else for (const r of find(part, 'xdr:row')) r.c = [raw(String(moved(Number(textIn(r)) + 1, s.grows) - 1))];
      book.zip.file(rel.path, writeXml(part));
    }
  }
  for (const name of Object.keys(book.zip.files).filter((n) => /^xl\/charts\/chart[^/]*\.xml$/.test(n))) {
    const part = parseXml(await book.zip.file(name)!.async('string'));
    for (const f of find(part, 'c:f')) formula(f, '');
    book.zip.file(name, writeXml(part));
  }
}

export async function fillXlsx(bytes: Buffer, ctx: Ctx, opt: FillOptions): Promise<FillResult> {
  const book = await openBook(bytes);
  const filler = new Filler(book.strings, opt);
  const places = new Map<El, Where>();
  for (const s of book.sheets) unshare(s);
  for (const s of book.sheets) {
    fillSheet(s, book.strings, filler, ctx, places);
    for (const hf of find(s.root, 'headerFooter').flatMap((h) => kids(h))) { const t = textIn(hf); if (t.includes('{{')) hf.c = [raw(esc(filler.text(t, ctx, true).text))]; }
  }
  const growOf = (name: string): Grow[] => book.sheets.find((s) => s.name.toLowerCase() === name.toLowerCase())?.grows || [];
  const grown = book.sheets.some((s) => s.grows.length);
  for (const s of book.sheets) for (const row of kids(dataOf(s), 'row')) for (const c of kids(row, 'c')) {
    const f = kid(c, 'f');
    if (!f) continue;
    if (grown) f.c = [raw(esc(moveFormula(textIn(f), s.name, growOf, places.get(c))))];
    if (attr(f, 'ref')) setAttr(f, 'ref', places.has(c) ? attr(c, 'r') : moveRange(attr(f, 'ref'), s.grows));
    // Прежний результат уже неверен; Excel и наш редактор посчитают заново при открытии
    c.c = c.c.filter((x) => !isEl(x) || x.n !== 'v');
    setAttr(c, 't', null);
  }
  if (grown) await follow(book);
  const wb = kids(book.workbook)[0];
  let calc = kid(wb, 'calcPr');
  if (!calc) { calc = el('calcPr'); const before = ['oleSize', 'customWorkbookViews', 'pivotCaches', 'webPublishing', 'fileRecoveryPr', 'webPublishObjects', 'extLst']; const at = wb.c.findIndex((x) => isEl(x) && before.includes(x.n)); wb.c.splice(at < 0 ? wb.c.length : at, 0, calc); }
  setAttr(calc, 'fullCalcOnLoad', '1');
  book.zip.file('xl/workbook.xml', writeXml(book.workbook));
  for (const s of book.sheets) book.zip.file(s.path, writeXml(s.root));
  await dropCalcChain(book.zip);
  return { bytes: await book.zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }), values: filler.values };
}

/** Порядок пересчёта записан по старым адресам. Без этой части Excel соберёт его сам */
async function dropCalcChain(zip: JSZip): Promise<void> {
  if (!zip.file('xl/calcChain.xml')) return;
  zip.remove('xl/calcChain.xml');
  for (const [part, name] of [['[Content_Types].xml', 'PartName'], ['xl/_rels/workbook.xml.rels', 'Target']]) {
    const root = parseXml(await zip.file(part)!.async('string'));
    const box = kids(root)[0];
    box.c = box.c.filter((x) => !isEl(x) || !attr(x, name).endsWith('calcChain.xml'));
    zip.file(part, writeXml(root));
  }
}

// ── Осмотр шаблона ──────────────────────────────────────────────────────────

export async function scanXlsx(bytes: Buffer): Promise<TemplateScan> {
  const book = await openBook(bytes);
  const out: TemplateScan = { chips: [], broken: [] };
  const many = book.sheets.length > 1;
  for (const s of book.sheets) {
    let until = 0;
    for (const row of kids(dataOf(s), 'row')) {
      const cells = kids(row, 'c').map((c) => ({ at: attr(c, 'r'), text: cellText(c, book.strings) })).filter((c) => c.text.includes('{{'));
      if (!cells.length) continue;
      const chips = cells.flatMap((c) => chipsIn(c.text).map((chip) => ({ chip, at: c.at })));
      const reps = chips.filter((x) => x.chip.dir === 'row');
      if (reps.length > 1) out.broken.push({ src: reps[1].chip.raw, text: `Строка ${rowNo(row)}: два повтора, оставьте один` });
      if (reps[0]) until = rowNo(row) + Math.max(1, Number(reps[0].chip.opt.rows) || 1) - 1;
      for (const { chip, at } of chips) {
        if (chip.dir === 'each' || chip.dir === '/each') out.broken.push({ src: chip.raw, text: `Ячейка ${at}: в Excel повторяют строку. Поставьте в неё «Повтор строки»` });
        out.chips.push({ raw: chip.raw, where: `${many ? `${s.name}, ` : ''}${at}`, inRow: rowNo(row) <= until, inEach: false });
      }
      for (const c of cells) {
        const d = chipsIn(c.text).map((x) => x.dir);
        if (d.filter((x) => x === 'if').length !== d.filter((x) => x === '/if').length) out.broken.push({ src: c.text.slice(0, 60), text: `Ячейка ${c.at}: у условия нет начала или конца. Они стоят в одной ячейке` });
      }
    }
    for (const hf of find(s.root, 'headerFooter').flatMap((h) => kids(h))) for (const chip of chipsIn(textIn(hf))) out.chips.push({ raw: chip.raw, where: 'Колонтитул', inRow: false, inEach: false });
  }
  return out;
}
