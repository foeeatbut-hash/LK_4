/**
 * Шаблоны бланков без сервера и редактора: язык параметров (office/blank/lang.ts)
 * и заполнение файла Word (server/blank/docx.ts).
 *
 * Что стережёт: значение встаёт на место квадратика с его оформлением; повторы и
 * условия раскрываются в теле, таблице, ячейке и колонтитуле; пустое значение не
 * проходит молча; файл остаётся таким, какой откроет Word (абзац в каждой ячейке,
 * разные номера рисунков, разрывы разделов на месте).
 *
 * Запуск: npx tsx scripts/test-blank-templates.ts
 */
import JSZip from 'jszip';
import { makeDocx } from './officeHarness';
import { fixture } from './blankFixture';
import {
  calc, checkExpr, fileNameOf, knownNames, labelOf, listOf, ownSeg, parse, questionsOf, readChip, text, toneOf, valueOf, writeChip, type Ctx,
} from '../office/blank/lang';
import type { BlankMissing } from '../office/blank/types';
import { fillDocx, scanDocx } from '../server/blank/docx';
import { attr, find, kids, parseXml, textIn, writeXml } from '../server/blank/xml';
import { listDocxFields } from '../server/officeFields';
import { docInstr } from '../office/fieldKeys';

let ok = 0;
let fail = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const g = JSON.stringify(got); const w = JSON.stringify(want);
  if (g === w) { ok++; return; }
  fail++;
  console.error(`  ✗ ${name}\n      получили ${g}\n      ждали    ${w}`);
};

const world = fixture();
const at = (key: string, more: Partial<Ctx> = {}): Ctx => ({ world, it: world.positions.get(key)!, doc: { date: '25.12.2026', year: '2026', page: '1' }, ...more });
const v = (src: string, c = at('el:1')) => text(calc(parse(src).ast!, c));

console.log('1. Язык параметров');
eq('поле позиции', v('it.tag'), 'ШУ-01');
eq('по-русски то же самое', v('позиция.тег'), 'ШУ-01');
eq('тип словом', v('it.type'), 'Шкаф управления');
eq('характеристика', v('it.[Номинальный ток]'), '63');
eq('характеристика с группой', v('it.[Питание|Номинальный ток]'), '63');
eq('в другой группе её нет', v('it.[Корпус|Номинальный ток]'), '');
eq('запятая и точка в имени', v('it.links.ВЕНТИЛЯТОР.[Расход воздуха, м³/ч]'), '12 500, 9 000');
eq('связи с отбором по типу', v('it.links.ВЕНТИЛЯТОР.tag'), 'В-01, В-02');
eq('тип латинскими двойниками', v('it.links.KЛAПAH.tag'), 'КЛ-10');
eq('сумма с десятичной запятой', v('sum(it.links.[Мощность])'), '18,5');
eq('сумма чисел с пробелами', v('sum(it.links.[Расход воздуха, м³/ч])'), '21500');
eq('обратная связь', v('by.tag', at('el:11', { it: null })) + v('it.by.tag', at('el:11')), 'ШУ-01');
eq('условие', v("if(count(it.links.КЛАПАН) > 0, 'есть клапаны', 'нет')"), 'есть клапаны');
eq('и, или, скобки', v("if(it.[Номинальный ток] >= 63 and (count(it.links) = 5 or has(it.name, 'шквал')), 'да', 'нет')"), 'да');
eq('арифметика', v('round(it.[Номинальный ток] / 3, 1)'), '21');
eq('деление на ноль — пусто', v('it.[Номинальный ток] / 0'), '');
eq('поле проекта', v('project.code'), 'ПР-07');
eq('сложение текста', v("it.tag + ' / ' + project.code"), 'ШУ-01 / ПР-07');
eq('разбор ошибки', parse('it.tag +').error, 'Выражение оборвано');
eq('лишнее в конце', parse('it.tag it.name').error, 'Лишнее в конце выражения');

