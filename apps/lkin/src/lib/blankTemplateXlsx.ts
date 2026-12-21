/**
 * Бланки Конструктора на шаблоне Excel (решение владельца 20.12.2026, план кода п. 9).
 *
 * Раньше книга бланка собиралась только генератором (catalog/blank/render.ts):
 * описание бланка + данные → сетка → Excel. Теперь из описания строится
 * шаблон Excel — обычная книга, где в ячейках стоят поля в фигурных скобках
 * (`{doc.orderNo}`, `{item.tags|join: }`), строка таблицы — образец, который
 * повторяется на каждую позицию, а служебный скрытый лист `_flux` хранит, что
 * повторять, что показывать по условию и как оформлять. Бланк заполняется из
 * шаблона: текст ячеек берётся из самой книги (поправили подпись в Excel —
 * поправилась и в бланке), поля подставляются тем же разбором выражений, что
 * у генератора. Поэтому состав данных у шаблона и генератора один и тот же —
 * это проверяет scripts/test-builder-blank-template.ts.
 *
 * Старый генератор остаётся включаемым (переключатель в окне выпуска), пока
 * шаблон не проверен на настоящих бланках.
 */
import type { BlankLang, BlankTemplate, Block, CellStyle, GridCell, SheetGrid, SheetRepeat, TableSource } from '../../catalog/blank/model';
import { evalExpr, textIn, type Scope } from '../../catalog/blank/expr';
import { fitSpans, renderBlank } from '../../catalog/blank/render';
import type { BlankData, GroupData } from '../../catalog/blank/data';
import { gridsToXlsx } from './blankXlsx';

export const META_SHEET = '_flux';
const CHUNK = 30000; // предел текста в ячейке Excel — 32 767 знаков

interface TplCell { c: number; s: CellStyle; cs?: number; rs?: number; options?: string[]; block?: string; dash?: boolean; text: string; /** значение-выражение (а не подпись): не приводится к тексту */ value?: boolean }
interface TplRow { r: number; kind: 'static' | 'repeat' | 'empty'; source?: TableSource; visibleIf?: string; breakBefore?: boolean; block: string; minHeight?: number; cells: TplCell[] }
interface TplImage { r: number; c: number; cs: number; rs: number; src: string; visibleIf?: string }
interface TplSheet { id: string; xlsxName: string; name: string; repeat: SheetRepeat; printTitleRows?: number; rows: TplRow[]; images: TplImage[] }
export interface BlankTemplateMeta { version: 1; lang: BlankLang; columns: number[]; style: BlankTemplate['style']; page: BlankTemplate['page']; sheets: TplSheet[] }

// ── Описание бланка → шаблон ─────────────────────────────────────────────

