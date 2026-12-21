/** npx tsx scripts/test-verosa-transfer.ts [путь к 3700-A01-HU-001B.XML] */
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { VEZA_SAMPLE_XML } from './fixtures/veza';
import { parseVezaXml } from '../server/vezaXml';
import { distribute, tagPhrasesOf } from '../equipment/notes';
import { PERMISSIVE_TAG_POLICY } from '../equipment/tagPolicy';
import { decodeEquipmentSourceXml, matchesEquipmentSourceFilename } from '../equipment/sourceXml';
import { buildUnitrInstall, componentTagIndex, unitrText } from '../e3/unitrJson';
import type { E3Solution } from '../e3/solutionTypes';

const opts = { policy: { ...PERMISSIVE_TAG_POLICY, prefixes: ['OTHER'] } };
const parse = (src: string) => parseVezaXml(src, () => 'ПРОЧЕЕ', opts);
for (const tag of ['K-22', 'X', 'PROJECT-ABC', 'ВЕНТ-5', '710-AH-1', '123-45-67']) {
  const text = '"См. модель A-22", Тег: ' + tag + '\r\nТег двигатель=M-33; TAG привод: ACT-U';
  assert.deepEqual(tagPhrasesOf(text, opts).map(p => p.tags), [[tag], ['M-33'], ['ACT-U']]);
}
assert.equal(tagPhrasesOf('Приложение IV - Спецификация КИП и перечень TAG').length, 0);
const check = distribute('Тег клапан: V-1, V-1, V-2', [
  { role: 'КЛАПАН', key: 'first', order: 0 }, { role: 'КЛАПАН', key: 'second', order: 1 },
]);
assert.deepEqual(check.assignments.map(a => a.slotKey), ['first', '', 'second']);
assert.equal(check.assignments[1].verdict, 'invalid');
assert.equal(matchesEquipmentSourceFilename('13110-00-AHU-001A (241061914-КОМ).XML','094-13110-00-AHU-001A'),true);
assert.equal(matchesEquipmentSourceFilename('13110-00-AHU-001B (241061914-КОМ).XML','094-13110-00-AHU-001A'),false);
assert.equal(decodeEquipmentSourceXml(Buffer.concat([Buffer.from('<?xml version="1.0" encoding="windows-1251"?>'), Buffer.from([0xd2,0xe5,0xe3])]))?.endsWith('Тег'),true);
const withUnitTag = VEZA_SAMPLE_XML.replace('proReportPropGroup="ptgPARAMETERS" proReportPropType="ptUnitName" proReportPropValue="PR-01-AS-001"', 'proReportPropGroup="ptgMEMOES" proReportPropType="ptMemoItems" proReportPropValue="Тег установки: ZONE-A"');
assert.equal(parse(withUnitTag).units[0].name, 'PR-01-AS-001');
assert.equal(parse(withUnitTag.replace('proUnitName="PR-01-AS-001"', 'proUnitName=""')).units[0].name, 'ZONE-A');
const src = VEZA_SAMPLE_XML.replace('Таг-номер вентилятор PR-01-BL-001A, PR-01-BL-002A',
  'Тег вентилятор: SKY-7, FAN-X; Тег двигатель: EM-01, MOTOR-B');
const blocks = parse(src).units.flatMap(u => u.monoblocks.flatMap(m => m.blocks));
assert.deepEqual(blocks.filter(b => b.role === 'ВЕНТИЛЯТОР').map(b => b.tags?.[0]), ['SKY-7', 'FAN-X']);
assert.deepEqual(blocks.filter(b => b.role === 'ДВИГАТЕЛЬ').map(b => b.tags?.[0]), ['EM-01', 'MOTOR-B']);
const limited = parse(src.replace('<N72 cfnAmount="2">','<N72 cfnAmount="1">').replace('<N74 cfnAmount="2"/>','<N74 cfnAmount="1"/>').replace(', FAN-X','').replace(', MOTOR-B',''));
assert.equal(limited.units.flatMap(u=>u.monoblocks.flatMap(m=>m.blocks)).filter(b=>b.role==='ДВИГАТЕЛЬ').length,1);
const index = componentTagIndex([
  {id:'a',parentId:'b',cls:'ДВИГАТЕЛЬ',tags:['EM-01']}, {id:'b',parentId:'c',cls:'БЛОК',tags:[]},
  {id:'x',parentId:'x',cls:'ДАТЧИК',tags:['PT-X']},
],new Set(['c']));
assert.deepEqual(index.byOwner.get('c'),['ДВИГАТЕЛЬ: EM-01']);
assert.deepEqual(index.unmatched,['ДАТЧИК: PT-X']);
if (process.argv[2]) {
  const xml = readFileSync(process.argv[2], 'utf8');
  const original = 'Освещение внутри блока не устанавливать';
  assert.ok(xml.includes(original));
  const modified = xml.replace(original, original + '&quot;,&quot;Тег: FLT-22&quot;,&quot;Тег датчик: DP-XY');
  const result = parse(modified);
  assert.equal(result.units.length, 1);
  const unit = result.units[0];
  assert.equal(unit.monoblocks.length, 7);
  const all = unit.monoblocks.flatMap(m => m.blocks);
  const filter = all.find(b => b.name === '5.2')!;
  const sensor = all.find(b => b.name === '5.2/датчик1')!;
  assert.ok(filter.note?.includes(original));
  assert.deepEqual(filter.tags, ['FLT-22']);
  assert.deepEqual(sensor.tags, ['DP-XY']);
  const parts = componentTagIndex([{id:sensor.name,parentId:filter.name,cls:'ДАТЧИК',tags:sensor.tags!}],new Set([filter.name]));
  const sol = {id:'test', mainClass:'Фильтры', subclass:'Фильтр', name:'Фильтр_ФВД', description:'Фильтр',features:{}} as E3Solution;
  const { install } = buildUnitrInstall(unit.name, [{ id:filter.name, name:filter.title, cls:'ФИЛЬТР', order:1, line:'exhaust',
    solution:sol, projectTags:filter.tags, componentTags:parts.byOwner.get(filter.name) }],{solutions:[sol]},{includeProjectTags:true});
  const row = JSON.parse(unitrText(install)).Line2.find((x: {SchemaName:string})=>x.SchemaName===sol.name);
  assert.equal(row.EquipmentTag,'Fv1');
  assert.equal(row.Description,'Фильтр — Тег: FLT-22 — ДАТЧИК: DP-XY');
  console.log(unit.name, all.length, row);
}
console.log('Проверки передачи тегов ВЕРОСА → UniTR пройдены');

