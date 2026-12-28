/** Файл Excel загрузки тегов: собрать и прочитать обратно, чужие таблицы, испорченные файлы. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ExcelJS from 'exceljs';
import { buildSheet, readSheet, type BuildInput, type BuildRow } from '../server/tags/loadFile.js';

let done = 0;
const test = async (name: string, fn: () => Promise<void>) => { try { await fn(); done++; console.log(`✓ ${name}`); } catch (e: any) { console.log(`✗ ${name}\n  ${e.stack}`); process.exitCode = 1; } };
const row = (id: string, unit: string, name: string, tag: string, o: Partial<BuildRow> = {}): BuildRow => ({ id, unit, name, no: '', tag, why: '', own: '', spec: '', at: '', ...o });
const baseOf = (rows: BuildRow[]) => Object.fromEntries(rows.map((r) => [r.id, { unit: r.unit, name: r.name, no: r.no, tag: r.tag }]));
const ROWS = [
  row('p1', '10ABC01', 'Установка', '10ABC01'),
  row('p2', '10ABC01', 'Вентилятор', '10ABC01-K01', { no: '1' }),
  row('p3', '10ABC01', 'Вентилятор', '', { no: '2' }),
  row('p4', '10ABC01', 'Датчик', '=1+1', {}),
  row('p5', '10ABC01', 'Клапан', '007'),
];
const input = (rows = ROWS, o: Partial<BuildInput> = {}): BuildInput => ({ project: { id: 'pr1', code: '90001', name: 'Проба' }, rows, base: { ...baseOf(rows), extra: { unit: 'x', name: 'x', no: '', tag: '' } }, own: false, rest: false, ...o });
const load = async (b: Buffer) => { const wb = new ExcelJS.Workbook(); await wb.xlsx.load(b as any); return wb; };
const save = async (wb: ExcelJS.Workbook) => Buffer.from(await wb.xlsx.writeBuffer());
const plain = (r: { unit: string; name: string; no: string; tag: string; id: string }) => [r.id, r.unit, r.name, r.no, r.tag];
const want = ROWS.map(plain);
const heads = (wb: ExcelJS.Workbook) => (wb.getWorksheet('Теги')!.getRow(1).values as string[]).slice(1);
const foreign = async (lines: unknown[][], tune?: (ws: ExcelJS.Worksheet) => void) => { const wb = new ExcelJS.Workbook(), ws = wb.addWorksheet('Лист1'); lines.forEach((l) => ws.addRow(l)); tune?.(ws); return save(wb); };

async function main() {
await test('туда и обратно', async () => {
  const f = await readSheet(await buildSheet(input()));
  assert.equal(f.ours, true); assert.equal(f.projectId, 'pr1'); assert.equal(f.projectName, '90001');
  assert.deepEqual(f.rows.map(plain), want); assert.deepEqual(f.rows.map((r) => r.n), [2, 3, 4, 5, 6]);
  assert.deepEqual(f.base, baseOf(ROWS)); assert.equal(f.sample.length, 5); assert.equal(f.heads.at(-1), 'Код строки');
});
await test('листы, скрытое, защита, текстовый формат, шапка', async () => {
  const wb = await load(await buildSheet(input())), ws = wb.getWorksheet('Теги')!;
  assert.deepEqual(wb.worksheets.map((w) => [w.name, w.state]), [['Теги', 'visible'], ['Как заполнять', 'visible'], ['_lk', 'veryHidden']]);
  assert(!(ws as any).sheetProtection); assert.equal(ws.getColumn(5).hidden, true);
  assert.deepEqual(heads(wb), ['Тег установки', 'Элемент', '№', 'Тег элемента', 'Код строки']);
  for (const a of ['C3', 'D3', 'D4', 'D6', 'A2']) assert.equal(ws.getCell(a).numFmt, '@', a);
  assert.equal(ws.getCell('D5').type, ExcelJS.ValueType.String); assert.equal(ws.getCell('D100').numFmt, '@');
  assert(ws.getCell('B2').font.bold && !ws.getCell('B3').font.bold);
  assert.equal(ws.views[0].state, 'frozen'); assert(ws.autoFilter);
});
await test('необязательные столбцы', async () => {
  const rows = [row('a', 'u', 'Мотор', 't', { at: 'Вентилятор 1', own: 'C-1', spec: '5 кВт', why: 'Тег повторяется' })];
  const b = await buildSheet(input(rows, { own: true, rest: true }));
  assert.deepEqual(heads(await load(b)), ['Тег установки', 'Элемент', '№', 'Стоит у', 'Тег элемента', 'Тег компании', 'Характеристика', 'Что исправить', 'Код строки']);
  assert.deepEqual((await readSheet(b)).rows.map(plain), rows.map(plain));
});
await test('перемешанные, удалённые и дописанные строки', async () => {
  const wb = await load(await buildSheet(input())), ws = wb.getWorksheet('Теги')!;
  const all = [6, 4, 2, 5].map((n) => [1, 2, 3, 4, 5].map((i) => ws.getCell(n, i).value));
  all.forEach((v, k) => v.forEach((x, i) => { ws.getCell(k + 2, i + 1).value = x; }));
  ws.spliceRows(6, 1); ws.getRow(7).values = ['', 'Насос', '', '_KT10'];
  const f = await readSheet(await save(wb));
  assert.deepEqual(f.rows.map((r) => r.id), ['p5', 'p3', 'p1', 'p4', '']);
  assert.deepEqual(plain(f.rows[4]), ['', '', 'Насос', '', '_KT10']); // в нашем файле установку не тянем
});
await test('чужой файл: свои заголовки, группы, объединения, значения', async () => {
  const b = await foreign([
    ['Перечень'], [],
    ['№ п/п', 'KKS  установки', 'Наименование', '№', 'KKS'],
    [1, '10ABC01', 'Вентилятор', '01', { richText: [{ text: '10ABC01' }, { text: '-K01 ' }] }],
    [2, '', 'Мотор', 1.0, { formula: 'A1', result: 15 }],
    [3, null, 'Клапан', '1.0', { text: 'V\u00a0 1', hyperlink: 'http://example.test' }],
    ['Приточка'],
    [4, '10ABC02', 'Насос', 2, null],
  ], (ws) => { ws.mergeCells('A7:E7'); for (let n = 9; n < 3000; n++) ws.getCell(n, 1).numFmt = '@'; });
  const f = await readSheet(b);
  assert.equal(f.ours, false); assert.deepEqual(f.columns, { unit: 1, name: 2, no: 3, tag: 4 });
  assert.deepEqual(f.rows.map((r) => [r.n, r.unit, r.name, r.no, r.tag, r.id]), [
    [4, '10ABC01', 'Вентилятор', '1', '10ABC01-K01', ''], [5, '10ABC01', 'Мотор', '1', '15', ''], [6, '10ABC01', 'Клапан', '1', 'V 1', ''], [8, '10ABC02', 'Насос', '2', '', '']]);
});
await test('не узнанные заголовки и столбцы по указанию', async () => {
  const b = await foreign([[], ['A', 'B', 'C'], ['10ABC01', 'Насос', 'P1']]);
  const a = await readSheet(b);
  assert.deepEqual(a.columns, { unit: -1, name: -1, no: -1, tag: -1 }); assert.deepEqual(a.rows, []); assert.deepEqual(a.heads, ['A', 'B', 'C']); assert.deepEqual(a.sample, [['10ABC01', 'Насос', 'P1']]);
  const c = await readSheet(b, { unit: 0, name: 1, no: -1, tag: 2 });
  assert.deepEqual(c.rows, [{ n: 3, unit: '10ABC01', name: 'Насос', no: '', tag: 'P1', id: '' }]);
});
await test('потеря служебного листа, проекта, версии или заголовков не превращает шаблон в чужой файл', async () => {
  const b = await buildSheet(input());
  for (const edit of [
    (wb: ExcelJS.Workbook) => wb.removeWorksheet(wb.getWorksheet('_lk')!.id),
    (wb: ExcelJS.Workbook) => { wb.getWorksheet('_lk')!.getCell('C1').value = null; },
    (wb: ExcelJS.Workbook) => { wb.getWorksheet('_lk')!.getCell('B1').value = 99; },
    (wb: ExcelJS.Workbook) => { wb.getWorksheet('_lk')!.getCell('A3').value = 'p1'; },
    (wb: ExcelJS.Workbook) => { wb.getWorksheet('_lk')!.spliceRows(3, 1); },
    (wb: ExcelJS.Workbook) => { wb.getWorksheet('Теги')!.getCell('D1').value = 'Тег компании'; },
    (wb: ExcelJS.Workbook) => { wb.getWorksheet('Теги')!.getCell('F1').value = 'Тег элемента'; },
  ]) {
    const wb = await load(b);
    edit(wb);
    await assert.rejects(readSheet(await save(wb)), { status: 400 });
  }
});
await test('сдвиг видимых строк не меняет исходные значения по кодам', async () => {
  const wb = await load(await buildSheet(input())), ws = wb.getWorksheet('Теги')!;
  assert.equal(ws.autoFilter, 'A1:E6');
  for (let i = 1; i <= 4; i++) {
    const a = ws.getCell(3, i), b = ws.getCell(4, i);
    [a.value, b.value] = [b.value, a.value];
  }
  const f = await readSheet(await save(wb));
  assert.deepEqual(f.base, baseOf(ROWS));
  assert.equal(f.rows[1].id, 'p2');
  assert.equal(f.rows[1].no, '2');
});
await test('ошибки и формулы без результата в выбранных столбцах не считаются пустыми', async () => {
  const header = ['Установка', 'Элемент', 'Тег'];
  const zero = await readSheet(await foreign([header, ['U1', 'Мотор', { formula: '1-1', result: 0 }]]));
  assert.equal(zero.rows[0].tag, '0');
  for (const line of [
    [{ formula: 'A1' }, 'Мотор', 'X'],
    ['U1', { error: '#REF!' }, 'X'],
    ['U1', 'Мотор', { formula: '1/0', result: { error: '#DIV/0!' } }],
  ]) {
    await assert.rejects(readSheet(await foreign([header, ['U1', 'Насос', 'Y'], line])), { status: 400, message: /[ABC]3/ });
  }
});
await test('выбор столбцов однозначен, неизвестную шапку не вытесняет строка установки', async () => {
  const b = await foreign([['A', 'B', 'C'], ['U1', 'Установка', 'T1']]);
  assert.deepEqual((await readSheet(b)).heads, ['A', 'B', 'C']);
  for (const tag of [0, 1, 7]) await assert.rejects(readSheet(b, { unit: 0, name: 1, no: -1, tag }), { status: 400 });
  const dup = await readSheet(await foreign([['Установка', 'Элемент', 'Тег', 'Тег'], ['U', 'Мотор', 'K', 'M']]));
  assert.equal(dup.columns.tag, -1);
  assert.deepEqual(dup.rows, []);
});
await test('объединённый тег не копируется на соседний элемент', async () => {
  const b = await foreign([['Установка', 'Элемент', 'Тег'], ['U', 'Насос', 'T'], ['', 'Мотор', '']], (ws) => {
    ws.mergeCells('A2:A3');
    ws.mergeCells('C2:C3');
  });
  assert.deepEqual((await readSheet(b)).rows.map((r) => [r.unit, r.tag]), [['U', 'T'], ['U', '']]);
});
await test('плохой файл и слишком много строк', async () => {
  await assert.rejects(readSheet(Buffer.from('это не excel')), { status: 400 });
  const { default: JSZip } = await import('jszip');
  const z = new JSZip(); z.file('a.txt', 'a');
  await assert.rejects(readSheet(await z.generateAsync({ type: 'nodebuffer' })), { status: 400 });
  await assert.rejects(readSheet(Buffer.alloc(20_000_001)), { status: 413 });
  await assert.rejects(buildSheet(input(Array(20_001).fill(ROWS[0]))), { status: 413 });
  const lines = [['Тег установки', 'Тег'], ...Array.from({ length: 20_001 }, () => ['u', 't'])];
  await assert.rejects(readSheet(await foreign(lines)), { status: 413, message: 'В файле больше 20 000 строк' });
});
await test('10 000 строк', async () => {
  const rows = Array.from({ length: 10_000 }, (_, i) => row(`p${i}`, '10ABC01', 'Датчик', `10ABC01-TT${i}`, { no: String(i + 1) }));
  let t = Date.now(); const b = await buildSheet(input(rows)); const w = Date.now() - t;
  t = Date.now(); const f = await readSheet(b); const r = Date.now() - t;
  console.log(`  сборка ${w} мс, чтение ${r} мс, ${(b.length / 1024).toFixed(0)} КБ`);
  assert.equal(f.rows.length, 10_000); assert(w < 10_000 && r < 10_000);
});
let office = true;
try { execFileSync('soffice', ['--version'], { stdio: 'ignore' }); } catch { office = false; }
if (office) await test('пересохранение в LibreOffice сохраняет коды и скрытый лист', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'lk-tags-'));
  try {
    writeFileSync(join(dir, 'in.xlsx'), await buildSheet(input()));
    execFileSync('soffice', ['--headless', `-env:UserInstallation=file://${dir}/profile`, '--convert-to', 'xlsx:Calc MS Excel 2007 XML', '--outdir', join(dir, 'out'), join(dir, 'in.xlsx')], { stdio: 'ignore', timeout: 90_000 });
    const b = readFileSync(join(dir, 'out', 'in.xlsx')), f = await readSheet(b), wb = await load(b);
    console.log(`  листы: ${wb.worksheets.map((s) => `${s.name}:${s.state}`).join(', ')}; формат ${wb.getWorksheet('Теги')!.getCell('D3').numFmt}`);
    assert.equal(f.ours, true); assert.deepEqual(f.rows.map(plain), want); assert.deepEqual(f.base, baseOf(ROWS)); assert.notEqual(wb.getWorksheet('_lk')!.state, 'visible');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
console.log(`${done} проверок пройдено`);
}
void main();