console.log('2. Оформление, пустое, порядок');
const chip = (s: string, c: Ctx, on: 'stop' | 'dash' | 'line' = 'stop') => valueOf(readChip(s), c, on).text;
eq('единица измерения', chip('it.[Номинальный ток] | unit', at('el:1')), '63 А');
const missed: BlankMissing[] = [];
eq('пустое — пропуск', chip('it.[Номинальный ток]', at('el:2', { miss: (m) => missed.push(m) })), '');
eq('пропуск назван', missed.map((m) => m.text), ['ШУ-02, номинальный ток: не заполнено']);
missed.length = 0;
chip('it.[Степень защиты]', at('el:2', { miss: (m) => missed.push(m) }));
eq('нет характеристики — другие слова', missed.map((m) => m.text), ['ШУ-02, степень защиты: у этой позиции нет такой характеристики']);
missed.length = 0;
chip('project.own.gip', at('el:1', { miss: (m) => missed.push(m) }));
eq('поле проекта пустое', missed.map((m) => m.text), ['Главный инженер: не заполнено в карточке проекта']);
eq('прочерк', chip('it.[Номинальный ток] | empty=dash', at('el:2')), '—');
eq('линия по выбору человека', chip('it.[Номинальный ток]', at('el:2'), 'line').startsWith('___'), true);
eq('отбор строк', listOf(readChip("#row it.links; where=row.[Мощность] > 8"), at('el:1'), 'row').map((p) => p.tag), ['В-02']);
eq('порядок строк', listOf(readChip('#row it.links; sort=-row.tag'), at('el:1'), 'row').map((p) => p.tag), ['КЛ-10', 'В-02', 'В-01']);
eq('запись туда и обратно', readChip(writeChip('it.links', { where: "row.type = 'Клапан'", empty: 'Нет; совсем' }, 'row')).opt, { where: "row.type = 'Клапан'", empty: 'Нет; совсем' });
eq('кавычка дюйма в имени', ownSeg('Г', 'Ду 2"', false), '[Ду 2″]');
eq('имя файла', fileNameOf('Бланк {{it.tag}} {{doc.date}}: {{project.code}}', at('el:1'), '.docx'), 'Бланк ШУ-01 25.12.2026- ПР-07.docx');
eq('имя из одних запрещённых знаков', fileNameOf('{{it.[Нет]}}', at('el:1'), '.docx'), 'Документ.docx');

console.log('3. Подписи и проверка');
eq('подпись', ['it.links.КЛАПАН.tag', 'count(it.links)', '#row it.links.КЛАПАН', 'project.code', 'it.[Питание|Номинальный ток] | unit', "ask('Кто принял')"].map((s) => labelOf(s, world)),
  ['Клапан: тег', 'Сколько: управляет', '↻ Клапан', 'Код проекта', 'Номинальный ток', 'Кто принял']);
eq('цвета', ['it.tag', 'project.code', 'doc.page', 'sum(it.links.[А])', "ask('А')", '/if', 'it.'].map(toneOf), ['data', 'project', 'doc', 'calc', 'ask', 'flow', 'bad']);
eq('вопросы', questionsOf("ask('Исполнение', 'левое', 'правое')"), [{ text: 'Исполнение', byDefault: 'левое', options: ['правое'] }]);
const known = knownNames(world);
const check = (s: string, p = {}) => checkExpr(s, { mode: 'each', inRow: false, inEach: false, ...p }, known).map((b) => `${b.level}: ${b.text}${b.hint ? ` → ${b.hint[0]}` : ''}`);
eq('верное не ругают', ['it.tag', 'it.links.КЛАПАН.[Сечение]', 'it.unit.tag', 'project.own.gip'].flatMap((s) => check(s)), []);
eq('опечатка с подсказкой', check('it.[Номинальный тк]'), ['warn: Характеристики «Номинальный тк» в проекте пока ни у кого нет → Номинальный ток']);
eq('поле с опечаткой', check('it.teg'), ['error: Нет поля «teg» → tag']);
eq('row вне строки', check('row.tag'), ['error: Поле строки стоит вне строки таблицы, которая повторяется']);
eq('row в строке', check('row.tag', { inRow: true }), []);
eq('один документ на всех', check('it.tag', { mode: 'one' }), ['error: Документ один на все позиции: здесь нужны «Выбранные», а не одна позиция']);

console.log('4. XML без потерь');
const odd = '<?xml version="1.0"?>\n<a  x = "1"  y=\'2\'><!-- c --><b/><c> т &amp; <![CDATA[<z>]]></c></a>';
eq('пробелы внутри тега сохраняются по атрибутам', parseXml(odd).c.length, 3);
const doc0 = '<w:p w:rsidR="00A"><w:r><w:t xml:space="preserve"> а &amp; б </w:t></w:r></w:p>';
eq('байт в байт', writeXml(parseXml(doc0)), doc0);