/** Шаблон из описания бланка: строки с полями вместо значений и служебные отметки строк. */
export function templateOf(t: BlankTemplate, lang: BlankLang): BlankTemplateMeta {
  const cols = t.columns.length;
  const sheets = t.sheets.map((sheet, index): TplSheet => {
    const rows: TplRow[] = [];
    let r = 1;
    const row = (b: Block, kind: TplRow['kind'] = 'static', extra: Partial<TplRow> = {}): TplRow => {
      const made: TplRow = { r, kind, block: b.id, cells: [], ...(b.visibleIf ? { visibleIf: b.visibleIf } : {}), ...extra };
      rows.push(made);
      return made;
    };
    const cell = (at: TplRow, c: number, span: number, text: string, s: CellStyle, more: Partial<TplCell> = {}) => {
      const cs = Math.max(1, Math.min(span, cols - c + 1));
      at.cells.push({ c, s, text, ...(cs > 1 ? { cs } : {}), ...more });
    };
    const images: TplImage[] = [];
    for (const b of sheet.blocks) {
      const first = rows.length;
      const title = () => { if (b.title) { cell(row(b), 1, cols, textIn(b.title, lang), 'section', { block: b.id }); r++; } };
      switch (b.type) {
        case 'title': {
          const logoCols = b.logo ? 2 : 0; const logoRightCols = b.logoRight ? 2 : 0;
          const n = Math.max(1, b.height || 1);
          const min = n > 1 ? 20 : 30;
          if (b.logo && t.assets?.[b.logo]) images.push({ r, c: 1, cs: logoCols, rs: n, src: t.assets[b.logo], ...(b.visibleIf ? { visibleIf: b.visibleIf } : {}) });
          if (b.logoRight && t.assets?.[b.logoRight]) images.push({ r, c: cols - logoRightCols + 1, cs: logoRightCols, rs: n, src: t.assets[b.logoRight], ...(b.visibleIf ? { visibleIf: b.visibleIf } : {}) });
          const at = row(b, 'static', { minHeight: min });
          if (logoCols) cell(at, 1, logoCols, '', 'plain', { block: b.id, ...(n > 1 ? { rs: n } : {}) });
          cell(at, 1 + logoCols, cols - logoCols - logoRightCols, textIn(b.text, lang), 'title', { block: b.id, ...(n > 1 ? { rs: n } : {}) });
          if (logoRightCols) cell(at, cols - logoRightCols + 1, logoRightCols, '', 'plain', { block: b.id, ...(n > 1 ? { rs: n } : {}) });
          r++;
          for (let i = 1; i < n; i++) { row(b, 'static', { minHeight: min }); r++; }
          break;
        }
        case 'fields':
        case 'signatures': {
          title();
          const ls = b.type === 'fields' ? Math.max(1, b.labelSpan) : 2;
          const vs = b.type === 'fields' ? Math.max(1, b.valueSpan) : 2;
          const per = Math.max(1, Math.floor(cols / (ls + vs)));
          const pairs = b.type === 'fields' ? b.pairs : b.rows;
          let at: TplRow | null = null;
          pairs.forEach((p, i) => {
            const slot = i % per;
            if (!at) at = row(b);
            const c = 1 + slot * (ls + vs);
            const last = slot === per - 1 || i === pairs.length - 1;
            cell(at, c, ls, textIn(p.label, lang), 'label', { block: b.id });
            cell(at, c + ls, last ? cols - c - ls + 1 : vs, p.value, b.type === 'signatures' ? 'sign' : 'value', { block: b.id, value: true });
            if (last) { r++; at = null; }
          });
          break;
        }
        case 'table': {
          title();
          const spans = fitSpans(b.columns.map((c) => c.span), cols);
          const head = row(b);
          let c = 1;
          b.columns.forEach((col, i) => { cell(head, c, spans[i], textIn(col.title, lang), 'head', { block: b.id }); c += spans[i]; });
          r++;
          // Образец строки таблицы: повторяется на каждую строку источника
          const body = row(b, 'repeat', { source: b.source });
          c = 1;
          b.columns.forEach((col, i) => { cell(body, c, spans[i], col.value, col.align === 'left' ? 'cell' : 'cellC', { block: b.id, value: true, ...(col.options?.length ? { options: col.options } : {}) }); c += spans[i]; });
          r++;
          // Строка «пусто»: только когда в источнике нет ни одной строки
          const empty = row(b, 'empty', { source: b.source });
          cell(empty, 1, cols, b.emptyText || '—', 'note', { block: b.id });
          r++;
          break;
        }
        case 'specs': {
          title();
          const ls = Math.max(1, b.labelSpan); const us = Math.max(0, b.unitSpan); const vs = Math.max(1, cols - ls - us);
          for (const s of b.rows) {
            const at = row(b);
            cell(at, 1, ls, textIn(s.label, lang), 'label', { block: b.id });
            cell(at, 1 + ls, vs, s.value, 'value', { block: b.id, value: true, dash: true, ...(s.options?.length ? { options: s.options } : {}) });
            if (us) cell(at, 1 + ls + vs, us, textIn(s.unit, lang), 'unit', { block: b.id });
            r++;
          }
          break;
        }
        case 'text': {
          title();
          cell(row(b), 1, cols, textIn(b.text, lang), b.tone === 'bold' ? 'bold' : b.tone === 'note' ? 'note' : 'plain', { block: b.id });
          r++;
          break;
        }
        case 'spacer': {
          for (let i = 0; i < Math.max(1, b.rows || 1); i++) { row(b); r++; }
          break;
        }
      }
      if (b.breakBefore && rows[first]) rows[first].breakBefore = true;
    }
    return { id: sheet.id, xlsxName: `Шаблон ${index + 1}`, name: sheet.name, repeat: sheet.repeat, ...(sheet.printTitleRows ? { printTitleRows: sheet.printTitleRows } : {}), rows, images };
  });
  return { version: 1, lang, columns: t.columns, style: t.style, page: t.page, sheets };
}

