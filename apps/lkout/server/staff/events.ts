// Вспомогательные функции /api/staff/*, запись событий и лента GET /api/staff/events (R05).
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { ActorRef, DomainEvent, Role, ServiceStaffRole } from '@veza/core';
import { eventLog } from '../../src/api/events';
import type { AuditEvent, UserProfile, UserRole } from '../../src/types/domain';
import type { RepLinkStore } from '../repLinks';
import type { ServiceKeyStore } from '../service/keys';
import type { ServiceOutbox } from '../service/outbox';
import type { PortalSettingsStore } from './settings';

export type StaffActor = Extract<ActorRef, { kind: 'staff' }>;

export interface StaffContext {
  serviceKeyStore: ServiceKeyStore;
  serviceOutbox: ServiceOutbox;
  repLinkStore: RepLinkStore;
  settingsStore: PortalSettingsStore;
  scheduleSave: () => void;
  sendMail: (mail: { to: string; subject: string; text: string }) => void;
  closeAllUserSessions: (userId: string) => void;
  now?: () => number;
}

const MAX_STAFF_BODY = 2 * 1024 * 1024;

export function sendStaffJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(body));
}

export async function readStaffJson<T = Record<string, unknown>>(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<T | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_STAFF_BODY) {
      sendStaffJson(res, 400, { ok: false, code: 'VALIDATION', message: 'Слишком большой запрос.' });
      return null;
    }
    chunks.push(chunk as Buffer);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {} as T;
  try {
    const parsed = JSON.parse(raw);
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      sendStaffJson(res, 400, { ok: false, code: 'VALIDATION', message: 'Тело запроса должно быть JSON-объектом.' });
      return null;
    }
    return parsed as T;
  } catch {
    sendStaffJson(res, 400, { ok: false, code: 'VALIDATION', message: 'Неверный формат JSON.' });
    return null;
  }
}

export function toCoreRole(role: ServiceStaffRole): Role | null {
  switch (role) {
    case 'engineer':
      return 'engineer';
    case 'coordinator':
    case 'admin':
      return 'coordinator';
    case 'representative':
      return null;
  }
}

function toAuditRole(role: Role): UserRole {
  switch (role) {
    case 'engineer':
      return 'veza_engineer';
    case 'coordinator':
      return 'veza_head';
    case 'designer':
      return 'designer_owner';
    case 'system':
      return 'admin';
  }
}

function toAuditEntityKind(kind: DomainEvent['subject']['kind']): AuditEvent['entityKind'] {
  switch (kind) {
    case 'request':
      return 'request';
    case 'position':
      return 'position';
    case 'message':
      return 'message';
    case 'file':
      return 'document';
    default:
      return 'project';
  }
}

// Профиль сотрудника для записи в журнал (в базе пользователей кабинета его нет).
export function staffAuditProfile(actor: StaffActor, role: Role): UserProfile {
  return {
    id: actor.staffId,
    name: actor.name,
    initials:
      actor.name
        .split(/\s+/)
        .slice(0, 2)
        .map((p) => p[0] ?? '')
        .join('')
        .toUpperCase() || 'В',
    email: 'staff@veza.local',
    role: toAuditRole(role),
    roleLabel: actor.name,
    orgId: 'org-veza',
    orgName: 'ООО «ВЕЗА»',
  };
}

export function recordStaffEvent(
  ctx: StaffContext,
  event: DomainEvent,
  options: { actorName: string; summary: string },
): AuditEvent {
  const actorProfile: UserProfile = {
    id: event.actor.id,
    name: options.actorName,
    initials:
      options.actorName
        .split(/\s+/)
        .slice(0, 2)
        .map((p) => p[0] ?? '')
        .join('')
        .toUpperCase() || 'В',
    email: 'staff@veza.local',
    role: toAuditRole(event.actor.role),
    roleLabel: options.actorName,
    orgId: 'org-veza',
    orgName: 'ООО «ВЕЗА»',
  };

  const audit = eventLog.record({
    actor: actorProfile,
    projectId: event.projectId || undefined,
    entityKind: toAuditEntityKind(event.subject.kind),
    entityId: event.subject.id,
    action: event.type,
    summary: options.summary,
    before: event.from !== undefined ? { status: event.from } : undefined,
    after: {
      ...(event.to !== undefined ? { status: event.to } : {}),
      ...(event.payload ? event.payload : {}),
    },
    visibility: event.visibility,
    resolutionLevel: event.resolutionLevel,
    at: event.at,
  });

  const nowMs = ctx.now ? ctx.now() : Date.now();
  ctx.serviceOutbox.enqueue(event, nowMs);
  return audit;
}

export function handleStaffEvents(req: IncomingMessage, res: ServerResponse, url: URL): void {
  if (req.method !== 'GET') {
    sendStaffJson(res, 405, { ok: false, code: 'METHOD_NOT_ALLOWED', message: 'Ожидается GET.' });
    return;
  }
  const after = (url.searchParams.get('after') ?? '').trim();
  const rawLimit = Number(url.searchParams.get('limit') ?? 100);
  const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(Math.floor(rawLimit), 500) : 100;

  const chronological = eventLog.snapshot().reverse();
  let startIdx = 0;
  let cursorReset = false;
  if (after) {
    const idx = chronological.findIndex((e) => e.id === after);
    if (idx >= 0) {
      startIdx = idx + 1;
    } else {
      startIdx = 0;
      cursorReset = true;
    }
  }
  const slice = chronological.slice(startIdx, startIdx + limit);
  sendStaffJson(res, 200, {
    ok: true,
    events: slice,
    nextAfter: slice.length > 0 ? slice[slice.length - 1]!.id : (cursorReset ? null : after || null),
    hasMore: startIdx + slice.length < chronological.length,
    ...(cursorReset ? { cursorReset: true } : {}),
  });
}
