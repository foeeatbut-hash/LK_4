// Переписка проектировщиков для сотрудников ВЕЗА: /api/staff/threads/*.
// Список тем с сообщениями, чтение, ответ и отметка «прочитано».
import type { IncomingMessage, ServerResponse } from 'node:http';
import { appendThreadMessage, prepareThread } from '../../src/api/chat';
import { getDb } from '../../src/api/mockDb';
import type { ChatMessage, ChatThread } from '../../src/types/hvac';
import { MAX_TEXT_LENGTH } from '../chatModel';
import { attachmentFileId, extractAttachments, isExternalLinkAttachment, sendChatFile, type RawChatMsg } from './chatFiles';
import { readStaffJson, recordStaffEvent, sendStaffJson, toCoreRole, type StaffActor, type StaffContext } from './events';

const PAGE = 200;
const MAX_LIST = 300;

type Db = ReturnType<typeof getDb>;
type ThreadKind = 'support' | 'discussion' | 'request' | 'project';

const kindOf = (t: ChatThread): ThreadKind => t.topicKind ?? (t.requestId ? 'request' : 'project');

/** Обычные сообщения: без удалённых и служебных строк. */
const liveMessages = (t: ChatThread): ChatMessage[] => t.messages.filter((m) => !m.deletedAt && m.kind !== 'system');

function unreadOf(t: ChatThread): number {
  const read = t.vezaReadSeq ?? 0;
  return liveMessages(t).filter((m) => m.sender === 'user' && (m.seq ?? 0) > read).length;
}

/** Ждёт ответа: последним в теме написал проектировщик. Внутренние заметки ответом не считаются. */
function isWaiting(t: ChatThread): boolean {
  if (t.closedAt) return false;
  return liveMessages(t).filter((m) => !m.internal).at(-1)?.sender === 'user';
}

function summaryOf(db: Db, t: ChatThread) {
  const project = db.projects.find((p) => p.id === t.projectId);
  const last = liveMessages(t).at(-1);
  const files = last ? extractAttachments(last as unknown as RawChatMsg) : [];
  return {
    id: t.id,
    kind: kindOf(t),
    subject: t.subject,
    projectId: t.projectId,
    projectName: project?.name ?? '',
    orgName: db.organizations.find((o) => o.id === project?.orgId)?.name ?? '',
    requestId: t.requestId ?? null,
    requestCode: db.requests.find((r) => r.id === t.requestId)?.code ?? null,
    updatedAt: last?.timestamp ?? t.updatedAt,
    unread: unreadOf(t),
    waiting: isWaiting(t),
    closed: Boolean(t.closedAt),
    last: last
      ? {
          authorName: last.authorName,
          fromStaff: last.sender === 'veza',
          text: (last.text.replace(/\s+/g, ' ').trim() || files[0]?.label || 'Вложение').slice(0, 160),
        }
      : null,
  };
}

function messageView(m: ChatMessage) {
  return {
    id: m.id,
    seq: m.seq ?? 0,
    fromStaff: m.sender === 'veza',
    authorName: m.authorName,
    at: m.timestamp,
    text: m.deletedAt ? '' : m.text,
    deleted: Boolean(m.deletedAt),
    edited: Boolean(m.editedAt),
    internal: Boolean(m.internal),
    system: m.kind === 'system',
    files: m.deletedAt
      ? []
      : extractAttachments(m as unknown as RawChatMsg)
          .filter((a) => a.type !== 'request' && a.type !== 'calculation')
          .map((a) => ({
            id: attachmentFileId(a) ?? '',
            name: a.label || a.name || 'Файл',
            size: Number(a.size ?? 0),
            // Файл, который лежит в папке проекта LKIN, отсюда не скачивается
            storage: isExternalLinkAttachment(a) ? 'link' : (a as { storage?: string }).storage === 'lkin' ? 'lkin' : 'chat',
            url: isExternalLinkAttachment(a) ? a.externalUrl : undefined,
          })),
  };
}

const notFound = (res: ServerResponse) =>
  sendStaffJson(res, 404, { ok: false, code: 'NOT_FOUND', message: 'Переписка не найдена.' });

