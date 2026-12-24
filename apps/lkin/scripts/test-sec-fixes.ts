/**
 * Исправления области SEC без поднятого сервера: права (S1, S8, S13, U14),
 * журнал (S24), сотрудники (S15), запрос доступа (S26), тестовые профили (U7,
 * S20), портал (C29), предел куска (S21), каскад из схемы (R2S-10), схема MariaDB
 * (S7), запуск на рабочем месте (S18, S22).
 * Сквозная проверка на настоящем сервере — scripts/test-sec-live.ts.
 *
 * Запуск: npx tsx scripts/test-sec-fixes.ts
 */
import fs from 'node:fs';
import { permAllowsAt, userMayAt } from '../server/featurePermissions';
import { administratorPermission } from '../server/accessPolicy';
import { can } from '../src/lib/permissions';
import { cleanUserPermissions } from '../src/lib/userPermissions';
import { safeTargetRoute } from '../server/routes/logs';
import { shortUserCard } from '../server/routes/users';
import { accessRequestWait } from '../server/routes/members';
import { isTestProfileSymbol, testProfilesEnabled } from '../server/testProfiles';
import { portalTargetsSelf, DEFAULT_LKOUT_URL } from '../server/portal/client';
import { chunkSizeFor, CHUNK_SAFE, CHUNK_MAX } from '../server/limits';
import { CASCADE_CHILDREN, SET_NULL_CHILDREN, deleteWithCascade } from '../server/cascadeDelete';

let passed = 0;
let failed = 0;
const check = (label: string, condition: unknown, detail?: unknown) => {
  if (condition) { passed++; return; }
  failed++;
  console.error(`✗ ${label}${detail === undefined ? '' : `: ${JSON.stringify(detail)}`}`);
};
const on = { enabled: true, until: null };
const NOW = Date.UTC(2026, 11, 20, 12);

