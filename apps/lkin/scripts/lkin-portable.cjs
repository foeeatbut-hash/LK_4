/**
 * Оболочка портабла LK-in: запуск из папки без установки, замена версии и возврат к прежней.
 * Обычный JavaScript без зависимостей: работает на Node.js из самой папки.
 *
 *   LK-in/                     папка программы (обычный локальный диск — всё живёт в ней)
 *     LK-in.cmd, STOP.cmd, BACK.cmd
 *     program/                 layers, versions, active.json — см. server/release/local.ts
 *     data/, logs/             данные рабочего места; обновление их не трогает
 *
 * Папка без права записи, флешка с exFAT и сетевой диск не годятся, чтобы работать прямо в них:
 * там нельзя обновиться, а файлы на сетевом диске держали бы сразу несколько компьютеров.
 * Тогда рабочая копия заводится в %LOCALAPPDATA%\LK-in, а сама папка служит для запуска.
 *
 *   node lkin-portable.cjs start | stop | back      команды человека
 *   node lkin-portable.cjs run <папка>              сама оболочка, работает в фоне
 */
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const os = require('node:os');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');

const windows = process.platform === 'win32';
const nodeName = windows ? 'node.exe' : 'node';
const FIRST_PORT = 3100, LAST_PORT = 3199;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); } catch { return null; } };
function writeFile(file, text) {
  const next = `${file}.${crypto.randomUUID()}`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  try {
    fs.writeFileSync(next, text);
    // Антивирус может держать прежний файл доли секунды
    for (let i = 0; ; i++) { try { fs.renameSync(next, file); break; } catch (e) { if (i >= 20) throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100); } }
  } finally { fs.rmSync(next, { force: true }); }
}

/* ── раскладка ─────────────────────────────────────────────────────────── */

const program = (home) => path.join(home, 'program');
const versionDir = (home, id) => path.join(program(home), 'versions', id);
const versionApp = (home, id) => path.join(versionDir(home, id), 'apps', 'lkin');
const versionInfo = (home, id) => readJson(path.join(versionDir(home, id), 'release.json'));
const runtimeOf = (home, info) => path.join(program(home), 'layers', info.runtime, nodeName);
const readActive = (home) => readJson(path.join(program(home), 'active.json'));
const writeActive = (home, value) => writeFile(path.join(program(home), 'active.json'), JSON.stringify(value));

/**
 * Ссылки версии на общие части. Они хранят полный путь, поэтому после переноса папки ведут в
 * никуда; а проводник Windows при копировании заменяет их настоящими папками. Поэтому перед
 * каждым запуском ссылки сверяются и при нужде ставятся заново.
 */
function linkLayers(app, layers, shas) {
  const mounts = new Map(), links = [];
  for (const sha of shas) {
    const dir = path.join(layers, sha), index = readJson(path.join(dir, '.index.json'));
    if (!index) continue; // часть «app» лежит в самой версии
    for (const m of index.mounts) mounts.set(m, path.join(dir, ...m.split('/')));
    links.push(...index.links);
  }
  const all = [...mounts];
  for (const [at, to] of links) {
    const mount = [...mounts.keys()].find((k) => to === k || to.startsWith(k + '/'));
    all.push([at, mount ? path.join(mounts.get(mount), ...to.slice(mount.length).split('/').filter(Boolean)) : path.join(app, ...to.split('/'))]);
  }
  const parents = new Set();
  for (const [rel, target] of all) {
    const at = path.join(app, ...rel.split('/'));
    let now = null;
    try { now = fs.lstatSync(at); } catch { /* ссылки ещё нет */ }
    if (now?.isSymbolicLink()) {
      if (path.resolve(fs.readlinkSync(at)) === path.resolve(target)) continue;
      fs.unlinkSync(at);
    } else if (now) fs.rmSync(at, { recursive: true, force: true });
    const parent = path.dirname(at);
    if (!parents.has(parent)) { fs.mkdirSync(parent, { recursive: true }); parents.add(parent); }
    fs.symlinkSync(target, at, 'junction');
  }
}

/** Можно ли работать прямо в папке: нужны запись и ссылки на папки (их нет на exFAT и по сети). */
function usable(dir) {
  const probe = path.join(dir, `.probe-${crypto.randomUUID()}`);
  try {
    fs.mkdirSync(path.join(probe, 'a'), { recursive: true });
    fs.symlinkSync(path.join(probe, 'a'), path.join(probe, 'b'), 'junction');
    fs.writeFileSync(path.join(probe, 'b', 'x'), 'x');
    return fs.existsSync(path.join(probe, 'a', 'x'));
  } catch { return false; } finally { try { fs.rmSync(probe, { recursive: true, force: true }); } catch { /* пробной папки и не было */ } }
}
const shortHash = (text) => crypto.createHash('sha256').update(windows ? text.toLowerCase() : text).digest('hex').slice(0, 10);
function homeFor(root) {
  if (usable(root)) return root;
  const base = process.env.LOCALAPPDATA || path.join(os.homedir(), windows ? 'AppData/Local' : '.local/share');
  return path.join(base, 'LK-in', shortHash(root));
}

