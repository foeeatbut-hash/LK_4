/**
 * Проверки клавиш рабочего стола и окон.
 *
 * Здесь ошибка не видна глазом и не падает: сочетание, перехваченное не
 * вовремя, просто отнимает клавишу у того, кто печатает. Поэтому проверяется
 * прежде всего то, чего оболочка делать НЕ должна.
 */
import { deskAction, isTyping, nextInCycle } from '../src/lib/deskKeys';

let failed = 0;
const check = (name: string, cond: boolean, got?: unknown) => {
  if (cond) return;
  failed++;
  console.error(`  ✗ ${name}${got === undefined ? '' : ` — получили ${JSON.stringify(got)}`}`);
};

const empty = { typing: false };
const typing = { typing: true };

console.log('Пока печатают — окна не трогаем');
{
  check('Ctrl+F4 во время набора не закрывает', deskAction({ key: 'F4', ctrlKey: true }, typing) === null);
  check('Ctrl+Shift+N во время набора не наш', deskAction({ key: 'N', code: 'KeyN', ctrlKey: true, shiftKey: true }, typing) === null);
  check('Delete и буквы не наши никогда', deskAction({ key: 'Delete' }, empty) === null && deskAction({ key: 'd', code: 'KeyD' }, empty) === null);
  // Переключение окон — не правка содержимого, его отбирать нельзя
  check('Alt+Tab работает и во время набора', deskAction({ key: 'Tab', altKey: true }, typing) === 'nextWindow');
  check('и Ctrl+` тоже', deskAction({ key: 'ё', code: 'Backquote', ctrlKey: true }, typing) === 'nextWindow');
}

console.log('Что считается набором');
{
  check('поле ввода', isTyping({ tagName: 'input' }));
  check('область текста', isTyping({ tagName: 'TEXTAREA' }));
  check('выпадающий список', isTyping({ tagName: 'select' }));
  check('редактируемый блок', isTyping({ tagName: 'DIV', isContentEditable: true }));
  check('обычный блок — не набор', !isTyping({ tagName: 'DIV' }));
  check('пусто не роняет', !isTyping(null));
}

console.log('Клавиши окон — по клавише, а не по букве');
{
  const alt = (code: string, key = '') => deskAction({ key, code, ctrlKey: true, altKey: true }, empty);
  check('Ctrl+Alt+D — показать стол', alt('KeyD', 'd') === 'minimizeAll');
  check('и в русской раскладке', alt('KeyD', 'в') === 'minimizeAll');
  check('Ctrl+Alt+W — закрыть', alt('KeyW', 'ц') === 'closeWindow');
  check('Ctrl+Alt+S — Пуск', alt('KeyS', 'ы') === 'start');
  check('стрелки — доли, во весь стол и свернуть', ['Left', 'Right', 'Up', 'Down'].map((k) => alt(`Arrow${k}`)).join() === 'snapLeft,snapRight,grow,shrink');
  check('с Shift — не наше', deskAction({ key: 'D', code: 'KeyD', ctrlKey: true, altKey: true, shiftKey: true }, empty) === null);
  check('Ctrl+Escape открывает Пуск', deskAction({ key: 'Escape', ctrlKey: true }, empty) === 'start');
  check('Ctrl+Shift+` — назад', deskAction({ key: '~', code: 'Backquote', ctrlKey: true, shiftKey: true }, empty) === 'prevWindow');
  check('Shift+Alt+Tab — назад', deskAction({ key: 'Tab', altKey: true, shiftKey: true }, empty) === 'prevWindow');
  check('Ctrl+F4 закрывает окно', deskAction({ key: 'F4', ctrlKey: true }, empty) === 'closeWindow');
  check('Ctrl+A оставляем содержимому', deskAction({ key: 'a', code: 'KeyA', ctrlKey: true }, empty) === null);
}

console.log('Обход окон');
{
  const w = [{ id: 'a', z: 1 }, { id: 'b', z: 3 }, { id: 'c', z: 2 }];
  check('порядок по наложению, а не по появлению', nextInCycle(w, 'b')!.id === 'c', nextInCycle(w, 'b'));
  check('дальше вниз', nextInCycle(w, 'c')!.id === 'a');
  check('с последнего — по кругу к верхнему', nextInCycle(w, 'a')!.id === 'b');
  check('назад идёт в другую сторону', nextInCycle(w, 'c', true)!.id === 'b', nextInCycle(w, 'c', true));
  check('назад с верхнего — по кругу вниз', nextInCycle(w, 'b', true)!.id === 'a');
  check('никого не выбрано — берём верхнее', nextInCycle(w, null)!.id === 'b');
  check('неизвестное окно — тоже верхнее', nextInCycle(w, 'нет-такого')!.id === 'b');
  check('одно окно возвращает само себя', nextInCycle([{ id: 'a', z: 1 }], 'a')!.id === 'a');
  check('пустой список не роняет', nextInCycle([], 'a') === null);
}

if (failed) {
  console.error(`\nПровалено проверок: ${failed}`);
  process.exit(1);
}
console.log('\nВсе проверки клавиш пройдены');
