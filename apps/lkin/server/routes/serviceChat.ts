import type { Express, Response } from 'express';
import { stripInternal, type ActorRef, type DomainEvent } from '@veza/core';
import {
  canViewTopic,
  listTopicMessages,
  listVisibleTopics,
  postTopicMessage,
  TopicAccessError,
  type ChatTopicsDb,
  type TopicMessageRecord,
  type TopicRecord,
  type TopicViewer,
} from '../chatTopics';
import { requireService, type ServiceKeyStore, type ServiceRequest } from '../service/keys';
import type { ServiceOutbox } from '../service/outbox';

export type StaffNameMode = 'initials' | 'veza_only';

export interface ServiceChatAttachment {
  fileId: string;
  name: string;
  size: number;
  storagePath?: string;
}

export type ServiceChatRequest =
  | { op: 'topics'; projectIds: string[] }
  | { op: 'messages'; topicId: string; before?: string; limit?: number }
  | {
      op: 'send';
      topicId: string;
      text: string;
      attachments?: ServiceChatAttachment[];
      internal?: boolean;
      designerName?: string;
      orgName?: string;
    }
  | { op: 'markRead'; topicId: string; messageId: string };

export interface PublicTopicDto {
  id: string;
  projectId: string;
  kind: 'designer' | 'request';
  requestId: string | null;
  requestNumber: number | null;
  title: string;
  hashtag: string;
  visibility: 'all';
  closedAt: string | null;
  order: number;
}

export interface PublicMessageDto {
  id: string;
  topicId: string;
  senderId: string;
  senderKind: 'designer' | 'veza' | 'system';
  senderLabel: string;
  external: boolean;
  content: string;
  replyToId: string | null;
  createdAt: string;
}

export interface ServiceChatResult {
  status: number;
  body: Record<string, unknown>;
}

export interface StaffNameInfo {
  firstName: string;
  patronymic?: string | null;
}

export interface ServiceChatDeps {
  db: ChatTopicsDb;
  outbox: Pick<ServiceOutbox, 'enqueue'>;
  getAllowedProjectIds: (userId: string, orgId: string) => Promise<ReadonlySet<string>>;
  resolveStaffName?: (senderId: string) => Promise<StaffNameInfo | null>;
  getStaffNameMode?: () => StaffNameMode;
  onMarkRead?: (params: { userId: string; topicId: string; messageId: string }) => Promise<void>;
  now?: () => Date;
}

const MAX_LIMIT = 50;

export function formatVezaAuthor(info: StaffNameInfo | null, mode: StaffNameMode): string {
  if (mode === 'veza_only' || !info?.firstName.trim()) return 'ВЕЗА';
  const patr = info.patronymic?.trim();
  const initial = patr ? ` ${patr[0].toUpperCase()}.` : '';
  return `ВЕЗА · ${info.firstName.trim()}${initial}`;
}

function formatDesignerAuthor(userId: string, designerName?: string, orgName?: string): string {
  const name = designerName?.trim() || userId;
  const org = orgName?.trim();
  return org ? `${name} · ${org}` : name;
}

function makeDesignerViewer(userId: string, isProjectMember: boolean): TopicViewer {
  return { id: userId, role: 'designer', isProjectMember };
}

async function resolveTopicWithProject(
  db: ChatTopicsDb,
  topicId: string,
  allowedProjects: ReadonlySet<string>,
): Promise<{ topic: TopicRecord; projectId: string } | null> {
  const topic = await db.chatTopic.findUnique({ where: { id: topicId } });
  if (!topic || topic.visibility !== 'all') return null;
  if (topic.kind !== 'designer' && topic.kind !== 'request') return null;
  const group = await db.chatGroup.findFirst({ where: { id: topic.groupId, kind: 'project' } });
  if (!group?.projectId || !allowedProjects.has(group.projectId)) return null;
  return { topic, projectId: group.projectId };
}

