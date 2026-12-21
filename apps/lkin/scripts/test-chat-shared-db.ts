/**
 * Мессенджер LK_4 (M1): две копии сервера на одной базе.
 *
 * В отделе у каждого свой встроенный сервер LK-in, а база общая. Сокет одного
 * сервера до окон другого не доходит, поэтому всё состояние Мессенджера
 * обязано жить в базе: отметки прочтения, черновики, папки, ветки, удаление,
 * «печатает…». Набор поднимает второй сервер отдельным процессом на том же
 * файле SQLite и проверяет, что изменения, сделанные через одну копию, видны
 * через другую без всяких сокетов. Порты 3701 и 3702 (диапазон M1).
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { bootstrapLocalDatabase } from '../server/databaseBootstrap.js';
import { setBroadcaster, setPrisma } from '../server/context.js';
import { registerChatRoutes } from '../server/routes/chat.js';
import { setLinkSecret } from '../server/security.js';

const require = createRequire(import.meta.url);
const { PrismaClient } = require('../prisma-clients/client-sqlite');
const { PrismaBetterSqlite3 } = require('@prisma/adapter-better-sqlite3');
const PORT_A = 3701;
const PORT_B = 3702;

/** Сервер чата на данной базе; сокет — пустышка, как у копии, до которой события не доходят */
async function startServer(file: string, port: number) {
  const db = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: `file:${file}` }) });
  setPrisma(db); setBroadcaster(() => {}); setLinkSecret('test-secret');
  const app = express();
  app.use(express.json({ limit: '10mb' }));
  app.use((req: any, _res, next) => { const id = String(req.headers['x-user'] || ''); if (id) req.authUser = { id, role: 'ENGINEER_VENT' }; next(); });
  registerChatRoutes(app, { io: { to: () => ({ emit: () => {} }) } as any });
  const server = await new Promise<any>((resolve, reject) => { const s = app.listen(port, '127.0.0.1', () => resolve(s)); s.on('error', reject); });
  return { db, server };
}

if (process.argv[2] === '--peer') {
  // Вторая копия: отдельный процесс, своя память, тот же файл базы
  startServer(process.argv[3], Number(process.argv[4])).then(() => { process.stdout.write('ready\n'); })
    .catch((e) => { console.error(e); process.exit(1); });
} else {
  main().catch((e) => { console.error('✗', e); process.exitCode = 1; });
}

