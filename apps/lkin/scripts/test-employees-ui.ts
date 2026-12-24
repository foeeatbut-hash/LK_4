import assert from 'node:assert/strict';
import { chromium, type Page } from 'playwright-core';
import { employeeMatches } from '../src/lib/employeeSearch';
import { cardChanges, cardForm, rebaseCard } from '../src/lib/employeeCard';
import { employeeState } from '../src/lib/employeeState';
/**
 * Экран «Сотрудники», путь администратора: завести → передать пароль → права →
 * проекты → сброс пароля → отключить → уволить → вернуть, и одновременная
 * правка двумя администраторами. Ответы сервера заданы сценарием; настоящие
 * правила проверяет scripts/test-employees-live.ts.
 * SHOT=путь — снимки в обеих темах.
 */
const BASE = process.env.FLUX_UI_URL || 'http://127.0.0.1:5173';
let checks = 0;
const check = (label: string, condition: boolean, detail?: unknown) => { assert.ok(condition, `${label}${detail === undefined ? '' : `: ${JSON.stringify(detail)}`}`); checks++; };
const week = () => new Date(Date.now() + 7 * 864e5).toISOString();
const on = { enabled: true, until: null };

// ── Логика без экрана ───────────────────────────────────────────────────
{
  const text = 'Королёв Иван Петрович 4519 Инженер ОВиК';
  check('поиск: слова в любом порядке', employeeMatches(text, 'иван корол'));
  check('поиск: «е» находит «ё»', employeeMatches(text, 'королев'));
  check('поиск: не та раскладка', employeeMatches(text, 'bdfy'));
  check('поиск: лишнее слово не находит', !employeeMatches(text, 'иван сидоров'));
  const u: any = { id: 'u', name: 'Петров Пётр', lastName: 'Петров', firstName: 'Пётр', middleName: 'Ильич', symbol: '1', role: 'CAD', positionCode: 'CAD', permissions: JSON.stringify({ 'files.upload': on }) };
  const base = cardForm(u);
  check('нетронутая карточка ничего не отправляет', Object.keys(cardChanges(base, cardForm(u))).length === 0);
  const mine = { ...base, symbol: '2', perms: { ...base.perms, 'tags.manage': on } };
  const theirs = cardForm({ ...u, lastName: 'Петровский', permissions: JSON.stringify({ 'files.upload': on, 'log.view': on }) });
  const merged = rebaseCard(base, mine, theirs);
  check('чужая и своя правка складываются', merged.symbol === '2' && merged.lastName === 'Петровский' && !!merged.perms['log.view'] && !!merged.perms['tags.manage'] && !!merged.perms['files.upload'], merged);
  check('отправляется только своё', JSON.stringify(Object.keys(cardChanges(theirs, merged)).sort()) === '["permissions","symbol"]', cardChanges(theirs, merged));
  check('уволенный важнее отключённого', employeeState({ ...u, isActive: false, dismissedAt: new Date() }).kind === 'dismissed');
  check('просроченный временный пароль виден', employeeState({ ...u, mustChangePassword: true, tempPasswordUntil: new Date(Date.now() - 1000) }).label === 'Пароль просрочен');
}

const roles = [
  { id: 'r1', code: 'CAD', name: 'Конструктор', description: '', color: 'violet', icon: 'ruler', level: 50, isSystem: false, permissions: JSON.stringify({ 'tags.manage': on }), sortOrder: 10 },
  { id: 'r2', code: 'MANAGER', name: 'Менеджер проектов', description: '', color: 'amber', icon: 'briefcase', level: 20, isSystem: true, permissions: '{}', sortOrder: 20 },
];