console.log('5. Документ Word');
const B = '<w:rPr><w:b/></w:rPr>';
const t = (s: string, pr = '') => `<w:r>${pr}<w:t xml:space="preserve">${s}</w:t></w:r>`;
const escA = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const f = (key: string, pr = '') => `<w:r>${pr}<w:fldChar w:fldCharType="begin"/></w:r><w:r>${pr}<w:instrText xml:space="preserve"> ${escA(docInstr(key))} </w:instrText></w:r><w:r>${pr}<w:fldChar w:fldCharType="separate"/></w:r>${t('имя', pr)}<w:r>${pr}<w:fldChar w:fldCharType="end"/></w:r>`;
const p = (...x: string[]) => `<w:p w14:paraId="0000000A">${x.join('')}</w:p>`;
const tc = (...x: string[]) => `<w:tc><w:tcPr><w:tcW w:w="2000" w:type="dxa"/></w:tcPr>${x.join('')}</w:tc>`;
const tr = (...x: string[]) => `<w:tr>${x.join('')}</w:tr>`;
const tbl = (...x: string[]) => `<w:tbl><w:tblPr/><w:tblGrid><w:gridCol w:w="2000"/></w:tblGrid>${x.join('')}</w:tbl>`;
const pic = '<w:r><w:drawing><wp:inline><wp:docPr id="1" name="Рисунок"/></wp:inline></w:drawing></w:r>';
const body = [
  p(t('Шкаф '), f('it.tag', B), t(', ток '), f('it.[Номинальный ток] | unit; empty=dash')),
  // Метка, набранная руками и раздробленная Word на прогоны
  p(t('Проект {{pro'), '<w:proofErr w:type="spellStart"/>', t('ject.code}} и ', B), t('хвост')),
  p(f('#if count(it.links.КЛАПАН) > 0')), p(t('Есть клапаны: '), f('it.links.КЛАПАН.tag')), p(f('#else')), p(t('Клапанов нет')), p(f('/if')),
  p(t('Щит'), f('#if it.[Номинальный ток] > 50'), t(' силовой'), f('/if'), t('.')),
  p(f("#if it.tag = 'нет'"), t('лишнее'), f('/if')),
  tbl(tr(tc(p(t('№'))), tc(p(t('Тег'))), tc(p(t('Мощность')))),
    tr(tc(p(f("#row it.links; sort=row.tag; empty=Нагрузки нет"), f('n'))), tc(p(f('row.tag', B))), tc(p(f('row.[Мощность] | empty=dash')))),
    tr(tc(p(t('Итого'))), tc(p()), tc(p(f('sum(it.links.ВЕНТИЛЯТОР.[Мощность])')))),
    tr(tc(p(f('#show count(it.links) > 100'), t('Много'))), tc(p()), tc(p()))),
  p(f('#each it.links.ВЕНТИЛЯТОР')), p('<w:bookmarkStart w:id="5" w:name="z"/>', t('Вентилятор '), f('it.tag'), t(' от '), f('it.by.tag'), pic, '<w:bookmarkEnd w:id="5"/>'),
  tbl(tr(tc(p(f("#if it.[Мощность] > 10")), p(t('мощный')), p(f('/if'))))), p(f('/each')),
  p(f('#if it.tag = 5')), `<w:p><w:pPr><w:sectPr><w:pgSz w:w="16838" w:h="11906" w:orient="landscape"/></w:sectPr></w:pPr>${t('спрятанное')}</w:p>`, p(f('/if')),
  p('<w:hyperlink r:id="r1">', f('it.name'), '</w:hyperlink>', '<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText> DATE </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>', t('чужое поле'), '<w:r><w:fldChar w:fldCharType="end"/></w:r>'),
].join('');

