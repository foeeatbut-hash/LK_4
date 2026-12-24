import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
/**
 * Настройки → «Пароль»: человек меняет свой пароль (POST /api/auth/password). Ответы сервера заданы сценарием; настоящие правила пароля
 * проверяет scripts/test-login-live.ts.
 * Ждём состояния страницы (появился текст, пропала кнопка), а не таймеры.
 * SHOT=путь — снимки в обеих темах.
 */
const BASE = process.env.FLUX_UI_URL || 'http://127.0.0.1:5173';
let checks = 0;
const check = (label: string, condition: boolean, detail?: unknown) => { assert.ok(condition, `${label}${detail === undefined ? '' : `: ${JSON.stringify(detail)}`}`); checks++; };

async function open(browser: any, role: string, answer: (body: any) => { status: number; json: any } | null) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errors: string[] = [];
  page.on('pageerror', (e: Error) => errors.push(e.stack || e.message));
  const puts: any[] = [];
  await page.route('**/api/**', async (route: any) => {
    const url = route.request().url();
    if (route.request().method() === 'POST' && url.endsWith('/api/auth/password')) {
      const body = route.request().postDataJSON();
      puts.push(body);
      const reply = answer(body);
      if (!reply) return route.abort('connectionrefused');
      return route.fulfill({ status: reply.status, json: reply.json });
    }
    return route.fulfill({ json: [] });
  });
  await page.goto(`${BASE}/scripts/fixtures/password-section-ui.html?role=${role}`);
  return { page, errors, puts };
}

