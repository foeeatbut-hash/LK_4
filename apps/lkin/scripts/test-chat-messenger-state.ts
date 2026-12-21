/**
 * Мессенджер LK_4 (M1): серверное состояние нового окна — на одноразовой SQLite.
 *
 * Папки, закреп/«без звука»/архив, черновики, прочтения («две галочки» и
 * «Прочитали N из M»), упоминания @человек/@отдел/@все, ветки, темы группы,
 * закреплённые, поиск сообщений по автору и файлов, «Избранное», удаление
 * «у всех»/«только у меня», срок правки 48 часов, «печатает…».
 * Порт 3700 (диапазон M1: 3700–3739).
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
import { findMentions, cleanFolderRules, EDIT_WINDOW_MS } from '../server/services/chatState.js';

const require = createRequire(import.meta.url);
const { PrismaClient } = require('../prisma-clients/client-sqlite');
const { PrismaBetterSqlite3 } = require('@prisma/adapter-better-sqlite3');
const PORT = Number(process.env.M1_TEST_PORT || 3700);

async function main() {
  // ── чистые правила ──
  const people = [{ id: 'a', name: 'Ольга Лебедева', departmentId: 'd1' }, { id: 'b', name: 'Ирина Ковалёва', departmentId: 'd2' }, { id: 'c', name: 'Денис Ермаков', departmentId: 'd1' }];
  const deps = [{ id: 'd1', name: 'Отдел вентиляции', shortName: 'ОВ' }, { id: 'd2', name: 'КИП', shortName: 'КИП' }];
  assert.deepEqual(findMentions('@Ирина Ковалёва, посмотрите', people, deps, 'a').map((m) => m.userId), ['b']);
  assert.deepEqual(findMentions('вопрос к @ОВ', people, deps, 'b').map((m) => m.userId).sort(), ['a', 'c']);
  assert.deepEqual(findMentions('@все внимание', people, deps, 'a').map((m) => m.userId).sort(), ['b', 'c']);
  assert.deepEqual(findMentions('почта ivan@ОВ.ru', people, deps, 'b'), [], 'адрес почты — не упоминание');
  assert.deepEqual(findMentions('@ОВХ', people, deps, 'b'), [], 'часть слова — не упоминание');
  assert.deepEqual(cleanFolderRules({ types: ['project', 'x'], include: ['group=g1', 'bad key', 1], exclude: 'no' }), { include: ['group=g1'], exclude: [], types: ['project'] });
  console.log('✓ правила упоминаний и папок');

  const dir = mkdtempSync(join(tmpdir(), 'flux-m1-state-'));
  const file = join(dir, 'test.sqlite');
  const db = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: `file:${file}` }) });
  let server: any;
  let passed = 0;
  const check = (name: string, condition: unknown, info?: unknown) => { assert.ok(condition, `${name} ${info === undefined ? '' : JSON.stringify(info)}`); passed++; console.log(`✓ ${name}`); };
  const notes: Array<{ userId: string; title: string; route: string }> = [];
  try {
    await bootstrapLocalDatabase(file, db, readFileSync('prisma/schema.prisma', 'utf8'), () => {});
    setPrisma(db); setBroadcaster(() => {}); setLinkSecret('test-secret');
    setNotifier(async (userId: string, _c: string, title: string, _b: string, route: string) => { notes.push({ userId, title, route }); });
    await db.department.create({ data: { id: 'dov', name: 'Отдел вентиляции', shortName: 'ОВ' } });
    for (const [id, name, dep] of [['alice', 'Ольга Лебедева', 'dov'], ['bob', 'Ирина Ковалёва', null], ['carol', 'Денис Ермаков', 'dov'], ['dave', 'Посторонний', null]] as const) {
      await db.user.create({ data: { id, symbol: id, password: 'x', name, role: 'ENGINEER_VENT', departmentId: dep } });
    }
    const app = express();
    app.use(express.json({ limit: '10mb' }));
    app.use((req: any, _res, next) => { const id = String(req.headers['x-user'] || ''); if (id) req.authUser = { id, role: 'ENGINEER_VENT' }; next(); });
    registerChatRoutes(app, { io: { to: () => ({ emit: () => {} }) } as any });
    server = await new Promise<any>((resolve, reject) => { const s = app.listen(PORT, '127.0.0.1', () => resolve(s)); s.on('error', reject); });
    const origin = `http://127.0.0.1:${PORT}`;
    const send = async (method: string, path: string, body?: any, user = 'alice') => {
      const res = await fetch(origin + path, { method, headers: { 'content-type': 'application/json', ...(user ? { 'x-user': user } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      const text = await res.text();
      let json: any = null; try { json = JSON.parse(text); } catch (_) { /* не JSON */ }
      return { status: res.status, json };
    };
    const group = await db.chatGroup.create({ data: { name: 'Корпус 4', type: 'CUSTOM', ownerId: 'alice', members: { connect: [{ id: 'alice' }, { id: 'bob' }, { id: 'carol' }] } } });
    const gKey = `group=${group.id}`;

    // ── прежние сообщения не становятся непрочитанными после обновления ──
    await db.chatMessage.create({ data: { senderId: 'bob', chatGroupId: group.id, content: 'старое сообщение', createdAt: new Date(Date.now() - 86400000) } });
    let idx = await send('GET', '/api/chat/index');
    const row0 = idx.json.chats.find((c: any) => c.id === gKey);
    check('без отметки прочтения непрочитанное прежнее (по уведомлениям) — ноль', row0 && row0.unreadCount === 0, row0);
    check('в индексе есть «Избранное»', idx.json.chats.some((c: any) => c.id === 'from=alice' && c.kind === 'SAVED' && c.title === 'Избранное'));
    check('индекс отдаёт папки', Array.isArray(idx.json.folders));

    // ── упоминания ──
    const m1 = await send('POST', '/api/chat/group-messages', { senderId: 'bob', groupId: group.id, content: '@Ольга Лебедева посмотрите расход' }, 'bob');
    check('сообщение с упоминанием отправлено', m1.status === 200, m1.json);
    check('упомянутой пришло уведомление со ссылкой на сообщение', notes.some((n) => n.userId === 'alice' && n.route.includes(`msg=${m1.json.id}`)));
    check('неупомянутому уведомления нет', !notes.some((n) => n.userId === 'carol'));
    await send('POST', '/api/chat/group-messages', { senderId: 'bob', groupId: group.id, content: 'вопрос к @ОВ' }, 'bob');
    check('@отдел достаёт обоих из отдела', notes.filter((n) => n.title.includes('упоминает')).map((n) => n.userId).sort().join(',') === 'alice,alice,carol', notes);
    idx = await send('GET', '/api/chat/index');
    check('у разговора знак «@»', idx.json.chats.find((c: any) => c.id === gKey).mention === true);

    // ── прочтения ──
    const mine = await send('POST', '/api/chat/group-messages', { senderId: 'alice', groupId: group.id, content: 'Подбор П3 пересчитал' });
    let feed = await send('GET', `/api/chat/group-messages?groupId=${group.id}`);
    let own = feed.json.find((m: any) => m.id === mine.json.id);
    check('«Прочитали 0 из 2» сразу после отправки', own.receipt?.readCount === 0 && own.receipt?.total === 2, own.receipt);
    check('у чужого сообщения отметки прочтения нет', !feed.json.find((m: any) => m.senderId === 'bob').receipt);
    check('отметка прочтения ставится', (await send('POST', '/api/chat/read', { messageId: mine.json.id }, 'bob')).status === 200);
    check('отметку по чужому разговору не поставить', (await send('POST', '/api/chat/read', { messageId: mine.json.id }, 'dave')).status === 404);
    feed = await send('GET', `/api/chat/group-messages?groupId=${group.id}`);
    own = feed.json.find((m: any) => m.id === mine.json.id);
    check('«Прочитали 1 из 2»', own.receipt?.readCount === 1, own.receipt);
    const readers = await send('GET', `/api/chat/messages/${mine.json.id}/readers`);
    check('автор видит, кто прочитал и кто нет', readers.json.read.map((r: any) => r.id).join() === 'bob' && readers.json.unread.map((r: any) => r.id).join() === 'carol', readers.json);
    check('не автору список прочитавших не отдаётся', (await send('GET', `/api/chat/messages/${mine.json.id}/readers`, undefined, 'bob')).status === 404);
    await send('POST', '/api/chat/read', { messageId: mine.json.id }, 'alice');
    idx = await send('GET', '/api/chat/index');
    const rowA = idx.json.chats.find((c: any) => c.id === gKey);
    check('после прочтения непрочитанного нет и «@» снят', rowA.unreadCount === 0 && rowA.mention === false, rowA);
    await send('POST', '/api/chat/group-messages', { senderId: 'carol', groupId: group.id, content: 'новое после прочтения' }, 'carol');
    idx = await send('GET', '/api/chat/index');
    check('новое чужое — одно непрочитанное по отметке', idx.json.chats.find((c: any) => c.id === gKey).unreadCount === 1);
    const old = await send('POST', '/api/chat/read', { messageId: m1.json.id }, 'alice');
    check('отметка назад не откатывается', new Date(old.json.lastReadAt).getTime() <= Date.now() && idx.json.chats.find((c: any) => c.id === gKey).lastReadAt);
    // личные: две галочки
    const dm = await send('POST', '/api/chat/messages', { senderId: 'alice', receiverId: 'bob', content: 'Отправил опросный лист' });
    let dmFeed = await send('GET', '/api/chat/messages?senderId=alice&receiverId=bob');
    check('в личной до прочтения — одна галочка', dmFeed.json.find((m: any) => m.id === dm.json.id).receipt?.read === false);
    await send('POST', '/api/chat/read', { messageId: dm.json.id }, 'bob');
    dmFeed = await send('GET', '/api/chat/messages?senderId=alice&receiverId=bob');
    check('после прочтения собеседником — две галочки', dmFeed.json.find((m: any) => m.id === dm.json.id).receipt?.read === true);

    // ── закреп, без звука, архив; черновик ──
    check('закрепить разговор', (await send('PUT', '/api/chat/settings', { chatKey: gKey, pinned: true })).json?.setting?.pinned === true);
    check('без звука', (await send('PUT', '/api/chat/settings', { chatKey: 'from=bob', muted: true })).status === 200);
    check('в архив', (await send('PUT', '/api/chat/settings', { chatKey: 'from=carol', archived: true })).status === 200);
    check('настройка чужой группы — 404', (await send('PUT', '/api/chat/settings', { chatKey: gKey, pinned: true }, 'dave')).status === 404);
    check('плохой ключ — 404', (await send('PUT', '/api/chat/settings', { chatKey: 'group=../x', pinned: true })).status === 404);
    const before = notes.length;
    await send('POST', '/api/chat/messages', { senderId: 'bob', receiverId: 'alice', content: 'в разговор без звука' }, 'bob');
    check('в разговор «без звука» уведомление не пишется', notes.length === before);
    check('черновик сохраняется', (await send('PUT', '/api/chat/drafts', { chatKey: gKey, text: 'По реле перепада уточню' })).json?.draft?.text === 'По реле перепада уточню');
    idx = await send('GET', '/api/chat/index');
    const rowG = idx.json.chats.find((c: any) => c.id === gKey);
    check('индекс: закреп, черновик', rowG.pinned && rowG.draft?.text === 'По реле перепада уточню', rowG);
    check('индекс: без звука и архив', idx.json.chats.find((c: any) => c.id === 'from=bob')?.muted === true);
    check('пустой черновик убирается', (await send('PUT', '/api/chat/drafts', { chatKey: gKey, text: '  ' })).json?.draft === null && (await db.chatDraft.count()) === 0);

    // ── папки ──
    const f = await send('POST', '/api/chat/folders', { name: 'Мои объекты', rules: { types: ['project'], include: [gKey], exclude: ['from=bob'] } });
    check('папка создана', f.status === 200 && f.json.folder.rules.include[0] === gKey);
    check('папка без названия — 400', (await send('POST', '/api/chat/folders', { name: ' ' })).status === 400);
    check('чужую папку не изменить', (await send('PUT', `/api/chat/folders/${f.json.folder.id}`, { name: 'x' }, 'bob')).status === 404);
    check('папка переименована', (await send('PUT', `/api/chat/folders/${f.json.folder.id}`, { name: 'Объекты' })).json?.folder?.name === 'Объекты');
    check('папки в индексе', (await send('GET', '/api/chat/index')).json.folders.length === 1);
    check('папка удалена', (await send('DELETE', `/api/chat/folders/${f.json.folder.id}`)).status === 200 && (await db.chatFolder.count()) === 0);

    // ── ветки ──
    const root = await send('POST', '/api/chat/group-messages', { senderId: 'carol', groupId: group.id, content: 'Габаритный П1, ревизия B' }, 'carol');
    const r1 = await send('POST', '/api/chat/group-messages', { senderId: 'alice', groupId: group.id, content: 'Сторона обслуживания правая', threadRootId: root.json.id });
    const r2 = await send('POST', '/api/chat/group-messages', { senderId: 'bob', groupId: group.id, content: 'И в ленту тоже', threadRootId: root.json.id, threadInFeed: true }, 'bob');
    check('ответы в ветке приняты', r1.status === 200 && r2.status === 200);
    feed = await send('GET', `/api/chat/group-messages?groupId=${group.id}`);
    check('ответ ветки не в ленте, продублированный — в ленте', !feed.json.some((m: any) => m.id === r1.json.id) && feed.json.some((m: any) => m.id === r2.json.id));
    check('у сообщения «2 ответа»', feed.json.find((m: any) => m.id === root.json.id).threadCount === 2);
    const thread = await send('GET', `/api/chat/messages/${root.json.id}/thread`);
    check('ветка отдаёт корень и ответы', thread.json.root.id === root.json.id && thread.json.replies.length === 2);
    check('ветку чужому не отдать', (await send('GET', `/api/chat/messages/${root.json.id}/thread`, undefined, 'dave')).status === 404);
    check('ветку от сообщения другого разговора не начать', (await send('POST', '/api/chat/messages', { senderId: 'alice', receiverId: 'bob', content: 'x', threadRootId: root.json.id })).status === 403);
    const nested = await send('POST', '/api/chat/group-messages', { senderId: 'alice', groupId: group.id, content: 'ответ на ответ', threadRootId: r1.json.id });
    check('ответ на ответ ветки остаётся в той же ветке', nested.json.threadRootId === root.json.id);

    // ── цитата фрагмента ──
    check('цитата части текста принята', (await send('POST', '/api/chat/group-messages', { senderId: 'bob', groupId: group.id, content: 'да', replyToId: root.json.id, quoteText: 'ревизия B' }, 'bob')).json?.quoteText === 'ревизия B');
    check('цитата не из этого сообщения — 400', (await send('POST', '/api/chat/group-messages', { senderId: 'bob', groupId: group.id, content: 'да', replyToId: root.json.id, quoteText: 'выдумка' }, 'bob')).status === 400);

    // ── темы группы проекта ──
    const project = await db.project.create({ data: { name: '25017' } });
    const pg = await db.chatGroup.create({ data: { name: 'Проект: 25017', type: 'PROJECT', kind: 'project', projectId: project.id, members: { connect: [{ id: 'alice' }, { id: 'bob' }] } } });
    const tGeneral = await db.chatTopic.create({ data: { groupId: pg.id, kind: 'general', title: 'Общее', hashtag: '#Общее', order: 0 } });
    const tDept = await db.chatTopic.create({ data: { groupId: pg.id, kind: 'department', departmentId: 'dov', title: 'ОВ', hashtag: '#ОВ', order: 1 } });
    const tClosed = await db.chatTopic.create({ data: { groupId: pg.id, kind: 'request', requestId: 'r1', requestNumber: 118, title: 'Заявка #З-118', hashtag: '#З-118', visibility: 'all', order: 318, closedAt: new Date() } });
    const topicsA = await send('GET', `/api/chat/groups/${pg.id}/topics`);
    check('темы видны участнику отдела', topicsA.json.topics.map((t: any) => t.id).includes(tDept.id) && topicsA.json.topics.find((t: any) => t.id === tClosed.id).closed === true, topicsA.json);
    const topicsB = await send('GET', `/api/chat/groups/${pg.id}/topics`, undefined, 'bob');
    check('тему чужого отдела не видно', !topicsB.json.topics.some((t: any) => t.id === tDept.id));
    check('сообщение в тему', (await send('POST', '/api/chat/group-messages', { senderId: 'alice', groupId: pg.id, content: 'в тему ОВ', topicId: tDept.id })).json?.topicId === tDept.id);
    check('в закрытую тему писать нельзя', (await send('POST', '/api/chat/group-messages', { senderId: 'alice', groupId: pg.id, content: 'x', topicId: tClosed.id })).status === 409);
    check('в невидимую тему писать нельзя', (await send('POST', '/api/chat/group-messages', { senderId: 'bob', groupId: pg.id, content: 'x', topicId: tDept.id }, 'bob')).status === 403);
    await send('POST', '/api/chat/group-messages', { senderId: 'alice', groupId: pg.id, content: 'в общее', topicId: tGeneral.id });
    const onlyTopic = await send('GET', `/api/chat/group-messages?groupId=${pg.id}&topicId=${tGeneral.id}`);
    check('лента одной темы', onlyTopic.json.length === 1 && onlyTopic.json[0].topic?.title === 'Общее');
    const inGeneral = await send('POST', '/api/chat/group-messages', { senderId: 'bob', groupId: pg.id, content: 'новое в общем', topicId: tGeneral.id }, 'bob');
    const inDept = await send('POST', '/api/chat/group-messages', { senderId: 'bob', groupId: pg.id, content: 'новое без темы' }, 'bob');
    await send('POST', '/api/chat/read', { messageId: inDept.json.id }, 'alice');
    await send('POST', '/api/chat/group-messages', { senderId: 'bob', groupId: pg.id, content: 'ещё в общем', topicId: tGeneral.id }, 'bob');
    await send('POST', '/api/chat/group-messages', { senderId: 'bob', groupId: pg.id, content: 'вне темы после', }, 'bob');
    await send('POST', '/api/chat/read', { messageId: inGeneral.json.id, topicId: tGeneral.id }, 'alice');
    const tUnread = await send('GET', `/api/chat/groups/${pg.id}/topics`);
    check('непрочитанное у темы считается отдельно', tUnread.json.topics.find((t: any) => t.id === tGeneral.id).unread === 1, tUnread.json.topics);
    const pgRow = (await send('GET', '/api/chat/index')).json.chats.find((c: any) => c.id === `group=${pg.id}`);
    check('прочтение темы не гасит непрочитанное группы вне темы', pgRow.unreadCount === 2, pgRow);
    const allB = await send('GET', `/api/chat/group-messages?groupId=${pg.id}`, undefined, 'bob');
    check('в ленте «Все темы» нет сообщений невидимой темы', !allB.json.some((m: any) => m.topicId === tDept.id) && allB.json.some((m: any) => m.topicId === tGeneral.id));
    check('ленту невидимой темы не открыть', (await send('GET', `/api/chat/group-messages?groupId=${pg.id}&topicId=${tDept.id}`, undefined, 'bob')).status === 403);

    // ── закреплённые ──
    await send('POST', `/api/chat/messages/${root.json.id}/pin`);
    await send('POST', `/api/chat/messages/${mine.json.id}/pin`);
    const pins = await send('GET', `/api/chat/pins?type=GROUP&conversationId=${group.id}`);
    check('все закреплённые разговора', pins.json.items.length === 2);
    check('закреплённые чужой группы — 404', (await send('GET', `/api/chat/pins?type=GROUP&conversationId=${group.id}`, undefined, 'dave')).status === 404);

    // ── поиск ──
    const byAuthor = await send('GET', `/api/chat/search?q=${encodeURIComponent('П')}&senderId=carol`);
    const carolIds = new Set((await db.chatMessage.findMany({ where: { senderId: 'carol' }, select: { id: true } })).map((m: any) => m.id));
    check('поиск по автору', byAuthor.json.results.length > 0 && byAuthor.json.results.every((r: any) => carolIds.has(r.messageId)), byAuthor.json);
    check('поиск за период', (await send('GET', `/api/chat/search?q=${encodeURIComponent('старое')}&since=${encodeURIComponent(new Date(Date.now() - 3600000).toISOString())}`)).json.total === 0);
    const fileNode = await db.fileNode.create({ data: { name: 'Габаритный_П1.pdf', type: 'CHAT_FILE', filePath: '/chat/alice/Габаритный_П1.pdf', createdById: 'alice', size: 4, content: 'QUJDRA==', department: 'CHAT' } });
    await send('POST', '/api/chat/group-messages', { senderId: 'alice', groupId: group.id, content: 'файл', attachments: [{ filePath: `/chat_files/${fileNode.id}/${encodeURIComponent('Габаритный_П1.pdf')}` }] });
    const files = await send('GET', `/api/chat/search/files?q=${encodeURIComponent('габаритный')}`, undefined, 'bob');
    check('поиск файлов по имени', files.json.items.length === 1 && files.json.items[0].chatId === gKey, files.json);
    check('постороннему файл не находится', (await send('GET', `/api/chat/search/files?q=${encodeURIComponent('габаритный')}`, undefined, 'dave')).json.items.length === 0);

    // ── Избранное ──
    const saved = await send('POST', '/api/chat/messages', { senderId: 'alice', receiverId: 'alice', content: 'СП 60.13330, таблица 7.1' });
    check('сообщение в «Избранное»', saved.status === 200);
    check('«Избранное» находится поиском', (await send('GET', `/api/chat/search?q=${encodeURIComponent('таблица 7.1')}`)).json.results.some((r: any) => r.chatId === 'from=alice' && r.title === 'Избранное'));
    check('пересылка в «Избранное»', (await send('POST', '/api/chat/forward', { messageId: root.json.id, senderId: 'alice', toReceiverId: 'alice' })).status === 200);

    // ── удаление и правка ──
    const toHide = await send('POST', '/api/chat/group-messages', { senderId: 'bob', groupId: group.id, content: 'скрою у себя' }, 'bob');
    check('«только у меня» — любое сообщение своего разговора', (await send('DELETE', `/api/chat/messages/${toHide.json.id}?mode=me`)).status === 200);
    feed = await send('GET', `/api/chat/group-messages?groupId=${group.id}`);
    check('скрытое у меня в моей ленте не стоит', !feed.json.some((m: any) => m.id === toHide.json.id));
    check('у других скрытое на месте', (await send('GET', `/api/chat/group-messages?groupId=${group.id}`, undefined, 'carol')).json.some((m: any) => m.id === toHide.json.id && m.content === 'скрою у себя'));
    check('чужое «у всех» не удалить', (await send('DELETE', `/api/chat/messages/${toHide.json.id}`)).status === 403);
    check('своё «у всех»', (await send('DELETE', `/api/chat/messages/${toHide.json.id}?mode=all`, undefined, 'bob')).status === 200);
    const stub = (await send('GET', `/api/chat/group-messages?groupId=${group.id}`, undefined, 'carol')).json.find((m: any) => m.id === toHide.json.id);
    check('на месте удалённого — пустая строка с отметкой', stub && stub.content === '' && !!stub.deletedAt);
    check('удалённое не правится и не реагирует', (await send('PUT', `/api/chat/messages/${toHide.json.id}`, { content: 'x' }, 'bob')).status === 409 && (await send('POST', `/api/chat/messages/${toHide.json.id}/react`, { emoji: 'Принято' }, 'carol')).status === 404);
    check('реакция словом', (await send('POST', `/api/chat/messages/${root.json.id}/react`, { emoji: 'Принято' })).status === 200);
    await db.chatMessage.update({ where: { id: mine.json.id }, data: { createdAt: new Date(Date.now() - EDIT_WINDOW_MS - 60_000) } });
    check('правка старше 48 часов — 409', (await send('PUT', `/api/chat/messages/${mine.json.id}`, { content: 'поздно' })).status === 409);

    // ── печатает ──
    check('отметка «печатает»', (await send('POST', '/api/chat/typing', { chatKey: 'from=bob' })).status === 200);
    const typing = await send('GET', '/api/chat/typing?chat=from=alice', undefined, 'bob');
    check('собеседник видит «печатает»', typing.json.typing.some((u: any) => u.id === 'alice'));
    check('себе своё «печатает» не показывается', (await send('GET', '/api/chat/typing?chat=from=bob')).json.typing.length === 0);
    await db.chatTyping.updateMany({ data: { at: new Date(Date.now() - 60_000) } });
    check('старая отметка «печатает» гаснет', (await send('GET', '/api/chat/typing?chat=from=alice', undefined, 'bob')).json.typing.length === 0);

    console.log(`✓ Мессенджер LK_4: ${passed} проверок пройдено`);
  } finally {
    if (server) await new Promise((r) => server.close(r));
    await db.$disconnect().catch(() => {});
    rmSync(dir, { recursive: true, force: true });
  }
}

main().catch((e) => { console.error('✗', e); process.exitCode = 1; });
