export * from './domain';

export type AppView = 'portal' | 'auth' | 'account';

export type WorkspaceSection =
  | 'summary'
  | 'projects'
  | 'project_settings'
  | 'calculations'
  | 'selection'
  | 'equipment'
  | 'requests'
  | 'files'
  | 'communication'
  | 'profile'
  | 'invites';

export type BuildingType =
  | 'Общественное / офисы'
  | 'Жилое'
  | 'Производственное / склад'
  | 'Медицинское'
  | 'Образование / спорт';

export type LayoutVariant = 'split' | 'focus-drawer' | 'single';

export type SplitRatio = '50-50' | '60-40' | '40-60';

export type EquipmentCategory = 'ahu' | 'fan' | 'valve' | 'heater';

export type RequestStatus =
  | 'draft'
  | 'preliminary'
  | 'exact_review'
  | 'proposal_ready';

export type RequestFieldState =
  | 'specified'
  | 'estimated'
  | 'engineer'
  | 'later'
  | 'not_needed';

export type RequestCompletenessLevel = 'preliminary' | 'final' | 'kp';

export interface RequestRevisionSnapshot {
  revision: number;
  savedAt: string; // ISO 8601
  savedBy: string;
  summary: string;
  changes: string[];
}

export type ExecutionType =
  | 'Общепромышленное'
  | 'Уличное (У1)'
  | 'Дымоудаление (ДУ)'
  | 'Взрывозащищённое (В)'
  | 'Медицинское (гигиеническое)'
  | 'Уточняется';

export type HeaterType =
  | 'Водяной'
  | 'Электрический'
  | 'Без нагрева'
  | 'Уточняется';

export interface RequestEquipmentItem {
  id: string;
  systemTag: string; // e.g., П1, В1, ПД1
  category: EquipmentCategory;
  modelHint?: string; // e.g., ВЕРОСА-300-075
  airflowM3h?: number; // L, м³/ч — sufficient for preliminary draft
  pressurePa?: number; // ΔP, Па — optional in draft / preliminary
  winterTempC?: number; // t_нар, °C
  supplyTempC?: number; // t_прит, °C
  heaterType?: HeaterType;
  recuperation?: boolean;
  execution?: ExecutionType;
  quantity: number;
  notes?: string;
  /** Per-field status for Step 1.8: задано / оценочно / определит инженер / будет позже / не нужно */
  fieldStates?: Partial<
    Record<'airflowM3h' | 'pressurePa' | 'temps' | 'heaterType' | 'execution', RequestFieldState>
  >;
}

export interface SelectionRequest {
  id: string;
  code: string; // e.g., ЗВ-2026-0418
  title: string;
  projectId: string;
  status: RequestStatus;
  completenessLevel?: RequestCompletenessLevel;
  allowPartialData: boolean;
  updatedAt: string; // ISO 8601
  createdAt: string; // ISO 8601
  revision?: number;
  revisions?: RequestRevisionSnapshot[];
  turn?: 'designer' | 'veza' | 'none';
  dueAt?: string; // ISO 8601
  engineerNote: string;
  vezaEngineerComment?: string;
  creationMode?: RequestCreationMode;
  attachments?: RequestAttachmentRef[];
  items: RequestEquipmentItem[];
}

export type CalcModeType = 'quick' | 'project' | 'linked';

export interface CalcRevisionSnapshot {
  revision: number;
  savedAt: string; // ISO 8601
  savedBy: string;
  state: import('./domain').CalcState;
  summary: string;
  airflowM3h: number;
  estimatedPressurePa?: number;
  thermalPowerKw?: number;
  inputs?: import('./domain').CalcField[];
  tableRows?: Record<string, string | number>[];
}

export interface SavedCalculation {
  id: string;
  title: string;
  kind: 'duct' | 'heater' | 'room';
  program?: import('./domain').CalcProgram;
  projectId: string;
  systemTag?: string;
  createdAt: string; // ISO 8601
  updatedAt?: string; // ISO 8601
  createdBy?: string;
  revision?: number;
  state?: import('./domain').CalcState;
  mode?: CalcModeType;
  preliminary?: boolean;
  airflowM3h: number;
  estimatedPressurePa?: number;
  thermalPowerKw?: number;
  summary: string;
  details: Record<string, string>;
  inputs?: import('./domain').CalcField[];
  tableRows?: Record<string, string | number>[];
  feeds?: {
    kind: 'system' | 'room' | 'calc' | 'requirement' | 'request' | 'document';
    refId: string;
    label: string;
    key: string;
    revision: number;
  }[];
  revisions?: CalcRevisionSnapshot[];
  /** Set when linked project parameters (climate, rooms, systems, rules) changed. */
  stale?: boolean;
  staleReason?: string;
  staleReasons?: {
    field: string;
    from: string;
    to: string;
    source: import('./domain').FieldSource;
  }[];
}

