/**
 * Встроенные тестовые профили: флаг, создание, повторный запуск, вход, отказ на боевом сервере.
 * Поднимает свои серверы на пустых базах (порты 3560–3564, диапазон G4), общий сервер :3000 не нужен.
 *
 * Переписан под текущее правило (S20, server/testProfiles.ts): профили выключены по умолчанию,
 * включаются только явным LKIN_TEST_PROFILES=1 и никогда при NODE_ENV=production; после
 * выключения режима профили остаются в базе, но войти ими нельзя (U7). Прежний набор ждал
 * «по умолчанию включены» и «production + =1 — включены» и падал на первой же проверке.
 */
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { TEST_PASSWORD, TEST_PROFILES, testProfilesEnabled } from '../server/testProfiles';

let checks = 0;
const check = (name: string, value: unknown) => { assert.ok(value, name); checks++; console.log('✓', name); };

check('по умолчанию тестовые профили выключены', testProfilesEnabled({}) === false);
check('LKIN_TEST_PROFILES=1 — включены', testProfilesEnabled({ LKIN_TEST_PROFILES: '1' }) === true);
check('LKIN_TEST_PROFILES=" 1 " — включены (пробелы не мешают)', testProfilesEnabled({ LKIN_TEST_PROFILES: ' 1 ' }) === true);
check('NODE_ENV=development и =1 — включены', testProfilesEnabled({ NODE_ENV: 'development', LKIN_TEST_PROFILES: '1' }) === true);
check('другие значения (true, yes, 0, пусто) не включают', ['true', 'yes', '0', ''].every(v => testProfilesEnabled({ LKIN_TEST_PROFILES: v }) === false));
check('NODE_ENV=production без согласия — выключены', testProfilesEnabled({ NODE_ENV: 'production' }) === false);
check('NODE_ENV=production и пустое значение — выключены', testProfilesEnabled({ NODE_ENV: 'production', LKIN_TEST_PROFILES: '' }) === false);
check('NODE_ENV=production и LKIN_TEST_PROFILES=1 — всё равно выключены', testProfilesEnabled({ NODE_ENV: 'production', LKIN_TEST_PROFILES: '1' }) === false);
check('NODE_ENV=Production (регистр) и =1 — выключены', testProfilesEnabled({ NODE_ENV: ' Production ', LKIN_TEST_PROFILES: '1' }) === false);
check('профили покрывают владельца, администратора, менеджера, инженера и наблюдателя',
  ['OWNER', 'ADMIN', 'MANAGER', 'ENGINEER_VENT', 'TEST_OBSERVER'].every(r => TEST_PROFILES.some(p => p.role === r)));

const ROOT = path.resolve(import.meta.dirname, '..');
const procs: ChildProcess[] = [];
const dirs: string[] = [];

