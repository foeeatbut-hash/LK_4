import { getPrisma } from '../context.js';
import { FEED_ONLY, cleanFolderRules, ensureMessengerIndexes, hiddenTopicIds, unreadAfter } from './chatState.js';

/**
 * Строки списка разговоров LK_4 (M1): к индексу (server/routes/chatHistory.ts)
 * добавляется личное состояние человека из общей базы.
 *
 * Непрочитанное — по своей отметке прочтения (ChatRead). Пока человек ни
 * разу не открывал разговор в новой версии, отметки нет, и число остаётся
 * прежним — по уведомлениям «ЧАТ»: иначе после обновления вся многолетняя
 * история разом стала бы непрочитанной.
 */
export async function decorateIndex(me: string, chats: any[], groups: Array<{ id: string }>): Promise<{ chats: any[]; folders: any[] }> {
  const prisma = getPrisma();
  ensureMessengerIndexes();
  const groupIds = groups.map((g) => g.id);
  const [marks, settings, drafts, folders, groupInfo, requestTopics, savedLast, hiddenTopics] = await Promise.all([
    prisma.chatRead.findMany({ where: { userId: me }, select: { chatKey: true, lastReadAt: true }, take: 5000 }),
    prisma.chatMemberSetting.findMany({ where: { userId: me }, take: 5000 }),
    prisma.chatDraft.findMany({ where: { userId: me }, select: { chatKey: true, text: true, replyToId: true, updatedAt: true }, take: 5000 }),
    prisma.chatFolder.findMany({ where: { userId: me }, orderBy: [{ order: 'asc' }, { createdAt: 'asc' }] }),
    groupIds.length ? prisma.chatGroup.findMany({ where: { id: { in: groupIds } }, select: { id: true, type: true, projectId: true } }) : [],
    groupIds.length ? prisma.chatTopic.findMany({ where: { groupId: { in: groupIds }, kind: 'request', closedAt: null }, select: { groupId: true } }) : [],
    prisma.chatMessage.findFirst({ where: { AND: [{ chatGroupId: null, senderId: me, receiverId: me }, FEED_ONLY] }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] }),
    // Непрочитанное невидимых тем не считается (M2): число выдавало бы чужую переписку
    hiddenTopicIds(me, groupIds),
  ]);
  const markOf = new Map<string, Date>((marks as any[]).map((m) => [m.chatKey, new Date(m.lastReadAt)]));
  const settingOf = new Map<string, any>((settings as any[]).map((s) => [s.chatKey, s]));
  const draftOf = new Map<string, any>((drafts as any[]).map((d) => [d.chatKey, d]));
  const infoOf = new Map<string, any>((groupInfo as any[]).map((g) => [g.id, g]));
  const withRequests = new Set((requestTopics as any[]).map((t) => t.groupId));
  // Темы группы, дочитанные отдельно: groupId → (topicId → время)
  const topicMarks = new Map<string, number>();
  for (const [key, at] of markOf) if (key.startsWith('topic=')) topicMarks.set(key.slice(6), at.getTime());
  const topicsOfGroup = new Map<string, Map<string, number>>();
  if (topicMarks.size) {
    const rows = await prisma.chatTopic.findMany({ where: { id: { in: [...topicMarks.keys()] } }, select: { id: true, groupId: true } });
    for (const t of rows as any[]) {
      if (!topicsOfGroup.has(t.groupId)) topicsOfGroup.set(t.groupId, new Map());
      topicsOfGroup.get(t.groupId)!.set(t.id, topicMarks.get(t.id)!);
    }
  }

  const rows = [...chats];
  // «Избранное» — разговор с собой: в списке всегда
  if (!rows.some((r) => r.id === `from=${me}`)) {
    rows.push({ id: `from=${me}`, type: 'DIRECT', title: 'Избранное', peerId: me, lastMessage: savedLast?.content || '', lastMessageAt: savedLast?.createdAt || null, unreadCount: 0 });
  }

  const out = await Promise.all(rows.map(async (row) => {
    const key = String(row.id);
    const mark = markOf.get(key);
    let unreadCount = row.unreadCount || 0;
    let mention = false;
    if (row.type === 'GROUP' && row.groupId) {
      if (mark) unreadCount = await unreadAfter(me, { chatGroupId: row.groupId }, mark, topicsOfGroup.get(row.groupId), hiddenTopics as string[]);
      mention = !!(await prisma.chatMention.findFirst({ where: { userId: me, groupId: row.groupId, ...(mark ? { createdAt: { gt: mark } } : {}) }, select: { id: true } }));
    } else if (row.peerId === me) {
      unreadCount = 0;
    } else if (row.peerId && mark) {
      unreadCount = await unreadAfter(me, { chatGroupId: null, senderId: row.peerId, receiverId: me }, mark);
    }
    const st = settingOf.get(key);
    const draft = draftOf.get(key);
    const info = row.groupId ? infoOf.get(row.groupId) : null;
    const kind = row.peerId === me ? 'SAVED' : row.type === 'DIRECT' ? 'DIRECT' : info?.type === 'CHANNEL' ? 'CHANNEL' : info?.type === 'PROJECT' || info?.projectId ? 'PROJECT' : 'GROUP';
    return {
      ...row,
      ...(row.peerId === me ? { title: 'Избранное' } : {}),
      kind,
      projectId: info?.projectId || null,
      hasRequests: !!(row.groupId && withRequests.has(row.groupId)),
      unreadCount,
      mention,
      lastReadAt: mark || null,
      pinned: !!st?.pinnedAt, pinnedAt: st?.pinnedAt || null,
      muted: !!st?.muted, archived: !!st?.archived,
      draft: draft ? { text: draft.text, replyToId: draft.replyToId, updatedAt: draft.updatedAt } : null,
    };
  }));
  const outFolders = (folders as any[]).map((f) => {
    let rules: any; try { rules = cleanFolderRules(JSON.parse(f.rules || '{}')); } catch { rules = cleanFolderRules({}); }
    return { id: f.id, name: f.name, rules, order: f.order };
  });
  return { chats: out, folders: outFolders };
}
