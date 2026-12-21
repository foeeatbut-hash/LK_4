import { renderMailTemplate, signUnsubscribeToken } from './templates';
import type { MailOutbox } from './outbox';

export const MESSAGE_DIGEST_WINDOW_MS = 10 * 60 * 1000;
export const MESSAGE_DIGEST_PREVIEW_LEN = 200;

export interface PendingMessageItem {
  userId: string;
  to: string;
  projectId: string;
  projectName: string;
  topic: string;
  authorName: string;
  body: string;
  linkUrl: string;
  receivedAt: number;
}

export class MessageDigestCollector {
  private readonly outbox: MailOutbox;
  private readonly windowMs: number;
  private readonly publicUrl: string;
  private readonly signingSecret: string;
  private buckets = new Map<string, PendingMessageItem[]>();
  private timer: NodeJS.Timeout | null = null;

  constructor(options: {
    outbox: MailOutbox;
    publicUrl: string;
    signingSecret: string;
    windowMs?: number;
  }) {
    this.outbox = options.outbox;
    this.publicUrl = options.publicUrl.replace(/\/+$/, '');
    this.signingSecret = options.signingSecret;
    this.windowMs = options.windowMs ?? MESSAGE_DIGEST_WINDOW_MS;
  }

  add(item: Omit<PendingMessageItem, 'receivedAt'>, nowMs = Date.now()): void {
    const key = `${item.userId}::${item.projectId}::${item.topic}`;
    const list = this.buckets.get(key) ?? [];
    list.push({ ...item, receivedAt: nowMs });
    this.buckets.set(key, list);
  }

  flushDue(nowMs = Date.now()): number {
    let queued = 0;
    for (const [key, items] of [...this.buckets.entries()]) {
      if (items.length === 0) {
        this.buckets.delete(key);
        continue;
      }
      const firstAt = items[0].receivedAt;
      if (nowMs - firstAt < this.windowMs) continue;

      this.buckets.delete(key);
      const first = items[0];
      const lines = [
        `Проект: ${first.projectName}`,
        `Тема: ${first.topic}`,
        `Новых сообщений: ${items.length}`,
        '',
        ...items.map((it, idx) => {
          const clean = it.body.trim();
          const preview =
            clean.length > MESSAGE_DIGEST_PREVIEW_LEN
              ? `${clean.slice(0, MESSAGE_DIGEST_PREVIEW_LEN)}…`
              : clean;
          return `${idx + 1}. ${it.authorName}: ${preview}`;
        }),
      ];
      const unsubToken = signUnsubscribeToken(first.userId, 'message', this.signingSecret);
      const rendered = renderMailTemplate({
        kind: 'message',
        subject: `ВЕЗА: новые сообщения по проекту «${first.projectName}» (${items.length})`,
        heading: `Новые сообщения ВЕЗА (${items.length})`,
        lines,
        actionUrl: first.linkUrl,
        actionLabel: 'Открыть переписку',
        unsubscribeUrl: `${this.publicUrl}/api/mail/unsubscribe?token=${encodeURIComponent(unsubToken)}`,
      });
      const rec = this.outbox.enqueue({
        kind: 'message',
        userId: first.userId,
        mail: { to: first.to, subject: rendered.subject, text: rendered.text, html: rendered.html },
        nowMs,
      });
      if (rec) queued++;
    }
    return queued;
  }

  start(pollMs = 15_000): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      this.flushDue(Date.now());
    }, pollMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}
