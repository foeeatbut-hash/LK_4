/**
 * Шаблон Word → готовый документ Word.
 *
 * Шаблон — обычный .docx. Квадратик в нём — поле Word DOCPROPERTY "flux:<выражение>":
 * его понимает и сам Word, и наш редактор, оформление у него своё, как у любого
 * текста. Повторы и условия — такие же поля:
 *   - в строке таблицы `#row …` повторяет строку, `#show …` оставляет её по условию;
 *   - абзацы, где стоит только `#each … ` / `/each` или `#if …` / `#else` / `/if`,
 *     повторяют или прячут всё, что между ними: текст, таблицы, рисунки;
 *   - `#if … /if` внутри одного абзаца прячут кусок строки.
 *
 * Правится дерево XML самого файла: всё, чего программа не знает, остаётся как есть.
 * Значение в готовом документе — снова поле, `flux:@N`: выглядит обычным текстом, а
 * программа потом находит его и обновляет одно значение, не трогая остальное.
 */
import JSZip from 'jszip';
import { docInstr, keyOfInstr } from '../../office/fieldKeys.js';
import {
  listOf, readChip, test, valueOf, parse, type Chip, type Ctx, type OnEmpty,
} from '../../office/blank/lang.js';
import type { BlankValue } from '../../office/blank/types.js';
import { attr, copy, el, esc, find, isEl, kid, kids, parseXml, raw, setAttr, textIn, walk, writeXml, type El, type Node } from './xml.js';

const PART = /^word\/(document|header\d*|footer\d*|footnotes|endnotes)\.xml$/;
/** Квадратик на месте поля: своё имя элемента, в файл он не попадает */
const CHIP = 'flux:chip';
interface ChipEl extends El { chip: Chip; rPr?: El }
const isChip = (x: Node | undefined): x is ChipEl => isEl(x) && x.n === CHIP;

// ── Поля → квадратики ───────────────────────────────────────────────────────

const chipEl = (key: string, rPr?: El): ChipEl => ({ n: CHIP, a: '', c: [], chip: readChip(key), rPr });

/** Прогон, где рядом с текстом стоят знаки поля, делится: в каждом куске что-то одно */
function splitRuns(list: Node[]): Node[] {
  return list.flatMap((r): Node[] => {
    if (!isEl(r) || r.n !== 'w:r' || !kids(r).some((x) => x.n === 'w:fldChar' || x.n === 'w:instrText')) return [r];
    const rPr = kid(r, 'w:rPr');
    const body = kids(r).filter((x) => x.n !== 'w:rPr');
    return body.length < 2 ? [r] : body.map((x) => ({ n: 'w:r', a: r.a, c: rPr ? [copy(rPr), x] : [x] }));
  });
}
const fldType = (r: Node): string => { const f = isEl(r) && r.n === 'w:r' ? kid(r, 'w:fldChar') : undefined; return f ? attr(f, 'w:fldCharType') : ''; };

function chipsFromFields(list: Node[]): Node[] {
  const src = splitRuns(list);
  const out: Node[] = [];
  for (let i = 0; i < src.length; i++) {
    const x = src[i];
    if (isEl(x) && x.n === 'w:fldSimple') {
      const key = keyOfInstr(attr(x, 'w:instr'));
      if (key && key[0] !== '@') { out.push(chipEl(key, kids(x, 'w:r').map((r) => kid(r, 'w:rPr')).find(Boolean))); continue; }
    }
    if (fldType(x) !== 'begin') { out.push(x); continue; }
    let depth = 0;
    let end = i;
    let instr = '';
    let shown = false;
    let rPr: El | undefined;
    for (; end < src.length; end++) {
      const r = src[end];
      const t = fldType(r);
      if (t === 'begin') depth++;
      else if (t === 'end') { if (--depth === 0) break; } else if (t === 'separate' && depth === 1) shown = true;
      else if (isEl(r) && r.n === 'w:r') {
        if (!shown && depth === 1) instr += kids(r, 'w:instrText').map(textIn).join('');
        else if (shown) rPr ??= kid(r, 'w:rPr');
      }
    }
    const key = end < src.length ? keyOfInstr(instr) : null;
    if (!key || key[0] === '@') { out.push(x); continue; }
    out.push(chipEl(key, rPr || (isEl(x) ? kid(x, 'w:rPr') : undefined)));
    i = end;
  }
  return out;
}

