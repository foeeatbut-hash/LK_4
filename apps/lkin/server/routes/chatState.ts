import type { Express, Request, Response } from 'express';
import type { Server as SocketIOServer } from 'socket.io';
import { getPrisma, sendError, AppError } from '../context.js';
import { isAdminActor } from '../projectAccess.js';
import { sanitizeGuideReplies } from '../services/guideReplies.js';
import { actorId, canReadChatMessage, isChatParticipant, isGroupMember, sanitizeProjectReferences } from '../services/chatAccess.js';
import { SERVICE_USER_ID } from '../services/guideF.js';
import { CHAT_TEXT_MAX } from '../services/chatFiles.js';
import {
  FOLDERS_MAX, TYPING_TTL_MS, chatKeyOfMessage, cleanFolderName, cleanFolderRules, decorateMessages,
  groupAudience, markRead, mayUseChatKey, parseChatKey, sharedKey, visibleTopics, unreadAfter,
  canSeeMessageTopic, hiddenTopicIds, outsideTopics, whoSeesTopic,
} from '../services/chatState.js';

/**
 * Маршруты состояния Мессенджера LK_4 (M1): прочтения, закрепы и «без звука»,
 * папки, черновики, «печатает…», ветки, темы группы, закреплённые, поиск
 * файлов и ссылок. Права: все пути под /api/chat/ — «своё» в permRoutes.ts,
 * участника и автора проверяет каждый обработчик здесь.
 */

const MESSAGE_INCLUDE = {
  attachments: true,
  sender: { select: { id: true, name: true, symbol: true, role: true } },
  receiver: { select: { id: true, name: true, symbol: true, role: true } },
  guideReply: { select: { projectId: true, kind: true } },
  linkedElement: true,
  replyTo: { select: { id: true, content: true, senderId: true, receiverId: true, chatGroupId: true, deletedAt: true, guideReply: { select: { projectId: true, kind: true } }, sender: { select: { id: true, name: true } } } },
};

async function safeRows(req: Request, rows: any[]): Promise<any[]> {
  const me = actorId(req);
  const guideSafe = await sanitizeGuideReplies(rows, me, isAdminActor((req as any).authUser));
  return sanitizeProjectReferences(guideSafe as any[], me, (req as any).authUser);
}

/** Условие «сообщения этого разговора» по типу и id, как в /api/chat/attachments */
async function conversationWhere(me: string, type: string, conversationId: string): Promise<{ where: any; groupId: string | null; peerId: string | null }> {
  if (type === 'GROUP') {
    if (!(await isGroupMember(me, conversationId))) throw new AppError(404, 'Разговор не найден');
    // Сообщения невидимых человеку тем сюда не попадают (M2)
    const outside = outsideTopics(await hiddenTopicIds(me, [conversationId]));
    return { where: outside ? { AND: [{ chatGroupId: conversationId }, outside] } : { chatGroupId: conversationId }, groupId: conversationId, peerId: null };
  }
  if (type !== 'DIRECT' || !conversationId || conversationId === SERVICE_USER_ID) throw new AppError(400, 'Укажите тип и разговор');
  if (conversationId !== me) {
    const peer = await getPrisma().user.findUnique({ where: { id: conversationId }, select: { role: true } });
    if (!peer || peer.role === 'SERVICE') throw new AppError(404, 'Разговор не найден');
  }
  return {
    where: { chatGroupId: null, OR: [{ senderId: me, receiverId: conversationId }, { senderId: conversationId, receiverId: me }] },
    groupId: null, peerId: conversationId,
  };
}

/** Сообщения, скрытые человеком «только у меня» */
async function hiddenByMe(me: string): Promise<string[]> {
  const rows = await getPrisma().chatHidden.findMany({ where: { userId: me }, select: { messageId: true }, take: 5000 });
  return (rows as any[]).map((h) => h.messageId);
}

const keyOrFail = async (me: string, raw: unknown) => {
  const key = parseChatKey(raw);
  if (!key || !(await mayUseChatKey(me, key))) throw new AppError(404, 'Разговор не найден');
  return key;
};

