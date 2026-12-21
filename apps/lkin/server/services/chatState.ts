import { getPrisma, AppError } from '../context.js';
import { ensureTables, type TableSpec } from '../ddl.js';
import { isPrivilegedUser } from '../accessPolicy.js';
import { visibleByMembers } from '../projectAccess.js';
import { canViewTopic, type TopicRecord, type TopicViewer } from '../chatTopics.js';
import { isGroupMember } from './chatAccess.js';
import { canSeeProject } from '../routes/members.js';

/**
 * Состояние Мессенджера LK_4 (M1): прочтения, упоминания, ветки, темы, закрепы.
 *
 * Всё лежит в общей базе, а не в памяти сервера. В отделе у каждого свой
 * встроенный сервер, а база одна (как у присутствия, server/presence.ts):
 * отметка прочтения, сделанная на одном компьютере, должна быть видна автору
 * на другом. Сокет до другого сервера не доходит, поэтому другие копии узнают
 * о переменах тем же опросом, которым уже догоняют новые сообщения.
 *
 * Ключ разговора — с точки зрения человека, как в индексе разговоров:
 * «group=<id>», «from=<собеседник>» (свой «from=<я>» — «Избранное»),
 * «topic=<id>» — тема группы проекта.
 */

/** Срок правки своего сообщения. Допущение M1 по макету (доска 4, «под вопросом»): 48 часов */
export const EDIT_WINDOW_MS = 48 * 60 * 60 * 1000;
/** Сколько живёт отметка «печатает…» */
export const TYPING_TTL_MS = 6000;
/** Реакции словами из макета; прежние смайлы остаются как есть */
export const WORD_REACTIONS = ['Принято', 'Согласен', 'Смотрю', 'Вопрос'] as const;
export const FOLDER_TYPES = ['project', 'group', 'channel', 'direct', 'requests'] as const;
export const FOLDERS_MAX = 20;
export const FOLDER_NAME_MAX = 40;
export const QUOTE_MAX = 500;

export type ChatKey = { kind: 'group'; id: string } | { kind: 'from'; id: string } | { kind: 'topic'; id: string };

export function parseChatKey(raw: unknown): ChatKey | null {
  const m = /^(group|from|topic)=([A-Za-z0-9_\-:.]{1,120})$/.exec(String(raw || ''));
  return m ? { kind: m[1] as ChatKey['kind'], id: m[2] } : null;
}

/** Общий ключ разговора для «печатает…»: одинаков у обоих собеседников */
export function sharedKey(me: string, key: ChatKey): string {
  if (key.kind === 'from') return `dm=${[me, key.id].sort().join(':')}`;
  return `${key.kind}=${key.id}`;
}

/** Ключ разговора, к которому относится сообщение, с точки зрения читающего */
export function chatKeyOfMessage(msg: { senderId: string; receiverId?: string | null; chatGroupId?: string | null; replyTo?: any }, me: string): string | null {
  if (msg.chatGroupId) return `group=${msg.chatGroupId}`;
  const peerOf = (a: string, b?: string | null) => (a === me ? b || null : b === me ? a : null);
  const direct = peerOf(msg.senderId, msg.receiverId);
  if (direct) return `from=${direct}`;
  const req = msg.replyTo;
  if (req) { const p = peerOf(req.senderId, req.receiverId); if (p) return `from=${p}`; }
  return null;
}

// ── Индексы новых таблиц ────────────────────────────────────────────────────

/**
 * Индексы, объявленные в схеме для Мессенджера (M2). Синхронизация схемы
 * (server/schema-sync.ts) досоздаёт таблицы, колонки и уникальные ключи, но не
 * простые @@index: на обновлённой SQLite и общей PostgreSQL их не было бы, и
 * опрос ленты раз в 12 секунд (число ответов ветки) перебирал бы всю таблицу
 * сообщений. MariaDB получает их из deploy/mariadb/lk3-to-lk4.sql. Только
 * добавление; таблиц не создаёт (existingOnly).
 */
