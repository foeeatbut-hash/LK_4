/**
 * Бланки Конструктора на шаблоне Excel (план кода п. 9, src/lib/blankTemplateXlsx.ts).
 *
 * Пока шаблон не проверен на настоящих бланках, старый генератор остаётся
 * включаемым. Эта проверка стережёт главное условие перехода: бланк из шаблона
 * Excel даёт ровно тот же состав данных, что генератор, — те же листы, ячейки,
 * значения, оформление ячеек, объединения, разрывы страниц и колонтитулы — на
 * трёх языках и на ведомости с пустыми таблицами. И что шаблон — настоящая
 * книга Excel: подпись, поправленная в ячейке шаблона, приходит в бланк.
 *
 * Запуск: npx tsx scripts/test-builder-blank-template.ts
 */
import { seedCatalog } from '../catalog/seed';
import { buildBlankData } from '../catalog/blank/data';
import { renderBlank } from '../catalog/blank/render';
import { defaultBlankTemplate } from '../catalog/blank/defaults';
import type { SelectionItemData } from '../catalog/selection';
import type { BlankLang, SheetGrid } from '../catalog/blank/model';
import { blankTemplateXlsx, readBlankTemplate, fillBlankTemplate, templateOf, blankWorkbook, META_SHEET } from '../src/lib/blankTemplateXlsx';

let ok = 0; let fail = 0;
const yes = (name: string, cond: boolean, detail?: unknown) => {
  if (cond) { ok++; console.log('  ✓', name); } else { fail++; console.error('  ✗', name, detail === undefined ? '' : JSON.stringify(detail).slice(0, 900)); }
};

const cat = seedCatalog();
const item = (id: string, familyId: string, values: Record<string, string | number>, tags: string[], qty = tags.length, sort = 0): SelectionItemData =>
  ({ id, classId: 'cls-valve', familyId, values, tags, qty, designation: '', status: 'matched', sort });
const items: SelectionItemData[] = [
  item('1', 'veza-kpu-1n', { purpose: 'О', exec: 'В', W: 2800, H: 1800, type: '2*ф', drive: 'ЭПВ24', terminals: 'КК' }, ['3700-B01-DF-001', '3700-B01-DF-002'], 2, 1),
  item('2', 'veza-kpu-1n', { purpose: 'О', exec: 'В', W: 900, H: 400, type: '2*ф', drive: 'ЭПВ24', terminals: 'КК' }, ['3700-B02-DF-001', '3700-B02-DF-004'], 2, 2),
  item('3', 'veza-kpu-1n', { purpose: 'О', exec: 'Н', D: 100, type: '2*ф', drive: 'MV24', terminals: 'КК' }, ['3700-C03-DF-001'], 1, 3),
  item('4', 'veza-germik-p', { H: 600, W: 1000, exec: 'Н', drive: 'РУЧКА', driveCount: 1 }, ['3700-C01-DV-001', '3700-C01-DV-002'], 2, 4),
  item('5', 'veza-tulpan-1', { H: 500, W: 800, exec: 'В' }, ['3700-B03-DN-001'], 1, 5),
];
const header = { docNo: 'PDH2.12953-3700-PEQ371-E06-2002', object: 'ДГП-2', customer: 'ООО «ЗАПСИБНЕФТЕХИМ»', executor: 'Раупов Х.Х.', date: '2025-10-22' };
const orderNos = { 'veza-kpu-1n|В': '255000475', 'veza-kpu-1n|Н': '255000474', 'veza-germik-p|Н': '255200652' };
const issue = { rev: 'B', date: '2025-10-22', reason: 'Выпущено для согласования', prepared: 'Раупов Х.Х.' };

/** Всё, что составляет бланк, кроме оценки высоты строк, — в одном сравнимом виде. */
const shape = (grids: SheetGrid[]) => grids.map((g) => ({
  name: g.name, rows: g.rowCount, breaks: g.breaks, footer: g.footer, header: g.header, print: g.printTitleRows ?? null, images: g.images.length,
  cells: g.cells.map((c) => [c.r, c.c, c.v, c.s, c.cs || 1, c.rs || 1, (c.options || []).join('|')]),
}));
const heights = (grids: SheetGrid[]) => grids.map((g) => g.rowHeights);