export async function handleStaffThreads(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  actor: StaffActor,
  ctx: StaffContext,
): Promise<void> {
  const db = getDb();

  if (url.pathname === '/api/staff/threads') {
    if (req.method !== 'GET') {
      sendStaffJson(res, 405, { ok: false, code: 'METHOD_NOT_ALLOWED', message: 'Ожидается GET.' });
      return;
    }
    const filter = url.searchParams.get('filter') ?? 'all';
    const q = (url.searchParams.get('q') ?? '').trim().toLowerCase();
    db.threads.forEach(prepareThread);
    const all = db.threads.filter((t) => liveMessages(t).length > 0).map((t) => summaryOf(db, t));
    const items = all
      .filter((t) => filter !== 'waiting' || t.waiting)
      .filter((t) => filter !== 'support' || t.kind === 'support')
      .filter((t) => !q || [t.subject, t.projectName, t.orgName, t.requestCode ?? ''].some((v) => v.toLowerCase().includes(q)))
      .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
    sendStaffJson(res, 200, {
      ok: true,
      items: items.slice(0, MAX_LIST),
      total: items.length,
      waiting: all.filter((t) => t.waiting).length,
    });
    return;
  }

  const match = url.pathname.match(/^\/api\/staff\/threads\/([^/]+)(?:\/(reply|read|files)(?:\/([^/]+))?)?$/);
  let threadId = '';
  let fileId = '';
  try {
    threadId = decodeURIComponent(match?.[1] ?? '');
    fileId = decodeURIComponent(match?.[3] ?? '');
  } catch {
    sendStaffJson(res, 400, { ok: false, code: 'VALIDATION', message: 'Некорректный адрес.' });
    return;
  }
  const action = match?.[2];
  const thread = db.threads.find((t) => t.id === threadId);
  if (!match || !thread) return notFound(res);
  prepareThread(thread);

  if (action === 'files' && req.method === 'GET' && fileId) {
    sendChatFile(res, [thread], fileId);
    return;
  }

  if (!action && !match[3] && req.method === 'GET') {
    const before = Number(url.searchParams.get('before')) || Infinity;
    const older = thread.messages.filter((m) => (m.seq ?? 0) < before);
    sendStaffJson(res, 200, {
      ok: true,
      thread: summaryOf(db, thread),
      messages: older.slice(-PAGE).map(messageView),
      hasMore: older.length > PAGE,
    });
    return;
  }

  if ((action !== 'reply' && action !== 'read') || match[3] || req.method !== 'POST') return notFound(res);

  const role = toCoreRole(actor.role);
  if (!role) {
    sendStaffJson(res, 403, { ok: false, code: 'FORBIDDEN', message: 'Отвечать проектировщику может инженер или координатор.' });
    return;
  }
  const body = await readStaffJson<{ text?: unknown; clientId?: unknown; seq?: unknown }>(req, res);
  if (!body) return;

  if (action === 'read') {
    const lastSeq = thread.messages.at(-1)?.seq ?? 0;
    const seq = typeof body.seq === 'number' && Number.isFinite(body.seq) ? Math.min(body.seq, lastSeq) : 0;
    if (seq > (thread.vezaReadSeq ?? 0)) {
      thread.vezaReadSeq = seq;
      ctx.scheduleSave();
    }
    sendStaffJson(res, 200, { ok: true });
    return;
  }

  const text = typeof body.text === 'string' ? body.text.trim() : '';
  const clientId = typeof body.clientId === 'string' ? body.clientId : undefined;
  if (!text) {
    sendStaffJson(res, 400, { ok: false, code: 'VALIDATION', message: 'Напишите ответ.' });
    return;
  }
  if (text.length > MAX_TEXT_LENGTH) {
    sendStaffJson(res, 400, { ok: false, code: 'VALIDATION', message: `Ответ длиннее ${MAX_TEXT_LENGTH} знаков.` });
    return;
  }
  if (clientId !== undefined && !/^[\w-]{6,64}$/.test(clientId)) {
    sendStaffJson(res, 400, { ok: false, code: 'VALIDATION', message: 'Неверный ключ отправки.' });
    return;
  }
  // Повтор после обрыва связи: сообщение уже записано
  const sentBefore = clientId && thread.messages.find((m) => m.clientId === clientId && m.authorId === actor.staffId);
  if (sentBefore) {
    sendStaffJson(res, 200, { ok: true, message: messageView(sentBefore), duplicate: true });
    return;
  }
  if (thread.closedAt) {
    sendStaffJson(res, 409, { ok: false, code: 'CLOSED', message: 'Переписка закрыта: ответить в неё нельзя.' });
    return;
  }

  const at = new Date(ctx.now ? ctx.now() : Date.now()).toISOString();
  const msg = appendThreadMessage(thread, {
    sender: 'veza',
    authorId: actor.staffId,
    authorName: actor.name,
    authorRole: 'Инженер ВЕЗА',
    timestamp: at,
    text,
    clientId,
  });
  thread.turn = 'designer';
  thread.vezaReadSeq = msg.seq;
  thread.vezaSpecialist = actor.name;
  thread.vezaRole = 'Инженер ВЕЗА';
  recordStaffEvent(
    ctx,
    {
      type: 'message.sent',
      actor: { id: actor.staffId, role },
      at,
      projectId: thread.projectId,
      subject: { kind: 'message', id: msg.id },
      visibility: 'all',
      payload: { threadId: thread.id },
    },
    { actorName: actor.name, summary: `${actor.name}: ответ в «${thread.subject}»` },
  );
  ctx.scheduleSave();
  sendStaffJson(res, 200, { ok: true, message: messageView(msg) });
}