/** Своё копирование: fs.cpSync из Node.js 22 в Windows молча роняет программу на путях с русскими буквами. */
function copyTree(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const from = path.join(src, e.name), to = path.join(dst, e.name);
    if (e.isDirectory()) copyTree(from, to);
    else if (e.isFile()) fs.copyFileSync(from, to); // ссылки пропускаем: на новом месте они ставятся заново
  }
}

/** Рабочая копия для папки, в которой работать нельзя. Части с тем же хешем повторно не копируются. */
function copyHome(root, home, say) {
  const from = readActive(root), have = readActive(home);
  if (!from) throw Error('В папке программы нет версии. Скопируйте папку LK-in заново.');
  if (have && have.build >= from.build && versionInfo(home, have.id)) return;
  say('Первый запуск из этой папки: программа копируется на компьютер…');
  const info = versionInfo(root, from.id);
  const copy = (src, dst) => {
    const next = `${dst}.new`;
    fs.rmSync(next, { recursive: true, force: true });
    copyTree(src, next);
    fs.rmSync(dst, { recursive: true, force: true });
    fs.renameSync(next, dst);
  };
  for (const sha of info.layers) {
    const src = path.join(program(root), 'layers', sha), dst = path.join(program(home), 'layers', sha);
    if (fs.existsSync(src) && !fs.existsSync(dst)) { fs.mkdirSync(path.dirname(dst), { recursive: true }); copy(src, dst); }
  }
  fs.mkdirSync(path.dirname(versionDir(home, from.id)), { recursive: true });
  copy(versionDir(root, from.id), versionDir(home, from.id));
  for (const name of ['release-key.json', 'first-admins.json']) if (fs.existsSync(path.join(program(root), name))) fs.copyFileSync(path.join(program(root), name), path.join(program(home), name));
  writeActive(home, { ...from, state: 'ok', tries: 0, previous: have ? { id: have.id, build: have.build, version: have.version } : null });
}

/** Чем запускать папку в следующий раз: LK-in.cmd умеет прочитать только строку из файла. */
function writePointers(home, id) {
  const info = versionInfo(home, id);
  writeFile(path.join(program(home), 'runtime.txt'), info.runtime);
  writeFile(path.join(program(home), 'version.txt'), id);
}

/* ── связь с работающей оболочкой ──────────────────────────────────────── */

/** Имя канала занимает система и сама освобождает при сбое: второй копии из той же папки не будет. */
const pipeOf = (home) => (windows ? `\\\\.\\pipe\\lkin-${shortHash(home)}-${shortHash(os.userInfo().username)}` : path.join(os.tmpdir(), `lkin-${shortHash(home)}.sock`));
function ask(home, command) {
  return new Promise((resolve) => {
    const s = net.connect(pipeOf(home));
    let text = '';
    s.setTimeout(command === 'status' ? 3000 : 180000, () => s.destroy());
    s.once('connect', () => s.write(command + '\n'));
    s.on('data', (d) => { text += d; });
    s.once('error', () => resolve(null));
    s.once('close', () => { try { resolve(JSON.parse(text)); } catch { resolve(null); } });
  });
}

function freePort(home) {
  const saved = Number(readJson(path.join(home, 'data', 'port.json'))?.port);
  const list = [];
  if (saved >= FIRST_PORT && saved <= LAST_PORT) list.push(saved);
  for (let p = FIRST_PORT; p <= LAST_PORT; p++) if (p !== saved) list.push(p);
  const free = (port) => new Promise((done) => {
    // Занятость проверяем подключением: Windows позволяет слушать 127.0.0.1 рядом с чужим 0.0.0.0
    const c = net.connect({ port, host: '127.0.0.1' });
    c.setTimeout(700, () => { c.destroy(); done(false); });
    c.once('connect', () => { c.destroy(); done(false); });
    c.once('error', () => { const s = net.createServer(); s.once('error', () => done(false)); s.listen(port, '127.0.0.1', () => s.close(() => done(true))); });
  });
  return (async () => { for (const p of list) if (await free(p)) return p; throw Error('Нет свободного порта с 3100 по 3199.'); })();
}

