/**
 * Рабочий стол целиком: настоящая служба и база, настоящий браузер, пробная папка вместо стола Windows.
 *
 *   1. Стол показывает файлы папки; созданное, переименованное и убранное здесь меняется на диске, и наоборот.
 *   2. Окна, места значков и закреплённое переживают перезагрузку и вход с «другого компьютера»
 *      (чистый браузер); другой сотрудник их не видит.
 *   3. Маленький экран: окно не остаётся за краем. Клавиатура. Зависшая программа не открывается сама.
 *   4. Две записи одного стола: проигравшая получает 409 и нынешнее значение; чужой стол недоступен.
 *
 * Диск: если служба знает стол Windows (server/disk, папки заданы через LKIN_DESKTOP_DIR и
 * LKIN_PUBLIC_DESKTOP_DIR), отвечает она; иначе — заглушка `disk` ниже. Настоящего рабочего стола Windows
 * здесь нет в обоих случаях.
 *
 * База: по умолчанию одноразовая SQLite. FLUX_TEST_DATABASE_URL — одноразовая MySQL/MariaDB с уже созданными
 * таблицами; принимается только 127.0.0.1 и имя flux_test_*.
 * Запуск: npx tsx scripts/test-desktop-shell-ui.ts   (браузер: FLUX_CHROME или /opt/pw-browsers)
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
import { TEST_PASSWORD } from '../server/testProfiles';

const require = createRequire(import.meta.url);
let passed = 0;
const check = (label: string, ok: unknown, detail?: unknown) => {
  assert.ok(ok, `${label}${detail === undefined ? '' : `: ${JSON.stringify(detail)}`}`);
  passed++; console.log(`✓ ${label}`);
};

/** Пробная папка вместо «Проводника»: столько команд, сколько нужно столу */
function disk(dirs: Record<string, string>, bin: string) {
  const drafts = new Map<string, { parent: any; name: string; bytes: Buffer }>();
  const at = (ref: any) => path.join(dirs[ref.rootId], ref.relativePath);
  const entry = (rootId: string, rel: string) => {
    const s = fs.statSync(path.join(dirs[rootId], rel));
    return { name: path.basename(rel), relativePath: rel, storage: 'windows', kind: s.isDirectory() ? 'directory' : 'file', fileId: `${s.ino}`, size: s.size, modifiedAt: s.mtime.toISOString(), linked: false };
  };
  const put = (parent: any, name: string) => ({ rootId: parent.rootId, relativePath: [parent.relativePath, name].filter(Boolean).join('/') });
  return (r: any): any => {
    try {
      const free = (ref: any) => { if (fs.existsSync(at(ref))) throw Object.assign(new Error('Такое имя уже есть.'), { code: 'EEXIST' }); return ref; };
      switch (r.action) {
        case 'roots': return { ok: true, data: [{ id: 'my', kind: 'desktop', name: 'Рабочий стол', available: true }, { id: 'all', kind: 'publicDesktop', name: 'Общий стол', available: true }] };
        case 'list': return { ok: true, data: { entries: fs.readdirSync(at(r.ref)).map((n) => entry(r.ref.rootId, [r.ref.relativePath, n].filter(Boolean).join('/'))), nextOffset: null, total: 0 } };
        case 'mkdir': { const ref = free(put(r.parent, r.name)); fs.mkdirSync(at(ref)); return { ok: true, data: entry(ref.rootId, ref.relativePath) }; }
        case 'createDraft': { const id = crypto.randomUUID(); drafts.set(id, { parent: r.parent, name: r.name, bytes: Buffer.from(r.base64, 'base64') }); return { ok: true, data: { ref: { ...put(r.parent, r.name), draftId: id } } }; }
        case 'publishDraft': { const d = drafts.get(r.ref.draftId)!; const ref = free(put(d.parent, d.name)); fs.writeFileSync(at(ref), d.bytes); return { ok: true, data: { ref, file: entry(ref.rootId, ref.relativePath) } }; }
        case 'rename': { const ref = free(put({ rootId: r.ref.rootId, relativePath: path.dirname(r.ref.relativePath).replace(/^\.$/, '') }, r.name)); fs.renameSync(at(r.ref), at(ref)); return { ok: true, data: entry(ref.rootId, ref.relativePath) }; }
        case 'move': { const ref = free(put(r.parent, r.name)); fs.renameSync(at(r.ref), at(ref)); return { ok: true, data: entry(ref.rootId, ref.relativePath) }; }
        case 'copy': { const ref = free(put(r.parent, r.name)); fs.cpSync(at(r.ref), at(ref), { recursive: true }); return { ok: true, data: entry(ref.rootId, ref.relativePath) }; }
        case 'trash': fs.renameSync(at(r.ref), path.join(bin, path.basename(r.ref.relativePath))); return { ok: true, data: {} };
        case 'fileHash': return { ok: true, data: { sha256: crypto.createHash('sha256').update(fs.readFileSync(at(r.ref))).digest('hex') } };
        case 'recycleBin': return { ok: true, data: { supported: true, items: fs.readdirSync(bin).map((name) => ({ name })) } };
        case 'watch': case 'unwatch': return { ok: true, data: {} };
        default: return { ok: false, error: { code: 'ENOTSUP', message: 'В пробной папке этого нет.' } };
      }
    } catch (e: any) { return { ok: false, error: { code: e.code || 'E', message: e.message } }; }
  };
}

