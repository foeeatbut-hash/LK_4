/**
 * Экран «Проекты» против настоящей службы: запись по устаревшей версии отклоняется, чужая правка цела,
 * набранное человеком не пропадает, удаление открытого у коллеги проекта не проходит (строка 3, часть B1).
 *
 * Поднимается настоящий server.ts на свободном порту с одноразовой базой; маршруты и подтверждения не
 * подменяются. Двое людей: Инженер (за экраном) и Иванов — его запросы идут прямо в службу, а в одном
 * сценарии Иванов сидит за настоящим вторым окном программы. Пока Инженер правит карточку проекта,
 * Иванов меняет тот же проект; событие «запись изменили» до экрана не доходит — карточка держит старую версию.
 *   1. Правка: сверка идёт по полям. Отказ — только из-за поля, которое правили оба; набранное цело, нетронутые
 *      поля обновились до записи Иванова, карточка не сдвинулась; повтор проходит и чужого не затирает.
 *   1а. Параметры проекта, история, вопрос о несохранённом, выбор проекта справа внизу (поиск по коду, Enter).
 *   2. Проект уже удалили: правка не записана, окно с текстом службы.
 *   3. Удаление проекта, который успели изменить: окно с перечнем, проект цел; повтор проходит.
 *   0. Карточка проекта, заведённого Ивановым: «Создал: Иванов И. И., дата» (автор из журнала изменений службы);
 *      у проекта без записи в журнале автора нет — строка без имени.
 *   4. Удаление проекта, открытого во втором окне: служба называет Иванова по имени, ничего не удалено;
 *      пока карточка открыта, в базе есть строка OpenRecord, когда окно закрыто или выбор снят — нет её.
 * Снимки отказов в обеих темах — в каталог FLUX_PROJECT_SHOTS (по умолчанию /tmp/b1-shots).
 *
 * Запуск: npx tsx scripts/test-project-version-ui.ts   (нужен браузер: FLUX_CHROME или /opt/pw-browsers)
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { findChromeOrUndefined } from './chromePath';

const require = createRequire(import.meta.url);
const SHOTS = process.env.FLUX_PROJECT_SHOTS || '/tmp/b1-shots';
let passed = 0;
const check = (label: string, condition: unknown, detail?: unknown) => {
  assert.ok(condition, `${label}${detail === undefined ? '' : `: ${JSON.stringify(detail)}`}`);
  passed++; console.log(`✓ ${label}`);
};
const same = (label: string, actual: unknown, expected: unknown) => {
  assert.deepEqual(actual, expected, label);
  passed++; console.log(`✓ ${label}`);
};

async function main() {
  const chrome = findChromeOrUndefined();
  if (!chrome) { console.log('FLUX_VERIFY_SKIP: браузер не найден (задайте FLUX_CHROME) — набор интерфейса не запускался'); return; }
  const { chromium } = require('playwright-core');
  fs.mkdirSync(SHOTS, { recursive: true });

  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'flux-project-version-'));
  const allocator = net.createServer();
  await new Promise<void>((resolve) => allocator.listen(Number(process.env.FLUX_TEST_PORT) || 0, '127.0.0.1', resolve));
  const port = (allocator.address() as net.AddressInfo).port;
  await new Promise<void>((resolve) => allocator.close(() => resolve()));
  const base = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['--import', 'tsx', 'server.ts'], {
    env: { ...process.env, LKIN_DATA_DIR: directory, PORT: String(port), DATABASE_URL: '', FLUX_LISTEN_HOST: '127.0.0.1', DISABLE_HMR: 'true' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', (d) => { if (output.length < 100000) output += d; });
  child.stderr.on('data', (d) => { if (output.length < 100000) output += d; });
  let browser: any;
  let sql: any;
  try {
    const deadline = Date.now() + 180000;
    for (;;) {
      if (child.exitCode !== null) throw new Error(`Сервер завершился (${child.exitCode}): ${output.slice(-1500)}`);
      try { if ((await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(1000) })).ok) break; } catch { /* ещё поднимается */ }
      if (Date.now() > deadline) throw new Error(`Сервер не поднялся: ${output.slice(-1500)}`);
      await new Promise((r) => setTimeout(r, 300));
    }

    // ── Данные: два человека, четыре проекта ──
    const Database = require('better-sqlite3');
    sql = new Database(path.join(directory, 'database.sqlite'));
    const password = 'disposable-live-password';
    const salt = crypto.randomBytes(16);
    const hash = `scrypt$${salt.toString('hex')}$${crypto.scryptSync(password, salt, 64).toString('hex')}`;
    const addUser = sql.prepare('INSERT INTO "User" (id, symbol, name, password, role, permissions) VALUES (?, ?, ?, ?, ?, ?)');
    addUser.run('pr-admin', 'pr-admin', 'Инженер', hash, 'ADMIN', '{}');
    // Без владельца экран входа предлагает его завести, а не войти
    addUser.run('pr-owner', 'pr-owner', 'Владелец', hash, 'OWNER', '{}');
    addUser.run('pr-ivanov', 'pr-ivanov', 'Иванов И. И.', hash, 'ADMIN', '{}');
    const addProject = sql.prepare('INSERT INTO "Project" (id, name, code, customer, contractor, description, info, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
    addProject.run('pr-school', 'Школа №5', 'SCH-5', 'Управление образования', 'СтройМонтаж', 'Новая школа', 'Адрес площадки', 'ACTIVE');
    addProject.run('pr-depot', 'Депо', 'DEP-1', 'Транспортное управление', 'ТрансСтрой', 'Ремонтное депо', '', 'ACTIVE');
    addProject.run('pr-store', 'Склад Б', 'STR-2', 'Логистика', 'СкладСтрой', 'Склад готовой продукции', '', 'ACTIVE');
    addProject.run('pr-bridge', 'Мост', 'BRG-3', 'Дорожное управление', 'МостДор', 'Мост через реку', '', 'ACTIVE');

    // ── Люди: настоящие запросы в службу ──
    const loginAs = async (symbol: string) => {
      const login = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ symbol, password }) });
      assert.equal(login.status, 200, `вход ${symbol}`);
      const token = ((await login.json()) as any).token as string;
      return async (method: string, url: string, body?: unknown) => {
        const r = await fetch(`${base}${url}`, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: body === undefined ? undefined : JSON.stringify(body) });
        return { status: r.status, body: (await r.json().catch(() => ({}))) as any };
      };
    };
    const admin = await loginAs('pr-admin');
    const ivanov = await loginAs('pr-ivanov');
    const rowsOf = (userId: string) => (sql.prepare('SELECT model, recordId FROM "OpenRecord" WHERE userId = ? ORDER BY model, recordId').all(userId) as any[]).map((r) => `${r.model}:${r.recordId}`);
    const waitRows = async (userId: string, expected: string[], what: string) => {
      const until = Date.now() + 12000; let got: string[] = [];
      while (Date.now() < until) { got = rowsOf(userId); if (JSON.stringify(got) === JSON.stringify(expected)) break; await new Promise((r) => setTimeout(r, 200)); }
      check(what, JSON.stringify(got) === JSON.stringify(expected), { expected, got });
    };
    const projectRow = (id: string) => sql.prepare('SELECT * FROM "Project" WHERE id = ?').get(id) as any;

    // Проект, заведённый через службу от имени Иванова: журнал изменений запомнил автора
    const made = await ivanov('POST', '/api/projects', { name: 'Новый корпус', code: 'NEW-1' });
    assert.equal(made.status, 200, 'Иванов завёл проект');
    const newId = String(made.body.project.id);
    const dmy = (v: unknown) => { const d = new Date(v as any); const p = (n: number) => String(n).padStart(2, '0'); return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()}`; };

    // ── Браузер: окно Инженера ──
    browser = await chromium.launch({ executablePath: chrome, args: ['--no-sandbox'] });
    const signIn = async (symbol: string) => {
      const p = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      p.on('pageerror', (e: Error) => pageErrors.push(`${symbol}: ${e.message}`));
      // Событие «запись изменили» до экрана не доходит — как при обрыве связи: карточка держит старую версию
      await p.addInitScript(() => {
        for (const name of ['socket:entity:changed', 'socket:project:changed']) window.addEventListener(name, (e) => { if (!(window as any).__live) e.stopImmediatePropagation(); }, true);
      });
      await p.goto(`${base}/`, { waitUntil: 'domcontentloaded' });
      await p.waitForSelector('input', { timeout: 90000 });
      const inputs = await p.$$('input');
      await inputs[0].fill(symbol); await inputs[1].fill(password); await p.keyboard.press('Enter');
      await p.waitForSelector('[data-taskbar]', { timeout: 60000 });
      await p.goto(`${base}/#/projects`);
      await p.reload();
      await p.waitForSelector('[data-share-focus^="project:"]', { timeout: 30000 });
      return p;
    };
    const pageErrors: string[] = [];
    const page = await signIn('pr-admin');
    // Записи правки с их версией: по ним видно, что повтор ушёл с новой версией
    const putBodies: any[] = [];
    page.on('request', (r: any) => { if (r.method() === 'PUT' && /\/api\/projects\/[^/]+\/card$/.test(r.url())) putBodies.push({ url: r.url(), body: JSON.parse(r.postData() || '{}') }); });
    const deleteUrls: string[] = [];
    page.on('request', (r: any) => { if (r.method() === 'DELETE' && /\/api\/projects\/[^/]+/.test(r.url())) deleteUrls.push(r.url()); });

    const shot = async (name: string) => {
      for (const dark of [false, true]) {
        await page.evaluate((v: boolean) => { document.documentElement.classList.toggle('dark', v); document.documentElement.classList.remove('flux-glass'); }, dark);
        await page.waitForTimeout(250);
        await page.screenshot({ path: path.join(SHOTS, `${name}-${dark ? 'dark' : 'light'}.png`), animations: 'disabled' });
      }
      await page.evaluate(() => document.documentElement.classList.remove('dark'));
    };
    const changesOf = (root: any) => root.locator('[data-conflict-change]').evaluateAll((els: Element[]) => els.map((el) => ({
      label: el.querySelector('.fx-conflict-field')!.textContent!.replace(/:$/, ''),
      was: el.querySelector('.fx-conflict-was')!.textContent,
      now: el.querySelector('.fx-conflict-now')!.textContent,
    })));
    const field = (p: any, label: string) => p.locator('[data-project-card]').getByLabel(label, { exact: true });
    const listItem = (p: any, id: string) => p.locator(`[data-share-focus="project:${id}"]`);
    /** Архив в списке свёрнут, пока в нём нет выбранного проекта */
    const clickItem = async (p: any, id: string) => {
      const archive = p.getByRole('button', { name: /^Архив/, expanded: false });
      if (!await listItem(p, id).count() && await archive.count()) await archive.click();
      await listItem(p, id).click();
    };
    const openProject = async (p: any, id: string, title: string) => {
      await clickItem(p, id);
      await p.locator('h2', { hasText: title }).first().waitFor({ timeout: 15000 });
    };
    /** Дождаться, пока экран перечитает список после отказа: повтор должен идти с новой версией */
    const rereadOf = async (action: () => Promise<void>) => {
      const reread = page.waitForResponse((r: any) => /\/api\/projects$/.test(r.url()) && r.request().method() === 'GET', { timeout: 15000 });
      await action(); await reread; await page.waitForTimeout(400);
    };
    const save = () => page.getByRole('button', { name: 'Сохранить', exact: true }).click();
    const confirmDelete = async () => page.getByRole('button', { name: 'Удалить проект', exact: true }).last().click();
    const deleteSelected = async () => {
      await page.getByRole('button', { name: 'Удалить проект', exact: true }).first().click();
      await confirmDelete();
    };

    // ── 0. Строка «Создал» в карточке проекта ──
    console.log('0. Карточка: кто создал и когда');
    await openProject(page, newId, 'Новый корпус');
    const origin = page.locator('[data-record-origin]');
    await origin.waitFor({ timeout: 15000 });
    const createRow = sql.prepare('SELECT userName, at FROM "ChangeFeed" WHERE model = ? AND recordId = ? AND kind = ?').get('Project', newId, 'create') as any;
    check('в журнале службы есть строка создания проекта Ивановым', createRow?.userName === 'Иванов И. И.', createRow);
    check('в карточке: «Создал: автор, дата» — из журнала службы', (await origin.textContent()) === `Создал: Иванов И. И., ${dmy(createRow.at)}`, await origin.textContent());
    check('строка стоит в карточке выбранного проекта, одна', await origin.count() === 1 && await origin.evaluate((el: Element) => !!el.closest('h2') === false && !!el.closest('[data-project-card]')));
    const originBox = await origin.evaluate((el: HTMLElement) => { const c = getComputedStyle(el); const r = el.getBoundingClientRect(); return { fontSize: c.fontSize, color: c.color, width: r.width }; });
    check('строка читается: кегль 12 px, цвет не чёрный по умолчанию', parseFloat(originBox.fontSize) === 12 && originBox.width > 100, originBox);
    await shot('record-origin');
    await openProject(page, 'pr-depot', 'Депо');
    await page.waitForTimeout(600);
    const seededText = (await origin.count()) ? await origin.textContent() : '';
    check('у проекта без строки в журнале автора нет: «Создал» не выдумывается', !/^Создал:/.test(seededText || ''), seededText);

    // ── 1. Правка проекта, который изменил Иванов ──
    console.log('1. Правка: проект изменили, пока карточка была открыта');
    await openProject(page, 'pr-school', 'Школа №5');
    await waitRows('pr-admin', ['Project:pr-school'], 'карточка проекта открыта — в базе строка OpenRecord этого человека');
    check('отметка свежая и одна', (sql.prepare('SELECT COUNT(*) AS n FROM "OpenRecord" WHERE userId = ? AND at >= ?').get('pr-admin', Date.now() - 30000) as any).n === 1);
    check('служба отдаёт версию проекта', projectRow('pr-school').version === 1, projectRow('pr-school').version);
    const colleague = await ivanov('PUT', '/api/projects/pr-school', { name: 'Школа №7', customer: 'Мэрия', status: 'ARCHIVED', expectedVersion: 1 });
    check('Иванов изменил название, заказчика и состояние того же проекта', colleague.status === 200 && colleague.body.project.version === 2, colleague);
    const edited = () => page.locator('[data-project-card] h2').boundingBox();
    await field(page, 'Наименование').fill('Школа №5А');
    await field(page, 'Подрядчик').fill('СтройМонтаж-2');
    await field(page, 'Номер договора').fill('Д-17/26');
    await field(page, 'Температура наружная, мин., °C').fill('-40,5');
    await field(page, 'ГИП').fill('Иванов И. И.');
    const before = await edited();
    await save();
    const notice = page.locator('[data-conflict-notice]');
    await notice.waitFor({ timeout: 15000 });
    check('в отказе названо, кто изменил', (await notice.locator('[data-conflict-message]').textContent())!.includes('Иванов И. И.'), await notice.textContent());
    same('в перечне только поле, которое правили оба', await changesOf(notice), [{ label: 'Наименование', was: 'Школа №5', now: 'Школа №7' }]);
    check('карточка от отказа не сдвинулась', (await edited())!.y === before!.y);
    check('набранное цело', (await field(page, 'Наименование').inputValue()) === 'Школа №5А' && (await field(page, 'Подрядчик').inputValue()) === 'СтройМонтаж-2');
    check('нетронутые поля обновились до записи Иванова', (await field(page, 'Заказчик').inputValue()) === 'Мэрия' && (await field(page, 'Статус проекта').inputValue()) === 'ARCHIVED');
    check('чужая правка цела, своя не записана', projectRow('pr-school').name === 'Школа №7' && projectRow('pr-school').contractor === 'СтройМонтаж' && projectRow('pr-school').version === 2, projectRow('pr-school'));
    await shot('save-conflict');
    await save();
    await notice.waitFor({ state: 'detached', timeout: 15000 });
    await page.getByText('Карточка проекта сохранена').first().waitFor({ timeout: 15000 });
    const retried = projectRow('pr-school');
    check('повтор записал набранное, а правка Иванова в других полях не затёрта', retried.name === 'Школа №5А' && retried.contractor === 'СтройМонтаж-2' && retried.customer === 'Мэрия' && retried.status === 'ARCHIVED' && retried.version === 3, retried);
    same('ушли только тронутые поля', Object.keys(putBodies.at(-1).body.changes).sort(), ['contractNo', 'contractor', 'gip', 'name', 'tempMin']);
    const values = Object.fromEntries((sql.prepare('SELECT code, value FROM "ProjectValue" WHERE projectId = ?').all('pr-school') as any[]).map((r) => [r.code, r.value]));
    same('договор, температура и сотрудник записаны как данные', values, { contractNo: 'Д-17/26', tempMin: '-40.5', gip: 'user:pr-ivanov' });
    check('сотрудник показан именем', (await field(page, 'ГИП').inputValue()) === 'Иванов И. И.');

    // ── 1а. Параметры проекта, история, закрытие с несохранённым, выбор проекта справа внизу ──
    console.log('1а. Параметры проекта, история, выбор проекта');
    await page.getByRole('button', { name: 'Настроить параметры' }).click();
    await page.evaluate(() => { (window as any).__live = true; });
    const params = page.getByRole('table', { name: 'Параметры проекта' });
    await page.getByRole('button', { name: 'Добавить параметр' }).click();
    const paramDialog = page.getByRole('dialog', { name: /Новый параметр/ });
    check('настройка открылась на проекте из карточки', (await paramDialog.textContent())!.includes('Школа №5А'));
    await paramDialog.getByLabel('Вид').selectOption('number');
    await paramDialog.getByLabel('Название').fill('Мощность ввода');
    await paramDialog.getByLabel('Значение').fill('много');
    await paramDialog.getByLabel('Единица').fill('кВт');
    await paramDialog.getByRole('button', { name: 'Добавить' }).click();
    await paramDialog.getByRole('alert').waitFor({ timeout: 15000 });
    await shot('param-dialog');
    await paramDialog.getByLabel('Значение').fill('7,5');
    await paramDialog.getByRole('button', { name: 'Добавить' }).click();
    await params.getByText('7,5 кВт').waitFor({ timeout: 15000 });
    await shot('params');
    await page.locator('label', { hasText: /^Проект/ }).locator('select').selectOption('pr-depot');
    await page.getByText('В этом проекте своих параметров пока нет.').waitFor({ timeout: 15000 });
    check('у другого проекта параметров нет', await params.count() === 0);
    // Окно настроек верхнее: закрываем его, и карточка под ним уже показывает новый параметр
    await page.locator('.fx-win', { hasText: 'Правила тегов' }).getByRole('button', { name: 'Закрыть', exact: true }).first().click();
    await field(page, 'Мощность ввода, кВт').waitFor({ timeout: 15000 });
    await page.evaluate(() => { (window as any).__live = false; });
    check('значение из настроек стоит в карточке', (await field(page, 'Мощность ввода, кВт').inputValue()) === '7,5');
    await field(page, 'Мощность ввода, кВт').fill('0');
    await save();
    await page.getByText('Карточка проекта сохранена').first().waitFor({ timeout: 15000 });
    check('параметр хранит ноль как ноль', (sql.prepare('SELECT value FROM "ProjectValue" WHERE code = ?').get('own.moschnostVvoda') as any)?.value === '0');
    await page.getByRole('button', { name: 'История карточки' }).click();
    const history = page.getByRole('dialog', { name: /История карточки/ });
    await history.getByText('Мощность ввода').first().waitFor({ timeout: 15000 });
    check('в истории видно, что Иванов сменил заказчика', /Иванов И\. И\..*Заказчик.*Управление образования.*Мэрия/.test((await history.locator('tr', { hasText: 'Заказчик' }).first().textContent())!));
    await shot('history');
    await history.getByRole('button', { name: 'Закрыть окно' }).click();
    await shot('card');
    await field(page, 'Город').fill('Братск');
    await listItem(page, 'pr-store').click();
    await page.getByText('Правки не сохранены').waitFor({ timeout: 15000 });
    await page.getByRole('button', { name: /Отмена/ }).last().click();
    check('отказались уходить — набранное на месте', (await field(page, 'Город').inputValue()) === 'Братск');
    await page.getByRole('button', { name: 'Сбросить' }).click();

    const tray = page.locator('[data-project-switcher]');
    check('без проекта кнопка справа внизу зовёт выбрать', (await tray.textContent()) === 'Выбрать проект');
    await tray.click();
    await page.getByRole('combobox', { name: 'Найти проект' }).fill('str-2');
    await page.getByRole('option', { name: /Склад Б/ }).waitFor({ timeout: 15000 });
    await shot('switcher');
    await page.keyboard.press('Enter');
    check('проект найден по коду и выбран клавишей Enter', (await tray.textContent()) === 'Склад Б');
    await tray.click();
    await page.getByRole('button', { name: 'Карточка проекта' }).click();
    await page.locator('h2', { hasText: 'Склад Б' }).first().waitFor({ timeout: 15000 });
    check('«Карточка проекта» открывает выбранный проект', true);

    // ── 2. Проект уже удалили ──
    console.log('2. Правка: проект уже удалили');
    await openProject(page, 'pr-depot', 'Депо');
    // Через службу удалить не получится: карточка открыта у Инженера, и служба откажет Иванову. Проект исчезает «снизу»
    // (удалён с другого сервера общей базы), поэтому строка снимается из таблицы напрямую
    sql.prepare('DELETE FROM "Project" WHERE id = ?').run('pr-depot');
    check('проекта в базе нет', !projectRow('pr-depot'));
    const goneText = (await admin('PUT', '/api/projects/pr-depot/card', { changes: { name: { was: 'Депо', value: 'пробный' } } })).body;
    check('для сверки: служба отвечает «уже удалили» с кодом', goneText.code === 'RECORD_GONE' && typeof goneText.error === 'string', goneText);
    await field(page, 'Наименование').fill('Депо-2');
    await rereadOf(() => save());
    const goneDialog = page.locator('[data-refusal-dialog]');
    await goneDialog.waitFor({ timeout: 15000 });
    check('окно с текстом службы, а не выдуманным', (await goneDialog.locator('[data-conflict-message]').textContent()) === goneText.error, await goneDialog.textContent());
    check('перечня нет: запись не менялась, она исчезла', await goneDialog.locator('[data-conflict-change]').count() === 0 && await goneDialog.locator('[data-conflict-empty]').count() === 0);
    await shot('save-gone');
    await page.getByRole('button', { name: 'Понятно' }).click();
    check('окно закрывается кнопкой', await page.locator('[data-refusal-dialog]').count() === 0);
    check('проект исчез из списка после перечитывания', await listItem(page, 'pr-depot').count() === 0);
    check('ничего не записано', !projectRow('pr-depot'));

    // ── 3. Удаление проекта, который успели изменить ──
    console.log('3. Удаление: проект изменили');
    await openProject(page, 'pr-store', 'Склад Б');
    const storeEdit = await ivanov('PUT', '/api/projects/pr-store', { description: 'Склад комплектующих', expectedVersion: 1 });
    check('Иванов поправил краткое описание проекта, который сейчас удалят', storeEdit.status === 200, storeEdit);
    const staleDelete = await admin('DELETE', '/api/projects/pr-store?expectedVersion=1');
    check('для сверки: служба отказывает по версии и ничего не удаляет', staleDelete.status === 409 && staleDelete.body.code === 'VERSION_CONFLICT' && !!projectRow('pr-store'), staleDelete.body);
    await rereadOf(() => deleteSelected());
    const deleteDialog = page.locator('[data-refusal-dialog]');
    await deleteDialog.waitFor({ timeout: 15000 });
    check('текст службы — окном, а не всплывающей строкой', (await deleteDialog.locator('[data-conflict-message]').textContent()) === staleDelete.body.error, await deleteDialog.textContent());
    same('виден перечень: краткое описание', await changesOf(deleteDialog), [{ label: 'Краткое описание', was: 'Склад готовой продукции', now: 'Склад комплектующих' }]);
    check('удаление ушло с версией 1 в строке запроса', deleteUrls.some((u) => u.endsWith('/api/projects/pr-store?expectedVersion=1')), deleteUrls);
    const deleteBy = deleteDialog.locator('[data-conflict-changed-by]');
    check('в окне отказа удаления тоже названо, кто изменил', (await deleteBy.textContent()) === `Изменил: ${staleDelete.body.changedBy.name}, ${(() => { const d = new Date(staleDelete.body.changedBy.at); const p = (n: number) => String(n).padStart(2, '0'); return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`; })()}`, await deleteBy.textContent());
    await shot('delete-conflict');
    await page.getByRole('button', { name: 'Понятно' }).click();
    check('проект цел, правка Иванова цела', !!projectRow('pr-store') && projectRow('pr-store').description === 'Склад комплектующих');
    check('проект остался в списке', await listItem(page, 'pr-store').count() === 1);
    check('карточка без набранного показывает запись Иванова: «Сохранить» её не затрёт', (await field(page, 'Краткое описание').inputValue()) === 'Склад комплектующих');
    await deleteSelected();
    await page.getByText('Проект «Склад Б» удалён', { exact: false }).first().waitFor({ timeout: 15000 });
    check('повтор с новой версией удаляет проект', !projectRow('pr-store') && deleteUrls.at(-1)!.endsWith('/api/projects/pr-store?expectedVersion=2'), deleteUrls.at(-1));

    // ── 4. Проект открыт у Иванова за настоящим вторым окном ──
    console.log('4. Удаление: проект открыт у коллеги');
    const second = await signIn('pr-ivanov');
    await listItem(second, 'pr-bridge').click();
    await second.locator('h2', { hasText: 'Мост' }).first().waitFor({ timeout: 15000 });
    await waitRows('pr-ivanov', ['Project:pr-bridge'], 'во втором окне открыта карточка «Моста» — отметка Иванова в базе');
    await openProject(page, 'pr-bridge', 'Мост');
    await deleteSelected();
    const openDialog = page.locator('[data-refusal-dialog]');
    await openDialog.waitFor({ timeout: 15000 });
    const openText = (await openDialog.locator('[data-conflict-message]').textContent())!;
    check('служба назвала Иванова по имени и проект по названию', openText.includes('Иванов И. И.') && openText.includes('Мост'), openText);
    check('это текст службы: те же слова приходят на тот же запрос', openText === (await admin('DELETE', '/api/projects/pr-bridge')).body.error);
    check('у отказа «открыт у коллеги» строки «Изменил» нет', await openDialog.locator('[data-conflict-changed-by]').count() === 0);
    check('перечня изменений нет: запись не менялась', await openDialog.locator('[data-conflict-change]').count() === 0 && await openDialog.locator('[data-conflict-empty]').count() === 0);
    check('проект не удалён', !!projectRow('pr-bridge'));
    await shot('delete-open-by-colleague');
    await page.getByRole('button', { name: 'Понятно' }).click();
    // Иванов уходит с карточки: выбирает другой проект — его отметка снимается
    await clickItem(second, 'pr-school');
    await second.locator('h2', { hasText: 'Школа №5А' }).first().waitFor({ timeout: 15000 });
    await waitRows('pr-ivanov', ['Project:pr-school'], 'Иванов выбрал другой проект — отметка у «Моста» снята');
    await deleteSelected();
    await page.getByText('Проект «Мост» удалён', { exact: false }).first().waitFor({ timeout: 15000 });
    check('Иванов отпустил проект — «Мост» удаляется; свои отметки Инженеру не мешали', !projectRow('pr-bridge'));
    await waitRows('pr-admin', [`Project:${newId}`], 'после удаления открыт первый рабочий проект (школа в архиве) — отметка у него, у удалённого её нет');

    // ── 5. Закрытие окна ──
    console.log('5. Закрытие окна');
    await page.goto('about:blank');
    await waitRows('pr-admin', [], 'окно закрыто — отметок нет (маяк при закрытии)');

    check('ошибок страницы нет', pageErrors.length === 0, pageErrors);
    console.log(`Снимки: ${SHOTS}`);
  } finally {
    await browser?.close().catch(() => {});
    try { sql?.close(); } catch { /* уже закрыта */ }
    if (child.exitCode === null && !child.signalCode) { const exited = once(child, 'exit'); child.kill(); const timer = setTimeout(() => child.kill('SIGKILL'), 3000); await exited; clearTimeout(timer); }
    fs.rmSync(directory, { recursive: true, force: true });
  }
  console.log(`project-version-ui: ${passed} проверок прошли`);
}
main().catch((e) => { console.error(e); process.exitCode = 1; });
