/**
 * Общий шлюз прав без поднятого сервера (server/permRoutes.ts).
 *
 * 1. Перепись маршрутов: каждый маршрут записи (POST, PUT, PATCH, DELETE) из
 *    server.ts и server/** должен попасть либо в правило, либо в явное
 *    исключение. Маршрут, которого нет нигде, после перехода на «закрыто по
 *    умолчанию» отвечает 403 всем, кроме администратора — набор это ловит,
 *    пока ни один сотрудник на это не наткнулся.
 * 2. Новые правила (E1, E2, E4, E6, E11, E-new1, E-new2, R2S-1, R2S-2, R2S-4,
 *    R2S-5, R2S-6, R2S-9, M6): без права — отказ, с правом — проходит. Право
 *    считается так же, как в окне (can из src/lib/permissions.ts): от должности
 *    и лично. Так проверяется и то, что кнопка у человека с правом проходит шлюз.
 * 3. Неизвестная запись закрыта, чтение открыто.
 *
 * Запуск: npx tsx scripts/test-perm-gate.ts
 */
import fs from 'node:fs';
import path from 'node:path';
import { gateVerdict, permRuleFor, writeExemptionFor, WRITE_EXEMPTIONS, PERM_ROUTES } from '../server/permRoutes';
import { can, type PermUser } from '../src/lib/permissions';

let passed = 0;
let failed = 0;
const check = (label: string, condition: unknown, detail?: unknown) => {
  if (condition) { passed++; return; }
  failed++;
  console.error(`✗ ${label}${detail === undefined ? '' : `: ${JSON.stringify(detail)}`}`);
};

// ── 1. Перепись маршрутов записи ──
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const files = ['server.ts'];
const walk = (dir: string) => {
  for (const name of fs.readdirSync(path.join(root, dir))) {
    const rel = path.join(dir, name);
    const stat = fs.statSync(path.join(root, rel));
    if (stat.isDirectory()) walk(rel);
    else if (name.endsWith('.ts')) files.push(rel);
  }
};
walk('server');

