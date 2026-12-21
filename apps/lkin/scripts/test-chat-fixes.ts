/**
 * Мессенджер: правка сообщения, реакции, индекс и поиск после отзыва доступа (C12, C13, C26).
 *
 * Настоящий HTTP на одноразовой SQLite, порт из диапазона SHELL (3261). На LK_3:
 * правкой записывался пустой текст и текст длиннее предела, реакция «__proto__»
 * давала 500, а индекс и поиск отдавали группу проекта, который человеку уже не виден.
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { bootstrapLocalDatabase } from '../server/databaseBootstrap.js';
import { setBroadcaster, setPrisma } from '../server/context.js';
import { registerChatRoutes } from '../server/routes/chat.js';
import { setLinkSecret } from '../server/security.js';
import { CHAT_TEXT_MAX } from '../server/services/chatFiles.js';

const require = createRequire(import.meta.url);
const { PrismaClient } = require('../prisma-clients/client-sqlite');
const { PrismaBetterSqlite3 } = require('@prisma/adapter-better-sqlite3');
const PORT = Number(process.env.SHELL_TEST_PORT || 3261);

async function main() {
  const dir = mkdtempSync(join(tmpdir(), 'flux-chat-fixes-'));
  const file = join(dir, 'test.sqlite');
  const db = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: `file:${file}` }) });
  let server: any;
  let passed = 0;
  const check = (name: string, condition: unknown) => { assert.ok(condition, name); passed++; console.log(`✓ ${name}`); };
  try {
    await bootstrapLocalDatabase(file, db, readFileSync('prisma/schema.prisma', 'utf8'), () => {});
    setPrisma(db); setBroadcaster(() => {}); setLinkSecret('test-secret');
    for (const id of ['alice', 'bob']) await db.user.create({ data: { id, symbol: id, password: 'x', name: id, role: 'ENGINEER_VENT' } });

    const app = express();
    app.use(express.json({ limit: '60mb' }));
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

    // ── C13: правка — те же правила текста, что при отправке ──
    const sent = await send('POST', '/api/chat/messages', { senderId: 'alice', receiverId: 'bob', content: 'привет' });
    check('сообщение отправлено', sent.status === 200);
    const id = sent.json.id;
    check('правка пустым текстом отклонена', (await send('PUT', `/api/chat/messages/${id}`, { content: '   ' })).status === 400);
    check('правка текстом длиннее предела отклонена', (await send('PUT', `/api/chat/messages/${id}`, { content: 'я'.repeat(CHAT_TEXT_MAX + 1) })).status === 400);
    check('текст после отказов прежний', (await db.chatMessage.findUnique({ where: { id } })).content === 'привет');
    const edited = await send('PUT', `/api/chat/messages/${id}`, { content: 'привет!' });
    check('обычная правка проходит', edited.status === 200 && edited.json.content === 'привет!');

    // ── C26: ключ реакции ──
    check('реакция «__proto__» — 400, а не 500', (await send('POST', `/api/chat/messages/${id}/react`, { emoji: '__proto__' })).status === 400);
    check('реакция «constructor» — 400', (await send('POST', `/api/chat/messages/${id}/react`, { emoji: 'constructor' })).status === 400);
    check('длинный ключ реакции — 400', (await send('POST', `/api/chat/messages/${id}/react`, { emoji: 'x'.repeat(5000) })).status === 400);
    check('реакция не строкой — 400', (await send('POST', `/api/chat/messages/${id}/react`, { emoji: { a: 1 } })).status === 400);
    const liked = await send('POST', `/api/chat/messages/${id}/react`, { emoji: '👍' });
    check('обычная реакция ставится', liked.status === 200 && JSON.parse(liked.json.reactions)['👍'][0] === 'alice');
    await db.chatMessage.update({ where: { id }, data: { reactions: JSON.stringify({ '👍': 'не список', '__proto__': ['x'] }) } });
    const repaired = await send('POST', `/api/chat/messages/${id}/react`, { emoji: '👍' }, 'bob');
    check('испорченная запись реакций не роняет запрос', repaired.status === 200 && JSON.parse(repaired.json.reactions)['👍'][0] === 'bob');
    for (let i = 0; i < 25; i++) await send('POST', `/api/chat/messages/${id}/react`, { emoji: `e${i}` });
    check('видов реакций у сообщения не больше 20', Object.keys(JSON.parse((await db.chatMessage.findUnique({ where: { id } })).reactions)).length <= 20);

    // ── C12: индекс и поиск не отдают группу невидимого проекта ──
    const project = await db.project.create({ data: { name: 'Закрытый' } });
    const group = await db.chatGroup.create({ data: { name: 'Группа закрытого проекта', projectId: project.id, ownerId: 'alice', members: { connect: [{ id: 'alice' }, { id: 'bob' }] } } });
    await db.chatMessage.create({ data: { senderId: 'alice', chatGroupId: group.id, content: 'секретная строчка' } });
    const before = await send('GET', '/api/chat/index', undefined, 'bob');
    check('пока проект общий, группа видна', before.status === 200 && before.json.chats.some((c: any) => c.groupId === group.id));
    // Состав проекта задан: bob в нём не числится, а в составе группы ещё остался
    await db.projectMember.create({ data: { projectId: project.id, userId: 'alice' } });
    const index = await send('GET', '/api/chat/index', undefined, 'bob');
    check('после отзыва группы проекта нет в индексе', index.status === 200 && !index.json.chats.some((c: any) => c.groupId === group.id));
    const found = await send('GET', `/api/chat/search?q=${encodeURIComponent('секретная')}`, undefined, 'bob');
    check('после отзыва поиск не отдаёт отрывки группы', found.status === 200 && !(found.json.results || []).length);
    const own = await send('GET', `/api/chat/search?q=${encodeURIComponent('секретная')}`, undefined, 'alice');
    check('участник проекта по-прежнему находит своё', own.status === 200 && (own.json.results || []).length > 0);

    console.log(`✓ Мессенджер: ${passed} проверок пройдено`);
  } finally {
    if (server) await new Promise((r) => server.close(r));
    await db.$disconnect().catch(() => {});
    rmSync(dir, { recursive: true, force: true });
  }
}

main().catch((e) => { console.error('✗', e); process.exitCode = 1; });
