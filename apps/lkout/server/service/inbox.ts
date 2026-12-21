import fs from 'node:fs';
import path from 'node:path';
import { INBOX_ORDER_WAIT_MS, type ActorRef, type EventEnvelope } from '@veza/core';

interface InboxStateFile {
  processedIds: string[];
  lastSeqByProject: Record<string, number>;
}

interface PendingItem {
  envelope: EventEnvelope;
  actor: ActorRef;
  receivedAt: number;
  attempts: number;
  nextRetryAt: number;
}

export type InboxEventHandler = (envelope: EventEnvelope, actor: ActorRef) => void | Promise<void>;

const DEFAULT_MAX_PROCESSED_IDS = 10_000;
const MAX_EVENT_ATTEMPTS = 5;
const BASE_RETRY_DELAY_MS = 1_000;

export interface InboxOptions {
  dataDir: string;
  holdMs?: number;
  maxProcessedIds?: number;
  onEvent?: InboxEventHandler;
}

export class ServiceInbox {
  private readonly filePath: string;
  private readonly holdMs: number;
  private readonly maxProcessedIds: number;
  private readonly onEvent?: InboxEventHandler;
  private processedIds = new Set<string>();
  private lastSeqByProject: Record<string, number> = {};
  private pendingByProject = new Map<string, PendingItem[]>();
  private drainingProjects = new Set<string>();
  private redrainProjects = new Set<string>();
  private flushTimer: NodeJS.Timeout | null = null;

  constructor(options: InboxOptions) {
    this.filePath = path.join(options.dataDir, 'service-inbox.json');
    this.holdMs = options.holdMs ?? INBOX_ORDER_WAIT_MS;
    this.maxProcessedIds = Math.max(100, options.maxProcessedIds ?? DEFAULT_MAX_PROCESSED_IDS);
    this.onEvent = options.onEvent;
    this.load();
  }

  private pruneProcessedIds(): void {
    if (this.processedIds.size <= this.maxProcessedIds) return;
    const excess = this.processedIds.size - this.maxProcessedIds;
    let removed = 0;
    for (const id of this.processedIds) {
      this.processedIds.delete(id);
      removed++;
      if (removed >= excess) break;
    }
  }

  private load(): void {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    if (!fs.existsSync(this.filePath)) return;
    try {
      const data = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as InboxStateFile;
      this.processedIds = new Set(Array.isArray(data.processedIds) ? data.processedIds : []);
      this.pruneProcessedIds();
      this.lastSeqByProject = data.lastSeqByProject ?? {};
    } catch {
      this.processedIds = new Set();
      this.lastSeqByProject = {};
    }
  }

  private save(): void {
    const tmp = `${this.filePath}.tmp.${process.pid}`;
    const payload: InboxStateFile = {
      processedIds: [...this.processedIds],
      lastSeqByProject: this.lastSeqByProject,
    };
    fs.writeFileSync(tmp, JSON.stringify(payload), 'utf8');
    fs.renameSync(tmp, this.filePath);
  }

  async receive(envelopes: EventEnvelope[], actor: ActorRef, nowMs = Date.now()): Promise<string[]> {
    const acceptedIds: string[] = [];
    const touchedProjects = new Set<string>();

    for (const env of envelopes) {
      if (!env || typeof env.id !== 'string' || !env.id || !env.event) continue;
      if (this.processedIds.has(env.id)) {
        acceptedIds.push(env.id);
        continue;
      }
      const projectKey = env.event.projectId || '_global';
      const list = this.pendingByProject.get(projectKey) ?? [];
      if (!list.some((item) => item.envelope.id === env.id)) {
        list.push({ envelope: env, actor, receivedAt: nowMs, attempts: 0, nextRetryAt: 0 });
        this.pendingByProject.set(projectKey, list);
      }
      touchedProjects.add(projectKey);
      acceptedIds.push(env.id);
    }

    for (const projectKey of touchedProjects) {
      await this.drainProject(projectKey, nowMs);
    }
    this.scheduleExpiredDrain();
    return acceptedIds;
  }