export function registerChatStateRoutes(app: Express, deps: { io: SocketIOServer }): void {
  const emitTo = (userIds: string[], event: string, payload: any) => {
    try { for (const id of new Set(userIds)) deps.io.to(`user:${id}`).emit(event, payload); } catch { /* сокет мог отвалиться */ }
  };

  // ── Отметка прочтения ──
  app.post('/api/chat/read', async (req: Request, res: Response) => {
    const prisma = getPrisma();
    try {
      const me = actorId(req);
      if (!me) return res.status(401).json({ error: 'Нужен вход' });
      const msg = await prisma.chatMessage.findUnique({ where: { id: String(req.body?.messageId || '') }, include: { replyTo: { select: { senderId: true, receiverId: true } } } });
      if (!msg || !(await isChatParticipant(me, msg))) return res.status(404).json({ error: 'Сообщение не найдено' });
      const key = chatKeyOfMessage(msg, me);
      if (!key) return res.status(404).json({ error: 'Сообщение не найдено' });
      const at = new Date(msg.createdAt);
      // Тема, которую человек читает отдельно, дочитывается своей отметкой:
      // прочитанное в одной теме не гасит непрочитанное в других
      if (req.body?.topicId && msg.topicId && msg.topicId === String(req.body.topicId)) await markRead(me, `topic=${msg.topicId}`, at);
      else await markRead(me, key, at);
      // Тому же серверу — сразу; другим копиям — их опрос ленты
      const peers = msg.chatGroupId ? await groupAudience(msg.chatGroupId, me) : [msg.senderId === me ? msg.receiverId : msg.senderId].filter(Boolean) as string[];
      emitTo(peers, 'chat:read', { userId: me, chatGroupId: msg.chatGroupId || null, at });
      res.json({ ok: true, chatKey: key, lastReadAt: at });
    } catch (err) { sendError(res, err); }
  });

  // ── Кто прочитал своё сообщение: видит только автор (допущение по макету) ──
  app.get('/api/chat/messages/:id/readers', async (req: Request, res: Response) => {
    const prisma = getPrisma();
    try {
      const me = actorId(req);
      const msg = await prisma.chatMessage.findUnique({ where: { id: String(req.params.id) } });
      if (!msg || msg.senderId !== me) return res.status(404).json({ error: 'Сообщение не найдено' });
      const t = new Date(msg.createdAt).getTime();
      const audience = msg.chatGroupId ? await whoSeesTopic(await groupAudience(msg.chatGroupId, me), msg.topicId) : msg.receiverId && msg.receiverId !== me ? [msg.receiverId] : [];
      const keysFor = (u: string) => msg.chatGroupId ? [`group=${msg.chatGroupId}`, ...(msg.topicId ? [`topic=${msg.topicId}`] : [])] : [`from=${me}`];
      const marks = audience.length ? await prisma.chatRead.findMany({ where: { userId: { in: audience }, chatKey: { in: [...new Set(audience.flatMap(keysFor))] } } }) : [];
      const users = audience.length ? await prisma.user.findMany({ where: { id: { in: audience } }, select: { id: true, name: true } }) : [];
      const best = new Map<string, number>();
      for (const m of marks as any[]) best.set(m.userId, Math.max(best.get(m.userId) || 0, new Date(m.lastReadAt).getTime()));
      const read: any[] = []; const unread: any[] = [];
      for (const u of users as any[]) ((best.get(u.id) || 0) >= t ? read : unread).push({ id: u.id, name: u.name, ...((best.get(u.id) || 0) >= t ? { at: new Date(best.get(u.id)!) } : {}) });
      read.sort((a, b) => a.at - b.at);
      res.json({ read, unread, total: audience.length });
    } catch (err) { sendError(res, err); }
  });

  // ── Закрепить вверху, без звука, архив ──
  app.put('/api/chat/settings', async (req: Request, res: Response) => {
    const prisma = getPrisma();
    try {
      const me = actorId(req);
      const key = await keyOrFail(me, req.body?.chatKey);
      if (key.kind === 'topic') return res.status(400).json({ error: 'Тему настроить отдельно нельзя' });
      const chatKey = `${key.kind}=${key.id}`;
      const data: any = {};
      if (typeof req.body.pinned === 'boolean') data.pinnedAt = req.body.pinned ? new Date() : null;
      if (typeof req.body.muted === 'boolean') data.muted = req.body.muted;
      if (typeof req.body.archived === 'boolean') data.archived = req.body.archived;
      if (!Object.keys(data).length) return res.status(400).json({ error: 'Нечего менять' });
      const row = await prisma.chatMemberSetting.upsert({
        where: { userId_chatKey: { userId: me, chatKey } },
        create: { userId: me, chatKey, ...data }, update: data,
      });
      res.json({ ok: true, setting: { chatKey, pinned: !!row.pinnedAt, muted: row.muted, archived: row.archived } });
    } catch (err) { sendError(res, err); }
  });

  // ── Черновик разговора (пустой текст — убрать) ──
  app.put('/api/chat/drafts', async (req: Request, res: Response) => {
    const prisma = getPrisma();
    try {
      const me = actorId(req);
      const key = await keyOrFail(me, req.body?.chatKey);
      const chatKey = `${key.kind}=${key.id}`;
      const text = String(req.body?.text ?? '');
      if (text.length > CHAT_TEXT_MAX) return res.status(400).json({ error: `Черновик длиннее ${CHAT_TEXT_MAX} знаков` });
      if (!text.trim()) {
        await prisma.chatDraft.deleteMany({ where: { userId: me, chatKey } });
        return res.json({ ok: true, draft: null });
      }
      const replyToId = req.body?.replyToId ? String(req.body.replyToId) : null;
      const row = await prisma.chatDraft.upsert({
        where: { userId_chatKey: { userId: me, chatKey } },
        create: { userId: me, chatKey, text, replyToId }, update: { text, replyToId },
      });
      res.json({ ok: true, draft: { chatKey, text: row.text, replyToId: row.replyToId, updatedAt: row.updatedAt } });
    } catch (err) { sendError(res, err); }
  });

  app.get('/api/chat/drafts', async (req: Request, res: Response) => {
    try {
      const me = actorId(req);
      if (!me) return res.status(401).json({ error: 'Нужен вход' });
      const rows = await getPrisma().chatDraft.findMany({ where: { userId: me }, select: { chatKey: true, text: true, replyToId: true, updatedAt: true } });
      res.json({ drafts: rows });
    } catch (err) { sendError(res, err); }
  });

  // ── Свои папки ──
  const folderOut = (f: any) => { let rules: any = {}; try { rules = cleanFolderRules(JSON.parse(f.rules || '{}')); } catch { rules = cleanFolderRules({}); } return { id: f.id, name: f.name, rules, order: f.order }; };
  app.get('/api/chat/folders', async (req: Request, res: Response) => {
    try {
      const me = actorId(req);
      if (!me) return res.status(401).json({ error: 'Нужен вход' });
      const rows = await getPrisma().chatFolder.findMany({ where: { userId: me }, orderBy: [{ order: 'asc' }, { createdAt: 'asc' }] });
      res.json({ folders: (rows as any[]).map(folderOut) });
    } catch (err) { sendError(res, err); }
  });
  app.post('/api/chat/folders', async (req: Request, res: Response) => {
    const prisma = getPrisma();
    try {
      const me = actorId(req);
      if (!me) return res.status(401).json({ error: 'Нужен вход' });
      const count = await prisma.chatFolder.count({ where: { userId: me } });
      if (count >= FOLDERS_MAX) return res.status(400).json({ error: `Своих папок — не больше ${FOLDERS_MAX}` });
      const row = await prisma.chatFolder.create({ data: { userId: me, name: cleanFolderName(req.body?.name), rules: JSON.stringify(cleanFolderRules(req.body?.rules)), order: count } });
      res.json({ ok: true, folder: folderOut(row) });
    } catch (err) { sendError(res, err); }
  });
  app.put('/api/chat/folders/:id', async (req: Request, res: Response) => {
    const prisma = getPrisma();
    try {
      const me = actorId(req);
      const row = await prisma.chatFolder.findUnique({ where: { id: String(req.params.id) } });
      if (!row || row.userId !== me) return res.status(404).json({ error: 'Папка не найдена' });
      const data: any = {};
      if (req.body?.name !== undefined) data.name = cleanFolderName(req.body.name);
      if (req.body?.rules !== undefined) data.rules = JSON.stringify(cleanFolderRules(req.body.rules));
      if (Number.isInteger(req.body?.order)) data.order = Math.max(0, Math.min(1000, req.body.order));
      const updated = await prisma.chatFolder.update({ where: { id: row.id }, data });
      res.json({ ok: true, folder: folderOut(updated) });
    } catch (err) { sendError(res, err); }
  });
  app.delete('/api/chat/folders/:id', async (req: Request, res: Response) => {
    const prisma = getPrisma();
    try {
      const me = actorId(req);
      const row = await prisma.chatFolder.findUnique({ where: { id: String(req.params.id) } });
      if (!row || row.userId !== me) return res.status(404).json({ error: 'Папка не найдена' });
      await prisma.chatFolder.delete({ where: { id: row.id } });
      res.json({ ok: true });
    } catch (err) { sendError(res, err); }
  });

  // ── «Печатает…»: запись на несколько секунд в общей базе ──
  app.post('/api/chat/typing', async (req: Request, res: Response) => {
    const prisma = getPrisma();
    try {
      const me = actorId(req);
      const key = await keyOrFail(me, req.body?.chatKey);
      if (key.kind === 'from' && key.id === me) return res.json({ ok: true });
      const chatKey = sharedKey(me, key);
      const now = new Date();
      await prisma.chatTyping.upsert({ where: { userId_chatKey: { userId: me, chatKey } }, create: { userId: me, chatKey, at: now }, update: { at: now } });
      await prisma.chatTyping.deleteMany({ where: { chatKey, at: { lt: new Date(now.getTime() - 60_000) } } });
      const to = key.kind === 'group' ? await groupAudience(key.id, me) : key.kind === 'from' ? [key.id] : [];
      emitTo(to, 'chat:typing', { userId: me, chatKey: key.kind === 'from' ? `from=${me}` : `${key.kind}=${key.id}` });
      res.json({ ok: true });
    } catch (err) { sendError(res, err); }
  });
  app.get('/api/chat/typing', async (req: Request, res: Response) => {
    const prisma = getPrisma();
    try {
      const me = actorId(req);
      const key = await keyOrFail(me, req.query.chat);
      const rows = await prisma.chatTyping.findMany({ where: { chatKey: sharedKey(me, key), at: { gt: new Date(Date.now() - TYPING_TTL_MS) }, userId: { not: me } }, select: { userId: true } });
      const users = rows.length ? await prisma.user.findMany({ where: { id: { in: (rows as any[]).map((r) => r.userId) } }, select: { id: true, name: true } }) : [];
      res.json({ typing: users });
    } catch (err) { sendError(res, err); }
  });

  // ── Ветка обсуждения у сообщения ──
  app.get('/api/chat/messages/:id/thread', async (req: Request, res: Response) => {
    const prisma = getPrisma();
    try {
      const me = actorId(req);
      const root = await prisma.chatMessage.findUnique({ where: { id: String(req.params.id) }, include: MESSAGE_INCLUDE });
      if (!root || !(await isChatParticipant(me, root)) || !(await canSeeMessageTopic(me, root))) return res.status(404).json({ error: 'Сообщение не найдено' });
      const replies = await prisma.chatMessage.findMany({ where: { threadRootId: root.id }, include: MESSAGE_INCLUDE, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: 500 });
      const ctx = { groupId: root.chatGroupId, peerId: root.chatGroupId ? null : (root.senderId === me ? root.receiverId : root.senderId) };
      const [safeRoot] = await decorateMessages(await safeRows(req, [root]), me, ctx);
      res.json({ root: safeRoot || null, replies: await decorateMessages(await safeRows(req, replies), me, ctx) });
    } catch (err) { sendError(res, err); }
  });

  // ── Темы группы проекта с непрочитанным ──
  app.get('/api/chat/groups/:id/topics', async (req: Request, res: Response) => {
    const prisma = getPrisma();
    try {
      const me = actorId(req);
      const groupId = String(req.params.id);
      if (!(await isGroupMember(me, groupId))) return res.status(404).json({ error: 'Разговор не найден' });
      const topics = await visibleTopics(me, groupId);
      if (!topics.length) return res.json({ topics: [] });
      const marks = await prisma.chatRead.findMany({ where: { userId: me, chatKey: { in: [`group=${groupId}`, ...topics.map((t) => `topic=${t.id}`)] } } });
      const markOf = new Map((marks as any[]).map((m) => [m.chatKey, new Date(m.lastReadAt)]));
      const out = await Promise.all(topics.map(async (t) => {
        const g = markOf.get(`group=${groupId}`)?.getTime() || 0;
        const own = markOf.get(`topic=${t.id}`)?.getTime() || 0;
        const since = new Date(Math.max(g, own));
        // Без отметок вовсе — новое ещё не считали: показываем ноль, а не всю историю
        const unread = g || own ? await unreadAfter(me, { chatGroupId: groupId, topicId: t.id }, since) : 0;
        return { id: t.id, title: t.title, hashtag: t.hashtag, kind: t.kind, closed: !!t.closedAt, unread };
      }));
      res.json({ topics: out });
    } catch (err) { sendError(res, err); }
  });

  // ── Все закреплённые разговора (плашка «Закреплено 1 из N» и вкладка сведений) ──
  app.get('/api/chat/pins', async (req: Request, res: Response) => {
    const prisma = getPrisma();
    try {
      const me = actorId(req);
      const { where, groupId, peerId } = await conversationWhere(me, String(req.query.type || ''), String(req.query.conversationId || ''));
      const rows = await prisma.chatMessage.findMany({ where: { AND: [where, { pinned: true, deletedAt: null }] }, include: MESSAGE_INCLUDE, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: 100 });
      res.json({ items: await decorateMessages(await safeRows(req, rows), me, { groupId, peerId }) });
    } catch (err) { sendError(res, err); }
  });

  // ── Ссылки разговора: ссылки LK-in ([[s:…]]) и внешние адреса ──
  app.get('/api/chat/links', async (req: Request, res: Response) => {
    const prisma = getPrisma();
    try {
      const me = actorId(req);
      const { where } = await conversationWhere(me, String(req.query.type || ''), String(req.query.conversationId || ''));
      const hidden = await hiddenByMe(me);
      const rows = await prisma.chatMessage.findMany({
        where: { AND: [where, { deletedAt: null }, ...(hidden.length ? [{ id: { notIn: hidden } }] : []), { OR: [{ content: { contains: '[[s:' } }, { content: { contains: 'http://' } }, { content: { contains: 'https://' } }] }] },
        include: { sender: { select: { id: true, name: true } }, guideReply: { select: { projectId: true, kind: true } } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 300,
      });
      const safe = await safeRows(req, rows);
      const items: any[] = [];
      for (const row of safe) {
        const content = String(row.content || '');
        for (const m of content.matchAll(/\[\[s:[A-Za-z0-9_\-]+\]\]|https?:\/\/[^\s<>"']+/g)) {
          items.push({ messageId: row.id, createdAt: row.createdAt, sender: row.sender?.name || '', value: m[0], internal: m[0].startsWith('[[s:') });
          if (items.length >= 300) break;
        }
      }
      res.json({ items });
    } catch (err) { sendError(res, err); }
  });

  // ── Поиск файлов по имени во всех доступных разговорах или в одном ──
  app.get('/api/chat/search/files', async (req: Request, res: Response) => {
    const prisma = getPrisma();
    try {
      const me = actorId(req);
      const q = String(req.query.q || '').trim();
      if (!me) return res.status(401).json({ error: 'Нужен вход' });
      if (!q || q.length > 200) return res.status(400).json({ error: 'Укажите запрос длиной до 200 символов' });
      const chat = parseChatKey(req.query.chatId);
      let scope: any = { OR: [
        { chatGroupId: null, OR: [{ senderId: me }, { receiverId: me }] },
        { chatGroup: { OR: [{ ownerId: me }, { members: { some: { id: me } } }] } },
      ] };
      if (chat?.kind === 'group') scope = (await conversationWhere(me, 'GROUP', chat.id)).where;
      else if (chat?.kind === 'from') scope = (await conversationWhere(me, 'DIRECT', chat.id)).where;
      else { const outside = outsideTopics(await hiddenTopicIds(me)); if (outside) scope = { AND: [scope, outside] }; }
      // Скрытые «только у меня» не находятся (M2)
      const hidden = await hiddenByMe(me);
      if (hidden.length) scope = { AND: [scope, { id: { notIn: hidden } }] };
      const low = q.toLocaleLowerCase('ru-RU');
      const variants = [...new Set([q, low, q.toLocaleUpperCase('ru-RU'), low.charAt(0).toLocaleUpperCase('ru-RU') + low.slice(1)])];
      const rows = await prisma.chatAttachment.findMany({
        where: { AND: [{ OR: variants.map((v) => ({ fileName: { contains: v } })) }, { message: { AND: [scope, { deletedAt: null }] } }] },
        include: { message: { select: { id: true, createdAt: true, senderId: true, receiverId: true, chatGroupId: true, linkedProjectId: true, linkedElementId: true, replyToId: true, guideReply: { select: { projectId: true } }, sender: { select: { name: true } }, chatGroup: { select: { name: true } }, receiver: { select: { id: true, name: true } } } } },
        orderBy: [{ message: { createdAt: 'desc' } }, { id: 'desc' }], take: 300,
      });
      const needle = q.toLocaleLowerCase('ru-RU');
      const items: any[] = [];
      for (const row of rows as any[]) {
        if (!String(row.fileName).toLocaleLowerCase('ru-RU').includes(needle)) continue;
        if (!(await canReadChatMessage(me, (req as any).authUser, row.message))) continue;
        const m = row.message;
        const chatId = chatKeyOfMessage(m, me);
        if (!chatId) continue;
        const title = m.chatGroup?.name || (chatId === `from=${me}` ? 'Избранное' : m.senderId === me ? m.receiver?.name || '' : m.sender?.name || '');
        items.push({ id: row.id, fileName: row.fileName, fileSize: row.fileSize, filePath: row.filePath, messageId: m.id, createdAt: m.createdAt, sender: m.sender?.name || '', chatId, title });
        if (items.length >= 100) break;
      }
      res.json({ items, truncated: rows.length === 300 });
    } catch (err) { sendError(res, err); }
  });
}
