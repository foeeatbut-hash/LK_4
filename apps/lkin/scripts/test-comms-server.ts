/**
 * Почта, Переводчик, Календарь на настоящем сервере (server.ts, одноразовая база SQLite).
 *
 * Что доказывается (по находкам проверки LK_3):
 * - U4: в проекте с 2000+ старых событий новая встреча приходит в календарь;
 * - U5: проектное событие закрытого проекта не меняет и не удаляет посторонний,
 *   гость встречи — переносит, но не удаляет; смена личное↔проектное — 400;
 * - U6: ссылка «Подключиться» с javascript:/file: не сохраняется;
 * - C17: чужой термин и запись памяти правит и удаляет автор или обладатель
 *   права «Справочники и шаблоны»; замок снимает только он; термин закрытого
 *   проекта — «не найден»; связи документов закрытого проекта не отдаются;
 * - C2: язык памяти — только ru/en/zh; TMX отдаётся вложением в песочнице;
 * - C1: «картинка» подписи с HTML не принимается; раздача /mail_sig — в песочнице;
 * - C8/C9/C10/R2C-2: письмо уходит на поддельный SMTP: «ответ на» чужое
 *   письмо не учитывается, вложения — только по номерам и из своего ящика,
 *   пути файлов не принимаются и не отдаются, пересылка несёт текст и
 *   вложения, логотип подписи общего ящика уходит картинкой по cid;
 * - C4: «Вложение → в Проводник» не кладёт в чужую личную папку и в архивный проект;
 * - C25: упоминания не раскрывают теги закрытого проекта.
 *
 * Запуск: npx tsx scripts/test-comms-server.ts   (свой сервер на порту 3241, SMTP — 3242)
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
const PORT = Number(process.env.COMMS_TEST_PORT || 3241);
const SMTP_PORT = Number(process.env.COMMS_SMTP_PORT || 3242);
let passed = 0;
const check = (label: string, condition: unknown, detail?: unknown) => {
  assert.ok(condition, `${label}${detail === undefined ? '' : `: ${JSON.stringify(detail).slice(0, 600)}`}`);
  passed++;
  console.log(`✓ ${label}`);
};

/** Поддельный SMTP: запоминает каждое письмо целиком. */
function fakeSmtp(port: number): Promise<{ mails: string[]; close: () => void }> {
  const mails: string[] = [];
  const server = net.createServer((sock) => {
    let buf = ''; let inData = false;
    sock.write('220 fake ESMTP\r\n');
    sock.on('data', (chunk) => {
      buf += chunk.toString('utf-8');
      for (;;) {
        if (inData) {
          const end = buf.indexOf('\r\n.\r\n');
          if (end < 0) return;
          mails.push(buf.slice(0, end)); buf = buf.slice(end + 5); inData = false;
          sock.write('250 queued\r\n'); continue;
        }
        const nl = buf.indexOf('\r\n');
        if (nl < 0) return;
        const line = buf.slice(0, nl); buf = buf.slice(nl + 2);
        const up = line.toUpperCase();
        if (up.startsWith('EHLO') || up.startsWith('HELO')) sock.write('250-fake\r\n250 AUTH PLAIN LOGIN\r\n');
        else if (up.startsWith('AUTH')) sock.write('235 ok\r\n');
        else if (up.startsWith('DATA')) { inData = true; sock.write('354 go\r\n'); }
        else if (up.startsWith('QUIT')) { sock.write('221 bye\r\n'); sock.end(); }
        else sock.write('250 ok\r\n');
      }
    });
    sock.on('error', () => {});
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve({ mails, close: () => server.close() }));
  });
}

