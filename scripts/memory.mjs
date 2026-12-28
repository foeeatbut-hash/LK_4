#!/usr/bin/env node
/**
 * Память проекта (docs/memory): показать, найти нужный файл, проверить.
 *
 *   node scripts/memory.mjs show            что сейчас, незаконченные работы, список файлов
 *   node scripts/memory.mjs for <путь>      какой файл памяти отвечает за этот код
 *   node scripts/memory.mjs check           порядок в памяти и «код изменён, а память нет»
 *   node scripts/memory.mjs check --base origin/lk-5
 *
 * Без зависимостей: должно работать сразу после git clone, до npm ci.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(process.env.LK_MEMORY_ROOT || join(dirname(fileURLToPath(import.meta.url)), '..'));
const MEM = 'docs/memory';
const MAIN_BRANCH = 'origin/lk-5';
/** Больше этого файл уже не читают целиком */
const MAX_BYTES = 24 * 1024;

const git = (...args) =>
  execFileSync('git', ['-c', 'core.quotepath=off', ...args], {
    cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024,
  }).trim();
const tryGit = (...args) => { try { return git(...args); } catch { return null; } };
const lines = (text) => (text ? text.split('\n').filter(Boolean) : []);
const read = (path) => readFileSync(join(ROOT, path), 'utf8').replace(/\r\n/g, '\n');

function markdownFiles(dir) {
  return readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((entry) => {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return markdownFiles(path);
    return entry.name.endsWith('.md') ? [path] : [];
  }).sort();
}

const isWork = (path) => path.startsWith(`${MEM}/work/`);
/** Файлы частей: у них есть шапка. README и ход работ живут без неё. */
const isTopic = (path) => path !== `${MEM}/README.md` && !isWork(path);

/** Шапка простая: «ключ: значение» и список под code. Полный YAML здесь не нужен. */
function parse(path) {
  const text = read(path);
  const match = /^---\n([\s\S]*?)\n---\n/.exec(text);
  if (!match) return { path, text, head: null };
  const head = { code: [] };
  for (const line of match[1].split('\n')) {
    const item = /^\s+-\s+(.+)$/.exec(line);
    if (item) { head.code.push(item[1].trim()); continue; }
    const pair = /^(\w+):\s*(.*)$/.exec(line);
    if (pair && pair[1] !== 'code') head[pair[1]] = pair[2].trim();
  }
  return { path, text, head };
}

function globToRegExp(glob) {
  const source = glob.replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*/g, '\u0000').replace(/\*/g, '[^/]*').replace(/\u0000/g, '.*');
  return new RegExp(`^${source}$`);
}

/** За файл отвечает тот, у кого путь точнее: «server/tags/**» важнее, чем «server/**». */
function ownersOf(codePath, topics) {
  let best = 0;
  let owners = [];
  for (const topic of topics) {
    for (const glob of topic.head?.code ?? []) {
      if (!globToRegExp(glob).test(codePath)) continue;
      const weight = glob.split('*')[0].length;
      if (weight > best) { best = weight; owners = [topic]; }
      else if (weight === best && !owners.includes(topic)) owners.push(topic);
    }
  }
  return owners;
}

const loadTopics = () => markdownFiles(MEM).filter(isTopic).map(parse);

/** Документы и сама память кодом не считаются */
const isCode = (path) =>
  !path.startsWith('docs/') && !path.startsWith('.claude/') && !path.startsWith('.gemini/') && !/\.mdx?$/i.test(path);

// ---------------------------------------------------------------- show

