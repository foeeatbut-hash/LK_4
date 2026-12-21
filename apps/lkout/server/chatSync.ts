import { randomUUID } from 'node:crypto';
import { stripInternal, type ActorRef } from '@veza/core';
import type { ServiceClient } from './service/client';

export type StaffAliasMode = 'engineer' | 'veza';

export interface SyncedTopic {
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

export interface SyncedMessage {
  id: string;
  topicId: string;
  senderKind: 'designer' | 'veza' | 'system';
  senderLabel: string;
  external: boolean;
  content: string;
  replyToId: string | null;
  createdAt: string;
  deliveryStatus: 'sent' | 'queued';
  statusNote?: string;
}

export interface SyncResult<T> {
  ok: boolean;
  offline: boolean;
  fromCache: boolean;
  data: T;
  notice?: string;
}

interface PendingOutgoing {
  localId: string;
  actor: Extract<ActorRef, { kind: 'designer' }>;
  topicId: string;
  text: string;
  designerName?: string;
  orgName?: string;
  createdAt: string;
}

export const OFFLINE_SEND_NOTE = 'отправится при восстановлении связи';
const MAX_CACHE_ENTRIES = 500;

export class LkoutChatSync {
  private readonly client: ServiceClient;
  private readonly staffAliasMode: StaffAliasMode;
  private readonly topicsCache = new Map<string, SyncedTopic[]>();
  private readonly messagesCache = new Map<string, SyncedMessage[]>();
  private readonly pendingQueue: PendingOutgoing[] = [];
  private flushPromise: Promise<{ sent: number; remaining: number }> | null = null;

  constructor(options: { client: ServiceClient; staffAliasMode?: StaffAliasMode }) {
    this.client = options.client;
    this.staffAliasMode = options.staffAliasMode ?? 'engineer';
  }

  private setBoundedCache<V>(cache: Map<string, V>, key: string, value: V): void {
    if (cache.has(key)) {
      cache.delete(key);
    } else if (cache.size >= MAX_CACHE_ENTRIES) {
      const oldestKey = cache.keys().next().value;
      if (oldestKey !== undefined) cache.delete(oldestKey);
    }
    cache.set(key, value);
  }

  private maskStaffLabel(senderKind: SyncedMessage['senderKind'], rawLabel: string): string {
    if (senderKind !== 'veza') return rawLabel;
    return this.staffAliasMode === 'veza' ? 'ВЕЗА' : 'Инженер ВЕЗА';
  }

  private sanitizeTopic(raw: Record<string, unknown>): SyncedTopic | null {
    const clean = stripInternal(raw);
    if (clean.visibility !== 'all') return null;
    if (clean.kind !== 'designer' && clean.kind !== 'request') return null;
    if (typeof clean.id !== 'string' || typeof clean.projectId !== 'string') return null;
    return {
      id: clean.id,
      projectId: clean.projectId,
      kind: clean.kind,
      requestId: typeof clean.requestId === 'string' ? clean.requestId : null,
      requestNumber: typeof clean.requestNumber === 'number' ? clean.requestNumber : null,
      title: typeof clean.title === 'string' ? clean.title : '',
      hashtag: typeof clean.hashtag === 'string' ? clean.hashtag : '',
      visibility: 'all',
      closedAt: typeof clean.closedAt === 'string' ? clean.closedAt : null,
      order: typeof clean.order === 'number' ? clean.order : 0,
    };
  }

  private sanitizeMessage(raw: Record<string, unknown>): SyncedMessage | null {
    if (raw.internal === true) return null;
    const clean = stripInternal(raw);
    if (typeof clean.id !== 'string' || typeof clean.topicId !== 'string' || typeof clean.content !== 'string') {
      return null;
    }
    const senderKind: SyncedMessage['senderKind'] =
      clean.senderKind === 'designer' || clean.senderKind === 'system' ? clean.senderKind : 'veza';
    const rawLabel = typeof clean.senderLabel === 'string' ? clean.senderLabel : 'ВЕЗА';
    return {
      id: clean.id,
      topicId: clean.topicId,
      senderKind,
      senderLabel: this.maskStaffLabel(senderKind, rawLabel),
      external: senderKind === 'designer',
      content: clean.content,
      replyToId: typeof clean.replyToId === 'string' ? clean.replyToId : null,
      createdAt: typeof clean.createdAt === 'string' ? clean.createdAt : new Date().toISOString(),
      deliveryStatus: 'sent',
    };
  }

  async listTopics(
    actor: Extract<ActorRef, { kind: 'designer' }>,
    projectIds: readonly string[],
  ): Promise<SyncResult<SyncedTopic[]>> {
    const cacheKey = `${actor.userId}:${[...projectIds].sort().join(',')}`;
    try {
      const res = await this.client.serviceCall<{ ok?: boolean; topics?: Record<string, unknown>[] }>(
        '/api/service/chat',
        { op: 'topics', projectIds },
        actor,
      );
      if (res.ok && Array.isArray(res.data?.topics)) {
        const topics = res.data.topics
          .map((t) => this.sanitizeTopic(t))
          .filter((t): t is SyncedTopic => t !== null);
        this.setBoundedCache(this.topicsCache, cacheKey, topics);
        return { ok: true, offline: false, fromCache: false, data: topics };
      }
      throw new Error(`HTTP ${res.status}`);
    } catch {
      const cached = this.topicsCache.get(cacheKey) ?? [];
      return { ok: true, offline: true, fromCache: true, data: cached };
    }
  }

