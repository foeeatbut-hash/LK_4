// Windows: LKIN и LKOUT запущены через local/lk.ps1 start (LKIN без сборки, на временной MySQL: DATABASE_URL,
// с тестовыми профилями: LKIN_TEST_PROFILES=1). Проходит путь кнопки «Обновить»: правка исходников → prepare → apply → новый код работает.
//   node apps/lkin/scripts/test-live-update.cjs <папка исходников>
const fs = require('node:fs');
const path = require('node:path');
const source = path.resolve(process.argv[2] || path.join(__dirname, '../../..'));
const LKIN = 'http://127.0.0.1:3100';
const LKOUT = 'http://127.0.0.1:3000';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const text = (url) => fetch(url, { headers: { accept: '*/*' } }).then((r) => r.text());
const json = (url) => fetch(url).then((r) => r.json());
function check(ok, name) {
  console.log(`${ok ? '✓' : '✗'} ${name}`);
  if (!ok) throw Error(name);
}

async function main() {
  check((await text(LKIN + '/')).includes('/@vite/client'), 'LKIN работает из исходников, без сборки');
  // LKIN открывается сразу, а базу подключает следом
  let base = false;
  for (const end = Date.now() + 60000; !base && Date.now() < end; await wait(500)) {
    base = !!(await json(LKIN + '/api/health').catch(() => null))?.ok;
  }
  check(base, 'LKIN открыл базу');
  const signIn = async () => (await fetch(LKIN + '/api/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ symbol: 'test.owner', password: 'Test-Profile-2026' }),
  }).then((r) => r.json())).token;
  let token = await signIn();
  check(!!token, 'вход тестовым профилем');
  const update = async (action, status) => {
    const r = await fetch(LKIN + '/api/local/update', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: LKIN, Authorization: `Bearer ${token}` },
      body: JSON.stringify({ action, instance: status?.instance, id: status?.id }),
    });
    if (!r.ok) throw Error(`${action}: ${r.status}`);
    return r.json();
  };

  const mark = '__lkLive' + Date.now();
  fs.appendFileSync(path.join(source, 'apps/lkin/src/main.tsx'), `\n;(globalThis as any).${mark} = 1;\n`);
  // Схема базы: клиенты Prisma должны обновиться, пока LKIN остановлен (Windows держит открытый движок)
  fs.appendFileSync(path.join(source, 'apps/lkin/prisma/schema.prisma'), `\n// ${mark}\n`);

  const before = await update('status');
  const cabinet = (await json(LKOUT + '/api/health')).boot;
  const started = Date.now();
  await update('prepare', before);
  let state;
  for (const end = Date.now() + 300000; Date.now() < end; await wait(1000)) {
    state = await update('status');
    if (['ready', 'error'].includes(state.state)) break;
  }
  check(state.state === 'ready', `подготовка: ${state.state}, ${Math.round((Date.now() - started) / 1000)} с`);
  // Событие без изменения файла (его прочитали, сменилось время доступа) готовое обновление не сбрасывает
  const touched = path.join(source, 'apps/lkin/src/main.tsx');
  fs.utimesSync(touched, new Date(), fs.statSync(touched).mtime);
  await wait(2000);
  state = await update('status');
  check(state.state === 'ready', `обращение к файлу не сбросило обновление: ${state.state}`);
  check((await json(LKIN + '/api/health')).instance === before.instance, 'до нажатия LKIN не перезапускался');

  const applied = Date.now();
  await update('apply', state);
  let health;
  for (const end = Date.now() + 300000; Date.now() < end; await wait(500)) {
    health = await json(LKIN + '/api/health').catch(() => null);
    if (health?.ok && health.instance && health.instance !== before.instance) break;
  }
  check(health?.ok && health.instance !== before.instance, `LKIN перезапустился за ${Math.round((Date.now() - applied) / 1000)} с`);
  await wait(1500);
  // Вход владельца живёт, пока живёт процесс (server/authSessions.ts): после перезапуска он входит заново
  token = await signIn();
  check((await update('status')).state === 'idle', 'обновление закончено без ошибки');
  check((await text(LKIN + '/src/main.tsx')).includes(mark), 'открывается новый код');
  const after = (await json(LKOUT + '/api/health')).boot;
  check(after && after !== cabinet, 'LKOUT перезапустился');
}
main().catch((e) => { console.error(e.message); process.exit(1); });