async function start(port: number, dataDir: string, env: Record<string, string>): Promise<ChildProcess> {
  const clean: NodeJS.ProcessEnv = { ...process.env };
  delete clean.NODE_ENV; delete clean.LKIN_TEST_PROFILES; delete clean.LKIN_OWNER_SETUP_CODE;
  const proc = spawn(process.execPath, ['--import', 'tsx', path.join(ROOT, 'server.ts')], {
    cwd: ROOT, stdio: 'ignore',
    env: { ...clean, PORT: String(port), LKIN_DATA_DIR: dataDir, LKIN_DB: 'sqlite', ...env },
  });
  procs.push(proc);
  for (let i = 0; i < 600; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/api/test-profiles`);
      if (r.ok) return proc;
    } catch { /* ещё не поднялся */ }
    await new Promise(r => setTimeout(r, 200));
  }
  throw new Error('Сервер не запустился');
}
const stop = (p: ChildProcess) => new Promise<void>(resolve => { p.once('exit', () => resolve()); p.kill('SIGTERM'); setTimeout(() => p.kill('SIGKILL'), 5000).unref(); });
const login = async (port: number, symbol: string, password: string) => {
  const res = await fetch(`http://127.0.0.1:${port}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ symbol, password }) });
  return { status: res.status, body: await res.json() as any };
};
const json = async (port: number, url: string) => (await fetch(`http://127.0.0.1:${port}${url}`)).json() as Promise<any>;

(async () => {
  try {
    // 1. Включено явным =1: профили есть, вход работает, код запуска владельца не нужен
    const dir1 = fs.mkdtempSync(path.join(os.tmpdir(), 'lkin-tp-on-')); dirs.push(dir1);
    let p1 = await start(3560, dir1, { LKIN_TEST_PROFILES: '1' });
    const list = await json(3560, '/api/test-profiles');
    check('список профилей отдаётся', list.enabled === true && list.profiles.length === TEST_PROFILES.length);
    let firstToken = '';
    for (const p of TEST_PROFILES) {
      const r = await login(3560, p.symbol, TEST_PASSWORD);
      if (p.symbol === 'test.engineer') firstToken = r.body.token;
      check(`вход ${p.symbol}`, r.status === 200 && r.body.success === true && r.body.token);
      check(`${p.symbol}: роль ${p.role}`, r.body.user.role === p.role);
      check(`${p.symbol}: пароль не уходит клиенту`, !('password' in r.body.user));
    }
    check('неверный пароль не пускает', (await login(3560, 'test.owner', 'неверный-пароль')).status === 401);
    check('владелец создан — создание владельца по коду не требуется', (await json(3560, '/api/owner/setup')).needed === false);
    check('файла кода запуска владельца нет', !fs.existsSync(path.join(dir1, 'owner-setup-code.txt')));

    // 2. Повторный запуск на тех же данных: ничего не дублируется, вход прежний
    await stop(p1);
    p1 = await start(3560, dir1, { LKIN_TEST_PROFILES: '1' });
    check('после перезапуска вход работает', (await login(3560, 'test.manager', TEST_PASSWORD)).status === 200);
    const me = (port: number, token: string) => fetch(`http://127.0.0.1:${port}/api/auth/me`, { headers: { Authorization: `Bearer ${token}` } });
    check('сессия до перезапуска при включённом режиме действует (контроль для шага 3)', (await me(3560, firstToken)).status === 200);
    const ownerLogin = await login(3560, 'test.owner', TEST_PASSWORD);
    const engineerLogin = await login(3560, 'test.engineer', TEST_PASSWORD);
    const users = await (await fetch('http://127.0.0.1:3560/api/users', { headers: { Authorization: `Bearer ${ownerLogin.body.token}` } })).json() as any;
    const testUsers = (Array.isArray(users) ? users : users.users || []).filter((u: any) => String(u.symbol).startsWith('test.'));
    check('повторный запуск не создаёт дублей', testUsers.length === TEST_PROFILES.length);
    await stop(p1);

    // 3. Тот же каталог без флага: профили остались в базе, но войти ими нельзя, старая сессия не действует (U7)
    p1 = await start(3561, dir1, {});
    const offList = await json(3561, '/api/test-profiles');
    check('без флага список профилей пуст', offList.enabled === false && offList.profiles.length === 0);
    check('без флага войти тестовым профилем нельзя', (await login(3561, 'test.engineer', TEST_PASSWORD)).status === 401);
    const oldSession = await me(3561, engineerLogin.body.token);
    const oldBody = await oldSession.json() as any;
    check('сессия, выданная при включённом режиме, после выключения не действует', oldSession.status === 401 && /Тестовые профили выключены/.test(String(oldBody.error)));
    await stop(p1);

    // 4. По умолчанию (флага нет) на пустой базе: профилей нет, нужен код владельца
    const dir0 = fs.mkdtempSync(path.join(os.tmpdir(), 'lkin-tp-default-')); dirs.push(dir0);
    const p0 = await start(3562, dir0, { LKIN_OWNER_SETUP_CODE: 'dev-code-123' });
    const def = await json(3562, '/api/test-profiles');
    check('по умолчанию список пуст', def.enabled === false && def.profiles.length === 0);
    check('по умолчанию войти тестовым профилем нельзя', (await login(3562, 'test.owner', TEST_PASSWORD)).status === 401);
    check('по умолчанию нужен код владельца', (await json(3562, '/api/owner/setup')).needed === true);
    await stop(p0);

    // 5. Боевой режим без согласия: профилей нет, войти нельзя, нужен код владельца
    const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'lkin-tp-prod-')); dirs.push(dir2);
    const p2 = await start(3563, dir2, { NODE_ENV: 'production', LKIN_OWNER_SETUP_CODE: 'prod-code-123' });
    const off = await json(3563, '/api/test-profiles');
    check('в боевом режиме список пуст', off.enabled === false && off.profiles.length === 0);
    check('в боевом режиме войти тестовым профилем нельзя', (await login(3563, 'test.owner', TEST_PASSWORD)).status === 401);
    check('в боевом режиме нужен код владельца', (await json(3563, '/api/owner/setup')).needed === true);
    await stop(p2);

    // 6. Боевой режим и LKIN_TEST_PROFILES=1: всё равно выключены (S20)
    const dir3 = fs.mkdtempSync(path.join(os.tmpdir(), 'lkin-tp-optin-')); dirs.push(dir3);
    const p3 = await start(3564, dir3, { NODE_ENV: 'production', LKIN_TEST_PROFILES: '1', LKIN_OWNER_SETUP_CODE: 'prod-code-456' });
    check('production и =1 — список пуст', (await json(3564, '/api/test-profiles')).enabled === false);
    check('production и =1 — войти тестовым профилем нельзя', (await login(3564, 'test.engineer', TEST_PASSWORD)).status === 401);
    check('production и =1 — нужен код владельца', (await json(3564, '/api/owner/setup')).needed === true);
    await stop(p3);

    console.log(`\nПроверок пройдено: ${checks}`);
  } finally {
    for (const p of procs) if (p.exitCode === null) p.kill('SIGKILL');
    for (const d of dirs) fs.rmSync(d, { recursive: true, force: true });
  }
})().catch(error => { console.error('✗', error); process.exit(1); });
