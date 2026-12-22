// Переписка проектировщика с ВЕЗА: правила на сервере кабинета.
// Здесь только работа с данными (`MockDbState`); обёртки с проверкой входа,
// задержкой и журналом — в local.ts. Порядок, версии и страницы — по правилам
// server/chatSync.ts, одним кодом с браузером.
import { parseHashtags } from '@veza/core';
import {
  EDIT_WINDOW_MS,
  MAX_PINNED,
  MAX_TEXT_LENGTH,
  advanceReadMarker,
  canDeleteMessage,
  canEditMessage,
  clampLimit,
  normalizeMessages,
  selectPage,
  unreadMessages,
  type PageQuery,
} from '../../server/chatModel';
import type {
  ChatAttachment,
  ChatMessage,
  ChatParticipant,
  ChatReplyPreview,
  ChatThread,
  HvacProject,
  SelectionRequest,
} from '../types/hvac';
import type { UserProfile } from '../types/domain';
import { ApiError } from './client';
import { newId } from './ids';
import { hashtagKey, requestNumberOf } from '../utils/chatView';
import type { MockDbState } from './mockDb';
import { getDb as _getTypingDb } from './mockDb';
import { can, isVezaStaff } from './permissions';

export const MAX_FILES_PER_MESSAGE = 5;
export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_MESSAGE_BYTES = 15 * 1024 * 1024;
const MAX_PREVIEW_LENGTH = 60_000;
const SUMMARY_WINDOW = 30;

export interface ChatFileInput {
  name: string;
  mime: string;
  /** Содержимое в base64 без префикса data:. */
  dataBase64: string;
  /** Маленькая картинка для ленты (data URL), только у изображений. */
  preview?: string;
}

export interface ChatFileRecord {
  id: string;
  threadId: string;
  name: string;
  mime: string;
  size: number;
  dataBase64: string;
}

export interface PostInput {
  text: string;
  clientId?: string;
  replyToId?: string;
  mentions?: string[];
  /** Живые ссылки: заявка, расчёт. Файлы — в `files`. */
  attachments?: ChatAttachment[];
  files?: ChatFileInput[];
  storageFiles?: Array<{ id: string; projectId: string; name: string; mime: string; size: number; path: string; preview?: string }>;
  internal?: boolean;
}

export interface ChatPageResult {
  messages: ChatMessage[];
  rev: number;
  lastSeq: number;
  hasMoreBefore: boolean;
  hasMoreAfter: boolean;
  myReadSeq: number;
  peerReadSeq: number;
  unreadCount: number;
  mentionUnread: number;
  closedAt?: string;
  turn?: ChatThread['turn'];
  typing?: Array<{ userId: string; name: string }>;
  /** Закреплённые сообщения темы целиком (в ответе на опрос не передаются). */
  pinned?: ChatMessage[];
  /** Часы сервера: по ним браузер вычисляет свою поправку. */
  serverNow: string;
  /** Для повторной отправки: сообщение уже было, дубль не создан. */
  duplicate?: boolean;
}

export interface ChatSearchHit {
  threadId: string;
  messageId: string;
  seq: number;
  authorName: string;
  timestamp: string;
  snippet: string;
}

// ---------- доступ ----------

function projectOf(db: MockDbState, projectId: string): HvacProject | undefined {
  return db.projects.find((p) => p.id === projectId);
}

function canSeeThread(db: MockDbState, user: UserProfile, thread: ChatThread): boolean {
  return can(user, 'project:read', projectOf(db, thread.projectId));
}

function seesInternal(user: UserProfile): boolean {
  return can(user, 'internal_note:read');
}

function requireThread(db: MockDbState, user: UserProfile, threadId: string): ChatThread {
  const thread = db.threads.find((t) => t.id === threadId);
  if (!thread) throw new ApiError('NOT_FOUND', `Диалог ${threadId} не найден.`);
  if (!canSeeThread(db, user, thread)) {
    throw new ApiError('FORBIDDEN', 'Нет доступа к этому проекту.');
  }
  prepareThread(thread);
  return thread;
}

function canWriteChat(db: MockDbState, user: UserProfile, project?: HvacProject): boolean {
  if (!user || user.role === 'designer_viewer') return false;
  return (
    can(user, 'chat:write' as Parameters<typeof can>[1], project) ||
    can(user, 'request:write', project)
  );
}

function requireChatWrite(db: MockDbState, user: UserProfile, threadId: string): ChatThread {
  const thread = requireThread(db, user, threadId);
  if (!canWriteChat(db, user, projectOf(db, thread.projectId))) {
    throw new ApiError('FORBIDDEN', 'У вашей роли нет прав на запись в переписку.');
  }
  return thread;
}

/** Достраивает `seq`/`rev` у данных старого вида; повторный вызов ничего не меняет. */
export function prepareThread(thread: ChatThread): void {
  repairLegacy(thread);
  const n = normalizeMessages(thread.messages);
  if (n.messages !== thread.messages) thread.messages = n.messages;
  thread.rev = Math.max(thread.rev ?? 0, n.rev);
}

