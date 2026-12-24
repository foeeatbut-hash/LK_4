import { clipboardAction, needsPaths } from '../src/components/files/explorerOperationLogic';

let passed = 0; let failed = 0;
function eq(name: string, actual: unknown, expected: unknown) {
  if (JSON.stringify(actual) === JSON.stringify(expected)) { passed++; console.log('✓', name); }
  else { failed++; console.error('✗', name, '\n   получено:', JSON.stringify(actual), '\n   ожидалось:', JSON.stringify(expected)); }
}

const free = { copy: false, move: false }, ctrl = { copy: true, move: false }, shift = { copy: false, move: true };
const at = (rootId: string) => ({ rootId, relativePath: 'x' });
eq('внутри одного места перетаскивание переносит', clipboardAction(at('desktop'), at('desktop'), free), 'move');
eq('Ctrl копирует, Shift переносит в любое место', [clipboardAction(at('desktop'), at('desktop'), ctrl), clipboardAction(at('desktop'), at('srv-shared'), shift)], ['copy', 'move']);
eq('разные места одного диска: перенос, как в Windows', clipboardAction(at('desktop'), at('documents'), free, ['C:\\Users\\Анна\\Desktop\\x', 'c:\\Users\\Анна\\Documents']), 'move');
eq('другой диск: копия', clipboardAction(at('desktop'), at('drive-d'), free, ['C:\\x', 'D:\\']), 'copy');
eq('одна сетевая папка: перенос, другая: копия', [clipboardAction(at('net-1'), at('net-2'), free, ['\\\\srv\\a\\x', '\\\\SRV\\a']), clipboardAction(at('net-1'), at('net-2'), free, ['\\\\srv\\a\\x', '\\\\srv\\b'])], ['move', 'copy']);
eq('пути не узнали: копия, исходник цел', clipboardAction(at('desktop'), at('documents'), free), 'copy');
eq('между компьютером и программой: копия без вопроса о путях', [clipboardAction(at('desktop'), at('srv-shared'), free), needsPaths(at('desktop'), at('srv-shared'), free)], ['copy', false]);
eq('пути нужны только для разных мест компьютера без клавиш', [needsPaths(at('desktop'), at('documents'), free), needsPaths(at('desktop'), at('desktop'), free), needsPaths(at('desktop'), at('documents'), ctrl)], [true, false, false]);

console.log(`\nИтог: ${passed} успешно, ${failed} ошибок`);
if (failed) process.exitCode = 1;
