/**
 * Запросы нового Мессенджера (M1). Всё состояние — на сервере, в общей базе:
 * черновик, закреп, папки и отметка прочтения доходят и до другого компьютера
 * того же человека, и до собеседника на его сервере.
 */
import type { ChatMessage } from '../../store/chatStore';
import type { FolderRules, CustomFolder } from './chatFolders';

async function call<T = any>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body?.error || `Сервер ответил ${res.status}`);
  return body as T;
}
const json = (method: string, body: unknown): RequestInit => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

export const markChatRead = (messageId: string, topicId?: string | null) =>
  call('/api/chat/read', json('POST', { messageId, topicId: topicId || undefined }));

export const saveChatSetting = (chatKey: string, patch: { pinned?: boolean; muted?: boolean; archived?: boolean }) =>
  call('/api/chat/settings', json('PUT', { chatKey, ...patch }));

export const saveChatDraft = (chatKey: string, text: string, replyToId?: string | null) =>
  call('/api/chat/drafts', json('PUT', { chatKey, text, replyToId: replyToId || null }));

export const createFolder = (name: string, rules: FolderRules) => call<{ folder: CustomFolder }>('/api/chat/folders', json('POST', { name, rules }));
export const updateFolder = (id: string, patch: { name?: string; rules?: FolderRules }) => call<{ folder: CustomFolder }>(`/api/chat/folders/${encodeURIComponent(id)}`, json('PUT', patch));
export const deleteFolder = (id: string) => call(`/api/chat/folders/${encodeURIComponent(id)}`, { method: 'DELETE' });

export const sendTyping = (chatKey: string) => call('/api/chat/typing', json('POST', { chatKey }));
export const readTyping = (chatKey: string) => call<{ typing: Array<{ id: string; name: string }> }>(`/api/chat/typing?chat=${encodeURIComponent(chatKey)}`);

export const loadReaders = (messageId: string) =>
  call<{ read: Array<{ id: string; name: string; at: string }>; unread: Array<{ id: string; name: string }>; total: number }>(`/api/chat/messages/${encodeURIComponent(messageId)}/readers`);

export const loadThread = (rootId: string) => call<{ root: ChatMessage | null; replies: ChatMessage[] }>(`/api/chat/messages/${encodeURIComponent(rootId)}/thread`);

export interface TopicRow { id: string; title: string; hashtag: string; kind: string; closed: boolean; unread: number }
export const loadTopics = (groupId: string) => call<{ topics: TopicRow[] }>(`/api/chat/groups/${encodeURIComponent(groupId)}/topics`);

const conv = (type: 'GROUP' | 'DIRECT', id: string) => `type=${type}&conversationId=${encodeURIComponent(id)}`;
export const loadPins = (type: 'GROUP' | 'DIRECT', id: string) => call<{ items: ChatMessage[] }>(`/api/chat/pins?${conv(type, id)}`);
export const loadLinks = (type: 'GROUP' | 'DIRECT', id: string) =>
  call<{ items: Array<{ messageId: string; createdAt: string; sender: string; value: string; internal: boolean }> }>(`/api/chat/links?${conv(type, id)}`);

export interface FileHit { id: string; fileName: string; fileSize: number; filePath: string; messageId: string; createdAt: string; sender: string; chatId: string; title: string }
export const searchFiles = (q: string, chatId?: string, signal?: AbortSignal) =>
  call<{ items: FileHit[]; truncated: boolean }>(`/api/chat/search/files?q=${encodeURIComponent(q)}${chatId ? `&chatId=${encodeURIComponent(chatId)}` : ''}`, { signal });

export interface MessageHit { chatId: string; messageId: string; snippet: string; createdAt: string; type: 'DIRECT' | 'GROUP'; title: string; peerId?: string; groupId?: string }
export const searchMessages = (q: string, opts: { chatId?: string; senderId?: string; since?: string; offset?: number; signal?: AbortSignal } = {}) =>
  call<{ results: MessageHit[]; total: number; truncated: boolean }>(`/api/chat/search?q=${encodeURIComponent(q)}&limit=30&offset=${opts.offset || 0}${opts.chatId ? `&chatId=${encodeURIComponent(opts.chatId)}` : ''}${opts.senderId ? `&senderId=${encodeURIComponent(opts.senderId)}` : ''}${opts.since ? `&since=${encodeURIComponent(opts.since)}` : ''}`, { signal: opts.signal });

/** Куда ведёт результат поиска: ключ «group=…» / «from=…» → тип и id */
export function chatTarget(chatId: string): { type: 'GROUP' | 'DIRECT'; id: string } | null {
  if (chatId.startsWith('group=')) return { type: 'GROUP', id: chatId.slice(6) };
  if (chatId.startsWith('from=')) return { type: 'DIRECT', id: chatId.slice(5) };
  return null;
}
