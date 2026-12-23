/**
 * Инструкция «Как запустить.md» и запуск local/lk.ps1 (проверка W2, второй круг).
 * Без сервера и без Windows: читает файлы и сверяет то, что обещает инструкция.
 *   - зеркало lk.ps1 не переносит в рабочую копию чужую сборку редакторов Офиса
 *     (genoffice-server с xlsx-sidecar.exe стёрлась бы при /MIR);
 *   - в инструкции нет адреса живого сервера базы и чужих паролей;
 *   - названные в инструкции файлы и наборы существуют;
 *   - число таблиц в готовом скрипте MariaDB совпадает с написанным;
 *   - корень папки: только ЗАПУСК.cmd, СТОП.cmd, инструкция и README (Z1), ссылки целы;
 *   - lk.ps1 честно говорит о сбое копирования и о сборке редакторов Офиса (Z1).
 */
import fs from 'node:fs';
import path from 'node:path';

let failed = 0;
const check = (name: string, ok: boolean) => { console.log(`${ok ? '✓' : '✗'} ${name}`); if (!ok) failed++; };

const root = path.resolve(process.cwd(), '..', '..');
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');
const guide = read('Как запустить.md');
const ps = read('local/lk.ps1');

// 1. Зеркало исходников: сборка Офиса исключена и со стороны исходников, и в рабочей копии
for (const side of ['SourceRoot', 'RunRoot']) for (const dir of ['apps\\lkin\\genoffice-server', 'apps\\lkin\\public\\genoffice'])
  check(`lk.ps1: /XD ${side} ${dir}`, ps.includes(`(Join-Path $${side} '${dir}')`));

// 2. Ни адресов живых серверов, ни паролей, кроме тестовых профилей
check('инструкция: нет адресов 192.168.*', !/192\.168\.\d+\.\d+/.test(guide));
check('инструкция: нет строки подключения с паролем', !/(mysql|mariadb):\/\/[^:\s`]+:[^@\s`<]+@/.test(guide.replace(/пользователь:пароль@/g, '')));
const passwords = [...guide.matchAll(/Пароль[^|\n]*\|[^|\n]*\|\s*`([^`]+)`/g)].map((m) => m[1]);
check('инструкция: пароли только тестовые', guide.includes('`Test-Profile-2026`') && guide.includes('`test1234`') && passwords.every((p) => ['Test-Profile-2026', 'test1234'].includes(p)));

// 3. Что инструкция велит открыть или запустить — существует
for (const rel of ['ЗАПУСК.cmd', 'СТОП.cmd', 'local/lk.ps1', 'local/LKIN-MySQL.cmd', 'local/LKIN-MySQL.ps1',
  'deploy/mariadb/lk3-to-lk4.sql', 'docs/test-profiles.md', 'docs/VERSION_CHANGES.md', 'docs/BUGS_AND_FIXES.md', 'docs/CHANGELOG_AUDIT.md',
  'apps/lkin/prisma/schema.mariadb.prisma', 'apps/lkout/scripts/screens.ts',
  'apps/lkin/vendor/pyodide/numpy-2.2.5-cp313-cp313-pyemscripten_2025_0_wasm32.whl'])
  check(`есть ${rel}`, fs.existsSync(path.join(root, rel)));
const suites = [...guide.matchAll(/`(test-[a-z0-9-]+)`/g)].map((m) => m[1]);
check('инструкция называет браузерные наборы', suites.length >= 20);
for (const s of suites) check(`набор ${s}`, fs.existsSync(path.join(root, 'apps/lkin/scripts', `${s}.ts`)));
for (const cmd of ['status', 'logs', 'build', 'reset-data'])
  check(`lk.ps1 знает команду ${cmd}`, new RegExp(`ValidateSet\\([^)]*'${cmd}'`).test(ps));
check('LKIN-MySQL.ps1: -DbUser, -Database, -Tls', /\[string\]\$DbUser/.test(read('local/LKIN-MySQL.ps1')) && /\[string\]\$Database/.test(read('local/LKIN-MySQL.ps1')) && /\[switch\]\$Tls/.test(read('local/LKIN-MySQL.ps1')));

// 4. Число новых таблиц в готовом скрипте — как в инструкции
const sql = read('deploy/mariadb/lk3-to-lk4.sql');
const tables = (sql.match(/^CREATE TABLE IF NOT EXISTS/gm) || []).length;
const said = /lk3-to-lk4\.sql`:\s*(\d+) нов(?:ых|ая|ые) таблиц/.exec(guide);
check(`скрипт MariaDB: таблиц ${tables}, в инструкции ${said?.[1]}`, !!said && Number(said[1]) === tables);
// 5. «Новые столбцы в N прежних таблицах»: таблицы, которым скрипт добавляет
// столбцы, но не создаёт их сам (M2: было написано на одну больше)
const created = new Set([...sql.matchAll(/^CREATE TABLE IF NOT EXISTS `(\w+)`/gm)].map((m) => m[1]));
const altered = new Set([...sql.matchAll(/^ALTER TABLE `(\w+)` ADD COLUMN/gm)].map((m) => m[1]).filter((t) => !created.has(t)));
const saidOld = /новые столбцы в (\d+) прежних таблиц/.exec(guide);
check(`скрипт MariaDB: прежних таблиц со столбцами ${altered.size}, в инструкции ${saidOld?.[1]}`, !!saidOld && Number(saidOld[1]) === altered.size);

