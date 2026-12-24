/** Зеркало стола без браузера: свои действия поверх опоздавших списков, те же объекты, места значков Windows. */
import assert from 'node:assert/strict';
import { DeskPatches, keepSame, windowsCells } from '../src/lib/deskMirror';
import { deskFile } from '../src/lib/deskFiles';
import { layout } from '../src/lib/desktop';

let passed = 0;
const check = (label: string, ok: unknown) => { assert.ok(ok, label); passed++; console.log(`✓ ${label}`); };
const file = (name: string, size = 1) => deskFile({ name, relativePath: name, kind: 'file', size, modifiedAt: '2026-01-01T00:00:00Z', fileId: name, storage: 'windows', linked: false }, 'desktop', false);
const names = (list: { name: string }[]) => list.map((i) => i.name).join();

const before = [file('а'), file('б')];
check('ничего не изменилось — тот же список', keepSame(before, [file('а'), file('б')]) === before);
const after = keepSame(before, [file('а'), file('б', 2)]);
check('изменился один — остальные те же объекты', after[0] === before[0] && after[1] !== before[1]);
check('удалённый пропал', names(keepSame(before, [file('б')])) === 'б');

const p = new DeskPatches();
const early = p.begin();
const gone = p.add([{ id: 'my:а', put: null }]);
check('убираемый скрыт сразу', names(p.apply(before)) === 'б');
const during = p.begin();
check('список, начатый во время удаления, его не возвращает', names(p.apply(before, during)) === 'б');
gone.done();
check('и список, начатый раньше ответа, тоже', names(p.apply(before, early)) === 'б');
check('первый список после ответа показывает правду диска', names(p.apply(before, p.begin())) === 'а,б');
const refused = p.add([{ id: 'my:а', put: null }]); refused.undo();
check('Windows отказала — значок на месте', names(p.apply(before)) === 'а,б');
const stale = p.begin();
p.add([{ id: 'my:в', put: file('в') }], true);
check('созданный виден поверх опоздавшего списка', names(p.apply(before, stale)) === 'а,б,в');
check('и не дублируется, когда список его узнал', names(p.apply([...before, file('в')], stale)).split(',').filter((n) => n === 'в').length === 1);

const cells = windowsCells({ step: { x: 100, y: 100 }, area: { w: 1000, h: 800 }, items: [
  { name: 'а', root: 'desktop', x: 221, y: 102 }, { name: 'б', root: 'desktop', x: 215, y: 110 }, { name: 'в', root: 'desktop', x: 1500, y: 0 }, { name: 'г', root: 'desktop', x: -300, y: 0 },
] }, (i) => `my:${i.name}`);
check('место Windows стало клеткой', cells['my:а'].col === 2 && cells['my:а'].row === 1);
check('второй в той же клетке, соседний монитор и край — без места', Object.keys(cells).length === 1);
check('раскладки нет — и мест нет', !Object.keys(windowsCells(null, () => 'x')).length);

const area = { w: 1000, h: 800 }, size = { w: 100, h: 100 };
const placed = layout(before, { 'my:б': { col: 5, row: 5 } }, area, size, [{ 'my:а': { col: 5, row: 5 }, 'my:б': { col: 1, row: 1 } }]);
check('поставленное человеком главнее места Windows', placed.cells.get('my:б')!.col === 5 && placed.cells.get('my:а')!.col === 0);
const first = layout(before, {}, area, size);
const second = layout([file('а0'), ...before], {}, area, size, [{}, Object.fromEntries(first.cells)]);
check('новый файл соседей не сдвигает', before.every((i) => JSON.stringify(first.cells.get(i.id)) === JSON.stringify(second.cells.get(i.id))));
console.log(`✓ зеркало стола: ${passed} проверок`);