async function build(inner: string, header = ''): Promise<Buffer> {
  const zip = await JSZip.loadAsync(await makeDocx());
  const old = await zip.file('word/document.xml')!.async('string');
  const root = /<w:document[^>]*>/.exec(old)![0];
  const sect = /<w:sectPr[\s\S]*<\/w:sectPr>|<w:sectPr[^>]*\/>/.exec(old)?.[0] || '<w:sectPr/>';
  zip.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n${root}<w:body>${inner}${sect}</w:body></w:document>`);
  if (header) zip.file('word/header1.xml', `<?xml version="1.0"?><w:hdr xmlns:w="x">${header}</w:hdr>`);
  return zip.generateAsync({ type: 'nodebuffer' });
}
const read = async (b: Buffer, part = 'word/document.xml') => parseXml(await (await JSZip.loadAsync(b)).file(part)!.async('string'));
const lines = (root: ReturnType<typeof parseXml>) => find(root, 'w:p').map((x) => find(x, 'w:t').map(textIn).join('')).filter(Boolean);

const main = async () => {
  const tpl = await build(body, p(f('project.code'), t(' лист '), f('doc.page')));
  const one = await fillDocx(tpl, at('el:1'), { onEmpty: 'stop' });
  const root = await read(one.bytes);
  eq('текст документа', lines(root), [
    'Шкаф ШУ-01, ток 63 А', 'Проект ПР-07 и хвост', 'Есть клапаны: КЛ-10', 'Щит силовой.',
    '№', 'Тег', 'Мощность', '1', 'В-01', '7,5', '2', 'В-02', '11', '3', 'КЛ-10', '—', 'Итого', '18,5',
    'Вентилятор В-01 от ШУ-01', 'Вентилятор В-02 от ШУ-01', 'мощный', 'Шкаф управления ШКВАЛ-1чужое поле',
  ]);
  eq('в каждой ячейке есть абзац, и он последний', find(root, 'w:tc').filter((c) => kids(c).at(-1)?.n !== 'w:p').length, 0);
  eq('номера рисунков разные', find(root, 'wp:docPr').map((x) => attr(x, 'id')), ['1', '2']);
  eq('закладка не повторяется', find(root, 'w:bookmarkStart').length, 1);
  eq('разрыв раздела уцелел', find(root, 'w:pgSz').some((x) => attr(x, 'w:orient') === 'landscape'), true);
  const fields = await listDocxFields(one.bytes);
  eq('значения стоят полями', fields.length > 10 && fields.every((x) => x.key.startsWith('@')), true);
  eq('жирный шрифт квадратика остался', fields.find((x) => x.text === 'ШУ-01')?.rPr, B);
  eq('значение и запись о нём совпадают', fields.every((x) => one.values.find((q) => `@${q.n}` === x.key)?.v === x.text), true);
  const hdr = await read(one.bytes, 'word/header1.xml');
  eq('колонтитул', lines(hdr), ['ПР-07 лист 1']);
  eq('номер страницы — поле Word', find(hdr, 'w:instrText').map(textIn).map((s) => s.trim()).at(-1), 'PAGE');
  const custom = await read(one.bytes, 'docProps/custom.xml');
  eq('те же значения свойствами файла', find(custom, 'property').length, one.values.length);
  const pack = await JSZip.loadAsync(one.bytes);
  eq('свойства объявлены', [(await pack.file('[Content_Types].xml')!.async('string')).includes('custom-properties'), (await pack.file('_rels/.rels')!.async('string')).includes('custom.xml')], [true, true]);

  const three = await fillDocx(tpl, at('el:3'), { onEmpty: 'stop' });
  const l3 = lines(await read(three.bytes));
  eq('пустой список — своя строка', l3.includes('Нагрузки нет') && l3.includes('Клапанов нет') && l3.includes('Щит.'), true);
  const two = await fillDocx(tpl, at('el:2'), { onEmpty: 'stop' });
  eq('угловые скобки и & в значениях', lines(await read(two.bytes)).some((x) => x.includes('В-03')), true);

  const all = await fillDocx(await build(tbl(tr(tc(p(f('#row items; merge=1; sort=row.system'), f('row.system'))), tc(p(f('row.tag')))))), at('el:1', { it: null, items: ['el:11', 'el:12', 'el:21'].map((k) => world.positions.get(k)!) }), { onEmpty: 'stop' });
  const rAll = await read(all.bytes);
  eq('ведомость по выбранным, одинаковое слито', [lines(rAll), find(rAll, 'w:vMerge').map((x) => attr(x, 'w:val'))], [['П1', 'В-01', 'В-02', 'П2', 'В-03'], ['restart', 'continue']]);
  const rows2 = await fillDocx(await build(tbl(tr(tc(p(f('#row it.links; rows=2'), f('row.tag')))), tr(tc(p(f('row.name')))))), at('el:2'), { onEmpty: 'stop' });
  eq('две строки на позицию', lines(await read(rows2.bytes)), ['В-03', 'Вентилятор & Ко <осевой>']);

  console.log('6. Осмотр шаблона');
  const scan = await scanDocx(tpl);
  eq('квадратики найдены', scan.chips.length, 28);
  eq('шаблон цел', scan.broken, []);
  eq('место квадратика', scan.chips.filter((c) => ['row.tag', 'it.by.tag', 'doc.page'].includes(c.raw)).map((c) => [c.raw, c.inRow, c.inEach, c.where]),
    [['row.tag', true, false, ''], ['it.by.tag', false, true, ''], ['doc.page', false, false, 'Верхний колонтитул']]);
  const badScan = await scanDocx(await build([p(f('#each it.links')), p(t('а')), p(t('а'), f('#if n > 1')), p(f('/if')), p(f('#row it.links'))].join('')));
  eq('непарное названо', badScan.broken.map((b) => b.text), [
    'У повтора нет конца', 'У условия нет конца в этом же абзаце. Начало и конец ставят либо в одной строке, либо каждый на своей',
    'Конец условия без начала', 'Повтор строки стоит не в таблице']);

  console.log(`\n${ok} прошло, ${fail} нет`);
  process.exit(fail ? 1 : 0);
};
main().catch((e) => { console.error(e); process.exit(1); });