const MARK = /\{\{([^{}]+)\}\}/g;
const plainRun = (x: Node): x is El => isEl(x) && x.n === 'w:r' && kids(x).every((c) => c.n === 'w:rPr' || c.n === 'w:t');
/** Набранное руками «{{it.tag}}»: Word дробит такой текст на прогоны как попало, поэтому собираем его обратно */
function chipsFromText(list: Node[]): Node[] {
  const out: Node[] = [];
  for (let i = 0; i < list.length;) {
    let j = i;
    while (j < list.length && (plainRun(list[j]) || (isEl(list[j]) && (list[j] as El).n === 'w:proofErr'))) j++;
    if (j === i) { out.push(list[i++]); continue; }
    const runs = list.slice(i, j).filter(plainRun);
    const texts = runs.map((r) => kids(r, 'w:t').map(textIn).join(''));
    const all = texts.join('');
    if (!/\{\{[^{}]+\}\}/.test(all)) { out.push(...list.slice(i, j)); i = j; continue; }
    const starts: number[] = [];
    texts.reduce((at, t, k) => { starts[k] = at; return at + t.length; }, 0);
    const styleAt = (at: number) => kid(runs[starts.reduce((best, s, k) => (s <= at && texts[k] ? k : best), 0)], 'w:rPr');
    const plain = (from: number, to: number) => runs.forEach((r, k) => {
      const a = Math.max(from, starts[k]);
      const b = Math.min(to, starts[k] + texts[k].length);
      if (a < b) out.push(run(all.slice(a, b), kid(r, 'w:rPr')));
    });
    let at = 0;
    for (const m of all.matchAll(MARK)) {
      plain(at, m.index!);
      out.push(chipEl(m[1].trim(), styleAt(m.index!)));
      at = m.index! + m[0].length;
    }
    plain(at, all.length);
    i = j;
  }
  return out;
}
const run = (text: string, rPr?: El): El => ({ n: 'w:r', a: '', c: [...(rPr ? [copy(rPr)] : []), ...textRun(text)] });
const textRun = (text: string): El[] => text.split('\n').flatMap((line, i) => [
  ...(i ? [el('w:br')] : []), ...(line || !i ? [el('w:t', 'xml:space="preserve"', [raw(esc(line))])] : []),
]);

/** Во всём дереве: поля и метки становятся квадратиками */
function toChips(e: El): void {
  if (e.c.some((x) => isEl(x) && (x.n === 'w:r' || x.n === 'w:fldSimple'))) e.c = chipsFromText(chipsFromFields(e.c));
  for (const x of e.c) if (isEl(x) && x.n !== CHIP) toChips(x);
}

// ── Строение ────────────────────────────────────────────────────────────────

const inlineChips = (e: El): ChipEl[] => {
  const out: ChipEl[] = [];
  for (const x of e.c) if (isChip(x)) out.push(x); else if (isEl(x) && x.n !== 'w:p' && x.n !== 'w:tbl' && x.n !== 'w:txbxContent') out.push(...inlineChips(x));
  return out;
};
const NOTHING = new Set(['w:pPr', 'w:proofErr', 'w:bookmarkStart', 'w:bookmarkEnd', 'w:lastRenderedPageBreak', 'w:rPr']);
/** Есть ли в абзаце что-то кроме квадратиков и пробелов */
const hasBody = (e: El): boolean => e.c.some((x) => (isEl(x)
  ? x.n === 'w:t' ? textIn(x).trim() !== '' : x.n !== CHIP && !NOTHING.has(x.n) && (['w:r', 'w:hyperlink', 'w:ins', 'w:smartTag'].includes(x.n) ? hasBody(x) : true)
  : false));
