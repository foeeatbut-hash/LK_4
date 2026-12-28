/** Проверка самой проверки памяти: пробный репозиторий, по случаю на каждое правило. */
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const script = join(dirname(fileURLToPath(import.meta.url)), 'memory.mjs');
const root = mkdtempSync(join(tmpdir(), 'память '));
const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
const put = (path, text) => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text); };
const run = (...args) => {
  const r = spawnSync('node', [script, ...args], { cwd: root, encoding: 'utf8', env: { ...process.env, LK_MEMORY_ROOT: root, GITHUB_ACTIONS: '' } });
  return { code: r.status, out: r.stdout + r.stderr };
};
const topic = (body, code = 'apps/a/**') => `---\ntitle: А\nread_when: всегда\nroot: apps\ncode:\n  - ${code}\nupdated: 2026-12-28\n---\n\n${body}\n`;

let failed = 0;
function expect(name, result, code, part = '') {
  const ok = result.code === code && result.out.includes(part);
  console.log(`${ok ? '✓' : '✗'} ${name}`);
  if (!ok) { failed += 1; console.log(`  код ${result.code}, ждали ${code} и «${part}»\n${result.out}`); }
}
/** Каждый случай начинается с чистой базы */
const fresh = () => { git('reset', '-q', '--hard', 'base'); git('clean', '-qfd'); };

try {
  git('init', '-q');
  put('AGENTS.md', '# Начало\n');
  put('docs/memory/README.md', '[а](a.md) [б](b.md) [сейчас](now.md)\n');
  put('docs/memory/now.md', topic('Сейчас'));
  put('docs/memory/a.md', topic('Код в `a/x.ts`'));
  put('docs/memory/b.md', topic('Б', 'apps/a/deep/**'));
  put('apps/a/x.ts', '1');
  git('add', '.'); git('commit', '-qm', 'основа'); git('tag', 'base');
  const check = () => run('check', '--base', 'base');

  expect('чистая база проходит', check(), 0, 'в порядке');

  put('apps/a/x.ts', '2');
  expect('код без памяти не проходит, ещё до коммита', check(), 1, 'docs/memory/a.md');
  git('commit', '-qam', 'правка');
  expect('и после коммита', check(), 1, 'память проекта нет');
  git('commit', '-q', '--allow-empty', '-m', 'Память: без изменений, опечатка');
  expect('названа причина: проходит', check(), 0);

  fresh(); put('apps/a/x.ts', '2'); git('commit', '-qam', 'Правка\n\nПамять: без изменений');
  expect('без причины не проходит', check(), 1);

  fresh(); put('apps/a/x.ts', '2'); put('docs/memory/a.md', topic('Новое'));
  expect('код вместе с памятью проходит', check(), 0);

  fresh(); put('apps/a/deep/y.ts', '1'); put('docs/memory/a.md', topic('Новое'));
  expect('обновили не ту часть: предупреждение', check(), 0, 'docs/memory/b.md');

  fresh(); put('docs/other.md', 'текст'); put('apps/a/README.md', 'текст');
  expect('одни документы памяти не требуют', check(), 0);

  fresh(); put('docs/memory/a.md', topic('[нет](nope.md)'));
  expect('мёртвая ссылка', check(), 1, 'ссылка в никуда');

  fresh(); put('docs/memory/a.md', topic('Код в `server/gone.ts`'));
  expect('запись о файле, которого нет', check(), 1, 'server/gone.ts');

  fresh(); put('docs/memory/c.md', topic('Новый'));
  expect('файла нет в списке', check(), 1, 'нет строки в таблице');

  fresh(); put('docs/memory/a.md', 'без шапки');
  expect('нет шапки', check(), 1, 'нет шапки');

  const secrets = ['mysql' + '://u:p4ssword@host/db', 'сервер 192.168.' + '1.10', 'Пароль: ' + 'Abc12345'];
  for (const secret of secrets) {
    fresh(); put('docs/memory/a.md', topic(secret));
    const result = check();
    expect(`секрет пойман: ${secret.slice(0, 6)}…`, result, 1, 'похоже на секрет');
    if (result.out.includes(secret)) { failed += 1; console.log('✗ секрет попал в вывод'); }
  }

  fresh();
  expect('for выбирает самый точный путь', run('for', 'apps/a/deep/y.ts'), 0, 'apps/a/deep/y.ts: docs/memory/b.md\n');
  put('docs/memory/work/x.md', '# Моя работа\n');
  expect('show называет незаконченную работу', run('show'), 0, 'Моя работа');
  expect('неизвестная ветка с --base это ошибка', run('check', '--base', 'nope'), 1, 'не нашёл nope');
} finally {
  rmSync(root, { recursive: true, force: true });
}
if (failed) { console.log(`\nПровалов: ${failed}`); process.exit(1); }
console.log('\nВсе случаи прошли');