  async drainExpired(nowMs = Date.now()): Promise<void> {
    for (const projectKey of [...this.pendingByProject.keys()]) {
      await this.drainProject(projectKey, nowMs);
    }
  }

  // События одного проекта применяются строго по seq; если предшественник задержался,
  // ждём до holdMs (60 с), затем применяем как есть, чтобы очередь не застряла навсегда.
  private async drainProject(projectKey: string, nowMs: number): Promise<void> {
    if (this.drainingProjects.has(projectKey)) {
      this.redrainProjects.add(projectKey);
      return;
    }
    this.drainingProjects.add(projectKey);
    let currentNow = nowMs;
    try {
      do {
        this.redrainProjects.delete(projectKey);
        const list = this.pendingByProject.get(projectKey);
        if (!list || list.length === 0) break;

        list.sort((a, b) => (a.envelope.seq ?? 0) - (b.envelope.seq ?? 0));
        let changed = false;

        while (list.length > 0) {
          const head = list[0];
          if (head.nextRetryAt > currentNow) {
            break;
          }
          const seq = head.envelope.seq;
          const lastSeq = this.lastSeqByProject[projectKey] ?? 0;
          const isInOrder = seq === undefined || seq <= lastSeq + 1;
          const waitedLongEnough = currentNow - head.receivedAt >= this.holdMs;

          if (!isInOrder && !waitedLongEnough) {
            break;
          }

          if (this.processedIds.has(head.envelope.id)) {
            list.shift();
            continue;
          }
          try {
            await this.onEvent?.(head.envelope, head.actor);
            const idx = list.indexOf(head);
            if (idx >= 0) list.splice(idx, 1);
            this.processedIds.add(head.envelope.id);
            this.pruneProcessedIds();
            if (seq !== undefined && seq > lastSeq) {
              this.lastSeqByProject[projectKey] = seq;
            }
            changed = true;
          } catch (err) {
            head.attempts += 1;
            const errMsg = err instanceof Error ? err.message : String(err);
            if (head.attempts >= MAX_EVENT_ATTEMPTS) {
              console.error(
                `[ServiceInbox] Dead-letter event ${head.envelope.id} (project=${projectKey}, seq=${seq ?? 'none'}) after ${head.attempts} attempts: ${errMsg}`,
              );
              const idx = list.indexOf(head);
              if (idx >= 0) list.splice(idx, 1);
              this.processedIds.add(head.envelope.id);
              this.pruneProcessedIds();
              if (seq !== undefined && seq > lastSeq) {
                this.lastSeqByProject[projectKey] = seq;
              }
              changed = true;
              continue;
            }
            const backoffMs = BASE_RETRY_DELAY_MS * Math.pow(2, head.attempts - 1);
            head.nextRetryAt = currentNow + backoffMs;
            console.error(
              `[ServiceInbox] Event ${head.envelope.id} failed (attempt ${head.attempts}/${MAX_EVENT_ATTEMPTS}), retry in ${backoffMs}ms: ${errMsg}`,
            );
            break;
          }
        }

        if (list.length === 0) {
          this.pendingByProject.delete(projectKey);
        }
        if (changed) {
          this.save();
        }
        currentNow = Math.max(currentNow, Date.now());
      } while (this.redrainProjects.has(projectKey));
    } finally {
      this.drainingProjects.delete(projectKey);
    }
  }

  private scheduleExpiredDrain(): void {
    if (this.pendingByProject.size === 0 || this.flushTimer) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      void this.drainExpired(Date.now())
        .catch((err) => {
          console.error('[ServiceInbox] Ошибка обработки очереди:', err instanceof Error ? err.message : String(err));
        })
        .finally(() => {
          if (this.pendingByProject.size > 0) this.scheduleExpiredDrain();
        });
    }, Math.min(this.holdMs, 1_000));
    this.flushTimer.unref();
  }

  stop(): void {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
  }
}
