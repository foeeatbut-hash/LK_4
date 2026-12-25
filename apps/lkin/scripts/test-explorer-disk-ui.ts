/**
 * Проводник на файлах компьютера в настоящем браузере: собранный сервер, пробные
 * папки вместо рабочего стола и дисков. После каждого действия проверяется и
 * окно, и сам диск; заодно следим, чтобы появляющееся не сдвигало список.
 * Запуск: npm run build && npx tsx scripts/test-explorer-disk-ui.ts
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium, type Locator, type Page } from 'playwright-core';
import { findChrome } from './chromePath';

const PORT = 3941, base = `http://127.0.0.1:${PORT}`, PASS = 'Parol-12345-x';
// Пробел и русские буквы в пути — обычное дело: «C:\Users\Анна Петрова\…»
const top = fs.mkdtempSync(path.join(os.tmpdir(), 'lkin проводник '));
const dir = (name: string) => { const full = path.join(top, name); fs.mkdirSync(full, { recursive: true }); return full; };
const desk = dir('Рабочий стол'), docs = dir('Документы'), downloads = dir('Загрузки'), c = dir('диск c'), net = dir('сеть n'), data = dir('данные'), bin = dir('корзина');
const shots = process.env.SHOTS || '';
if (shots) fs.mkdirSync(shots, { recursive: true });
const write = (folder: string, name: string, text = name) => fs.writeFileSync(path.join(folder, name), text);
const has = (folder: string, name: string) => fs.existsSync(path.join(folder, name));
const text = (folder: string, name: string) => fs.readFileSync(path.join(folder, name), 'utf8');

write(desk, 'Отчёт.txt', 'первый отчёт'); write(desk, 'Смета.txt', 'смета'); write(desk, 'Письмо.txt', 'письмо');
fs.mkdirSync(path.join(desk, 'Проект')); write(path.join(desk, 'Проект'), 'внутри.txt');
write(docs, 'Отчёт.txt', 'старый отчёт в документах');
write(net, 'сетевой.txt');
write(c, 'Чертёж.txt');
const many = path.join(c, 'много'); fs.mkdirSync(many);
for (let i = 0; i < 3000; i++) write(many, `файл ${String(i).padStart(4, '0')}.txt`, '');

const log = fs.openSync(path.join(top, 'server.log'), 'w');
const server = spawn('node', ['dist/server.cjs'], {
  env: { ...process.env, LKIN_DATA_DIR: data, PORT: String(PORT), LKIN_DESKTOP_DIR: desk, LKIN_DOCUMENTS_DIR: docs, LKIN_DOWNLOADS_DIR: downloads, LKIN_TEST_DRIVES: `c=${c};n=${net}`, LKIN_TEST_BIN_DIR: bin },
  stdio: ['ignore', log, log],
});

let passed = 0; const failed: string[] = [];
const check = (name: string, value: unknown, detail?: unknown) => { if (value) { passed++; console.log('✓', name); } else { failed.push(name); console.error('✗', name, detail === undefined ? '' : JSON.stringify(detail)); } };
const until = async (what: () => unknown, ms = 6000) => { for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 60))) { try { if (await what()) return true; } catch { /* ещё нет */ } } return false; };

