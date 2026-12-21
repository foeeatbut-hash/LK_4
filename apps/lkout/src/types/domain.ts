// Domain types for VEZA Cabinet (TZ v2 §6.3, TZ 3 §6, Decisions P1-P4)

export type SourceKind =
  | 'manual'
  | 'project'
  | 'room'
  | 'system'
  | 'calc'
  | 'catalog'
  | 'file'
  | 'estimate';

export interface FieldSource {
  kind: SourceKind;
  refId?: string;
  revision?: number;
  label: string;
}

export interface CalcField {
  key: string;
  value: number | string | null;
  unit?: string;
  source: FieldSource;
  estimated?: boolean;
}

export interface FieldValue {
  value: number;
  unit: string;
  source: FieldSource;
  manualOverride?: boolean;
  /** Original calculated value/source preserved when user manually overrides a calc-fed field (§2.1). */
  divergedFrom?: {
    value: number;
    source: FieldSource;
  };
}

export type UserRole =
  | 'designer_owner'
  | 'designer_member'
  | 'designer_viewer'
  | 'veza_engineer'
  | 'veza_manager'
  | 'veza_head'
  | 'admin';

export type EngineeringSection = 'ОВиК' | 'КИПиА' | 'Холод' | 'ДУ' | 'Менеджер' | 'КП';

export interface Organization {
  id: string;
  name: string;
  city: string;
  isVeza: boolean;
  inn?: string;
  assignedManagerId?: string;
  assignedManagerName?: string;
}

export type ReferralSource =
  | 'Менеджер ВЕЗА'
  | 'Коллега в проектной организации'
  | 'Сайт veza.ru'
  | 'Семинар / вебинар ВЕЗА'
  | 'Другое';

export interface UserProfile {
  id: string;
  name: string;
  initials: string;
  email: string;
  role: UserRole;
  roleLabel: string;
  orgId: string;
  orgName: string;
  section?: EngineeringSection;
  assignedManagerName?: string;
  referralSource?: ReferralSource | string;
  emailVerified?: boolean;
  consentAcceptedAt?: string; // ISO 8601
  accessGrantedAt?: string; // ISO 8601
}

export type InviteStatus = 'active' | 'used' | 'expired' | 'revoked';

export interface InviteRecord {
  id: string;
  token: string;
  email: string;
  recipientName?: string;
  role: UserRole;
  orgId: string;
  orgName: string;
  section?: EngineeringSection;
  invitedById: string;
  invitedByName: string;
  assignedManagerName?: string;
  createdAt: string; // ISO 8601
  expiresAt: string; // ISO 8601
  usedAt?: string; // ISO 8601
  usedByUserId?: string;
  revokedAt?: string; // ISO 8601
  reissueRequestedAt?: string; // ISO 8601
  status: InviteStatus;
}

export interface UserSession {
  id: string;
  userId: string;
  deviceLabel: string;
  location: string;
  createdAt: string; // ISO 8601
  lastActiveAt: string; // ISO 8601
  current: boolean;
}

export interface Room {
  id: string;
  projectId: string;
  no: string;
  name: string;
  type: string;
  floor: string;
  areaM2: number;
  heightM: number;
  people?: number;
  heatGainW?: FieldValue;
  moistureGh?: FieldValue;
  systems: string[];
}

export type HvacSystemKind =
  | 'supply'
  | 'exhaust'
  | 'supplyExhaust'
  | 'smoke'
  | 'pressurization'
  | 'local';

export interface HvacSystem {
  id: string;
  projectId: string;
  tag: string;
  kind: HvacSystemKind;
  rooms: string[];
  place?: string;
  airflowM3h?: FieldValue;
  pressurePa?: FieldValue;
  heatKw?: FieldValue;
  coolKw?: FieldValue;
}

export interface ProjectSettings {
  climate: {
    winterC: number;
    summerA: { t: number; i: number };
    summerB: { t: number; i: number };
    humidityPct?: number;
    windSpeedMs?: number;
    pressureKPa: number;
    altitudeM: number;
    source: 'СП 131' | 'вручную' | 'не задан';
    manualFields?: string[];
  };
  indoor: Record<
    string,
    {
      tWinter: number;
      tSummer: number;
      rh?: number;
      perPersonM3h?: number;
      airChangesIn?: number;
      airChangesOut?: number;
      noiseDbA?: number;
    }
  >;
  rules: {
    key: string;
    label?: string;
    value: number;
    unit: string;
    setBy: string;
    at: string;
  }[];
  milestones: {
    id?: string;
    title: string;
    date: string; // ISO date YYYY-MM-DD
    remindDaysBefore?: number;
  }[];
  documents?: {
    docCode: string;
    stampTitle: string;
    exportFormats: string[];
    bimProfile: string;
  };
  vezaContact?: {
    managerName: string;
    engineers: { section: EngineeringSection; name: string }[];
    slaHours: number;
    crm1cDealId?: string;
  };
  notifications?: {
    cabinet: boolean;
    email: boolean;
    telegram: boolean;
    mode: 'instant' | 'digest';
  };
  color: string;
}

