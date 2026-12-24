/**
 * Окно входа в настоящем браузере и на настоящем сервере: первый запуск, отказ, пауза после
 * подбора, временный пароль, смена пароля в настройках без выхода, отключение профиля.
 *   npx tsx scripts/test-login-ui-live.ts      SHOTS=папка — со снимками; LKIN_TEST_MYSQL — на MySQL
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import { chromium, type Page } from 'playwright-core';
import { findChrome } from './chromePath';
import { MYSQL, startServer } from './fixtures/loginLiveServer';
import { hashPassword } from '../server/passwords';

let checks = 0;
const check = (name: string, value: unknown, detail?: unknown) => { assert.ok(value, `${name}${detail === undefined ? '' : `: ${JSON.stringify(detail)}`}`); checks++; console.log('✓', name); };

async function main() {
  const server = await startServer({ ui: true, workplace: true, database: 'lk_test_ui' });
  const T = MYSQL ? '`User`' : '"User"';
  const browser = await chromium.launch({ executablePath: findChrome(), args: ['--no-sandbox'] });
  const newPage = async (height = 800) => {
    const page = await (await browser.newContext({ viewport: { width: 1280, height } })).newPage();
    page.on('pageerror', (error) => crashes.push(String(error)));
    return page;
  };
  const crashes: string[] = [];
  const shot = async (page: Page, name: string) => { if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, `${name}.png`) }); };
  const enter = async (page: Page, login: string, password: string) => {
    await page.fill('#login-input', login); await page.fill('#password-input', password); await page.click('#submit-button');
  };
  const message = (page: Page) => page.getByTestId('auth-message');
  const inside = (page: Page) => page.waitForSelector('.flux-app-window', { timeout: 60000 });
  const addUser = async (symbol: string, password: string, temporary = false) => query(`INSERT INTO ${T} (id, symbol, name, role, positionCode, permissions, password, mustChangePassword) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [symbol, symbol, symbol, 'ENGINEER_VENT', 'ENGINEER_VENT', '{}', await hashPassword(password), temporary ? 1 : 0]);
  const { base, query } = server;
  try {
    // ── Первый запуск на своём компьютере ──
    const page = await newPage();
    await page.goto(base);
    await page.waitForSelector('[data-testid="owner-setup"]', { timeout: 60000 });
    check('пустая база: сразу «Первый запуск», без кода и без формы входа', await page.locator('#owner-setup-code').count() === 0 && await page.getByTestId('login-form').count() === 0);
    await shot(page, '1-first-run');
    await page.fill('#owner-setup-name', 'Главный Админ'); await page.fill('#owner-setup-login', 'boss');
    await page.fill('#owner-setup-password', 'Owner-pass-1'); await page.fill('#owner-setup-repeat', 'Owner-pass-2');
    await page.click('[data-testid="owner-setup"] button[type=submit]');
    check('несовпавшие пароли названы', /не совпадают/.test(await message(page).innerText()));
    await page.fill('#owner-setup-repeat', 'Owner-pass-1');
    await page.click('[data-testid="owner-setup"] button[type=submit]');
    await inside(page);
    check('владелец создан и сразу в программе', true);
    await page.context().close();

    // ── Отказ и вход ──
    await addUser('ivanov', 'Ivanov-pass-1'); await addUser('novikov', 'Temp-pass-1', true);
    const work = await newPage();
    await work.goto(base);
    await work.waitForSelector('#login-input', { timeout: 60000 });
    const at = async () => (await work.locator('#submit-button').boundingBox())!.y;
    const before = await at();
    await shot(work, '2-login');
    await work.fill('#password-input', 'Шмфтщм');
    check('русская раскладка подсказана', /Русская раскладка/.test(await work.locator('#password-input-hint').innerText()));
    await enter(work, 'ivanov', 'wrong-pass-1');
    await work.getByText('Неверный логин или пароль.').waitFor();
    check('отказ ничего не сдвинул, логин цел, пароль выделен для нового ввода', await at() === before && await work.inputValue('#login-input') === 'ivanov'
      && await work.evaluate(() => document.activeElement?.id === 'password-input'), [before, await at()]);
    await shot(work, '3-refused');
    await work.click('#remember-me-checkbox');
    await work.click('[aria-label="Показать пароль"]');
    check('пароль можно показать', await work.getAttribute('#password-input', 'type') === 'text');
    await enter(work, 'ivanov', 'Ivanov-pass-1');
    await inside(work);
    check('вход выполнен, пароль в хранилище браузера не попал', !(await work.evaluate(() => JSON.stringify(localStorage))).includes('Ivanov-pass'));

    // ── Свой пароль в настройках: остаёмся в программе ──
    await work.evaluate(() => { window.location.hash = '#/settings?section=password'; });
    const section = work.getByTestId('password-section');
    await section.waitFor({ timeout: 60000 });
    await section.getByLabel(/^Текущий пароль/).fill('wrong');
    await section.getByLabel(/^Новый пароль/).fill('Ivanov-pass-2'); await section.getByLabel(/^Повторите новый пароль/).fill('Ivanov-pass-2');
    await section.getByRole('button', { name: 'Сменить пароль' }).click();
    await section.getByText('Текущий пароль указан неверно.').waitFor();
    await section.getByLabel(/^Текущий пароль/).fill('Ivanov-pass-1');
    await section.getByRole('button', { name: 'Сменить пароль' }).click();
    await work.getByTestId('password-done').waitFor();
    // Фоновые запросы прежнего сеанса успевают вернуться — человека это выбросить не должно
    await work.waitForTimeout(3000);
    check('пароль сменён, программа открыта, сеанс новый', await work.locator('.flux-app-window').count() === 1 && await work.evaluate(async () => (await fetch('/api/auth/me')).status) === 200);
    await shot(work, '4-password-changed');

    // ── Администратор отключил профиль ──
    await query(`UPDATE ${T} SET isActive = 0 WHERE id = ?`, ['ivanov']);
    await work.evaluate(() => fetch('/api/auth/me').then(() => {}));
    await work.waitForSelector('#login-input', { timeout: 20000 });
    check('после отключения — экран входа с причиной, логин запомнен', /отключён/.test(await message(work).innerText()) && await work.inputValue('#login-input') === 'ivanov', await message(work).innerText());
    await shot(work, '5-disabled');

    // ── Временный пароль ──
    await enter(work, 'novikov', 'Temp-pass-1');
    await work.getByTestId('temporary-password').waitFor();
    check('с временным паролем — только смена', await work.locator('.flux-app-window').count() === 0);
    await shot(work, '6-temporary');
    await work.reload();
    await work.waitForSelector('#login-input', { timeout: 60000 });
    check('перезагрузка страницы смену не обходит', await work.locator('.flux-app-window').count() === 0);
    await enter(work, 'novikov', 'Temp-pass-1');
    await work.fill('#new-password', 'Temp-pass-1'); await work.fill('#repeat-password', 'Temp-pass-1');
    await work.click('[data-testid="temporary-password"] button[type=submit]');
    check('оставить временный нельзя', /совпадает с текущим/.test(await message(work).innerText()));
    await work.fill('#new-password', 'Novikov-pass-1'); await work.fill('#repeat-password', 'Novikov-pass-1');
    await work.click('[data-testid="temporary-password"] button[type=submit]');
    await inside(work);
    check('свой пароль задан — программа открылась', true);
    await work.context().close();

    // ── Связь с базой пропала и вернулась, пока человек набирал ──
    if (MYSQL) {
      const typing = await newPage(900);
      await typing.goto(base);
      await typing.waitForSelector('#login-input', { timeout: 60000 });
      const down = () => typing.evaluate(async () => (await (await fetch('/api/health')).json()).database?.state);
      await typing.waitForTimeout(1500);
      server.cutDatabase();
      for (let i = 0; i < 40 && await down() === 'ready'; i++) { await typing.evaluate(() => fetch('/api/test-profiles').catch(() => {})); await typing.waitForTimeout(500); }
      await typing.fill('#login-input', 'novikov'); await typing.fill('#password-input', 'half-typed');
      await typing.waitForTimeout(16000); // окно сверяется с сервером раз в 15 секунд
      const lost = await down();
      await server.restoreDatabase();
      for (let i = 0; i < 40 && await down() !== 'ready'; i++) await typing.waitForTimeout(500);
      await typing.waitForTimeout(3000);
      check('связь вернулась — набранное в окне входа на месте', lost !== 'ready' && await typing.inputValue('#login-input') === 'novikov' && await typing.inputValue('#password-input') === 'half-typed', lost);
      await typing.context().close();
    }

    // ── Пауза после подбора, невысокий экран ──
    const low = await newPage(560);
    await low.goto(base);
    await low.waitForSelector('#login-input', { timeout: 60000 });
    for (let i = 0; i < 6; i++) { await enter(low, 'novikov', `guess-${i}-xx`); await low.waitForFunction(() => /Неверный|Слишком много/.test(document.querySelector('[data-testid="auth-message"]')?.textContent || '') && !/Входим/.test(document.querySelector('#submit-button')?.textContent || '')); if (await low.locator('#submit-button').isDisabled()) break; }
    check('после череды промахов кнопка ждёт и считает секунды', await low.locator('#submit-button').isDisabled() && /Повторить через \d+ с/.test(await low.locator('#submit-button').innerText()), await low.locator('#submit-button').innerText());
    await low.locator('details summary').click();
    await low.locator('details > div > :nth-child(1)').scrollIntoViewIfNeeded();
    check('на невысоком экране блок базы доступен прокруткой', await low.locator('details > div > :nth-child(1)').isVisible());
    await shot(low, '7-paused');
    check('ошибок в консоли страницы нет', crashes.length === 0, crashes);
  } catch (error) { console.error(server.log().slice(-1500)); throw error; } finally { await browser.close(); await server.stop(); }
  console.log(`\n${checks} проверок пройдено (${MYSQL ? 'MySQL' : 'SQLite'})`);
}
main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1); });