function database(directory: string): Record<string, string> {
  const url = process.env.FLUX_TEST_DATABASE_URL;
  if (!url) return { LKIN_DB: 'sqlite', DATABASE_URL: '', LKIN_DATA_DIR: directory };
  const at = new URL(url);
  assert.ok(['127.0.0.1', 'localhost'].includes(at.hostname) && at.pathname.startsWith('/flux_test_'), 'проверка пишет только в одноразовую базу на этом компьютере');
  return { LKIN_DB: 'mysql', DATABASE_URL: url, LKIN_DATA_DIR: directory };
}

async function main() {
  const chrome = findChromeOrUndefined();
  if (!chrome) { console.log('FLUX_VERIFY_SKIP: браузер не найден (задайте FLUX_CHROME)'); return; }
  const { chromium } = require('playwright-core');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'lk стол '));
  const [my, all, bin] = ['Рабочий стол', 'Общий', 'Корзина'].map((n) => { const d = path.join(directory, n); fs.mkdirSync(d); return d; });
  fs.writeFileSync(path.join(my, 'Отчёт.txt'), 'x'); fs.writeFileSync(path.join(my, 'desktop.ini'), ''); fs.mkdirSync(path.join(my, 'Проект'));
  fs.writeFileSync(path.join(all, 'Excel.lnk'), 'x');
  const onDisk = () => fs.readdirSync(my).sort().join('|');

  const allocator = net.createServer();
  await new Promise<void>((r) => allocator.listen(0, '127.0.0.1', r));
  const port = (allocator.address() as net.AddressInfo).port;
  await new Promise<void>((r) => allocator.close(() => r()));
  const base = `http://127.0.0.1:${port}`;
  const env: NodeJS.ProcessEnv = { ...process.env, PORT: String(port), FLUX_LISTEN_HOST: '127.0.0.1', DISABLE_HMR: 'true', LKIN_TEST_PROFILES: '1', LKIN_DESKTOP_DIR: my, LKIN_PUBLIC_DESKTOP_DIR: all, LKIN_TEST_BIN_DIR: bin, ...database(directory) };
  delete env.NODE_ENV;
  const child = spawn(process.execPath, ['--import', 'tsx', 'server.ts'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  for (const s of [child.stdout, child.stderr]) s.on('data', (d) => { output = (output + d).slice(-20_000); });
  let browser: any;
  let last: any;
  try {
    for (const until = Date.now() + 120_000; ;) {
      if (child.exitCode !== null) throw new Error(`Сервер завершился: ${output.slice(-1500)}`);
      try { if ((await fetch(`${base}/api/test-profiles`, { signal: AbortSignal.timeout(1000) })).ok) break; } catch { /* поднимается */ }
      if (Date.now() > until) throw new Error(`Сервер не поднялся: ${output.slice(-1500)}`);
      await new Promise((r) => setTimeout(r, 300));
    }
    const session = async (symbol: string) => {
      const r = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ symbol, password: TEST_PASSWORD }) });
      const { token } = await r.json() as any;
      return async (method: string, url: string, body?: unknown) => {
        const a = await fetch(`${base}${url}`, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined });
        return { status: a.status, body: await a.json().catch(() => ({})) as any };
      };
    };
    const admin = await session('test.admin');

    const answer = disk({ my, all }, bin);
    const roots = (await admin('POST', '/api/explorer/rpc', { action: 'roots' })).body.data;
    const served = Array.isArray(roots) && roots.some((r: any) => r.kind === 'desktop');
    console.log(`Диск: ${served ? 'настоящая служба' : 'заглушка'}`);
    browser = await chromium.launch({ executablePath: chrome, args: ['--no-sandbox'] });
    const errors: string[] = [];
    /** Другой компьютер — браузер с чистой памятью */
    const computer = async (symbol: string, viewport = { width: 1440, height: 900 }) => {
      const context = await browser.newContext({ viewport });
      const page = await context.newPage();
      last = page;
      page.on('pageerror', (e: Error) => errors.push(e.message));
      if (!served) await page.route('**/api/explorer/rpc', (route: any) => route.fulfill({ json: answer(JSON.parse(route.request().postData())) }));
      await page.goto(base, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('input', { timeout: 90_000 });
      const inputs = await page.$$('input');
      await inputs[0].fill(symbol); await inputs[1].fill(TEST_PASSWORD); await page.keyboard.press('Enter');
      await page.waitForSelector('[data-desk-item]', { timeout: 90_000 });
      return page;
    };
    const icon = (page: any, id: string) => page.locator(`[data-desk-item="${id}"]`);
    const places = (page: any) => page.locator('[data-win]').evaluateAll((els: HTMLElement[]) => els.map((e) => [e.offsetLeft, e.offsetTop, e.offsetWidth, e.offsetHeight].join()).sort());
    /** Записано в базу: ждём, пока запись перестанет меняться */
    const settled = (page: any) => page.waitForTimeout(1_500);

    console.log('— Файлы');
    const a = await computer('test.engineer');
    await icon(a, 'my:отчёт.txt').waitFor();
    check('файлы, папки и общий ярлык на столе', await icon(a, 'my:проект').count() && await icon(a, 'all:excel.lnk').getAttribute('aria-label') === 'Excel');
    check('служебный файл не показан', !await icon(a, 'my:desktop.ini').count());
    check('рядом значки программ и корзина', await icon(a, 'app:/explorer').count() && await icon(a, 'app:/bin').count() + await a.locator('[data-desk-item]', { hasText: 'Корзина' }).count());

    await a.mouse.click(900, 600, { button: 'right' });
    await a.getByText('Создать', { exact: true }).hover();
    await a.getByText('Папку', { exact: true }).click();
    await a.getByLabel('Имя').fill('Расчёты'); await a.keyboard.press('Enter');
    await icon(a, 'my:расчёты').waitFor();
    check('созданная папка — настоящая и с набранным именем', onDisk().includes('Расчёты') && !onDisk().includes('Новая'), onDisk());
    await icon(a, 'my:отчёт.txt').click(); await a.keyboard.press('F2');
    await a.getByLabel('Имя').fill('Итог.txt'); await a.keyboard.press('Enter');
    await icon(a, 'my:итог.txt').waitFor();
    check('переименовано на диске', onDisk().includes('Итог.txt') && !onDisk().includes('Отчёт'), onDisk());
    fs.writeFileSync(path.join(my, 'Из Windows.txt'), 'x');
    await a.keyboard.press('F5');
    await icon(a, 'my:из windows.txt').waitFor();
    check('появившееся в Windows видно на столе', true);
    await icon(a, 'my:из windows.txt').dragTo(icon(a, 'my:расчёты'));
    await icon(a, 'my:из windows.txt').waitFor({ state: 'detached' });
    check('перетащенное в папку лежит в папке', fs.existsSync(path.join(my, 'Расчёты', 'Из Windows.txt')));
    await icon(a, 'my:итог.txt').click(); await a.keyboard.press('Delete');
    await a.getByRole('button', { name: 'В корзину' }).click();
    await icon(a, 'my:итог.txt').waitFor({ state: 'detached' });
    check('убранного на столе больше нет', !onDisk().includes('Итог.txt') && (served || fs.readdirSync(bin).includes('Итог.txt')));

    const before = await icon(a, 'my:проект').boundingBox();
    await icon(a, 'my:проект').dragTo(a.locator('[data-flux-desk]'), { targetPosition: { x: 1000, y: 500 } });
    await a.waitForTimeout(300);
    const moved = await icon(a, 'my:проект').boundingBox();
    check('значок переставлен', Math.abs(moved.x - before.x) > 300, moved);

    console.log('— Окна');
    await icon(a, 'app:/registry').dblclick();
    await icon(a, 'app:/equipment').waitFor();
    await a.locator('[data-win]').first().waitFor();
    const head = await a.locator('[data-win] .fx-win-head').first().boundingBox();
    await a.mouse.move(head.x + 200, head.y + 12); await a.mouse.down(); await a.mouse.move(head.x + 320, head.y + 90, { steps: 5 }); await a.mouse.up();
    await a.keyboard.press('Control+Alt+KeyD');
    await icon(a, 'app:/equipment').dblclick();
    await a.waitForFunction(() => document.querySelectorAll('[data-win]').length === 2);
    await a.keyboard.press('Control+Alt+ArrowRight');
    await a.waitForTimeout(500);
    const right = await a.locator('[data-win][data-active="true"]').boundingBox();
    check('Ctrl+Alt+→ ставит окно в правую половину', Math.abs(right.x - 720) <= 8 && Math.abs(right.width - 720) <= 16, right);
    await a.keyboard.press('Control+Backquote');
    await a.waitForTimeout(400);
    check('Ctrl+` поднимает другое окно, и фокус идёт за ним', await a.evaluate(() => {
      const win = document.querySelector('[data-win][data-active="true"]'); return win?.contains(document.activeElement) && (win as HTMLElement).offsetLeft < 700;
    }));
    await a.keyboard.press('Control+Alt+KeyS');
    check('Ctrl+Alt+S открывает «Пуск»', await a.getByPlaceholder(/поиск|найти/i).first().waitFor({ timeout: 5_000 }).then(() => true, () => false));
    await a.keyboard.press('Escape');
    await settled(a);
    const layout = await places(a);
    check('окон два', layout.length === 2, layout);

    await a.reload({ waitUntil: 'domcontentloaded' });
    await a.waitForFunction(() => document.querySelectorAll('[data-win]').length === 2, null, { timeout: 60_000 });
    await a.waitForTimeout(500);
    assert.deepEqual(await places(a), layout); check('после перезагрузки окна на тех же местах', true);
    const b = await computer('test.engineer');
    await b.waitForFunction(() => document.querySelectorAll('[data-win]').length === 2, null, { timeout: 60_000 });
    await b.waitForTimeout(500);
    await b.screenshot({ path: '/tmp/desk-wins.png' });
    assert.deepEqual(await places(b), layout); check('на другом компьютере — те же окна на тех же местах', true);
    await b.keyboard.press('Control+Alt+KeyD');
    const there = await icon(b, 'my:проект').boundingBox();
    await b.screenshot({ path: '/tmp/desk-b.png' });
    check('и значок там же', Math.abs(there.x - moved.x) < 2 && Math.abs(there.y - moved.y) < 2, [there, moved]);
    await settled(b);
    const small = await computer('test.engineer', { width: 640, height: 480 });
    await small.keyboard.press('Control+Backquote');
    await small.waitForFunction(() => [...document.querySelectorAll<HTMLElement>('[data-win]')].filter((e) => e.offsetWidth).length > 0);
    await small.screenshot({ path: '/tmp/desk-small.png' });
    check('на маленьком экране окна целиком видны', await small.locator('[data-win]').evaluateAll((els: HTMLElement[]) => els.filter((e) => e.offsetWidth)
      .every((e) => e.offsetLeft >= 0 && e.offsetTop >= 0 && e.offsetLeft + e.offsetWidth <= 641 && e.offsetTop + e.offsetHeight <= 480)), await places(small));
    await small.context().close();
    const other = await computer('test.manager');
    await settled(other);
    check('другой сотрудник чужих окон не видит', !await other.locator('[data-win]').count());
    await other.context().close();

    console.log('— Зависшая программа');
    const c = await computer('test.engineer');
    await c.waitForFunction(() => document.querySelectorAll('[data-win]').length === 2, null, { timeout: 60_000 });
    const ids = await c.locator('[data-win]').evaluateAll((els: HTMLElement[]) => els.map((e) => e.dataset.win));
    await c.goto('about:blank');
    // Вкладку закрыли силой: отметка «открывается» осталась
    await c.addInitScript((list: string[]) => { if (!sessionStorage.getItem('once') && location.protocol === 'http:') { sessionStorage.setItem('once', '1'); localStorage.setItem('lk_opening_windows', JSON.stringify(list)); } }, ids);
    await c.goto(base, { waitUntil: 'domcontentloaded' });
    await c.waitForFunction(() => document.querySelectorAll('[data-win]').length === 2, null, { timeout: 60_000 });
    if (!await c.getByText('в прошлый раз не ответила').first().isVisible().catch(() => false)) await c.keyboard.press('Control+Backquote');
    await c.getByText('в прошлый раз не ответила').first().waitFor();
    check('не ответившая программа сама не открылась', true);
    await c.locator('[data-win][data-active="true"]').getByRole('button', { name: 'Открыть', exact: true }).click();
    await c.waitForFunction(() => !/не ответила/.test(document.querySelector('[data-win][data-active="true"]')?.textContent || ''));
    check('и открылась по просьбе', true);

    console.log('— Запись стола');
    const mine = async () => (await admin('GET', '/api/shell')).body.parts;
    const version = (await mine()).prefs?.version || 0;
    check('первая запись принята', (await admin('PUT', '/api/shell/prefs', { version, value: { x: 1 } })).status === 200);
    const lost = await admin('PUT', '/api/shell/prefs', { version, value: { x: 2 } });
    check('вторая с той же версией — 409 с нынешним значением', lost.status === 409 && lost.body.current.value.x === 1, lost);
    const race = await Promise.all([1, 2, 3, 4].map((x) => admin('PUT', '/api/shell/prefs', { version: version + 1, value: { x } })));
    check('из четырёх одновременных принята одна', race.filter((r) => r.status === 200).length === 1, race.map((r) => r.status));
    check('без входа стол не отдают', (await fetch(`${base}/api/shell`)).status === 401);
    check('ошибок на странице нет', !errors.length, errors.slice(0, 5));
    console.log(`\nРабочий стол: ${passed} проверок (${process.env.FLUX_TEST_DATABASE_URL ? 'MySQL' : 'SQLite'})`);
  } catch (e) {
    await last?.screenshot({ path: '/tmp/desk-fail.png' }).catch(() => {});
    throw e;
  } finally {
    await browser?.close();
    if (child.exitCode === null) { child.kill('SIGTERM'); await Promise.race([once(child, 'exit'), new Promise((r) => setTimeout(r, 5000))]); child.kill('SIGKILL'); }
    fs.rmSync(directory, { recursive: true, force: true });
  }
}
main().catch((e) => { console.error('✗', e); process.exit(1); });
