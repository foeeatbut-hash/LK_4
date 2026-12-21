import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { MailTransport, OutgoingMail } from './transport';
import { isOptionalMailKind, type MailKind, type OptionalMailKind } from './templates';

// Повторы по карточке R03: 1 мин, 5 мин, 30 мин, 2 ч.
export const MAIL_RETRY_DELAYS_MS = [60_000, 300_000, 1_800_000, 7_200_000] as const;
export const MAIL_RATE_LIMIT_PER_MIN = 30;
export const MAIL_SENT_KEEP_MS = 24 * 60 * 60_000;
export const MAIL_FAILED_KEEP_MS = 7 * 24 * 60 * 60_000;
/** Письма с кодами, ссылками входа и сброса после отправки хранить в открытом виде незачем. */
const SENSITIVE_KINDS = new Set<string>(['code', 'invite', 'reset', 'access']);

export interface MailQueueRecord {
  id: string;
  kind: MailKind;
  userId?: string;
  mail: OutgoingMail;
  createdAt: string;
  attempts: number;
  nextAt: string;
  sentAt: string | null;
  failedAt: string | null;
  lastError?: string;
}

export type MailPreferences = Record<OptionalMailKind, boolean>;
export const DEFAULT_MAIL_PREFERENCES: MailPreferences = {
  request: true,
  position: true,
  message: true,
};

interface MailStoreFile {
  queue: MailQueueRecord[];
  prefsByUser: Record<string, Partial<MailPreferences>>;
}

export interface MailOutboxOptions {
  dataDir: string;
  transport: MailTransport;
  retryDelaysMs?: readonly number[];
  rateLimitPerMin?: number;
  log?: (msg: string) => void;
}

export class MailOutbox {
  private readonly filePath: string;
  private readonly transport: MailTransport;
  private readonly retryDelaysMs: readonly number[];
  private readonly rateLimitPerMin: number;
  private readonly log: (msg: string) => void;
  private queue: MailQueueRecord[] = [];
  private prefsByUser: Record<string, Partial<MailPreferences>> = {};
  private sentTimestamps: number[] = [];
  private timer: NodeJS.Timeout | null = null;
  private flushing = false;

  constructor(options: MailOutboxOptions) {
    this.filePath = path.join(options.dataDir, 'mail-outbox.json');
    this.transport = options.transport;
    this.retryDelaysMs = options.retryDelaysMs ?? MAIL_RETRY_DELAYS_MS;
    this.rateLimitPerMin = options.rateLimitPerMin ?? MAIL_RATE_LIMIT_PER_MIN;
    this.log = options.log ?? ((m) => console.log(m));
    this.load();
  }

  private load(): void {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    if (!fs.existsSync(this.filePath)) return;
    try {
      const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as MailStoreFile;
      this.queue = Array.isArray(parsed.queue) ? parsed.queue : [];
      this.prefsByUser = parsed.prefsByUser ?? {};
    } catch {
      // Повреждённый файл не стираем молча: откладываем в сторону, чтобы его можно было разобрать.
      try {
        fs.renameSync(this.filePath, `${this.filePath}.corrupt-${Date.now()}`);
      } catch {
        // не получилось переименовать — начнём с пустой очереди
      }
      this.queue = [];
      this.prefsByUser = {};
    }
  }

  /** Очередь не копит историю: отправленные удаляются через сутки, неудавшиеся — через неделю. */
  private prune(nowMs: number): boolean {
    const before = this.queue.length;
    this.queue = this.queue.filter((r) => {
      if (r.sentAt) return nowMs - Date.parse(r.sentAt) < MAIL_SENT_KEEP_MS;
      if (r.failedAt) return nowMs - Date.parse(r.failedAt) < MAIL_FAILED_KEEP_MS;
      return true;
    });
    return this.queue.length !== before;
  }

  private save(): void {
    const tmp = `${this.filePath}.tmp.${process.pid}`;
    const data: MailStoreFile = { queue: this.queue, prefsByUser: this.prefsByUser };
    fs.writeFileSync(tmp, JSON.stringify(data), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmp, this.filePath);
  }

