/**
 * Привычки Windows 11 в проводнике на собранной программе: меню со строкой значков,
 * имя по второму щелчку и Tab, рамка выделения, подгонка столбцов, группы, вкладка
 * средней кнопкой, архив, «Последние». Всё на пробных папках.
 * Запуск: npm run build && npx tsx scripts/test-explorer-functions-ui.ts
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium, type Locator, type Page } from 'playwright-core';
import { findChrome } from './chromePath';

const PORT = 3944, base = `http://127.0.0.1:${PORT}`, PASS = 'Parol-12345-x', shots = process.env.SHOTS;
const top = fs.mkdtempSync(path.join(os.tmpdir(), 'lkin привычки '));
const dir = (name: string) => { const full = path.join(top, name); fs.mkdirSync(full, { recursive: true }); return full; };
const desk = dir('Рабочий стол'), data = dir('данные');
for (const name of ['Альфа.txt', 'Бета.txt', 'Вега.txt', 'Гамма с очень длинным именем, которое не помещается в обычную ширину столбца.txt', 'Снимок.png']) fs.writeFileSync(path.join(desk, name), name);
fs.mkdirSync(path.join(desk, 'Папка')); fs.writeFileSync(path.join(desk, 'Папка', 'внутри.txt'), 'внутри');
const log = fs.openSync(path.join(top, 'server.log'), 'w');
const server = spawn('node', ['dist/server.cjs'], {
  env: { ...process.env, LKIN_DATA_DIR: data, PORT: String(PORT), LKIN_DESKTOP_DIR: desk, LKIN_DOCUMENTS_DIR: dir('Документы'), LKIN_DOWNLOADS_DIR: dir('Загрузки'), LKIN_TEST_DRIVES: `c=${dir('диск')}`, LKIN_TEST_BIN_DIR: dir('корзина') },
  stdio: ['ignore', log, log],
});
let passed = 0; const failed: string[] = [];
const check = (name: string, value: unknown, detail?: unknown) => { if (value) { passed++; console.log('✓', name); } else { failed.push(name); console.error('✗', name, detail === undefined ? '' : JSON.stringify(detail)); } };
const until = async (what: () => unknown, ms = 6000) => { for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 60))) { try { if (await what()) return true; } catch { /* ещё нет */ } } return false; };
const has = (name: string) => fs.existsSync(path.join(desk, name));