/* ── оболочка ──────────────────────────────────────────────────────────── */

const START_MS = Number(process.env.LKIN_START_MS) || 120000;

async function run(home) {
  let child = null, busy = false, stopping = false, port = 0, state = 'starting', error = '', crashes = [];
  const log = (text) => console.log(`${new Date().toISOString()} ${text}`);
  const shellVersion = path.basename(path.resolve(__dirname, '..', '..', '..'));

  const server = net.createServer((s) => {
    let text = '';
    s.on('error', () => {});
    s.on('data', async (d) => {
      text += d;
      if (!text.includes('\n')) return;
      const command = text.trim(); text = '';
      const reply = (extra) => s.end(JSON.stringify({ port, state, error, pid: process.pid, active: readActive(home), ...extra }));
      if (command === 'stop') { stopping = true; await kill(); reply({ ok: true }); setTimeout(() => process.exit(0), 200); return; }
      if (command === 'back') { for (let i = 0; busy && i < 600; i++) await sleep(200); const done = await back('Возврат вручную'); reply({ ok: done.ok, error: done.error }); return; }
      reply();
    });
  });
  const pipe = pipeOf(home);
  await new Promise((resolve, reject) => {
    server.once('error', async (e) => {
      if (e.code !== 'EADDRINUSE') return reject(e);
      if (windows || await ask(home, 'status')) return process.exit(0); // уже работает
      fs.rmSync(pipe, { force: true }); server.listen(pipe, resolve);
    });
    server.listen(pipe, resolve);
  });

  port = await freePort(home);
  writeFile(path.join(home, 'data', 'port.json'), JSON.stringify({ port }));

  const kill = async () => {
    const c = child;
    if (!c || c.exitCode !== null || c.signalCode) return;
    const gone = new Promise((r) => c.once('exit', r));
    c.kill();
    if (await Promise.race([gone.then(() => true), sleep(10000)]) !== true) { c.kill('SIGKILL'); await gone; }
  };

  /** Запустить версию и дождаться, что ответила именно она. Возвращает причину неудачи или ''. */
  async function launch(id, mustWork = false) {
    const info = versionInfo(home, id);
    if (!info) return 'файлы версии не найдены';
    const app = versionApp(home, id), token = crypto.randomUUID();
    try { linkLayers(app, path.join(program(home), 'layers'), info.layers); } catch (e) { return `не собралась папка версии (${e.code || e.message})`; }
    const env = { ...process.env, PORT: String(port), LKIN_PORT: String(port), FLUX_LISTEN_HOST: '127.0.0.1', LKIN_DB: process.env.LKIN_DB || 'mysql',
      LKIN_DATA_DIR: path.join(home, 'data'), LKIN_SETTINGS_ID: token, LKIN_PORTABLE: '1', LKIN_RELEASES_DIR: program(home),
      LKIN_RELEASE_ID: id, LKIN_RELEASE_BUILD: String(info.build), LKIN_SHELL_RELEASE: shellVersion,
      // Выключенный сетевой диск занимает потоки чтения надолго: с четырьмя обычными вставали бы и остальные файлы
      UV_THREADPOOL_SIZE: process.env.UV_THREADPOOL_SIZE || '32' };
    delete env.NODE_OPTIONS;
    const c = spawn(runtimeOf(home, info), ['dist/server.cjs'], { cwd: app, env, windowsHide: true, stdio: ['ignore', 'inherit', 'inherit', 'ipc'] });
    child = c;
    let failed = '';
    c.once('error', (e) => { failed = e.code === 'ENOENT' ? 'нет файла node.exe: проверьте антивирус' : e.message; });
    c.on('message', (m) => { if (m?.type === 'lk-release') void command(m); });
    const deadline = Date.now() + START_MS;
    while (Date.now() < deadline) {
      if (failed) return failed;
      if (c.exitCode !== null || c.signalCode) return `программа завершилась при запуске (код ${c.exitCode ?? c.signalCode})`;
      const h = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(3000) }).then((r) => r.json()).catch(() => null);
      // База может быть недоступна и без вины версии. Но если прежняя с базой работала (mustWork),
      // новая обязана тоже: иначе отдел получил бы программу, которая базу не открывает.
      if (h && h.instance === token && (h.ok || !mustWork)) { c.once('exit', (code) => void died(c, id, code)); if (c.exitCode === null && !c.signalCode) return ''; }
      await sleep(400);
    }
    await kill();
    return mustWork ? 'программа за две минуты не ответила или не открыла базу' : 'программа не ответила за две минуты';
  }

  /** Сервер упал сам. Пять падений за десять минут на новой версии — возвращаем прежнюю. */
  async function died(c, id, code) {
    if (c !== child || busy || stopping) return;
    log(`Сервер завершился, код ${code}`);
    const now = Date.now();
    crashes = crashes.filter((t) => now - t < 600000); crashes.push(now);
    if (crashes.length >= 5) {
      const active = readActive(home);
      crashes = [];
      if (active?.previous && (await back('Новая версия несколько раз завершилась сама')).ok) return;
      state = 'failed'; error = 'Программа несколько раз завершилась сама. Журнал: logs.'; return;
    }
    busy = true;
    try { await sleep(2000); const why = await launch(id); state = why ? 'failed' : 'ok'; error = why; } finally { busy = false; }
  }

  const brief = (a) => (a ? { id: a.id, build: a.build, version: a.version } : null);
  const report = (info, ok, reason, extra) => writeFile(path.join(program(home), 'last.json'), JSON.stringify({ id: info.id, build: info.build, version: info.version, ok, reason, at: new Date().toISOString(), ...extra }));

  /** Перейти на версию. Не поднялась — вернуть ту, что работала. */
  async function change(id, reason, isBack) {
    if (busy) return { ok: false, error: 'Уже идёт замена версии.' };
    const target = versionInfo(home, id), old = readActive(home);
    if (!target) return { ok: false, error: 'Файлы версии не найдены.' };
    busy = true; state = 'switching';
    try {
      // Запись до остановки: если компьютер выключится посреди замены, следующий запуск разберётся
      writeActive(home, { ...brief(target), state: 'trial', tries: 0, previous: brief(old) });
      const worked = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(5000) }).then((r) => r.json()).then((h) => h.ok === true).catch(() => false);
      await kill();
      const why = await launch(id, worked);
      if (!why) {
        // После возврата «прежней» нет: назад к неудачной версии ведёт только новое решение человека
        writeActive(home, { ...brief(target), state: 'ok', tries: 0, previous: isBack ? null : brief(old) });
        writePointers(home, id);
        report(isBack ? old : target, !isBack, reason, isBack ? { back: true } : {});
        state = 'ok'; error = ''; crashes = [];
        log(`Работает версия ${target.version}, выпуск ${target.build}`);
        return { ok: true };
      }
      log(`Версия ${target.build} не запустилась: ${why}`);
      await kill();
      writeActive(home, { ...old, state: 'ok', tries: 0 });
      report(target, false, why);
      const again = await launch(old.id);
      state = again ? 'failed' : 'ok'; error = again;
      return { ok: false, error: why };
    } catch (e) {
      // Диск переполнен, файл занят: работающая версия важнее
      log(`Замена не удалась: ${e.stack || e}`);
      try { writeActive(home, { ...old, state: 'ok', tries: 0 }); } catch { /* запись trial сама истечёт при следующем запуске */ }
      if (!child || child.exitCode !== null || child.signalCode) error = await launch(old.id);
      state = error ? 'failed' : 'ok';
      return { ok: false, error: e.message };
    } finally { busy = false; }
  }
  async function back(reason) {
    const active = readActive(home);
    if (!active?.previous) return { ok: false, error: 'Прежней версии на этом компьютере нет.' };
    return change(active.previous.id, reason, true);
  }
  async function command(m) {
    if (m.action === 'apply' && /^[0-9a-f-]{36}$/.test(m.id)) await change(m.id, '', false);
    else if (m.action === 'back') await back('Возврат из программы');
  }

  const fail = (text) => { state = 'failed'; error = text; log(text); };
  let active = readActive(home);
  if (!active) { fail('В папке программы нет версии.'); return; }
  // Компьютер выключили во время первого запуска новой версии: даём ей ещё одну попытку, не больше
  if (active.state === 'trial') {
    if (active.tries >= 1 && active.previous) { report(active, false, 'первый запуск прервался дважды'); active = { ...active.previous, state: 'ok', tries: 0, previous: null }; }
    else active = { ...active, tries: active.tries + 1 };
    writeActive(home, active);
  }
  busy = true;
  let why = await launch(active.id);
  if (why && active.previous) {
    log(`Версия ${active.build} не запустилась: ${why}`);
    await kill();
    const prev = active.previous;
    if (!await launch(prev.id)) { report(active, false, why); active = { ...prev, state: 'ok', tries: 0, previous: null }; why = ''; }
  }
  busy = false;
  if (why) { await kill(); fail(why); return; }
  if (active.state === 'trial') report(active, true, '');
  writeActive(home, { ...active, state: 'ok', tries: 0 });
  writePointers(home, active.id);
  state = 'ok';
}