  getPreferences(userId: string): MailPreferences {
    const p = this.prefsByUser[userId] ?? {};
    return {
      request: p.request ?? DEFAULT_MAIL_PREFERENCES.request,
      position: p.position ?? DEFAULT_MAIL_PREFERENCES.position,
      message: p.message ?? DEFAULT_MAIL_PREFERENCES.message,
    };
  }

  setPreference(userId: string, kind: OptionalMailKind, enabled: boolean): MailPreferences {
    const current = this.getPreferences(userId);
    current[kind] = Boolean(enabled);
    this.prefsByUser[userId] = current;
    this.save();
    return current;
  }

  setPreferences(userId: string, partial: Partial<MailPreferences>): MailPreferences {
    const current = this.getPreferences(userId);
    for (const k of ['request', 'position', 'message'] as const) {
      if (typeof partial[k] === 'boolean') current[k] = partial[k]!;
    }
    this.prefsByUser[userId] = current;
    this.save();
    return current;
  }

  isAllowedForUser(userId: string | undefined, kind: MailKind): boolean {
    if (!isOptionalMailKind(kind)) return true;
    if (!userId) return true;
    return this.getPreferences(userId)[kind];
  }

  enqueue(params: {
    kind: MailKind;
    userId?: string;
    mail: OutgoingMail;
    nowMs?: number;
  }): MailQueueRecord | null {
    if (!this.isAllowedForUser(params.userId, params.kind)) {
      return null;
    }
    const nowMs = params.nowMs ?? Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const rec: MailQueueRecord = {
      id: `mail_${randomUUID().replace(/-/g, '')}`,
      kind: params.kind,
      userId: params.userId,
      mail: params.mail,
      createdAt: nowIso,
      attempts: 0,
      nextAt: nowIso,
      sentAt: null,
      failedAt: null,
    };
    this.queue.push(rec);
    this.save();
    return rec;
  }

  pendingCount(): number {
    return this.queue.filter((r) => !r.sentAt && !r.failedAt).length;
  }

  failedCount(): number {
    return this.queue.filter((r) => Boolean(r.failedAt)).length;
  }

  async flush(nowMs = Date.now()): Promise<{ sent: number; failed: number }> {
    if (this.flushing) return { sent: 0, failed: 0 };
    this.flushing = true;
    try {
      this.sentTimestamps = this.sentTimestamps.filter((t) => nowMs - t < 60_000);
      const due = this.queue.filter((r) => !r.sentAt && !r.failedAt && Date.parse(r.nextAt) <= nowMs);
      let sent = 0;
      let failed = 0;
      let changed = false;

      for (const rec of due) {
        if (this.sentTimestamps.length >= this.rateLimitPerMin) break;
        try {
          await this.transport.send(rec.mail);
          rec.sentAt = new Date(nowMs).toISOString();
          if (SENSITIVE_KINDS.has(rec.kind)) {
            rec.mail = { to: rec.mail.to, subject: rec.mail.subject, text: '[текст удалён после отправки]' };
          }
          this.sentTimestamps.push(nowMs);
          sent++;
          changed = true;
        } catch (err) {
          rec.attempts += 1;
          rec.lastError = err instanceof Error ? err.message : 'Ошибка SMTP';
          if (rec.attempts > this.retryDelaysMs.length) {
            rec.failedAt = new Date(nowMs).toISOString();
            failed++;
            this.log(`[Почта] Письмо ${rec.id} (${rec.kind}) не отправлено: ${rec.lastError}`);
          } else {
            const delay = this.retryDelaysMs[rec.attempts - 1];
            rec.nextAt = new Date(nowMs + delay).toISOString();
          }
          changed = true;
        }
      }

      if (this.prune(nowMs)) changed = true;
      if (changed) {
        try {
          this.save();
        } catch (err) {
          this.log(`[Почта] Ошибка сохранения очереди писем: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
      return { sent, failed };
    } finally {
      this.flushing = false;
    }
  }

  start(pollMs = 2_000): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.flush().catch((err) => {
        this.log(`[Почта] Ошибка фоновой отправки писем: ${err instanceof Error ? err.message : String(err)}`);
      });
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
