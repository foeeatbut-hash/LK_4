import type { DomainEvent } from './events';

// Контракт межсерверных вызовов LKOUT ↔ LKIN (карточка R01).
// Каждое действие между серверами идёт от имени конкретного человека или системы,
// чтобы журнал и права на принимающей стороне не теряли автора.

export const SERVICE_STAFF_ROLES = ['engineer', 'coordinator', 'representative', 'admin'] as const;
export type ServiceStaffRole = (typeof SERVICE_STAFF_ROLES)[number];
/** Входные роли сотрудников, включая должность `'administrator'` из `permissions.ts`. */
export type ServiceStaffRoleInput = ServiceStaffRole | 'administrator';

export type ServiceDirection = 'lkout_to_lkin' | 'lkin_to_lkout';

export type ActorRef =
  | { kind: 'designer'; userId: string; orgId: string }
  | { kind: 'staff'; staffId: string; name: string; role: ServiceStaffRole }
  | { kind: 'system' };

export interface ServiceHeaders {
  'x-service-key': string;
  'x-act-as': string;
  'x-request-id': string;
}

export interface EventEnvelope {
  id: string;
  source: 'lkout' | 'lkin';
  event: DomainEvent;
  /** Порядковый номер события внутри проекта у отправителя; нужен получателю для сохранения порядка. */
  seq?: number;
}

export const SERVICE_CALL_TIMEOUT_MS = 10_000;
export const SERVICE_CALL_RETRY_DELAYS_MS = [500, 1_000, 2_000] as const;
export const OUTBOX_RETRY_DELAYS_MS = [5_000, 30_000, 120_000, 600_000, 1_800_000] as const;
export const OUTBOX_MAX_AGE_MS = 24 * 60 * 60 * 1000;
export const OUTBOX_BATCH_LIMIT = 50;
export const INBOX_ORDER_WAIT_MS = 60_000;
export const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;
export const IDEMPOTENCY_MAX_ENTRIES = 10_000;

const BASE64URL_RE = /^[A-Za-z0-9_-]+$/;
const STAFF_ROLE_ALIASES: Record<string, ServiceStaffRole> = {
  engineer: 'engineer',
  coordinator: 'coordinator',
  representative: 'representative',
  admin: 'admin',
  administrator: 'admin',
};

/**
 * Нормализует роль сотрудника для межсерверного контракта (`'administrator'` → `'admin'`),
 * чтобы вызывающие стороны в LKIN и LKOUT не расходились в названии роли администратора.
 */
export function normalizeServiceStaffRole(role: unknown): ServiceStaffRole | null {
  if (typeof role !== 'string') return null;
  return STAFF_ROLE_ALIASES[role.trim().toLowerCase()] ?? null;
}

export function isAdminStaffRole(role: unknown): boolean {
  return normalizeServiceStaffRole(role) === 'admin';
}

function toBase64Url(utf8Text: string): string {
  const bytes = new TextEncoder().encode(utf8Text);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(input: string): string | null {
  if (!input || !BASE64URL_RE.test(input)) return null;
  const padLen = (4 - (input.length % 4)) % 4;
  if (padLen === 3) return null;
  const base64 = input.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat(padLen);
  try {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

function nonEmptyString(v: unknown): v is string {
  return typeof v === 'string' && v.trim().length > 0;
}

export type ActorRefInput =
  | ActorRef
  | { kind: 'staff'; staffId: string; name: string; role: ServiceStaffRoleInput };

export function encodeActor(a: ActorRefInput): string {
  if (a.kind === 'staff') {
    const role = normalizeServiceStaffRole(a.role) ?? a.role;
    return toBase64Url(JSON.stringify({ ...a, role }));
  }
  return toBase64Url(JSON.stringify(a));
}

export function decodeActor(s: string): ActorRef | null {
  if (typeof s !== 'string') return null;
  const raw = fromBase64Url(s.trim());
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const obj = parsed as Record<string, unknown>;
  switch (obj.kind) {
    case 'system':
      return { kind: 'system' };
    case 'designer':
      if (!nonEmptyString(obj.userId) || !nonEmptyString(obj.orgId)) return null;
      return { kind: 'designer', userId: obj.userId, orgId: obj.orgId };
    case 'staff': {
      if (!nonEmptyString(obj.staffId) || !nonEmptyString(obj.name)) return null;
      const role = normalizeServiceStaffRole(obj.role);
      if (!role) return null;
      return {
        kind: 'staff',
        staffId: obj.staffId,
        name: obj.name,
        role,
      };
    }
    default:
      return null;
  }
}

export function outboxNextDelayMs(attempt: number): number {
  const idx = Math.max(0, Math.min(attempt - 1, OUTBOX_RETRY_DELAYS_MS.length - 1));
  return OUTBOX_RETRY_DELAYS_MS[idx] ?? 1_800_000;
}

// Фильтр исходящих событий по направлению: внутренние события не покидают свой сервер.
export function shouldForwardEvent(
  source: 'lkout' | 'lkin',
  event: { type: string; visibility?: string; payload?: Record<string, unknown> },
): boolean {
  const t = event.type;
  if (source === 'lkout') {
    if (
      t.startsWith('project.') ||
      t.startsWith('request.') ||
      t.startsWith('position.') ||
      t.startsWith('result.') ||
      t.startsWith('access.') ||
      t.startsWith('sla.') ||
      t === 'requirement.changed'
    ) {
      return true;
    }
    if (t === 'message.sent') {
      if (event.visibility === 'veza_only' || event.visibility === 'author_only') {
        return false;
      }
      const topic = event.payload?.topic;
      return event.visibility === 'all' && (!topic || topic === 'all');
    }
    return false;
  }
  if (t.startsWith('file.') || t === 'catalog.published' || t === 'settings.changed') {
    return true;
  }
  if (t === 'message.sent') {
    if (event.visibility === 'veza_only' || event.visibility === 'author_only') {
      return false;
    }
    const topic = event.payload?.topic;
    return event.visibility === 'all' && (!topic || topic === 'all');
  }
  return false;
}