export type CalcProgram =
  | 'heatLoss'
  | 'heatGain'
  | 'airExchange'
  | 'id'
  | 'heatCool'
  | 'aero'
  | 'acoustic'
  | 'hydraulic'
  | 'smoke'
  | 'pressurization';

export type CalcState = 'draft' | 'actual' | 'stale' | 'preliminary' | 'archived';

export interface Calculation {
  id: string;
  program: CalcProgram;
  projectId?: string;
  systemTags: string[];
  roomIds?: string[];
  revision: number;
  state: CalcState;
  staleReasons?: {
    field: string;
    from: string;
    to: string;
    source: FieldSource;
  }[];
  inputs: CalcField[];
  tables?: Record<string, CalcField[][]>;
  outputs: Record<string, { value: number; unit: string }>;
  assumptions: string[];
  feeds: {
    kind: 'system' | 'room' | 'calc' | 'requirement' | 'request' | 'document';
    refId: string;
    key: string;
    revision: number;
  }[];
  createdBy: string;
  updatedAt: string; // ISO
}

export interface Requirement {
  id: string;
  projectId: string;
  systemTag: string;
  category: string;
  title?: string;
  revision?: number;
  params: CalcField[];
  limits: string[];
  state: 'waiting' | 'selected' | 'stale';
  positionId?: string;
  sourceCalcId?: string;
  sourceCalcTitle?: string;
  sourceCalcRevision?: number;
  staleReason?: string;
  createdAt?: string;
  updatedAt?: string;
}

export type PositionState =
  | 'selected'
  | 'preliminary'
  | 'atVeza'
  | 'draft'
  | 'manual'
  | 'stale';

export type VerificationPolicy = 'full' | 'risk';

export type VerificationStatus =
  | 'auto_ok'
  | 'auto_warn'
  | 'queued'
  | 'in_review'
  | 'verified'
  | 'corrected'
  | 'rejected';

export interface VerificationCheckItem {
  id: string;
  label: string;
  passed: boolean;
  severity: 'ok' | 'warn' | 'error';
  detail: string;
}

export interface PositionVerificationRecord {
  status: VerificationStatus;
  autoStatus: 'auto_ok' | 'auto_warn';
  policy: VerificationPolicy;
  checks: VerificationCheckItem[];
  riskReasons: string[];
  queuedAt?: string;
  dueAt?: string;
  takenBy?: string;
  reviewedBy?: string;
  reviewedAt?: string;
  decisionNote?: string;
  correctionDiff?: {
    fromModel?: string;
    toModel?: string;
    changes: string[];
  };
  rejectionHint?: string;
}

export interface Accessory {
  id: string;
  name: string;
  model?: string;
  qty: number;
  unit: string;
  needed: boolean;
  origin: 'module' | 'manual';
  supplier: string;
  massKg?: number;
  checkAfterModelChange?: boolean;
}

export interface SelectionOperatingPoint {
  airflowM3h: number;
  pressurePa?: number;
  heatKw?: number;
  coolKw?: number;
  loadPercent?: number | null;
  motorPowerKw?: string;
  noiseDbA?: number;
  dimensionsMm?: string;
}

export interface SelectionVariantSummary {
  unitId: string;
  model: string;
  series: string;
  category: string;
  execution: string;
  recommended: boolean;
  matchScore: number;
  reason: string;
  operatingPoint: SelectionOperatingPoint;
}