/** Сервер в памяти: столько правил, сколько нужно экрану */
async function serve(page: Page, users: any[]) {
  const writes: Array<{ method: string; url: string; body: any }> = [];
  const projects = [
    { id: 'p1', name: 'Цех 1', code: 'P-1', status: 'active', open: false, members: 2, member: false },
    { id: 'p2', name: 'Цех 2', code: 'P-2', status: 'active', open: false, members: 1, member: true },
    { id: 'p3', name: 'Открытый проект', code: 'P-3', status: 'active', open: true, members: 0, member: false },
  ];
  await page.route('**/api/**', async (route) => {
    const url = route.request().url().replace(/^.*\/api/, '');
    const method = route.request().method();
    const body = method === 'GET' ? null : route.request().postDataJSON?.() ?? null;
    if (method !== 'GET') writes.push({ method, url, body });
    const json = (value: any, status = 200) => route.fulfill({ status, json: value });
    if (url.startsWith('/departments')) return json({ rootId: 'root', unassigned: 0, departments: [] });
    if (url === '/roles') return json({ roles });
    if (url === '/users' && method === 'GET') return json(users);
    if (url === '/users' && method === 'POST') {
      const holder = users.find((u) => u.symbol === body.symbol);
      if (holder) return json({ code: 'P2002', message: `Логин «${body.symbol}» уже занят: ${holder.name}. Выберите другой.` }, 400);
      const created = { id: `n${users.length}`, name: `${body.lastName} ${body.firstName}`, ...body, role: body.positionCode, extraPositions: null, isActive: true, version: 1, mustChangePassword: true, tempPasswordUntil: week(), createdAt: new Date().toISOString() };
      users.push(created);
      return json({ ...created, temporaryPassword: 'abcd-efgh-jkmn' });
    }
    const m = /^\/users\/([^/]+)(?:\/([^/]+))?$/.exec(url);
    const u = m && users.find((x) => x.id === m[1]);
    if (!u) return json([]);
    if (m![2] === 'projects' && method === 'GET') return json({ seesAll: false, mayEdit: true, projects });
    if (m![2] === 'projects') return json({ success: true });
    if (body?.expectedVersion !== undefined && body.expectedVersion !== u.version) return json({ success: false, code: 'VERSION_CONFLICT', message: 'Этот профиль только что изменил другой администратор.', current: u }, 409);
    u.version += 1;
    if (m![2] === 'reset-password') { Object.assign(u, { mustChangePassword: true, tempPasswordUntil: week() }); return json({ success: true, user: u, temporaryPassword: 'wxyz-2345-6789', tempPasswordUntil: u.tempPasswordUntil }); }
    if (m![2] === 'status') { Object.assign(u, { isActive: body.status === 'active', dismissedAt: body.status === 'dismissed' ? new Date().toISOString() : null }); return json({ success: true, user: u }); }
    const { expectedVersion: _v, extraPositions, ...rest } = body;
    Object.assign(u, rest, extraPositions ? { extraPositions: JSON.stringify(extraPositions) } : {});
    return json({ success: true, user: u });
  });
  return writes;
}