/** Абзац-указание: в нём один квадратик повтора или условия и больше ничего */
function markOf(x: Node): Chip | null {
  if (!isEl(x) || x.n !== 'w:p') return null;
  const chips = inlineChips(x);
  return chips.length === 1 && ['each', '/each', 'if', 'else', '/if'].includes(chips[0].chip.dir) && !hasBody(x) ? chips[0].chip : null;
}
const OPEN = new Set(['each', 'if']);
interface Block { at: number; end: number; other: number; chip: Chip }
/** Пара открывающего указания; -1 — её нет */
function closing(list: Node[], from: number, mark: (x: Node) => Chip | null): Block | null {
  const open = mark(list[from])!;
  let depth = 0;
  let other = -1;
  for (let i = from + 1; i < list.length; i++) {
    const m = mark(list[i]);
    if (!m) continue;
    if (OPEN.has(m.dir)) depth++;
    else if (m.dir === 'else') { if (!depth) other = i; } else if (depth) depth--;
    else return m.dir === `/${open.dir}` ? { at: from, end: i, other, chip: open } : null;
  }
  return null;
}

// ── Заполнение ──────────────────────────────────────────────────────────────

export interface FillOptions { onEmpty: OnEmpty }
export interface FillResult { bytes: Buffer; values: BlankValue[] }

class Filler {
  values: BlankValue[] = [];
  private used = false;
  constructor(private opt: FillOptions) {}

  private value(chip: ChipEl, c: Ctx): Node[] {
    const { ast } = parse(chip.chip.expr);
    // Номер страницы знает только Word: ставим его собственное поле
    if (ast?.t === 'path' && ast.v[0].w === 'doc' && (ast.v[1]?.w === 'page' || ast.v[1]?.w === 'pages')) return field(ast.v[1].w === 'page' ? 'PAGE' : 'NUMPAGES', '1', chip.rPr);
    const { text } = valueOf(chip.chip, c, this.opt.onEmpty);
    if (!text) return [];
    this.used = true;
    const n = this.values.length + 1;
    this.values.push({ n, x: chip.chip.raw, v: text, ...(c.it ? { it: c.it.key } : {}), ...(c.row ? { row: c.row.key } : {}), ...(c.n ? { i: c.n } : {}) });
    return field(docInstr(`@${n}`), text, chip.rPr);
  }

  /** Прогоны абзаца: значения и условия внутри строки */
  private inline(list: Node[], c: Ctx): Node[] {
    const mark = (x: Node) => (isChip(x) && ['if', 'else', '/if'].includes(x.chip.dir) ? x.chip : null);
    const out: Node[] = [];
    for (let i = 0; i < list.length; i++) {
      const x = list[i];
      if (isChip(x)) {
        if (x.chip.dir === 'if') {
          const b = closing(list, i, mark);
          if (b) {
            const mid = b.other < 0 ? b.end : b.other;
            out.push(...this.inline(test(b.chip.expr, c) ? list.slice(i + 1, mid) : b.other < 0 ? [] : list.slice(mid + 1, b.end), c));
            i = b.end;
          }
          continue;
        }
        if (!x.chip.dir) out.push(...this.value(x, c));
        continue;
      }
      if (isEl(x)) this.into(x, c);
      out.push(x);
    }
    return out;
  }

  private into(e: El, c: Ctx): void {
    if (e.n === 'w:pPr' || e.n === 'w:rPr') return;
    if (e.n === 'w:tbl') { this.table(e, c); return; }
    if (e.c.some((x) => isEl(x) && (x.n === 'w:p' || x.n === 'w:tbl'))) { e.c = this.blocks(e.c, c); return; }
    if (e.c.some(isChip)) { e.c = this.inline(e.c, c); return; }
    for (const x of e.c) if (isEl(x)) this.into(x, c);
  }

