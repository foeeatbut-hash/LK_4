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
}

export type InboxEventHandler = (envelope: EventEnvelope, actor: ActorRef) => void | Promise<void>;

export interface InboxOptions {
  dataDir: string;
  holdMs?: number;
  onEvent?: InboxEventHandler;
}

export class ServiceInbox {
  private readonly filePath: string;
  private readonly holdMs: number;
  private readonly onEvent?: InboxEventHandler;
  private processedIds = new Set<string>();
  private lastSeqByProject: Record<string, number> = {};
  private pendingByProject = new Map<string, PendingItem[]>();
  private flushTimer: NodeJS.Timeout | null = null;

  constructor(options: InboxOptions) {
    this.filePath = path.join(options.dataDir, 'service-inbox.json');
    this.holdMs = options.holdMs ?? INBOX_ORDER_WAIT_MS;
    this.onEvent = options.onEvent;
    this.load();
  }

  private load(): void {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    if (!fs.existsSync(this.filePath)) return;
    try {
      const data = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as InboxStateFile;
      this.processedIds = new Set(Array.isArray(data.processedIds) ? data.processedIds : []);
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
        list.push({ envelope: env, actor, receivedAt: nowMs });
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
    const list = this.pendingByProject.get(projectKey);
    if (!list || list.length === 0) return;

    list.sort((a, b) => (a.envelope.seq ?? 0) - (b.envelope.seq ?? 0));
    let changed = false;

    while (list.length > 0) {
      const head = list[0];
      const seq = head.envelope.seq;
      const lastSeq = this.lastSeqByProject[projectKey] ?? 0;
      const isInOrder = seq === undefined || seq <= lastSeq + 1;
      const waitedLongEnough = nowMs - head.receivedAt >= this.holdMs;

      if (!isInOrder && !waitedLongEnough) {
        break;
      }

      list.shift();
      if (this.processedIds.has(head.envelope.id)) continue;
      await this.onEvent?.(head.envelope, head.actor);
      this.processedIds.add(head.envelope.id);
      if (seq !== undefined && seq > lastSeq) {
        this.lastSeqByProject[projectKey] = seq;
      }
      changed = true;
    }

    if (list.length === 0) {
      this.pendingByProject.delete(projectKey);
    }
    if (changed) {
      this.save();
    }
  }

  private scheduleExpiredDrain(): void {
    if (this.pendingByProject.size === 0 || this.flushTimer) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      void this.drainExpired(Date.now()).then(() => {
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
