import type {
  AuditEvent,
  EventVisibility,
  ResolutionLevel,
  UserProfile,
} from '../types/domain';
import { can, type ProjectAccessTarget } from './permissions';

export interface RecordEventInput {
  actor: UserProfile;
  projectId?: string;
  entityKind: AuditEvent['entityKind'];
  entityId: string;
  action: string;
  summary: string;
  before?: unknown;
  after?: unknown;
  visibility?: EventVisibility;
  resolutionLevel?: ResolutionLevel;
  at?: string;
}

type EventListener = (event: AuditEvent) => void;

export class EventLog {
  private events: AuditEvent[] = [];
  private listeners = new Set<EventListener>();
  private seq = 1;

  seed(initial: AuditEvent[]): void {
    this.events = initial.map((e) => ({
      ...e,
      readBy: [...e.readBy],
    }));
    this.seq = this.events.length + 1;
  }

  /** Все события — для сохранения на диск. */
  snapshot(): AuditEvent[] {
    return this.events.map((e) => ({ ...e, readBy: [...e.readBy] }));
  }

  clear(): void {
    this.events = [];
    this.seq = 1;
  }

  record(input: RecordEventInput): AuditEvent {
    const ev: AuditEvent = {
      id: `ev-${Date.now()}-${this.seq++}`,
      at: input.at ?? new Date().toISOString(),
      actorId: input.actor.id,
      actorName: input.actor.name,
      actorRole: input.actor.role,
      projectId: input.projectId,
      entityKind: input.entityKind,
      entityId: input.entityId,
      action: input.action,
      summary: input.summary,
      before: input.before,
      after: input.after,
      visibility: input.visibility ?? 'all',
      resolutionLevel: input.resolutionLevel,
      readBy: [input.actor.id],
    };

    this.events.unshift(ev);
    for (const listener of this.listeners) {
      listener(ev);
    }
    return ev;
  }

  listVisible(
    user: UserProfile,
    options?: {
      projectId?: string;
      resolveProject?: (projectId: string) => ProjectAccessTarget | undefined;
      limit?: number;
    },
  ): AuditEvent[] {
    const out: AuditEvent[] = [];
    for (const ev of this.events) {
      if (options?.projectId && ev.projectId !== options.projectId) {
        continue;
      }
      const proj =
        ev.projectId && options?.resolveProject
          ? options.resolveProject(ev.projectId)
          : undefined;
      if (
        !can(user, 'event:read', {
          actorId: ev.actorId,
          visibility: ev.visibility,
          project: proj,
        })
      ) {
        continue;
      }
      out.push({ ...ev, readBy: [...ev.readBy] });
      if (options?.limit && out.length >= options.limit) {
        break;
      }
    }
    return out;
  }

  markRead(userId: string, eventId: string): boolean {
    const ev = this.events.find((e) => e.id === eventId);
    if (!ev) return false;
    if (!ev.readBy.includes(userId)) {
      ev.readBy.push(userId);
    }
    return true;
  }

  markAllRead(user: UserProfile, resolveProject?: (projectId: string) => ProjectAccessTarget | undefined): number {
    let count = 0;
    for (const ev of this.events) {
      const proj = ev.projectId && resolveProject ? resolveProject(ev.projectId) : undefined;
      if (
        !can(user, 'event:read', {
          actorId: ev.actorId,
          visibility: ev.visibility,
          project: proj,
        })
      ) {
        continue;
      }
      if (!ev.readBy.includes(user.id)) {
        ev.readBy.push(user.id);
        count += 1;
      }
    }
    return count;
  }

  subscribe(listener: EventListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
}

export const eventLog = new EventLog();
