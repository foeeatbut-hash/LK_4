/** Первый запуск владельца и реальные HTTP-предохранители управления профилями. */
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import express from 'express';
import { administratorPermission, requiresOwner } from '../server/accessPolicy';
import { registerUserRoutes } from '../server/routes/users';
import { registerAuthRoutes } from '../server/routes/auth';
import { registerOwnerRoutes } from '../server/routes/owner';
import { setPrisma } from '../server/context';
import { departmentTableSpecs } from '../server/departmentsSchema';

let ok = 0, fail = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  if (JSON.stringify(got) === JSON.stringify(want)) ok++;
  else { fail++; console.log(`✗ ${name}: ${JSON.stringify(got)} != ${JSON.stringify(want)}`); }
};
eq('администратор создает профили сразу после назначения', administratorPermission({ role: 'ADMIN' }, 'admin.users.create'), true);
eq('снятое владельцем право не работает', administratorPermission({ role: 'ADMIN', permissions: { 'admin.users.create': { enabled: false } } }, 'admin.users.create'), false);
eq('владелец выдает администраторам доступ', administratorPermission({ role: 'OWNER' }, 'admin.users.create'), true);
eq('выданное личное право работает', administratorPermission({ role: 'ADMIN', permissions: JSON.stringify({ 'admin.users.create': { enabled: true } }) }, 'admin.users.create'), true);
eq('просроченное право не работает', administratorPermission({ role: 'ADMIN', permissions: { 'admin.users.create': { enabled: true, until: '2000-01-01' } } }, 'admin.users.create'), false);
for (const [route, method] of [['/api/db/config', 'GET'], ['/api/db/download', 'GET'], ['/api/backup/settings', 'POST']]) eq(`${method} ${route} требует владельца`, requiresOwner(route, method), true);
eq('справочник должностей ведёт и администратор с правом — не только владелец', requiresOwner('/API/ROLES/abc/', 'PUT'), false);

const fakeTables: Record<string, { cols: string[]; indexes: { name: string; cols: string[]; unique?: boolean }[] }> = {
  User: { cols: ['id', 'position', 'department', 'email', 'departmentId', 'positionCode', 'extraPositions'], indexes: [{ name: 'User_departmentId_idx', cols: ['departmentId'] }] },
  ...Object.fromEntries(departmentTableSpecs().map(spec => [spec.table, { cols: spec.cols.map(col => col.name), indexes: (spec.indexes || []).map(idx => ({ name: idx.name, cols: idx.cols, unique: idx.unique })) }])),
};

