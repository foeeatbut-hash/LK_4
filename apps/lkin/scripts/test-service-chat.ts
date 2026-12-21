import assert from 'node:assert/strict';
import type { ActorRef, DomainEvent } from '@veza/core';
import {
  closeRequestTopic,
  ensureProjectChatGroup,
  ensureRequestTopic,
  postTopicMessage,
  type ChatTopicsDb,
  type TopicMessageRecord,
  type TopicRecord,
  type TopicViewer,
} from '../server/chatTopics.js';
import { handleServiceChat, type ServiceChatDeps } from '../server/routes/serviceChat.js';

function createMemoryDb(): ChatTopicsDb {
  let seq = 1;
  const groups: Array<{ id: string; projectId: string | null; name: string; kind: string }> = [];
  const topics: TopicRecord[] = [];
  const messages: TopicMessageRecord[] = [];
  const match = (row: Record<string, unknown>, where?: Record<string, unknown>): boolean =>
    !where ||
    Object.entries(where).every(([k, v]) => {
      if (v && typeof v === 'object' && 'in' in (v as Record<string, unknown>)) {
        return (v as { in: unknown[] }).in.includes(row[k]);
      }
      return row[k] === v;
    });

  return {
    chatGroup: {
      async findFirst({ where }) {
        return groups.find((g) => match(g as unknown as Record<string, unknown>, where as Record<string, unknown>)) ?? null;
      },
      async create({ data }) {
        const d = data as { projectId?: string | null; name: string; kind: string };
        const g = { id: `g${seq++}`, projectId: d.projectId ?? null, name: d.name, kind: d.kind };
        groups.push(g);
        return g;
      },
    },
    chatTopic: {
      async findMany({ where }) {
        return topics.filter((t) => match(t as unknown as Record<string, unknown>, where as Record<string, unknown>));
      },
      async findFirst({ where }) {
        return topics.find((t) => match(t as unknown as Record<string, unknown>, where as Record<string, unknown>)) ?? null;
      },
      async findUnique({ where }) {
        return topics.find((t) => match(t as unknown as Record<string, unknown>, where as Record<string, unknown>)) ?? null;
      },
      async create({ data }) {
        const t = { id: `t${seq++}`, closedAt: null, ...(data as Omit<TopicRecord, 'id' | 'closedAt'>) };
        topics.push(t);
        return t;
      },
      async update({ where, data }) {
        const w = where as { id: string };
        const t = topics.find((x) => x.id === w.id)!;
        Object.assign(t, data);
        return t;
      },
    },
    chatMessage: {
      async findMany({ where }) {
        return messages.filter((m) => match(m as unknown as Record<string, unknown>, where as Record<string, unknown>));
      },
      async create({ data }) {
        const m = {
          id: `m${seq++}`,
          createdAt: new Date(),
          replyToId: null,
          internal: false,
          ...(data as Partial<TopicMessageRecord>),
        } as TopicMessageRecord;
        messages.push(m);
        return m;
      },
    },
  };
}

async function run(): Promise<void> {
  const db = createMemoryDb();
  const outboxEvents: DomainEvent[] = [];
  const { groupId, topics } = await ensureProjectChatGroup(db, {
    projectId: 'p1',
    projectName: 'ЦПД Очаг',
    memberIds: ['u-eng', 'u-coord'],
    departments: [{ id: 'd-ovik', code: 'ОВиК' }],
    hasDesigner: true,
  });
  const reqTopic = await ensureRequestTopic(db, { groupId, requestId: 'r12', requestNumber: 12 });
  const ovikTopic = topics.find((t) => t.hashtag === '#ОВиК')!;
  const coord: TopicViewer = { id: 'u-coord', role: 'coordinator', isCoordinator: true, isProjectMember: true };

  await postTopicMessage(db, { topicId: ovikTopic.id, content: 'Секрет ОВиК' }, coord);
  await postTopicMessage(db, { topicId: reqTopic.id, content: 'Ответ инженера по расходу' }, coord);
  await postTopicMessage(db, { topicId: reqTopic.id, content: 'Внутренняя заметка ВЕЗА', internal: true }, coord);

  const deps: ServiceChatDeps = {
    db,
    outbox: { enqueue(ev) { outboxEvents.push(ev); return null; } },
    getAllowedProjectIds: async () => new Set(['p1']),
    resolveStaffName: async () => ({ firstName: 'Иван', patronymic: 'Сергеевич' }),
  };
  const designer: Extract<ActorRef, { kind: 'designer' }> = { kind: 'designer', userId: 'des-1', orgId: 'org-1' };

  const listRes = await handleServiceChat(deps, designer, { op: 'topics', projectIds: ['p1', 'p-other'] });
  assert.equal(listRes.status, 200);
  const listed = listRes.body.topics as Array<{ id: string; visibility: string }>;
  assert.equal(listed.length, 2);
  assert.equal(listed.every((t) => t.visibility === 'all'), true);
  assert.equal(listed.some((t) => t.id === ovikTopic.id), false);

  const forbiddenTopic = await handleServiceChat(deps, designer, { op: 'messages', topicId: ovikTopic.id });
  assert.equal(forbiddenTopic.status, 403);

  const msgsRes = await handleServiceChat(deps, designer, { op: 'messages', topicId: reqTopic.id });
  assert.equal(msgsRes.status, 200);
  const msgs = msgsRes.body.messages as Array<{ content: string; senderLabel: string }>;
  assert.equal(msgs.length, 1);
  assert.equal(msgs[0].content, 'Ответ инженера по расходу');
  assert.equal(msgs[0].senderLabel, 'ВЕЗА · Иван С.');

  const internalTry = await handleServiceChat(deps, designer, { op: 'send', topicId: reqTopic.id, text: 'x', internal: true });
  assert.equal(internalTry.status, 403);

  const sendRes = await handleServiceChat(deps, designer, { op: 'send', topicId: reqTopic.id, text: 'Уточнённый расход 12000', designerName: 'Петров', orgName: 'Бюро' });
  assert.equal(sendRes.status, 200);
  assert.equal(outboxEvents.length, 1);

  await closeRequestTopic(db, { requestId: 'r12', systemSenderId: 'sys' });
  const closedTry = await handleServiceChat(deps, designer, { op: 'send', topicId: reqTopic.id, text: 'после закрытия' });
  assert.equal(closedTry.status, 409);

  console.log('TEST_SERVICE_CHAT_ALL_PASSED');
}

run().catch((e) => { console.error(e); process.exit(1); });
