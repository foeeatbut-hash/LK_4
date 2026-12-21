/**
 * Приточно-вытяжная установка, выгруженная ВЕРОСА двумя «установками» одного
 * заказа (3700-A01-HU-001A, декабрь 2026): приточная часть без обозначения,
 * вытяжная — с ним. Разбор собирает их в одну установку с тегом, а каждая
 * позиция несёт назначение своей части — по нему схема E3 и UniTR кладут её
 * на линию притока или вытяжки. Две приточные установки одного исполнения
 * при этом не сливаются.
 *
 * Запуск: npx tsx scripts/test-veza-xml-parts.ts
 */
import { parseVezaXml, VEZA_LINE_GROUP, VEZA_LINE_KEY } from '../server/vezaXml';
import { detectEquipType } from '../server/equipmentParser';

let failed = 0;
const ok = (name: string, cond: boolean, detail?: unknown) =>
  cond ? console.log('  ✓', name) : (failed++, console.error('  ✗', name, detail === undefined ? '' : JSON.stringify(detail).slice(0, 300)));

/** Выгрузка из двух частей; `dir2` — назначение второй части, `name1` — обозначение первой */
function xml(dir1: string, dir2: string, name1 = '', front2 = 'ВЕРОСА-600-333-07-21-УХЛ3'): string {
  const item = (id: number, type: string, value: string) =>
    `<N${id} cfnName="Элемент отчета ptgPARAMETERS.${type}" cfnAmount="1" cfnLevel="caePropCollectionItem" cfnElement="cadReportCollectionItem" proReportPropGroup="ptgPARAMETERS" proReportPropType="${type}" proReportPropValue="${value}" proMeasureUnit="unNone"/>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<Root>
  <Elements>
    <N1 cfnName="Заказы" cfnAmount="1" cfnLevel="caeFolder" cfnElement="cadOrdersFolder"/>
    <N2 cfnName="Заказ 1" cfnAmount="1" cfnLevel="caeFolder" cfnElement="cadOrderFolder"/>
    <N3 cfnName="Установки" cfnAmount="1" cfnLevel="caeFolder" cfnElement="cadUnitsFolder"/>
    <N4 cfnName="Установка 1" cfnAmount="1" cfnLevel="caeFolder" cfnElement="cadUnitFolder" proFrontType="frVerosa600_333" proFrontName="ВЕРОСА-600-333-07-21-УХЛ3" proUnitName="${name1}"/>
    <N5 cfnName="Установка 2" cfnAmount="1" cfnLevel="caeFolder" cfnElement="cadUnitFolder" proFrontType="frVerosa600_333" proFrontName="${front2}" proUnitName="3700-A01-HU-001A"/>
    <N6 cfnName="Коллекция элементов отчета установка" cfnAmount="1" cfnLevel="caePropCollection" cfnElement="cadReportCollection" proReportLevel="UnitItem"/>
    ${item(7, 'ptAIRDirect', dir1)}
    ${item(8, 'ptAIRDirect', dir2)}
    <N10 cfnName="Моноблоки 1" cfnAmount="1" cfnLevel="caeFolder" cfnElement="cadMonoblocksFolder"/>
    <N11 cfnName="Моноблок 1" cfnAmount="1" cfnLevel="caeFolder" cfnElement="cadMonoblockFolder"/>
    <N12 cfnName="Моноблок 2" cfnAmount="1" cfnLevel="caeFolder" cfnElement="cadMonoblockFolder"/>
    <N13 cfnName="Блоки 1" cfnAmount="1" cfnLevel="caeFolder" cfnElement="cadBlocksFolder"/>
    <N14 cfnName="Блок 1 Фильтр карманный" cfnAmount="1" cfnNote="1" cfnLevel="caeFolder" cfnElement="cadBlockFolder" proBlockType="Filter"/>
    <N15 cfnName="Блок 2 Вентилятор ВСК" cfnAmount="1" cfnNote="2" cfnLevel="caeFolder" cfnElement="cadBlockFolder" proBlockType="Fan"/>
  </Elements>
  <Structure>
    <N1 cfnAmount="1"><N2 cfnAmount="1"><N3 cfnAmount="1">
      <N4 cfnAmount="1"><N6 cfnAmount="1"><N7 cfnAmount="1"/></N6><N10 cfnAmount="1"><N11 cfnAmount="1"><N13 cfnAmount="1"><N14 cfnAmount="1"/></N13></N11></N10></N4>
      <N5 cfnAmount="1"><N6 cfnAmount="1"><N8 cfnAmount="1"/></N6><N10 cfnAmount="1"><N12 cfnAmount="1"><N13 cfnAmount="1"><N15 cfnAmount="1"/></N13></N12></N10></N5>
    </N3></N2></N1>
  </Structure>
</Root>`;
}

const lineOf = (b: { groups: { title: string; params: { key: string; value: string }[] }[] }) =>
  b.groups.find((g) => g.title === VEZA_LINE_GROUP)?.params.find((p) => p.key === VEZA_LINE_KEY)?.value;