export interface HvacProject {
  id: string;
  name: string;
  shortName?: string;
  code?: string;
  color?: string;
  orgId?: string;
  ownerUserId?: string;
  invitedUserIds?: string[];
  city: string;
  address?: string;
  buildingType?: BuildingType;
  floors?: number;
  stage: 'Стадия П' | 'Стадия РД' | 'Тендер' | 'Реконструкция';
  customer?: string;
  generalDesigner?: string;
  gip?: string;
  winterDesignTempC: number;
  deadline: string; // ISO date or display date
  curatorName: string;
  systemsSummary: string[];
  description: string;
  archived?: boolean;
  settings?: import('./domain').ProjectSettings;
}

// ── Облачные файлы-ссылки (IDEA-07) ──

export type FileStorageKind = 'file' | 'external_link';

export type ExternalCloudProvider =
  | 'yandex_disk'
  | 'google_drive'
  | 'mail_cloud'
  | 'onedrive'
  | 'external';

export type ExternalLinkStatus = 'active' | 'access_issue';

export interface ChatAttachment {
  /** `request` и `calculation` — живые ссылки на объекты кабинета; `file`, `image`, `external_link` — файлы и ссылки в облаке. */
  type: 'request' | 'calculation' | 'file' | 'image' | 'external_link';
  refId: string;
  label: string;
  meta: string;
  mime?: string;
  size?: number;
  /** Маленькая картинка для предпросмотра (data URL), только у `image`. */
  preview?: string;
  /** Где файл лежит в хранилище проекта: `07 Переписка/<тема>/<имя>`. */
  path?: string;
  storage?: 'lkin' | 'local';
  projectId?: string;
  /** Поля для файла-ссылки в облаке (IDEA-07). */
  storageKind?: FileStorageKind;
  externalUrl?: string;
  externalProvider?: ExternalCloudProvider;
  declaredSizeLabel?: string;
  accessNote?: string;
  linkStatus?: ExternalLinkStatus;
  fileId?: string;
  revision?: number;
}

export interface ChatReplyPreview {
  /** Место исходного сообщения в теме: по нему лента находит его, даже если оно не загружено. */
  seq?: number;
  authorName: string;
  text: string;
  deleted?: boolean;
}

export interface ChatMessage {
  id: string;
  sender: 'user' | 'veza';
  authorId?: string;
  authorName: string;
  authorInitials?: string;
  authorRole?: string;
  /** Время создания по часам сервера, ISO 8601. */
  timestamp: string;
  text: string;
  attachment?: ChatAttachment;
  attachments?: ChatAttachment[];
  internal?: boolean;
  /** Порядок в теме: растёт на 1, не меняется. Нет у ещё не отправленных. */
  seq?: number;
  /** Версия сообщения в теме: растёт при правке, удалении, закреплении. */
  rev?: number;
  /** Ключ повторной отправки: тот же ключ — то же сообщение, дубля не будет. */
  clientId?: string;
  replyToId?: string;
  replyPreview?: ChatReplyPreview;
  mentions?: string[];
  editedAt?: string;
  deletedAt?: string;
  pinnedAt?: string;
  /** Служебная строка («Заявка закрыта»): без автора и без правок. */
  kind?: 'system';
}

export interface ChatParticipant {
  id: string;
  name: string;
  initials: string;
  role: string;
  side: 'designer' | 'veza';
}

