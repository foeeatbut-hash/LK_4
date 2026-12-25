/**
 * Шаблон из ответа внешнего ИИ: чтение кода, проверка параметров, сборка файла
 * Word и Excel и заполнение собранного (office/blank/script.ts, server/blank/build.ts).
 *
 * Запуск: npx tsx scripts/test-blank-script.ts   (OUT=папка — сложить туда файлы для просмотра)
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import JSZip from 'jszip';
import { fixture } from './blankFixture';
import { knownNames, checkExpr, readChip, type Ctx } from '../office/blank/lang';
import { checkScript, problemsText, promptText, readScript, replaceInScript, type BlankScript } from '../office/blank/script';
import { buildTemplate } from '../server/blank/build';
import { fillDocx, scanDocx } from '../server/blank/docx';
import { fillXlsx, scanXlsx } from '../server/blank/xlsx';

let ok = 0;
let fail = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const g = JSON.stringify(got); const w = JSON.stringify(want);
  if (g === w) { ok++; return; }
  fail++;
  console.error(`  ✗ ${name}\n      получили ${g}\n      ждали    ${w}`);
};
const world = fixture();
const passport = {
  lk: 'blank/1', name: 'Паспорт шкафа', group: 'Шкафы', for: 'Шкаф управления', mode: 'each', format: 'word', page: 'portrait', file: 'Паспорт {{it.tag}} {{doc.date}}',
  header: [{ table: { widths: [70, 30], rows: [['Проект {{project.code}}', 'Дата {{doc.date}}']] } }],
  footer: [{ p: 'Лист {{doc.page}} из {{doc.pages}}', align: 'center' }],
  body: [
    { h: 'Шкаф управления {{it.tag}}', size: 1 }, { p: '**{{it.name}}**, система {{it.system}}. Место: {{ask(\'Место установки\', \'электрощитовая\')}}.' },
    { columns: [[{ h: 'Питание' }, { table: { rows: [['Напряжение', '{{it.[Напряжение] | unit}}'], ['Ток', '{{it.[Номинальный ток] | unit; empty=dash}}']] } }], [{ h: 'Корпус' }, { p: 'Степень защиты {{it.[Степень защиты] | empty=dash}}' }]] },
    { h: 'Шкаф управляет' },
    { table: { widths: [8, 20, 52, 20], head: ['№', 'Тег', 'Наименование', 'Мощность, кВт'], each: 'it.links', sort: 'row.tag', row: ['{{n}}', '{{row.tag}}', '{{row.name}}', '{{row.[Мощность] | empty=dash}}'], total: ['', '', 'Итого', '{{sum(it.links.ВЕНТИЛЯТОР.[Мощность]) | empty=dash}}'], empty: 'Связи шкафа не указаны' } },
    { if: 'count(it.links.КЛАПАН) > 0', then: [{ p: 'Клапаны: {{it.links.КЛАПАН.tag}}.' }], else: [{ p: 'Клапанов нет.' }] },
    { each: 'it.links.ВЕНТИЛЯТОР', body: [{ p: 'Проверка вентилятора {{it.tag}}: ______________' }] },
  ],
};
const answer = (x: object) => `Готово, вот шаблон:\n\n\`\`\`json\n${JSON.stringify(x, null, 1)}\n\`\`\`\nСкопируйте код и вставьте его в LK-in.`;

const main = async () => {
  console.log('1. Чтение ответа');
  const r = readScript(answer(passport));
  eq('ответ с рассказом вокруг', [r.error, r.script?.name, r.script?.shelf], ['', 'Паспорт шкафа', 'Шкафы']);
  eq('лишняя запятая', readScript('{"body":[{"p":"а"},],}').notes, ['убраны лишние запятые']);
  eq('умные кавычки', readScript('{“body”:[{“p”:“а”}]}').script?.body, [{ p: 'а' }]);
  eq('перенос строки в тексте', readScript('{"body":[{"p":"а\nб"}]}').script?.body, [{ p: 'а\nб' }]);
  eq('оборванный', [readScript('```json\n{"body":[{"p":"а"}').cut], [true]);
  eq('склейка двух блоков', readScript('```json\n{"body":[{"p":"а"\n```\nдальше\n```json\n}]}\n```').script?.body, [{ p: 'а' }]);
  eq('просто текст', readScript('Привет').error.startsWith('Здесь нет кода'), true);
  eq('не шаблон', readScript('{"a":1}').error.startsWith('Это код, но не шаблон'), true);

  console.log('2. Проверка');
  const s = r.script!;
  eq('верный код без замечаний', checkScript(s, world), []);
  eq('вид оборудования словами узнан', s.rules.forClass, 'ШКАФ');
  const bad = readScript(JSON.stringify({ ...passport, body: [{ p: '{{it.[Номинальный тк]}} {{row.tag}}' }, { x: 1 }, { table: { row: ['{{n}}'] } }] })).script!;
  const problems = checkScript(bad, world);
  eq('замечания', problems.map((p) => `${p.level}: ${p.text}`), [
    'warn: Характеристики «Номинальный тк» в проекте пока ни у кого нет', 'error: Поле строки стоит вне строки таблицы, которая повторяется',
    'error: Непонятный кусок: {"x":1}. Бывают h, p, table, if, each, columns, break', 'error: У таблицы есть строка-образец "row", но нет "each": непонятно, по чему её повторять']);
  eq('замечания для чата', problemsText(problems).includes('Похожие: Номинальный ток'), true);
  eq('замена опечатки', replaceInScript('{"p":"{{it.[Номинальный тк]}}"}', 'Номинальный тк', 'Номинальный ток'), '{"p":"{{it.[Номинальный ток]}}"}');

  console.log('3. Задание для чата');
  const prompt = promptText(world);
  eq('характеристики названы', prompt.includes('[Номинальный ток] А') && prompt.includes('ШКАФ шкаф управления'), true);
  eq('значений и тегов проекта в нём нет', ['ШУ-01', 'ПР-07', '12 500', 'IP54'].filter((x) => prompt.includes(x)), []);
  const example = /ПРИМЕР\n(\{.*\})/.exec(prompt)![1];
  eq('пример из задания сам читается', readScript(example).error, '');

  console.log('4. Сборка и заполнение');
  const known = knownNames(world);
  const save = (name: string, b: Buffer) => { if (process.env.OUT) { mkdirSync(process.env.OUT, { recursive: true }); writeFileSync(join(process.env.OUT, name), b); } };
  const ctx: Ctx = { world, it: world.positions.get('el:1')!, doc: { date: '25.12.2026', page: '1', pages: '1' } };
  const tpl = await buildTemplate(s, world);
  const scan = await scanDocx(tpl);
  eq('файл Word цел', scan.broken, []);
  eq('параметры файла верны', scan.chips.filter((c) => !readChip(c.raw).dir).flatMap((c) => checkExpr(readChip(c.raw).expr, { mode: 'each', inRow: c.inRow, inEach: c.inEach }, known)), []);
  save('шаблон.docx', tpl);
  const done = await fillDocx(tpl, ctx, { onEmpty: 'stop' });
  save('готово.docx', done.bytes);
  const xml = await (await JSZip.loadAsync(done.bytes)).file('word/document.xml')!.async('string');
  const text = [...xml.matchAll(/<w:t[^>]*>([^<]*)/g)].map((m) => m[1]).join('|');
  eq('значения на местах', ['ШУ-01', '400 В', '63 А', '18,5', 'Клапаны: |КЛ-10', 'электрощитовая'].filter((x) => !text.includes(x)), []);
  eq('повтор куска', (text.match(/Проверка вентилятора/g) || []).length, 2);

  const book: BlankScript = { ...s, format: 'excel', rules: { ...s.rules, mode: 'one', fileName: 'Сводка' }, header: [], footer: [], body: [
    { h: 'Электроприёмники, {{project.code}}', size: 1 },
    { table: { widths: [8, 20, 40, 20], head: ['№', 'Тег', 'Наименование', 'Мощность'], each: 'items.links.ВЕНТИЛЯТОР', row: ['{{n}}', '{{row.tag}}', '{{row.name}}', '{{row.[Мощность]}}'], total: ['', '', 'Итого', '{{sum(items.links.[Мощность])}}'] } },
    { if: 'count(items) > 5', then: [{ p: 'Много шкафов' }], else: [{ p: 'Шкафов: {{count(items)}}' }] }] };
  eq('код для Excel верен', checkScript(book, world), []);
  const xt = await buildTemplate(book, world);
  eq('файл Excel цел', (await scanXlsx(xt)).broken, []);
  const xd = await fillXlsx(xt, { ...ctx, it: null, items: ['el:1', 'el:2'].map((k) => world.positions.get(k)!) }, { onEmpty: 'stop' });
  save('готово.xlsx', xd.bytes);
  eq('значения Excel', xd.values.map((v) => v.v), ['ПР-07', '1', 'В-01', 'Вентилятор ВСК', '7,5', '2', 'В-02', 'Вентилятор ВСК', '11', '3', 'В-03', 'Вентилятор & Ко <осевой>', '3', '21,5', '2']);

  console.log(`\n${ok} прошло, ${fail} нет`);
  process.exit(fail ? 1 : 0);
};
main().catch((e) => { console.error(e); process.exit(1); });