async function main() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'flux-comms-'));
  const smtp = await fakeSmtp(SMTP_PORT);
  const base = `http://127.0.0.1:${PORT}`;
  const child = spawn(process.execPath, ['--import', 'tsx', 'server.ts'], {
    env: {
      ...process.env, LKIN_DATA_DIR: directory, PORT: String(PORT), DATABASE_URL: '', FLUX_LISTEN_HOST: '127.0.0.1',
      FLUX_API_ONLY: '1', LKIN_MAIL_ALLOW_HOSTS: '127.0.0.1',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', (d) => { if (output.length < 200000) output += d; });
  child.stderr.on('data', (d) => { if (output.length < 200000) output += d; });
  try {
    const deadline = Date.now() + 120000;
    for (;;) {
      if (child.exitCode !== null) throw new Error(`Сервер завершился (${child.exitCode}): ${output.slice(-2000)}`);
      try { const r = await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) break; } catch { /* поднимается */ }
      if (Date.now() > deadline) throw new Error(`Сервер не поднялся: ${output.slice(-2000)}`);
      await new Promise((r) => setTimeout(r, 200));
    }
    const dbFile = path.join(directory, 'database.sqlite');
    const Database = require('better-sqlite3');
    const db = new Database(dbFile);
    const password = 'disposable-comms-password';
    const hash = (() => { const salt = crypto.randomBytes(16); return `scrypt$${salt.toString('hex')}$${crypto.scryptSync(password, salt, 64).toString('hex')}`; })();
    const user = (id: string, perms: Record<string, unknown> = {}) =>
      db.prepare('INSERT INTO "User" (id, symbol, name, password, role, permissions) VALUES (?, ?, ?, ?, ?, ?)').run(id, id, id, hash, 'ENGINEER_VENT', JSON.stringify(perms));
    // Должность без прав: права здесь только личные, чтобы проверка «по праву»
    // не зависела от того, что засеяно должности по умолчанию
    db.prepare(`UPDATE "Role" SET permissions = '{}' WHERE code = 'ENGINEER_VENT'`).run();
    user('c-a', { 'mail.shared.manage': { enabled: true } });
    user('c-b');
    user('c-mgr', { 'dictionaries.manage': { enabled: true } });
    db.prepare('INSERT INTO "Project" (id, name) VALUES (?, ?)').run('c-open', 'Открытый');
    db.prepare('INSERT INTO "Project" (id, name) VALUES (?, ?)').run('c-closed', 'Закрытый объект');
    db.prepare('INSERT INTO "Project" (id, name, status) VALUES (?, ?, ?)').run('c-arch', 'Архивный', 'ARCHIVED');
    for (const id of ['c-a', 'c-mgr']) db.prepare('INSERT INTO "ProjectMember" (id, projectId, userId) VALUES (?, ?, ?)').run(`m-${id}`, 'c-closed', id);

    const login = async (symbol: string) => {
      const r = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ symbol, password }) });
      assert.equal(r.status, 200, `вход ${symbol}`);
      return (await r.json() as any).token as string;
    };
    const [A, B, MGR] = [await login('c-a'), await login('c-b'), await login('c-mgr')];
    const call = async (token: string, method: string, url: string, body?: any) => {
      const r = await fetch(`${base}${url}`, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: body === undefined ? undefined : JSON.stringify(body) });
      const text = await r.text();
      let json: any = {};
      try { json = JSON.parse(text); } catch { json = { text }; }
      return { status: r.status, body: json, headers: r.headers };
    };

    // ── Календарь ─────────────────────────────────────────────────────────
    const made = await call(A, 'POST', '/api/calendar/events', { projectId: 'c-open', title: 'Проба формата', startsAt: Date.now(), endsAt: Date.now() + 3600000 });
    check('событие заводится', made.status === 200, made);
    const raw = db.prepare('SELECT startsAt FROM "CalEvent" WHERE id = ?').get(made.body.item.id) as any;
    const asDb = (ms: number) => (typeof raw.startsAt === 'number' ? ms : new Date(ms).toISOString());
    const old = Date.UTC(2020, 0, 1);
    const ins = db.prepare('INSERT INTO "CalEvent" (id, projectId, title, startsAt, endsAt, createdBy, visibility, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
    db.transaction(() => { for (let i = 0; i < 2005; i++) ins.run(`old-${i}`, 'c-open', `Старая ${i}`, asDb(old + i * 60000), asDb(old + i * 60000 + 1800000), 'c-a', 'project', asDb(old), asDb(old)); })();
    const fresh = await call(A, 'POST', '/api/calendar/events', { projectId: 'c-open', title: 'Сегодняшняя планёрка', startsAt: Date.now() + 86400000, endsAt: Date.now() + 86400000 + 1800000 });
    const list = await call(A, 'GET', `/api/calendar/events?projectId=c-open&from=${Date.now() - 30 * 86400000}&to=${Date.now() + 90 * 86400000}`);
    check('U4: при 2005 старых событиях новая встреча приходит в календарь', list.status === 200 && list.body.items.some((e: any) => e.id === fresh.body.item.id), list.body.items?.length);
    check('U4: давно закончившиеся одиночные события в окно не попадают', !list.body.items.some((e: any) => String(e.id).startsWith('old-')));

    const closedEv = await call(A, 'POST', '/api/calendar/events', { projectId: 'c-closed', title: 'Закрытая встреча', startsAt: Date.now() + 3600000, endsAt: Date.now() + 7200000 });
    check('участник заводит событие закрытого проекта', closedEv.status === 200, closedEv);
    const evId = closedEv.body.item.id;
    const outsiderPut = await call(B, 'PUT', `/api/calendar/events/${evId}`, { title: 'Переписал посторонний' });
    check('U5: посторонний не меняет событие закрытого проекта', outsiderPut.status === 404, outsiderPut);
    const outsiderDel = await call(B, 'DELETE', `/api/calendar/events/${evId}`);
    check('U5: посторонний не удаляет событие закрытого проекта', outsiderDel.status === 404 && !!db.prepare('SELECT id FROM "CalEvent" WHERE id = ?').get(evId), outsiderDel);
    const mgrPut = await call(MGR, 'PUT', `/api/calendar/events/${evId}`, { title: 'Перенесли' });
    check('U5: участник проекта (не автор) переносит встречу', mgrPut.status === 200 && mgrPut.body.item.title === 'Перенесли', mgrPut);
    await call(A, 'PUT', `/api/calendar/events/${evId}`, { guests: ['c-b'] });
    const guestPut = await call(B, 'PUT', `/api/calendar/events/${evId}`, { place: 'Переговорная 2' });
    check('U5: гость встречи переносит её', guestPut.status === 200, guestPut);
    const guestDel = await call(B, 'DELETE', `/api/calendar/events/${evId}`);
    check('U5: гость не удаляет встречу для всех', guestDel.status === 404, guestDel);
    const flip = await call(A, 'PUT', `/api/calendar/events/${evId}`, { visibility: 'private' });
    check('U5: смена «проектное → личное» — внятный отказ, а не молчание', flip.status === 400, flip);

    const js = await call(A, 'POST', '/api/calendar/events', { projectId: 'c-open', title: 'Ссылка', joinUrl: 'javascript:alert(1)' });
    check('U6: javascript: в ссылке «Подключиться» не сохраняется', js.status === 400, js);
    const https = await call(A, 'POST', '/api/calendar/events', { projectId: 'c-open', title: 'Ссылка', joinUrl: 'https://telemost.yandex.ru/j/1' });
    check('U6: https сохраняется', https.status === 200 && https.body.item.joinUrl === 'https://telemost.yandex.ru/j/1', https);
    const fileUrl = await call(A, 'PUT', `/api/calendar/events/${https.body.item.id}`, { joinUrl: 'file:///C:/Windows/notepad.exe' });
    check('U6: правка на file: — отказ', fileUrl.status === 400, fileUrl);

    // ── Переводчик ────────────────────────────────────────────────────────
    const term = await call(A, 'POST', '/api/translate/terms', { projectId: 'c-open', ru: 'Клапан', en: 'Damper' });
    check('сотрудник заводит термин', term.status === 200, term);
    const tid = term.body.item.id;
    const foreignEdit = await call(B, 'POST', '/api/translate/terms', { id: tid, projectId: 'c-open', ru: 'Клапан', en: 'Valve' });
    check('C17: чужой термин не правит посторонний', foreignEdit.status === 403, foreignEdit);
    check('C17: чужой термин не удаляет посторонний', (await call(B, 'DELETE', `/api/translate/terms/${tid}`)).status === 403 && !!db.prepare('SELECT id FROM "TermEntry" WHERE id = ?').get(tid));
    const mgrEdit = await call(MGR, 'POST', '/api/translate/terms', { id: tid, projectId: 'c-open', ru: 'Клапан', en: 'Valve' });
    check('C17: по праву «Справочники и шаблоны» термин правится, автор остаётся прежним', mgrEdit.status === 200 && mgrEdit.body.item.authorId === 'c-a', mgrEdit);
    const locked = await call(A, 'POST', '/api/translate/terms', { projectId: 'c-open', ru: 'Приточная установка', en: 'AHU', locked: true });
    const unlockSelf = await call(A, 'POST', '/api/translate/terms', { id: locked.body.item.id, projectId: 'c-open', ru: 'Приточная установка', en: 'Supply unit', locked: false });
    check('C17: замок без права не снимает даже автор', unlockSelf.status === 403, unlockSelf);
    const unlockMgr = await call(MGR, 'POST', '/api/translate/terms', { id: locked.body.item.id, projectId: 'c-open', ru: 'Приточная установка', en: 'Supply unit', locked: false });
    check('C17: замок снимает обладатель права', unlockMgr.status === 200 && unlockMgr.body.item.locked === false, unlockMgr);
    const closedTerm = await call(A, 'POST', '/api/translate/terms', { projectId: 'c-closed', ru: 'Секретный узел', en: 'Unit' });
    const peek = await call(B, 'POST', '/api/translate/terms', { id: closedTerm.body.item.id, ru: 'x', en: 'y' });
    check('C17: термин закрытого проекта для постороннего «не найден»', peek.status === 404 || peek.status === 403, peek);

    const evilLang = 'ru"/><h:script xmlns:h="http://www.w3.org/1999/xhtml">alert(1)</h:script><tuv xml:lang="ru';
    const mem = await call(A, 'POST', '/api/translate/memory', { shared: true, units: [{ src: 'Вентилятор', dst: 'Fan', from: evilLang, to: 'en' }, { src: 'Воздуховод', dst: 'Duct', from: 'ru', to: 'en' }] });
    check('C2: пара с поддельным языком не пишется, обычная — пишется', mem.status === 200 && mem.body.added === 1 && mem.body.rejected === 1, mem.body);
    check('C2: в базе нет языка-строки со скриптом', !db.prepare(`SELECT id FROM "TmUnit" WHERE fromLang LIKE '%script%'`).get());
    const badTmx = await call(A, 'GET', `/api/translate/tmx?projectId=c-open&from=${encodeURIComponent(evilLang)}&to=en`);
    check('C2: выгрузка с неизвестным языком — 400', badTmx.status === 400, badTmx.status);
    const tmx = await call(A, 'GET', '/api/translate/tmx?projectId=c-open&from=ru&to=en');
    check('C2: TMX отдаётся вложением, без угадывания типа и в песочнице',
      tmx.status === 200 && /attachment/.test(tmx.headers.get('content-disposition') || '') && tmx.headers.get('x-content-type-options') === 'nosniff' && /sandbox/.test(tmx.headers.get('content-security-policy') || ''),
      Object.fromEntries(tmx.headers.entries()));
    const unit = db.prepare(`SELECT id FROM "TmUnit" WHERE src = 'Воздуховод'`).get() as any;
    // V2: тот же сегмент, присланный посторонним, не переписывает чужой перевод и не забирает авторство
    const over = await call(B, 'POST', '/api/translate/memory', { shared: true, units: [{ src: 'Воздуховод', dst: 'Hacked', from: 'ru', to: 'en' }] });
    const kept = db.prepare('SELECT dst, authorId FROM "TmUnit" WHERE id = ?').get(unit.id) as any;
    check('C17: чужую запись памяти посторонний не переписывает повторной записью сегмента', over.status === 200 && over.body.updated === 0 && over.body.kept === 1 && kept.dst === 'Duct' && kept.authorId !== 'c-b', { body: over.body, kept });
    check('C17: чужую запись памяти посторонний не удаляет', (await call(B, 'DELETE', `/api/translate/memory/${unit.id}`)).status === 403 && !!db.prepare('SELECT id FROM "TmUnit" WHERE id = ?').get(unit.id));
    check('C17: автор удаляет свою запись памяти', (await call(A, 'DELETE', `/api/translate/memory/${unit.id}`)).status === 200 && !db.prepare('SELECT id FROM "TmUnit" WHERE id = ?').get(unit.id));
    db.prepare('INSERT INTO "TransLink" (id, projectId, sourceDocId, targetDocId, mode, fingerprint, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run('l-1', 'c-closed', 'doc-secret', 'doc-en', 'file', '', asDb(Date.now()), asDb(Date.now()));
    const linksB = await call(B, 'GET', '/api/translate/links?sourceDocId=doc-secret');
    const linksA = await call(A, 'GET', '/api/translate/links?sourceDocId=doc-secret');
    check('C17: связь документов закрытого проекта посторонний не получает, участник — получает', linksB.status === 200 && linksB.body.items.length === 0 && linksA.body.items.length === 1, { b: linksB.body, a: linksA.body });

    // ── Почта ─────────────────────────────────────────────────────────────
    const shtml = await call(A, 'POST', '/api/mail/signatures/image', { fileName: 'x.shtml', mimeType: 'image/png', data: Buffer.from('<html><script>alert(document.cookie)</script></html>').toString('base64') });
    check('C1: «картинка» с HTML внутри не принимается, даже если браузер назвал её PNG', shtml.status === 400, shtml);
    const pngBytes = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');
    const logo = await call(A, 'POST', '/api/mail/signatures/image', { fileName: 'logo.shtml', mimeType: 'text/html', data: pngBytes.toString('base64') });
    check('C1: настоящий PNG принимается под своим именем <id>.png', logo.status === 200 && new RegExp(`/mail_sig/${logo.body.image.id}/${logo.body.image.id}\\.png$`).test(logo.body.image.url), logo.body);
    const sigFile = await fetch(`${base}${logo.body.image.url}`, { headers: { Authorization: `Bearer ${A}` } });
    check('C1: картинка подписи отдаётся с nosniff и в песочнице', sigFile.status === 200 && sigFile.headers.get('x-content-type-options') === 'nosniff' && /sandbox/.test(sigFile.headers.get('content-security-policy') || ''), Object.fromEntries(sigFile.headers.entries()));

    const mkAccount = async (token: string, email: string, scope = 'PERSONAL') => {
      const r = await call(token, 'POST', '/api/mail/accounts', { email, password: 'x', imapHost: '127.0.0.1', imapPort: 993, smtpHost: '127.0.0.1', smtpPort: 587, smtpSecure: false, scope });
      assert.equal(r.status, 200, `ящик ${email}: ${JSON.stringify(r.body)}`);
      // Порт поддельного SMTP — прямо в базе: форма разрешает только 25/465/587
      db.prepare('UPDATE "MailAccount" SET smtpPort = ?, active = 0 WHERE id = ?').run(SMTP_PORT, r.body.account.id);
      return r.body.account.id as string;
    };
    const accA = await mkAccount(A, 'a@example.ru');
    const accB = await mkAccount(B, 'b@example.ru');
    const accShared = await mkAccount(A, 'office@example.ru', 'SHARED');
    const folder = (acc: string) => { const id = `f-${acc}`; db.prepare('INSERT INTO "MailFolder" (id, accountId, path, name, kind) VALUES (?, ?, ?, ?, ?)').run(id, acc, 'INBOX', 'Входящие', 'INBOX'); return id; };
    const fA = folder(accA); const fB = folder(accB);
    let uid = 0;
    const msg = (id: string, acc: string, fid: string, subject: string, body: string) => db.prepare(
      'INSERT INTO "MailMessage" (id, accountId, folderId, uid, messageId, fromName, fromAddr, toAddrs, subject, sentAt, bodyText, bodyHtml, bodyAt, threadKey, hasFiles) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ).run(id, acc, fid, ++uid, `<${id}@mail.example>`, 'Поставщик', 'supplier@example.com', 'a@example.ru', subject, asDb(Date.now()), body, '', asDb(Date.now()), `t-${id}`, 1);
    msg('m-a', accA, fA, 'Смета на ОВ', 'Добрый день!\n<img src=x onerror=alert(1)>\nСмету прикладываем. Тег 20-PT-777.');
    msg('m-b', accB, fB, 'Личное письмо коллеги', 'Секретная переписка');
    const attDir = path.join(directory, 'mail_files', accA, 'm-a');
    fs.mkdirSync(attDir, { recursive: true });
    const attPath = path.join(attDir, 'att-a_смета.pdf');
    fs.writeFileSync(attPath, '%PDF-1.4 смета');
    db.prepare('INSERT INTO "MailAttachment" (id, messageId, partId, fileName, filePath, size, mimeType, contentId, inline) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run('att-a', 'm-a', '2', 'смета.pdf', attPath, 18, 'application/pdf', '', 0);
    const attBPath = path.join(directory, 'mail_files', accB, 'm-b', 'att-b_личное.txt');
    fs.mkdirSync(path.dirname(attBPath), { recursive: true });
    fs.writeFileSync(attBPath, 'чужое вложение');
    db.prepare('INSERT INTO "MailAttachment" (id, messageId, partId, fileName, filePath, size, mimeType, contentId, inline) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run('att-b', 'm-b', '2', 'личное.txt', attBPath, 14, 'text/plain', '', 0);

    const thread = await call(A, 'GET', `/api/mail/thread?accountId=${accA}&threadKey=t-m-a`);
    check('C10: в переписке нет путей к файлам на сервере', thread.status === 200 && thread.body.attachments.length === 1 && !('filePath' in thread.body.attachments[0]) && !JSON.stringify(thread.body).includes(directory), thread.body.attachments);
    const download = await fetch(`${base}/api/mail/attachments/att-a`, { headers: { Authorization: `Bearer ${A}` } });
    check('вложение письма отдаётся с nosniff и в песочнице', download.status === 200 && download.headers.get('x-content-type-options') === 'nosniff' && /sandbox/.test(download.headers.get('content-security-policy') || ''));

    const fwd = await call(A, 'GET', `/api/mail/compose/prepare?accountId=${accA}&mode=FORWARD&messageId=m-a`);
    check('R2C-2: пересылка несёт текст исходного письма, чужие теги — текстом', fwd.status === 200 && fwd.body.draft.quote.includes('Смету прикладываем') && !fwd.body.draft.quote.includes('<img') && fwd.body.draft.quote.includes('&lt;img'), fwd.body.draft?.quote);
    check('R2C-2: пересылка несёт вложения — номер и имя, без пути', fwd.body.draft.attachments.length === 1 && fwd.body.draft.attachments[0].id === 'att-a' && !('filePath' in fwd.body.draft.attachments[0]), fwd.body.draft.attachments);
    const reply = await call(A, 'GET', `/api/mail/compose/prepare?accountId=${accA}&mode=REPLY&messageId=m-a`);
    check('R2C-2: в ответе есть цитата текста, вложений нет', reply.body.draft.quote.includes('Смету прикладываем') && reply.body.draft.attachments.length === 0);

    const sendFwd = await call(A, 'POST', '/api/mail/send', { accountId: accA, to: 'client@example.com', subject: 'Fwd: Смета', html: `<p>Пересылаю</p>${fwd.body.draft.quote}`, inReplyToId: 'm-a', attachmentIds: ['att-a'] });
    check('R2C-2: пересланное письмо ушло', sendFwd.status === 200 && sendFwd.body.ok, sendFwd);
    const sentFwd = smtp.mails[smtp.mails.length - 1] || '';
    check('R2C-2: в письме есть вложение исходного письма (его содержимое)', sentFwd.includes(Buffer.from('%PDF-1.4 смета').toString('base64')) && sentFwd.includes('In-Reply-To: <m-a@mail.example>'), sentFwd.slice(-1500));
    check('свой ответ помечает письмо отвеченным', (db.prepare('SELECT answered FROM "MailMessage" WHERE id = ?').get('m-a') as any).answered === 1);

    const before = smtp.mails.length;
    const foreignReply = await call(A, 'POST', '/api/mail/send', { accountId: accA, to: 'client@example.com', subject: 'Re', html: '<p>x</p>', inReplyToId: 'm-b' });
    const sentForeign = smtp.mails[smtp.mails.length - 1] || '';
    check('C8: «ответ на» письмо чужого ящика не учитывается: письмо уходит как новое', foreignReply.status === 200 && smtp.mails.length === before + 1 && !sentForeign.includes('m-b@mail.example'), sentForeign.slice(0, 800));
    check('C8: чужое письмо не помечено отвеченным', (db.prepare('SELECT answered FROM "MailMessage" WHERE id = ?').get('m-b') as any).answered === 0);
    const foreignAtt = await call(A, 'POST', '/api/mail/send', { accountId: accA, to: 'client@example.com', subject: 'x', html: '<p>x</p>', attachmentIds: ['att-b'] });
    check('C10: вложение из чужого ящика к письму не прикладывается', foreignAtt.status === 404 && smtp.mails.length === before + 1, foreignAtt);
    const byPath = await call(A, 'POST', '/api/mail/send', { accountId: accA, to: 'client@example.com', subject: 'По пути', html: '<p>x</p>', files: [{ fileName: 'личное.txt', filePath: attBPath }] });
    const sentByPath = smtp.mails[smtp.mails.length - 1] || '';
    check('C10: путь к файлу от браузера больше не принимается', byPath.status === 200 && !sentByPath.includes(Buffer.from('чужое вложение').toString('base64')) && !/личное/.test(sentByPath), sentByPath.slice(0, 800));

    const sigHtml = `<p>Привет</p><p><img src="${logo.body.image.url}" width="180"></p>`;
    const fromShared = await call(A, 'POST', '/api/mail/send', { accountId: accShared, to: 'client@example.com', subject: 'С общей почты', html: sigHtml });
    const sentShared = smtp.mails[smtp.mails.length - 1] || '';
    check('C9: из общего ящика логотип подписи уходит картинкой по cid', fromShared.status === 200 && /src="cid:/.test(sentShared.replace(/=\r\n/g, '').replace(/=3D/g, '=')) && !sentShared.includes('/mail_sig/'), sentShared.slice(0, 1200));

    // ── Вложение → в Проводник (C4) ──
    db.prepare('INSERT INTO "Folder" (id, name, projectId, scope, ownerId) VALUES (?, ?, ?, ?, ?)').run('fold-b-personal', 'Личная Б', 'c-open', 'PERSONAL', 'c-b');
    db.prepare('INSERT INTO "Folder" (id, name, projectId, scope) VALUES (?, ?, ?, ?)').run('fold-arch', 'Архивная', 'c-arch', 'SHARED');
    db.prepare('INSERT INTO "Folder" (id, name, projectId, scope) VALUES (?, ?, ?, ?)').run('fold-ok', 'Сметы', 'c-open', 'SHARED');
    const toForeign = await call(A, 'POST', '/api/mail/attachments/att-a/to-explorer', { folderId: 'fold-b-personal' });
    check('C4: в чужую личную папку вложение не кладётся', toForeign.status === 404 && !db.prepare(`SELECT id FROM "FileNode" WHERE folderId = 'fold-b-personal'`).get(), toForeign);
    const toArch = await call(A, 'POST', '/api/mail/attachments/att-a/to-explorer', { folderId: 'fold-arch' });
    check('C4: в архивный проект вложение не кладётся', toArch.status === 403, toArch);
    const toOk = await call(A, 'POST', '/api/mail/attachments/att-a/to-explorer', { folderId: 'fold-ok' });
    check('C4: в доступную папку — кладётся', toOk.status === 200 && !!toOk.body.file?.id, toOk);

    // ── Упоминания (C25) ──
    db.prepare('INSERT INTO "Tag" (id, identifier, projectId, codeKey) VALUES (?, ?, ?, ?)').run('tag-secret', '20-PT-777', 'c-closed', '20-pt-777');
    msg('m-b2', accB, fB, 'Про 20-PT-777', 'Что с 20-PT-777?');
    const mentB = await call(B, 'GET', '/api/mail/messages/m-b2/mentions');
    check('C25: тег закрытого проекта и его название постороннему не раскрываются', mentB.status === 200 && mentB.body.tags.length === 0 && !JSON.stringify(mentB.body).includes('Закрытый объект'), mentB.body);
    const mentA = await call(A, 'GET', '/api/mail/messages/m-a/mentions');
    check('C25: участнику проекта тег показывается', mentA.status === 200 && mentA.body.tags.some((t: any) => t.identifier === '20-PT-777'), mentA.body);

    db.close();
    console.log(`\nПроверки Почты, Переводчика и Календаря на сервере: ${passed} прошли`);
  } finally {
    child.kill('SIGTERM');
    smtp.close();
    await new Promise((r) => setTimeout(r, 300));
    try { fs.rmSync(directory, { recursive: true, force: true }); } catch { /* занято */ }
  }
}

main().catch((e) => { console.error(e?.message || e); process.exit(1); });
