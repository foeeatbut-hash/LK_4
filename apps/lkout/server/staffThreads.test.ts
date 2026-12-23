// Переписка для сотрудников ВЕЗА: список, ответ, права, повтор отправки, файлы.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Readable } from 'node:stream';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createChatTopic, postChatMessage } from '../src/api/chat';
import { getDb } from '../src/api/mockDb';
import type { StaffActor, StaffContext } from './staff/events';
import { handleStaffThreads } from './staff/threads';

const engineer: StaffActor = { kind: 'staff', staffId: 's-1', name: 'Пётр Инженер', role: 'engineer' };
const viewer: StaffActor = { ...engineer, staffId: 's-2', role: 'representative' };
const events: string[] = [];
const ctx = {
  scheduleSave: () => undefined,
  serviceOutbox: { enqueue: (e: { type: string }) => events.push(e.type) },
} as unknown as StaffContext;

async function call(method: string, path: string, actor: StaffActor, body?: unknown) {
  const req = Object.assign(Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []), { method }) as unknown as IncomingMessage;
  let status = 0;
  let headers: Record<string, string> = {};
  let raw: Buffer = Buffer.alloc(0);
  const res = {
    writeHead: (s: number, h: Record<string, string>) => { status = s; headers = h; },
    end: (b: string | Buffer) => { raw = Buffer.from(b as string); },
  } as unknown as ServerResponse;
  await handleStaffThreads(req, res, new URL(`http://x/api/staff/threads${path}`), actor, ctx);
  const isJson = String(headers['Content-Type']).includes('json');
  return { status, headers, raw, json: isJson ? JSON.parse(raw.toString('utf8')) : null };
}

test('Сотрудник видит обращение проектировщика и отвечает на него', async () => {
  const db = getDb();
  const user = db.users.find((u) => u.role === 'designer_owner')!;
  const project = db.projects.find((p) => p.orgId === user.orgId && !p.archived)!;
  const topic = createChatTopic(db, user, { projectId: project.id, title: 'Не открывается файл', kind: 'support' });

  const empty = await call('GET', '?q=не открывается', engineer);
  assert.equal(empty.json.items.length, 0, 'тема без сообщений сотруднику не нужна');

  const file = { name: 'Схема П1.txt', mime: 'text/plain', dataBase64: Buffer.from('схема').toString('base64') };
  postChatMessage(db, user, topic.id, { text: 'Помогите', files: [file] }, Date.now());

  const list = await call('GET', '?filter=waiting&q=не открывается', engineer);
  assert.equal(list.json.items.length, 1);
  assert.deepEqual([list.json.items[0].kind, list.json.items[0].unread], ['support', 1]);

  const opened = await call('GET', `/${encodeURIComponent(topic.id)}`, viewer);
  assert.equal(opened.json.messages[0].text, 'Помогите');
  const fileId = opened.json.messages[0].files[0].id;
  const got = await call('GET', `/${encodeURIComponent(topic.id)}/files/${encodeURIComponent(fileId)}`, viewer);
  assert.equal(got.status, 200);
  assert.equal(got.raw.toString('utf8'), 'схема');
  assert.match(got.headers['Content-Disposition']!, /^[\x20-\x7e]+$/, 'русское имя не должно ронять ответ');

  const other = db.threads.find((t) => t.id !== topic.id)!;
  assert.equal((await call('GET', `/${other.id}/files/${encodeURIComponent(fileId)}`, engineer)).status, 404, 'чужой файл через другую тему не отдаётся');

  const reply = `/${encodeURIComponent(topic.id)}/reply`;
  assert.equal((await call('POST', reply, viewer, { text: 'Ответ' })).status, 403);
  assert.equal((await call('POST', reply, engineer, { text: '  ' })).status, 400);
  assert.equal((await call('POST', reply, engineer, { text: 'я'.repeat(4001) })).status, 400);
  assert.equal((await call('POST', reply, engineer, { text: 'Смотрю', clientId: 'key-0001' })).status, 200);
  const again = await call('POST', reply, engineer, { text: 'Смотрю', clientId: 'key-0001' });
  assert.equal(again.json.duplicate, true);
  assert.deepEqual(events, ['message.sent']);

  const thread = db.threads.find((t) => t.id === topic.id)!;
  assert.equal(thread.messages.length, 2);
  assert.deepEqual([thread.messages[1]!.sender, thread.messages[1]!.authorName, thread.turn], ['veza', 'Пётр Инженер', 'designer']);
  assert.equal((await call('GET', '?filter=waiting&q=не открывается', engineer)).json.items.length, 0);

  thread.closedAt = new Date().toISOString();
  assert.equal((await call('POST', reply, engineer, { text: 'Ещё' })).status, 409);
  assert.equal((await call('GET', '/%E0%A4%A', engineer)).status, 400);
  assert.equal((await call('GET', '/нет-такой', engineer)).status, 404);
});
