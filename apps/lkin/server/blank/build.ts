/**
 * Код шаблона (office/blank/script.ts) → настоящий файл Word или Excel.
 *
 * Дальше это обычный шаблон: его правят в редакторе, как любой другой.
 */
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { docInstr } from '../../office/fieldKeys.js';
import { labelOf, writeChip } from '../../office/blank/lang.js';
import type { BlankScript, ScriptBlock, ScriptTable } from '../../office/blank/script.js';
import type { BlankWorld } from '../../office/blank/types.js';
import { esc } from './xml.js';

type World = Pick<BlankWorld, 'classes' | 'project'>;
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const list = (x: ScriptBlock[] | undefined): ScriptBlock[] => (Array.isArray(x) ? x : x ? [x] : []);

// ── Word ────────────────────────────────────────────────────────────────────

/** Поле шаблона: значок с подписью, его же ставит кнопка «Параметр» в редакторе */
export function chipField(raw: string, world: World, rPr = ''): string {
  const r = (x: string) => `<w:r>${rPr}${x}</w:r>`;
  return `${r('<w:fldChar w:fldCharType="begin"/>')}${r(`<w:instrText xml:space="preserve"> ${esc(docInstr(raw.replace(/"/g, "'")))} </w:instrText>`)}${r('<w:fldChar w:fldCharType="separate"/>')}${r(`<w:t xml:space="preserve">${esc(labelOf(raw, world))}</w:t>`)}${r('<w:fldChar w:fldCharType="end"/>')}`;
}
const BOLD = '<w:rPr><w:b/></w:rPr>';
function runs(text: string, world: World, bold = false): string {
  return String(text ?? '').split(/(\{\{[\s\S]*?\}\}|\*\*[\s\S]+?\*\*)/).map((x) => {
    if (x.startsWith('{{')) return chipField(x.slice(2, -2).trim(), world, bold ? BOLD : '');
    if (x.startsWith('**') && x.length > 4) return runs(x.slice(2, -2), world, true);
    return x.split('\n').map((line, i) => `${i ? '<w:r><w:br/></w:r>' : ''}${line ? `<w:r>${bold ? BOLD : ''}<w:t xml:space="preserve">${esc(line)}</w:t></w:r>` : ''}`).join('');
  }).join('');
}
const para = (inner: string, pPr = ''): string => `<w:p>${pPr ? `<w:pPr>${pPr}</w:pPr>` : ''}${inner}</w:p>`;
const jc = (align: string | undefined): string => (align && align !== 'left' ? `<w:jc w:val="${align === 'right' ? 'right' : 'center'}"/>` : '');
/** Указание на своей строке: начало и конец повтора или условия */
const mark = (raw: string, world: World): string => para(chipField(raw, world));

function wordTable(t: ScriptTable, total: number, world: World): string {
  const cols = Math.max(1, t.head?.length || 0, t.row?.length || 0, ...(t.rows || []).map((r) => r.length));
  const given = Array.from({ length: cols }, (_, i) => Math.max(1, Number(t.widths?.[i]) || 100 / cols));
  const sum = given.reduce((a, b) => a + b, 0);
  const w = given.map((x) => Math.round((total * x) / sum));
  const cell = (text: string, i: number, bold: boolean, shade = false, lead = '') => `<w:tc><w:tcPr><w:tcW w:w="${w[i]}" w:type="dxa"/>${shade ? '<w:shd w:val="clear" w:color="auto" w:fill="F2F2F2"/>' : ''}<w:vAlign w:val="center"/></w:tcPr>${para(lead + runs(text, world, bold), '<w:spacing w:before="40" w:after="40"/>')}</w:tc>`;
  const row = (r: string[], bold = false, head = false, lead = '') => `<w:tr><w:trPr><w:cantSplit/>${head ? '<w:tblHeader/>' : ''}</w:trPr>${w.map((_, i) => cell(String(r[i] ?? ''), i, bold, head, i ? '' : lead)).join('')}</w:tr>`;
  const line = (n: string) => `<w:${n} w:val="${t.border === false ? 'nil' : 'single'}"${t.border === false ? '' : ' w:sz="4" w:space="0" w:color="auto"'}/>`;
  return `<w:tbl><w:tblPr><w:tblW w:w="${w.reduce((a, b) => a + b, 0)}" w:type="dxa"/><w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(line).join('')}</w:tblBorders><w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="85" w:type="dxa"/><w:right w:w="85" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${w.map((x) => `<w:gridCol w:w="${x}"/>`).join('')}</w:tblGrid>${
    t.head ? row(t.head, true, true) : ''}${(t.rows || []).map((r) => row(r)).join('')}${
    t.each ? row(t.row || [], false, false, chipField(rowMark(t), world)) : ''}${t.total ? row(t.total, true) : ''}</w:tbl>`;
}
export const rowMark = (t: ScriptTable): string => writeChip(t.each || '', { where: t.where, sort: t.sort, empty: t.empty, merge: t.merge?.length ? t.merge.join(',') : undefined }, 'row');

function wordBlocks(blocks: ScriptBlock[], width: number, world: World): string {
  const out: string[] = [];
  for (const b of blocks) {
    if (typeof b === 'string') { out.push(para(runs(b, world))); continue; }
    if (b.h != null) out.push(para(runs(b.h, world), `<w:pStyle w:val="${b.size === 1 ? 'Heading1' : 'Heading2'}"/>${jc(b.align || (b.size === 1 ? 'center' : ''))}`));
    if (b.p != null) out.push(para(runs(b.p, world), jc(b.align)));
    if (b.table) out.push(wordTable(b.table, width, world), para('', '<w:spacing w:before="0" w:after="0" w:line="120" w:lineRule="exact"/>'));
    if (b.if != null) out.push(mark(`#if ${b.if}`, world), wordBlocks(list(b.then), width, world), ...(list(b.else).length ? [mark('#else', world), wordBlocks(list(b.else), width, world)] : []), mark('/if', world));
    if (b.each != null) out.push(mark(`#each ${b.each}`, world), wordBlocks(list(b.body), width, world), mark('/each', world));
    if (b.columns?.length) {
      const w = Math.floor(width / b.columns.length);
      out.push(`<w:tbl><w:tblPr><w:tblW w:w="${w * b.columns.length}" w:type="dxa"/><w:tblLayout w:type="fixed"/></w:tblPr><w:tblGrid>${b.columns.map(() => `<w:gridCol w:w="${w}"/>`).join('')}</w:tblGrid><w:tr>${b.columns.map((c) => `<w:tc><w:tcPr><w:tcW w:w="${w}" w:type="dxa"/></w:tcPr>${wordBlocks(list(c), w - 240, world)}${para('')}</w:tc>`).join('')}</w:tr></w:tbl>`, para(''));
    }
    if (b.break) out.push(para('<w:r><w:br w:type="page"/></w:r>'));
  }
  return out.join('');
}

const STYLES = `${HEAD}<w:styles ${NS}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:eastAsia="Arial" w:cs="Arial"/><w:sz w:val="20"/><w:szCs w:val="20"/><w:lang w:val="ru-RU"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="80" w:line="252" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>
<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="160" w:after="120"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:sz w:val="28"/><w:szCs w:val="28"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="160" w:after="80"/><w:outlineLvl w:val="1"/></w:pPr><w:rPr><w:b/><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Header"><w:name w:val="header"/><w:basedOn w:val="Normal"/></w:style><w:style w:type="paragraph" w:styleId="Footer"><w:name w:val="footer"/><w:basedOn w:val="Normal"/></w:style></w:styles>`;

export async function buildDocxTemplate(s: BlankScript, world: World): Promise<Buffer> {
  const wide = s.page === 'landscape';
  const width = (wide ? 16838 : 11906) - 1134 - 567;
  const parts: Array<['header' | 'footer', ScriptBlock[]]> = [['header', s.header], ['footer', s.footer]];
  const zip = new JSZip();
  const has = parts.filter(([, b]) => b.length);
  const W = 'application/vnd.openxmlformats-officedocument.wordprocessingml';
  const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  zip.file('[Content_Types].xml', `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="${W}.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="${W}.styles+xml"/>${has.map(([n]) => `<Override PartName="/word/${n}1.xml" ContentType="${W}.${n}+xml"/>`).join('')}</Types>`);
  zip.file('_rels/.rels', `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${R}/officeDocument" Target="word/document.xml"/></Relationships>`);
  zip.file('word/_rels/document.xml.rels', `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${R}/styles" Target="styles.xml"/>${has.map(([n]) => `<Relationship Id="r_${n}" Type="${R}/${n}" Target="${n}1.xml"/>`).join('')}</Relationships>`);
  zip.file('word/styles.xml', STYLES);
  for (const [n, blocks] of has) zip.file(`word/${n}1.xml`, `${HEAD}<w:${n === 'header' ? 'hdr' : 'ftr'} ${NS}>${wordBlocks(blocks, width, world)}</w:${n === 'header' ? 'hdr' : 'ftr'}>`);
  zip.file('word/document.xml', `${HEAD}<w:document ${NS}><w:body>${wordBlocks(s.body, width, world)}<w:sectPr>${has.map(([n]) => `<w:${n}Reference w:type="default" r:id="r_${n}"/>`).join('')}<w:pgSz w:w="${wide ? 16838 : 11906}" w:h="${wide ? 11906 : 16838}"${wide ? ' w:orient="landscape"' : ''}/><w:pgMar w:top="1134" w:right="567" w:bottom="1134" w:left="1134" w:header="567" w:footer="567" w:gutter="0"/></w:sectPr></w:body></w:document>`);
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

// ── Excel ───────────────────────────────────────────────────────────────────

const plain = (s: unknown): string => String(s ?? '').replace(/\*\*([\s\S]+?)\*\*/g, '$1');

export async function buildXlsxTemplate(s: BlankScript): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Лист1', { pageSetup: { paperSize: 9, orientation: s.page, fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
  const thin = { style: 'thin' as const };
  const border = { top: thin, left: thin, bottom: thin, right: thin };
  let r = 0;
  const widths: number[] = [];
  const line = (cells: string[], o: { bold?: boolean; size?: number; box?: boolean; fill?: boolean; lead?: string; cond?: string } = {}) => {
    r++;
    cells.forEach((text, i) => {
      const c = ws.getCell(r, i + 1);
      const lead = i ? '' : `${o.cond ? `{{#show ${o.cond}}}` : ''}${o.lead ? `{{${o.lead}}}` : ''}`;
      c.value = lead + plain(text) || null;
      c.font = { name: 'Arial', size: o.size || 10, bold: !!o.bold };
      c.alignment = { vertical: 'middle', wrapText: !!o.box };
      if (o.box) c.border = border;
      if (o.fill) c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF2F2F2' } };
    });
  };
  const go = (blocks: ScriptBlock[], cond: string) => {
    for (const b of blocks) {
      if (typeof b === 'string') { line([b], { cond }); continue; }
      if (b.h != null) line([b.h], { bold: true, size: b.size === 1 ? 14 : 11, cond });
      if (b.p != null) line([b.p], { cond });
      if (b.if != null) { const own = `(${b.if})`; go(list(b.then), cond ? `${cond} and ${own}` : own); go(list(b.else), `${cond ? `${cond} and ` : ''}not${own}`); }
      if (b.columns) b.columns.forEach((c) => go(list(c), cond));
      if (b.table) {
        const t = b.table;
        const cols = Math.max(t.head?.length || 0, t.row?.length || 0, ...(t.rows || []).map((x) => x.length));
        const full = (x: string[]) => Array.from({ length: cols }, (_, i) => String(x[i] ?? ''));
        const sum = (t.widths || []).reduce((a, x) => a + Number(x), 0);
        for (let i = 0; i < cols; i++) widths[i] = Math.max(widths[i] || 0, sum ? Math.max(5, Math.round((110 * Number(t.widths![i] || 10)) / sum)) : 18);
        if (t.head) line(full(t.head), { bold: true, box: true, fill: true, cond });
        for (const x of t.rows || []) line(full(x), { box: true, cond });
        if (t.each) line(full(t.row || []), { box: true, lead: rowMark(t), cond });
        if (t.total) line(full(t.total), { bold: true, box: true, cond });
        r++;
      }
    }
  };
  go(s.body, '');
  widths.forEach((w, i) => { ws.getColumn(i + 1).width = w; });
  const strip = (b: ScriptBlock[]) => b.map((x) => (typeof x === 'string' ? x : x.p ?? x.h ?? '')).filter(Boolean).map(plain).join(', ').slice(0, 240);
  if (s.header.length) ws.headerFooter.oddHeader = `&L${strip(s.header)}`;
  if (s.footer.length) ws.headerFooter.oddFooter = `&L${strip(s.footer)}`;
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export const buildTemplate = (s: BlankScript, world: World): Promise<Buffer> => (s.format === 'excel' ? buildXlsxTemplate(s) : buildDocxTemplate(s, world));