async function run() {
  const browser = await chromium.launch({ executablePath: process.env.FLUX_CHROME || '/usr/bin/chromium', args: ['--no-sandbox'] });
  try {
    // Владелец меняет пароль там же, но короче 10 символов ему нельзя
    {
      const { page, puts } = await open(browser, 'OWNER', () => ({ status: 200, json: {} }));
      const section = page.getByTestId('password-section');
      await section.waitFor({ timeout: 15000 });
      check('владельцу пункт «Пароль» показан', await page.locator('[data-tour="settings-password"]').count() === 1);
      await section.getByLabel(/^Текущий пароль/).fill('old-password');
      await section.getByLabel(/^Новый пароль/).fill('ninechars');
      await section.getByLabel(/^Повторите новый пароль/).fill('ninechars');
      await section.getByRole('button', { name: 'Сменить пароль' }).click();
      await section.getByText('Новый пароль не короче 10 символов.').waitFor();
      check('короткий пароль владельца на сервер не ушёл', puts.length === 0, puts);
      await page.close();
    }

    const mode = { value: 'wrong' as 'wrong' | 'short' | 'offline' | 'ok' };
    const { page, errors, puts } = await open(browser, 'ADMIN', () => mode.value === 'wrong'
      ? { status: 403, json: { success: false, field: 'current', message: 'Текущий пароль указан неверно.' } }
      : mode.value === 'offline' ? null
      : mode.value === 'short' ? { status: 400, json: { success: false, field: 'next', message: 'Пароль не короче 8 символов.' } }
      : { status: 200, json: { success: true, user: { id: 'u-self', name: 'Иванова Мария', symbol: '3310', role: 'ADMIN', isActive: true } } });
    const section = page.getByTestId('password-section');
    await section.waitFor({ timeout: 15000 });
    const current = section.getByLabel(/^Текущий пароль/);
    const next = section.getByLabel(/^Новый пароль/);
    const repeat = section.getByLabel(/^Повторите новый пароль/);
    const submit = section.getByRole('button', { name: 'Сменить пароль' });
    const shot = process.env.SHOT;
    const snap = async (name: string) => {
      if (!shot) return;
      for (const dark of [false, true]) {
        await page.evaluate((d) => document.documentElement.classList.toggle('dark', d), dark);
        await page.screenshot({ path: shot.replace(/\.png$/, `-${name}${dark ? '-dark' : ''}.png`) });
      }
      await page.evaluate(() => document.documentElement.classList.remove('dark'));
    };

    check('пункт «Пароль» есть в списке настроек', await page.locator('[data-tour="settings-password"]').count() === 1);
    check('три поля пароля скрывают ввод', await section.locator('input[type=password]').count() === 3);
    check('автозаполнение: текущий и новый различаются', await current.getAttribute('autocomplete') === 'current-password' && await next.getAttribute('autocomplete') === 'new-password');
    // Замер: поля одной ширины и не мельче 12 px, кнопка в стандартной высоте
    const sizes = await section.evaluate((root) => ({
      inputs: [...root.querySelectorAll('input')].map((i) => Math.round(i.getBoundingClientRect().height)),
      font: Math.min(...[...root.querySelectorAll('label span, p, button')].map((e) => parseFloat(getComputedStyle(e).fontSize))),
      button: Math.round(root.querySelector('button')!.getBoundingClientRect().height),
    }));
    check('поля ввода 28-32 px, кнопка 28-32 px, текст не мельче 12 px', sizes.inputs.every((h) => h >= 28 && h <= 32) && sizes.button >= 28 && sizes.button <= 32 && sizes.font >= 12, sizes);
    await snap('empty');

    // Проверки на месте, до отправки: на сервер ничего не уходит
    await submit.click();
    await section.getByText('Введите текущий пароль.').waitFor();
    await current.fill('old-password');
    await next.fill('short');
    await submit.click();
    await section.getByText('Новый пароль не короче 8 символов.').waitFor();
    await next.fill('old-password');
    await submit.click();
    await section.getByText('Новый пароль совпадает с текущим.').waitFor();
    await next.fill('new-password-1');
    await repeat.fill('new-password-2');
    await submit.click();
    await section.getByText('Пароли не совпадают.').waitFor();
    check('ошибка привязана к полю (aria-invalid, aria-describedby)', await repeat.getAttribute('aria-invalid') === 'true' && !!(await repeat.getAttribute('aria-describedby')));
    check('до отправки на сервер ничего не ушло', puts.length === 0, puts);
    await snap('error');

    // Сервер: неверный текущий пароль
    await repeat.fill('new-password-1');
    await submit.click();
    await section.getByText('Текущий пароль указан неверно.').waitFor({ timeout: 5000 }).catch(async (e) => { console.error('СТРАНИЦА:', (await section.innerText()), 'PUTS:', JSON.stringify(puts), 'ERR:', errors.join(';')); throw e; });
    check('на сервер ушёл пароль и текущий пароль своего профиля', puts.length === 1 && puts[0].password === 'new-password-1' && puts[0].currentPassword === 'old-password', puts);
    check('причина показана у поля текущего пароля', await current.getAttribute('aria-invalid') === 'true');
    check('ввод не потерян после отказа', await next.inputValue() === 'new-password-1');

    // Сервер: любое другое сообщение показывается как есть
    mode.value = 'short';
    await submit.click();
    await section.getByText('Пароль не короче 8 символов.').waitFor();
    check('отказ сервера по длине показан у нового пароля', await next.getAttribute('aria-invalid') === 'true');

    // Нет связи: пароль не менялся, и «успеха» из автономной копии быть не должно
    mode.value = 'offline';
    await submit.click();
    await section.getByText('Программа не отвечает. Проверьте, что LK-in запущена, и повторите.').waitFor();
    check('при обрыве связи форма остаётся, успех не показан', await page.getByTestId('password-done').count() === 0 && await submit.isEnabled());

    // Успех: человек остаётся в программе, а про другие компьютеры сказано
    mode.value = 'ok';
    await submit.click();
    await page.getByTestId('password-done').waitFor();
    const done = await page.getByTestId('password-done').innerText();
    check('после смены сказано, что здесь работа продолжается, а в других местах нужен новый вход', /Пароль изменён/.test(done) && /продолжаете работать/.test(done) && /войти заново/.test(done), done);
    check('поля пароля убраны вместе с введённым', await page.locator('input[type=password]').count() === 0);
    check('человек остался в своём профиле', await page.evaluate(() => (window as any).__user()) === 'u-self');
    await snap('done');
    check('в консоли страницы нет ошибок', errors.length === 0, errors);
  } finally {
    await browser.close();
  }
  console.log(`password-section-ui: ${checks} проверок пройдено`);
}

run().catch((error) => { console.error(error); process.exitCode = 1; });