const MESSENGER_INDEXES: TableSpec[] = [
  { table: 'ChatMessage', existingOnly: true, cols: [{ name: 'id', kind: 'text', pk: true }, { name: 'threadRootId', kind: 'text', indexed: true }], indexes: [{ name: 'ChatMessage_threadRootId_idx', cols: ['threadRootId'] }] },
  { table: 'ChatRead', existingOnly: true, cols: [{ name: 'id', kind: 'text', pk: true }, { name: 'chatKey', kind: 'text', notNull: true, indexed: true }], indexes: [{ name: 'ChatRead_chatKey_idx', cols: ['chatKey'] }] },
  { table: 'ChatFolder', existingOnly: true, cols: [{ name: 'id', kind: 'text', pk: true }, { name: 'userId', kind: 'text', notNull: true, indexed: true }], indexes: [{ name: 'ChatFolder_userId_idx', cols: ['userId'] }] },
  { table: 'ChatMention', existingOnly: true, cols: [{ name: 'id', kind: 'text', pk: true }, { name: 'userId', kind: 'text', notNull: true, indexed: true }, { name: 'createdAt', kind: 'time', notNull: true, def: 'now' }], indexes: [{ name: 'ChatMention_userId_createdAt_idx', cols: ['userId', 'createdAt'] }] },
  { table: 'ChatTyping', existingOnly: true, cols: [{ name: 'id', kind: 'text', pk: true }, { name: 'chatKey', kind: 'text', notNull: true, indexed: true }, { name: 'at', kind: 'time', notNull: true, def: 'now' }], indexes: [{ name: 'ChatTyping_chatKey_at_idx', cols: ['chatKey', 'at'] }] },
];
const indexesTried = new WeakSet<object>();

/** Досоздать индексы один раз на базу; запрос не ждёт и не падает из-за них */
export function ensureMessengerIndexes(): void {
  let prisma: any;
  try { prisma = getPrisma(); } catch { return; }
  if (!prisma || indexesTried.has(prisma)) return;
  indexesTried.add(prisma);
  void ensureTables(prisma, MESSENGER_INDEXES, (m) => console.error('[Мессенджер] индексы:', m)).catch(() => {});
}

// ── Упоминания ──────────────────────────────────────────────────────────────

export interface MentionCandidate { id: string; name: string; departmentId?: string | null }
export interface MentionDepartment { id: string; name: string; shortName?: string | null }

const lc = (s: string) => s.toLocaleLowerCase('ru-RU');
const boundary = (text: string, end: number) => end >= text.length || !/[\p{L}\p{N}_]/u.test(text[end]);

/**
 * Кого упоминает текст. «@Имя Фамилия» — человек (ровно его имя в программе),
 * «@ОВ» — отдел (краткое или полное название), «@все» — все участники.
 * Автор сам себя не упоминает. Чистая функция: проверяется без базы.
 */
export function findMentions(content: string, members: MentionCandidate[], departments: MentionDepartment[], senderId: string): Array<{ userId: string; kind: 'user' | 'department' | 'all' }> {
  const text = lc(String(content || ''));
  if (!text.includes('@')) return [];
  const found = new Map<string, 'user' | 'department' | 'all'>();
  const has = (label: string) => {
    const needle = `@${lc(label)}`;
    let at = text.indexOf(needle);
    while (at >= 0) {
      const before = at === 0 || !/[\p{L}\p{N}_]/u.test(text[at - 1]);
      if (before && boundary(text, at + needle.length)) return true;
      at = text.indexOf(needle, at + 1);
    }
    return false;
  };
  const others = members.filter((m) => m.id !== senderId);
  // Сначала люди: у человека и отдела может совпасть начало, но имя длиннее
  for (const m of others) if (m.name && m.name.trim().length > 1 && has(m.name.trim())) found.set(m.id, 'user');
  for (const d of departments) {
    const labels = [d.shortName, d.name].filter((x): x is string => !!x && x.trim().length > 1);
    if (!labels.some((l) => has(l.trim()))) continue;
    for (const m of others) if (m.departmentId === d.id && !found.has(m.id)) found.set(m.id, 'department');
  }
  if (has('все')) for (const m of others) if (!found.has(m.id)) found.set(m.id, 'all');
  return [...found.entries()].map(([userId, kind]) => ({ userId, kind }));
}

// ── Папки ────────────────────────────────────────────────────────────────────

export interface FolderRules { include: string[]; exclude: string[]; types: string[] }

/** Правила своей папки: только известные виды и ключи разговоров, без мусора и раздувания */
export function cleanFolderRules(raw: unknown): FolderRules {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const keys = (v: unknown) => [...new Set((Array.isArray(v) ? v : []).map(String).filter((k) => !!parseChatKey(k)))].slice(0, 500);
  const types = [...new Set((Array.isArray(src.types) ? src.types : []).map(String).filter((t) => (FOLDER_TYPES as readonly string[]).includes(t)))];
  return { include: keys(src.include), exclude: keys(src.exclude), types };
}