/** Темы и сообщения, созданные другими частями сервера (кабинет сотрудника
 *  пишет вопрос инженера прямо в `db.threads`), могут быть без части полей. */
function repairLegacy(thread: ChatThread): void {
  const t = thread as ChatThread & { title?: string };
  thread.subject ??= t.title ?? 'Переписка по заявке';
  thread.vezaPhoneExt ??= '';
  thread.messages ??= [];
  for (const raw of thread.messages) {
    const m = raw as ChatMessage & { createdAt?: string };
    m.timestamp ??= m.createdAt ?? thread.updatedAt ?? new Date().toISOString();
    m.text ??= '';
    m.authorName ??= 'ВЕЗА';
    if (!m.sender) m.sender = m.authorRole?.startsWith('veza') || m.authorRole?.includes('ВЕЗА') ? 'veza' : 'user';
  }
  if (!thread.vezaSpecialist) {
    const v = [...thread.messages].reverse().find((m) => m.sender === 'veza');
    thread.vezaSpecialist = v?.authorName ?? 'Инженер ВЕЗА';
  }
  thread.vezaRole ??= 'Инженер ВЕЗА';
  if (typeof thread.unreadCount !== 'number') thread.unreadCount = 0;
  thread.updatedAt ??= new Date().toISOString();
}

function visibleMessages(thread: ChatThread, user: UserProfile): ChatMessage[] {
  const all = seesInternal(user);
  return thread.messages.filter((m) => all || !m.internal);
}

function lastSeqOf(messages: ChatMessage[]): number {
  return messages.reduce((acc, m) => Math.max(acc, m.seq ?? 0), 0);
}

// ---------- представление ----------

function initialsOf(name: string): string {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase() ?? '')
      .join('') || 'В'
  );
}

export function participantsOf(db: MockDbState, thread: ChatThread): ChatParticipant[] {
  const project = projectOf(db, thread.projectId);
  const out: ChatParticipant[] = [];
  const seen = new Set<string>();
  for (const u of db.users) {
    if (isVezaStaff(u) || !can(u, 'project:read', project)) continue;
    seen.add(u.id);
    out.push({ id: u.id, name: u.name, initials: u.initials || initialsOf(u.name), role: u.roleLabel, side: 'designer' });
  }
  const vezaMsg = [...thread.messages].reverse().find((m) => m.sender === 'veza' && m.authorId && !m.kind);
  const vezaId = vezaMsg?.authorId ?? `veza:${thread.vezaSpecialist}`;
  if (!seen.has(vezaId)) {
    out.push({
      id: vezaId,
      name: thread.vezaSpecialist,
      initials: vezaMsg?.authorInitials || initialsOf(thread.vezaSpecialist),
      role: thread.vezaRole,
      side: 'veza',
    });
  }
  return out;
}

function hashtagOf(db: MockDbState, thread: ChatThread): string | undefined {
  if (thread.hashtag) return thread.hashtag;
  if (thread.requestId) {
    const req = db.requests.find((r) => r.id === thread.requestId);
    const n = req ? requestNumberOf(req.code) : null;
    if (n !== null) return `#З-${n}`;
  }
  return thread.section ? `#${thread.section}` : undefined;
}

function previewOf(m: ChatMessage): ChatReplyPreview {
  if (m.deletedAt) return { seq: m.seq, authorName: m.authorName, text: '', deleted: true };
  const text = m.text.replace(/\s+/g, ' ').trim();
  const att = m.attachments?.[0] ?? m.attachment;
  return {
    seq: m.seq,
    authorName: m.authorName,
    text: (text || att?.label || '').slice(0, 160),
  };
}

function decorate(m: ChatMessage, all: Map<string, ChatMessage>): ChatMessage {
  const out: ChatMessage = { ...m };
  if (m.attachment && !m.attachments) out.attachments = [m.attachment];
  if (m.replyToId) {
    const target = all.get(m.replyToId);
    if (target) out.replyPreview = previewOf(target);
  }
  return out;
}

function readSeqOf(thread: ChatThread, user: UserProfile): number {
  return thread.readMarkers?.[user.id] ?? 0;
}

function counters(thread: ChatThread, user: UserProfile, visible: ChatMessage[]) {
  const scope = { viewerId: user.id, seesInternal: seesInternal(user) };
  const unread = unreadMessages(visible, readSeqOf(thread, user), scope);
  return {
    unreadCount: unread.length,
    mentionUnread: unread.filter((m) => m.mentions?.includes(user.id)).length,
  };
}

