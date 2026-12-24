/** Файлы настоящего стола значками: имена, ярлыки, скрытое, выделение, ходьба стрелками */
import assert from 'node:assert/strict';
import { deskFiles, deskRoots, freeName, isShortcut, renamedTo, trimCells } from '../src/lib/deskFiles';
import { clickSelection, neighbour } from '../src/lib/deskSelection';
import { nextToWake, openingLog } from '../src/lib/windowWaking';

let n = 0;
const same = (what: string, got: unknown, want: unknown) => { assert.deepEqual(got, want, what); n++; };
const entry = (name: string, more: any = {}) => ({ name, relativePath: name, kind: 'file', size: 1, modifiedAt: '', ...more }) as any;
const root = (id: string, kind: string) => ({ id, kind, name: id, available: true }) as any;

const roots = deskRoots([root('c', 'drive'), root('d', 'desktop'), root('p', 'publicDesktop')]);
same('стол — личная и общая папки', roots.map((r) => [r.root.id, r.shared]), [['d', false], ['p', true]]);
const files = deskFiles([
  { ...roots[0], entries: [entry('Отчёт.docx'), entry('desktop.ini'), entry('~$Отчёт.docx'), entry('тайна.txt', { hidden: true }), entry('Проект', { kind: 'directory' }), entry('Excel.lnk')] },
  { ...roots[1], entries: [entry('Excel.lnk')] },
]);
same('скрытого и служебного нет, расширения ярлыка не видно', files.map((f) => f.name), ['Отчёт.docx', 'Проект', 'Excel', 'Excel']);
same('одинаковые имена на двух столах — разные значки', new Set(files.map((f) => f.id)).size, 4);
same('папка остаётся папкой', files[1].kind, 'folder');
same('ярлык узнаётся', [isShortcut(files[2].entry), isShortcut(files[0].entry)], [true, false]);
same('расширение ярлыка возвращается', renamedTo(files[2].entry, ' Таблицы '), 'Таблицы.lnk');
same('у файла — как набрали', renamedTo(files[0].entry, 'Итог.docx'), 'Итог.docx');
same('пустое имя остаётся пустым', renamedTo(files[2].entry, '  '), '');
same('занятое имя', freeName('Документ.docx', ['документ.DOCX', 'Документ (2).docx']), 'Документ (3).docx');
same('у папки точка не расширение впереди', freeName('.git', ['.git']), '.git (2)');
same('места лишних забываются, нынешние — нет', Object.keys(trimCells({ a: 1, b: 2, c: 3 }, ['a'], 2)), ['a', 'c']);

const order = ['a', 'b', 'c', 'd'];
const no = { ctrl: false, shift: false };
same('нажатие — один', clickSelection({ ids: ['a', 'b'], anchor: 'a' }, order, 'c', no), { ids: ['c'], anchor: 'c' });
same('Ctrl снимает', clickSelection({ ids: ['a', 'b'], anchor: 'a' }, order, 'b', { ctrl: true, shift: false }).ids, ['a']);
same('Shift — от прежнего, в обе стороны', clickSelection({ ids: ['c'], anchor: 'c' }, order, 'a', { ctrl: false, shift: true }), { ids: ['a', 'b', 'c'], anchor: 'c' });
same('исчезнувшее начало не мешает', clickSelection({ ids: [], anchor: 'нет' }, order, 'b', { ctrl: false, shift: true }).ids, ['b']);

const cells = new Map([['a', { col: 0, row: 0 }], ['b', { col: 0, row: 3 }], ['c', { col: 2, row: 0 }]]);
same('вниз — через пустоту', neighbour(cells, 'a', 'ArrowDown'), 'b');
same('вправо', neighbour(cells, 'a', 'ArrowRight'), 'c');
same('за краем никого', neighbour(cells, 'a', 'ArrowLeft'), null);
same('ничего не выбрано — первый', neighbour(cells, null, 'ArrowDown'), 'a');

const wins = [{ id: 'low', z: 1, minimized: false }, { id: 'min', z: 9, minimized: true }, { id: 'top', z: 5, minimized: false }];
same('первым просыпается верхнее', nextToWake(wins, new Set(), new Set()), 'top');
same('потом остальные', nextToWake(wins, new Set(['top']), new Set()), 'low');
same('не ответившее в прошлый раз и свёрнутое ждут', nextToWake(wins, new Set(['top']), new Set(['low'])), null);
const mem = new Map<string, string>();
const store = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => { mem.set(k, v); }, removeItem: (k: string) => { mem.delete(k); } };
const first = openingLog(store, 'k');
first.begin('x'); first.begin('y'); first.done('x');
same('повисло на y — следующий запуск об этом знает', openingLog(store, 'k').stuck(), ['y']);
same('и спрашивает один раз', openingLog(store, 'k').stuck(), []);
first.begin('z'); first.clear();
same('ушли сами — подозревать некого', openingLog(store, 'k').stuck(), []);
console.log(`✓ файлы стола: ${n} проверок`);