export function cleanFolderName(raw: unknown): string {
  const name = String(raw ?? '').replace(/\s+/g, ' ').trim();
  if (!name) throw new AppError(400, 'Назовите папку');
  if (name.length > FOLDER_NAME_MAX) throw new AppError(400, `Название папки — до ${FOLDER_NAME_MAX} знаков`);
  return name;
}

// ── Участие в разговоре по ключу ──────────────────────────────────────────────

/** Может ли человек держать настройку, черновик или отметку у этого разговора */
export async function mayUseChatKey(me: string, key: ChatKey): Promise<boolean> {
  const prisma = getPrisma();
  if (key.kind === 'group') return isGroupMember(me, key.id);
  if (key.kind === 'topic') {
    const topic = await prisma.chatTopic.findUnique({ where: { id: key.id } });
    if (!topic || !(await isGroupMember(me, topic.groupId))) return false;
    return canViewTopic(topic as TopicRecord, await topicViewer(me));
  }
  if (key.id === me) return true; // «Избранное»
  const peer = await prisma.user.findUnique({ where: { id: key.id }, select: { id: true, role: true } });
  return !!peer && peer.role !== 'SERVICE';
}

/** Как сотрудник LK-in выглядит для правил тем (server/chatTopics.ts): всегда сторона ВЕЗА */
export async function topicViewer(me: string): Promise<TopicViewer> {
  const user = await getPrisma().user.findUnique({ where: { id: me }, select: { role: true, departmentId: true } });
  return viewerOf(me, user);
}

function viewerOf(id: string, user: { role?: string | null; departmentId?: string | null } | null | undefined): TopicViewer {
  const coord = isPrivilegedUser(user as any);
  return { id, role: coord ? 'coordinator' : 'engineer', departmentId: user?.departmentId || null, isCoordinator: coord, isProjectMember: true };
}

/**
 * Темы, которые человеку НЕ видны (M2). Их сообщения не отдаются нигде —
 * ни в ленте, ни в поиске, файлах, ссылках, закреплённых, ветках, отрывке
 * в списке разговоров и сокете; иначе правило ленты «Все темы» обходилось
 * любым соседним маршрутом. groupIds не задан — темы всех групп.
 */
export async function hiddenTopicIds(me: string, groupIds?: string[] | null): Promise<string[]> {
  if (groupIds && !groupIds.length) return [];
  const rows = await getPrisma().chatTopic.findMany({ where: groupIds ? { groupId: { in: groupIds } } : {} }) as TopicRecord[];
  if (!rows.length) return [];
  const viewer = await topicViewer(me);
  return rows.filter((t) => !canViewTopic(t, viewer)).map((t) => t.id);
}

/** Условие «сообщение не из скрытой темы» для where; null — скрытых тем нет */
export function outsideTopics(hidden: string[]): any | null {
  return hidden.length ? { OR: [{ topicId: null }, { topicId: { notIn: hidden } }] } : null;
}

/** Видна ли человеку тема сообщения (сообщение без темы — видно) */
export async function canSeeMessageTopic(me: string, msg: { topicId?: string | null } | null | undefined): Promise<boolean> {
  if (!msg?.topicId) return true;
  const topic = await getPrisma().chatTopic.findUnique({ where: { id: msg.topicId } });
  return !!topic && canViewTopic(topic as TopicRecord, await topicViewer(me));
}

/** Из списка людей — те, кому видна тема (для сокета, упоминаний и «Прочитали N из M») */
export async function whoSeesTopic(userIds: string[], topicId: string | null | undefined): Promise<string[]> {
  if (!topicId || !userIds.length) return userIds;
  const prisma = getPrisma();
  const topic = await prisma.chatTopic.findUnique({ where: { id: topicId } });
  if (!topic) return [];
  const users = await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, role: true, departmentId: true } });
  const byId = new Map((users as any[]).map((u) => [u.id, u]));
  return userIds.filter((id) => byId.has(id) && canViewTopic(topic as TopicRecord, viewerOf(id, byId.get(id))));
}

/** Видимые человеку темы группы; пусто — у группы тем нет */
export async function visibleTopics(me: string, groupId: string): Promise<TopicRecord[]> {
  const rows = await getPrisma().chatTopic.findMany({ where: { groupId }, orderBy: { order: 'asc' } }) as TopicRecord[];
  if (!rows.length) return [];
  const viewer = await topicViewer(me);
  return rows.filter((t) => canViewTopic(t, viewer))
    .sort((a, b) => Number(!!a.closedAt) - Number(!!b.closedAt) || a.order - b.order);
}