function pageResult(
  db: MockDbState,
  thread: ChatThread,
  user: UserProfile,
  visible: ChatMessage[],
  slice: { items: ChatMessage[]; hasMoreBefore: boolean; hasMoreAfter: boolean },
  nowMs: number,
  withPinned: boolean,
): ChatPageResult {
  const byId = new Map(visible.map((m) => [m.id, m]));
  const c = counters(thread, user, visible);
  void db;
  return {
    messages: slice.items.map((m) => decorate(m, byId)),
    rev: thread.rev ?? 0,
    lastSeq: lastSeqOf(visible),
    hasMoreBefore: slice.hasMoreBefore,
    hasMoreAfter: slice.hasMoreAfter,
    myReadSeq: readSeqOf(thread, user),
    peerReadSeq: thread.vezaReadSeq ?? 0,
    unreadCount: c.unreadCount,
    mentionUnread: c.mentionUnread,
    closedAt: thread.closedAt,
    turn: thread.turn,
    typing: getActiveTyping(thread.id, user.id),
    pinned: withPinned
      ? visible.filter((m) => m.pinnedAt && !m.deletedAt).map((m) => decorate(m, byId))
      : undefined,
    serverNow: new Date(nowMs).toISOString(),
  };
}

/** Тема для списка и первой загрузки: последние сообщения и счётчики смотрящего. */
export function threadForViewer(
  db: MockDbState,
  thread: ChatThread,
  user: UserProfile,
  window: number = SUMMARY_WINDOW,
): ChatThread {
  prepareThread(thread);
  const visible = visibleMessages(thread, user);
  const slice = selectPage(visible as Array<ChatMessage & { seq: number; rev: number }>, { limit: window });
  const byId = new Map(visible.map((m) => [m.id, m]));
  const c = counters(thread, user, visible);
  const { readMarkers: _rm, vezaReadSeq: _vr, ...rest } = thread;
  void _rm;
  void _vr;
  return {
    ...rest,
    hashtag: hashtagOf(db, thread),
    participants: participantsOf(db, thread),
    messages: slice.items.map((m) => decorate(m, byId)),
    unreadCount: c.unreadCount,
    mentionUnread: c.mentionUnread,
    rev: thread.rev ?? 0,
    lastSeq: lastSeqOf(visible),
    totalCount: visible.length,
    hasMoreBefore: slice.hasMoreBefore,
    myReadSeq: readSeqOf(thread, user),
    peerReadSeq: thread.vezaReadSeq ?? 0,
  };
}

export function listThreadsForViewer(
  db: MockDbState,
  user: UserProfile,
  window: number = SUMMARY_WINDOW,
): ChatThread[] {
  ensureChatTopics(db, user);
  return db.threads
    .filter((t) => canSeeThread(db, user, t))
    .map((t) => threadForViewer(db, t, user, window));
}

// ---------- темы ----------

/** Темы создаются по ходу дела: общая — на проект, отдельная — на отправленную заявку. */
export function ensureChatTopics(db: MockDbState, user: UserProfile): void {
  if (isVezaStaff(user) || user.role === 'designer_viewer') return;
  const nowIso = new Date().toISOString();
  for (const project of db.projects) {
    if (project.archived || !can(user, 'project:read', project)) continue;
    const label = project.shortName || project.name;
    if (!db.threads.some((t) => t.projectId === project.id && !t.requestId && !t.topicKind)) {
      db.threads.push({
        id: `thread-${project.id}`,
        projectId: project.id,
        subject: `Общие вопросы · ${label}`,
        vezaSpecialist: 'Инженер ВЕЗА',
        vezaRole: 'Ответит дежурный инженер',
        vezaPhoneExt: '',
        unreadCount: 0,
        updatedAt: nowIso,
        turn: 'none',
        messages: [],
        rev: 0,
      });
    }
  }
  for (const req of db.requests) {
    if (req.status === 'draft') continue;
    const project = projectOf(db, req.projectId);
    if (!project || !can(user, 'project:read', project)) continue;
    if (db.threads.some((t) => t.requestId === req.id)) continue;
    db.threads.push({
      id: `thread-req-${req.id}`,
      projectId: req.projectId,
      requestId: req.id,
      subject: `${req.code} · ${req.title}`,
      vezaSpecialist: 'Инженер ВЕЗА',
      vezaRole: 'Ответит инженер, ведущий заявку',
      vezaPhoneExt: '',
      unreadCount: 0,
      updatedAt: req.updatedAt,
      turn: 'none',
      messages: [],
      rev: 0,
    });
  }
}

const MAX_TOPIC_TITLE = 120;
const MAX_TOPICS_PER_PROJECT = 100;

