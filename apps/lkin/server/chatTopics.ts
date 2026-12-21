import { isVezaRole, parseHashtags, visibleTo, type Role, type Viewer } from '@veza/core';

export type TopicKind = 'department' | 'designer' | 'request' | 'general';
export type TopicVisibility = 'all' | 'veza_only';

export interface TopicRecord {
  id: string;
  groupId: string;
  kind: TopicKind | string;
  departmentId: string | null;
  requestId: string | null;
  requestNumber: number | null;
  title: string;
  hashtag: string;
  visibility: TopicVisibility | string;
  closedAt: Date | null;
  order: number;
}

export interface TopicMessageRecord {
  id: string;
  content: string;
  senderId: string;
  chatGroupId: string | null;
  topicId: string | null;
  internal: boolean;
  replyToId: string | null;
  createdAt: Date;
}

export interface TopicViewer extends Viewer {
  role: Role;
  departmentId?: string | null;
  isCoordinator?: boolean;
  isProjectMember: boolean;
  assignedRequestIds?: ReadonlySet<string>;
}

export interface DepartmentSpec {
  id: string;
  code: string;
  title?: string;
}

export interface ChatTopicsDb {
  chatGroup: {
    findFirst(args: Record<string, unknown>): Promise<{ id: string; projectId: string | null; name: string; kind: string } | null>;
    create(args: Record<string, unknown>): Promise<{ id: string; projectId: string | null; name: string; kind: string }>;
  };
  chatTopic: {
    findMany(args: Record<string, unknown>): Promise<TopicRecord[]>;
    findFirst(args: Record<string, unknown>): Promise<TopicRecord | null>;
    findUnique(args: Record<string, unknown>): Promise<TopicRecord | null>;
    create(args: Record<string, unknown>): Promise<TopicRecord>;
    update(args: Record<string, unknown>): Promise<TopicRecord>;
  };
  chatMessage: {
    findMany(args: Record<string, unknown>): Promise<TopicMessageRecord[]>;
    create(args: Record<string, unknown>): Promise<TopicMessageRecord>;
  };
}

export class TopicAccessError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message);
  }
}

export function canViewTopic(topic: TopicRecord, viewer: TopicViewer): boolean {
  const vis = topic.visibility === 'all' || topic.visibility === 'veza_only' ? topic.visibility : null;
  if (!vis) return false;
  if (!visibleTo({ visibility: vis, actor: { id: 'system', role: 'system' } }, viewer)) return false;

  const assigned = topic.kind === 'request' && !!topic.requestId && !!viewer.assignedRequestIds?.has(topic.requestId);
  if (!viewer.isProjectMember && !assigned) return false;

  if (topic.kind === 'department') {
    if (!isVezaRole(viewer.role)) return false;
    if (viewer.isCoordinator) return true;
    return !!topic.departmentId && viewer.departmentId === topic.departmentId;
  }
  return true;
}

export function canViewMessage(msg: TopicMessageRecord, topic: TopicRecord, viewer: TopicViewer): boolean {
  if (!canViewTopic(topic, viewer)) return false;
  const vis = msg.internal ? 'veza_only' : topic.visibility === 'all' ? 'all' : 'veza_only';
  return visibleTo({ visibility: vis, actor: { id: msg.senderId, role: 'system' } }, viewer);
}

async function ensureTopic(
  db: ChatTopicsDb,
  data: Omit<TopicRecord, 'id' | 'closedAt'>,
): Promise<TopicRecord> {
  const existing = await db.chatTopic.findFirst({
    where: { groupId: data.groupId, hashtag: data.hashtag },
  });
  return existing ?? db.chatTopic.create({ data });
}

export async function ensureProjectChatGroup(
  db: ChatTopicsDb,
  params: {
    projectId: string;
    projectName: string;
    memberIds: readonly string[];
    departments: readonly DepartmentSpec[];
    hasDesigner: boolean;
  },
): Promise<{ groupId: string; topics: TopicRecord[] }> {
  let group = await db.chatGroup.findFirst({ where: { projectId: params.projectId, kind: 'project' } });
  if (!group) {
    group = await db.chatGroup.create({
      data: {
        name: params.projectName,
        type: 'PROJECT',
        kind: 'project',
        projectId: params.projectId,
        members: { connect: params.memberIds.map((id) => ({ id })) },
      },
    });
  }

  const topics: TopicRecord[] = [];
  topics.push(
    await ensureTopic(db, {
      groupId: group.id,
      kind: 'general',
      departmentId: null,
      requestId: null,
      requestNumber: null,
      title: 'Общее',
      hashtag: '#Общее',
      visibility: 'veza_only',
      order: 0,
    }),
  );

  let order = 1;
  for (const dep of params.departments) {
    topics.push(
      await ensureTopic(db, {
        groupId: group.id,
        kind: 'department',
        departmentId: dep.id,
        requestId: null,
        requestNumber: null,
        title: dep.title ?? dep.code,
        hashtag: `#${dep.code}`,
        visibility: 'veza_only',
        order: order++,
      }),
    );
  }

  if (params.hasDesigner) {
    topics.push(
      await ensureTopic(db, {
        groupId: group.id,
        kind: 'designer',
        departmentId: null,
        requestId: null,
        requestNumber: null,
        title: 'Проектировщик',
        hashtag: '#Проектировщик',
        visibility: 'all',
        order: 100,
      }),
    );
  }

  return { groupId: group.id, topics };
}