// ── Прочтения ────────────────────────────────────────────────────────────────

/** Поставить отметку «дочитал до» — только вперёд: старое окно не откатит новое */
export async function markRead(me: string, chatKey: string, at: Date): Promise<Date> {
  const prisma = getPrisma();
  const row = await prisma.chatRead.findUnique({ where: { userId_chatKey: { userId: me, chatKey } } });
  if (row && new Date(row.lastReadAt).getTime() >= at.getTime()) return new Date(row.lastReadAt);
  if (row) await prisma.chatRead.update({ where: { id: row.id }, data: { lastReadAt: at } });
  else {
    try { await prisma.chatRead.create({ data: { userId: me, chatKey, lastReadAt: at } }); }
    catch { await prisma.chatRead.updateMany({ where: { userId: me, chatKey, lastReadAt: { lt: at } }, data: { lastReadAt: at } }); }
  }
  return at;
}

/** Условие ленты: ответы ветки, не продублированные в ленту, в ней не стоят */
export const FEED_ONLY = { OR: [{ threadRootId: null }, { threadInFeed: true }] };

/**
 * Дополнить сообщения ленты: число ответов ветки, тема, отметки прочтения
 * своих сообщений («две галочки» в личной, «Прочитали N из M» в группе),
 * скрытые «только у меня» — убрать.
 */
export async function decorateMessages(rows: any[], me: string, ctx: { groupId?: string | null; peerId?: string | null }): Promise<any[]> {
  const prisma = getPrisma();
  if (!rows.length) return rows;
  ensureMessengerIndexes();
  const ids = rows.map((r) => r.id);
  const [hidden, threads, mentioned] = await Promise.all([
    prisma.chatHidden.findMany({ where: { userId: me, messageId: { in: ids } }, select: { messageId: true } }),
    prisma.chatMessage.groupBy({ by: ['threadRootId'], where: { threadRootId: { in: ids }, deletedAt: null }, _count: { _all: true }, _max: { createdAt: true } }),
    // Где упомянули меня (и через @отдел/@все): кнопка «@» ведёт к такому сообщению (M2)
    ctx.groupId ? prisma.chatMention.findMany({ where: { userId: me, messageId: { in: ids } }, select: { messageId: true } }) : Promise.resolve([]),
  ]);
  const mentionSet = new Set((mentioned as any[]).map((m) => m.messageId));
  const hiddenSet = new Set((hidden as any[]).map((h) => h.messageId));
  const threadOf = new Map((threads as any[]).map((t) => [t.threadRootId, { count: t._count?._all || 0, lastAt: t._max?.createdAt || null }]));
  const topicIds = [...new Set(rows.map((r) => r.topicId).filter(Boolean))];
  const topics = topicIds.length ? await prisma.chatTopic.findMany({ where: { id: { in: topicIds } }, select: { id: true, title: true, hashtag: true, kind: true } }) : [];
  const topicOf = new Map((topics as any[]).map((t) => [t.id, t]));

  // Отметки прочтения других: личная — одна строка собеседника, группа — строки участников
  const own = rows.filter((r) => r.senderId === me && !r.deletedAt);
  let receipt = (_r: any): any => null;
  if (own.length && ctx.peerId && ctx.peerId !== me) {
    const mark = await prisma.chatRead.findUnique({ where: { userId_chatKey: { userId: ctx.peerId, chatKey: `from=${me}` } } });
    const at = mark ? new Date(mark.lastReadAt).getTime() : 0;
    receipt = (r) => ({ read: at >= new Date(r.createdAt).getTime() });
  } else if (own.length && ctx.groupId) {
    const audience = await groupAudience(ctx.groupId, me);
    const ownTopics = [...new Set(own.map((r) => r.topicId).filter(Boolean))] as string[];
    const keys = [`group=${ctx.groupId}`, ...ownTopics.map((t) => `topic=${t}`)];
    const marks = audience.length ? await prisma.chatRead.findMany({ where: { userId: { in: audience }, chatKey: { in: keys } }, select: { userId: true, chatKey: true, lastReadAt: true } }) : [];
    const markOf = new Map<string, number>();
    for (const m of marks as any[]) markOf.set(`${m.userId}|${m.chatKey}`, new Date(m.lastReadAt).getTime());
    // Сообщение темы считается только среди тех, кому тема видна (M2)
    const audienceOf = new Map<string, string[]>();
    for (const t of ownTopics) audienceOf.set(t, await whoSeesTopic(audience, t));
    receipt = (r) => {
      const t = new Date(r.createdAt).getTime();
      const who = r.topicId ? audienceOf.get(r.topicId) || [] : audience;
      const read = who.filter((u) => (markOf.get(`${u}|group=${ctx.groupId}`) || 0) >= t || (!!r.topicId && (markOf.get(`${u}|topic=${r.topicId}`) || 0) >= t)).length;
      return { readCount: read, total: who.length };
    };
  }
  return rows.filter((r) => !hiddenSet.has(r.id)).map((r) => {
    const th = threadOf.get(r.id);
    const out: any = { ...r, threadCount: th?.count || 0, threadLastAt: th?.lastAt || null };
    if (r.topicId && topicOf.has(r.topicId)) out.topic = topicOf.get(r.topicId);
    if (mentionSet.has(r.id)) out.mentionsMe = true;
    if (r.deletedAt) { out.content = ''; out.attachments = []; out.reactions = null; out.linkedElement = null; out.linkedElementId = null; out.quoteText = null; }
    if (r.senderId === me && !r.deletedAt) out.receipt = receipt(r);
    return out;
  });
}

