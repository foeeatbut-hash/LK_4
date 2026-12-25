/**
 * Шаблоны бланков в Excel (server/blank/xlsx.ts).
 *
 * Что стережёт: повтор строки раздвигает лист, и всё, что на него ссылалось, едет
 * следом — итоги, формулы соседних листов, объединения, имена, область печати,
 * условное форматирование; числа остаются числами; пустой список не ломает итог.
 * Если есть LibreOffice, книга пересчитывается им и сверяются готовые числа.
 *
 * Запуск: npx tsx scripts/test-blank-excel.ts
 */
import ExcelJS from 'exceljs';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fixture } from './blankFixture';
import type { Ctx } from '../office/blank/lang';
import { fillXlsx, moveFormula, scanXlsx, shiftFormula } from '../server/blank/xlsx';

let ok = 0;
let fail = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const g = JSON.stringify(got); const w = JSON.stringify(want);
  if (g === w) { ok++; return; }
  fail++;
  console.error(`  ✗ ${name}\n      получили ${g}\n      ждали    ${w}`);
};
const world = fixture();
const items = ['el:11', 'el:12', 'el:21'].map((k) => world.positions.get(k)!);
const one = (key: string): Ctx => ({ world, it: world.positions.get(key)!, doc: { date: '25.12.2026' } });

console.log('1. Формулы');
const grow = [{ at: 5, size: 1, n: 4 }];
const mv = (f: string, here?: any) => moveFormula(f, 'Лист1', (s) => (s === 'Лист1' ? grow : []), here);
eq('итог по одной строке-образцу', [mv('SUM(D5:D5)'), mv('SUM(D5)'), mv('SUM(D5,F9)')], ['SUM(D5:D8)', 'SUM(D5:D8)', 'SUM(D5:D8,F12)']);
eq('ссылки ниже едут, выше стоят', mv('$A$4+B6*C$10'), '$A$4+B9*C$13');
eq('внутри повтора — своя строка', mv('C5*D5+$D$5+SUM(D$5:D5)+B2', { block: grow[0], copy: 2 }), 'C7*D7+$D$5+SUM(D$5:D7)+B2');
eq('имя листа и текст в кавычках', [mv("'Лист1'!A6&\"A6\"&Лист2!A6"), mv('LOG10(A6)')], ["'Лист1'!A9&\"A6\"&Лист2!A6", 'LOG10(A9)']);
eq('целые столбцы и строки', [mv('SUM(A:A)'), mv('SUM(6:7)')], ['SUM(A:A)', 'SUM(9:10)']);
eq('общая формула по ячейкам', shiftFormula('A1*$B$1+C$2', 3, 1), 'B4*$B$1+D$2');

async function template(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Ведомость');
  ws.getCell('A1').value = 'Проект {{project.code}} от {{doc.date}}';
  ws.mergeCells('A1:D1');
  ws.getRow(2).values = ['№', 'Тег', 'Мощность, кВт', 'С запасом'];
  ws.getRow(3).values = ['{{#row items; sort=row.tag}}{{n}}', '{{row.tag}}', '{{row.[Мощность]}}', { formula: 'C3*1.2' } as any];
  ws.getCell('C3').numFmt = '0.0';
  ws.mergeCells('E3:F3');
  ws.getRow(4).values = ['', 'Итого', { formula: 'SUM(C3:C3)' } as any, { formula: 'SUM(D3)' } as any];
  ws.getCell('B6').value = { richText: [{ text: 'Шкаф: ' }, { font: { bold: true }, text: '{{items.by.tag}}' }] };
  ws.mergeCells('B6:C7');
  ws.getCell('A8').value = '{{#show count(items) > 100}}Много';
  ws.addConditionalFormatting({ ref: 'C3:C3', rules: [{ type: 'cellIs', operator: 'greaterThan', formulae: ['$C$4'], priority: 1, style: {} }] } as any);
  ws.pageSetup.printArea = 'A1:D4';
  ws.headerFooter.oddFooter = '&L{{project.code}}&RЛист {{doc.page}}';
  const other = wb.addWorksheet('Свод');
  other.getCell('A1').value = { formula: "Ведомость!C4*2" } as any;
  wb.definedNames.add("Ведомость!$C$4", 'Итог');
  return Buffer.from(await wb.xlsx.writeBuffer());
}
const load = async (b: Buffer) => { const wb = new ExcelJS.Workbook(); await wb.xlsx.load(b as any); return wb; };
const f = (c: ExcelJS.Cell) => (c.value as any)?.formula;