function show() {
  tryGit('fetch', '--quiet', 'origin');
  console.log(read(`${MEM}/now.md`).replace(/^---\n[\s\S]*?\n---\n+/, ''));

  console.log('\n# Незаконченные работы\n');
  const seen = new Map();
  const note = (text, where) => { if (!seen.has(text)) seen.set(text, where); };
  for (const path of markdownFiles(MEM).filter(isWork)) {
    if (!path.endsWith('/_TEMPLATE.md')) note(read(path), `${path} (эта папка)`);
  }
  const refs = lines(tryGit('for-each-ref', '--format=%(refname:short)', 'refs/remotes/origin'));
  for (const ref of refs) {
    if (ref === 'origin' || ref.endsWith('/HEAD')) continue;
    // Влитая ветка закончена, даже если файл хода в ней забыли удалить
    if (ref !== MAIN_BRANCH && tryGit('merge-base', '--is-ancestor', ref, MAIN_BRANCH) !== null) continue;
    for (const path of lines(tryGit('ls-tree', '-r', '--name-only', ref, '--', `${MEM}/work`))) {
      if (path.endsWith('.md') && !path.endsWith('/_TEMPLATE.md')) note(tryGit('show', `${ref}:${path}`), `${ref}:${path}`);
    }
  }
  if (!seen.size) console.log('Файлов хода нет. Открытые запросы на слияние всё равно посмотрите в GitHub.');
  for (const [text, where] of seen) {
    console.log(`- ${(/^#\s+(.+)$/m.exec(text) ?? [, 'без названия'])[1]}\n  git show ${where}`);
  }

  console.log('\n# Файлы памяти\n');
  for (const { path, head } of loadTopics()) console.log(`- ${path}: ${head?.read_when ?? ''}`);
}

// ---------------------------------------------------------------- for

function find(paths) {
  if (!paths.length) { console.error('Назовите путь: node scripts/memory.mjs for apps/lkin/server.ts'); process.exit(2); }
  const topics = loadTopics();
  for (const raw of paths) {
    const path = relative(ROOT, resolve(process.cwd(), raw)).split(sep).join('/');
    const owners = ownersOf(path, topics);
    console.log(`${path}: ${owners.length ? owners.map((o) => o.path).join(', ') : `своего файла нет, прочтите ${MEM}/decisions.md`}`);
  }
}

// ---------------------------------------------------------------- check