// 6. Корень папки (Z1): один способ запуска и остановки, журналы — в docs/, служебное — не в архиве
const rootFiles = fs.readdirSync(root).filter((f) => fs.statSync(path.join(root, f)).isFile());
const attrs = read('.gitattributes');
const exportIgnored = new Set([...attrs.matchAll(/^\/?(\S+)\s+export-ignore\s*$/gm)].map((m) => m[1]));
// .gitignore нужен в архиве (по нему Tailwind LK-out не сканирует dist/), .dockerignore — docker compose
const allowed = new Set(['ЗАПУСК.cmd', 'СТОП.cmd', 'Как запустить.md', 'README.md', '.gitignore', '.dockerignore']);
const extra = rootFiles.filter((f) => !allowed.has(f) && !exportIgnored.has(f));
check(`корень: только ЗАПУСК.cmd, СТОП.cmd, инструкция, README (лишние: ${extra.join(', ') || 'нет'})`, extra.length === 0);
for (const f of ['.gitlab-ci.yml', '.github', 'e2e', '.gitattributes']) check(`в архив не идёт ${f}`, exportIgnored.has(f));
for (const f of ['START.cmd', 'STOP.cmd', 'VERSION_CHANGES.md', 'BUGS_AND_FIXES.md', 'CHANGELOG_AUDIT.md']) check(`в корне нет ${f}`, !fs.existsSync(path.join(root, f)));
for (const f of ['ЗАПУСК.cmd', 'СТОП.cmd']) {
  const buf = fs.readFileSync(path.join(root, f));
  const text = buf.toString('latin1');
  check(`${f}: только ASCII`, ![...buf].some((b) => b > 0x7f));
  check(`${f}: вызывает local\\lk.ps1 сам (без START.cmd/STOP.cmd)`, /-File "%~dp0local\\lk\.ps1" (open all|stop)/.test(text) && !/START\.cmd|STOP\.cmd/i.test(text));
}
// Как в scripts/check-archive.sh: каждая строка (и последняя) запускающих файлов — с CRLF
for (const dir of ['', 'local', 'apps/lkout']) for (const f of fs.readdirSync(path.join(root, dir)).filter((n) => /\.(cmd|ps1)$/i.test(n))) {
  const text = fs.readFileSync(path.join(root, dir, f), 'latin1');
  check(`${dir ? dir + '/' : ''}${f}: все строки с CRLF, в конце перевод строки`, text.endsWith('\r\n') && !/(^|[^\r])\n/.test(text));
}
check('.gitattributes: *.cmd и *.ps1 с CRLF', /^\*\.cmd text eol=crlf$/m.test(attrs) && /^\*\.ps1 text eol=crlf$/m.test(attrs));
// Ни в инструкции, ни в README, ни в lk.ps1 и docs нет удалённых START.cmd/STOP.cmd в корне
const readme = read('README.md');
check('README и инструкция не называют START.cmd/STOP.cmd', !/START\.cmd|(?<!local\\)STOP\.cmd/.test(readme + guide));
// Относительные ссылки инструкции, README и журналов ведут на существующие файлы
for (const rel of ['Как запустить.md', 'README.md', 'docs/README.md', 'docs/VERSION_CHANGES.md', 'docs/BUGS_AND_FIXES.md']) {
  if (!fs.existsSync(path.join(root, rel))) { check(`есть ${rel}`, false); continue; }
  const text = read(rel);
  for (const m of text.matchAll(/\]\(([^)\s#]+)(?:#[^)]*)?\)/g)) {
    if (/^[a-z]+:/i.test(m[1])) continue;
    const target = path.join(root, path.dirname(rel), decodeURIComponent(m[1]));
    check(`${rel}: ссылка ${m[1]}`, fs.existsSync(target));
  }
}
// 7. Запуск на Windows (Z1): понятная причина сбоя копирования и честная сборка Офиса
check('lk.ps1: журнал копирования sync.log и строки ERROR robocopy', ps.includes("'sync.log'") && ps.includes('(ERROR|ОШИБКА)'));
check('lk.ps1: без Git или Rust сборка LKIN без шага Офиса (--ignore-scripts)', ps.includes("'npm run build --ignore-scripts'") && /Get-Command git/.test(ps) && /Get-Command cargo/.test(ps));
check('lk.ps1: обновление пропускает шаг Офиса, только если редакторов нет и в работающем LKIN',
  ps.includes("$updating = $RunRoot -like '*\\updates-lkin\\*'") && ps.includes('$keepOffice = $updating -and ($CurrentHasOffice -ne $false)') && ps.includes("$Name -eq 'lkin' -and -not $keepOffice"));
const updater = read('local/Update-LKIN.ps1');
check('Update-LKIN.ps1: новый код берётся из папки исходников, а не из рабочей копии',
  updater.includes('$env:LK_UPDATE_SOURCE') && /env\.LK_UPDATE_SOURCE=source/.test(read('apps/lkin/scripts/lkin-start.cjs')));
check('Update-LKIN.ps1: LKIN и LKOUT собираются и перезапускаются вместе',
  updater.includes("Prepare-Apps @('lkin','lkout')") && (updater.match(/Restart-Cabinet \$info\.slot/g) || []).length === 2);
check('Запуск без сборки: lk.ps1 включает LKIN_LIVE только в обычной рабочей копии, полная сборка — при первой установке',
  ps.includes("if (Test-Live) { $env:LKIN_LIVE = '1' }") && ps.includes("$RunRoot -eq (Join-Path $LocalRoot 'run')) -and ($Command -ne 'build')") && ps.includes("'dist\\server.cjs'))) { Build-App 'lkin' }"));
check('Обновление без сборки: файлы — до перезапуска (Live), остальное — когда LKIN остановлен (LiveClaim)',
  /runUpdater\(live\?'Live':'Stage'\)/.test(read('apps/lkin/scripts/lkin-start.cjs')) && updater.includes("'Live','LiveClaim'") && updater.includes('Update-Office -Ahead'));
check('lk.ps1: зависшая загрузка Git обрывается (GIT_HTTP_LOW_SPEED_*)', ps.includes('GIT_HTTP_LOW_SPEED_TIME'));
check('lk.ps1: предупреждение «Редакторы не обновлены» выводится в окно', ps.includes("-match 'Редакторы не обновлены'"));
check('build.mjs prepare по-прежнему пишет «Редакторы не обновлены» и не роняет сборку',
  /Редакторы не обновлены/.test(fs.readFileSync(path.join(root, 'apps/lkin/tools/genoffice/build.mjs'), 'utf8')) && /argv\[2\]!=='prepare'/.test(fs.readFileSync(path.join(root, 'apps/lkin/tools/genoffice/build.mjs'), 'utf8')));
check('lk.ps1: UTF-8 с BOM (кириллица в PowerShell 5.1)', fs.readFileSync(path.join(root, 'local/lk.ps1')).subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf])));
for (const words of ['C:\\LK_4', 'C:\\LK_Cache\\logs', 'ОШИБКА', 'sync.log', 'build-lkin.log', 'Полный журнал', '5–15 минут'])
  check(`инструкция: «${words}»`, guide.includes(words));

if (failed) { console.error(`\n✗ провалов: ${failed}`); process.exit(1); }
console.log('\nВсе проверки инструкции запуска прошли');
