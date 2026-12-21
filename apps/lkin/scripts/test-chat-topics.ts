import assert from 'node:assert/strict';
import {
  closeRequestTopic,
  ensureProjectChatGroup,
  ensureRequestTopic,
  listTopicMessages,
  listVisibleTopics,
  postTopicMessage,
  searchGroupMessages,
  TopicAccessError,
  type ChatTopicsDb,
  type TopicMessageRecord,
  type TopicRecord,
  type TopicViewer,
} from '../server/chatTopics.js';

function createMemoryDb(): ChatTopicsDb {
  let seq = 1;
  const groups: Array<{ id: string; projectId: string | null; name: string; kind: string }> = [];
  const topics: TopicRecord[] = [];
  const messages: TopicMessageRecord[] = [];
  const match = (row: Record<string, unknown>, where?: Record<string, unknown>): boolean =>
    !where || Object.entries(where).every(([k, v]) => {
      if (v && typeof v === 'object' && 'in' in (v as Record<string, unknown>)) {
        return ((v as { in: unknown[] }).in).includes(row[k]);
      }
      return row[k] === v;
    });

  return {
    chatGroup: {
      async findFirst({ where }: any) { return groups.find((g) => match(g as any, where)) ?? null; },
      async create({ data }: any) {
        const g = { id: `g${seq++}`, projectId: data.projectId ?? null, name: data.name, kind: data.kind };
        groups.push(g);
        return g;
      },
    },
    chatTopic: {
      async findMany({ where }: any) { return topics.filter((t) => match(t as any, where)); },
      async findFirst({ where }: any) { return topics.find((t) => match(t as any, where)) ?? null; },
      async findUnique({ where }: any) { return topics.find((t) => match(t as any, where)) ?? null; },
      async create({ data }: any) {
        const t: TopicRecord = { id: `t${seq++}`, closedAt: null, ...data };
        topics.push(t);
        return t;
      },
      async update({ where, data }: any) {
        const t = topics.find((x) => x.id === where.id)!;
        Object.assign(t, data);
        return t;
      },
    },
    chatMessage: {
      async findMany({ where }: any) { return messages.filter((m) => match(m as any, where)); },
      async create({ data }: any) {
        const m: TopicMessageRecord = {
          id: `m${seq++}`,
          createdAt: new Date(),
          replyToId: null,
          internal: false,
          ...data,
        };
        messages.push(m);
        return m;
      },
    },
  };
}

async function run(): Promise<void> {
  const db = createMemoryDb();
  const { groupId, topics } = await ensureProjectChatGroup(db, {
    projectId: 'p1',
    projectName: 'ЦПД Очаг',
    memberIds: ['u-ovik', 'u-asutp', 'u-coord'],
    departments: [{ id: 'd-asutp', code: 'АСУТП' }, { id: 'd-ovik', code: 'ОВиК' }],
    hasDesigner: true,
  });
  assert.equal(topics.length, 4);

  const ovikUser: TopicViewer = { id: 'u-ovik', role: 'engineer', departmentId: 'd-ovik', isProjectMember: true };
  const asutpUser: TopicViewer = { id: 'u-asutp', role: 'engineer', departmentId: 'd-asutp', isProjectMember: true };
  const coord: TopicViewer = { id: 'u-coord', role: 'coordinator', isCoordinator: true, isProjectMember: true };
  const designer: TopicViewer = { id: 'u-des', role: 'designer', isProjectMember: true };
  const assignedEng: TopicViewer = { id: 'u-ext', role: 'engineer', isProjectMember: false, assignedRequestIds: new Set(['r12']) };

  const asutpTopic = topics.find((t) => t.hashtag === '#АСУТП')!;
  await postTopicMessage(db, { topicId: asutpTopic.id, content: 'Секрет щита #срочно' }, asutpUser);

  assert.equal((await listVisibleTopics(db, groupId, ovikUser)).some((t) => t.id === asutpTopic.id), false);
  assert.equal((await searchGroupMessages(db, groupId, 'Секрет', ovikUser)).length, 0);
  assert.equal((await listVisibleTopics(db, groupId, coord)).some((t) => t.id === asutpTopic.id), true);

  const reqTopic = await ensureRequestTopic(db, { groupId, requestId: 'r12', requestNumber: 12 });
  await postTopicMessage(db, { topicId: reqTopic.id, content: 'Уточнить расход #ОВиК' }, ovikUser);
  await postTopicMessage(db, { topicId: reqTopic.id, content: 'Внутренняя заметка ВЕЗА', internal: true }, coord);

  assert.equal((await listTopicMessages(db, reqTopic.id, designer)).length, 1);
  assert.equal((await searchGroupMessages(db, groupId, 'Внутренняя', designer)).length, 0);
  assert.equal((await listTopicMessages(db, reqTopic.id, assignedEng)).length, 2);
  await assert.rejects(() => postTopicMessage(db, { topicId: reqTopic.id, content: 'x', internal: true }, designer), TopicAccessError);

  const ovikTopic = topics.find((t) => t.hashtag === '#ОВиК')!;
  const ovikMsgs = await listTopicMessages(db, ovikTopic.id, ovikUser);
  assert.equal(ovikMsgs.some((m) => m.content.includes('Упомянуто в теме')), true);

  await closeRequestTopic(db, { requestId: 'r12', systemSenderId: 'sys' });
  const afterClose = await listTopicMessages(db, reqTopic.id, designer);
  assert.equal(afterClose.at(-1)?.content, 'Заявка закрыта');
  await assert.rejects(() => postTopicMessage(db, { topicId: reqTopic.id, content: 'после закрытия' }, designer), TopicAccessError);

  const revoked: TopicViewer = { ...ovikUser, isProjectMember: false };
  assert.equal((await listVisibleTopics(db, groupId, revoked)).length, 0);
  console.log('TEST_CHAT_TOPICS_ALL_PASSED');
}

run().catch((e) => { console.error(e); process.exit(1); });