async function main() {
  const t = defaultBlankTemplate();
  const data = buildBlankData({ catalog: cat, header, items, orderNos, issue, revisions: [issue] }, 'family-exec');
  console.log('1. Тот же состав данных, что у генератора');
  for (const lang of ['ru', 'en', 'ru+en'] as BlankLang[]) {
    const before = renderBlank(t, data, lang);
    const meta = await readBlankTemplate(await blankTemplateXlsx(t, lang));
    const after = fillBlankTemplate(meta, data);
    const a = JSON.stringify(shape(before)); const b = JSON.stringify(shape(after));
    yes(`${lang}: листы, ячейки, значения, оформление, разрывы и колонтитулы совпали (${before.length} листов, ${before.reduce((n, g) => n + g.cells.length, 0)} ячеек)`, a === b,
      a === b ? undefined : { first: before.map((g) => g.name), second: after.map((g) => g.name), diff: firstDiff(shape(before), shape(after)) });
    yes(`${lang}: высоты строк те же`, JSON.stringify(heights(before)) === JSON.stringify(heights(after)));
  }
  console.log('2. Пустые таблицы и один лист');
  {
    const empty = buildBlankData({ catalog: cat, header, items: [], orderNos: {}, issue, revisions: [] }, 'family-exec');
    const before = renderBlank(t, empty, 'ru');
    const after = fillBlankTemplate(await readBlankTemplate(await blankTemplateXlsx(t, 'ru')), empty);
    yes('ведомость без позиций — тот же бланк', JSON.stringify(shape(before)) === JSON.stringify(shape(after)), firstDiff(shape(before), shape(after)));
    const one = buildBlankData({ catalog: cat, header, items: items.slice(0, 1), orderNos, issue, revisions: [issue] }, 'family');
    yes('одно семейство — тот же бланк', JSON.stringify(shape(renderBlank(t, one, 'ru'))) === JSON.stringify(shape(fillBlankTemplate(templateOf(t, 'ru'), one))));
  }
  console.log('3. Шаблон — настоящая книга Excel');
  {
    const bytes = await blankTemplateXlsx(t, 'ru');
    const mod: any = await import('exceljs'); const ExcelJS = mod.default || mod;
    const wb = new ExcelJS.Workbook(); await wb.xlsx.load(bytes);
    const meta = wb.getWorksheet(META_SHEET);
    yes('служебный лист скрыт от человека', meta?.state === 'veryHidden', meta?.state);
    const first = wb.worksheets.find((w: any) => w.name !== META_SHEET);
    let found: any = null;
    first.eachRow((row: any) => row.eachCell((cell: any) => { if (!found && String(cell.value).includes('{')) found = cell; }));
    yes('в ячейках шаблона стоят поля в фигурных скобках', !!found, found?.value);
    // Человек поправил подпись в шаблоне Excel: бланк берёт текст из книги
    let label: any = null;
    first.eachRow((row: any) => row.eachCell((cell: any) => { if (!label && typeof cell.value === 'string' && cell.value && !cell.value.includes('{')) label = cell; }));
    const was = String(label.value); label.value = `${was} (правка)`;
    const edited = new Uint8Array(await wb.xlsx.writeBuffer() as ArrayBuffer);
    const grids = fillBlankTemplate(await readBlankTemplate(edited), data);
    yes('правка подписи в шаблоне попала в бланк', grids.some((g) => g.cells.some((c) => c.v === `${was} (правка)`)), was);
    const book = await blankWorkbook(t, data, 'ru');
    const legacy = await blankWorkbook(t, data, 'ru', true);
    const read = async (b: Uint8Array) => { const w = new ExcelJS.Workbook(); await w.xlsx.load(b); return w.worksheets.map((s: any) => { const out: string[] = []; s.eachRow((row: any) => row.eachCell((c: any) => out.push(`${row.number}:${c.col}:${c.value}`))); return `${s.name}|${out.join(';')}`; }); };
    yes('книга из шаблона и книга старого генератора совпадают по значениям', JSON.stringify(await read(book)) === JSON.stringify(await read(legacy)));
    let bad = false;
    try { await readBlankTemplate(legacy); } catch { bad = true; }
    yes('книга без служебного листа шаблоном не считается', bad);
  }
  console.log(`\nbuilder-blank-template: ${ok} прошли, ${fail} упали`);
  if (fail) process.exitCode = 1;
}

function firstDiff(a: any[], b: any[]) {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (JSON.stringify(a[i]) === JSON.stringify(b[i])) continue;
    const x = a[i] || {}; const y = b[i] || {};
    for (const k of Object.keys({ ...x, ...y })) {
      if (k === 'cells') {
        for (let j = 0; j < Math.max(x.cells?.length || 0, y.cells?.length || 0); j++) if (JSON.stringify(x.cells?.[j]) !== JSON.stringify(y.cells?.[j])) return { sheet: i, cell: j, want: x.cells?.[j], got: y.cells?.[j] };
      } else if (JSON.stringify(x[k]) !== JSON.stringify(y[k])) return { sheet: i, key: k, want: x[k], got: y[k] };
    }
  }
  return null;
}
main().catch((e) => { console.error(e); process.exitCode = 1; });