  /** Абзацы и таблицы: тело, ячейка, колонтитул, надпись */
  private blocks(list: Node[], c: Ctx): Node[] {
    const out: Node[] = [];
    for (let i = 0; i < list.length; i++) {
      const x = list[i];
      const m = markOf(x);
      const b = m && OPEN.has(m.dir) ? closing(list, i, markOf) : null;
      if (m && !b) { out.push(...keepSection(x as El)); continue; }
      if (b) {
        out.push(...keepSection(x as El));
        const mid = b.other < 0 ? b.end : b.other;
        const yes = list.slice(i + 1, mid);
        const no = b.other < 0 ? [] : list.slice(mid + 1, b.end);
        if (b.chip.dir === 'if') {
          const on = test(b.chip.expr, c);
          out.push(...this.blocks(on ? yes : no, c));
          // Разрыв раздела хранит ориентацию листа и колонтитулы: он остаётся, даже если его кусок спрятан
          (on ? no : yes).forEach((y) => { if (isEl(y)) out.push(...keepSection(y)); });
        } else {
          const rows = listOf(b.chip, c, 'it');
          rows.forEach((it, k) => out.push(...this.blocks(k ? yes.map(fresh) : yes.map(copy), { ...c, it, n: k + 1 })));
          if (!rows.length) {
            if (b.chip.opt.empty) out.push(paragraph(b.chip.opt.empty));
            yes.forEach((y) => { if (isEl(y)) out.push(...keepSection(y)); });
          }
        }
        out.push(...keepSection(list[b.end] as El));
        i = b.end;
        continue;
      }
      if (!isEl(x)) { out.push(x); continue; }
      if (x.n === 'w:p') {
        const had = inlineChips(x);
        this.into(x, c);
        // Абзац был нужен только ради условия, а условие не выполнилось
        if (had.some((h) => h.chip.dir) && !hasBody(x)) { out.push(...keepSection(x)); continue; }
        out.push(x);
        continue;
      }
      if (x.n === 'w:tbl') { this.table(x, c); if (kids(x, 'w:tr').length) out.push(x); continue; }
      this.into(x, c);
      out.push(x);
    }
    return out;
  }

  private table(tbl: El, c: Ctx): void {
    const out: Node[] = [];
    const rows = tbl.c;
    for (let i = 0; i < rows.length; i++) {
      const tr = rows[i];
      if (!isEl(tr) || tr.n !== 'w:tr') { if (isEl(tr)) this.into(tr, c); out.push(tr); continue; }
      const chips = rowChips(tr);
      const show = chips.find((x) => x.chip.dir === 'show');
      const rep = chips.find((x) => x.chip.dir === 'row');
      if (!rep) {
        if (show && !test(show.chip.expr, c)) continue;
        this.into(tr, c);
        out.push(settled(tr));
        continue;
      }
      // Одна позиция может занимать несколько строк подряд: rows=2
      const size = Math.min(20, Math.max(1, Number(rep.chip.opt.rows) || 1));
      const group: El[] = [tr];
      while (group.length < size && i + 1 < rows.length) { const next = rows[i + 1]; if (isEl(next) && next.n === 'w:tr') group.push(next); else if (isEl(next)) break; i++; }
      const made: El[] = [];
      const list = listOf(rep.chip, c, 'row').filter((row) => !show || test(show.chip.expr, { ...c, row }));
      list.forEach((row, k) => {
        for (const g of group) { const one = fresh(g); this.into(one, { ...c, row, n: k + 1 }); made.push(settled(one)); }
      });
      if (!list.length && rep.chip.opt.empty) made.push(emptyRow(tr, rep.chip.opt.empty));
      if (rep.chip.opt.merge && size === 1) mergeSame(made, rep.chip.opt.merge);
      out.push(...made);
    }
    tbl.c = out;
  }

  document(root: El, c: Ctx): boolean {
    this.used = false;
    this.into(root, c);
    return this.used;
  }
}

/** Квадратики строки; то, что в таблице внутри ячейки, к самой строке не относится */
function rowChips(tr: El): ChipEl[] {
  const out: ChipEl[] = [];
  const go = (e: El) => { for (const x of e.c) if (isChip(x)) out.push(x); else if (isEl(x) && x.n !== 'w:tbl') go(x); };
  go(tr);
  return out;
}