/** Книга-шаблон: листы с полями (оформлены, как бланк) и скрытый служебный лист. */
export async function blankTemplateXlsx(t: BlankTemplate, lang: BlankLang): Promise<Uint8Array> {
  const meta = templateOf(t, lang);
  const grids: SheetGrid[] = meta.sheets.map((s) => ({
    name: s.xlsxName, columns: meta.columns, rowCount: s.rows.length, rowHeights: {}, breaks: [], images: [], page: meta.page, style: meta.style,
    footer: { left: meta.page.footer.left || '', center: meta.page.footer.center || '', right: meta.page.footer.right || '' },
    header: { left: meta.page.header?.left || '', center: meta.page.header?.center || '', right: meta.page.header?.right || '' },
    cells: s.rows.flatMap((row) => row.cells.map((c) => ({ r: row.r, c: c.c, v: c.text, s: c.s, ...(c.cs ? { cs: c.cs } : {}), ...(c.rs ? { rs: c.rs } : {}) }))),
  }));
  const mod: any = await import('exceljs');
  const ExcelJS = mod.default || mod;
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await gridsToXlsx(grids));
  const ws = wb.addWorksheet(META_SHEET, { state: 'veryHidden' });
  // Тексты ячеек живут в самих листах шаблона, в служебном листе — только разметка
  const json = JSON.stringify({ ...meta, sheets: meta.sheets.map((s) => ({ ...s, rows: s.rows.map((r) => ({ ...r, cells: r.cells.map(({ text: _t, ...c }) => c) })) })) });
  for (let i = 0; i * CHUNK < json.length; i++) ws.getCell(i + 1, 1).value = json.slice(i * CHUNK, (i + 1) * CHUNK);
  return new Uint8Array(await wb.xlsx.writeBuffer() as ArrayBuffer);
}

// ── Шаблон + данные → бланк ──────────────────────────────────────────────

const cellText = (v: any): string => {
  if (v === null || v === undefined) return '';
  if (typeof v === 'object' && Array.isArray(v.richText)) return v.richText.map((p: any) => p.text).join('');
  if (typeof v === 'object' && 'text' in v) return String(v.text);
  return String(v);
};

/** Читает шаблон: разметку из служебного листа, тексты ячеек — из листов шаблона. */
export async function readBlankTemplate(bytes: Uint8Array): Promise<BlankTemplateMeta> {
  const mod: any = await import('exceljs');
  const ExcelJS = mod.default || mod;
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(bytes);
  const ws = wb.getWorksheet(META_SHEET);
  if (!ws) throw new Error('Это не шаблон бланка Flux: нет служебного листа');
  let json = '';
  for (let i = 1; ; i++) { const v = ws.getCell(i, 1).value; if (v === null || v === undefined || v === '') break; json += cellText(v); }
  const meta = JSON.parse(json) as BlankTemplateMeta;
  if (meta.version !== 1) throw new Error('Версия шаблона бланка не поддерживается');
  for (const s of meta.sheets) {
    const sheet = wb.getWorksheet(s.xlsxName);
    if (!sheet) throw new Error(`В шаблоне нет листа «${s.xlsxName}»`);
    for (const row of s.rows) for (const c of row.cells) c.text = cellText(sheet.getCell(row.r, c.c).value);
  }
  return meta;
}

/** Та же оценка высоты строки, что у генератора: по длине текста и ширине колонок. */
function fitHeight(heights: Record<number, number>, widths: number[], r: number, c: number, cs: number, text: string, s: CellStyle): void {
  let width = 0;
  for (let i = c; i < c + cs && i <= widths.length; i++) width += widths[i - 1] || 10;
  const perLine = Math.max(6, Math.floor(width * 1.1));
  const lines = text.split('\n').reduce((n, part) => n + Math.max(1, Math.ceil(part.length / perLine)), 0);
  heights[r] = Math.max(heights[r] || 0, Math.max(s === 'title' ? 26 : 15, lines * 14.5));
}

const shown = (v: string | number) => !(v === '' || v === 0 || v === 'нет' || v === 'no' || v === 'false');
const protect = (e?: string) => String(e ?? '').replace(/\{pages\}/g, '\u0001N').replace(/\{page\}/g, '\u0001P');
const restore = (s: string | number) => String(s).replace(/\u0001N/g, '{pages}').replace(/\u0001P/g, '{page}');

function rowsOf(source: TableSource | undefined, scopes: Scope[], group?: GroupData): Scope[] {
  const root = scopes[scopes.length - 1] as any;
  switch (source) {
    case 'items': return group?.items || [];
    case 'actuators': return group?.actuators || [];
    case 'heating': return group?.heating || [];
    case 'revisions': return root.revisions || [];
    case 'families': return root.families || [];
    default: return [];
  }
}