/** Новая тема от проектировщика: обращение в поддержку или обсуждение в проекте. */
export function createChatTopic(
  db: MockDbState,
  user: UserProfile,
  input: { projectId: string; title: string; kind: 'support' | 'discussion' },
): ChatThread {
  const project = projectOf(db, String(input?.projectId ?? ''));
  if (!project || !can(user, 'project:read', project)) {
    throw new ApiError('FORBIDDEN', 'Нет доступа к этому проекту.');
  }
  if (project.archived) throw new ApiError('VALIDATION', 'Проект в архиве: новую тему создать нельзя.');
  if (!canWriteChat(db, user, project)) {
    throw new ApiError('FORBIDDEN', 'У вашей роли нет прав на запись в переписку.');
  }
  if (input.kind !== 'support' && input.kind !== 'discussion') {
    throw new ApiError('VALIDATION', 'Неизвестный вид темы.');
  }
  const title = typeof input.title === 'string' ? input.title.trim() : '';
  if (!title) throw new ApiError('VALIDATION', 'Введите название темы.');
  if (title.length > MAX_TOPIC_TITLE) {
    throw new ApiError('VALIDATION', `Название темы длиннее ${MAX_TOPIC_TITLE} знаков.`);
  }
  if (db.threads.filter((t) => t.projectId === project.id && t.topicKind).length >= MAX_TOPICS_PER_PROJECT) {
    throw new ApiError('VALIDATION', 'В проекте слишком много тем. Продолжите одну из прежних.');
  }
  const thread: ChatThread = {
    id: newId('thread'),
    projectId: project.id,
    topicKind: input.kind,
    subject: title,
    vezaSpecialist: input.kind === 'support' ? 'Поддержка ВЕЗА' : 'Инженер ВЕЗА',
    vezaRole: '',
    vezaPhoneExt: '',
    unreadCount: 0,
    updatedAt: new Date().toISOString(),
    turn: 'none',
    messages: [],
    rev: 0,
  };
  db.threads.push(thread);
  return threadForViewer(db, thread, user, SUMMARY_WINDOW);
}

// ---------- запись ----------

function bumpRev(thread: ChatThread): number {
  thread.rev = (thread.rev ?? 0) + 1;
  return thread.rev;
}

/** Добавляет сообщение в конец темы: `seq` и `rev` назначает сервер. */
export function appendThreadMessage(
  thread: ChatThread,
  partial: Omit<ChatMessage, 'id' | 'seq' | 'rev'> & { id?: string },
): ChatMessage {
  prepareThread(thread);
  const seq = lastSeqOf(thread.messages) + 1;
  const rev = bumpRev(thread);
  const msg: ChatMessage = { ...partial, id: partial.id ?? `${thread.id}#${seq}`, seq, rev };
  thread.messages.push(msg);
  thread.updatedAt = msg.timestamp;
  return msg;
}

function sanitizeName(name: string): string {
  const tail = String(name ?? '').split(/[\\/]/).pop() ?? '';
  const base = tail.replace(/[\u0000-\u001f<>:"|?*]+/g, '_').trim().replace(/^\.+/, '');
  return (base || 'файл').slice(0, 120);
}

function base64Size(b64: string): number {
  const pad = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((b64.length * 3) / 4) - pad);
}

const IMAGE_MIME = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);

function storeFiles(
  db: MockDbState,
  thread: ChatThread,
  files: ChatFileInput[],
  messageStamp: string,
): ChatAttachment[] {
  if (files.length > MAX_FILES_PER_MESSAGE) {
    throw new ApiError('VALIDATION', `Не больше ${MAX_FILES_PER_MESSAGE} файлов в одном сообщении.`);
  }
  let total = 0;
  const out: ChatAttachment[] = [];
  const staged: Array<{ id: string; threadId: string; name: string; mime: string; size: number; dataBase64: string }> = [];
  files.forEach((f, i) => {
    if (typeof f.dataBase64 !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(f.dataBase64)) {
      throw new ApiError('VALIDATION', 'Файл повреждён при передаче.');
    }
    const size = base64Size(f.dataBase64);
    if (size === 0) throw new ApiError('VALIDATION', `Файл «${sanitizeName(f.name)}» пустой.`);
    if (size > MAX_FILE_BYTES) {
      throw new ApiError('VALIDATION', `Файл «${sanitizeName(f.name)}» больше 10 МБ.`);
    }
    total += size;
    if (total > MAX_MESSAGE_BYTES) {
      throw new ApiError('VALIDATION', 'Вложения одного сообщения больше 15 МБ.');
    }
    const name = sanitizeName(f.name);
    const mime = typeof f.mime === 'string' && /^[\w.+-]+\/[\w.+-]+$/.test(f.mime) ? f.mime.toLowerCase() : 'application/octet-stream';
    const id = `cf-${thread.id}-${messageStamp}-${i}-${Math.random().toString(36).slice(2, 8)}`;
    staged.push({ id, threadId: thread.id, name, mime, size, dataBase64: f.dataBase64 });
    const isImage = IMAGE_MIME.has(mime);
    const preview =
      isImage &&
      typeof f.preview === 'string' &&
      f.preview.length <= MAX_PREVIEW_LENGTH &&
      /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(f.preview)
        ? f.preview
        : undefined;
    out.push({
      type: isImage ? 'image' : 'file',
      refId: id,
      label: name,
      meta: formatSize(size),
      mime,
      size,
      preview,
      path: `07 Переписка/${sanitizeName(thread.subject)}/${name}`,
    });
  });
  db.chatFiles ??= {};
  for (const rec of staged) {
    db.chatFiles[rec.id] = rec;
  }
  return out;
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} Б`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} КБ`;
  return `${(bytes / 1024 / 1024).toFixed(1).replace('.', ',')} МБ`;
}