/** Кому в группе отметка прочтения что-то значит: участники и владелец, кроме автора и сервиса */
export async function groupAudience(groupId: string, author: string): Promise<string[]> {
  const prisma = getPrisma();
  const g = await prisma.chatGroup.findUnique({ where: { id: groupId }, select: { ownerId: true, projectId: true, members: { select: { id: true, role: true } } } });
  if (!g) return [];
  const roleOf = new Map<string, any>((g.members || []).map((m: any) => [m.id, m]));
  const ids = new Set<string>((g.members || []).filter((m: any) => m.role !== 'SERVICE').map((m: any) => m.id));
  if (g.ownerId) ids.add(g.ownerId);
  ids.delete(author);
  ids.delete('flux-guide-service');
  // Лишённый доступа к проекту группы её не читает и в «N из M» не входит (M2).
  // Состав проекта читается одним запросом; не прочитался — не отсеиваем
  if (g.projectId) {
    try {
      const rows = await prisma.projectMember.findMany({ where: { projectId: g.projectId }, select: { userId: true } });
      const memberIds = (rows as any[]).map((r) => String(r.userId));
      return [...ids].filter((id) => visibleByMembers(memberIds, id, isPrivilegedUser(roleOf.get(id))));
    } catch { /* таблицы состава нет — как раньше */ }
  }
  return [...ids];
}

/** Сколько непрочитанного после отметки: чужие, не удалённые, лента (и темы, дочитанные отдельно) */
export async function unreadAfter(me: string, where: any, since: Date, topicMarks?: Map<string, number>, hiddenTopics: string[] = []): Promise<number> {
  const prisma = getPrisma();
  const outside = outsideTopics(hiddenTopics);
  const base = { AND: [where, FEED_ONLY, ...(outside ? [outside] : []), { senderId: { not: me } }, { deletedAt: null }, { createdAt: { gt: since } }] };
  if (!topicMarks || !topicMarks.size) return prisma.chatMessage.count({ where: base });
  const rows = await prisma.chatMessage.findMany({ where: base, select: { topicId: true, createdAt: true }, take: 2000 });
  return (rows as any[]).filter((r) => !r.topicId || (topicMarks.get(r.topicId) || 0) < new Date(r.createdAt).getTime()).length;
}

// ── Отправка: ветка, тема, цитата фрагмента; после отправки — упоминания ──

export interface SendExtras { threadRootId: string | null; threadInFeed: boolean; topicId: string | null; quoteText: string | null }

/**
 * Проверить новые поля отправки. Ветка — только у сообщения того же
 * разговора и одного уровня (ответ в ветке ветки не начинает); тема — видимая
 * человеку и не закрытая; цитата фрагмента — кусок текста того сообщения,
 * на которое отвечают.
 */
