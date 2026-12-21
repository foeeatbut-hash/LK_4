/**
 * «Оборудование»: кнопки привязки тега к позиции — только при двух правах.
 *
 * Сервер (server/permRoutes.ts, server/routes/equipmentEdit.ts — находка E2)
 * пускает привязку, отвязку и «завести и привязать» только при «Правке
 * характеристик оборудования» и «Создании и правке тегов». Окно показывало
 * «+ тег», «×» и «Привязать тег…» всем, и человек с одним правом получал отказ
 * уже после нажатия (V2, G4). Набор проверяет:
 *  1. lib/equipmentTagAccess.ts: кнопки только при обоих правах, подсказка — при одном;
 *  2. те же два права требует таблица прав сервера для всех трёх маршрутов привязки;
 *  3. экран не передаёт обработчики привязки без проверки (чтение исходника):
 *     Equipment.tsx, BlockCard, EquipmentUnitOverview прячут кнопки без обработчика.
 *
 * Запуск: npx tsx scripts/test-equipment-tag-access.ts
 */
import fs from 'node:fs';
import path from 'node:path';
import { equipmentTagAccess, EQUIPMENT_TAG_PERMS } from '../src/lib/equipmentTagAccess';
import { permRuleFor } from '../server/permRoutes';

let failed = 0;
const ok = (name: string, cond: boolean, detail?: unknown) => {
  if (cond) console.log('  ✓', name);
  else { failed++; console.error('  ✗', name, detail === undefined ? '' : JSON.stringify(detail)); }
};
const on = { enabled: true, until: null };
const engineer = (perms: string[]) => ({
  role: 'ENGINEER', isActive: true, rolePermissions: {}, permissions: Object.fromEntries(perms.map(p => [p, on])),
});

console.log('1. Кому показываются кнопки привязки');
{
  const both = equipmentTagAccess(engineer(['equipment.manage', 'tags.manage']));
  ok('оба права — кнопки есть, подсказки нет', both.canBind && both.hint === '', both);
  const eqOnly = equipmentTagAccess(engineer(['equipment.manage']));
  ok('только правка оборудования — кнопок нет', !eqOnly.canBind, eqOnly);
  ok('…и подсказка называет недостающее право тегов', eqOnly.hint.includes('«Создание и правка тегов»'), eqOnly.hint);
  const tagsOnly = equipmentTagAccess(engineer(['tags.manage']));
  ok('только правка тегов — кнопок нет, подсказка про оборудование', !tagsOnly.canBind && tagsOnly.hint.includes('«Правка характеристик оборудования»'), tagsOnly);
  const none = equipmentTagAccess(engineer([]));
  ok('ни одного права — кнопок нет и подсказки нет (только чтение)', !none.canBind && none.hint === '', none);
  ok('без пользователя — кнопок нет', !equipmentTagAccess(null).canBind);
  ok('владелец — кнопки есть', equipmentTagAccess({ role: 'OWNER' }).canBind);
  ok('администратор — кнопки есть', equipmentTagAccess({ role: 'ADMIN' }).canBind);
  ok('отключённый профиль с обоими правами — кнопок нет',
    !equipmentTagAccess({ ...engineer(['equipment.manage', 'tags.manage']), isActive: false }).canBind);
}

console.log('2. Окно требует те же права, что сервер');
{
  const want = [...EQUIPMENT_TAG_PERMS].sort().join(',');
  const routes: Array<[string, string, unknown]> = [
    ['POST', '/api/components/c1/tags/t1', {}],
    ['DELETE', '/api/components/c1/tags/t1', undefined],
    ['POST', '/api/equipment/component/c1/tag', { identifier: 'X' }],
  ];
  for (const [method, route, body] of routes) {
    const rule = permRuleFor(method, route, body);
    const perms = rule ? [rule.perm, ...(rule.also || []).map(a => a.perm)].sort().join(',') : '';
    ok(`${method} ${route.replace(/c1|t1/g, ':id')}: ${perms}`, perms === want, perms);
  }
}

console.log('3. Экран прячет кнопки без обоих прав');
{
  const root = path.resolve(import.meta.dirname, '..');
  const read = (f: string) => fs.readFileSync(path.join(root, f), 'utf8');
  const screen = read('src/screens/Equipment.tsx');
  const passed = [...screen.matchAll(/on(PickTag|UnlinkTag)=\{([^\n]*)/g)].map(m => m[0]);
  ok('обработчики привязки передаются в 3 места (дерево, панель, карточка)', passed.filter(p => p.startsWith('onPickTag')).length === 3, passed);
  ok('каждый — только при tagAccess.canBind', passed.length > 0 && passed.every(p => p.includes('tagAccess.canBind ?')), passed);
  ok('подсказка передаётся в карточку', /tagBindHint=\{tagAccess\.hint\}/.test(screen));
  const card = read('src/components/equipment/BlockCard.tsx');
  ok('BlockCard: «+ тег» и «×» — только с обработчиком', /\{onPickTag && <button/.test(card) && /\{onUnlinkTag && <button/.test(card));
  const overview = read('src/components/equipment/EquipmentUnitOverview.tsx');
  ok('EquipmentUnitOverview: «+ тег» и «×» — только с обработчиком', /\{onPickTag && <button/.test(overview) && /\{onUnlinkTag && <button/.test(overview));
  const tree = read('src/components/equipment/PositionTree.tsx');
  ok('PositionTree: «Привязать тег…» — только с обработчиком', /\{onPickTag && \(/.test(tree));
}

if (failed) { console.error(`\n✗ Не прошло: ${failed}`); process.exit(1); }
console.log('\n✓ Все проверки прошли');
