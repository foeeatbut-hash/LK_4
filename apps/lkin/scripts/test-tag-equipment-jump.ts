/**
 * Переход «тег → позиция оборудования» и обратно (задание TAG, часть 2).
 *
 * Дефект LK_3: карточка тега («Характеристики оборудования») и список позиций в панели
 * тега вели на /equipment?component=<id>, а «Оборудование» понимало только ?element= и
 * ?system= — раздел открывался пустым. Обратного пути из позиции в карточку тега не было.
 *
 * Здесь — чистая часть (адреса и их разбор) и проверка исходников, что экраны ими
 * пользуются: браузера в наборе нет. Живую проверку на экране даёт владельцу набор
 * *-ui (см. отчёт TAG).
 *
 * Запуск: npx tsx scripts/test-tag-equipment-jump.ts
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { equipmentHrefOf, readEquipmentJump, tagCardHrefOf, TAG_JUMP_TEXT } from '../src/components/tagging/TagJumpStrip';

let n = 0;
const check = (label: string, cond: unknown, got?: unknown) => {
  assert.ok(cond, `${label}${got === undefined ? '' : `: ${JSON.stringify(got)}`}`);
  n++;
  console.log(`✓ ${label}`);
};
const src = (p: string) => fs.readFileSync(p, 'utf8');

const href = equipmentHrefOf('EQ-1/бл 1', 'TAG-7');
const q = new URLSearchParams(href.split('?')[1]);
check('адрес позиции несёт позицию и тег, откуда пришли', href.startsWith('/equipment?') && q.get('component') === 'EQ-1/бл 1' && q.get('fromTag') === 'TAG-7', href);
check('разбор: ?component= понимается', readEquipmentJump(q).componentId === 'EQ-1/бл 1' && readEquipmentJump(q).fromTagId === 'TAG-7');
check('разбор: старый ?element= понимается так же', readEquipmentJump(new URLSearchParams('element=E2')).componentId === 'E2');
check('без тега — без fromTag', !new URLSearchParams(equipmentHrefOf('E3').split('?')[1]).has('fromTag'));
const back = new URLSearchParams(tagCardHrefOf('TAG-7').split('?')[1]);
check('«← К тегу» ведёт в «Теги» с id тега и открытой карточкой', tagCardHrefOf('TAG-7').startsWith('/registry?') && back.get('tag') === 'TAG-7' && back.get('card') === '1');
check('тексты «снята», «не найдена», «не привязан» понятны и разные', new Set(Object.values(TAG_JUMP_TEXT)).size === 3 && /снята/.test(TAG_JUMP_TEXT.removed) && /не найдена/.test(TAG_JUMP_TEXT.missing) && /не привязан/.test(TAG_JUMP_TEXT.unbound));

const eq = src('src/screens/Equipment.tsx');
check('«Оборудование» читает адрес через readEquipmentJump (component и element)', /readEquipmentJump\(searchParams\)/.test(eq));
check('«Оборудование» снимает component и fromTag после перехода', /next\.delete\('component'\)/.test(eq) && /next\.delete\('fromTag'\)/.test(eq));
check('«Оборудование» говорит о снятой и удалённой позиции', /problem: 'missing'/.test(eq) && /'removed'/.test(eq));
check('«Оборудование» показывает строку перехода с «← К тегу»', /<TagJumpStrip/.test(eq) && /tagCardHrefOf\(tagId\)/.test(eq));
const card = src('src/components/registry/TagCardModal.tsx');
check('карточка тега ведёт по equipmentHrefOf с id тега', /equipmentHrefOf\(position\.id, tag\.id\)/.test(card) && !/\/equipment\?component=\$\{/.test(card));
check('карточка тега без позиций говорит «не привязан»', /TAG_JUMP_TEXT\.unbound/.test(card));
const panel = src('src/components/TagNavigationPanel.tsx');
check('панель тега ведёт по equipmentHrefOf', /equipmentHrefOf\(component\.id, tag\.id\)/.test(panel));
const reg = src('src/screens/Registry.tsx');
check('«Теги» открывают карточку по ?tag=<id>&card=1', /params\.get\('card'\) === '1'/.test(reg) && /tagsById\[byCode\.trim\(\)\]/.test(reg) && /if \(wantsCard\) setEditingTag/.test(reg));

console.log(`\nВСЕ ПРОВЕРКИ ПРОЙДЕНЫ (${n})`);