async function main() {
  if (!await until(async () => (await fetch(`${base}/api/health`)).ok, 60_000)) throw new Error('сервер не поднялся');
  const browser = await chromium.launch({ executablePath: findChrome(), args: ['--no-sandbox'] });
  const context = await browser.newContext({ viewport: { width: 1500, height: 900 } });
  const page: Page = await context.newPage(); page.setDefaultTimeout(8000);
  const errors: string[] = []; page.on('pageerror', (e) => errors.push(String(e)));
  const shot = async (name: string) => { if (shots) await page.screenshot({ path: path.join(shots, `${name}.png`) }); };
  try {
    const code = fs.readFileSync(path.join(data, 'owner-setup-code.txt'), 'utf8').trim();
    const owner = await context.request.post(`${base}/api/owner/setup`, { data: { code, symbol: 'owner', name: 'Владелец', password: PASS } });
    if (!owner.ok()) throw new Error(`владелец не создан: ${await owner.text()}`);
    await page.goto(base);
    await page.locator('input:not([type=checkbox]):not([type=password])').first().fill('owner'); await page.locator('input[type=password]').first().fill(PASS);
    await page.getByRole('button', { name: 'Войти' }).click();
    await page.getByRole('button', { name: 'Войти' }).waitFor({ state: 'detached', timeout: 20_000 }); await page.waitForTimeout(1200);
    await page.evaluate(() => { window.location.hash = '#/explorer'; });
    const win = page.locator('[data-windows-explorer]').last(); await win.waitFor();
    const main = win.locator('main'), status = win.locator('[data-explorer-status]'), menu = page.locator('[data-context-menu]');
    const row = (name: string): Locator => main.locator('[data-entry-key]', { hasText: name }).first();
    const name = (text: string) => row(text).locator('[data-entry-name]');
    const tree = (text: string) => win.locator('[role="treeitem"]', { hasText: text }).first();
    const chosen = async (count: number) => until(async () => new RegExp(`Выбрано: ${count}(?!\\d)`, 'u').test(await status.textContent() || ''), 2500);
    const input = main.getByLabel('Новое имя');
    await tree('Рабочий стол').click(); await row('Альфа').waitFor();

    console.log('── меню');
    await name('Альфа').click({ button: 'right' });
    const icons = menu.first().getByRole('button');
    check('сверху меню строка значков: вырезать, копировать, имя, удалить', await until(async () => { const boxes = await Promise.all([0, 1, 2, 3].map((i) => icons.nth(i).boundingBox())); return boxes.every((box) => box && Math.abs(box.y - boxes[0]!.y) < 2); }));
    await shot('f1-menu');
    await menu.first().getByRole('button', { name: 'Переименовать' }).click();
    check('«Переименовать» из строки значков', await until(() => input.isVisible()));

    console.log('── имена');
    await input.fill('Альфа 1.txt'); await input.press('Tab');
    check('Tab принимает имя и открывает следующее', await until(() => has('Альфа 1.txt')) && await until(async () => /^Бета/u.test(await input.inputValue())), await input.inputValue().catch(String));
    await input.press('Escape'); await until(async () => await input.count() === 0);
    await name('Вега').click(); await page.waitForTimeout(900); await name('Вега').click();
    check('второй неспешный щелчок по имени правит имя', await until(() => input.isVisible(), 2500));
    await input.press('Escape'); await until(async () => await input.count() === 0);

    console.log('── выделение');
    const list = (await main.locator('.fx-explorer-scroll').boundingBox())!;
    const from = (await row('Папка').boundingBox())!, to = (await row('Бета').boundingBox())!;
    await page.mouse.move(list.x + list.width - 40, to.y + to.height + 130); await page.mouse.down(); await page.mouse.move(list.x + list.width - 60, to.y + 100, { steps: 4 }); await page.mouse.move(from.x + 60, from.y + 6, { steps: 12 });
    check('рамка выделяет на ходу, кнопка ещё нажата', await main.locator('[data-rubber-band]').count() === 1 && await chosen(6), await status.textContent());
    await page.mouse.up(); check('рамка исчезла, выделение осталось', await main.locator('[data-rubber-band]').count() === 0 && await chosen(6));
    await name('Бета').click(); await win.getByRole('button', { name: /Ещё|Дополнительно/u }).click(); await page.getByText('Обратить выделение').click();
    check('«Обратить выделение»', await chosen(5), await status.textContent());

    console.log('── столбцы и группы');
    const head = main.getByRole('columnheader', { name: /Имя/u }).first();
    const before = (await head.boundingBox())!.width;
    await main.getByRole('separator').first().dblclick();
    check('двойной щелчок по границе подгоняет столбец', await until(async () => (await head.boundingBox())!.width > before + 40), [before, (await head.boundingBox())?.width]);
    await win.getByRole('button', { name: 'Сортировать' }).click(); await page.getByText('Группировать').hover(); await page.waitForTimeout(300);
    await menu.last().getByText('Тип', { exact: true }).click();
    const group = main.getByRole('button', { name: /Текстовый документ/u });
    check('группы с числом файлов', await until(async () => /\(4\)/u.test(await group.textContent() || '')), await main.textContent());
    await group.click(); check('группа сворачивается', await until(async () => await row('Бета').count() === 0 && await row('Снимок').isVisible()));
    await group.click(); await row('Бета').waitFor(); await shot('f2-groups');
    const tall = (await row('Бета').boundingBox())!.height;
    await win.getByRole('button', { name: 'Просмотреть' }).click(); const show = page.getByText('Показать', { exact: true }); await show.hover(); await page.waitForTimeout(300);
    await menu.last().getByText('Компактный вид').click();
    check('компактный вид сжимает строки', await until(async () => (await row('Бета').boundingBox())!.height < tall - 4));

    console.log('── вкладки, архив, «Последние»');
    const tabs = page.locator('[data-explorer-tabs] [role="tab"]'), count = await tabs.count();
    await name('Папка').click({ button: 'middle' });
    check('средняя кнопка открывает папку в новой вкладке, текущая на месте', await until(async () => await tabs.count() === count + 1) && await row('Бета').isVisible());
    await name('Папка').click(); await name('Папка').click({ button: 'right' }); await menu.first().getByText('Сжать в ZIP-файл').click();
    await page.getByRole('dialog', { name: 'Сжать в ZIP-файл' }).getByRole('button', { name: 'Сжать' }).click();
    check('ZIP создан', await until(() => has('Папка.zip'), 15_000), fs.readdirSync(desk));
    await row('Папка.zip').waitFor(); await page.waitForTimeout(500);
    await row('Папка.zip').locator('[data-entry-name]').click({ button: 'right' }); await menu.first().getByText('Извлечь все…').click();
    const made = () => fs.readdirSync(desk).filter((item) => /^Папка/u.test(item) && item !== 'Папка' && item !== 'Папка.zip');
    check('архив раскрыт в новую папку рядом', await until(() => made().length === 1, 15_000) && fs.readdirSync(path.join(desk, made()[0]), { recursive: true }).some((item) => String(item).endsWith('внутри.txt')), fs.readdirSync(desk));
    await page.waitForTimeout(500); await win.focus(); await page.keyboard.press('Control+z');
    check('Ctrl+Z убирает раскрытое', await until(() => made().length === 0), fs.readdirSync(desk));
    await name('Бета').dblclick(); await page.waitForTimeout(1200);
    await page.evaluate(() => { window.location.hash = '#/explorer'; }); await page.reload(); await win.waitFor(); await tree('Главная').click();
    check('открытый файл стоит в «Последних» и после перезапуска окна', await until(() => main.getByRole('button', { name: /Бета\.txt/u }).isVisible()), await main.textContent());
    await shot('f3-recent');
    check('страница не бросала ошибок', errors.length === 0, errors.slice(0, 4));
  } catch (error) { await shot('f9-failed'); throw error; } finally { await browser.close(); }
}
main().catch((error) => { failed.push(String(error?.message || error)); console.error(error); }).finally(() => {
  server.kill();
  if (failed.length) console.error(fs.readFileSync(path.join(top, 'server.log'), 'utf8').slice(-1200));
  fs.rmSync(top, { recursive: true, force: true });
  console.log(`\nПривычки Windows в проводнике: ${passed} пройдено, ${failed.length} не прошло`);
  process.exit(failed.length ? 1 : 0);
});