async function runHttp() {
  const users = new Map<string, any>([
    ['owner', { id: 'owner', symbol: 'owner', name: 'Владелец', role: 'OWNER', password: '', isActive: true }],
    ['admin', { id: 'admin', symbol: 'admin', role: 'ADMIN', permissions: JSON.stringify({ 'admin.users.create': { enabled: false } }) }],
    ['staff', { id: 'staff', symbol: 'staff', role: 'ENGINEER_VENT', permissions: '{}' }],
    ['manager', { id: 'manager', symbol: 'manager', role: 'ADMIN', permissions: JSON.stringify({ 'admin.users.create': { enabled: true }, 'admin.users.manage': { enabled: true } }) }],
  ]);
  const settings = new Map<string, any>();
  const prismaMock: any = {
    // Isolated schema metadata used by the profile-column preflight.
    // Метаданные схемы как у базы после миграций: колонки профиля и подразделения
    // в User и таблицы подразделений — из тех же описаний, что проверяет сервер
    $queryRawUnsafe: async (sql: string) => {
      const name = (sql.match(/PRAGMA \w+\("?([^")]+)"?\)/) || [])[1] || '';
      const table = fakeTables[name];
      if (sql.startsWith('PRAGMA table_info')) return table ? table.cols.map(col => ({ name: col })) : [];
      if (sql.startsWith('PRAGMA index_list')) return table ? table.indexes.map(idx => ({ name: idx.name, unique: idx.unique ? 1 : 0, partial: 0 })) : [];
      if (sql.startsWith('PRAGMA index_info')) return (Object.values(fakeTables).flatMap(t => t.indexes).find(idx => idx.name === name)?.cols || []).map(col => ({ name: col }));
      return [];
    },
    $executeRawUnsafe: async () => 0,
    user: {
      findUnique: async ({ where }: any) => [...users.values()].find(u => where.id ? u.id === where.id : u.symbol === where.symbol) || null,
      findFirst: async ({ where }: any) => [...users.values()].find(u => (where.symbol === undefined || u.symbol === where.symbol) && (where.role === undefined || u.role === where.role) && (!where.NOT || u.id !== where.NOT.id)) || null,
      findMany: async () => [...users.values()],
      upsert: async ({ where, create, update }: any) => { const u = users.get(where.id); const record = u ? { ...u, ...update } : create; users.set(where.id, record); return record; },
      updateMany: async ({ where, data }: any) => { const hit = [...users.values()].filter(u => Object.entries(where).every(([key, value]) => u[key] === value)); hit.forEach(u => users.set(u.id, { ...u, ...data })); return { count: hit.length }; },
      create: async ({ data }: any) => { if (data.id && users.has(data.id)) throw Object.assign(new Error('Unique constraint failed'), { code: 'P2002' }); const u = { id: `test-${users.size}`, ...data }; users.set(u.id, u); return u; },
      update: async ({ where, data }: any) => { const u = { ...users.get(where.id), ...data }; users.set(where.id, u); return u; },
      delete: async ({ where }: any) => users.delete(where.id),
      count: async () => 2,
    },
    role: {
      findUnique: async ({ where }: any) => ['OWNER', 'ADMIN', 'ENGINEER_VENT'].includes(where.code) ? { code: where.code } : null,
      findMany: async () => ['OWNER', 'ADMIN', 'ENGINEER_VENT'].map(code => ({ code })),
    },
    appSetting: {
      findFirst: async ({ where }: any) => [...settings.values()].find(s => s.key === where.key) || null,
      upsert: async ({ where, create }: any) => { const s = settings.get(where.id) || create; settings.set(where.id, s); return s; },
    },
  };
  // Создание сотрудника и запись истории подразделения идут одной транзакцией
  prismaMock.$transaction = async (work: any) => work(prismaMock);
  setPrisma(prismaMock);
  const app = express(); app.use(express.json());
  app.use((req: any, _res, next) => { req.authUser = users.get(String(req.headers['x-test-user'])); next(); });
  registerUserRoutes(app, { hashPassword: p => `hash-${p}`, invalidateRolePerms: () => {}, invalidateAuthUser: () => {} });
  registerAuthRoutes(app, { hashPassword: p => `hash-${p}`, verifyPassword: () => true, issueAuthToken: id => id, positionPermissionsOf: async () => ({}), trustedNowFull: async () => ({ now: Date.now(), tampered: false, source: 'test' }), trustedNowSync: Date.now, isClockTampered: () => false });
  const dataDir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'lkin-owner-'));
  process.env.LKIN_OWNER_SETUP_CODE = 'setup-code-1';
  registerOwnerRoutes(app, { issueOwnerAuthToken: id => `token-${id}`, hashPassword: p => `hash-${p}`, dataDir, log: () => {} });
  const server = await new Promise<import('http').Server>(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const base = `http://127.0.0.1:${(server.address() as any).port}`;
  const call = (url: string, method: string, user: string, body?: unknown) => fetch(base + url, { method, headers: { 'Content-Type': 'application/json', 'X-Test-User': user }, body: body === undefined ? undefined : JSON.stringify(body) });
  try {
    eq('владелец без пароля не входит', (await call('/api/login', 'POST', '', { symbol: 'owner', password: '' })).status, 401);
    eq('ADMIN со снятым полномочием получает HTTP403 при создании', (await call('/api/users', 'POST', 'admin', { name: 'Инженер', symbol: 'n' })).status, 403);
    eq('ADMIN не назначает ADMIN', (await call('/api/users', 'POST', 'manager', { name: 'Инженер', symbol: 'n', role: 'ADMIN' })).status, 403);
    eq('никто не создает второго OWNER через пользователей', (await call('/api/users', 'POST', 'owner', { name: 'Владелец 2', symbol: 'other-owner', role: 'OWNER' })).status, 403);
    eq('ADMIN не выдает admin.* сотруднику', (await call('/api/users', 'POST', 'manager', { name: 'Инженер', symbol: 'n', permissions: { 'admin.users.create': { enabled: true } } })).status, 403);
    eq('администратор с правом создает инженера', (await call('/api/users', 'POST', 'manager', { name: 'Инженер', symbol: 'new', positionCode: 'ENGINEER_VENT', password: 'qwerty12' })).status, 200);
    eq('без основной должности сотрудника не заводят', (await call('/api/users', 'POST', 'manager', { name: 'Инженер', symbol: 'no-position', password: 'qwerty12' })).status, 400);
    eq('владелец создает администратора', (await call('/api/users', 'POST', 'owner', { name: 'Администратор', symbol: 'new-admin', role: 'ADMIN', positionCode: 'ENGINEER_VENT', password: 'qwerty12' })).status, 200);
    eq('владелец не меняется обычным PUT', (await call('/api/users/owner', 'PUT', 'owner', { role: 'ENGINEER_VENT' })).status, 403);
    eq('владелец не удаляется обычным DELETE', (await call('/api/users/owner', 'DELETE', 'owner')).status, 403);
    eq('ADMIN не меняет права другого ADMIN', (await call('/api/users/admin', 'PUT', 'manager', { permissions: {} })).status, 403);
    eq('роль сотрудника не повышается до ADMIN', (await call('/api/users/staff', 'PUT', 'manager', { role: 'ADMIN' })).status, 403);
    eq('ADMIN не создает системную роль', (await call('/api/roles', 'POST', 'manager', { name: 'Фальшивая', code: 'OWNER' })).status, 403);
    eq('первый запуск: владелец ещё не создан', (await (await call('/api/owner/setup', 'GET', '')).json() as any).needed, true);
    eq('без кода запуска владелец не создаётся', (await call('/api/owner/setup', 'POST', '', { code: 'wrong', symbol: 'chief', name: 'Владелец', password: 'long-password-1' })).status, 401);
    eq('короткий пароль владельца не принимается', (await call('/api/owner/setup', 'POST', '', { code: 'setup-code-1', symbol: 'chief', name: 'Владелец', password: 'short' })).status, 400);
    const created = await call('/api/owner/setup', 'POST', '', { code: 'setup-code-1', symbol: 'chief', name: 'Владелец', password: 'long-password-1' });
    eq('код запуска создаёт владельца и выдаёт сессию', created.status, 200);
    const result = await created.json() as any;
    eq('OWNER имеет единственный фиксированный идентификатор', result.user.id, 'flux-owner');
    eq('пароль отсутствует в ответе OWNER', 'password' in result.user, false);
    eq('пароль владельца хранится хешем', users.get('flux-owner')?.password, 'hash-long-password-1');
    eq('второй владелец тем же маршрутом не создаётся', (await call('/api/owner/setup', 'POST', '', { code: 'setup-code-1', symbol: 'chief2', name: 'Владелец', password: 'long-password-1' })).status, 409);
    eq('после создания первый запуск закрыт', (await (await call('/api/owner/setup', 'GET', '')).json() as any).needed, false);
    eq('владелец входит логином и паролем', (await call('/api/login', 'POST', '', { symbol: 'chief', password: 'long-password-1' })).status, 200);
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
}
runHttp().then(() => { console.log(`\n${ok} проверок пройдено, ${fail} провалено`); process.exit(fail ? 1 : 0); }).catch(e => { console.error(e); process.exit(1); });
