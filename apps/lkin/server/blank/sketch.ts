/**
 * Вид первой страницы шаблона для галереи: абзацы и таблицы с их текстом.
 *
 * Не вёрстка: шрифты и картинки сюда не попадают, их покажет редактор. Нужно, чтобы
 * человек узнал бланк в списке, не открывая его. Считается один раз на содержимое.
 */
import JSZip from 'jszip';
import { CLASSES } from '../../equipment/classes.js';
import { labelOf } from '../../office/blank/lang.js';
import { keyOfInstr } from '../../office/fieldKeys.js';
import type { BlankFormat, BlankSketch, SketchBlock, SketchText } from '../../office/blank/types.js';
import { attr, find, kid, kids, parseXml, textIn, type El } from './xml.js';

const MAX_BLOCKS = 40;
const MAX_TEXT = 220;
const cache = new Map<string, BlankSketch>();

export async function sketchOf(sha: string, format: BlankFormat, read: () => Promise<Buffer>): Promise<BlankSketch> {
  const known = cache.get(sha);
  if (known) return known;
  const zip = await JSZip.loadAsync(await read());
  const made = await (format === 'excel' ? sheetSketch(zip) : docSketch(zip));
  if (cache.size > 300) cache.delete(cache.keys().next().value!);
  cache.set(sha, made);
  return made;
}
/** Корневой узел части файла: w:document, w:hdr, worksheet */
const part = async (zip: JSZip, name: string): Promise<El | null> => {
  const f = zip.file(name);
  const root = f ? parseXml(await f.async('string')) : null;
  return root && !root.n ? kids(root)[0] || null : root;
};
const NAMES = { classes: new Map<string, string>(CLASSES.map((c) => [c.id, c.title])), project: new Map() };

// ── Word ──
function line(p: El): SketchText {
  const out: SketchText = [];
  let chip = false;
  let instr = '';
  for (const r of find(p, 'w:r')) {
    const mark = attr(kid(r, 'w:fldChar') || r, 'w:fldCharType');
    if (mark === 'begin') instr = '';
    if (kid(r, 'w:instrText')) { instr += textIn(kid(r, 'w:instrText')!); continue; }
    if (mark === 'separate') chip = !!keyOfInstr(instr);
    if (mark === 'end') chip = false;
    const s = kids(r).filter((x) => x.n === 'w:t' || x.n === 'w:tab').map((x) => (x.n === 'w:tab' ? '   ' : textIn(x))).join('').slice(0, MAX_TEXT);
    if (!s) continue;
    const last = out[out.length - 1];
    const bold = !!kid(kid(r, 'w:rPr') || r, 'w:b');
    if (last && !!last.chip === chip && !!last.bold === bold && !chip) last.s += s;
    else out.push({ s, ...(chip ? { chip } : {}), ...(bold ? { bold } : {}) });
  }
  return out;
}
function blocks(root: El | null, max: number): SketchBlock[] {
  const out: SketchBlock[] = [];
  for (const x of root ? kids(root) : []) {
    if (out.length >= max) break;
    if (x.n === 'w:p') {
      const pPr = kid(x, 'w:pPr');
      const style = pPr ? attr(kid(pPr, 'w:pStyle') || x, 'w:val') : '';
      const sizes = find(x, 'w:sz').map((s) => Number(attr(s, 'w:val')) / 2).filter((n) => n > 0);
      const jc = pPr ? attr(kid(pPr, 'w:jc') || x, 'w:val') : '';
      const heading = /^(?:heading|заголовок)?\s*([1-3])$|title/i.test(style) || /heading/i.test(style);
      out.push({ t: 'p', text: line(x), size: Math.min(28, Math.max(...sizes, heading ? 16 : 11)), align: jc === 'center' ? 'center' : jc === 'right' || jc === 'end' ? 'right' : 'left' });
    } else if (x.n === 'w:tbl') {
      const rows = kids(x, 'w:tr').slice(0, 14).map((tr) => kids(tr, 'w:tc').slice(0, 12).map((tc) => kids(tc, 'w:p').slice(0, 3).flatMap(line)));
      out.push({ t: 'table', rows, widths: find(kid(x, 'w:tblGrid') || x, 'w:gridCol').slice(0, 12).map((g) => Number(attr(g, 'w:w')) || 1000) });
    } else if (x.n === 'w:sdt') out.push(...blocks(kid(x, 'w:sdtContent') || null, max - out.length));
  }
  return out;
}
async function docSketch(zip: JSZip): Promise<BlankSketch> {
  const body = kid((await part(zip, 'word/document.xml')) || { n: '', a: '', c: [] }, 'w:body') || null;
  const names = Object.keys(zip.files).sort();
  const edge = async (kind: string) => blocks(await part(zip, names.find((n) => new RegExp(`^word/${kind}\\d*\\.xml$`).test(n)) || ''), 3);
  const size = body ? find(body, 'w:pgSz').pop() : undefined;
  return { landscape: !!size && Number(attr(size, 'w:w')) > Number(attr(size, 'w:h')), header: await edge('header'), body: blocks(body, MAX_BLOCKS), footer: await edge('footer') };
}

// ── Excel: первый лист, левый верхний угол ──
async function sheetSketch(zip: JSZip): Promise<BlankSketch> {
  const sheet = await part(zip, Object.keys(zip.files).filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n)).sort((a, b) => a.length - b.length || a.localeCompare(b))[0] || '');
  const shared = await part(zip, 'xl/sharedStrings.xml');
  const strings = shared ? kids(shared, 'si').map((s) => find(s, 't').map(textIn).join('')) : [];
  const rows: SketchText[] = [];
  let cols = 1;
  for (const r of sheet ? find(sheet, 'row').slice(0, 22) : []) {
    const at = (Number(attr(r, 'r')) || rows.length + 1) - 1;
    if (at > 30) break;
    while (rows.length <= at) rows.push([]);
    for (const c of kids(r, 'c')) {
      const col = [...(/^[A-Z]+/.exec(attr(c, 'r'))?.[0] || 'A')].reduce((n, l) => n * 26 + l.charCodeAt(0) - 64, 0) - 1;
      if (col > 9) continue;
      const v = kid(c, 'v') ? textIn(kid(c, 'v')!) : find(c, 't').map(textIn).join('');
      const s = attr(c, 't') === 's' ? strings[Number(v)] || '' : v;
      cols = Math.max(cols, col + 1);
      while (rows[at].length < col) rows[at].push({ s: '' });
      // Параметр в книге — текст {{…}}: на карточке стоит его имя словами
      rows[at][col] = { s: s.replace(/\{\{([^}]*)\}\}/g, (_m, raw: string) => (/^\s*#row/.test(raw) ? '' : labelOf(raw.trim(), NAMES))).slice(0, 60), ...(/\{\{/.test(s) ? { chip: true } : {}) };
    }
  }
  const table = rows.map((r) => Array.from({ length: cols }, (_, i) => (r[i]?.s ? [r[i]] : [])));
  return { landscape: true, header: [], body: table.length ? [{ t: 'table', rows: table, widths: Array<number>(cols).fill(1) }] : [], footer: [] };
}
