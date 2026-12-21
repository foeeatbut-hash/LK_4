import {
  DEMO_USERS,
  INITIAL_CALCULATIONS,
  INITIAL_EVENTS,
  INITIAL_INVITES,
  INITIAL_POSITIONS,
  INITIAL_PROJECTS,
  INITIAL_REQUESTS,
  INITIAL_REQUIREMENTS,
  INITIAL_ROOMS,
  INITIAL_SESSIONS,
  INITIAL_SYSTEMS,
  INITIAL_THREADS,
  ORGANIZATIONS,
  VEZA_CATALOG,
} from '../data/seedData';
import type {
  ChatThread,
  EquipmentPosition,
  HvacProject,
  HvacSystem,
  InviteRecord,
  Organization,
  Requirement,
  Room,
  SavedCalculation,
  SelectionRequest,
  UserProfile,
  UserSession,
  VerificationPolicy,
  VezaCatalogUnit,
} from '../types/hvac';
import { eventLog } from './events';

export interface MockDbState {
  organizations: Organization[];
  users: UserProfile[];
  /** Email (lowercased) -> mock password (never returned to client UI). */
  passwordsByEmail: Record<string, string>;
  /** Pending email verification codes for invite tokens: token -> code */
  emailCodesByToken: Record<string, string>;
  /** Pending password reset codes: email (lowercased) -> code */
  resetCodesByEmail: Record<string, string>;
  /** Срок и число попыток для кодов: `email:<token>` и `reset:<email>`. */
  codeMeta?: Record<string, { expiresAt: string; attempts: number }>;
  invites: InviteRecord[];
  sessions: UserSession[];
  /** Currently authenticated user ID, or null when signed out. */
  currentUserId: string | null;
  /** Verification policy per decisions.md §P2 ('full' default for pilot, 'risk' selective). */
  verificationPolicy: VerificationPolicy;
  projects: HvacProject[];
  rooms: Room[];
  systems: HvacSystem[];
  catalog: VezaCatalogUnit[];
  calculations: SavedCalculation[];
  requirements: Requirement[];
  positions: EquipmentPosition[];
  requests: SelectionRequest[];
  threads: ChatThread[];
  /** Вложения переписки: id файла -> содержимое (см. api/chat.ts). */
  chatFiles?: Record<string, import('./chat').ChatFileRecord>;
  /** Per-user server-side read revisions for notifications: userId -> (baseKey -> revisionKey) */
  notificationReadByUser: Record<string, Record<string, string>>;
  /** Per-user server-side dismissed revisions for notifications: userId -> (baseKey -> revisionKey) */
  notificationDismissedByUser: Record<string, Record<string, string>>;
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

export const DEMO_DEFAULT_PASSWORD = 'veza2026';

function createInitialState(): MockDbState {
  eventLog.seed(INITIAL_EVENTS);
  const passwordsByEmail: Record<string, string> = {};
  for (const user of DEMO_USERS) {
    passwordsByEmail[user.email.toLowerCase()] = DEMO_DEFAULT_PASSWORD;
  }

  return {
    organizations: clone(ORGANIZATIONS),
    users: clone(DEMO_USERS),
    passwordsByEmail,
    emailCodesByToken: {},
    resetCodesByEmail: {},
    invites: clone(INITIAL_INVITES),
    sessions: clone(INITIAL_SESSIONS),
    currentUserId: DEMO_USERS[0].id,
    verificationPolicy: 'full',
    projects: clone(INITIAL_PROJECTS),
    rooms: clone(INITIAL_ROOMS),
    systems: clone(INITIAL_SYSTEMS),
    catalog: clone(VEZA_CATALOG),
    calculations: clone(INITIAL_CALCULATIONS),
    requirements: clone(INITIAL_REQUIREMENTS),
    positions: clone(INITIAL_POSITIONS),
    requests: clone(INITIAL_REQUESTS),
    threads: clone(INITIAL_THREADS),
    notificationReadByUser: {},
    notificationDismissedByUser: {},
  };
}

let db: MockDbState = createInitialState();

export function getDb(): MockDbState {
  return db;
}

export function resetMockDb(): void {
  db = createInitialState();
}

/** Пустое хранилище для сервера: без демо-проектов и демо-пользователей.
 *  Каталог — образец данных для программ подбора, пока нет настоящего. */
export function createEmptyDbState(): MockDbState {
  return {
    organizations: [],
    users: [],
    passwordsByEmail: {},
    emailCodesByToken: {},
    resetCodesByEmail: {},
    invites: [],
    sessions: [],
    currentUserId: null,
    verificationPolicy: 'full',
    projects: [],
    rooms: [],
    systems: [],
    catalog: clone(VEZA_CATALOG),
    calculations: [],
    requirements: [],
    positions: [],
    requests: [],
    threads: [],
    notificationReadByUser: {},
    notificationDismissedByUser: {},
  };
}

/** Подменяет состояние целиком (сервер: загрузка с диска). */
export function replaceDb(state: MockDbState): void {
  db = state;
}