/** Поле Word со значением */
function field(instr: string, text: string, rPr?: El): El[] {
  const part = (c: El[]): El => ({ n: 'w:r', a: '', c: [...(rPr ? [copy(rPr)] : []), ...c] });
  const char = (t: string) => part([el('w:fldChar', `w:fldCharType="${t}"`)]);
  return [char('begin'), part([el('w:instrText', 'xml:space="preserve"', [raw(esc(` ${instr} `))])]), char('separate'), part(textRun(text)), char('end')];
}
const paragraph = (text: string): El => el('w:p', '', [run(text)]);
/** От убранного абзаца остаётся разрыв раздела, если он в нём был */
function keepSection(p: El): El[] {
  const pPr = p.n === 'w:p' ? kid(p, 'w:pPr') : undefined;
  return pPr && kid(pPr, 'w:sectPr') ? [{ n: 'w:p', a: p.a, c: [pPr] }] : [];
}
/** В ячейке обязан быть абзац, и последним: без него Word считает файл испорченным */
function settled(tr: El): El {
  const cells = (e: El): El[] => kids(e).flatMap((x) => (x.n === 'w:tc' ? [x] : x.n === 'w:sdt' || x.n === 'w:sdtContent' ? cells(x) : []));
  for (const tc of cells(tr)) if (kids(tc).at(-1)?.n !== 'w:p') tc.c.push(el('w:p'));
  return tr;
}
function emptyRow(tr: El, text: string): El {
  const one = copy(tr);
  const cells = kids(one, 'w:tc');
  const span = cells.reduce((s, tc) => { const p = kid(tc, 'w:tcPr'); const g = p && kid(p, 'w:gridSpan'); return s + (g ? Number(attr(g, 'w:val')) || 1 : 1); }, 0);
  const first = cells[0];
  if (!first) return one;
  const p = kids(first, 'w:p')[0] || el('w:p');
  const rPr = rowChips(first)[0]?.rPr;
  first.c = [el('w:tcPr', '', [el('w:gridSpan', `w:val="${span}"`), ...kids(kid(first, 'w:tcPr') || el('x')).filter((x) => !['w:gridSpan', 'w:tcW', 'w:vMerge'].includes(x.n))]),
    { n: 'w:p', a: '', c: [...kids(p, 'w:pPr').map(copy), run(text, rPr)] }];
  one.c = one.c.filter((x) => !isEl(x) || x.n !== 'w:tc' || x === first);
  return one;
}
/** Одинаковые соседние значения в столбцах (номера с единицы) — одной ячейкой */
function mergeSame(rows: El[], cols: string): void {
  for (const n of cols.split(',').map((x) => Number(x.trim()) - 1).filter((x) => x >= 0)) {
    let prev = '';
    let start: El | null = null;
    for (const tr of rows) {
      const tc = kids(tr, 'w:tc')[n];
      if (!tc) { start = null; continue; }
      const text = find(tc, 'w:t').map(textIn).join('').trim();
      const merge = (v: string) => (cell: El) => {
        let pr = kid(cell, 'w:tcPr');
        if (!pr) { pr = el('w:tcPr'); cell.c.unshift(pr); }
        if (kid(pr, 'w:vMerge')) return;
        // Порядок внутри tcPr задан схемой: vMerge — после ширины и gridSpan
        const at = pr.c.reduce((last, x, i) => (isEl(x) && ['w:cnfStyle', 'w:tcW', 'w:gridSpan', 'w:hMerge'].includes(x.n) ? i + 1 : last), 0);
        pr.c.splice(at, 0, el('w:vMerge', v));
      };
      if (start && text && text === prev) {
        merge('w:val="restart"')(start);
        merge('w:val="continue"')(tc);
        tc.c = [kid(tc, 'w:tcPr')!, el('w:p', '', kids(kids(tc, 'w:p')[0] || el('x'), 'w:pPr').map(copy))];
      } else { start = tc; prev = text; }
    }
  }
}

/** Копия куска для следующей позиции: одинаковых закладок и номеров в документе быть не должно */
function fresh<T extends Node>(x: T): T {
  const y = copy(x);
  if (!isEl(y)) return y;
  const clean = (e: El) => {
    setAttr(e, 'w14:paraId', null);
    setAttr(e, 'w14:textId', null);
    e.c = e.c.filter((k) => !isEl(k) || !['w:bookmarkStart', 'w:bookmarkEnd', 'w:commentRangeStart', 'w:commentRangeEnd', 'w:commentReference'].includes(k.n));
    if (e.n === 'w:sdtPr') e.c = e.c.filter((k) => !isEl(k) || k.n !== 'w:id');
    e.c.forEach((k) => { if (isEl(k)) clean(k); });
  };
  clean(y);
  return y;
}