export interface ChatThread {
  id: string;
  projectId: string;
  requestId?: string;
  section?: 'ОВиК' | 'КИПиА' | 'Холод' | 'ДУ' | 'Менеджер' | 'КП';
  subject: string;
  /** Тема, которую создал проектировщик: обращение в поддержку или обсуждение. У общей темы и темы заявки пусто. */
  topicKind?: 'support' | 'discussion';
  vezaSpecialist: string;
  vezaRole: string;
  vezaPhoneExt: string;
  /** Непрочитанное для смотрящего; считается сервере из отметки прочтения. */
  unreadCount: number;
  updatedAt: string; // ISO 8601
  turn?: 'designer' | 'veza' | 'none';
  /** Для списка и выдачи: последние сообщения темы, не вся история. */
  messages: ChatMessage[];
  /** Хэштег темы: `#З-418`. */
  hashtag?: string;
  /** Тема закрыта на запись (заявка закрыта). */
  closedAt?: string;
  participants?: ChatParticipant[];
  /** Версия темы: самая большая `rev` среди сообщений. */
  rev?: number;
  lastSeq?: number;
  totalCount?: number;
  hasMoreBefore?: boolean;
  /** До какого `seq` прочитал смотрящий и до какого — другая сторона. */
  myReadSeq?: number;
  peerReadSeq?: number;
  /** Непрочитанных сообщений с упоминанием смотрящего. */
  mentionUnread?: number;
  /** Хранится на сервере: отметки прочтения проектировщиков по id пользователя. */
  readMarkers?: Record<string, number>;
  /** Хранится на сервере: до какого `seq` дочитали в ВЕЗА (проставляет LKIN). */
  vezaReadSeq?: number;
}

export interface VezaCatalogUnit {
  id: string;
  series: string;
  model: string;
  category: EquipmentCategory;
  minAirflowM3h: number;
  maxAirflowM3h: number;
  minPressurePa: number;
  maxPressurePa: number;
  powerKw: string;
  noiseDb: number;
  dimensionsMm: string;
  executionOptions: string[];
  bimFormats: string[];
  summary: string;
}

export interface CabinetNavigationIntent {
  section?: WorkspaceSection;
  rightSection?: WorkspaceSection;
  split?: boolean;
  projectId?: string;
  requestId?: string;
  threadId?: string;
  preserveIfLoaded?: boolean;
}

// ── Поставка G: Виртуальный диск проекта («Файлы» / «Мои файлы») и 3-режимная заявка ──

export type RequestCreationMode = 'from_systems' | 'by_files' | 'manual_params';

export type ProjectFileFolder =
  | '01_inputs'
  | '02_calculations'
  | '03_selection_blanks'
  | '04_hovs_specs'
  | '05_requests_kp'
  | '06_chat_attachments';

export type ProjectFileCategory =
  | 'calc'
  | 'blank'
  | 'hovs'
  | 'spec'
  | 'kp'
  | 'drawing'
  | 'other';

export interface ProjectFileRevision {
  revision: number;
  createdAt: string; // ISO 8601
  authorName: string;
  sizeBytes: number;
  comment?: string;
  storageKey: string;
  /** Серверный идентификатор бинарного файла (если загружен через /api/files/upload). */
  serverFileId?: string;
  /** Поля для ревизий файла-ссылки в облаке (IDEA-07). */
  externalUrl?: string;
  externalProvider?: ExternalCloudProvider;
  declaredSizeLabel?: string;
  accessNote?: string;
}

export interface ProjectFileRecord {
  id: string;
  projectId: string | null; // null = личные шаблоны / без проекта
  folder: ProjectFileFolder;
  category: ProjectFileCategory;
  name: string;
  mime: string;
  systemTags?: string[];
  requestCode?: string;
  currentRevision: number;
  revisions: ProjectFileRevision[];
  updatedAt: string; // ISO 8601
  /** Поля для файла-ссылки в облаке (IDEA-07); по умолчанию 'file' для обратной совместимости. */
  storageKind?: FileStorageKind;
  externalUrl?: string;
  externalProvider?: ExternalCloudProvider;
  declaredSizeLabel?: string;
  accessNote?: string;
  linkStatus?: ExternalLinkStatus;
}

export interface RequestAttachmentRef {
  id: string;
  name: string;
  mime: string;
  sizeBytes: number;
  source: 'upload' | 'project_disk' | 'external_link';
  fileId?: string;
  storageKey?: string;
  revision?: number;
  folder?: ProjectFileFolder;
  /** Поля для файла-ссылки в облаке (IDEA-07). */
  storageKind?: FileStorageKind;
  externalUrl?: string;
  externalProvider?: ExternalCloudProvider;
  declaredSizeLabel?: string;
  accessNote?: string;
  linkStatus?: ExternalLinkStatus;
}
