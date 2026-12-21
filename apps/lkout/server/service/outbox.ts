import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  OUTBOX_BATCH_LIMIT,
  OUTBOX_MAX_AGE_MS,
  outboxNextDelayMs,
  shouldForwardEvent,
  type DomainEvent,
  type EventEnvelope,
} from '@veza/core';
import type { ServiceClient } from './client';

export interface OutboxRecord {
  id: string;
  event: EventEnvelope;
  createdAt: string;
  attempts: number;
  nextAt: string;
  deliveredAt: string | null;
  failedAt: string | null;
  lastError?: string;
}

interface OutboxFile {
  seqByProject: Record<string, number>;
  records: OutboxRecord[];
}

const DEFAULT_MAX_RECORDS = 5_000;
const DEFAULT_RETENTION_MS = 7 * 24 * 60 * 60_000;

export interface OutboxOptions {
  source: 'lkout' | 'lkin';
  dataDir: string;
  client: ServiceClient;
  retryDelayMs?: (attempt: number) => number;
  maxAgeMs?: number;
  maxRecords?: number;
  retentionMs?: number;
  log?: (msg: string) => void;
}

export class ServiceOutbox {
  private readonly filePath: string;
  private readonly source: 'lkout' | 'lkin';
  private readonly client: ServiceClient;
  private readonly retryDelayMs: (attempt: number) => number;
  private readonly maxAgeMs: number;
  private readonly maxRecords: number;
  private readonly retentionMs: number;
  private readonly log: (msg: string) => void;
  private seqByProject: Record<string, number> = {};
  private records: OutboxRecord[] = [];
  private timer: NodeJS.Timeout | null = null;
  private flushing = false;

  constructor(options: OutboxOptions) {
    this.source = options.source;
    this.filePath = path.join(options.dataDir, 'service-outbox.json');
    this.client = options.client;
    this.retryDelayMs = options.retryDelayMs ?? outboxNextDelayMs;
    this.maxAgeMs = options.maxAgeMs ?? OUTBOX_MAX_AGE_MS;
    this.maxRecords = Math.max(100, options.maxRecords ?? DEFAULT_MAX_RECORDS);
    this.retentionMs = Math.max(60_000, options.retentionMs ?? DEFAULT_RETENTION_MS);
    this.log = options.log ?? ((m) => console.log(m));
    this.load();
  }

  private pruneRecords(nowMs = Date.now()): void {
    const cutoff = nowMs - this.retentionMs;
    this.records = this.records.filter((r) => {
      if (!r.deliveredAt && !r.failedAt) return true;
      const doneMs = Date.parse(r.deliveredAt ?? r.failedAt ?? r.createdAt);
      return Number.isFinite(doneMs) ? doneMs >= cutoff : false;
    });
    if (this.records.length > this.maxRecords) {
      let excess = this.records.length - this.maxRecords;
      const kept: OutboxRecord[] = [];
      for (const r of this.records) {
        if (excess > 0 && (r.deliveredAt || r.failedAt)) {
          excess--;
          continue;
        }
        kept.push(r);
      }
      this.records = kept.length > this.maxRecords ? kept.slice(-this.maxRecords) : kept;
    }
  }

  private load(): void {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    if (!fs.existsSync(this.filePath)) return;
    try {
      const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as OutboxFile;
      this.seqByProject = parsed.seqByProject ?? {};
      this.records = Array.isArray(parsed.records) ? parsed.records : [];
      this.pruneRecords();
    } catch {
      this.seqByProject = {};
      this.records = [];
    }
  }

  private save(): void {
    const tmp = `${this.filePath}.tmp.${process.pid}`;
    const payload: OutboxFile = { seqByProject: this.seqByProject, records: this.records };
    fs.writeFileSync(tmp, JSON.stringify(payload), 'utf8');
    fs.renameSync(tmp, this.filePath);
  }