export async function checkSendExtras(me: string, body: any, conv: { groupId?: string | null; peerId?: string | null }, replyContent: string | null): Promise<SendExtras> {
  const prisma = getPrisma();
  const out: SendExtras = { threadRootId: null, threadInFeed: false, topicId: null, quoteText: null };
  if (body?.threadRootId) {
    const root = await prisma.chatMessage.findUnique({ where: { id: String(body.threadRootId) } });
    const same = !!root && (conv.groupId ? root.chatGroupId === conv.groupId
      : !root.chatGroupId && ((root.senderId === me && root.receiverId === conv.peerId) || (root.senderId === conv.peerId && root.receiverId === me)));
    if (!root || !same || root.deletedAt) throw new AppError(403, 'Ветка должна начинаться с сообщения этого разговора');
    out.threadRootId = root.threadRootId || root.id;
    out.threadInFeed = body.threadInFeed === true;
    if (root.topicId) {
      // Ответ ветки уходит в тему корня: те же правила, что у записи в тему (M2) —
      // иначе через ветку писали бы в невидимую или закрытую тему
      const topic = await prisma.chatTopic.findUnique({ where: { id: root.topicId } });
      if (!topic || !canViewTopic(topic as TopicRecord, await topicViewer(me))) throw new AppError(403, 'Ветка должна начинаться с сообщения этого разговора');
      if (topic.closedAt) throw new AppError(409, 'Тема закрыта на запись');
      out.topicId = root.topicId;
    }
  }
  if (body?.topicId && conv.groupId && !out.topicId) {
    const topic = await prisma.chatTopic.findUnique({ where: { id: String(body.topicId) } });
    if (!topic || topic.groupId !== conv.groupId || !canViewTopic(topic as TopicRecord, await topicViewer(me))) throw new AppError(403, 'Нет доступа к теме');
    if (topic.closedAt) throw new AppError(409, 'Тема закрыта на запись');
    out.topicId = topic.id;
  }
  if (body?.quoteText) {
    const q = String(body.quoteText).trim();
    if (!replyContent || q.length > QUOTE_MAX || !replyContent.includes(q)) throw new AppError(400, 'Цитата должна быть частью сообщения, на которое вы отвечаете');
    out.quoteText = q;
  }
  return out;
}

/** Записать упоминания группового сообщения и известить упомянутых (и при «без звука») */
export async function recordMentions(msg: { id: string; content: string; senderId: string; chatGroupId: string | null; topicId?: string | null }, senderName: string, notify: (userId: string, title: string, body: string, route: string) => void): Promise<string[]> {
  if (!msg.chatGroupId || !String(msg.content || '').includes('@')) return [];
  const prisma = getPrisma();
  const g = await prisma.chatGroup.findUnique({ where: { id: msg.chatGroupId }, select: { ownerId: true, projectId: true, members: { select: { id: true, name: true, departmentId: true, role: true, isActive: true } } } });
  if (!g) return [];
  // Упомянуть можно только того, кто это сообщение и так прочтёт (M2): участник
  // с доступом к проекту группы и, для сообщения темы, с видимой темой. Иначе
  // уведомление с отрывком текста уходило бы лишённому доступа к проекту
  // или чужому отделу.
  let members = (g.members || []).filter((m: any) => m.role !== 'SERVICE' && m.isActive !== false);
  if (g.projectId) {
    const ok = await Promise.all(members.map((m: any) => canSeeProject(m.id, g.projectId as string, isPrivilegedUser(m))));
    members = members.filter((_m: any, i: number) => ok[i]);
  }
  if (msg.topicId) {
    const seeing = new Set(await whoSeesTopic(members.map((m: any) => m.id), msg.topicId));
    members = members.filter((m: any) => seeing.has(m.id));
  }
  const depIds = [...new Set(members.map((m: any) => m.departmentId).filter(Boolean))] as string[];
  const deps = depIds.length ? await prisma.department.findMany({ where: { id: { in: depIds } }, select: { id: true, name: true, shortName: true } }) : [];
  const hits = findMentions(msg.content, members as any, deps as any, msg.senderId);
  for (const h of hits) {
    try { await prisma.chatMention.create({ data: { messageId: msg.id, userId: h.userId, groupId: msg.chatGroupId, kind: h.kind } }); } catch { /* уже записано */ }
    notify(h.userId, `${senderName || 'Сотрудник'} упоминает вас`, String(msg.content).slice(0, 80), `/chat?group=${msg.chatGroupId}&msg=${msg.id}`);
  }
  return hits.map((h) => h.userId);
}

/** Выключен ли звук у разговора для человека: личное уведомление тогда не создаём */
export async function isMuted(userId: string, chatKey: string): Promise<boolean> {
  const row = await getPrisma().chatMemberSetting.findUnique({ where: { userId_chatKey: { userId, chatKey } }, select: { muted: true } });
  return !!row?.muted;
}