/* ── команды человека ──────────────────────────────────────────────────── */

/** Окно без адресной строки: Edge есть в каждой Windows 10 и 11. Нет ни его, ни Chrome — обычный браузер. */
function openWindow(url) {
  if (process.env.LKIN_NO_WINDOW === '1') return;
  if (!windows) { spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).on('error', () => {}).unref(); return; }
  const at = ['ProgramFiles(x86)', 'ProgramFiles', 'LOCALAPPDATA'].map((v) => process.env[v]).filter(Boolean);
  const app = ['Microsoft\\Edge\\Application\\msedge.exe', 'Google\\Chrome\\Application\\chrome.exe'].flatMap((p) => at.map((d) => path.join(d, p))).find((f) => fs.existsSync(f));
  // Рабочая папка браузера — не наша: иначе Windows не даст перенести LK-in, пока браузер открыт
  const options = { cwd: os.homedir(), detached: true, stdio: 'ignore' };
  const child = app ? spawn(app, [`--app=${url}`], options) : spawn('cmd.exe', ['/d', '/c', 'start', '', url], { ...options, windowsHide: true });
  child.on('error', () => console.log(`Откройте в браузере: ${url}`)); child.unref();
}

/** Остановить и дождаться, пока процесс исчезнет: до этого Windows держит папку занятой. */
async function stop(home) {
  const r = await ask(home, 'stop');
  for (let i = 0; r?.pid && i < 100; i++) { try { process.kill(r.pid, 0); } catch { break; } await sleep(100); }
  return !!r;
}

