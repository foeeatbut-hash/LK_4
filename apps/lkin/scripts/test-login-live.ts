/**
 * Вход в LK-in на настоящем сервере и одноразовой базе: первый владелец, вход и отказ, выход,
 * временный пароль, смена своего пароля, отключённый профиль, подбор, потеря связи с базой.
 *
 *   npx tsx scripts/test-login-live.ts                                                   # временная SQLite
 *   LKIN_TEST_MYSQL=mysql://…@127.0.0.1:3399/lk_test npx tsx scripts/test-login-live.ts   # ещё и обрыв связи
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { io } from 'socket.io-client';
import { MYSQL, startServer } from './fixtures/loginLiveServer';
import { checkNewPassword, hashPassword, verifyPassword } from '../server/passwords';

let checks = 0;
const check = (name: string, value: unknown, detail?: unknown) => { assert.ok(value, `${name}${detail === undefined ? '' : `: ${JSON.stringify(detail)}`}`); checks++; console.log('✓', name); };

async function passwords() {
  const stored = await hashPassword('Правильный-1');
  check('хеш помещается в колонку MySQL (191) и не содержит пароля', stored.length <= 191 && !stored.includes('Правильный'), stored.length);
  check('свой пароль подходит, чужой нет', await verifyPassword('Правильный-1', stored) && !await verifyPassword('правильный-1', stored));
  check('одинаковые пароли дают разные хеши', stored !== await hashPassword('Правильный-1'));
  const salt = crypto.randomBytes(16);
  const old = `scrypt$${salt.toString('hex')}$${crypto.scryptSync('old-password', salt, 64).toString('hex')}`;
  check('хеш прежней версии продолжает подходить', await verifyPassword('old-password', old) && !await verifyPassword('old-passwor', old));
  for (const bad of ['', 'plain', 'scrypt$', 'scrypt$aa$bb', `${stored}$x`.replace('$n15r8p3$x', '$n30r8p3'), `${stored}`.replace('n15', 'n99')]) check(`негодная запись «${bad.slice(0, 14)}» не подходит`, !await verifyPassword('plain', bad));
  check('правила нового пароля', !!checkNewPassword('short') && !!checkNewPassword('ivanov.pp', 'Ivanov.PP') && !!checkNewPassword('12345678') && !!checkNewPassword('ааааааааа') && !!checkNewPassword('x'.repeat(129)) && checkNewPassword('Синий-кит-7') === null);
}

async function main() {
  await passwords();
  const server = await startServer();
  const { base, query } = server;
  type Reply = { status: number; body: any; cookies: string[]; headers: Headers };
  const send = async (method: string, url: string, body?: unknown, headers: Record<string, string> = {}): Promise<Reply> => {
    const r = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, body: await r.json().catch(() => ({})), cookies: r.headers.getSetCookie(), headers: r.headers };
  };
  const login = (symbol: string, password: string) => send('POST', '/api/login', { symbol, password });
  const as = (token: string) => (method: string, url: string, body?: unknown) => send(method, url, body, { Authorization: `Bearer ${token}` });
  const T = MYSQL ? '`User`' : '"User"';
  const addUser = async (symbol: string, password: string, extra: Record<string, unknown> = {}) => {
    const row: Record<string, unknown> = { id: symbol, symbol, name: symbol, role: 'ENGINEER_VENT', permissions: '{}', password: await hashPassword(password), ...extra };
    await query(`INSERT INTO ${T} (${Object.keys(row).join(', ')}) VALUES (${Object.keys(row).map(() => '?').join(', ')})`, Object.values(row));
  };
  const connects = (token: string) => new Promise<boolean>((resolve) => {
    const socket = io(base, { auth: { token }, transports: ['websocket'], reconnection: false, forceNew: true });
    const end = (ok: boolean) => { socket.close(); resolve(ok); };
    socket.on('connect', () => end(true)); socket.on('connect_error', () => end(false));
  });
  // MySQL хранит время без пояса (UTC), SQLite у Prisma — строкой ISO
  const when = (ms: number) => { const iso = new Date(ms).toISOString(); return MYSQL ? iso.replace('T', ' ').replace('Z', '') : iso.replace('Z', '+00:00'); };
  try {
    // ── Первый запуск ──
    const setup = await send('GET', '/api/owner/setup');
    check('пустая база просит создать владельца, на сервере — с кодом', setup.body.needed === true && setup.body.codeRequired === true, setup.body);
    const code = fs.readFileSync(path.join(server.dir, 'owner-setup-code.txt'), 'utf8').trim();
    const ownerBody = { code, symbol: 'Boss', name: 'Главный', password: 'Owner-pass-1' };
    check('с чужим кодом владелец не создаётся', (await send('POST', '/api/owner/setup', { ...ownerBody, code: 'nope' })).status === 401);
    check('с простым паролем — тоже', (await send('POST', '/api/owner/setup', { ...ownerBody, password: '1234567890' })).status === 400);
    const [one, two] = await Promise.all([send('POST', '/api/owner/setup', ownerBody), send('POST', '/api/owner/setup', { ...ownerBody, symbol: 'Boss2' })]);
    check('из двух одновременных запросов владельца создаёт один', [one.status, two.status].sort().join() === '200,409', [one, two]);
    const boss = one.status === 200 ? 'boss' : 'boss2';
    check('файл с кодом удалён, повторно создать нельзя', !fs.existsSync(path.join(server.dir, 'owner-setup-code.txt')) && (await send('POST', '/api/owner/setup', ownerBody)).status === 409);

    // ── Вход и отказ ──
    await addUser('ivanov', 'Ivanov-pass-1');
    const good = await login('  IVANOV ', 'Ivanov-pass-1');
    check('вход верным паролем, логин без учёта регистра и пробелов', good.status === 200 && !!good.body.token, good);
    check('пароль и хеш в ответ не попадают', !JSON.stringify(good.body).includes('scrypt'));
    const wrong = await login('ivanov', 'nope-nope-1'); const unknown = await login('nobody', 'nope-nope-1');
    check('неверный пароль и неизвестный логин отвечают одинаково', wrong.status === 401 && unknown.status === 401 && wrong.body.message === unknown.body.message, [wrong.body, unknown.body]);
    check('пустые и нестроковые поля — 400', (await login('', 'x')).status === 400 && (await send('POST', '/api/login', { symbol: 1, password: {} })).status === 400);
    const [row] = await query(`SELECT password, lastLoginAt FROM ${T} WHERE id = ?`, ['ivanov']);
    check('в базе только хеш, время входа отмечено', row.password.startsWith('scrypt$') && !!row.lastLoginAt);
    const ivanov = as(good.body.token);
    check('сеанс действует, без сеанса — 401', (await ivanov('GET', '/api/auth/me')).body.user?.id === 'ivanov' && (await send('GET', '/api/auth/me')).status === 401);

    // ── Права не выбрасывают, отключение закрывает сразу ──
    await query(`UPDATE ${T} SET permissions = ?, positionCode = ? WHERE id = ?`, ['{"tags.manage":{"enabled":false}}', 'MANAGER', 'ivanov']);
    check('правка прав и должности сеанс не закрывает', (await ivanov('GET', '/api/auth/me')).status === 200);
    check('но действует сразу', (await ivanov('PUT', '/api/tags/bulk-metadata', { updates: [] })).status === 403);
    await query(`UPDATE ${T} SET isActive = ? WHERE id = ?`, [0, 'ivanov']);
    const kicked = await ivanov('GET', '/api/auth/me');
    check('отключённый профиль теряет сеанс сразу и узнаёт причину', kicked.status === 401 && /отключён/.test(kicked.body.error), kicked);
    const disabled = await login('ivanov', 'Ivanov-pass-1');
    check('отключённому с верным паролем названа причина', disabled.status === 403 && disabled.body.code === 'PROFILE_DISABLED', disabled);
    check('с неверным — обычный отказ, без подсказки', (await login('ivanov', 'nope-nope-1')).body.code === 'WRONG_CREDENTIALS');
    await query(`UPDATE ${T} SET isActive = ?, validUntil = ? WHERE id = ?`, [1, when(Date.now() - 86400000), 'ivanov']);
    check('просроченный профиль не входит', (await login('ivanov', 'Ivanov-pass-1')).body.code === 'PROFILE_EXPIRED');

    // ── Выход ──
    await addUser('petrov', 'Petrov-pass-1');
    const p1 = (await login('petrov', 'Petrov-pass-1')).body.token; const p2 = (await login('petrov', 'Petrov-pass-1')).body.token;
    check('выход', (await as(p1)('POST', '/api/logout')).status === 200);
    check('после выхода этот сеанс закрыт, другой работает', (await as(p1)('GET', '/api/auth/me')).status === 401 && (await as(p2)('GET', '/api/auth/me')).status === 200);

    // ── Смена своего пароля ──
    const petrov = as(p2);
    check('с неверным текущим — отказ, сеанс цел', (await petrov('POST', '/api/auth/password', { currentPassword: 'bad', password: 'Petrov-pass-2' })).status === 403 && (await petrov('GET', '/api/auth/me')).status === 200);
    check('негодный новый — отказ', (await petrov('POST', '/api/auth/password', { currentPassword: 'Petrov-pass-1', password: 'petrov' })).body.field === 'next' && (await petrov('POST', '/api/auth/password', { currentPassword: 'Petrov-pass-1', password: 'Petrov-pass-1' })).status === 400);
    const changed = await petrov('POST', '/api/auth/password', { currentPassword: 'Petrov-pass-1', password: 'Petrov-pass-2' });
    check('пароль сменён, окно получило новый сеанс, старый закрыт', changed.status === 200 && (await as(changed.body.token)('GET', '/api/auth/me')).status === 200 && (await petrov('GET', '/api/auth/me')).status === 401, changed);
    check('входит новый пароль, старый — нет', (await login('petrov', 'Petrov-pass-2')).status === 200 && (await login('petrov', 'Petrov-pass-1')).status === 401);
    const owner = await login(boss, 'Owner-pass-1');
    const ownerChange = await as(owner.body.token)('POST', '/api/auth/password', { currentPassword: 'Owner-pass-1', password: 'Owner-pass-2' });
    check('владелец меняет свой пароль и остаётся в программе', ownerChange.status === 200 && (await as(ownerChange.body.token)('GET', '/api/users')).status === 200, ownerChange);
    check('смена пароля без входа невозможна', (await send('POST', '/api/auth/password', { currentPassword: 'Petrov-pass-2', password: 'Petrov-pass-3' })).status === 401);

    // ── Cookie-сеанс, как в браузере: смена пароля требует CSRF и меняет cookie ──
    const web = { 'X-Flux-Auth-Transport': 'cookie', Origin: base };
    const viaCookie = await send('POST', '/api/login', { symbol: 'petrov', password: 'Petrov-pass-2' }, web);
    const jar = (cookies: string[]) => cookies.map((c) => c.split(';')[0]).join('; ');
    const csrf = (cookies: string[]) => decodeURIComponent(cookies.find((c) => c.startsWith('flux_csrf'))!.split(';')[0].replace(/^[^=]*=/, ''));
    check('в браузере токен только в HttpOnly-cookie', !viaCookie.body.token && viaCookie.cookies.some((c) => c.startsWith(`flux_session_${new URL(server.base).port}=`) && /HttpOnly/i.test(c)));
    // Вторая копия LK-in на этом же компьютере: браузер присылает и её cookie
    check('вход в другой копии программы здешний сеанс не сбивает', (await send('GET', '/api/auth/me', undefined, { Cookie: `flux_session_1=other; flux_csrf_1=other; ${jar(viaCookie.cookies)}` })).status === 200);
    const change = { currentPassword: 'Petrov-pass-2', password: 'Petrov-pass-3' };
    check('смена пароля чужой страницей (без CSRF) отклонена', (await send('POST', '/api/auth/password', change, { ...web, Cookie: jar(viaCookie.cookies) })).status === 403);
    const rotated = await send('POST', '/api/auth/password', change, { ...web, Cookie: jar(viaCookie.cookies), 'X-Flux-CSRF': csrf(viaCookie.cookies) });
    check('с CSRF — сменён, cookie новая и рабочая', rotated.status === 200 && !rotated.body.token && (await send('GET', '/api/auth/me', undefined, { Cookie: jar(rotated.cookies) })).status === 200, rotated);

    // ── Временный пароль ──
    await addUser('novikov', 'Temp-pass-1', { mustChangePassword: 1, tempPasswordUntil: when(Date.now() + 86400000) });
    const first = await login('novikov', 'Temp-pass-1');
    check('временный пароль пускает и сообщает, что его надо сменить', first.status === 200 && first.body.user.mustChangePassword === true, first.body);
    const novikov = as(first.body.token);
    const blocked = await novikov('GET', '/api/projects');
    check('до смены всё прочее закрыто сервером', blocked.status === 403 && blocked.body.code === 'PASSWORD_CHANGE_REQUIRED' && (await novikov('PUT', '/api/users/novikov', { name: 'x' })).status === 403 && (await novikov('GET', '/API/Projects/')).status === 403, blocked);
    check('и сокет тоже', await connects(first.body.token) === false);
    const own = await novikov('POST', '/api/auth/password', { currentPassword: 'Temp-pass-1', password: 'Novikov-pass-1' });
    check('после смены всё открыто', own.status === 200 && own.body.user.mustChangePassword === false && (await as(own.body.token)('GET', '/api/projects')).status === 200 && await connects(own.body.token), own);
    await addUser('late', 'Temp-pass-2', { mustChangePassword: 1, tempPasswordUntil: when(Date.now() - 60000) });
    check('истёкший временный пароль не пускает', (await login('late', 'Temp-pass-2')).body.code === 'TEMP_PASSWORD_EXPIRED');

    // ── Подбор ──
    await addUser('victim', 'Victim-pass-1');
    const burst = await Promise.all(Array.from({ length: 40 }, (_, i) => login('victim', `guess-${i}-xx`)));
    const tried = burst.filter((r) => r.status === 401).length;
    check('пачка из 40 одновременных попыток: проверено не больше 5', tried <= 5 && burst.filter((r) => r.status === 429).length === 40 - tried, tried);
    const paused = await login('victim', 'Victim-pass-1');
    check('во время паузы не входит и верный, сказано, сколько ждать', paused.status === 429 && paused.body.retryAfter > 0 && !!paused.headers.get('retry-after'), paused.body);
    check('остальные входят', (await login('petrov', 'Petrov-pass-3')).status === 200);
    const many = await Promise.all(Array.from({ length: 5 }, () => login('petrov', 'Petrov-pass-3')));
    check('верный пароль с нескольких окон сразу не считается подбором', many.every((r) => r.status === 200), many.map((r) => r.status));

    // ── Потеря связи с базой ──
    if (MYSQL) {
      const alive = (await login('petrov', 'Petrov-pass-3')).body.token;
      server.cutDatabase();
      const started = Date.now();
      const lost = await login('petrov', 'Petrov-pass-3');
      check(`нет связи с базой: понятный отказ за ${Date.now() - started} мс`, lost.status === 503 && lost.body.code === 'DB_UNAVAILABLE' && Date.now() - started < 15000, lost.body);
      const during = await as(alive)('GET', '/api/auth/me');
      check('работающего человека обрыв не выбрасывает: 503, а не 401', during.status === 503 && during.body.code === 'DB_UNAVAILABLE', during);
      for (let i = 0; i < 6; i++) await login('petrov', 'Petrov-pass-3');
      await server.restoreDatabase();
      let back = await login('petrov', 'Petrov-pass-3');
      for (let i = 0; i < 20 && back.status !== 200; i++) { await new Promise((r) => setTimeout(r, 500)); back = await login('petrov', 'Petrov-pass-3'); }
      check('связь вернулась — вход и прежний сеанс работают, попытки без базы в счёт не пошли', back.status === 200 && (await as(alive)('GET', '/api/auth/me')).status === 200, back);
    } else console.log('· обрыв связи с базой проверяется только с LKIN_TEST_MYSQL');
    check('паролей в журнале сервера нет', !/pass-\d/.test(server.log()));
  } catch (error) { console.error(server.log().slice(-2500)); throw error; } finally { await server.stop(); }

  // ── Своё рабочее место: код не нужен, на диске не остаётся ни кода, ни ключа сеансов ──
  const place = await startServer({ workplace: true, env: { LKIN_TEST_PROFILES: '1', LKIN_DB_RECOVERY: '' }, database: 'lk_test_place' });
  try {
    const profiles = await (await fetch(`${place.base}/api/test-profiles`)).json() as any;
    check('тестовые профили показаны, и каждым можно войти', profiles.profiles.length === 5, profiles);
    for (const p of profiles.profiles) {
      const r = await fetch(`${place.base}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(p) });
      check(`  ${p.symbol}`, r.status === 200);
    }
    await place.query(`DELETE FROM ${T}`);
    const body = JSON.stringify({ symbol: 'home', name: '', password: 'Owner-pass-1' });
    const local = async (headers: Record<string, string>) => (await fetch(`${place.base}/api/owner/setup`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body })).status;
    check('профилей в базе не стало — список пуст', ((await (await fetch(`${place.base}/api/test-profiles`)).json()) as any).profiles.length === 0);
    check('чужая страница и прокси владельца без кода не создают', await local({}) === 400 && await local({ Origin: 'http://evil.example' }) === 400 && await local({ Origin: place.base, 'X-Forwarded-For': '10.0.0.9' }) === 400);
    check('со страницы программы — создаётся без кода', await local({ Origin: place.base }) === 200);
    check('в папке программы нет ни кода запуска, ни ключа сеансов', !fs.existsSync(path.join(place.dir, 'owner-setup-code.txt')) && !fs.readdirSync(place.dir, { recursive: true }).some((f) => String(f).endsWith('auth-secret')));
  } catch (error) { console.error(place.log().slice(-2500)); throw error; } finally { await place.stop(); }
  console.log(`\n${checks} проверок пройдено (${MYSQL ? 'MySQL' : 'SQLite'})`);
}
main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1); });