function toPublicTopic(topic: TopicRecord, projectId: string): PublicTopicDto {
  return stripInternal({
    id: topic.id,
    projectId,
    kind: topic.kind === 'request' ? 'request' : 'designer',
    requestId: topic.requestId,
    requestNumber: topic.requestNumber,
    title: topic.title,
    hashtag: topic.hashtag,
    visibility: 'all',
    closedAt: topic.closedAt ? topic.closedAt.toISOString() : null,
    order: topic.order,
  });
}

async function toPublicMessage(
  msg: TopicMessageRecord,
  designerId: string,
  deps: ServiceChatDeps,
  designerLabel?: string,
): Promise<PublicMessageDto> {
  const isDesigner = msg.senderId === designerId || msg.senderId.startsWith('designer:');
  const isSystem = msg.senderId === 'system' || msg.senderId === 'sys';
  let senderLabel = 'ВЕЗА';
  let senderKind: PublicMessageDto['senderKind'] = 'veza';

  if (isDesigner) {
    senderKind = 'designer';
    senderLabel = designerLabel ?? msg.senderId;
  } else if (isSystem) {
    senderKind = 'system';
    senderLabel = 'Система';
  } else {
    const mode = deps.getStaffNameMode?.() ?? 'initials';
    const staffInfo = deps.resolveStaffName ? await deps.resolveStaffName(msg.senderId) : null;
    senderLabel = formatVezaAuthor(staffInfo, mode);
  }

  return stripInternal({
    id: msg.id,
    topicId: msg.topicId ?? '',
    senderId: isDesigner ? designerId : isSystem ? 'system' : 'veza',
    senderKind,
    senderLabel,
    external: isDesigner,
    content: msg.content,
    replyToId: msg.replyToId,
    createdAt: msg.createdAt.toISOString(),
  });
}