async function main() {
  const dir = mkdtempSync(join(tmpdir(), 'flux-m1-shared-'));
  const file = join(dir, 'shared.sqlite');
  let a: any; let peer: ChildProcess | null = null;
  let passed = 0;
  const check = (name: string, condition: unknown, info?: unknown) => { assert.ok(condition, `${name} ${info === undefined ? '' : JSON.stringify(info)}`); passed++; console.log(`✓ ${name}`); };
  try {
    const boot = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: `file:${file}` }) });
    await bootstrapLocalDatabase(file, boot, readFileSync('prisma/schema.prisma', 'utf8'), () => {});
    for (const [id, name] of [['alice', 'Ольга Лебедева'], ['bob', 'Ирина Ковалёва'], ['carol', 'Денис Ермаков']]) await boot.user.create({ data: { id, symbol: id, password: 'x', name, role: 'ENGINEER_VENT' } });
    const group = await boot.chatGroup.create({ data: { name: 'Корпус 4', type: 'CUSTOM', ownerId: 'alice', members: { connect: [{ id: 'alice' }, { id: 'bob' }, { id: 'carol' }] } } });
    await boot.$disconnect();

    a = await startServer(file, PORT_A);
    peer = spawn(process.execPath, ['--import', 'tsx', fileURLToPath(import.meta.url), '--peer', file, String(PORT_B)], { cwd: process.cwd(), stdio: ['ignore', 'pipe', 'inherit'] });
    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('вторая копия сервера не поднялась')), 60000);
      peer!.stdout!.on('data', (d) => { if (String(d).includes('ready')) { clearTimeout(t); resolve(); } });
      peer!.on('exit', (code) => reject(new Error(`вторая копия вышла с кодом ${code}`)));
    });
    const api = (port: number) => async (method: string, path: string, body?: any, user = 'alice') => {
      const res = await fetch(`http://127.0.0.1:${port}${path}`, { method, headers: { 'content-type': 'application/json', 'x-user': user }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      const text = await res.text();
      let json: any = null; try { json = JSON.parse(text); } catch (_) { /* не JSON */ }
      return { status: res.status, json };
    };
    const A = api(PORT_A); const B = api(PORT_B);
    const gKey = `group=${group.id}`;

    const sent = await A('POST', '/api/chat/group-messages', { senderId: 'alice', groupId: group.id, content: 'Выпускаем ревизию B' });
    check('сообщение отправлено через копию A', sent.status === 200);
    const feedB = await B('GET', `/api/chat/group-messages?groupId=${group.id}`, undefined, 'bob');
    check('копия B видит сообщение из копии A', feedB.json.some((m: any) => m.id === sent.json.id));
    const idxBefore = await B('GET', '/api/chat/index', undefined, 'bob');
    check('индекс на B — последнее сообщение из A', idxBefore.json.chats.find((c: any) => c.id === gKey)?.lastMessage === 'Выпускаем ревизию B');

    await B('POST', '/api/chat/read', { messageId: sent.json.id }, 'bob');
    const feedA = await A('GET', `/api/chat/group-messages?groupId=${group.id}`);
    check('прочтение на B видно автору на A: «Прочитали 1 из 2»', feedA.json.find((m: any) => m.id === sent.json.id)?.receipt?.readCount === 1, feedA.json.find((m: any) => m.id === sent.json.id)?.receipt);
    await B('POST', '/api/chat/group-messages', { senderId: 'bob', groupId: group.id, content: 'Принято' }, 'bob');
    await A('POST', '/api/chat/read', { messageId: sent.json.id });
    check('непрочитанное на A считает сообщение из B', (await A('GET', '/api/chat/index')).json.chats.find((c: any) => c.id === gKey).unreadCount === 1);

    await A('PUT', '/api/chat/drafts', { chatKey: gKey, text: 'начал на одном компьютере' }, 'bob');
    check('черновик, начатый на A, есть на B', (await B('GET', '/api/chat/index', undefined, 'bob')).json.chats.find((c: any) => c.id === gKey).draft?.text === 'начал на одном компьютере');
    await B('PUT', '/api/chat/settings', { chatKey: gKey, pinned: true, muted: true }, 'bob');
    const rowA = (await A('GET', '/api/chat/index', undefined, 'bob')).json.chats.find((c: any) => c.id === gKey);
    check('закреп и «без звука» с B видны на A', rowA.pinned && rowA.muted, rowA);
    await A('POST', '/api/chat/folders', { name: 'Объекты', rules: { include: [gKey] } }, 'bob');
    check('папка с A есть на B', (await B('GET', '/api/chat/index', undefined, 'bob')).json.folders.some((f: any) => f.name === 'Объекты'));

    const reply = await B('POST', '/api/chat/group-messages', { senderId: 'carol', groupId: group.id, content: 'в ветку', threadRootId: sent.json.id }, 'carol');
    const thread = await A('GET', `/api/chat/messages/${sent.json.id}/thread`);
    check('ответ ветки с B виден в ветке на A', thread.json.replies.some((r: any) => r.id === reply.json.id));
    check('число ответов на A', (await A('GET', `/api/chat/group-messages?groupId=${group.id}`)).json.find((m: any) => m.id === sent.json.id).threadCount === 1);

    await A('POST', '/api/chat/typing', { chatKey: gKey }, 'carol');
    check('«печатает» с A видно на B', (await B('GET', `/api/chat/typing?chat=${gKey}`, undefined, 'bob')).json.typing.some((u: any) => u.id === 'carol'));

    const doomed = await A('POST', '/api/chat/group-messages', { senderId: 'alice', groupId: group.id, content: 'удалю' });
    await B('DELETE', `/api/chat/messages/${doomed.json.id}`, undefined, 'alice');
    const stub = (await A('GET', `/api/chat/group-messages?groupId=${group.id}`, undefined, 'bob')).json.find((m: any) => m.id === doomed.json.id);
    check('удаление «у всех» на B — на A строка без текста', stub && stub.content === '' && !!stub.deletedAt);
    await B('POST', `/api/chat/messages/${sent.json.id}/pin`, undefined, 'carol');
    check('закреплённое с B — в списке закреплённых на A', (await A('GET', `/api/chat/pins?type=GROUP&conversationId=${group.id}`)).json.items.some((m: any) => m.id === sent.json.id));

    console.log(`✓ Две копии на одной базе: ${passed} проверок пройдено`);
  } finally {
    if (peer && peer.exitCode === null) peer.kill();
    if (a?.server) await new Promise((r) => a.server.close(r));
    await a?.db?.$disconnect().catch(() => {});
    rmSync(dir, { recursive: true, force: true });
  }
}