const main = async () => {
  console.log('2. Ведомость по выбранным');
  const tpl = await template();
  const ctx: Ctx = { world, it: null, items, doc: { date: '25.12.2026' } };
  const made = await fillXlsx(tpl, ctx, { onEmpty: 'stop' });
  const ws = (await load(made.bytes)).getWorksheet('Ведомость')!;
  eq('шапка', ws.getCell('A1').value, 'Проект ПР-07 от 25.12.2026');
  eq('строки', [3, 4, 5].map((r) => [1, 2, 3].map((c) => ws.getRow(r).getCell(c).value)), [[1, 'В-01', 7.5], [2, 'В-02', 11], [3, 'В-03', 3]]);
  eq('формула строки своя', [3, 4, 5].map((r) => f(ws.getCell(`D${r}`))), ['C3*1.2', 'C4*1.2', 'C5*1.2']);
  eq('итоги', [f(ws.getCell('C6')), f(ws.getCell('D6'))], ['SUM(C3:C5)', 'SUM(D3:D5)']);
  eq('формат числа остался', [ws.getCell('C5').numFmt], ['0.0']);
  eq('ниже повтора', ws.getCell('B8').value, 'Шкаф: ШУ-01, ШУ-02');
  eq('объединения', ((ws.model as any).merges as string[]).slice().sort(), ['A1:D1', 'B8:C9', 'E3:F3', 'E4:F4', 'E5:F5']);
  eq('строка по условию спрятана', [ws.getRow(10).hidden, ws.getCell('A10').value], [true, null]);
  eq('условное форматирование', (ws as any).conditionalFormattings.map((x: any) => [x.ref, x.rules[0].formulae[0]]), [['C3:C5', '$C$6']]);
  eq('область печати', ws.pageSetup.printArea, 'A1:D6');
  eq('колонтитул', ws.headerFooter.oddFooter, '&LПР-07&RЛист &P');
  const wb2 = await load(made.bytes);
  eq('другой лист и имя', [f(wb2.getWorksheet('Свод')!.getCell('A1')), wb2.definedNames.getRanges('Итог').ranges], ['Ведомость!C6*2', ["'Ведомость'!$C$6"]]);

  console.log('3. Пустой список и один документ на позицию');
  const none = await fillXlsx(tpl, { ...ctx, items: [] }, { onEmpty: 'dash' });
  const w0 = (await load(none.bytes)).getWorksheet('Ведомость')!;
  eq('итог по пустому жив', [f(w0.getCell('C4')), w0.getCell('B3').value], ['SUM(C3:C3)', null]);
  const wb = new ExcelJS.Workbook();
  const s = wb.addWorksheet('Л');
  s.getCell('A1').value = '{{it.tag}}';
  s.getCell('A2').value = "{{#row it.links; empty=Нет; merge=1}}{{row.system}}";
  s.getCell('B2').value = '{{row.tag}}: {{#if row.[Мощность] > 10}}мощный{{#else}}обычный{{/if}}';
  const each = Buffer.from(await wb.xlsx.writeBuffer());
  const r1 = (await load((await fillXlsx(each, one('el:1'), { onEmpty: 'stop' })).bytes)).getWorksheet('Л')!;
  eq('условие в ячейке', [2, 3, 4].map((r) => r1.getCell(`B${r}`).value), ['В-01: обычный', 'В-02: мощный', 'КЛ-10: обычный']);
  eq('одинаковые слиты', (r1.model as any).merges, ['A2:A4']);
  const r3 = (await load((await fillXlsx(each, one('el:3'), { onEmpty: 'stop' })).bytes)).getWorksheet('Л')!;
  eq('пустой список своими словами', [r3.getCell('A2').value, r3.getCell('B2').value], ['Нет', null]);

  console.log('4. Осмотр');
  const scan = await scanXlsx(tpl);
  eq('значки и места', scan.chips.filter((c) => c.raw === 'row.tag' || c.raw === 'doc.page').map((c) => [c.raw, c.where, c.inRow]), [['row.tag', 'Ведомость, B3', true], ['doc.page', 'Колонтитул', false]]);
  eq('беды', scan.broken, []);

  const office = ['/usr/bin/soffice', '/usr/bin/libreoffice'].find(existsSync);
  if (office) {
    console.log('5. Пересчёт в LibreOffice');
    const dir = mkdtempSync(join(tmpdir(), 'blank-xlsx-'));
    try {
      writeFileSync(join(dir, 'a.xlsx'), made.bytes);
      execFileSync(office, ['--headless', `-env:UserInstallation=file://${dir}/profile`, '--convert-to', 'xlsx:Calc MS Excel 2007 XML', '--outdir', join(dir, 'out'), join(dir, 'a.xlsx')], { stdio: 'ignore', timeout: 90_000 });
      const done = await load(readFileSync(join(dir, 'out', 'a.xlsx')));
      const val = (sheet: string, at: string) => Math.round((done.getWorksheet(sheet)!.getCell(at).value as any)?.result * 100) / 100;
      eq('итоги посчитаны', [val('Ведомость', 'C6'), val('Ведомость', 'D6'), val('Свод', 'A1')], [21.5, 25.8, 43]);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  } else console.log('5. LibreOffice нет: пересчёт не проверен');
  console.log(`\n${ok} прошло, ${fail} нет`);
  process.exit(fail ? 1 : 0);
};
main().catch((e) => { console.error(e); process.exit(1); });
