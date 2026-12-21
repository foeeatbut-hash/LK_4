/**
 * Исправления области SEC на настоящем сервере (server.ts, одноразовая SQLite,
 * порт 3200–3219): запись закрыта по умолчанию, новые правила шлюза, права от
 * должности в userCan (S1, U2), короткая карточка сотрудника (S15), чужая
 * подпись (S16), «Управление проектами» администратора (S8), запрос доступа
 * (S26), тестовые профили при выключенном режиме (U7), адрес в журнале (S24).
 *
 * Запуск: npx tsx scripts/test-sec-live.ts
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';

const require = createRequire(import.meta.url);
let passed = 0;
let failed = 0;
const check = (label: string, condition: unknown, detail?: unknown) => {
  if (condition) { passed++; console.log(`✓ ${label}`); return; }
  failed++; console.log(`✗ ${label}${detail === undefined ? '' : `: ${JSON.stringify(detail).slice(0, 400)}`}`);
};

/** Свободный порт из диапазона области SEC (3200–3219), чтобы не мешать другим */
async function freePort(): Promise<number> {
  for (let port = 3200; port <= 3219; port++) {
    const ok = await new Promise<boolean>((resolve) => {
      const s = net.createServer();
      s.once('error', () => resolve(false));
      s.listen(port, '127.0.0.1', () => s.close(() => resolve(true)));
    });
    if (ok) return port;
  }
  throw new Error('Порты 3200–3219 заняты');
}