/** Номера рисунков в документе должны быть разными */
function renumberDrawings(roots: El[]): void {
  let n = 0;
  for (const r of roots) for (const x of walk(r)) if (x.n === 'wp:docPr') setAttr(x, 'id', String(++n));
}

// ── Части файла ─────────────────────────────────────────────────────────────

const CUSTOM = 'docProps/custom.xml';
const CUSTOM_CT = 'application/vnd.openxmlformats-officedocument.custom-properties+xml';
const CUSTOM_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/custom-properties';
const FMTID = '{D5CDD505-2E9C-101B-9397-08002B2CF9AE}';

/**
 * Значения ещё раз — свойствами файла под теми же именами. Поле DOCPROPERTY без
 * свойства в настоящем Word по F9 превратилось бы в «Ошибка! Неизвестное имя свойства».
 */
async function writeProps(zip: JSZip, props: Array<[string, string]>, drop: RegExp): Promise<void> {
  const known = zip.file(CUSTOM);
  const root = parseXml(known ? await known.async('string')
    : '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/custom-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"/>');
  const box = kids(root)[0];
  box.c = box.c.filter((x) => !isEl(x) || !drop.test(attr(x, 'name')));
  let pid = Math.max(1, ...kids(box).map((x) => Number(attr(x, 'pid')) || 1));
  for (const [name, v] of props) box.c.push(el('property', `fmtid="${FMTID}" pid="${++pid}" name="${esc(name)}"`, [el('vt:lpwstr', '', [raw(esc(v))])]));
  zip.file(CUSTOM, writeXml(root));
  if (known) return;
  const ct = parseXml(await zip.file('[Content_Types].xml')!.async('string'));
  if (!find(ct, 'Override').some((x) => attr(x, 'PartName') === `/${CUSTOM}`)) { kids(ct)[0].c.push(el('Override', `PartName="/${CUSTOM}" ContentType="${CUSTOM_CT}"`)); zip.file('[Content_Types].xml', writeXml(ct)); }
  const relFile = zip.file('_rels/.rels');
  if (!relFile) return;
  const rels = parseXml(await relFile.async('string'));
  if (!find(rels, 'Relationship').some((x) => attr(x, 'Type') === CUSTOM_REL)) { kids(rels)[0].c.push(el('Relationship', `Id="rIdFluxProps" Type="${CUSTOM_REL}" Target="${CUSTOM}"`)); zip.file('_rels/.rels', writeXml(rels)); }
}

/** Свойства файла догоняют значения, которые обновили в тексте */
export async function refreshProps(bytes: Buffer, values: BlankValue[]): Promise<Buffer> {
  const zip = await JSZip.loadAsync(bytes);
  await writeProps(zip, values.map((v) => [`flux:@${v.n}`, v.v]), /^flux:@/);
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

const partsOf = (zip: JSZip): string[] => Object.keys(zip.files).filter((n) => PART.test(n)).sort((a, b) => Number(b.includes('document')) - Number(a.includes('document')) || a.localeCompare(b));

export async function fillDocx(bytes: Buffer, ctx: Ctx, opt: FillOptions): Promise<FillResult> {
  const zip = await JSZip.loadAsync(bytes);
  const filler = new Filler(opt);
  const roots: Array<[string, El]> = [];
  for (const name of partsOf(zip)) {
    const root = parseXml(await zip.file(name)!.async('string'));
    toChips(root);
    filler.document(root, ctx);
    // Тело без единого абзаца Word не откроет
    const body = kids(kids(root)[0], 'w:body')[0];
    if (body && !kids(body).some((x) => x.n === 'w:p')) body.c.splice(Math.max(0, body.c.findIndex((x) => isEl(x) && x.n === 'w:sectPr')), 0, el('w:p'));
    const box = kids(root)[0];
    if (/header|footer/.test(name) && !kids(box).some((x) => x.n === 'w:p')) box.c.push(el('w:p'));
    roots.push([name, root]);
  }
  renumberDrawings(roots.map(([, r]) => r));
  for (const [name, root] of roots) zip.file(name, writeXml(root));
  await writeProps(zip, filler.values.map((v) => [`flux:@${v.n}`, v.v]), /^flux:/);
  return { bytes: await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }), values: filler.values };
}