// ── S1: одна проверка для шлюза и userCan — права должности считаются ──
{
  const engineer = { role: 'ENGINEER_VENT', isActive: true };
  check('S1: право от должности (log.view) разрешает', userMayAt(engineer, { 'log.view': on }, 'log.view', NOW));
  check('S1: без права — отказ', !userMayAt(engineer, {}, 'log.view', NOW));
  check('S1: открытое по умолчанию (builder.edit) без записи — можно', userMayAt(engineer, {}, 'builder.edit', NOW));
  check('S1: явный запрет открытого по умолчанию — нельзя', !userMayAt(engineer, { 'builder.edit': { enabled: false, until: null } }, 'builder.edit', NOW));
  check('S1: окно и сервер отвечают одинаково для права от должности',
    can({ role: 'ENGINEER_VENT', rolePermissions: JSON.stringify({ 'disk.write': on }) }, 'disk.write') === userMayAt(engineer, { 'disk.write': on }, 'disk.write', NOW));
}
// ── S13: срок права — по переданному (надёжному) времени, а не по часам машины ──
{
  const until = new Date(NOW - 60_000).toISOString();
  check('S13: истёкшее по надёжному времени право не действует', !permAllowsAt({ 'log.view': { enabled: true, until } }, 'log.view', NOW));
  check('S13: тот же срок раньше надёжного времени действует', permAllowsAt({ 'log.view': { enabled: true, until } }, 'log.view', NOW - 120_000));
  check('S13: при подделке часов срочный профиль не проходит', !userMayAt({ role: 'ENGINEER_VENT', validUntil: new Date(NOW + 86_400_000).toISOString() }, { 'log.view': on }, 'log.view', NOW, true));
}
// ── U14: отключённый и просроченный администратор ──
{
  check('U14: отключённый администратор на сервере — нет', !userMayAt({ role: 'ADMIN', isActive: false }, {}, 'tags.manage', NOW));
  check('U14: просроченный администратор на сервере — нет', !userMayAt({ role: 'ADMIN', validUntil: new Date(NOW - 1000).toISOString() }, {}, 'tags.manage', NOW));
  check('U14: отключённый администратор в окне — нет', !can({ role: 'ADMIN', isActive: false }, 'tags.manage'));
  check('U14: просроченный администратор в окне — нет', !can({ role: 'ADMIN', validUntil: '2000-01-01T00:00:00Z' }, 'tags.manage'));
  check('U14: действующий администратор — да', can({ role: 'ADMIN' }, 'tags.manage') && userMayAt({ role: 'ADMIN' }, {}, 'tags.manage', NOW));
}
// ── S8: «Управление проектами» у администратора ──
{
  const deny = JSON.stringify({ 'admin.projects.manage': { enabled: false, until: null } });
  check('S8: без записи администратор по-прежнему управляет проектами (никто не теряет молча)',
    can({ role: 'ADMIN' }, 'project.manage') && userMayAt({ role: 'ADMIN', permissions: '{}' }, {}, 'project.manage', NOW));
  check('S8: снятая владельцем галочка запрещает в окне', !can({ role: 'ADMIN', permissions: deny }, 'project.manage'));
  check('S8: и на сервере', !userMayAt({ role: 'ADMIN', permissions: deny }, {}, 'project.manage', NOW) && !administratorPermission({ role: 'ADMIN', permissions: deny }, 'admin.projects.manage', NOW));
  check('S8: снятая галочка сохраняется явным запретом', cleanUserPermissions({ 'admin.projects.manage': { enabled: false, until: null } })['admin.projects.manage']?.enabled === false);
  check('S8: копии базы и справочник должностей — только явной выдачей', ['admin.backup.run', 'admin.roles.manage'].every((f) => !administratorPermission({ role: 'ADMIN', permissions: '{}' }, f, NOW)));
  check('сотрудников администратор ведёт сразу, пока владелец это не снял', ['admin.users.create', 'admin.users.manage'].every((f) =>
    administratorPermission({ role: 'ADMIN', permissions: '{}' }, f, NOW) && !administratorPermission({ role: 'ADMIN', permissions: JSON.stringify({ [f]: { enabled: false, until: null } }) }, f, NOW)));
  check('S8: остальные рабочие права администратора не затронуты', userMayAt({ role: 'ADMIN', permissions: deny }, {}, 'tags.delete', NOW));
}
// ── S24: адрес перехода из журнала ──
check('S24: внутренний путь проходит', safeTargetRoute('/projects/p1?tab=tags') === '/projects/p1?tab=tags');
check('S24: javascript:, чужой сайт и //хост — нет', safeTargetRoute('javascript:alert(1)') === '' && safeTargetRoute('https://evil.example') === '' && safeTargetRoute('//evil.example/x') === '');
check('S24: пусто остаётся пустым', safeTargetRoute(undefined) === '' && safeTargetRoute('') === '');
// ── S15: короткая карточка ──
{
  const card = shortUserCard({ id: 'u1', name: 'Иван', email: 'i@x', birthDate: '1990-03-07T00:00:00.000Z', permissions: '{"a":1}', validUntil: '2030-01-01', position: 'Инженер', isActive: true });
  check('S15: в короткой карточке нет прав, почты, срока и года рождения',
    !('email' in card) && !('permissions' in card) && !('validUntil' in card) && !('birthDate' in card) && !('rolePermissions' in card), card);
  check('S15: день рождения без года и имя с должностью есть', card.birthDay === '03-07' && card.name === 'Иван' && card.position === 'Инженер' && card.isActive === true, card);
}
// ── S26: запрос доступа не чаще раза в 10 минут ──
check('S26: первый запрос проходит', accessRequestWait('u1', 'p1', NOW) === 0);
check('S26: повтор через минуту — ждать', accessRequestWait('u1', 'p1', NOW + 60_000) > 0);
check('S26: другой проект — сразу', accessRequestWait('u1', 'p2', NOW + 60_000) === 0);
check('S26: через 10 минут — снова можно', accessRequestWait('u1', 'p1', NOW + 10 * 60_000 + 1) === 0);
// ── U7, S20: тестовые профили ──
check('S20: по умолчанию выключены', !testProfilesEnabled({} as any));
check('S20: в production не включаются и явным =1', !testProfilesEnabled({ LKIN_TEST_PROFILES: '1', NODE_ENV: 'production' } as any));
check('S20: включаются только явным =1', testProfilesEnabled({ LKIN_TEST_PROFILES: '1' } as any));
check('U7: логины тестовых профилей узнаются без учёта регистра', isTestProfileSymbol('Test.Admin') && isTestProfileSymbol('test.engineer') && !isTestProfileSymbol('test.adminx') && !isTestProfileSymbol('ivan'));
// ── C29: адрес кабинета, совпадающий с самим LKIN ──
check('C29: запасной адрес кабинета — не порт LKIN по умолчанию', !portalTargetsSelf(DEFAULT_LKOUT_URL, {} as any), DEFAULT_LKOUT_URL);
check('C29: тот же порт на этой машине — сам LKIN', portalTargetsSelf('http://127.0.0.1:3000', {} as any) && portalTargetsSelf('http://localhost:3100/', { PORT: '3100' } as any));
check('C29: другой хост с тем же портом — не сам', !portalTargetsSelf('http://lkout.local:3000', {} as any));
// ── S21: предел пакета не прочитан ──
check('S21: без предела — безопасный размер, а не наибольший', chunkSizeFor(0) === CHUNK_SAFE && CHUNK_SAFE < CHUNK_MAX);
check('S21: с пределом — как раньше', chunkSizeFor(16 * 1024 * 1024) === CHUNK_MAX);
// ── R2S-10: каскад из схемы и явное удаление ──
{
  const schema = fs.readFileSync('prisma/schema.prisma', 'utf8');
  const found = { cascade: new Set<string>(), setNull: new Set<string>() };
  for (const m of schema.matchAll(/model\s+(\w+)\s*\{([\s\S]*?)\n\}/g)) {
    for (const line of m[2].split('\n')) {
      const r = /^\s*\w+\s+(\w+)\??\s+@relation\(([^)]*)\)/.exec(line.replace(/\/\/.*$/, ''));
      if (!r) continue;
      const field = /fields:\s*\[([^\]]*)\]/.exec(r[2])?.[1]?.trim();
      if (/onDelete:\s*Cascade/.test(r[2])) found.cascade.add(`${r[1]}<-${m[1]}.${field}`);
      if (/onDelete:\s*SetNull/.test(r[2])) found.setNull.add(`${r[1]}<-${m[1]}.${field}`);
    }
  }
  const table = (t: Record<string, { child: string; field: string }[]>) => new Set(Object.entries(t).flatMap(([p, links]) => links.map(l => `${p}<-${l.child}.${l.field}`)));
  const cascade = table(CASCADE_CHILDREN), setNull = table(SET_NULL_CHILDREN);
  check('R2S-10: таблица каскада совпадает со схемой', found.cascade.size === cascade.size && [...found.cascade].every(x => cascade.has(x)), { schema: [...found.cascade].filter(x => !cascade.has(x)), extra: [...cascade].filter(x => !found.cascade.has(x)) });
  check('R2S-10: таблица SetNull совпадает со схемой', found.setNull.size === setNull.size && [...found.setNull].every(x => setNull.has(x)));
  check('R2S-10: в схеме 29 каскадных связей', found.cascade.size === 29, found.cascade.size);
  check('R2S-10: те же связи во всех трёх схемах', ['prisma/schema.postgresql.prisma', 'prisma/schema.mariadb.prisma'].every(f => (fs.readFileSync(f, 'utf8').match(/onDelete:\s*Cascade/g) || []).length === (schema.match(/onDelete:\s*Cascade/g) || []).length));
}
// ── S7: длинные поля MariaDB ──
{
  const maria = fs.readFileSync('prisma/schema.mariadb.prisma', 'utf8');
  const field = (model: string, name: string) => (new RegExp(`model ${model} \\{[\\s\\S]*?\\n\\}`).exec(maria)?.[0] || '').split('\n').find(l => new RegExp(`^\\s*${name}\\s`).test(l)) || '';
  for (const [model, name] of [['User', 'signatureImage'], ['User', 'extraPositions'], ['Role', 'permissions'], ['Project', 'description'], ['Project', 'info'], ['MailSignature', 'html'], ['CalEvent', 'description'], ['ChatGroup', 'description'], ['DocFormula', 'config'], ['ImportJob', 'error']]) {
    check(`S7: ${model}.${name} в MariaDB — TEXT, а не VARCHAR(191)`, /@db\.(Text|MediumText|LongText)\b/.test(field(model, name)), field(model, name));
  }
}
// ── S18, S22: запуск ──
{
  const server = fs.readFileSync('server.ts', 'utf8');
  check('S18: один обработчик unhandledRejection', (server.match(/process\.on\('unhandledRejection'/g) || []).length === 1);
  const start = fs.readFileSync('scripts/lkin-start.cjs', 'utf8');
  check('S18: упавший сервер перезапускается с пределом попыток', /crashRestartAllowed\(\)/.test(start) && /crashTimes\.length>=5/.test(start));
  const watcher = start.slice(start.indexOf('watcher=fs.watch'), start.indexOf("watcher.on('error'"));
  check('S22: изменение исходников само сборку не запускает', !/queueBuild|prepare\(/.test(watcher), watcher);
  check('S22: скрипт обновления — из установленной копии', /installed=path\.resolve\(activeDir/.test(start));
}

// ── R2C-7: пароль при заведении сотрудника и журнал кликов ──
{
  const dialog = fs.readFileSync('src/components/users/UserRegisterDialog.tsx', 'utf8');
  // Пароль при заведении придумывает сервер; единственное поле пароля — у переноса начального профиля
  check('R2C-7: при заведении пароль не вводят', !/password[^\n]*onChange/i.test(dialog));
  const card = fs.readFileSync('src/components/users/UserAccessDialog.tsx', 'utf8');
  check('R2C-7: поле пароля скрытое', /type="password"[^>]*value=\{password\}/.test(card));
  const layout = fs.readFileSync('src/components/Layout.tsx', 'utf8');
  const blur = layout.slice(layout.indexOf('UI_INPUT') - 400, layout.indexOf('UI_INPUT') + 200);
  check('R2C-7: журнал кликов не пишет значение поля', !/\$\{value\}/.test(blur) && /Заполнено поле/.test(blur), blur);
}

(async () => {
  // deleteWithCascade на подставной базе: дети, внуки и SetNull — до родителя
  const ops: string[] = [];
  const rows: Record<string, any[]> = {
    chatMessage: [{ id: 'm1', senderId: 'u1' }, { id: 'm2', receiverId: 'u1' }, { id: 'm3', senderId: 'u2' }],
  };
  const model = (name: string) => ({
    findMany: async ({ where }: any) => { const [k, v] = Object.entries(where)[0] as [string, any]; return (rows[name] || []).filter(r => v.in.includes(r[k])).map(r => ({ id: r.id })); },
    deleteMany: async ({ where }: any) => { const [k, v] = Object.entries(where)[0] as [string, any]; ops.push(`delete ${name}.${k} ${v.in.join(',')}`); return { count: (rows[name] || []).filter(r => v.in.includes(r[k])).length || v.in.length }; },
    updateMany: async ({ where }: any) => { const [k, v] = Object.entries(where)[0] as [string, any]; ops.push(`null ${name}.${k} ${v.in.join(',')}`); return { count: 0 }; },
  });
  const tx: any = new Proxy({}, { get: (_t, k: string) => k === 'guideReply' ? { ...model(k), deleteMany: async () => { throw Object.assign(new Error('no such table: GuideReply'), {}); } } : model(k) });
  const counts = await deleteWithCascade(tx, 'User', ['u1']);
  const last = ops[ops.length - 1];
  check('R2S-10: сотрудник удаляется последним', last === 'delete user.id u1', ops);
  check('R2S-10: его сообщения (отправленные и полученные) удалены до него', ops.some(o => o === 'delete chatMessage.id m1') && ops.some(o => o === 'delete chatMessage.id m2') && !ops.some(o => o.includes('m3')), ops);
  check('R2S-10: вложения сообщений удалены, ответы на них отвязаны', ops.some(o => o.startsWith('delete chatAttachment.messageId')) && ops.some(o => o.startsWith('null chatMessage.replyToId')), ops);
  check('R2S-10: ещё не созданная таблица ребёнка не мешает удалению', counts.User === 1, counts);

  if (failed) {
    console.error(`\nПровалено проверок: ${failed} (пройдено ${passed})`);
    process.exit(1);
  }
  console.log(`✓ Исправления SEC: ${passed} проверок`);
})();