async function main() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'flux-sec-live-'));
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['--import', 'tsx', 'server.ts'], {
    env: { ...process.env, LKIN_DATA_DIR: directory, HOME: directory, PORT: String(port), LKIN_PORT: String(port), DATABASE_URL: '', FLUX_LISTEN_HOST: '127.0.0.1', FLUX_API_ONLY: '1', LKIN_TEST_PROFILES: '0' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', (d) => { if (output.length < 200000) output += d; });
  child.stderr.on('data', (d) => { if (output.length < 200000) output += d; });
  try {
    const deadline = Date.now() + 120000;
    for (;;) {
      if (child.exitCode !== null) throw new Error(`Сервер завершился (${child.exitCode}): ${output.slice(-1500)}`);
      try { const r = await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) break; } catch { /* ещё поднимается */ }
      if (Date.now() > deadline) throw new Error(`Сервер не поднялся: ${output.slice(-1500)}`);
      await new Promise((r) => setTimeout(r, 200));
    }
    const dbPath = path.join(directory, 'database.sqlite');
    const Database = require('better-sqlite3');
    const db = new Database(dbPath);
    const password = 'disposable-live-password';
    const hash = (plain: string) => { const salt = crypto.randomBytes(16); return `scrypt$${salt.toString('hex')}$${crypto.scryptSync(plain, salt, 64).toString('hex')}`; };
    const user = (id: string, role: string, permissions = '{}', extra: Record<string, string> = {}) =>
      db.prepare(`INSERT INTO "User" (id, symbol, name, password, role, permissions${Object.keys(extra).map(k => `, ${k}`).join('')}) VALUES (?, ?, ?, ?, ?, ?${Object.keys(extra).map(() => ', ?').join('')})`)
        .run(id, id, id, hash(password), role, permissions, ...Object.values(extra));
    const off = (...f: string[]) => JSON.stringify(Object.fromEntries(f.map(x => [x, { enabled: false, until: null }])));
    // Должность, которая даёт журнал и правку оборудования: так проверяется S1 (права от должности)
    db.prepare('INSERT INTO "Role" (id, code, name, permissions, updatedAt) VALUES (?, ?, ?, ?, ?)').run('r-sec', 'SEC_LEAD', 'Ведущий', JSON.stringify({ 'log.view': { enabled: true, until: null }, 'equipment.manage': { enabled: true, until: null }, 'files.delete': { enabled: true, until: null } }), new Date().toISOString());
    user('sec-eng', 'ENGINEER_VENT', off('equipment.manage', 'files.upload', 'files.delete', 'log.view'), { email: 'eng@example.invalid', birthDate: '1990-03-07T00:00:00.000Z' });
    user('sec-lead', 'SEC_LEAD', '{}', { positionCode: 'SEC_LEAD' });
    user('sec-admin', 'ADMIN', JSON.stringify({ 'admin.users.manage': { enabled: true, until: null } }));
    user('sec-admin-plain', 'ADMIN', '{}');
    user('sec-admin-noproj', 'ADMIN', JSON.stringify({ 'admin.projects.manage': { enabled: false, until: null } }));
    user('test.engineer', 'ENGINEER_VENT');
    db.prepare('INSERT INTO "Project" (id, name) VALUES (?, ?)').run('sec-p', 'Проект SEC');
    db.close();

    const post = (url: string, body: any) => fetch(`${base}${url}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const login = async (symbol: string) => { const r = await post('/api/login', { symbol, password }); return { status: r.status, body: await r.json().catch(() => ({})) as any }; };
    const token = async (symbol: string) => { const r = await login(symbol); assert.equal(r.status, 200, `вход ${symbol}: ${JSON.stringify(r.body)}`); return r.body.token as string; };
    const call = async (t: string, method: string, url: string, body?: any) => {
      const r = await fetch(`${base}${url}`, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t}` }, body: body === undefined ? undefined : JSON.stringify(body) });
      return { status: r.status, body: await r.json().catch(() => ({})) as any };
    };
    const [eng, lead, admin, adminPlain, adminNoProj] = [await token('sec-eng'), await token('sec-lead'), await token('sec-admin'), await token('sec-admin-plain'), await token('sec-admin-noproj')];

    // ── Шлюз: запись закрыта по умолчанию ──
    const unknown = await call(eng, 'POST', '/api/sec-test/not-in-table', {});
    check('неизвестная запись у сотрудника — 403 «нет в таблице прав»', unknown.status === 403 && unknown.body.code === 'ROUTE_NOT_IN_PERM_TABLE', unknown);
    check('то же у администратора проходит шлюз (дальше 404)', (await call(admin, 'POST', '/api/sec-test/not-in-table', {})).status === 404);
    check('в журнале запуска видно, какой маршрут закрыт', /запись закрыта по умолчанию: POST \/api\/sec-test\/not-in-table/.test(output));
    check('чтение по неизвестному адресу шлюз не закрывает', (await call(eng, 'GET', '/api/sec-test/not-in-table')).status !== 403);
    check('своё (заметки) без отдельного права проходит', (await call(eng, 'POST', '/api/notes', { title: 'x', content: 'y' })).status !== 403);

    // ── Новые правила: без права — 403, с правом от должности — проходит ──
    const delSys = await call(eng, 'DELETE', '/api/systems/no-such-system');
    check('E1: удалить установку без права — 403', delSys.status === 403 && delSys.body.feature === 'equipment.manage', delSys);
    check('E1: с правом от должности шлюз пропускает', (await call(lead, 'DELETE', '/api/systems/no-such-system')).status !== 403);
    check('E-new2: общий список категорий без права — 403', (await call(eng, 'POST', '/api/equipment/categories', { categories: [] })).status === 403);
    const trash = await call(eng, 'DELETE', '/api/projects/null/trash');
    check('R2S-1: «Очистить корзину» без права удаления — 403', trash.status === 403 && trash.body.feature === 'files.delete', trash);
    check('R2S-5: «Положить на стол» без права загрузки — 403', (await call(eng, 'POST', '/api/desktop/move', { projectId: 'sec-p', id: 'x', to: 'y' })).status === 403);
    check('переименование файла старым путём без права загрузки — 403', (await call(eng, 'PATCH', '/api/files/nope', { name: 'a' })).status === 403);

    // ── S1, U2: журнал по праву от должности ──
    check('U2: журнал изменений без права — 403', (await call(eng, 'GET', '/api/logs')).status === 403);
    check('U2+S1: журнал изменений с log.view от должности — 200', (await call(lead, 'GET', '/api/logs')).status === 200);
    check('S1: журнал действий (userCan) с log.view от должности — 200 (раньше 403)', (await call(lead, 'GET', '/api/logs/actions')).status === 200);
    check('S1: журнал действий без права — 403', (await call(eng, 'GET', '/api/logs/actions')).status === 403);

    // ── S24: адрес перехода в журнале ──
    const written = await call(eng, 'POST', '/api/logs', { description: 'проверка', targetRoute: 'javascript:alert(1)' });
    check('S24: чужая схема в адресе журнала не сохраняется', written.status === 200 && written.body.log?.targetRoute === '', written);

    // ── S15: список сотрудников ──
    const listEng = await call(eng, 'GET', '/api/users');
    const other = (listEng.body as any[]).find(u => u.id === 'sec-lead');
    const self = (listEng.body as any[]).find(u => u.id === 'sec-eng');
    check('S15: сотрудник не видит чужих прав, почты, срока и даты рождения', other && !('permissions' in other) && !('rolePermissions' in other) && !('email' in other) && !('validUntil' in other) && !('birthDate' in other), other);
    check('S15: себя сотрудник видит полностью', self && 'permissions' in self && self.email === 'eng@example.invalid', self);
    const listAdmin = await call(admin, 'GET', '/api/users');
    check('S15: администратор с «Управлением сотрудниками» видит полные карточки', (listAdmin.body as any[]).find(u => u.id === 'sec-eng')?.email === 'eng@example.invalid');
    check('S15: администратор без этого права — короткие', !('email' in ((await call(adminPlain, 'GET', '/api/users')).body as any[]).find(u => u.id === 'sec-eng')));

    // ── S16: чужая подпись ──
    check('S16: администратор без «Управления сотрудниками» чужую подпись не видит', (await call(adminPlain, 'GET', '/api/users/sec-eng/signature')).status === 403);
    check('S16: с правом — видит (подписи нет — не 403)', (await call(admin, 'GET', '/api/users/sec-eng/signature')).status !== 403);

    // ── S8: «Управление проектами» у администратора ──
    const noProj = await call(adminNoProj, 'POST', '/api/projects', { name: 'Проект без права' });
    check('S8: администратор со снятой галочкой проект не создаёт', noProj.status === 403, noProj);
    const yesProj = await call(adminPlain, 'POST', '/api/projects', { name: 'Проект администратора' });
    check('S8: администратор без записи (как раньше) создаёт', yesProj.status === 200 || yesProj.status === 201, yesProj);

    // ── S26: запрос доступа ──
    check('S26: запрос доступа к несуществующему проекту — 404', (await call(eng, 'POST', '/api/projects/no-such-project/access-request', {})).status === 404);
    check('S26: первый запрос к проекту проходит', (await call(eng, 'POST', '/api/projects/sec-p/access-request', {})).status === 200);
    check('S26: повтор сразу — 429', (await call(eng, 'POST', '/api/projects/sec-p/access-request', {})).status === 429);

    // ── U3: технические вложения обращения — только с правом «Технические вложения» ──
    {
      await call(eng, 'GET', '/api/feedback/reports/00000000-0000-4000-8000-000000000000'); // создаёт таблицы обращений
      const fdb = new Database(dbPath);
      const now = new Date().toISOString();
      const [rep, upl, att, chunk] = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222', '33333333-3333-4333-8333-333333333333', '44444444-4444-4444-8444-444444444444'];
      fdb.prepare('INSERT INTO "FeedbackUpload" (id, ownerId, clientRequestId, originalName, sha256, expiresAt, status) VALUES (?, ?, ?, ?, ?, ?, ?)').run(upl, 'sec-eng', crypto.randomUUID(), 'diag.zip', 'x'.repeat(64), new Date(Date.now() + 86400000).toISOString(), 'COMPLETE');
      fdb.prepare('INSERT INTO "FeedbackUploadChunk" (id, uploadId, "index", sha256, bytes) VALUES (?, ?, ?, ?, ?)').run(chunk, upl, 0, 'x'.repeat(64), Buffer.from('server-log'));
      fdb.prepare('INSERT INTO "FeedbackReport" (id, number, authorId, authorDisplayNameSnapshot, clientRequestId, submitHash, title, description, incidentAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(rep, 1, 'sec-eng', 'sec-eng', crypto.randomUUID(), 'h', 'Сбой', 'Описание', now);
      fdb.prepare('INSERT INTO "FeedbackAttachment" (id, reportId, uploadId, displayName, sha256, kind) VALUES (?, ?, ?, ?, ?, ?)').run(att, rep, upl, 'diag.zip', 'x'.repeat(64), 'DIAGNOSTICS');
      fdb.close();
      const card = await call(eng, 'GET', `/api/feedback/reports/${rep}`);
      const listed = JSON.stringify(card.body).includes(att);
      check('U3: автор без права не видит техническое вложение в карточке', card.status === 200 && !listed, card);
      const download = await fetch(`${base}/api/feedback/attachments/${att}`, { headers: { Authorization: `Bearer ${eng}` } });
      check('U3: и не скачивает его', download.status === 404, download.status);
      const adminDownload = await fetch(`${base}/api/feedback/attachments/${att}`, { headers: { Authorization: `Bearer ${admin}` } });
      check('U3: администратор (все рабочие права) — скачивает', adminDownload.status !== 404 && adminDownload.status !== 403, adminDownload.status);
    }

    // ── U7: тестовый профиль при выключенном режиме ──
    check('U7: тестовым профилем при выключенном режиме не войти', (await login('test.engineer')).status === 401);
  } finally {
    child.kill();
    fs.rmSync(directory, { recursive: true, force: true });
  }
  if (failed) { console.log(`\nsec-live: провалено ${failed}, пройдено ${passed}`); process.exit(1); }
  console.log(`sec-live: ${passed} проверок прошли`);
}
main().catch((e) => { console.error(e); process.exit(1); });