async function start(root) {
  const say = (t) => console.log(t);
  const home = homeFor(root);
  let now = await ask(home, 'status');
  // Оболочка осталась после неудачного запуска: начинаем сначала, а не показываем старую ошибку
  if (now?.state === 'failed') { await stop(home); now = null; }
  if (!now) {
    if (home !== root) copyHome(root, home, say);
    const active = readActive(home), info = active && (versionInfo(home, active.id) || (active.previous && versionInfo(home, active.previous.id)));
    if (!info) throw Error('В папке программы нет версии. Скопируйте папку LK-in заново.');
    say(`LK-in ${info.version}, выпуск ${info.build}: запуск…`);
    fs.mkdirSync(path.join(home, 'logs'), { recursive: true });
    const log = path.join(home, 'logs', 'lkin.log');
    try { if (fs.statSync(log).size > 20 * 1024 * 1024) fs.renameSync(log, `${log}.old`); } catch { /* журнала ещё нет */ }
    const out = fs.openSync(log, 'a');
    spawn(runtimeOf(home, info), [path.join(versionApp(home, info.id), 'scripts', 'lkin-portable.cjs'), 'run', home],
      { cwd: home, detached: true, windowsHide: true, stdio: ['ignore', out, out] }).on('error', (e) => { say(`Не запускается: ${e.message}`); process.exit(1); }).unref();
    fs.closeSync(out);
  }
  const deadline = Date.now() + 2 * START_MS + 30000;
  while (Date.now() < deadline) {
    now = await ask(home, 'status');
    if (now?.state === 'ok') { openWindow(`http://localhost:${now.port}/`); say(`Готово: http://localhost:${now.port}/`); return; }
    if (now?.state === 'failed') { await stop(home); throw Error(`${now.error}\nЖурнал: ${path.join(home, 'logs', 'lkin.log')}`); }
    await sleep(500);
  }
  throw Error(`Программа не ответила. Журнал: ${path.join(home, 'logs', 'lkin.log')}`);
}

module.exports = { copyTree, linkLayers, usable, homeFor, ask, readActive, writeActive, writePointers };

if (require.main === module) {
  const root = path.resolve(__dirname, '..', '..', '..', '..', '..', '..');
  const [command = 'start', arg] = process.argv.slice(2);
  const jobs = {
    start: () => start(root),
    run: () => run(path.resolve(arg || root)),
    stop: async () => { console.log((await stop(homeFor(root))) ? 'LK-in остановлен.' : 'LK-in не был запущен.'); },
    back: async () => {
      const r = await ask(homeFor(root), 'back');
      if (!r) throw Error('Сначала запустите LK-in: LK-in.cmd.');
      if (!r.ok) throw Error(r.error || 'Не удалось вернуть прежнюю версию.');
      console.log(`Работает прежняя версия: ${r.active.version}, выпуск ${r.active.build}.`);
    },
  };
  if (!jobs[command]) { console.error('Команды: start, stop, back'); process.exit(2); }
  jobs[command]().catch((e) => { console.error(`\nОШИБКА: ${e.message}`); process.exit(1); });
}