const SECRETS = [
  [/\b(?:mysql|mariadb|postgres(?:ql)?|mongodb|redis):\/\/[^\s:@/]+:[^\s@]+@/i, 'строка подключения с паролем'],
  [/\b(?:10|127(?!\.0\.0\.1\b)|192\.168|172\.(?:1[6-9]|2\d|3[01]))(?:\.\d{1,3}){2,3}\b/, 'адрес во внутренней сети'],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, 'закрытый ключ'],
  [/\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_\w{20,}|sk-[A-Za-z0-9_-]{20,}|AKIA[0-9A-Z]{16})/, 'ключ доступа'],
  [/(?:парол[ья]|password|passwd|pwd)\s*[:=]\s*[`"']?(?=\S*\d)[^\s`"',;]{6,}/i, 'пароль'],
  [/[\w.+-]+@(?!example\.)[\w-]+\.(?!local\b)[a-z]{2,}/i, 'адрес почты'],
];

/** Пути в обратных кавычках: файл в корне репозитория или в папке root */
const PATH_IN_TEXT = /`((?:apps|packages|deploy|local|docs|scripts|server|src|shared|office|catalog|equipment|prisma|tools|e3)\/[\w./-]+\.(?:tsx?|mjs|cjs|js|json|md|sql|prisma|ya?ml|sh|ps1))`/g;

function checkFiles(errors, warnings) {
  const all = markdownFiles(MEM);
  const index = read(`${MEM}/README.md`);

  for (const path of [...all, 'AGENTS.md']) {
    const { text, head } = parse(path);
    const bad = (message) => errors.push(`${path}: ${message}`);

    if (path !== 'AGENTS.md' && isTopic(path)) {
      if (!head) bad('нет шапки (title, read_when, root, code, updated)');
      else {
        for (const key of ['title', 'read_when', 'root', 'updated']) if (!head[key]) bad(`в шапке нет «${key}»`);
        if (head.updated && !/^\d{4}-\d{2}-\d{2}$/.test(head.updated)) bad('updated пишется как 2026-12-28');
      }
      if (!index.includes(`(${path.slice(MEM.length + 1)})`)) bad(`нет строки в таблице ${MEM}/README.md`);
    }

    const size = Buffer.byteLength(text);
    if (size > MAX_BYTES) warnings.push(`${path}: ${Math.round(size / 1024)} КБ, разделите на части`);

    for (const [, target] of text.matchAll(/\]\(([^)\s]+)\)/g)) {
      if (/^(?:https?:|mailto:|#)/.test(target)) continue;
      if (!existsSync(join(ROOT, dirname(path), decodeURIComponent(target.split('#')[0])))) bad(`ссылка в никуда: ${target}`);
    }
    for (const [, target] of text.matchAll(PATH_IN_TEXT)) {
      if (!existsSync(join(ROOT, target)) && !existsSync(join(ROOT, head?.root ?? '.', target))) {
        bad(`такого файла в коде нет: ${target}. Поправьте запись`);
      }
    }
    // Само найденное не печатаем: журнал проверки видят все
    text.split('\n').forEach((line, i) => {
      for (const [pattern, what] of SECRETS) if (pattern.test(line)) bad(`строка ${i + 1}: похоже на секрет (${what}). Репозиторий публичный`);
    });
  }
}

function checkChange(base, strict, errors, warnings) {
  const from = tryGit('merge-base', base, 'HEAD');
  if (!from) {
    const message = `не нашёл ${base}, поэтому не сверил память с правками. Выполните git fetch origin`;
    (strict ? errors : warnings).push(message);
    return;
  }
  // Незакоммиченное тоже считаем: проверку запускают и перед коммитом
  const changed = [...new Set([
    ...lines(git('diff', '--name-only', '--no-renames', from)),
    ...lines(git('ls-files', '--others', '--exclude-standard')),
  ])];
  const code = changed.filter(isCode);
  if (!code.length) return;

  if (/^Память:\s*без изменений\s*[,:(—–-]\s*\S.+/im.test(git('log', '--format=%B', `${from}..HEAD`))) return;

  const memory = changed.filter((path) => path.startsWith(`${MEM}/`) && existsSync(join(ROOT, path)));
  const touched = new Map();
  const topics = loadTopics();
  for (const path of code) for (const { path: owner } of ownersOf(path, topics)) {
    if (!memory.includes(owner)) touched.set(owner, [...(touched.get(owner) ?? []), path]);
  }
  const list = [...touched].map(([owner, paths]) => `${owner} (${paths.slice(0, 3).join(', ')}${paths.length > 3 ? ` и ещё ${paths.length - 3}` : ''})`);

  if (!memory.length) {
    errors.push([
      `код изменён (файлов: ${code.length}), а память проекта нет.`,
      list.length ? `Обновите: ${list.join('; ')}.` : `Обновите подходящий файл в ${MEM}.`,
      'Если в ней правда нечего менять, добавьте в сообщение коммита строку «Память: без изменений, <причина>».',
    ].join('\n  '));
  } else {
    for (const item of list) warnings.push(`код этой части изменён, а запись нет, проверьте: ${item}`);
  }
}

function check(args) {
  const at = args.indexOf('--base');
  if (at >= 0 && !args[at + 1]) { console.error('После --base нужна ветка'); process.exit(2); }
  const errors = [];
  const warnings = [];
  checkFiles(errors, warnings);
  checkChange(at >= 0 ? args[at + 1] : MAIN_BRANCH, at >= 0, errors, warnings);

  const inCi = process.env.GITHUB_ACTIONS === 'true';
  const print = (kind, sign, text) =>
    console.log(inCi ? `::${kind}::${text.replace(/%/g, '%25').replace(/\n/g, '%0A')}` : `${sign} ${text}`);
  warnings.forEach((text) => print('warning', '!', text));
  errors.forEach((text) => print('error', '✗', text));
  if (errors.length) { console.log(`\nПамять проекта: ошибок ${errors.length}. Правила: ${MEM}/README.md`); process.exit(1); }
  console.log('Память проекта в порядке.');
}

const [command = 'show', ...rest] = process.argv.slice(2);
if (command === 'show') show();
else if (command === 'for') find(rest);
else if (command === 'check') check(rest);
else { console.error('Команды: show, for <путь>, check [--base ветка]'); process.exit(2); }
