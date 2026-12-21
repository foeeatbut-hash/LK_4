/**
 * Мессенджер LK_4 — права на сообщения тем и скрытое «только у меня» (M2).
 *
 * Лента «Все темы» не показывает сообщения темы, которая человеку не видна
 * (тема чужого отдела). Тот же запрет обязан держаться во всех соседних
 * маршрутах: поиск сообщений и файлов, «Файлы», «Ссылки», «Закреплённые»,
 * «Теги», ветка, сообщение по ссылке, отрывок и число непрочитанного в
 * списке разговоров, сокет. Упоминание уходит только тем, кто сообщение
 * и так прочтёт: с доступом к проекту группы и с видимой темой.
 * На одноразовой SQLite. Порт 3740 (диапазон M2: 3740–3779).
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { bootstrapLocalDatabase } from '../server/databaseBootstrap.js';
import { setBroadcaster, setPrisma, setNotifier } from '../server/context.js';
import { registerChatRoutes } from '../server/routes/chat.js';
import { setLinkSecret } from '../server/security.js';
import { listTopicMessages, searchGroupMessages } from '../server/chatTopics.js';

const require = createRequire(import.meta.url);
const { PrismaClient } = require('../prisma-clients/client-sqlite');
const { PrismaBetterSqlite3 } = require('@prisma/adapter-better-sqlite3');
const PORT = Number(process.env.M2_TEST_PORT || 3740);

async function main() {
  const dir = mkdtempSync(join(tmpdir(), 'flux-m2-access-'));
  const file = join(dir, 'test.sqlite');
  const db = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: `file:${file}` }) });
  let server: any;
  let passed = 0;
  const check = (name: string, condition: unknown, info?: unknown) => { assert.ok(condition, `${name} ${info === undefined ? '' : JSON.stringify(info)}`); passed++; console.log(`✓ ${name}`); };
  const notes: Array<{ userId: string; title: string; body: string; route: string }> = [];
  const socket: Array<{ room: string; event: string; payload: any }> = [];
  try {
    await bootstrapLocalDatabase(file, db, readFileSync('prisma/schema.prisma', 'utf8'), () => {});
    setPrisma(db); setBroadcaster(() => {}); setLinkSecret('test-secret');
    setNotifier(async (userId: string, _c: string, title: string, body: string, route: string) => { notes.push({ userId, title, body, route }); });
    await db.department.create({ data: { id: 'dov', name: 'Отдел вентиляции', shortName: 'ОВ' } });
    // alice и carol — отдел ОВ; bob — другой отдел; eve — в составе группы, но не в составе проекта
    for (const [id, name, dep] of [['alice', 'Ольга Лебедева', 'dov'], ['bob', 'Ирина Ковалёва', null], ['carol', 'Денис Ермаков', 'dov'], ['eve', 'Ева Бывшая', 'dov']] as const) {
      await db.user.create({ data: { id, symbol: id, password: 'x', name, role: 'ENGINEER_VENT', departmentId: dep } });
    }
    const app = express();
    app.use(express.json({ limit: '10mb' }));
    app.use((req: any, _res, next) => { const id = String(req.headers['x-user'] || ''); if (id) req.authUser = { id, role: 'ENGINEER_VENT' }; next(); });
    const io = { to: (room: string) => ({ emit: (event: string, payload: any) => { socket.push({ room, event, payload }); } }) };
    registerChatRoutes(app, { io } as any);
    server = await new Promise<any>((resolve, reject) => { const s = app.listen(PORT, '127.0.0.1', () => resolve(s)); s.on('error', reject); });
    const origin = `http://127.0.0.1:${PORT}`;
    const send = async (method: string, path: string, body?: any, user = 'alice') => {
      const res = await fetch(origin + path, { method, headers: { 'content-type': 'application/json', ...(user ? { 'x-user': user } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      const text = await res.text();
      let json: any = null; try { json = JSON.parse(text); } catch (_) { /* не JSON */ }
      return { status: res.status, json };
    };

    const project = await db.project.create({ data: { name: '25017' } });
    for (const u of ['alice', 'bob', 'carol']) await db.projectMember.create({ data: { projectId: project.id, userId: u } });
    const pg = await db.chatGroup.create({ data: { name: 'Проект: 25017', type: 'PROJECT', kind: 'project', projectId: project.id, members: { connect: [{ id: 'alice' }, { id: 'bob' }, { id: 'carol' }, { id: 'eve' }] } } });
    const tGeneral = await db.chatTopic.create({ data: { groupId: pg.id, kind: 'general', title: 'Общее', hashtag: '#Общее', order: 0 } });
    const tDept = await db.chatTopic.create({ data: { groupId: pg.id, kind: 'department', departmentId: 'dov', title: 'ОВ', hashtag: '#ОВ', order: 1 } });
    const gKey = `group=${pg.id}`;

    // bob ставит отметку прочтения — дальше считается непрочитанное по ней
    const opener = await send('POST', '/api/chat/group-messages', { senderId: 'alice', groupId: pg.id, content: 'Начинаем', topicId: tGeneral.id });
    await send('POST', '/api/chat/read', { messageId: opener.json.id }, 'bob');

    // ── сообщение в тему отдела: текст, файл, ссылка, закреп ──
    const fileNode = await db.fileNode.create({ data: { name: 'Секрет_ОВ.pdf', type: 'CHAT_FILE', filePath: '/chat/alice/Секрет_ОВ.pdf', createdById: 'alice', size: 4, content: 'QUJDRA==', department: 'CHAT' } });
    socket.length = 0;
    const secret = await send('POST', '/api/chat/group-messages', {
      senderId: 'alice', groupId: pg.id, topicId: tDept.id,
      content: 'Шифр секретный, см. https://example.org/ov-only',
      attachments: [{ filePath: `/chat_files/${fileNode.id}/${encodeURIComponent('Секрет_ОВ.pdf')}` }],
    });
    check('сообщение в тему отдела отправлено', secret.status === 200 && secret.json.topicId === tDept.id, secret.json);
    const rooms = socket.filter((e) => e.event === 'chat:message_received').map((e) => e.room);
    check('сокет: сообщение темы отдела — только тем, кому тема видна', rooms.includes('user:carol') && !rooms.includes('user:bob'), rooms);
    await send('POST', `/api/chat/messages/${secret.json.id}/pin`);

    const asBob = (path: string) => send('GET', path, undefined, 'bob');
    check('поиск сообщений не находит текст невидимой темы', (await asBob(`/api/chat/search?q=${encodeURIComponent('секретный')}`)).json.total === 0);
    check('поиск в этом разговоре — тоже', (await asBob(`/api/chat/search?q=${encodeURIComponent('секретный')}&chatId=${encodeURIComponent(gKey)}`)).json.total === 0);
    check('участник темы находит своё', (await send('GET', `/api/chat/search?q=${encodeURIComponent('секретный')}`, undefined, 'carol')).json.total === 1);
    check('поиск файлов не находит файл невидимой темы', (await asBob(`/api/chat/search/files?q=${encodeURIComponent('секрет')}`)).json.items.length === 0);
    check('поиск файлов в разговоре — тоже', (await asBob(`/api/chat/search/files?q=${encodeURIComponent('секрет')}&chatId=${encodeURIComponent(gKey)}`)).json.items.length === 0);
    check('участник темы файл находит', (await send('GET', `/api/chat/search/files?q=${encodeURIComponent('секрет')}`, undefined, 'carol')).json.items.length === 1);
    check('вкладка «Файлы» без файла невидимой темы', (await asBob(`/api/chat/attachments?type=GROUP&conversationId=${pg.id}`)).json.items.length === 0);
    check('вкладка «Ссылки» без ссылки невидимой темы', (await asBob(`/api/chat/links?type=GROUP&conversationId=${pg.id}`)).json.items.length === 0);
    check('вкладка «Закреплённые» без сообщения невидимой темы', (await asBob(`/api/chat/pins?type=GROUP&conversationId=${pg.id}`)).json.items.length === 0);
    check('ссылка на сообщение невидимой темы не открывается', (await asBob(`/api/chat/messages/${secret.json.id}`)).status === 404);
    check('участник темы сообщение по ссылке открывает', (await send('GET', `/api/chat/messages/${secret.json.id}`, undefined, 'carol')).status === 200);
    check('ветку сообщения невидимой темы не открыть', (await asBob(`/api/chat/messages/${secret.json.id}/thread`)).status === 404);
    check('ответ в ветку невидимой темы — 403', (await send('POST', '/api/chat/group-messages', { senderId: 'bob', groupId: pg.id, content: 'x', threadRootId: secret.json.id }, 'bob')).status === 403);
    check('ответ с цитатой на сообщение невидимой темы — 403', (await send('POST', '/api/chat/group-messages', { senderId: 'bob', groupId: pg.id, content: 'x', replyToId: secret.json.id }, 'bob')).status === 403);
    check('пересылка сообщения невидимой темы — 403', (await send('POST', '/api/chat/forward', { messageId: secret.json.id, senderId: 'bob', toReceiverId: 'bob' }, 'bob')).status === 403);
    const row = (await asBob('/api/chat/index')).json.chats.find((c: any) => c.id === gKey);
    check('в списке разговоров отрывок не из невидимой темы', row && !String(row.lastMessage).includes('секрет'), row);
    check('непрочитанное невидимой темы не считается', row.unreadCount === 0, row);
    const carolRow = (await send('GET', '/api/chat/index', undefined, 'carol')).json.chats.find((c: any) => c.id === gKey);
    check('у участника темы отрывок — из темы', String(carolRow.lastMessage).includes('секрет'), carolRow);

    // ── «Прочитали N из M»: только те, кому видна тема ──
    const feedA = await send('GET', `/api/chat/group-messages?groupId=${pg.id}`);
    const own = feedA.json.find((m: any) => m.id === secret.json.id);
    check('«Прочитали 0 из 1» — без того, кому тема не видна, и без лишённого доступа к проекту', own.receipt?.total === 1, own.receipt);
    const readers = await send('GET', `/api/chat/messages/${secret.json.id}/readers`);
    check('список прочитавших — только carol', readers.json.total === 1 && [...readers.json.read, ...readers.json.unread].map((u: any) => u.id).join() === 'carol', readers.json);

    // ── ветка в закрытой теме ──
    const tClosed = await db.chatTopic.create({ data: { groupId: pg.id, kind: 'request', requestId: 'r1', requestNumber: 7, title: 'Заявка #З-7', hashtag: '#З-7', visibility: 'all', order: 207 } });
    const inReq = await send('POST', '/api/chat/group-messages', { senderId: 'alice', groupId: pg.id, content: 'по заявке', topicId: tClosed.id });
    await db.chatTopic.update({ where: { id: tClosed.id }, data: { closedAt: new Date() } });
    check('ответ в ветку закрытой темы — 409', (await send('POST', '/api/chat/group-messages', { senderId: 'bob', groupId: pg.id, content: 'x', threadRootId: inReq.json.id }, 'bob')).status === 409);

    // ── упоминания ──
    notes.length = 0;
    await send('POST', '/api/chat/group-messages', { senderId: 'alice', groupId: pg.id, content: '@все в теме ОВ: @Ирина Ковалёва тоже', topicId: tDept.id });
    const noted = notes.filter((n) => n.title.includes('упоминает')).map((n) => n.userId).sort();
    check('@все в теме отдела — только тем, кому тема видна и есть доступ к проекту', noted.join(',') === 'carol', noted);
    check('упоминание не записано тому, кому тема не видна', (await db.chatMention.count({ where: { userId: 'bob' } })) === 0);
    notes.length = 0;
    await send('POST', '/api/chat/group-messages', { senderId: 'alice', groupId: pg.id, content: '@все общий сбор', topicId: tGeneral.id });
    const noted2 = notes.filter((n) => n.title.includes('упоминает')).map((n) => n.userId).sort();
    check('@все в общей теме — участникам с доступом к проекту, без лишённого доступа', noted2.join(',') === 'bob,carol', noted2);
    check('лишённому доступа к проекту упоминание не записано', (await db.chatMention.count({ where: { userId: 'eve' } })) === 0);
    const bobFeed = (await asBob(`/api/chat/group-messages?groupId=${pg.id}`)).json;
    check('лента отмечает сообщение, где меня упомянули через @все (кнопка «@»)', bobFeed.some((m: any) => m.content.startsWith('@все общий сбор') && m.mentionsMe === true));
    check('без упоминания отметки нет', !bobFeed.some((m: any) => m.content === 'Начинаем' && m.mentionsMe));

    // ── скрытое «только у меня» не находится ──
    const fileNode2 = await db.fileNode.create({ data: { name: 'Схема_П2.pdf', type: 'CHAT_FILE', filePath: '/chat/alice/Схема_П2.pdf', createdById: 'alice', size: 4, content: 'QUJDRA==', department: 'CHAT' } });
    const withFile = await send('POST', '/api/chat/group-messages', { senderId: 'alice', groupId: pg.id, topicId: tGeneral.id, content: 'схема https://example.org/p2', attachments: [{ filePath: `/chat_files/${fileNode2.id}/${encodeURIComponent('Схема_П2.pdf')}` }] });
    check('до скрытия файл находится', (await asBob(`/api/chat/search/files?q=${encodeURIComponent('схема')}`)).json.items.length === 1);
    await send('DELETE', `/api/chat/messages/${withFile.json.id}?mode=me`, undefined, 'bob');
    check('скрытое у меня — файл не находится', (await asBob(`/api/chat/search/files?q=${encodeURIComponent('схема')}`)).json.items.length === 0);
    check('скрытое у меня — ссылки нет во вкладке', !(await asBob(`/api/chat/links?type=GROUP&conversationId=${pg.id}`)).json.items.some((i: any) => i.messageId === withFile.json.id));
    check('скрытое у меня — файла нет во вкладке «Файлы»', !(await asBob(`/api/chat/attachments?type=GROUP&conversationId=${pg.id}`)).json.items.some((i: any) => i.messageId === withFile.json.id));
    check('у автора файл на месте', (await send('GET', `/api/chat/search/files?q=${encodeURIComponent('схема')}`)).json.items.length === 1);

    // ── удалённое «у всех» не уходит в LK-out через модуль тем ──
    await send('DELETE', `/api/chat/messages/${withFile.json.id}?mode=all`);
    const viewer = { id: 'alice', role: 'engineer', departmentId: 'dov', isCoordinator: false, isProjectMember: true } as any;
    const listed = await listTopicMessages(db as any, tGeneral.id, viewer, 200);
    check('модуль тем: удалённое у всех не отдаётся', !listed.some((m: any) => m.id === withFile.json.id) && listed.length > 0);
    check('модуль тем: поиск по-прежнему находит живое', (await searchGroupMessages(db as any, pg.id, 'начинаем', viewer)).length === 1);

    // ── индексы новых таблиц досоздаются на обновлённой базе ──
    const want = ['ChatMessage_threadRootId_idx', 'ChatRead_chatKey_idx', 'ChatFolder_userId_idx', 'ChatMention_userId_createdAt_idx', 'ChatTyping_chatKey_at_idx'];
    let have: string[] = [];
    for (let i = 0; i < 40; i++) {
      have = ((await db.$queryRawUnsafe(`SELECT name FROM sqlite_master WHERE type = 'index'`)) as any[]).map((r) => String(r.name));
      if (want.every((n) => have.includes(n))) break;
      await new Promise((r) => setTimeout(r, 50));
    }
    check('индексы Мессенджера есть в базе', want.every((n) => have.includes(n)), want.filter((n) => !have.includes(n)));

    console.log(`✓ Права Мессенджера (M2): ${passed} проверок пройдено`);
  } finally {
    if (server) await new Promise((r) => server.close(r));
    await db.$disconnect().catch(() => {});
    rmSync(dir, { recursive: true, force: true });
  }
}

main().catch((e) => { console.error('✗', e); process.exitCode = 1; });