function fillSheet(meta: BlankTemplateMeta, s: TplSheet, scopes: Scope[], lang: BlankLang, group?: GroupData): SheetGrid {
  const cells: GridCell[] = []; const heights: Record<number, number> = {}; const breaks: number[] = [];
  const images = [];
  let r = 1;
  const rowAt = new Map<number, number>(); // строка шаблона → строка бланка (для картинок)
  const visibleBlock = new Map<string, boolean>();
  const visible = (row: TplRow) => {
    if (!row.visibleIf) return true;
    const key = `${row.block}`;
    if (!visibleBlock.has(key)) visibleBlock.set(key, shown(evalExpr(row.visibleIf, scopes, lang)));
    return visibleBlock.get(key)!;
  };
  const counts = new Map<string, number>();
  const put = (row: TplRow, rowScopes: Scope[]) => {
    for (const c of row.cells) {
      const raw = c.value ? evalExpr(c.text, rowScopes, lang) : String(evalExpr(c.text, rowScopes, lang));
      const v = c.dash && raw === '' ? '-' : raw;
      cells.push({ r, c: c.c, v, s: c.s, ...(c.cs ? { cs: c.cs } : {}), ...(c.rs ? { rs: c.rs } : {}), ...(c.block ? { block: c.block } : {}), ...(c.options?.length ? { options: c.options } : {}) });
      fitHeight(heights, meta.columns, r, c.c, c.cs || 1, String(v ?? ''), c.s);
    }
    if (row.minHeight) heights[r] = Math.max(heights[r] || 0, row.minHeight);
  };
  for (const row of s.rows) {
    if (!visible(row)) continue;
    if (row.breakBefore && r > 1) breaks.push(r - 1);
    rowAt.set(row.r, r);
    if (row.kind === 'static') { put(row, scopes); r++; continue; }
    const key = `${row.block}:${row.source}`;
    if (!counts.has(key)) counts.set(key, rowsOf(row.source, scopes, group).length);
    const n = counts.get(key)!;
    if (row.kind === 'empty') { if (!n) { put(row, scopes); r++; } continue; }
    for (const data of rowsOf(row.source, scopes, group)) { put(row, [data, ...scopes]); r++; }
  }
  for (const im of s.images) {
    const at = rowAt.get(im.r);
    if (at !== undefined && (!im.visibleIf || shown(evalExpr(im.visibleIf, scopes, lang)))) images.push({ r: at, c: im.c, cs: im.cs, rs: im.rs, src: im.src });
  }
  const f = (e?: string) => restore(evalExpr(protect(e), scopes, lang));
  return {
    name: String(evalExpr(s.name, scopes, lang) || 'Лист').replace(/[\\/?*[\]:]/g, '-').slice(0, 31),
    columns: meta.columns, cells, rowCount: r - 1, rowHeights: heights, breaks, images, printTitleRows: s.printTitleRows, page: meta.page,
    footer: { left: f(meta.page.footer.left), center: f(meta.page.footer.center), right: f(meta.page.footer.right) },
    header: { left: f(meta.page.header?.left), center: f(meta.page.header?.center), right: f(meta.page.header?.right) },
    style: meta.style,
  };
}

/** Бланк из шаблона: листы по семействам — как у генератора, имена листов уникальны. */
export function fillBlankTemplate(meta: BlankTemplateMeta, data: BlankData): SheetGrid[] {
  const out: SheetGrid[] = [];
  for (const s of meta.sheets) {
    if (s.repeat === 'none') { out.push(fillSheet(meta, s, [data.root], meta.lang, data.groups.length === 1 ? data.groups[0] : undefined)); continue; }
    for (const g of data.groups) out.push(fillSheet(meta, s, [g, data.root], meta.lang, g));
  }
  const seen = new Map<string, number>();
  for (const s of out) {
    const n = seen.get(s.name) || 0;
    seen.set(s.name, n + 1);
    if (n) s.name = `${s.name.slice(0, 27)} (${n + 1})`;
  }
  return out;
}

/** Книга бланка для выгрузки и выпуска: из шаблона Excel или старым генератором. */
export async function blankWorkbook(t: BlankTemplate, data: BlankData, lang: BlankLang, legacy = false): Promise<Uint8Array> {
  if (legacy) return gridsToXlsx(renderBlank(t, data, lang));
  const meta = await readBlankTemplate(await blankTemplateXlsx(t, lang));
  return gridsToXlsx(fillBlankTemplate(meta, data));
}

/**
 * Каким генератором собирается бланк ведомости (ситуация «Бланк Конструктора
 * старого вида, без шаблона», макет OfficeScenarios): бланк старого вида
 * открывается прежним генератором и предлагает перевести его на шаблон —
 * старые бланки не ломаются, переводит человек, когда шаблон готов.
 *
 * Выбор хранится в реквизитах ведомости (`header.blankEngine`), а не в
 * браузере: его видят все, кто работает с ведомостью. Без выбора: ведомость,
 * которую уже выпускали, — старого вида (её прошлые выпуски собраны прежним
 * генератором); новая — по шаблону, если человек раньше не включил прежний
 * генератор для себя (прежняя галочка в браузере, `legacyDefault`).
 */
export type BlankEngine = 'template' | 'legacy';
export const BLANK_ENGINE_KEY = 'blankEngine';
export function blankEngineOf(header: Record<string, string> | null | undefined, issuedBefore: boolean, legacyDefault = false): BlankEngine {
  const stored = header?.[BLANK_ENGINE_KEY];
  if (stored === 'template' || stored === 'legacy') return stored;
  return issuedBefore || legacyDefault ? 'legacy' : 'template';
}
