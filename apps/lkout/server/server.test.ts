// Сквозная проверка сервера: настоящий процесс, пустое хранилище,
// путь «приглашение от ВЕЗА → проектировщик → проект → заявка»,
// сохранение после перезапуска и защита от подмены пользователя.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { INITIAL_PROJECTS } from '../src/data/seedData';

const ROOT = path.resolve(import.meta.dirname, '..');
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'lk-server-'));
const PORT = 3900 + Math.floor(Math.random() * 90);
const BASE = `http://127.0.0.1:${PORT}`;
let proc: ChildProcess | null = null;

async function startServer(): Promise<void> {
  proc = spawn(process.execPath, ['--import', 'tsx', path.join(ROOT, 'server/index.ts')], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), LK_DATA_DIR: DATA },
    stdio: 'ignore',
  });
  for (let i = 0; i < 100; i++) {
    try {
      await fetch(`${BASE}/api/none`);
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  throw new Error('Сервер не запустился');
}

async function stopServer(): Promise<void> {
  if (!proc) return;
  const p = proc;
  proc = null;
  await new Promise<void>((resolve) => {
    p.once('exit', () => resolve());
    p.kill('SIGTERM');
  });
}

class Client {
  cookie = '';
  async call<T = any>(name: string, ...args: unknown[]): Promise<{ status: number; body: any; result: T }> {
    const res = await fetch(`${BASE}/api/rpc/${name}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(this.cookie ? { Cookie: this.cookie } : {}) },
      body: JSON.stringify({ args }),
    });
    const setCookie = res.headers.get('set-cookie');
    if (setCookie) this.cookie = setCookie.split(';')[0];
    const body = await res.json();
    return { status: res.status, body, result: body.result as T };
  }
}

async function staffInvite(body: Record<string, unknown>, key?: string): Promise<{ status: number; body: any }> {
  const res = await fetch(`${BASE}/api/staff/invite`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Staff-Key': key ?? fs.readFileSync(path.join(DATA, 'staff.key'), 'utf8').trim(),
    },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

function lastMailCode(): string {
  const mail = fs.readFileSync(path.join(DATA, 'почта.txt'), 'utf8');
  const codes = [...mail.matchAll(/код[^:]*: (\d{6})/gi)];
  return codes[codes.length - 1][1];
}

before(startServer);
after(async () => {
  await stopServer();
  fs.rmSync(DATA, { recursive: true, force: true });
});

const designer = new Client();
let projectId = '';

test('пустое хранилище: без входа данных нет, демо-списков нет', async () => {
  const anon = new Client();
  const boot = await anon.call('fetchCabinetBootstrap');
  assert.equal(boot.status, 403);
  const overview = await anon.call('fetchAuthOverview');
  assert.equal(overview.status, 200);
  assert.deepEqual(overview.result.users, []);
  assert.deepEqual(overview.result.sampleInvites, []);
});

test('демо-переключение пользователя закрыто', async () => {
  const r = await new Client().call('switchCurrentUser', 'u-admin');
  assert.equal(r.status, 404);
});

test('сотрудники ВЕЗА в кабинет проектировщиков не входят', async () => {
  const r = await new Client().call('signInWithPassword', 'cabinet@veza.local', 'любой');
  assert.equal(r.status, 403);
  const ops = await new Client().call('reviewEquipmentPosition', {});
  assert.equal(ops.status, 404, 'операции сотрудников закрыты');
});

test('приглашение выдаётся только с ключом ВЕЗА', async () => {
  const bad = await staffInvite({ email: 'x@y.z', org: 'Бюро' }, 'wrong-key');
  assert.equal(bad.status, 404);
  const staffRole = await staffInvite({ email: 'x@y.z', org: 'Бюро', role: 'admin' });
  assert.equal(staffRole.status, 400, 'роль сотрудника ВЕЗА не выдаётся');
});

test('приглашение → код на почту → регистрация проектировщика', async () => {
  const inv = await staffInvite({
    email: 'designer@bureau.test',
    name: 'Анна Проектова',
    org: 'Бюро Тест',
    city: 'Новосибирск',
  });
  assert.equal(inv.status, 200, JSON.stringify(inv.body));
  const token = decodeURIComponent(String(inv.body.link).split('invite=')[1]);
  assert.match(token, /^veza-[0-9a-f]{24}$/);

  const sent = await designer.call('sendInviteVerificationCode', token);
  assert.equal(sent.status, 200);
  assert.equal(sent.result.demoCode, '', 'код не должен уходить в браузер');
  const code = lastMailCode();
  const verified = await designer.call('verifyInviteEmailCode', token, code);
  assert.equal(verified.status, 200, JSON.stringify(verified.body));
  const reg = await designer.call('completeInviteRegistration', {
    token,
    verificationCode: code,
    fullName: 'Анна Проектова',
    password: 'пароль-проектировщика',
    section: 'ОВиК',
    referralSource: 'Менеджер ВЕЗА',
    consentAccepted: true,
  });
  assert.equal(reg.status, 200, JSON.stringify(reg.body));
  assert.ok(designer.cookie.startsWith('lk_session='));
});

test('проектировщик создаёт проект и заявку; чужих пользователей не видит', async () => {
  const boot = await designer.call('fetchCabinetBootstrap');
  assert.equal(boot.status, 200);
  const me = boot.result.currentUser;
  assert.equal(me.role, 'designer_owner');
  assert.ok(boot.result.users.every((u: any) => u.orgId === me.orgId || u.orgId === 'org-veza'));

  const { id: _drop, ...template } = INITIAL_PROJECTS[0];
  const created = await designer.call('createProject', {
    ...template,
    name: 'ЖК Северный',
    orgId: me.orgId,
    orgName: me.orgName,
  });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const after = await designer.call('fetchCabinetBootstrap');
  const project = after.result.projects.find((p: any) => p.name === 'ЖК Северный');
  assert.ok(project, 'проект создан');
  projectId = project.id;

  const draft = await designer.call('createRequestDraft', projectId);
  assert.equal(draft.status, 200, JSON.stringify(draft.body));
});

test('подмена пользователя в аргументах не даёт прав администратора', async () => {
  const fakeAdmin = {
    id: 'u-system', name: 'ВЕЗА', initials: 'В', email: 'cabinet@veza.local',
    role: 'admin', roleLabel: 'ВЕЗА', orgId: 'org-veza', orgName: 'ООО «ВЕЗА»',
  };
  const r = await designer.call('fetchCabinetBootstrap', fakeAdmin);
  assert.equal(r.status, 200);
  assert.equal(r.result.currentUser.role, 'designer_owner');
});

test('данные сохраняются после перезапуска сервера', async () => {
  await new Promise((r) => setTimeout(r, 400));
  await stopServer();
  await startServer();
  const boot = await designer.call('fetchCabinetBootstrap');
  assert.equal(boot.status, 200, 'сессия пережила перезапуск');
  assert.ok(boot.result.projects.some((p: any) => p.id === projectId));
  assert.ok(boot.result.requests.some((r: any) => r.projectId === projectId));
});

test('«Завершить остальные» закрывает входы на других устройствах', async () => {
  const laptop = new Client();
  const login = await laptop.call('signInWithPassword', 'designer@bureau.test', 'пароль-проектировщика');
  assert.equal(login.status, 200, JSON.stringify(login.body));
  const list = await designer.call('listMySessions');
  assert.equal(list.result.length, 2);
  assert.equal(list.result.filter((s: any) => s.current).length, 1, 'текущее устройство одно');
  const laptopList = await laptop.call('listMySessions');
  assert.notEqual(
    laptopList.result.find((s: any) => s.current).id,
    list.result.find((s: any) => s.current).id,
    'у каждого устройства своё «текущее»',
  );

  const revoked = await designer.call('revokeOtherSessions');
  assert.equal(revoked.result.length, 1);
  assert.equal((await laptop.call('fetchCabinetBootstrap')).status, 403, 'вход на другом устройстве закрыт');
  assert.equal((await designer.call('fetchCabinetBootstrap')).status, 200, 'текущий вход жив');
});

test('битые адреса, cookie и чужие сайты не роняют сервер', async () => {
  const badUrl = await fetch(`${BASE}/%E0%A4%A`);
  assert.equal(badUrl.status, 400);
  const badCookie = await fetch(`${BASE}/api/rpc/fetchCabinetBootstrap`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: 'lk_session=%E0%A4%A' },
    body: '{"args":[]}',
  });
  assert.equal(badCookie.status, 403);
  const foreign = await fetch(`${BASE}/api/rpc/fetchPortalCounts`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' },
    body: '{"args":[]}',
  });
  assert.equal(foreign.status, 403, 'запрос с чужого сайта отклонён');
  const same = await fetch(`${BASE}/api/rpc/fetchPortalCounts`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: BASE },
    body: '{"args":[]}',
  });
  assert.equal(same.status, 200);
  if (fs.existsSync(path.join(ROOT, 'dist'))) {
    const missing = await fetch(`${BASE}/assets/нет-такого.js`);
    assert.equal(missing.status, 404, 'файл ресурса не подменяется страницей кабинета');
    assert.equal(missing.headers.get('x-content-type-options'), null, 'простой текст без лишних заголовков не обязателен');
    const index = await fetch(`${BASE}/какой-то-раздел`);
    assert.equal(index.status, 200);
    assert.equal(index.headers.get('x-content-type-options'), 'nosniff');
  }
  assert.equal((await fetch(`${BASE}/api/none`)).status, 404, 'сервер жив');
});

test('сброс пароля: код ограничен по попыткам, ответ одинаков для любой почты, старые входы закрываются', async () => {
  const oldLogin = new Client();
  assert.equal((await oldLogin.call('signInWithPassword', 'designer@bureau.test', 'пароль-проектировщика')).status, 200);

  const known = await new Client().call('requestPasswordReset', 'designer@bureau.test');
  const unknown = await new Client().call('requestPasswordReset', 'nobody@nowhere.test');
  assert.equal(known.status, 200);
  assert.equal(unknown.status, 200, 'по ответу нельзя узнать, есть ли такая почта');
  assert.deepEqual(Object.keys(known.result).sort(), Object.keys(unknown.result).sort());
  const code = lastMailCode();

  for (let i = 0; i < 5; i++) {
    const bad = await new Client().call('confirmPasswordReset', 'designer@bureau.test', '000000', 'новый-пароль-1');
    assert.equal(bad.status, 400);
  }
  const locked = await new Client().call('confirmPasswordReset', 'designer@bureau.test', code, 'новый-пароль-1');
  assert.equal(locked.status, 400, 'после пяти неверных попыток прежний код не работает');

  await new Client().call('requestPasswordReset', 'designer@bureau.test');
  const fresh = lastMailCode();
  const done = await new Client().call('confirmPasswordReset', 'designer@bureau.test', fresh, 'новый-пароль-1');
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.equal((await oldLogin.call('fetchCabinetBootstrap')).status, 403, 'старые входы закрыты');
  assert.equal((await new Client().call('signInWithPassword', 'designer@bureau.test', 'пароль-проектировщика')).status, 403);
  assert.equal((await new Client().call('signInWithPassword', 'designer@bureau.test', 'новый-пароль-1')).status, 200);
});

test('выход завершает сессию', async () => {
  const out = await designer.call('signOut');
  assert.equal(out.status, 200);
  const boot = await designer.call('fetchCabinetBootstrap');
  assert.equal(boot.status, 403);
});

test('частые попытки входа ограничиваются', async () => {
  let limited = 0;
  for (let i = 0; i < 12; i++) {
    const r = await new Client().call('signInWithPassword', 'designer@bureau.test', 'неверный-пароль-' + i);
    if (r.status === 429) limited += 1;
  }
  assert.ok(limited >= 1, 'после 10 попыток с одного адреса сервер отвечает 429');
});

test('PWA: манифест и sw.js отдаются с правильными заголовками, /assets 404 и /api не задеты', async () => {
  const m = await fetch(`${BASE}/manifest.webmanifest`);
  assert.equal(m.status, 200);
  assert.match(m.headers.get('content-type') || '', /application\/manifest\+json/i);
  assert.equal(m.headers.get('cache-control'), 'no-cache');
  const csp = m.headers.get('content-security-policy') || '';
  assert.match(csp, /manifest-src 'self'/);
  assert.match(csp, /worker-src 'self'/);
  const manifest = await m.json() as { name: string; display: string; icons: unknown[] };
  assert.equal(manifest.name, 'ВЕЗА — кабинет проектировщика');
  assert.equal(manifest.display, 'standalone');
  assert.ok(Array.isArray(manifest.icons) && manifest.icons.length >= 3);

  const sw = await fetch(`${BASE}/sw.js`);
  assert.equal(sw.status, 200);
  assert.match(sw.headers.get('content-type') || '', /text\/javascript/i);
  assert.equal(sw.headers.get('cache-control'), 'no-cache');

  const missingAsset = await fetch(`${BASE}/assets/does-not-exist-123.js`);
  assert.equal(missingAsset.status, 404);

  const api = await fetch(`${BASE}/api/none`);
  assert.equal(api.status, 404);
});