export interface EquipmentPosition {
  id: string;
  projectId: string;
  systemTag: string;
  kind: string;
  model?: string;
  series?: string;
  execution?: string;
  params: CalcField[];
  qty: number;
  unit: string;
  massKg?: number;
  supplier: 'ВЕЗА' | string;
  state: PositionState;
  verification?: VerificationStatus;
  verificationRecord?: PositionVerificationRecord;
  requirementId?: string;
  requirementRevision?: number;
  sourceCalcId?: string;
  sourceCalcRevision?: number;
  selectionId?: string;
  moduleId?: string;
  moduleName?: string;
  moduleVersion?: string;
  catalogVersion?: string;
  /** Хэш результата подбора (`@veza/selection`): сменился — позиция устарела. */
  resultHash?: string;
  /** Подбор по оценочным данным: такая позиция идёт инженеру. */
  estimated?: boolean;
  operatingPoint?: SelectionOperatingPoint;
  variants?: SelectionVariantSummary[];
  staleReason?: string;
  updatedAt?: string;
  requestId?: string;
  accessories: Accessory[];
  docs: {
    kind: 'pdf' | 'dwg' | 'rfa' | 'ifc' | 'vezbim' | 'passport';
    label?: string;
    url: string;
  }[];
  specPos?: string;
}

export interface DocRevision {
  id: string;
  projectId: string;
  doc: 'hovs' | 'spec';
  revision: number;
  issuedAt: string; // ISO
  issuedBy: string;
  snapshot: unknown;
  changes: string[];
  files: { pdf: string; xlsx: string };
}

export interface Cell {
  value: string | number;
  unit?: string;
  source: FieldSource;
  manual?: boolean;
  changedSinceIssue?: boolean;
}

export interface HovsRow {
  systemTag: string;
  count: number;
  rooms: string;
  unit?: Cell;
  fan: {
    type?: Cell;
    execution?: Cell;
    position?: Cell;
    L?: Cell;
    P?: Cell;
    n?: Cell;
  };
  motor: { type?: Cell; N?: Cell; n?: Cell };
  heater?: {
    type?: Cell;
    qty?: Cell;
    tFrom?: Cell;
    tTo?: Cell;
    Qw?: Cell;
    dP?: Cell;
    medium?: Cell;
  };
  cooler?: {
    type?: Cell;
    qty?: Cell;
    tFrom?: Cell;
    tTo?: Cell;
    Qw?: Cell;
    dP?: Cell;
  };
  filter?: { type?: Cell; qty?: Cell; dP?: Cell };
  humidifier?: { type?: Cell; flow?: Cell };
  note: string;
  state: PositionState;
}

export interface SpecRow {
  pos: string;
  name: string;
  typeMark: string;
  code?: string;
  supplier: string;
  unit: string;
  qty: number;
  massKg?: number;
  note: string;
  positionId: string;
  accessoryId?: string;
  group: string;
}

export interface ConversationLink {
  kind: 'system' | 'calc' | 'document' | 'request' | 'planMark' | 'kp';
  refId: string;
  label: string;
  revision?: number;
}

export interface Conversation {
  id: string;
  projectId: string;
  section: EngineeringSection;
  subject: string;
  links: ConversationLink[];
  designers: string[];
  vezaOwner: string;
  vezaWatchers: string[];
  turn: 'designer' | 'veza' | 'none';
  dueAt?: string; // ISO
  state: 'open' | 'resolved' | 'archived';
  decision?: { text: string; by: string; at: string };
}

export interface Message {
  id: string;
  conversationId: string;
  authorId: string;
  side: 'designer' | 'veza';
  at: string; // ISO
  text: string;
  attachments?: {
    kind: 'file' | 'calc' | 'requirement' | 'position' | 'request' | 'planMark';
    refId: string;
    label: string;
  }[];
  internal?: boolean;
  readBy: string[];
}

export interface SummaryItem {
  id: string;
  kind: 'turn' | 'continue' | 'draft' | 'veza' | 'deadline' | 'event';
  projectId: string;
  title: string;
  detail: string;
  dueAt?: string; // ISO
  action?: { label: string; target: string };
}

export type EventVisibility = 'all' | 'veza_only' | 'author_only';

export type ResolutionLevel = 'self' | 'assistant' | 'engineer';

export interface AuditEvent {
  id: string;
  at: string; // ISO 8601
  actorId: string;
  actorName: string;
  actorRole: UserRole;
  projectId?: string;
  entityKind:
    | 'project'
    | 'room'
    | 'system'
    | 'calculation'
    | 'requirement'
    | 'position'
    | 'request'
    | 'conversation'
    | 'message'
    | 'document'
    | 'auth';
  entityId: string;
  action: string;
  summary: string;
  before?: unknown;
  after?: unknown;
  visibility: EventVisibility;
  resolutionLevel?: ResolutionLevel;
  readBy: string[];
}

export interface ProjectMeta {
  id: string;
  orgId: string;
  ownerUserId: string;
  invitedUserIds: string[];
  shortName: string;
  code: string;
  color: string;
}

export type ThemeMode = 'light' | 'dark';