console.log('1. Приток без обозначения + вытяжка с обозначением — одна установка');
{
  const r = parseVezaXml(xml('приток', 'вытяжка'), detectEquipType);
  ok('одна установка', r.units.length === 1, r.units.map((u) => u.name));
  const u = r.units[0];
  ok('имя и тег — обозначение', u.name === '3700-A01-HU-001A' && JSON.stringify(u.tags) === '["3700-A01-HU-001A"]', [u.name, u.tags]);
  ok('моноблоки обеих частей по порядку файла', u.monoblocks.map((m) => m.name).join(',') === 'Моноблок 1,Моноблок 2', u.monoblocks.map((m) => m.name));
  const blocks = u.monoblocks.flatMap((m) => m.blocks);
  ok('позиции притока размечены', lineOf(u.monoblocks[0].blocks[0]) === 'приток', u.monoblocks[0].blocks[0].groups);
  ok('позиции вытяжки размечены', lineOf(u.monoblocks[1].blocks[0]) === 'вытяжка');
  ok('размечены все позиции', blocks.every((b) => lineOf(b)), blocks.map((b) => [b.name, lineOf(b)]));
  ok('параметры частей не перепутаны', u.groups.some((g) => g.title === 'Параметры установки (приток)') && u.groups.some((g) => g.title === 'Параметры установки (вытяжка)'), u.groups.map((g) => g.title));
  ok('в примечании сказано, из чего собрана', /«Установка 1» — приток, «Установка 2» — вытяжка/.test(u.note || ''), u.note);
}

console.log('\n2. Чего не сливать');
{
  ok('две приточные одного исполнения остаются двумя', parseVezaXml(xml('приток', 'приток'), detectEquipType).units.length === 2);
  ok('другое исполнение — две установки', parseVezaXml(xml('приток', 'вытяжка', '', 'ВЕРОСА-600-115-07-00-УХЛ3'), detectEquipType).units.length === 2);
  ok('обе с обозначением — две установки', parseVezaXml(xml('приток', 'вытяжка', '3700-A01-HU-001B'), detectEquipType).units.length === 2);
  ok('назначение не указано — две установки', parseVezaXml(xml('', 'вытяжка'), detectEquipType).units.length === 2);
  const single = parseVezaXml(xml('приток', 'приток'), detectEquipType).units;
  ok('отдельные установки разметки линии не получают', single.flatMap((u) => u.monoblocks.flatMap((m) => m.blocks)).every((b) => !lineOf(b)));
}

console.log('\n3. Уникальность с обеих сторон (E15)');
{
  // Третья часть — ещё одна безымянная приточная того же исполнения
  const three = xml('приток', 'вытяжка')
    .replace('<N10 cfnName="Моноблоки 1"', `<N16 cfnName="Установка 3" cfnAmount="1" cfnLevel="caeFolder" cfnElement="cadUnitFolder" proFrontType="frVerosa600_333" proFrontName="ВЕРОСА-600-333-07-21-УХЛ3" proUnitName=""/>
    <N17 cfnName="Элемент отчета ptgPARAMETERS.ptAIRDirect" cfnAmount="1" cfnLevel="caePropCollectionItem" cfnElement="cadReportCollectionItem" proReportPropGroup="ptgPARAMETERS" proReportPropType="ptAIRDirect" proReportPropValue="приток" proMeasureUnit="unNone"/>
    <N18 cfnName="Моноблок 3" cfnAmount="1" cfnLevel="caeFolder" cfnElement="cadMonoblockFolder"/>
    <N19 cfnName="Блок 3 Фильтр карманный" cfnAmount="1" cfnNote="3" cfnLevel="caeFolder" cfnElement="cadBlockFolder" proBlockType="Filter"/>
    <N10 cfnName="Моноблоки 1"`)
    .replace('</N5>\n', '</N5>\n      <N16 cfnAmount="1"><N6 cfnAmount="1"><N17 cfnAmount="1"/></N6><N10 cfnAmount="1"><N18 cfnAmount="1"><N13 cfnAmount="1"><N19 cfnAmount="1"/></N13></N18></N10></N16>\n');
  ok('образец из трёх частей собран', three.includes('<N16 cfnAmount="1">') && three.includes('cfnName="Установка 3"'));
  const r = parseVezaXml(three, detectEquipType);
  ok('две безымянные приточные к одной вытяжной не прилипают — три установки', r.units.length === 3, r.units.map((u) => u.name));
  ok('у вытяжной только свой моноблок', r.units.find((u) => u.name === '3700-A01-HU-001A')?.monoblocks.length === 1);
  // Имена блоков частей совпали бы: «1» у притока и «1» у вытяжки
  const clash = xml('приток', 'вытяжка').replace('cfnNote="2"', 'cfnNote="1"');
  ok('совпадение имён блоков частей — не сливаются', parseVezaXml(clash, detectEquipType).units.length === 2, parseVezaXml(clash, detectEquipType).units.map((u) => u.monoblocks.flatMap((m) => m.blocks.map((b) => b.name))));
}

if (failed) { console.error(`\nОшибок: ${failed}`); process.exit(1); }
console.log('\nВСЕ ТЕСТЫ ПРОЙДЕНЫ');