type Route = { method: string; path: string; where: string };
const routes: Route[] = [];
const unresolved: string[] = [];
// Маршруты, которые регистрируются в цикле по списку действий: путь в коде — шаблон
const LOOPS: Record<string, string[]> = {
  '/api/feedback/reports/:id/${action}': ['module-routing', 'module-known'],
  '/api/equipment/projects/:projectId/catalog-classes/${action}': ['plan', 'apply', 'undo'],
};
for (const file of files) {
  const src = fs.readFileSync(path.join(root, file), 'utf8');
  const consts = new Map<string, string>();
  for (const m of src.matchAll(/const\s+([A-Za-z_]\w*)\s*=\s*(['"`])([^'"`$]*)\2/g)) consts.set(m[1], m[3]);
  for (const m of src.matchAll(/\bapp\.(post|put|patch|delete|all)\(\s*/g)) {
    const line = src.slice(0, m.index).split('\n').length;
    const rest = src.slice(m.index! + m[0].length, m.index! + m[0].length + 400);
    const method = m[1].toUpperCase();
    let paths: string[] = [];
    const lit = /^(['"])(.*?)\1/.exec(rest);
    if (lit) paths = [lit[2]];
    else if (rest.startsWith('[')) paths = [...rest.slice(1, rest.indexOf(']')).matchAll(/['"](.*?)['"]/g)].map(x => x[1]);
    else if (rest.startsWith('`')) {
      const tpl = rest.slice(1, rest.indexOf('`', 1)).replace(/\$\{(\w+)\}/g, (all, k) => consts.get(k) ?? all);
      paths = LOOPS[tpl] ? LOOPS[tpl].map(a => tpl.replace('${action}', a)) : [tpl];
    }
    if (!paths.length || paths.some(p => p.includes('${'))) { unresolved.push(`${file}:${line}`); continue; }
    for (const p of paths) for (const mm of method === 'ALL' ? ['POST', 'PUT', 'PATCH', 'DELETE'] : [method]) routes.push({ method: mm, path: p, where: `${file}:${line}` });
  }
}
// Путь, как его видит шлюз: нижний регистр, без хвостового слеша, параметры — образцом
const sample = (p: string) => p.toLowerCase().replace(/:[a-z0-9_]+\??/g, 'x1').replace(/\*/g, 'x1').replace(/\/+$/, '');

check('все пути маршрутов записи прочитаны', unresolved.length === 0, unresolved);
check('маршрутов записи найдено столько, сколько ожидается (больше 350)', routes.length > 350, routes.length);
const denied = routes.filter(r => gateVerdict(r.method, sample(r.path), {}).kind === 'deny');
check('каждый маршрут записи — в правиле или в явном исключении', denied.length === 0,
  denied.map(r => `${r.method} ${r.path} (${r.where})`));
const usedExemptions = new Set(routes.map(r => writeExemptionFor(r.method, sample(r.path))).filter(Boolean));
const idle = WRITE_EXEMPTIONS.filter(e => !usedExemptions.has(e));
check('в списке исключений нет строк, которые ничему не служат', idle.length === 0, idle.map(e => `${e.path} — ${e.why}`));
check('у каждого исключения есть причина', WRITE_EXEMPTIONS.every(e => e.why.length > 10));
check('у каждого правила есть название права для отказа', PERM_ROUTES.every(r => r.perm && r.title));

// ── 2. Новые правила: без права — отказ, с правом — проходит ──
const ALL_OFF = ['equipment.manage', 'equipment.import', 'tags.manage', 'tags.delete', 'dictionaries.manage', 'files.upload',
  'files.delete', 'tagging.publish', 'project.manage', 'builder.edit'];
const offMap = Object.fromEntries(ALL_OFF.map(f => [f, { enabled: false, until: null }]));
const userWith = (perms: string[], from: 'role' | 'personal'): PermUser => {
  const on = Object.fromEntries(perms.map(f => [f, { enabled: true, until: null }]));
  return from === 'role'
    ? { role: 'ENGINEER_VENT', permissions: '{}', rolePermissions: JSON.stringify({ ...offMap, ...on }) }
    : { role: 'ENGINEER_VENT', permissions: JSON.stringify(on), rolePermissions: JSON.stringify(offMap) };
};
/** Пропускает ли шлюз: как server.ts — правило и все его also по can(), deny — нет, исключение — да */
const passes = (user: PermUser, method: string, route: string, body?: unknown): boolean => {
  const v = gateVerdict(method, route, body);
  if (v.kind === 'deny') return false;
  if (v.kind === 'exempt') return true;
  return [v.rule, ...(v.rule.also || [])].every(r => can(user, r.perm));
};
const cases: Array<{ id: string; method: string; route: string; perms: string[]; body?: unknown }> = [
  { id: 'E1', method: 'DELETE', route: '/api/systems/s1', perms: ['equipment.manage'] },
  { id: 'E2', method: 'DELETE', route: '/api/equipment/component/c1', perms: ['equipment.manage'] },
  { id: 'E2', method: 'POST', route: '/api/equipment/component/c1/position', perms: ['equipment.manage'] },
  { id: 'E2', method: 'POST', route: '/api/equipment/monoblock/m1/position', perms: ['equipment.manage', 'tags.manage'], body: { tag: 'V01' } },
  { id: 'E2', method: 'POST', route: '/api/equipment/component/c1/tag', perms: ['equipment.manage', 'tags.manage'] },
  { id: 'E2', method: 'POST', route: '/api/components/c1/tags/t1', perms: ['equipment.manage', 'tags.manage'] },
  { id: 'E2', method: 'DELETE', route: '/api/components/c1/tags/t1', perms: ['equipment.manage', 'tags.manage'] },
  { id: 'E-new1', method: 'POST', route: '/api/equipment/component/c1/resolve', perms: ['equipment.manage'] },
  { id: 'E-new1', method: 'POST', route: '/api/equipment/component/c1/override', perms: ['equipment.manage'] },
  { id: 'E-new1', method: 'POST', route: '/api/components/c1/accept-field', perms: ['equipment.manage'] },
  { id: 'E-new1', method: 'POST', route: '/api/components/c1/manual-edit-field', perms: ['equipment.manage'] },
  { id: 'E-new2', method: 'POST', route: '/api/equipment/categories', perms: ['equipment.manage'] },
  { id: 'R2S-2', method: 'POST', route: '/api/import-jobs', perms: ['equipment.import'] },
  { id: 'R2S-4', method: 'POST', route: '/api/projects/p1/e3-attribute-upload/apply', perms: ['equipment.manage'] },
  { id: 'R2S-6', method: 'PUT', route: '/api/import/symbols', perms: ['equipment.import'] },
  { id: 'R2S-6', method: 'DELETE', route: '/api/import/symbols', perms: ['equipment.import'] },
  { id: 'R2S-1', method: 'DELETE', route: '/api/projects/null/trash', perms: ['files.delete'] },
  { id: 'R2S-5', method: 'POST', route: '/api/desktop/move', perms: ['files.upload'] },
  { id: 'R2S-5', method: 'POST', route: '/api/desktop/folder', perms: ['files.upload'] },
  { id: 'M6', method: 'POST', route: '/api/modules/attach', perms: ['files.upload'] },
  { id: 'R2S (переименование)', method: 'PATCH', route: '/api/files/f1', perms: ['files.upload'] },
  { id: 'R2S (переименование)', method: 'PATCH', route: '/api/folders/f1', perms: ['files.upload'] },
  { id: 'E4', method: 'POST', route: '/api/projects/p1/tags/capture-undo', perms: ['tags.delete', 'tags.manage'] },
  { id: 'E6', method: 'PUT', route: '/api/projects/p1/tagging/settings', perms: ['tagging.publish'] },
  { id: 'E11', method: 'PUT', route: '/api/projects/p1/tag-policy', perms: ['dictionaries.manage'] },
  { id: 'R2S-9', method: 'POST', route: '/api/insight/mute', perms: ['project.manage'] },
  { id: 'R2S-9', method: 'POST', route: '/api/import-profiles', perms: ['builder.edit'] },
];
for (const c of cases) {
  const label = `${c.id}: ${c.method} ${c.route}`;
  check(`${label} — без права отказ`, !passes(userWith([], 'personal'), c.method, c.route, c.body));
  for (const p of c.perms) {
    const others = c.perms.filter(x => x !== p);
    if (others.length) check(`${label} — без «${p}» отказ`, !passes(userWith(others, 'personal'), c.method, c.route, c.body));
  }
  check(`${label} — с правом лично проходит`, passes(userWith(c.perms, 'personal'), c.method, c.route, c.body));
  check(`${label} — с правом от должности проходит`, passes(userWith(c.perms, 'role'), c.method, c.route, c.body));
}
// Ручная позиция без тега требует только правки оборудования
check('E2: позиция без тега — хватает правки оборудования', passes(userWith(['equipment.manage'], 'role'), 'POST', '/api/equipment/component/c1/position', { name: 'x' }));
// Хвостовой слеш и регистр шлюз убирает сам, но правило не должно на этом ломаться
check('правило с хвостовым слешем', permRuleFor('DELETE', '/api/systems/s1/')?.perm === 'equipment.manage');
// Предпросмотры ничего не пишут и права не требуют
check('E11: предпросмотр правил тегов без права', passes(userWith([], 'role'), 'POST', '/api/projects/p1/tag-policy/preview'));
check('R2S-4: план книги E3 без права', passes(userWith([], 'role'), 'POST', '/api/projects/p1/e3-attribute-upload/plan'));
// Отмена партии: решает обработчик (автор или право импорта)
check('R2S-2: отмена партии — исключение для обработчика', gateVerdict('POST', '/api/import-jobs/b1/cancel').kind === 'exempt');
// C6 и R2S-8 — вопросы к владельцу: поведение прежнее
check('C6: распаковка архива пока без «Загрузки файлов»', writeExemptionFor('POST', '/api/archives/a1/extract')?.kind === 'вопрос');
check('C6: «Вложение → в Проводник» пока без «Загрузки файлов»', writeExemptionFor('POST', '/api/mail/attachments/a1/to-explorer')?.kind === 'вопрос');
check('R2S-8: выпуск ревизии Офиса оставлен как был', writeExemptionFor('POST', '/api/office/revisions/f1/issue')?.kind === 'вопрос');

// ── 3. Закрыто по умолчанию ──
check('неизвестная запись закрыта', gateVerdict('POST', '/api/something/new').kind === 'deny');
check('неизвестный DELETE закрыт', gateVerdict('DELETE', '/api/equipment/anything/else/x').kind === 'deny');
check('чтение по неизвестному адресу открыто таблицей (видимость проверяют стражи)', gateVerdict('GET', '/api/something/new').kind === 'exempt');
check('RPC Проводника: чтение без права', passes(userWith([], 'role'), 'POST', '/api/explorer/rpc', { action: 'list' }));
check('RPC Проводника: удаление — по праву удаления', !passes(userWith(['files.upload'], 'role'), 'POST', '/api/explorer/rpc', { action: 'trash' }));
check('своё: мессенджер и заметки без отдельного права', passes(userWith([], 'role'), 'POST', '/api/chat/messages') && passes(userWith([], 'role'), 'PATCH', '/api/notes/n1'));
check('исключение не перехватывает правило: архивы — вопрос, но /api/files — правило', permRuleFor('POST', '/api/files')?.perm === 'files.upload');

if (failed) {
  console.error(`\nПровалено проверок: ${failed} (пройдено ${passed})`);
  process.exit(1);
}
console.log(`✓ Шлюз прав: ${passed} проверок, маршрутов записи в переписи: ${routes.length}`);