export async function handleServiceChat(
  deps: ServiceChatDeps,
  actor: ActorRef,
  rawBody: unknown,
): Promise<ServiceChatResult> {
  if (actor.kind !== 'designer') {
    return { status: 403, body: { ok: false, code: 'FORBIDDEN', message: 'Доступно только проектировщику.' } };
  }
  if (!rawBody || typeof rawBody !== 'object') {
    return { status: 400, body: { ok: false, code: 'VALIDATION', message: 'Некорректное тело запроса.' } };
  }

  const req = rawBody as Partial<ServiceChatRequest>;
  const allowedProjects = await deps.getAllowedProjectIds(actor.userId, actor.orgId);
  const viewer = makeDesignerViewer(actor.userId, true);

  try {
    if (req.op === 'topics') {
      const requested = Array.isArray(req.projectIds) ? req.projectIds.filter((id): id is string => typeof id === 'string') : [];
      const projectIds = requested.filter((id) => allowedProjects.has(id));
      const topics: PublicTopicDto[] = [];

      for (const projectId of projectIds) {
        const group = await deps.db.chatGroup.findFirst({ where: { projectId, kind: 'project' } });
        if (!group) continue;
        const visible = await listVisibleTopics(deps.db, group.id, viewer);
        for (const t of visible) {
          if (t.visibility === 'all' && (t.kind === 'designer' || t.kind === 'request')) {
            topics.push(toPublicTopic(t, projectId));
          }
        }
      }
      return { status: 200, body: { ok: true, topics } };
    }

    if (req.op === 'messages') {
      if (typeof req.topicId !== 'string' || !req.topicId) {
        return { status: 400, body: { ok: false, code: 'VALIDATION', message: 'Укажите topicId.' } };
      }
      const resolved = await resolveTopicWithProject(deps.db, req.topicId, allowedProjects);
      if (!resolved || !canViewTopic(resolved.topic, viewer)) {
        return { status: 403, body: { ok: false, code: 'FORBIDDEN', message: 'Нет доступа к теме.' } };
      }

      const limit = Math.min(Math.max(Number(req.limit) || MAX_LIMIT, 1), MAX_LIMIT);
      const beforeTs = typeof req.before === 'string' ? Date.parse(req.before) : NaN;
      const allVisible = await listTopicMessages(deps.db, resolved.topic.id, viewer, 200);
      const filtered = allVisible
        .filter((m) => !m.internal)
        .filter((m) => (Number.isFinite(beforeTs) ? m.createdAt.getTime() < beforeTs : true))
        .slice(-limit);

      const messages = await Promise.all(filtered.map((m) => toPublicMessage(m, actor.userId, deps)));
      return { status: 200, body: { ok: true, topicId: resolved.topic.id, messages } };
    }

    if (req.op === 'send') {
      if (req.internal) {
        return { status: 403, body: { ok: false, code: 'FORBIDDEN', message: 'Внутренние заметки недоступны проектировщику.' } };
      }
      if (typeof req.topicId !== 'string' || typeof req.text !== 'string' || !req.text.trim()) {
        return { status: 400, body: { ok: false, code: 'VALIDATION', message: 'Укажите topicId и текст сообщения.' } };
      }
      const resolved = await resolveTopicWithProject(deps.db, req.topicId, allowedProjects);
      if (!resolved || !canViewTopic(resolved.topic, viewer)) {
        return { status: 403, body: { ok: false, code: 'FORBIDDEN', message: 'Нет доступа к теме.' } };
      }
      if (resolved.topic.closedAt) {
        return { status: 409, body: { ok: false, code: 'TOPIC_CLOSED', message: 'Тема закрыта на запись.' } };
      }

      const created = await postTopicMessage(
        deps.db,
        { topicId: resolved.topic.id, content: req.text.trim(), internal: false },
        viewer,
      );
      const authorLabel = formatDesignerAuthor(actor.userId, req.designerName, req.orgName);
      const attachments = Array.isArray(req.attachments) ? req.attachments : [];

      const event: DomainEvent = {
        type: 'message.sent',
        actor: { id: actor.userId, role: 'designer' },
        at: (deps.now?.() ?? new Date()).toISOString(),
        projectId: resolved.projectId,
        subject: { kind: 'message', id: created.id },
        visibility: 'all',
        payload: {
          topicId: resolved.topic.id,
          topic: 'all',
          topicKind: resolved.topic.kind,
          requestId: resolved.topic.requestId,
          authorLabel,
          external: true,
          attachmentsCount: attachments.length,
        },
      };
      deps.outbox.enqueue(event);

      const message = await toPublicMessage(created, actor.userId, deps, authorLabel);
      return { status: 200, body: { ok: true, message } };
    }

    if (req.op === 'markRead') {
      if (typeof req.topicId !== 'string' || typeof req.messageId !== 'string' || !req.topicId || !req.messageId) {
        return { status: 400, body: { ok: false, code: 'VALIDATION', message: 'Укажите topicId и messageId.' } };
      }
      const resolved = await resolveTopicWithProject(deps.db, req.topicId, allowedProjects);
      if (!resolved || !canViewTopic(resolved.topic, viewer)) {
        return { status: 403, body: { ok: false, code: 'FORBIDDEN', message: 'Нет доступа к теме.' } };
      }
      await deps.onMarkRead?.({ userId: actor.userId, topicId: resolved.topic.id, messageId: req.messageId });
      return { status: 200, body: { ok: true } };
    }

    return { status: 400, body: { ok: false, code: 'VALIDATION', message: 'Неизвестная операция.' } };
  } catch (err) {
    if (err instanceof TopicAccessError) {
      return { status: err.status, body: { ok: false, code: 'ACCESS_ERROR', message: err.message } };
    }
    throw err;
  }
}

export function registerServiceChatRoute(
  app: Express,
  keyStore: ServiceKeyStore,
  deps: ServiceChatDeps,
): void {
  const guard = requireService('lkout_to_lkin', keyStore);
  app.post('/api/service/chat', guard, async (req: ServiceRequest, res: Response) => {
    const result = await handleServiceChat(deps, req.serviceActor!, req.body);
    res.status(result.status).json(result.body);
  });
}