  async listMessages(
    actor: Extract<ActorRef, { kind: 'designer' }>,
    topicId: string,
    opts?: { before?: string; limit?: number },
  ): Promise<SyncResult<SyncedMessage[]>> {
    try {
      const res = await this.client.serviceCall<{ ok?: boolean; messages?: Record<string, unknown>[] }>(
        '/api/service/chat',
        { op: 'messages', topicId, before: opts?.before, limit: opts?.limit ?? 50 },
        actor,
      );
      if (res.ok && Array.isArray(res.data?.messages)) {
        const synced = res.data.messages
          .map((m) => this.sanitizeMessage(m))
          .filter((m): m is SyncedMessage => m !== null);
        const queued = this.pendingMessagesForTopic(topicId);
        const combined = [...synced, ...queued];
        this.setBoundedCache(this.messagesCache, topicId, combined);
        return { ok: true, offline: false, fromCache: false, data: combined };
      }
      throw new Error(`HTTP ${res.status}`);
    } catch {
      const cached = this.messagesCache.get(topicId) ?? [];
      return { ok: true, offline: true, fromCache: true, data: cached };
    }
  }

  async sendMessage(
    actor: Extract<ActorRef, { kind: 'designer' }>,
    params: { topicId: string; text: string; designerName?: string; orgName?: string },
  ): Promise<SyncResult<SyncedMessage>> {
    const cleanText = params.text.trim();
    try {
      const res = await this.client.serviceCall<{ ok?: boolean; message?: Record<string, unknown> }>(
        '/api/service/chat',
        {
          op: 'send',
          topicId: params.topicId,
          text: cleanText,
          designerName: params.designerName,
          orgName: params.orgName,
        },
        actor,
      );
      if (res.ok && res.data?.message) {
        const msg = this.sanitizeMessage(res.data.message);
        if (msg) {
          const prev = this.messagesCache.get(params.topicId) ?? [];
          this.setBoundedCache(this.messagesCache, params.topicId, [...prev, msg]);
          return { ok: true, offline: false, fromCache: false, data: msg };
        }
      }
      if (res.status >= 400 && res.status < 500) {
        throw new Error(`Отклонено сервером (HTTP ${res.status})`);
      }
      throw new Error(`HTTP ${res.status}`);
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('Отклонено сервером')) throw err;
      const nowIso = new Date().toISOString();
      const localId = `local_${randomUUID().slice(0, 8)}`;
      const queuedMsg: SyncedMessage = {
        id: localId,
        topicId: params.topicId,
        senderKind: 'designer',
        senderLabel: params.designerName?.trim() || actor.userId,
        external: true,
        content: cleanText,
        replyToId: null,
        createdAt: nowIso,
        deliveryStatus: 'queued',
        statusNote: OFFLINE_SEND_NOTE,
      };
      this.pendingQueue.push({
        localId,
        actor,
        topicId: params.topicId,
        text: cleanText,
        designerName: params.designerName,
        orgName: params.orgName,
        createdAt: nowIso,
      });
      const prev = this.messagesCache.get(params.topicId) ?? [];
      this.setBoundedCache(this.messagesCache, params.topicId, [...prev, queuedMsg]);
      return {
        ok: true,
        offline: true,
        fromCache: true,
        data: queuedMsg,
        notice: OFFLINE_SEND_NOTE,
      };
    }
  }

  async flushPending(): Promise<{ sent: number; remaining: number }> {
    if (this.flushPromise) return this.flushPromise;
    this.flushPromise = this.runFlushPending().finally(() => {
      this.flushPromise = null;
    });
    return this.flushPromise;
  }

  private async runFlushPending(): Promise<{ sent: number; remaining: number }> {
    let sent = 0;
    while (this.pendingQueue.length > 0) {
      const item = this.pendingQueue[0]!;
      try {
        const res = await this.client.serviceCall<{ ok?: boolean; message?: Record<string, unknown> }>(
          '/api/service/chat',
          {
            op: 'send',
            topicId: item.topicId,
            text: item.text,
            designerName: item.designerName,
            orgName: item.orgName,
          },
          item.actor,
        );
        if (!res.ok || !res.data?.message) break;
        const confirmed = this.sanitizeMessage(res.data.message);
        this.pendingQueue.shift();
        if (confirmed) {
          const list = this.messagesCache.get(item.topicId) ?? [];
          this.setBoundedCache(
            this.messagesCache,
            item.topicId,
            list.map((m) => (m.id === item.localId ? confirmed : m)),
          );
        }
        sent += 1;
      } catch {
        break;
      }
    }
    return { sent, remaining: this.pendingQueue.length };
  }

  private pendingMessagesForTopic(topicId: string): SyncedMessage[] {
    return this.pendingQueue
      .filter((p) => p.topicId === topicId)
      .map((p) => ({
        id: p.localId,
        topicId: p.topicId,
        senderKind: 'designer',
        senderLabel: p.designerName?.trim() || p.actor.userId,
        external: true,
        content: p.text,
        replyToId: null,
        createdAt: p.createdAt,
        deliveryStatus: 'queued',
        statusNote: OFFLINE_SEND_NOTE,
      }));
  }
}