async function main() {
  if (!await until(async () => (await fetch(`${base}/api/health`)).ok, 60_000)) throw new Error('сервер не поднялся');
  const browser = await chromium.launch({ executablePath: findChrome(), args: ['--no-sandbox'] });
  const context = await browser.newContext({ viewport: { width: 1500, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'] });
  const page: Page = await context.newPage();
  const errors: string[] = [];
  page.setDefaultTimeout(5000);
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`${m.text()} ${m.location().url}`); });
  page.on('dialog', (d) => { errors.push(`системное окно: ${d.message()}`); void d.dismiss(); });
  const win = page.locator('[data-windows-explorer]').last();
  const main = win.locator('main');
  const row = (name: string): Locator => main.locator('[data-entry-key]', { hasText: name }).first();
  const status = win.locator('[data-explorer-status]');
  const dialog = (name: string | RegExp) => page.getByRole('dialog', { name });
  const shot = async (name: string) => { if (shots) await page.screenshot({ path: path.join(shots, `${name}.png`) }); };
  const paths: Record<string, string> = { desktop: 'Рабочий стол', documents: 'Документы', downloads: 'Загрузки', 'drive-c': 'C:', 'drive-n': 'N:' };
  /** Перейти так, как это делает человек: через строку адреса */
  const open = async (root: string, relative = '') => {
    const target = `${paths[root]}\\${relative}`;
    await win.focus(); await page.keyboard.press('Control+l');
    const field = win.getByRole('combobox', { name: 'Адрес' });
    await field.fill(target); await field.press('Enter');
    await until(async () => await field.count() === 0);
    await until(async () => await win.locator('[data-explorer-status]').isVisible() && !/Открываю/u.test(await main.textContent() || ''));
    await page.waitForTimeout(350);
  };
  /** Где стоит список: любое появление текста, хода или вопроса не должно его сдвинуть */
  const place = () => main.evaluate((element) => { const list = element.querySelector('[data-entry-key]')?.getBoundingClientRect(), box = element.getBoundingClientRect(); return JSON.stringify([box.x, box.y, box.width, box.height, list?.x, list?.y].map((n) => Math.round(n ?? -1))); });
  const focus = () => win.focus();
  try {
    const code = fs.readFileSync(path.join(data, 'owner-setup-code.txt'), 'utf8').trim();
    const owner = await context.request.post(`${base}/api/owner/setup`, { data: { code, symbol: 'owner', name: 'Владелец', password: PASS } });
    if (!owner.ok()) throw new Error(`владелец не создан: ${await owner.text()}`);
    await page.goto(base);
    await page.locator('input:not([type=checkbox]):not([type=password])').first().fill('owner'); await page.locator('input[type=password]').first().fill(PASS);
    await page.getByRole('button', { name: 'Войти' }).click();
    await page.getByRole('button', { name: 'Войти' }).waitFor({ state: 'detached' }); await page.waitForTimeout(1500);

    console.log('── места');
    await page.evaluate(() => { window.location.hash = '#/explorer'; });
    await win.waitFor(); await main.getByText('Папки программы').waitFor();
    const home = await main.textContent() || '';
    check('на «Главной» настоящие места, диски и папки программы', /Быстрый доступ/u.test(home) && /Рабочий стол/u.test(home) && /Устройства и диски/u.test(home) && /Общие/u.test(home), home);
    const tree = await win.locator('[role="tree"]').textContent() || '';
    check('в дереве места Windows стоят выше папок программы', tree.indexOf('Рабочий стол') >= 0 && tree.indexOf('Этот компьютер') < tree.indexOf('Общие') && tree.indexOf('Рабочий стол') < tree.indexOf('Этот компьютер'), tree);
    await shot('01-home');

    await open('desktop');
    check('рабочий стол показывает файлы с диска', await until(async () => await row('Отчёт.txt').isVisible() && await row('Проект').isVisible()), await main.textContent());
    await shot('02-desktop');
    const still = await place();

    console.log('── создание и имена');
    await win.getByRole('button', { name: 'Создать' }).click(); await page.getByText('Папку', { exact: true }).click();
    const input = main.getByLabel('Новое имя');
    check('папка создана сразу и ждёт имени на своём месте', await until(() => input.isVisible()) && has(desk, 'Новая папка'), await main.textContent());
    check('создание не сдвинуло список', await place() === still, [still, await place()]);
    await shot('03-create');
    await input.fill('Чертежи'); await input.press('Enter');
    check('имя папки принято', await until(() => has(desk, 'Чертежи') && !has(desk, 'Новая папка')));
    await focus();
    await win.getByRole('button', { name: 'Создать' }).click(); await page.getByText('Документ Word', { exact: true }).click();
    await until(() => input.isVisible()); await input.press('Escape');
    check('документ создан сразу настоящим файлом, Escape оставляет обычное имя', has(desk, 'Новый документ.docx') && fs.statSync(path.join(desk, 'Новый документ.docx')).size > 500 && !await input.isVisible());
    await row('Смета.txt').click(); await focus(); await page.keyboard.press('F2'); await input.fill('Отчёт.txt'); await input.press('Enter');
    await page.waitForTimeout(500);
    check('занятое имя не принимается, оба файла целы', text(desk, 'Отчёт.txt') === 'первый отчёт' && text(desk, 'Смета.txt') === 'смета' && await input.isVisible());
    await input.fill('Смета 2027.txt'); await input.press('Enter');
    check('переименование', await until(() => has(desk, 'Смета 2027.txt') && !has(desk, 'Смета.txt')));
    await until(() => row('Смета 2027.txt').isVisible());
    await focus(); await page.keyboard.press('F2'); await input.fill('Смета 2027.doc'); await input.press('Enter');
    check('смена расширения переспрашивает', await until(() => dialog('Изменить расширение?').isVisible()));
    await dialog('Изменить расширение?').getByRole('button', { name: 'Отмена' }).click(); await input.press('Escape').catch(() => undefined);
    check('отказ оставляет прежнее имя', has(desk, 'Смета 2027.txt') && !has(desk, 'Смета 2027.doc'));

    console.log('── копирование и перенос');
    await row('Отчёт.txt').click(); await focus(); await page.keyboard.press('Control+c'); await open('documents'); await focus(); await page.keyboard.press('Control+v');
    check('совпадение имён спрашивает до копирования', await until(() => dialog('Совпадающие имена').isVisible()) && text(docs, 'Отчёт.txt') === 'старый отчёт в документах');
    await shot('04-conflict');
    await dialog('Совпадающие имена').getByRole('combobox').first().selectOption('replace');
    await dialog('Совпадающие имена').getByRole('button', { name: 'Продолжить' }).click();
    check('замена: новый на месте, исходник цел', await until(() => text(docs, 'Отчёт.txt') === 'первый отчёт') && text(desk, 'Отчёт.txt') === 'первый отчёт');
    await page.waitForTimeout(500); await focus(); await page.keyboard.press('Control+z');
    check('Ctrl+Z возвращает прежний файл', await until(() => text(docs, 'Отчёт.txt') === 'старый отчёт в документах'), fs.readdirSync(docs));
    await open('desktop');
    await row('Письмо.txt').click(); await row('Смета 2027.txt').click({ modifiers: ['Control'] }); await focus(); await page.keyboard.press('Control+x'); await open('documents'); await focus(); await page.keyboard.press('Control+v');
    check('перенос двух файлов', await until(() => has(docs, 'Письмо.txt') && has(docs, 'Смета 2027.txt') && !has(desk, 'Письмо.txt') && !has(desk, 'Смета 2027.txt')));
    check('перенесённое выделено', await until(async () => /Выбрано: 2/u.test(await status.textContent() || '')), await status.textContent());
    await page.waitForTimeout(400); await focus(); await page.keyboard.press('Control+z');
    check('одно Ctrl+Z возвращает оба', await until(() => has(desk, 'Письмо.txt') && has(desk, 'Смета 2027.txt') && !has(docs, 'Письмо.txt')), [fs.readdirSync(desk), fs.readdirSync(docs)]);
    await open('desktop'); await row('Письмо.txt').dragTo(row('Чертежи'), { sourcePosition: { x: 40, y: 12 } });
    check('перетаскивание в папку переносит', await until(() => has(path.join(desk, 'Чертежи'), 'Письмо.txt') && !has(desk, 'Письмо.txt')));
    await row('Отчёт.txt').dragTo(win.locator('[role="treeitem"]', { hasText: 'Загрузки' }).first(), { sourcePosition: { x: 40, y: 12 } });
    check('перетаскивание на папку дерева', await until(() => has(downloads, 'Отчёт.txt')), fs.readdirSync(downloads));

    console.log('── изменения из Windows');
    await page.waitForTimeout(500);
    write(desk, 'из другой программы.txt');
    check('новый файл появился сам', await until(() => row('из другой программы.txt').isVisible(), 4000));
    fs.rmSync(path.join(desk, 'из другой программы.txt'));
    check('удалённый исчез сам', await until(async () => await row('из другой программы.txt').count() === 0, 4000));

    console.log('── удаление и корзина');
    await row('Проект').click(); const before = await place(); await focus(); await page.keyboard.press('Delete');
    check('удаление спрашивает внутри окна', await until(() => dialog('Удалить?').isVisible()) && has(desk, 'Проект'));
    check('вопрос не сдвинул список', await place() === before);
    await dialog('Удалить?').getByRole('button', { name: 'В корзину' }).click();
    check('папка ушла в корзину', await until(() => !has(desk, 'Проект')));
    await page.waitForTimeout(400);
    await win.locator('[role="treeitem"]', { hasText: 'Корзина' }).first().click();
    const gone = page.getByRole('listbox', { name: 'Удалённые объекты' }).getByRole('option', { name: /Проект/u });
    check('в корзине видно, что и откуда удалено', await until(() => gone.isVisible()) && (await gone.textContent() || '').includes('Рабочий стол') && (await gone.textContent() || '').includes('Windows'), await gone.textContent().catch(() => ''));
    check('корзина — обычное место: имя на вкладке и в адресе', await page.locator('[data-explorer-tabs] [role="tab"]', { hasText: 'Корзина' }).count() === 1);
    await shot('05-bin');
    await gone.click(); await win.getByRole('button', { name: 'Восстановить', exact: true }).click();
    check('восстановлено вместе с содержимым', await until(() => has(path.join(desk, 'Проект'), 'внутри.txt')));
    await open('drive-n'); await row('сетевой.txt').click(); await focus(); await page.keyboard.press('Delete');
    await dialog('Удалить?').getByRole('button', { name: 'В корзину' }).click();
    check('на сетевой папке корзины нет: отдельный вопрос, файл цел', await until(() => dialog('Корзины здесь нет').isVisible()) && has(net, 'сетевой.txt'));
    await shot('06-no-bin');
    await dialog('Корзины здесь нет').getByRole('button', { name: 'Отмена' }).click(); await page.waitForTimeout(300);
    check('отказ ничего не удаляет', has(net, 'сетевой.txt'));
    await focus(); await page.keyboard.press('Shift+Delete'); await dialog('Удалить навсегда?').getByRole('button', { name: 'Удалить навсегда' }).click();
    check('Shift+Delete удаляет навсегда после вопроса', await until(() => !has(net, 'сетевой.txt')));

    console.log('── адрес, поиск, просмотр');
    await open('desktop'); await focus(); await page.keyboard.press('Control+l');
    const address = win.getByRole('combobox', { name: 'Адрес' });
    check('строка адреса показывает настоящий путь', await until(async () => await address.inputValue() === desk), await address.inputValue().catch((e) => String(e)));
    await address.fill('C:\\Чертёж.txt'); await address.press('Enter');
    check('путь к файлу открывает его папку и выделяет файл', await until(async () => /Выбрано: 1/u.test(await status.textContent() || '') && await row('Чертёж.txt').isVisible()), await status.textContent());
    await open('desktop'); const calm = await place();
    const searchBox = win.getByRole('searchbox').or(win.getByPlaceholder(/Поиск/u)).first();
    await searchBox.fill('внутри'); await searchBox.press('Enter');
    check('поиск находит во вложенной папке', await until(() => row('внутри.txt').isVisible()), await main.textContent());
    check('итог поиска в нижней строке', await until(async () => /Найдено: 1/u.test(await status.textContent() || '')), await status.textContent());
    check('поиск не сдвинул область списка', JSON.parse(await place()).slice(0, 4).join() === JSON.parse(calm).slice(0, 4).join());
    await open('documents'); await open('desktop'); await row('Отчёт.txt').click(); await focus(); await page.keyboard.press('Alt+p');
    check('просмотр текста', await until(() => win.getByLabel('Предварительный просмотр').getByText('первый отчёт').isVisible()));
    await shot('07-preview'); await focus(); await page.keyboard.press('Alt+p');
    await row('Отчёт.txt').click(); await focus(); await page.keyboard.press('Alt+Enter');
    check('в свойствах настоящий путь', await until(async () => (await dialog(/Свойства/u).textContent() || '').includes(path.join(desk, 'Отчёт.txt'))));
    await shot('08-properties'); await page.keyboard.press('Escape'); await dialog(/Свойства/u).getByRole('button', { name: 'Закрыть', exact: true }).click().catch(() => undefined);
    await row('Отчёт.txt').click(); await focus(); await page.keyboard.press('Control+Shift+c');
    check('«Копировать как путь» кладёт путь в буфер', await until(async () => await page.evaluate(() => navigator.clipboard.readText()) === `"${path.join(desk, 'Отчёт.txt')}"`));

    console.log('── загрузка, тысячи файлов, пропавшая папка');
    await main.evaluate((target) => { const dt = new DataTransfer(); dt.items.add(new File(['из окна Windows'], 'брошенный.txt', { type: 'text/plain' })); for (const type of ['dragenter', 'dragover', 'drop']) target.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt })); });
    check('файл, брошенный из окна Windows, лёг в папку', await until(() => text(desk, 'брошенный.txt') === 'из окна Windows'));
    check('недописанных файлов не осталось', fs.readdirSync(desk).every((name) => !name.endsWith('.part')), fs.readdirSync(desk));
    const started = Date.now(); await open('drive-c', 'много'); await until(() => row('файл 0000.txt').isVisible());
    check('папка на 3000 файлов открывается быстро', Date.now() - started < 3000, Date.now() - started);
    await focus(); await page.keyboard.press('Control+a');
    check('Ctrl+A выбирает все 3000', await until(async () => /Выбрано: 3000/u.test(await status.textContent() || ''), 10_000), await status.textContent());
    await page.keyboard.press('Control+c'); await open('downloads'); await focus(); await page.keyboard.press('Control+v');
    check('ход копирования и «Остановить» в нижней строке', await until(() => status.getByRole('button', { name: 'Остановить' }).isVisible()));
    await shot('09-progress'); await status.getByRole('button', { name: 'Остановить' }).click();
    check('остановка действует сразу', await until(async () => await status.getByRole('button', { name: 'Остановить' }).count() === 0));
    const copied = fs.readdirSync(downloads).filter((name) => name.startsWith('файл')).length; await page.waitForTimeout(500);
    check('после остановки копирование не идёт дальше', copied < 3000 && fs.readdirSync(downloads).filter((name) => name.startsWith('файл')).length === copied, copied);
    await open('desktop', 'Чертежи'); fs.renameSync(path.join(desk, 'Чертежи'), path.join(desk, 'Чертежи 2'));
    await focus(); await page.keyboard.press('F5'); await page.waitForTimeout(600); await shot('10-gone-open');
    await open('desktop'); await shot('10-before-back'); await focus(); await page.keyboard.press('Alt+ArrowLeft');
    check('пропавшая папка: понятные слова и «Повторить»', await until(() => main.getByRole('alert').getByRole('button', { name: 'Повторить' }).isVisible()), await main.textContent());
    await shot('10-missing'); fs.renameSync(path.join(desk, 'Чертежи 2'), path.join(desk, 'Чертежи'));
    await main.getByRole('button', { name: 'Повторить' }).click();
    check('вернулась: «Повторить» открывает', await until(() => row('Письмо.txt').isVisible()));

    // Отказ на занятое имя и пропавшая папка — ожидаемые ответы сервера, а не ошибки страницы
    const real = errors.filter((line) => !/Failed to load resource/u.test(line));
    check('страница не бросала ошибок', real.length === 0, real.slice(0, 5));
  } catch (error) { await shot('99-failed'); throw error; } finally { await browser.close(); }
}
main().catch((error) => { failed.push(String(error?.message || error)); console.error(error); }).finally(() => {
  server.kill();
  if (failed.length) console.error(fs.readFileSync(path.join(top, 'server.log'), 'utf8').slice(-1500));
  fs.rmSync(top, { recursive: true, force: true });
  console.log(`\nПроводник на файлах компьютера в браузере: ${passed} пройдено, ${failed.length} не прошло`);
  process.exit(failed.length ? 1 : 0);
});
