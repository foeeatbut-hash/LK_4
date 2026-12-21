import type { MockDbState } from '../../src/api/mockDb';
import type { AuditEvent } from '../../src/types/domain';

export interface StoredSession {
  userId: string;
  createdAt: string;
  /** UserSession.id устройства в списке «Устройства и сессии». */
  sessionId?: string;
}

export interface PersistedSnapshot {
  db: MockDbState;
  events: AuditEvent[];
  sessions: Record<string, StoredSession>;
}

export interface LkoutStorage {
  readonly kind: 'json' | 'postgres' | 'mysql';
  init(): Promise<void>;
  load(): Promise<PersistedSnapshot | null>;
  save(snapshot: PersistedSnapshot): Promise<void>;
  close(): Promise<void>;
}

export const RECORD_COLLECTIONS = [
  'organizations',
  'users',
  'invites',
  'sessions',
  'projects',
  'rooms',
  'systems',
  'calculations',
  'requirements',
  'positions',
  'requests',
  'threads',
] as const;

export type RecordCollection = (typeof RECORD_COLLECTIONS)[number];

export const KV_DB_KEYS = [
  'passwordsByEmail',
  'emailCodesByToken',
  'resetCodesByEmail',
  'codeMeta',
  'notificationReadByUser',
  'notificationDismissedByUser',
  'verificationPolicy',
  'catalog',
  'chatFiles',
] as const;

export type KvDbKey = (typeof KV_DB_KEYS)[number];