export async function ensureRequestTopic(
  db: ChatTopicsDb,
  params: { groupId: string; requestId: string; requestNumber: number; title?: string },
): Promise<TopicRecord> {
  const hashtag = `#З-${params.requestNumber}`;
  return ensureTopic(db, {
    groupId: params.groupId,
    kind: 'request',
    departmentId: null,
    requestId: params.requestId,
    requestNumber: params.requestNumber,
    title: params.title ?? `Заявка ${hashtag}`,
    hashtag,
    visibility: 'all',
    order: 200 + params.requestNumber,
  });
}

export async function closeRequestTopic(
  db: ChatTopicsDb,
  params: { requestId: string; systemSenderId: string; at?: Date },
): Promise<TopicRecord | null> {
  const topic = await db.chatTopic.findFirst({ where: { requestId: params.requestId, kind: 'request' } });
  if (!topic) return null;
  if (topic.closedAt) return topic;

  await db.chatMessage.create({
    data: {
      chatGroupId: topic.groupId,
      topicId: topic.id,
      senderId: params.systemSenderId,
      content: 'Заявка закрыта',
      internal: false,
    },
  });
  return db.chatTopic.update({
    where: { id: topic.id },
    data: { closedAt: params.at ?? new Date() },
  });
}

export async function listVisibleTopics(
  db: ChatTopicsDb,
  groupId: string,
  viewer: TopicViewer,
): Promise<TopicRecord[]> {
  const rows = await db.chatTopic.findMany({ where: { groupId }, orderBy: { order: 'asc' } });
  return rows
    .filter((t) => canViewTopic(t, viewer))
    .sort((a, b) => Number(!!a.closedAt) - Number(!!b.closedAt) || a.order - b.order);
}

export async function listTopicMessages(
  db: ChatTopicsDb,
  topicId: string,
  viewer: TopicViewer,
  limit = 50,
): Promise<TopicMessageRecord[]> {
  const topic = await db.chatTopic.findUnique({ where: { id: topicId } });
  if (!topic || !canViewTopic(topic, viewer)) throw new TopicAccessError(403, 'Нет доступа к теме');

  const rows = await db.chatMessage.findMany({
    where: { topicId, ...(isVezaRole(viewer.role) ? {} : { internal: false }) },
    orderBy: { createdAt: 'asc' },
    take: Math.min(Math.max(limit, 1), 200),
  });
  // Удалённое «у всех» в LK-in (M1, deletedAt) — пустая строка; наружу не отдаём (M2)
  return rows.filter((m) => !(m as { deletedAt?: unknown }).deletedAt && canViewMessage(m, topic, viewer));
}

export async function postTopicMessage(
  db: ChatTopicsDb,
  params: { topicId: string; content: string; internal?: boolean; replyToId?: string | null; systemSenderId?: string },
  viewer: TopicViewer,
): Promise<TopicMessageRecord> {
  const topic = await db.chatTopic.findUnique({ where: { id: params.topicId } });
  if (!topic || !canViewTopic(topic, viewer)) throw new TopicAccessError(403, 'Нет доступа к теме');
  if (topic.closedAt) throw new TopicAccessError(409, 'Тема закрыта на запись');

  const internal = Boolean(params.internal);
  if (internal && !isVezaRole(viewer.role)) throw new TopicAccessError(403, 'Заметки доступны только сотрудникам ВЕЗА');

  const created = await db.chatMessage.create({
    data: {
      chatGroupId: topic.groupId,
      topicId: topic.id,
      senderId: viewer.id,
      content: params.content,
      internal,
      replyToId: params.replyToId ?? null,
    },
  });

  if (!internal && isVezaRole(viewer.role)) {
    const groupTopics = await db.chatTopic.findMany({ where: { groupId: topic.groupId } });
    const deptTopics = groupTopics.filter((t) => t.kind === 'department' && t.id !== topic.id);
    const codes = deptTopics.map((t) => t.hashtag.replace(/^#/, ''));
    const mentioned = new Set(
      parseHashtags(params.content, codes)
        .filter((m): m is { ref: { kind: 'department'; code: string }; start: number; end: number } => m.ref.kind === 'department')
        .map((m) => m.ref.code.toLowerCase()),
    );
    for (const target of deptTopics) {
      if (!mentioned.has(target.hashtag.replace(/^#/, '').toLowerCase()) || target.closedAt) continue;
      await db.chatMessage.create({
        data: {
          chatGroupId: topic.groupId,
          topicId: target.id,
          senderId: params.systemSenderId ?? viewer.id,
          content: `Упомянуто в теме «${topic.title}»`,
          internal: false,
          replyToId: created.id,
        },
      });
    }
  }
  return created;
}

export async function searchGroupMessages(
  db: ChatTopicsDb,
  groupId: string,
  query: string,
  viewer: TopicViewer,
): Promise<TopicMessageRecord[]> {
  const topics = await listVisibleTopics(db, groupId, viewer);
  if (!topics.length) return [];
  const topicById = new Map(topics.map((t) => [t.id, t]));
  const needle = query.trim().toLowerCase();
  if (!needle) return [];

  const rows = await db.chatMessage.findMany({
    where: {
      chatGroupId: groupId,
      topicId: { in: [...topicById.keys()] },
      ...(isVezaRole(viewer.role) ? {} : { internal: false }),
    },
    orderBy: { createdAt: 'desc' },
  });
  return rows.filter((m) => {
    const t = m.topicId ? topicById.get(m.topicId) : undefined;
    return !!t && !(m as { deletedAt?: unknown }).deletedAt && canViewMessage(m, t, viewer) && m.content.toLowerCase().includes(needle);
  });
}