// ── Осмотр шаблона ──────────────────────────────────────────────────────────

export interface FoundChip { raw: string; where: string; inRow: boolean; inEach: boolean }
export interface TemplateScan { chips: FoundChip[]; broken: Array<{ src: string; text: string }> }
const placeName = (part: string): string => (/header/.test(part) ? 'Верхний колонтитул' : /footer/.test(part) ? 'Нижний колонтитул' : /notes/.test(part) ? 'Сноска' : '');

export async function scanDocx(bytes: Buffer): Promise<TemplateScan> {
  const zip = await JSZip.loadAsync(bytes);
  const chips: FoundChip[] = [];
  const broken: TemplateScan['broken'] = [];
  for (const name of partsOf(zip)) {
    const root = parseXml(await zip.file(name)!.async('string'));
    toChips(root);
    const at = placeName(name);
    const bad = (chip: Chip, text: string) => broken.push({ src: chip.raw, text });
    const go = (e: El, p: { inRow: boolean; inEach: boolean; cell: boolean }): void => {
      if (e.n === 'w:tr') {
        const own = rowChips(e);
        const reps = own.filter((x) => x.chip.dir === 'row');
        if (reps.length > 1) bad(reps[1].chip, 'В одной строке таблицы два повтора: оставьте один');
        p = { ...p, inRow: p.inRow || reps.length > 0, cell: true };
      }
      const list = e.c;
      const blockEnds: number[] = [];
      const inlineMark = (x: Node) => (isChip(x) && ['if', 'else', '/if'].includes(x.chip.dir) ? x.chip : null);
      const hasInline = list.some(isChip);
      const alone = e.n === 'w:p' ? markOf(e) : null;
      let open = 0;
      list.forEach((x, i) => {
        while (blockEnds.length && blockEnds[blockEnds.length - 1] === i) { blockEnds.pop(); open--; }
        if (isChip(x)) {
          const d = x.chip.dir;
          chips.push({ raw: x.chip.raw, where: at, inRow: p.inRow, inEach: p.inEach || open > 0 });
          if (alone) return;
          if ((d === 'row' || d === 'show') && !p.cell) bad(x.chip, d === 'row' ? 'Повтор строки стоит не в таблице' : 'Условие строки стоит не в таблице');
          if (d === 'if' && !closing(list, i, inlineMark)) bad(x.chip, 'У условия нет конца в этом же абзаце. Начало и конец ставят либо в одной строке, либо каждый на своей');
          if (d === '/if' && !startsBefore(list, i, inlineMark)) bad(x.chip, 'Конец условия без начала');
          if (d === 'each' || d === '/each') bad(x.chip, 'Начало и конец повтора ставят на отдельной строке, без другого текста');
          return;
        }
        if (!isEl(x)) return;
        const m = hasInline ? null : markOf(x);
        if (m) {
          if (OPEN.has(m.dir)) { const b = closing(list, i, markOf); if (!b) bad(m, m.dir === 'each' ? 'У повтора нет конца' : 'У условия нет конца'); else if (m.dir === 'each') { open++; blockEnds.push(b.end); } }
          else if (!startsBefore(list, i, markOf)) bad(m, m.dir === '/each' ? 'Конец повтора без начала' : 'Конец условия без начала');
        }
        go(x, { ...p, inEach: p.inEach || open > 0 });
      });
    };
    go(root, { inRow: false, inEach: false, cell: false });
  }
  return { chips, broken };
}
function startsBefore(list: Node[], at: number, mark: (x: Node) => Chip | null): boolean {
  for (let i = at - 1; i >= 0; i--) { const m = mark(list[i]); if (m && OPEN.has(m.dir)) { const b = closing(list, i, mark); if (b && (b.end === at || b.other === at)) return true; } }
  return false;
}