  enqueue(event: DomainEvent, nowMs = Date.now()): OutboxRecord | null {
    if (!shouldForwardEvent(this.source, event)) return null;
    const projectKey = event.projectId || '_global';
    const nextSeq = (this.seqByProject[projectKey] ?? 0) + 1;
    this.seqByProject[projectKey] = nextSeq;
    const id = `evt_${randomUUID().replace(/-/g, '')}`;
    const nowIso = new Date(nowMs).toISOString();
    const record: OutboxRecord = {
      id,
      event: { id, source: this.source, event, seq: nextSeq },
      createdAt: nowIso,
      attempts: 0,
      nextAt: nowIso,
      deliveredAt: null,
      failedAt: null,
    };
    this.records.push(record);
    this.pruneRecords(nowMs);
    this.save();
    return record;
  }

  pendingCount(): number {
    return this.records.filter((r) => !r.deliveredAt && !r.failedAt).length;
  }

  failedCount(): number {
    return this.records.filter((r) => Boolean(r.failedAt)).length;
  }

  listRecords(): OutboxRecord[] {
    return this.records.map((r) => ({ ...r }));
  }

  async flush(nowMs = Date.now()): Promise<{ delivered: number; failed: number }> {
    if (this.flushing) return { delivered: 0, failed: 0 };
    this.flushing = true;
    try {
      const due = this.records
        .filter((r) => !r.deliveredAt && !r.failedAt && Date.parse(r.nextAt) <= nowMs)
        .slice(0, OUTBOX_BATCH_LIMIT);
      if (due.length === 0) return { delivered: 0, failed: 0 };

      let delivered = 0;
      let failed = 0;
      try {
        const res = await this.client.serviceCall<{ ok?: boolean; acceptedIds?: string[] }>(
          '/api/service/events',
          { events: due.map((r) => r.event) },
          { kind: 'system' },
        );
        if (res.ok && Array.isArray(res.data?.acceptedIds)) {
          const accepted = new Set(res.data.acceptedIds);
          const doneIso = new Date(nowMs).toISOString();
          for (const rec of due) {
            if (accepted.has(rec.id)) {
              rec.deliveredAt = doneIso;
              delivered++;
            } else {
              failed += this.markAttemptFailed(rec, 'Получатель не подтвердил событие', nowMs);
            }
          }
          this.pruneRecords(nowMs);
          try {
            this.save();
          } catch (saveErr) {
            this.log(`[Связь] Ошибка сохранения outbox: ${saveErr instanceof Error ? saveErr.message : String(saveErr)}`);
          }
          return { delivered, failed };
        }
        const errMsg = `HTTP ${res.status}`;
        for (const rec of due) failed += this.markAttemptFailed(rec, errMsg, nowMs);
        try {
          this.save();
        } catch (saveErr) {
          this.log(`[Связь] Ошибка сохранения outbox: ${saveErr instanceof Error ? saveErr.message : String(saveErr)}`);
        }
        return { delivered, failed };
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : 'Сетевая ошибка';
        for (const rec of due) failed += this.markAttemptFailed(rec, errMsg, nowMs);
        try {
          this.save();
        } catch (saveErr) {
          this.log(`[Связь] Ошибка сохранения outbox: ${saveErr instanceof Error ? saveErr.message : String(saveErr)}`);
        }
        return { delivered, failed };
      }
    } finally {
      this.flushing = false;
    }
  }

  private markAttemptFailed(rec: OutboxRecord, errorText: string, nowMs: number): number {
    rec.attempts += 1;
    rec.lastError = errorText;
    const ageMs = nowMs - Date.parse(rec.createdAt);
    if (ageMs >= this.maxAgeMs) {
      rec.failedAt = new Date(nowMs).toISOString();
      this.log(`[Связь] Событие ${rec.id} (${rec.event.event.type}) не доставлено за 24 ч: ${errorText}`);
      return 1;
    }
    rec.nextAt = new Date(nowMs + this.retryDelayMs(rec.attempts)).toISOString();
    return 0;
  }

  start(pollIntervalMs = 2_000): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.flush().catch((err) => {
        this.log(`[Связь] Ошибка фоновой отправки outbox: ${err instanceof Error ? err.message : String(err)}`);
      });
    }, pollIntervalMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}