const EXTERNAL_PROVIDERS = new Set(['yandex_disk', 'google_drive', 'mail_cloud', 'onedrive', 'external']);

function liveRefs(
  db: MockDbState,
  user: UserProfile,
  thread: ChatThread,
  refs: ChatAttachment[],
): ChatAttachment[] {
  const out: ChatAttachment[] = [];
  for (const a of refs.slice(0, MAX_FILES_PER_MESSAGE)) {
    if (a.type === 'request') {
      const req: SelectionRequest | undefined = db.requests.find((r) => r.id === a.refId);
      if (!req || req.projectId !== thread.projectId) continue;
      if (!can(user, 'request:read', projectOf(db, req.projectId))) continue;
      out.push({ type: 'request', refId: req.id, label: String(a.label ?? req.code).slice(0, 120), meta: String(a.meta ?? '').slice(0, 120) });
    } else if (a.type === 'calculation') {
      const calc = db.calculations.find((c) => c.id === a.refId);
      if (!calc || calc.projectId !== thread.projectId) continue;
      out.push({ type: 'calculation', refId: calc.id, label: String(a.label ?? '').slice(0, 120), meta: String(a.meta ?? '').slice(0, 120) });
    } else if (a.type === 'external_link' || (a.storageKind === 'external_link' && typeof a.externalUrl === 'string')) {
      const url = typeof a.externalUrl === 'string' ? a.externalUrl.trim() : '';
      if (!url || url.length > 2048 || !/^https:\/\//i.test(url)) continue;
      let validUrl = false;
      try {
        const parsed = new URL(url);
        validUrl = parsed.protocol === 'https:' && Boolean(parsed.hostname);
      } catch {
        validUrl = false;
      }
      if (!validUrl) continue;
      const provider = (
        typeof a.externalProvider === 'string' && EXTERNAL_PROVIDERS.has(a.externalProvider)
          ? a.externalProvider
          : 'external'
      ) as ChatAttachment['externalProvider'];
      const linkStatus: ChatAttachment['linkStatus'] = a.linkStatus === 'access_issue' ? 'access_issue' : 'active';
      const refId =
        typeof a.refId === 'string' && a.refId.trim()
          ? a.refId.trim().slice(0, 120)
          : `ext-${Date.now().toString(36)}-${out.length}`;
      const label = String(a.label ?? '').trim().slice(0, 200) || url.slice(0, 120);
      out.push({
        type: 'external_link',
        refId,
        label,
        meta: String(a.meta ?? '').slice(0, 160),
        mime: typeof a.mime === 'string' && a.mime.trim() ? a.mime.trim().slice(0, 80) : 'text/x-uri',
        size: 0,
        storage: a.storage === 'lkin' ? 'lkin' : 'local',
        projectId: thread.projectId,
        storageKind: 'external_link',
        externalUrl: url,
        externalProvider: provider,
        declaredSizeLabel: typeof a.declaredSizeLabel === 'string' ? a.declaredSizeLabel.trim().slice(0, 60) || undefined : undefined,
        accessNote: typeof a.accessNote === 'string' ? a.accessNote.trim().slice(0, 300) || undefined : undefined,
        linkStatus,
        fileId: typeof a.fileId === 'string' && a.fileId.trim() ? a.fileId.trim().slice(0, 120) : undefined,
        revision: typeof a.revision === 'number' && Number.isFinite(a.revision) && a.revision > 0 ? Math.floor(a.revision) : undefined,
      });
    }
  }
  return out;
}

export function postChatMessage(
  db: MockDbState,
  user: UserProfile,
  threadId: string,
  input: PostInput,
  nowMs: number,
): ChatPageResult {
  const thread = requireChatWrite(db, user, threadId);
  const visible = visibleMessages(thread, user);

  if (input.clientId !== undefined && !/^[\w-]{6,64}$/.test(input.clientId)) {
    throw new ApiError('VALIDATION', 'Неверный ключ отправки.');
  }
  // Повторная отправка того же сообщения (обрыв связи после записи): вернуть прежнее.
  if (input.clientId) {
    const prev = thread.messages.find((m) => m.clientId === input.clientId && m.authorId === user.id);
    if (prev) {
      const res = pageResult(db, thread, user, visible, { items: [prev], hasMoreBefore: false, hasMoreAfter: false }, nowMs, false);
      return { ...res, duplicate: true };
    }
  }
  if (thread.closedAt) throw new ApiError('VALIDATION', 'Тема закрыта: писать в неё нельзя.');

  const internal = Boolean(input.internal);
  if (internal && !can(user, 'internal_note:write')) {
    throw new ApiError('FORBIDDEN', 'Внутренние заметки доступны только сотрудникам ВЕЗА.');
  }
  const text = (input.text ?? '').trim();
  if (text.length > MAX_TEXT_LENGTH) {
    throw new ApiError('VALIDATION', `Сообщение длиннее ${MAX_TEXT_LENGTH} знаков.`);
  }
  const files = input.files ?? [];
  const storageFiles = input.storageFiles ?? [];
  const refs = input.attachments ?? [];
  const validRefs = liveRefs(db, user, thread, refs);
  if (!text && files.length === 0 && storageFiles.length === 0 && validRefs.length === 0) {
    throw new ApiError('VALIDATION', 'Сообщение пустое.');
  }
  if (input.replyToId) {
    const target = visible.find((m) => m.id === input.replyToId);
    if (!target) throw new ApiError('VALIDATION', 'Сообщение, на которое вы отвечаете, не найдено.');
    if (target.deletedAt) throw new ApiError('VALIDATION', 'Сообщение, на которое вы отвечаете, удалено.');
  }

  const participants = participantsOf(db, thread);
  const mentions = [...new Set(input.mentions ?? [])].filter((id) => participants.some((p) => p.id === id));

  const nowIso = new Date(nowMs).toISOString();
  const stamp = `${nowMs.toString(36)}-${(lastSeqOf(thread.messages) + 1).toString(36)}`;
  if (files.length + storageFiles.length > MAX_FILES_PER_MESSAGE) {
    throw new ApiError('VALIDATION', `Не больше ${MAX_FILES_PER_MESSAGE} файлов в одном сообщении.`);
  }
  const proxyAtts: ChatAttachment[] = [];
  for (const sf of storageFiles.slice(0, MAX_FILES_PER_MESSAGE)) {
    if (!sf || typeof sf !== 'object') continue;
    const id = typeof sf.id === 'string' ? sf.id.trim().slice(0, 120) : '';
    if (!id) continue;
    const name = sanitizeName(sf.name);
    const mime =
      typeof sf.mime === 'string' && /^[\w.+-]+\/[\w.+-]+$/.test(sf.mime)
        ? sf.mime.toLowerCase()
        : 'application/octet-stream';
    const size =
      typeof sf.size === 'number' && Number.isFinite(sf.size) && sf.size >= 0
        ? Math.min(Math.floor(sf.size), 10 * 1024 * 1024 * 1024)
        : 0;
    const isImage = IMAGE_MIME.has(mime);
    const preview =
      isImage &&
      typeof sf.preview === 'string' &&
      sf.preview.length <= MAX_PREVIEW_LENGTH &&
      /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(sf.preview)
        ? sf.preview
        : undefined;
    const safePath = typeof sf.path === 'string' ? sf.path.trim().slice(0, 500) : '';
    proxyAtts.push({
      type: isImage ? 'image' : 'file',
      refId: id,
      label: name,
      meta: formatSize(size),
      mime,
      size,
      preview,
      path: safePath,
      storage: 'lkin',
      projectId: thread.projectId,
    });
  }
  if (!text && files.length === 0 && proxyAtts.length === 0 && validRefs.length === 0) {
    throw new ApiError('VALIDATION', 'Сообщение пустое.');
  }
  const attachments = [...validRefs, ...storeFiles(db, thread, files, stamp), ...proxyAtts];
  if (!text && attachments.length === 0) {
    throw new ApiError('VALIDATION', 'Сообщение пустое.');
  }
  const senderIsVeza = isVezaStaff(user);

  const msg = appendThreadMessage(thread, {
    sender: senderIsVeza ? 'veza' : 'user',
    authorId: user.id,
    authorName: user.name,
    authorInitials: user.initials,
    authorRole: user.roleLabel,
    timestamp: nowIso,
    text,
    attachments: attachments.length ? attachments : undefined,
    attachment: attachments[0],
    internal: internal || undefined,
    clientId: input.clientId,
    replyToId: input.replyToId,
    mentions: mentions.length ? mentions : undefined,
  });
  if (!internal) thread.turn = senderIsVeza ? 'designer' : 'veza';
  if (senderIsVeza) thread.vezaReadSeq = Math.max(thread.vezaReadSeq ?? 0, msg.seq as number);

  const nextVisible = visibleMessages(thread, user);
  return pageResult(db, thread, user, nextVisible, { items: [msg], hasMoreBefore: false, hasMoreAfter: false }, nowMs, false);
}

export function fetchChatPage(
  db: MockDbState,
  user: UserProfile,
  threadId: string,
  query: PageQuery,
  nowMs: number,
): ChatPageResult {
  const thread = requireThread(db, user, threadId);
  const visible = visibleMessages(thread, user);
  const slice = selectPage(visible as Array<ChatMessage & { seq: number; rev: number }>, {
    beforeSeq: num(query.beforeSeq),
    afterSeq: num(query.afterSeq),
    sinceRev: num(query.sinceRev),
    aroundSeq: num(query.aroundSeq),
    limit: query.limit === undefined ? undefined : clampLimit(Number(query.limit)),
  });
  return pageResult(db, thread, user, visible, slice, nowMs, query.sinceRev === undefined);
}

function num(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}

function requireOwn(thread: ChatThread, user: UserProfile, messageId: string, visible: ChatMessage[]): ChatMessage {
  const msg = visible.find((m) => m.id === messageId);
  if (!msg) throw new ApiError('NOT_FOUND', 'Сообщение не найдено.');
  return msg;
}

export function editChatMessage(
  db: MockDbState,
  user: UserProfile,
  threadId: string,
  messageId: string,
  text: string,
  nowMs: number,
): ChatPageResult {
  const thread = requireChatWrite(db, user, threadId);
  const visible = visibleMessages(thread, user);
  const msg = requireOwn(thread, user, messageId, visible);
  if (!canEditMessage(msg, user.id, nowMs)) {
    throw new ApiError(
      'FORBIDDEN',
      msg.authorId !== user.id
        ? 'Править можно только своё сообщение.'
        : 'Править сообщение можно в течение суток после отправки.',
    );
  }
  const next = (text ?? '').trim();
  if (next.length > MAX_TEXT_LENGTH) {
    throw new ApiError('VALIDATION', `Сообщение длиннее ${MAX_TEXT_LENGTH} знаков.`);
  }
  const hasAttachments = Boolean(msg.attachments?.length || msg.attachment);
  if (!next && !hasAttachments) throw new ApiError('VALIDATION', 'Сообщение пустое.');
  if (next !== msg.text) {
    msg.text = next;
    msg.editedAt = new Date(nowMs).toISOString();
    msg.rev = bumpRev(thread);
  }
  return pageResult(db, thread, user, visible, { items: [msg], hasMoreBefore: false, hasMoreAfter: false }, nowMs, false);
}

export function deleteChatMessage(
  db: MockDbState,
  user: UserProfile,
  threadId: string,
  messageId: string,
  nowMs: number,
): ChatPageResult {
  const thread = requireChatWrite(db, user, threadId);
  const visible = visibleMessages(thread, user);
  const msg = requireOwn(thread, user, messageId, visible);
  if (msg.deletedAt && msg.authorId === user.id) {
    // Повторное удаление: то же состояние.
    return pageResult(db, thread, user, visible, { items: [msg], hasMoreBefore: false, hasMoreAfter: false }, nowMs, true);
  }
  if (!canDeleteMessage(msg, user.id, nowMs)) {
    throw new ApiError(
      'FORBIDDEN',
      msg.authorId !== user.id
        ? 'Удалять можно только своё сообщение.'
        : 'Удалить сообщение можно в течение суток после отправки.',
    );
  }
  // Надгробие: место в ленте и ответы на сообщение остаются, содержимое — нет.
  // Файлы в хранилище проекта не удаляются.
  msg.text = '';
  msg.attachment = undefined;
  msg.attachments = undefined;
  msg.mentions = undefined;
  msg.pinnedAt = undefined;
  msg.deletedAt = new Date(nowMs).toISOString();
  msg.rev = bumpRev(thread);
  return pageResult(db, thread, user, visible, { items: [msg], hasMoreBefore: false, hasMoreAfter: false }, nowMs, true);
}

export function pinChatMessage(
  db: MockDbState,
  user: UserProfile,
  threadId: string,
  messageId: string,
  pinned: boolean,
  nowMs: number,
): ChatPageResult {
  const thread = requireChatWrite(db, user, threadId);
  const visible = visibleMessages(thread, user);
  const msg = requireOwn(thread, user, messageId, visible);
  if (msg.deletedAt || msg.kind === 'system') {
    throw new ApiError('VALIDATION', 'Это сообщение закрепить нельзя.');
  }
  if (pinned && !msg.pinnedAt) {
    if (visible.filter((m) => m.pinnedAt && !m.deletedAt).length >= MAX_PINNED) {
      throw new ApiError('VALIDATION', `Закреплено уже ${MAX_PINNED} сообщений. Открепите лишнее.`);
    }
    msg.pinnedAt = new Date(nowMs).toISOString();
    msg.rev = bumpRev(thread);
  } else if (!pinned && msg.pinnedAt) {
    msg.pinnedAt = undefined;
    msg.rev = bumpRev(thread);
  }
  return pageResult(db, thread, user, visible, { items: [msg], hasMoreBefore: false, hasMoreAfter: false }, nowMs, true);
}

export function markChatRead(
  db: MockDbState,
  user: UserProfile,
  threadId: string,
  upToSeq: number | undefined,
  nowMs: number,
): ChatPageResult {
  const thread = requireThread(db, user, threadId);
  const visible = visibleMessages(thread, user);
  const last = lastSeqOf(visible);
  thread.readMarkers ??= {};
  const target = upToSeq === undefined ? last : upToSeq;
  thread.readMarkers[user.id] = advanceReadMarker(thread.readMarkers[user.id] ?? 0, target, last);
  if (isVezaStaff(user)) thread.vezaReadSeq = advanceReadMarker(thread.vezaReadSeq ?? 0, target, last);
  return pageResult(db, thread, user, visible, { items: [], hasMoreBefore: false, hasMoreAfter: false }, nowMs, false);
}

/** Прочитать тему целиком (уведомление, «прочитать всё»). */
export function markAllRead(db: MockDbState, user: UserProfile, thread: ChatThread): void {
  prepareThread(thread);
  const last = lastSeqOf(visibleMessages(thread, user));
  thread.readMarkers ??= {};
  thread.readMarkers[user.id] = advanceReadMarker(thread.readMarkers[user.id] ?? 0, last, last);
}

// ---------- поиск и файлы ----------

function snippet(text: string, q: string): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  const at = flat.toLowerCase().indexOf(q.toLowerCase());
  if (at < 0) return flat.slice(0, 120);
  const from = Math.max(0, at - 40);
  return `${from > 0 ? '…' : ''}${flat.slice(from, at + q.length + 80)}${at + q.length + 80 < flat.length ? '…' : ''}`;
}

