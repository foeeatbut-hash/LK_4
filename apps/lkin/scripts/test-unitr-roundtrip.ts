/** Регрессии выгрузки UniTR. Запуск: npx tsx scripts/test-unitr-roundtrip.ts */
import { deepStrictEqual, equal, ok } from 'node:assert/strict';
import { buildUnitrInstall, unitrText, type UnitrInstall, type UnitrNode } from '../e3/unitrJson';
import type { E3Solution } from '../e3/solutionTypes';

function solution(mainClass: string, name: string, extra: Partial<E3Solution> = {}): E3Solution {
  return {
    id: name, mainClass, subclass: '', short: '', name, description: '', pdf: '', e3p: '', twoLevel: false,
    inCad: false, items: '', symbols: '', note: '', features: {}, featuresConfirmed: true, ...extra,
  };
}

const filter = solution('Фильтр', 'ФВД');
const left = solution('Фильтры', 'ФВД_Влево');
const recup = solution('Теплоутилизатор', 'Рекуператор', { twoLevel: true, features: { 'recup.type': 'ТР' } });
const heater = solution('Воздухонагреватель', 'ТО', { features: { 'heater.type': 'ТО' }, description: 'Электрический привод клапана' });
const book = { solutions: [solution('Клапан', left.name), filter, left, recup, heater, solution('Начало установки', 'Начало_1УР', { removed: true })] };
const tag = '13110-00-AHU-001A';
const node = (order: number, cls: string, s: E3Solution, more: Partial<UnitrNode> = {}): UnitrNode =>
  ({ order, cls, id: String(order), name: s.name, solution: s, ...more });

const exhaust = { line: 'exhaust' as const };
const nodes = [
  node(5, 'ФИЛЬТР', left, exhaust),
  node(1, 'ФИЛЬТР', filter),
  node(3, 'РЕКУПЕРАТОР', recup),
  node(2, 'ФИЛЬТР', filter, exhaust),
  node(4, 'НАГРЕВАТЕЛЬ', heater),
];
const { install, warnings } = buildUnitrInstall(tag, nodes, book);
const parsed: UnitrInstall = JSON.parse(unitrText(install));
deepStrictEqual(parsed, install);
equal(parsed.InstallCode, tag);
equal(parsed.Line1.length, parsed.Line2.length);
deepStrictEqual(parsed.Line1.map((x) => x.EquipmentTag), ['', 'Fp1', 'ТР', 'ТО', null]);
deepStrictEqual(parsed.Line2.map((x) => x.EquipmentTag), [null, 'Fv2', null, 'Fv1', null]);
equal(parsed.Line2[3].MainClass, 'Фильтры');
equal(parsed.Line2[3].SchemaName, left.name);
ok(!warnings.some((w) => /Влево_Влево/.test(w)));
equal(parsed.Line1[2].IsTwoStory, true);
equal(parsed.Line2[2].IsTwoStory, false);
equal(parsed.Line2[2].SchemaName, parsed.Line1[2].SchemaName);

const single = buildUnitrInstall(tag, [nodes[2]], book);
equal(single.install.UseLine2, true);
equal(single.install.Line2.length, 3);
ok(single.warnings.some((w) => w.includes('нет отдельных решений вытяжки')));

const stale = buildUnitrInstall(tag, [
  node(1, 'ФИЛЬТР', filter),
  node(2, 'ФИЛЬТР', { ...left, removed: true }, { parentId: '1', tag: 'OLD' }),
  node(3, 'КЛАПАН', solution('Клапан', ' '), { tag: 'EMPTY' }),
], book);
deepStrictEqual(stale.install.Line1.map((x) => x.SchemaName), ['Начало_1УР', 'ФВД', 'Конец_1УР']);
for (const id of ['OLD', 'EMPTY', 'Начало_1УР']) ok(stale.warnings.some((w) => w.includes(id)));

const water = solution('Воздухоохладитель', 'ХО_КРАБ/ВКИ_КПР24', { short: 'ХО', description: 'ККБ' });
equal(buildUnitrInstall(tag, [node(1, 'ОХЛАДИТЕЛЬ', water)], book).install.Line1[1].EquipmentTag, 'ХО');

const assembly = [
  node(1, 'НАГРЕВАТЕЛЬ', heater, { tag: 'HT-01' }),
  node(2, 'ОБВЯЗКА', solution('Узел регулирующий', 'УР', { description: 'Вектор' }), { parentId: '1', projectTags: ['UR-01', 'UR-02', 'UR-02'] }),
  node(3, 'ФИЛЬТР', filter, { tag: 'Подпись', projectTags: [] }),
];
const plain = buildUnitrInstall(tag, assembly, book).install;
const withTags = buildUnitrInstall(tag, assembly, book, { includeProjectTags: true }).install;
equal(plain.Line1[1].Description, 'Вектор');
equal(withTags.Line1[1].Description, 'Вектор — Тег: UR-01, UR-02, HT-01');
equal(withTags.Line1[1].EquipmentTag, 'ТО');
equal(withTags.Line1[2].Description, '');
console.log('UniTR: сериализация, встречные потоки, общие секции, проектные теги и снятые решения проверены.');
