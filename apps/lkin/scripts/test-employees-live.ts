/**
 * Профили сотрудников на настоящем сервере (server.ts): весь путь администратора —
 * завести, выдать временный пароль, изменить, отключить, уволить, вернуть, дать проекты —
 * и отказы: чужой логин, сам себя, последний администратор, два администратора сразу.
 *
 * По умолчанию — одноразовая SQLite. Для MySQL/MariaDB: FLUX_TEST_DATABASE_URL с пустой
 * тестовой базой, куда уже загружен deploy/mariadb/lk4-new.sql (общую базу не указывать).
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { TEST_PASSWORD } from '../server/testProfiles';

let passed = 0;
const check = (label: string, condition: unknown, detail?: unknown) => {
  assert.ok(condition, `${label}${detail === undefined ? '' : `: ${JSON.stringify(detail)?.slice(0, 600)}`}`);
  passed++; console.log(`✓ ${label}`);
};

async function main() {
  const databaseUrl = process.env.FLUX_TEST_DATABASE_URL || '';
  if (databaseUrl) assert.ok(['127.0.0.1', 'localhost'].includes(new URL(databaseUrl).hostname), 'Проверка идёт только на базе этого компьютера');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'lkin-employees-'));
  const allocator = net.createServer();
  await new Promise<void>((resolve) => allocator.listen(0, '127.0.0.1', resolve));
  const port = (allocator.address() as net.AddressInfo).port;
  await new Promise<void>((resolve) => allocator.close(() => resolve()));
  const base = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['--import', 'tsx', 'server.ts'], {
    env: { ...process.env, LKIN_DATA_DIR: directory, HOME: directory, PORT: String(port), DATABASE_URL: databaseUrl, ...(databaseUrl ? { LKIN_DB: 'mysql' } : {}), FLUX_LISTEN_HOST: '127.0.0.1', FLUX_API_ONLY: '1', LKIN_TEST_PROFILES: '1', NODE_ENV: 'test' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (d) => { if (output.length < 200000) output += d; });
  try {
    const deadline = Date.now() + 90000;
    for (;;) {
      if (child.exitCode !== null) throw new Error(`Сервер завершился (${child.exitCode}): ${output.slice(-1500)}`);
      try { const r = await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(1000) }); if ((await r.json()).ok) break; } catch { /* ещё поднимается */ }
      if (Date.now() > deadline) throw new Error(`Сервер не поднялся: ${output.slice(-1500)}`);
      await new Promise((r) => setTimeout(r, 200));
    }
    const call = async (token: string, method: string, url: string, body?: unknown) => {
      const r = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
      return { status: r.status, body: await r.json().catch(() => ({})) as any };
    };
    const login = (symbol: string, password: string) => call('', 'POST', '/api/login', { symbol, password });
    const tokenOf = async (symbol: string, password: string) => {
      const r = await login(symbol, password);
      assert.equal(r.status, 200, `вход ${symbol}: ${JSON.stringify(r.body)}`);
      return r.body.token as string;
    };
    const owner = await tokenOf('test.owner', TEST_PASSWORD);
    const admin = await tokenOf('test.admin', TEST_PASSWORD);
    const engineer = await tokenOf('test.engineer', TEST_PASSWORD);
    const mark = Date.now().toString(36);
    const list = async (token = admin) => (await call(token, 'GET', '/api/users')).body as any[];
    const find = async (id: string) => (await list()).find((u) => u.id === id);
    const person = (symbol: string, extra: object = {}) => ({ lastName: 'Проверкин', firstName: 'Пётр', symbol: `${symbol}-${mark}`, positionCode: 'ENGINEER_VENT', ...extra });

    // ── Создание ──
    const made = await call(admin, 'POST', '/api/users', person('a'));
    check('назначенный администратор сразу заводит сотрудника', made.status === 200 && made.body.id, made);
    check('временный пароль показан один раз и легко диктуется', /^[a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4}$/.test(made.body.temporaryPassword), made.body);
    check('хеша пароля в ответе нет', !('password' in made.body));
    const id = made.body.id as string;
    const row = await find(id);
    check('в списке пароля нет, но видно, что он временный', row.mustChangePassword === true && !!row.tempPasswordUntil && !row.temporaryPassword, row);
    const days = (new Date(row.tempPasswordUntil).getTime() - Date.now()) / 86_400_000;
    check('временный пароль действует неделю', days > 6.9 && days < 7.1, days);
    const first = await login(`a-${mark}`, made.body.temporaryPassword);
    check('сотрудник входит с временным паролем', first.status === 200 && first.body.token, first);

    const twin = await call(admin, 'POST', '/api/users', person('A'));
    check('занятый логин, в том числе другим регистром, — отказ с именем', twin.status === 400 && twin.body.code === 'P2002' && /Проверкин Пётр/.test(twin.body.message), twin);
    const race = await Promise.all([1, 2, 3].map(() => call(admin, 'POST', '/api/users', person('race'))));
    check('три одновременных создания с одним логином дают одного сотрудника', race.filter((r) => r.status === 200).length === 1 && race.filter((r) => r.body.code === 'P2002').length === 2, race.map((r) => [r.status, r.body.message]));

    // ── Обычный сотрудник ничего этого не может ──
    for (const [method, url, body] of [
      ['POST', '/api/users', person('x')], ['PUT', `/api/users/${id}`, { firstName: 'Х' }], ['DELETE', `/api/users/${id}`, undefined],
      ['POST', `/api/users/${id}/reset-password`, {}], ['POST', `/api/users/${id}/status`, { status: 'disabled' }],
      ['GET', `/api/users/${id}/projects`, undefined], ['PUT', `/api/users/${id}/projects`, { add: [] }],
    ] as const) check(`сотруднику закрыто: ${method} ${url.replace(id, ':id')}`, (await call(engineer, method, url, body)).status === 403);
    check('без входа — 401', (await call('', 'POST', `/api/users/${id}/reset-password`, {})).status === 401);
    const seen = (await list(engineer)).find((u) => u.id === id);
    check('сотрудник не видит права и временный пароль коллеги', seen && !('permissions' in seen) && !('mustChangePassword' in seen), seen);
    const me = (await list(engineer)).find((u) => u.symbol === 'test.engineer');
    await call(engineer, 'PUT', `/api/users/${me.id}`, { firstName: 'Инженер', positionCode: 'MANAGER', accessLevel: 'ADMIN', permissions: '{"admin.users.manage":{"enabled":true}}' });
    const meAfter = await find(me.id);
    check('себе сотрудник прав не добавит', meAfter.role === 'ENGINEER_VENT' && meAfter.permissions === me.permissions, meAfter);

    // ── Два администратора правят один профиль ──
    const v = (await find(id)).version;
    const [one, two] = await Promise.all([
      call(admin, 'PUT', `/api/users/${id}`, { expectedVersion: v, middleName: 'Первый' }),
      call(owner, 'PUT', `/api/users/${id}`, { expectedVersion: v, middleName: 'Второй' }),
    ]);
    const lost = one.status === 409 ? one : two;
    check('из двух правок принята одна, вторая узнаёт об этом', [one.status, two.status].sort().join() === '200,409' && lost.body.code === 'VERSION_CONFLICT', [one, two]);
    check('в отказе — нынешний профиль без пароля', lost.body.current?.id === id && !('password' in lost.body.current), lost.body);
    check('старая версия не проходит и в сбросе пароля', (await call(admin, 'POST', `/api/users/${id}/reset-password`, { expectedVersion: v })).status === 409);

    // ── Права: уровень и должность ──
    check('администратор не назначает администратора', (await call(admin, 'PUT', `/api/users/${id}`, { accessLevel: 'ADMIN' })).status === 403);
    check('должность меняется', (await call(admin, 'PUT', `/api/users/${id}`, { positionCode: 'MANAGER' })).status === 200 && (await find(id)).positionCode === 'MANAGER');

    // ── Сброс пароля ──
    const live = first.body.token as string;
    const reset = await call(admin, 'POST', `/api/users/${id}/reset-password`, {});
    check('сброс выдаёт новый временный пароль', reset.status === 200 && reset.body.temporaryPassword !== made.body.temporaryPassword && reset.body.user.mustChangePassword === true, reset);
    check('прежний вход закрыт, прежний пароль не подходит', (await call(live, 'GET', '/api/auth/me')).status === 401 && (await login(`a-${mark}`, made.body.temporaryPassword)).status === 401);
    check('с новым паролем сотрудник входит', (await login(`a-${mark}`, reset.body.temporaryPassword)).status === 200);

    // ── Отключить, уволить, вернуть ──
    const working = await tokenOf(`a-${mark}`, reset.body.temporaryPassword);
    check('отключение', (await call(admin, 'POST', `/api/users/${id}/status`, { status: 'disabled' })).body.user?.isActive === false);
    check('сеанс закрыт сразу, новый вход закрыт', (await call(working, 'GET', '/api/auth/me')).status === 401 && (await login(`a-${mark}`, reset.body.temporaryPassword)).status === 403);
    const fired = await call(admin, 'POST', `/api/users/${id}/status`, { status: 'dismissed' });
    check('увольнение отмечено датой', fired.status === 200 && !!fired.body.user.dismissedAt && fired.body.user.isActive === false, fired);
    const del = await call(admin, 'DELETE', `/api/users/${id}`);
    check('поработавшего удалить нельзя, профиль на месте', del.status === 409 && del.body.code === 'HAS_RECORDS' && !!(await find(id)), del);
    const reuse = await call(admin, 'POST', '/api/users', person('a'));
    check('логин уволенного занят, и сказано кем', reuse.status === 400 && /уволен/.test(reuse.body.message), reuse);
    const back = await call(admin, 'POST', `/api/users/${id}/status`, { status: 'active' });
    check('возврат снимает отметку об увольнении', back.body.user?.isActive === true && back.body.user.dismissedAt === null && (await login(`a-${mark}`, reset.body.temporaryPassword)).status === 200, back);
    await call(admin, 'PUT', `/api/users/${id}`, { validUntil: '2020-01-01T00:00:00Z' });
    const expired = await call(admin, 'POST', `/api/users/${id}/status`, { status: 'active' });
    check('включить профиль с истёкшим сроком нельзя молча', expired.status === 400 && expired.body.code === 'EXPIRED', expired);
    await call(admin, 'PUT', `/api/users/${id}`, { validUntil: null });
    check('неизвестное состояние — 400', (await call(admin, 'POST', `/api/users/${id}/status`, { status: 'x' })).status === 400);
    const mistake = (await list()).find((u) => u.symbol === `race-${mark}`);
    check('заведённого по ошибке удалить можно', (await call(admin, 'DELETE', `/api/users/${mistake.id}`)).status === 200 && !(await find(mistake.id)));

    // ── Администраторы ──
    const people = await list(owner);
    const adminId = people.find((u) => u.symbol === 'test.admin').id;
    const ownerId = people.find((u) => u.symbol === 'test.owner').id;
    check('сам себя администратор не отключает', (await call(admin, 'POST', `/api/users/${adminId}/status`, { status: 'disabled' })).status === 400
      && (await call(admin, 'PUT', `/api/users/${adminId}`, { isActive: false })).status === 400 && (await find(adminId)).isActive === true);
    check('владельца не отключить и пароль ему не сбросить', (await call(admin, 'POST', `/api/users/${ownerId}/status`, { status: 'disabled' })).status === 403 && (await call(admin, 'POST', `/api/users/${ownerId}/reset-password`, {})).status === 403);
    const second = await call(owner, 'POST', '/api/users', person('adm', { accessLevel: 'ADMIN' }));
    check('владелец назначает второго администратора', second.status === 200 && second.body.role === 'ADMIN', second);
    check('администратор не трогает другого администратора', (await call(admin, 'POST', `/api/users/${second.body.id}/status`, { status: 'disabled' })).status === 403 && (await call(admin, 'POST', `/api/users/${second.body.id}/reset-password`, {})).status === 403);
    check('владелец отключает администратора', (await call(owner, 'POST', `/api/users/${second.body.id}/status`, { status: 'disabled' })).status === 200);

    // ── Проекты ──
    const project = async (name: string) => { const r = await call(owner, 'POST', '/api/projects', { name: `${name} ${mark}` }); assert.ok(r.body.project?.id, JSON.stringify(r)); return r.body.project.id as string; };
    const [open, closed] = [await project('Открытый'), await project('Закрытый')];
    await call(owner, 'POST', `/api/projects/${closed}/members`, { userIds: [me.id] });
    const view = async () => new Map<string, any>((await call(admin, 'GET', `/api/users/${id}/projects`)).body.projects.map((p: any) => [p.id, p]));
    check('карточка различает открытые и закрытые проекты', (await view()).get(open).open === true && (await view()).get(closed).open === false && (await view()).get(closed).member === false);
    const shut = await call(admin, 'PUT', `/api/users/${id}/projects`, { add: [open, closed] });
    check('открытый проект отсюда не закрыть, и не записано ничего', shut.status === 409 && (await view()).get(closed).member === false, shut);
    const a2 = await tokenOf(`a-${mark}`, reset.body.temporaryPassword);
    const added = await call(admin, 'PUT', `/api/users/${id}/projects`, { add: [closed] });
    check('доступ к закрытому проекту выдан', added.status === 200 && (await view()).get(closed).member === true, added);
    check('правка доступа не выбрасывает работающего', (await call(a2, 'GET', '/api/auth/me')).status !== 401);
    check('доступ снят', (await call(admin, 'PUT', `/api/users/${id}/projects`, { remove: [closed] })).status === 200 && (await view()).get(closed).member === false);
    const last = await call(admin, 'PUT', `/api/users/${me.id}/projects`, { remove: [closed] });
    check('последнего участника не убрать: проект открылся бы всем', last.status === 409 && (await view()).get(closed).members === 1, last);
    check('мусор вместо списка — 400', (await call(admin, 'PUT', `/api/users/${id}/projects`, { add: 'x' })).status === 400);
  } catch (error) {
    fs.writeFileSync(path.join(os.tmpdir(), 'employees-live-server.log'), output);
    throw error;
  } finally {
    if (child.exitCode === null && !child.signalCode) { const exited = once(child, 'exit'); child.kill(); const timer = setTimeout(() => child.kill('SIGKILL'), 3000); await exited; clearTimeout(timer); }
    fs.rmSync(directory, { recursive: true, force: true });
  }
  console.log(`employees-live (${databaseUrl ? 'MySQL' : 'SQLite'}): ${passed} проверок прошли`);
}
main().catch((e) => { console.error(e); process.exitCode = 1; });