export function searchChatMessages(
  db: MockDbState,
  user: UserProfile,
  query: string,
  threadId?: string,
  limit = 50,
): ChatSearchHit[] {
  const q = (query ?? '').trim();
  const tag = q.startsWith('#') ? parseHashtags(q)[0] : undefined;
  if (!tag && q.length < 2) return [];
  const threads = threadId ? [requireThread(db, user, threadId)] : db.threads.filter((t) => canSeeThread(db, user, t));
  const hits: ChatSearchHit[] = [];
  const lower = q.toLowerCase();
  for (const thread of threads) {
    prepareThread(thread);
    for (const m of visibleMessages(thread, user)) {
      if (m.deletedAt || m.kind === 'system') continue;
      let found = false;
      if (tag) {
        found = parseHashtags(m.text).some((h) => hashtagKey(h.ref) === hashtagKey(tag.ref));
      } else {
        const attach = (m.attachments ?? (m.attachment ? [m.attachment] : [])).map((a) => a.label).join(' ');
        found = `${m.text} ${m.authorName} ${attach}`.toLowerCase().includes(lower);
      }
      if (found) {
        hits.push({
          threadId: thread.id,
          messageId: m.id,
          seq: m.seq as number,
          authorName: m.authorName,
          timestamp: m.timestamp,
          snippet: snippet(m.text || (m.attachments?.[0]?.label ?? ''), tag ? q : q),
        });
      }
    }
  }
  hits.sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp) || b.seq - a.seq);
  return hits.slice(0, Math.max(1, Math.min(100, limit)));
}