async function run() {
  const browser = await chromium.launch({ executablePath: process.env.FLUX_CHROME || '/usr/bin/chromium', args: ['--no-sandbox'] });
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, permissions: ['clipboard-read', 'clipboard-write'] });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const users: any[] = [
      { id: 'u0', name: 'Раупов Хусрав', lastName: 'Раупов', firstName: 'Хусрав', middleName: '', gender: 'M', symbol: '4519', role: 'CAD', positionCode: 'CAD', isActive: true, version: 3, lastLoginAt: new Date().toISOString(), createdAt: new Date().toISOString(), permissions: null },
      { id: 'u1', name: 'Давний Сотрудник', lastName: 'Давний', firstName: 'Сотрудник', symbol: '1000', role: 'MANAGER', positionCode: 'MANAGER', isActive: false, dismissedAt: new Date().toISOString(), version: 1, createdAt: new Date().toISOString() },
      ...Array.from({ length: 230 }, (_, i) => ({ id: `m${i}`, name: `Массов Номер${i}`, lastName: 'Массов', firstName: `Номер${i}`, symbol: `m${i}`, role: 'MANAGER', positionCode: 'MANAGER', isActive: true, version: 1, lastLoginAt: new Date().toISOString(), createdAt: new Date().toISOString() })),
    ];
    const writes = await serve(page, users);
    const last = (url: string) => [...writes].reverse().find((w) => w.url === url);
    const snap = async (name: string) => {
      const shot = process.env.SHOT;
      if (!shot) return;
      for (const dark of [false, true]) {
        await page.evaluate((d) => document.documentElement.classList.toggle('dark', d), dark);
        await page.waitForTimeout(400);
        await page.screenshot({ path: shot.replace(/\.png$/, `-${name}${dark ? '-dark' : ''}.png`) });
      }
      await page.evaluate(() => document.documentElement.classList.remove('dark'));
    };
    const button = (name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' });
    /** Подтвердить действие в окне вопроса: его кнопка — последняя с таким именем */
    const confirm = (name: string) => button(name).last().click();
    const search = page.getByLabel('Поиск сотрудника');
    const rows = page.locator('.fx-table tbody tr');
    const cardState = page.locator('[data-employee-state]');

    await page.goto(`${BASE}/scripts/fixtures/employees-ui.html`);
    await rows.first().waitFor();

    // ── Список ──
    check('длинный список рисуется частями', await rows.count() === 200, await rows.count());
    await button(/Показать ещё/).click();
    check('«Показать ещё» добавляет остальных, уволенных нет', await rows.count() === 231, await rows.count());
    await search.fill('hfegjd');
    check('поиск в чужой раскладке находит', await rows.count() === 1 && (await rows.first().innerText()).includes('Раупов'));
    await search.fill('');
    await snap('list');

    // ── Создание ──
    await button('Добавить сотрудника').click();
    await page.getByPlaceholder('Раупов', { exact: true }).fill('Новикова');
    await page.getByPlaceholder('Хусрав', { exact: true }).fill('Ольга');
    await page.getByPlaceholder('Например, 4519').fill('4519');
    await page.getByLabel('Основная должность').selectOption('CAD');
    await button('Зарегистрировать').click();
    await page.getByText('уже занят: Раупов Хусрав').waitFor();
    check('занятый логин: сказано кем, форма не пропала', await page.getByPlaceholder('Раупов', { exact: true }).inputValue() === 'Новикова');
    await page.getByPlaceholder('Например, 4519').fill('7001');
    await snap('register');
    await button('Зарегистрировать').click();
    await page.locator('[data-credential="password"]').waitFor();
    const sent = last('/users')!.body;
    check('пароль придумывает сервер, обычные права по умолчанию', !('password' in sent) && !('permissions' in sent), sent);
    check('показаны логин и временный пароль', await page.locator('[data-credential="login"]').innerText() === '7001' && await page.locator('[data-credential="password"]').innerText() === 'abcd-efgh-jkmn');
    await snap('credentials');
    await button('Скопировать').click();
    await button('Скопировано').waitFor();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    check('в буфере логин и пароль для сотрудника', copied.includes('7001') && copied.includes('abcd-efgh-jkmn'), copied);

    // ── Права сразу после создания ──
    await button('Настроить доступ').click();
    await cardState.waitFor();
    check('карточка открылась на правах, пароля в ней нет', await page.getByRole('tab', { name: 'Права' }).getAttribute('aria-selected') === 'true' && !(await page.locator('body').innerText()).includes('abcd-efgh-jkmn'));
    const group = page.locator('[data-permission-group="Теги"]');
    check('права собраны по программам', await page.locator('[data-permission-group]').count() > 5 && await group.count() === 1);
    await group.getByRole('button', { name: /^Теги/ }).click();
    const tags = page.getByRole('switch', { name: 'Создание и правка тегов', exact: true });
    check('право от должности включено', await tags.isChecked());
    await snap('rights');
    await tags.click();
    check('снятое право должности — личный запрет', (await group.innerText()).includes('запрещено лично'));

    // ── Проекты ──
    await page.getByRole('tab', { name: 'Проекты' }).click();
    await page.getByRole('switch', { name: 'Доступ к проекту: Цех 1' }).click();
    await page.getByRole('switch', { name: 'Доступ к проекту: Цех 2' }).click();
    check('у открытого проекта переключателя нет', await page.getByRole('switch', { name: /Открытый проект/ }).count() === 0 && await page.getByText('Открытый проект').count() === 1);
    await snap('projects');
    await button('Сохранить').click();
    await cardState.waitFor({ state: 'detached' });
    const created = users[users.length - 1];
    const put = last(`/users/${created.id}`)!.body;
    check('ушли только права и версия', JSON.stringify(Object.keys(put).sort()) === '["expectedVersion","permissions"]' && JSON.parse(put.permissions)['tags.manage']?.enabled === false, put);
    check('проекты: одной правкой добавлен и убран', JSON.stringify(last(`/users/${created.id}/projects`)!.body) === '{"add":["p1"],"remove":["p2"]}', last(`/users/${created.id}/projects`)!.body);
    await button(/^Ждут входа/).click();
    check('отбор «Ждут входа» показывает нового', await rows.count() === 1 && (await rows.first().innerText()).includes('Новикова'));
    await rows.first().dblclick();
    check('ни разу не входившего можно удалить', await button('Удалить профиль').count() === 1);
    await button('Отмена').click();
    await button('Все').click();

    // ── Сброс пароля при незаконченной правке, конфликт ──
    await search.fill('раупов');
    await rows.first().dblclick();
    await cardState.waitFor();
    check('у работавшего кнопки удаления нет', await button('Удалить профиль').count() === 0);
    const login = page.locator('.fx-dialog input.code');
    await login.fill('4520');
    await button('Сбросить пароль').click();
    await confirm('Выдать пароль');
    await page.locator('[data-credential="password"]').waitFor();
    check('после сброса — новый пароль', await page.locator('[data-credential="password"]').innerText() === 'wxyz-2345-6789');
    await button('Готово').click();
    check('сброс не стёр начатую правку', await login.inputValue() === '4520' && (await cardState.getAttribute('data-employee-state')) === 'waiting');
    Object.assign(users[0], { positionCode: 'MANAGER', role: 'MANAGER', version: users[0].version + 1 }); // коллега сменил должность
    await button('Сохранить').click();
    await page.locator('[data-conflict-notice]').waitFor();
    const notice = await page.locator('[data-conflict-notice]').innerText();
    check('конфликт: видно, что изменил коллега', notice.includes('Должность') && notice.includes('Менеджер проектов'), notice);
    check('своя правка осталась, чужая подхвачена', await login.inputValue() === '4520' && await page.getByLabel('Основная должность').inputValue() === 'MANAGER');
    await snap('conflict');
    await button('Сохранить').click();
    await cardState.waitFor({ state: 'detached' });
    check('повторное сохранение прошло и не вернуло должность', users[0].symbol === '4520' && users[0].positionCode === 'MANAGER');

    // ── Закрытие с несохранённым, отключение, увольнение, возврат ──
    await rows.first().dblclick();
    await login.fill('9999');
    await button('Отмена').click();
    await page.getByText('Закрыть карточку без сохранения?').waitFor();
    check('несохранённое не теряется молча', await cardState.count() === 1);
    await confirm('Закрыть');
    await cardState.waitFor({ state: 'detached' });
    await rows.first().dblclick();
    await button('Отключить').click();
    await confirm('Отключить');
    await page.locator('[data-employee-state="off"]').waitFor();
    check('отключённому пароль не сбрасывают', await button('Сбросить пароль').isDisabled());
    await button('Включить').click();
    await page.locator('[data-employee-state="waiting"]').waitFor();
    await button('Уволить').click();
    await confirm('Уволить');
    await page.locator('[data-employee-state="dismissed"]').waitFor();
    await snap('dismissed');
    await button('Отмена').click();
    await cardState.waitFor({ state: 'detached' });
    check('уволенного в общем списке нет', await rows.count() === 0);
    await button(/^Уволены/).click();
    check('уволенный — в своём отборе', await rows.count() === 1);
    await rows.first().dblclick();
    await button('Вернуть на работу').click();
    await page.locator('[data-employee-state="waiting"]').waitFor();
    check('вернулся на работу', users[0].isActive === true && !users[0].dismissedAt);

    check(`нет ошибок страницы: ${errors.join('; ')}`, errors.length === 0);
    console.log(`${checks} проверок экрана профилей пройдено, 0 провалено`);
  } finally { await browser.close(); }
}
void run().catch((error) => { console.error(error); process.exitCode = 1; });