export function getChatFile(
  db: MockDbState,
  user: UserProfile,
  fileId: string,
): { name: string; mime: string; size: number; dataBase64: string } {
  const rec = db.chatFiles?.[fileId];
  if (!rec) throw new ApiError('NOT_FOUND', 'Файл не найден.');
  const thread = requireThread(db, user, rec.threadId);
  // Файл виден, пока на него ссылается видимое смотрящему сообщение.
  const referenced = visibleMessages(thread, user).some(
    (m) => !m.deletedAt && (m.attachments ?? (m.attachment ? [m.attachment] : [])).some((a) => a.refId === fileId),
  );
  if (!referenced) throw new ApiError('NOT_FOUND', 'Файл не найден.');
  return { name: rec.name, mime: rec.mime, size: rec.size, dataBase64: rec.dataBase64 };
}

export { EDIT_WINDOW_MS };

// ── Индикатор набора текста в памяти (TTL 6 с, в БД не пишется) ──────────────
const TYPING_TTL_MS = 6000;
const typingByThread = new Map<string, Map<string, { name: string; until: number }>>();

export function getActiveTyping(threadId: string, excludeUserId?: string, nowMs = Date.now()): Array<{ userId: string; name: string }> {
  const m = typingByThread.get(threadId);
  if (!m) return [];
  const out: Array<{ userId: string; name: string }> = [];
  for (const [uid, info] of m.entries()) {
    if (info.until <= nowMs) {
      m.delete(uid);
    } else if (uid !== excludeUserId) {
      out.push({ userId: uid, name: info.name });
    }
  }
  if (m.size === 0) typingByThread.delete(threadId);
  return out;
}

export async function setChatTyping(threadId: string, nowMs = Date.now()): Promise<{ ok: true }> {
  const db = _getTypingDb();
  const user = db.users.find((u) => u.id === db.currentUserId);
  if (!user) return { ok: true };
  const thread = db.threads.find((th) => th.id === threadId);
  if (!thread || !canWriteChat(db, user, projectOf(db, thread.projectId))) return { ok: true };
  let m = typingByThread.get(threadId);
  if (!m) {
    m = new Map();
    typingByThread.set(threadId, m);
  }
  m.set(user.id, { name: user.name, until: nowMs + TYPING_TTL_MS });
  return { ok: true };
}
