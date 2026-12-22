import type {
  Accessory,
  AuditEvent,
  CalcField,
  ChatAttachment,
  ChatMessage,
  ChatThread,
  EquipmentCategory,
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
import { evaluateItemCompleteness } from '../utils/hvacCalculations';
import {
  buildCabinetNotifications,
  getNotificationCounts,
  type CabinetNotificationItem,
  type NotificationCounts,
  type RawCabinetMessageSnapshot,
  type RawCabinetRequestSnapshot,
} from '../utils/notifications';
import {
  buildDefaultProjectSettings,
  detectAffectedCalculations,
  type CalcImpactGroup,
} from '../utils/projectData';
import {
  detachFieldSourcesForCalc,
  hasEstimatedFields,
} from '../utils/calcCore';
import {
  buildPositionFromSelection,
  normalizeRequirementCategory,
  runVezaSelectionModule,
} from '../utils/vezaSelectionModule';
import {
  evaluateKpReadiness,
  evaluatePositionValidation,
} from '../utils/selectionValidation';
import { buildUnifiedProjectPositions } from '../utils/equipmentDocuments';
import { ApiError, runMockRequest } from './client';
import * as chat from './chat';
import type { ChatFileInput, ChatPageResult, ChatSearchHit } from './chat';
import { eventLog } from './events';
import { newId } from './ids';
import { getDb, resetMockDb } from './mockDb';
import { applyTransition, canApproveVersion, type ResultVersion } from '@veza/core';
import { can, isVezaStaff } from './permissions';
import { getRuntime, pickActor } from './runtime';
import { shortProjectName } from '../utils/timeFormat';

export {
  ApiError,
  failNextApiCallOnce,
  getApiSimConfig,
  setApiSimConfig,
} from './client';
export { can, isDesigner, isVezaStaff } from './permissions';
export { eventLog } from './events';
export { DEMO_DEFAULT_PASSWORD, resetMockDb } from './mockDb';
export {
  ROLE_TITLES,
  changePassword,
  completeInviteRegistration,
  confirmPasswordReset,
  createInvite,
  listInvites,
  listMySessions,
  listOrganizations,
  registerOtherDeviceSession,
  reissueInvite,
  requestNewInviteLink,
  requestPasswordReset,
  revokeInvite,
  revokeOtherSessions,
  sendInviteVerificationCode,
  signInWithPassword,
  signOut,
  updateMyProfile,
  validateInviteToken,
  verifyInviteEmailCode,
  type CompleteInviteRegistrationInput,
  type CreateInviteInput,
  type InviteValidationResult,
} from './auth';

function clone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

function resolveUser(user?: UserProfile): UserProfile {
  const db = getDb();
  const given = pickActor(user);
  if (given) return given;
  if (!db.currentUserId) {
    throw new ApiError('FORBIDDEN', 'Требуется вход в учётную запись.');
  }
  const found = db.users.find((u) => u.id === db.currentUserId);
  if (!found) {
    throw new ApiError('FORBIDDEN', 'Текущая сессия недействительна.');
  }
  return found;
}

function findProject(projectId: string): HvacProject | undefined {
  return getDb().projects.find((p) => p.id === projectId);
}

function buildRequestSnapshot(
  req: SelectionRequest,
  projects: HvacProject[],
): RawCabinetRequestSnapshot {
  const proj = projects.find((p) => p.id === req.projectId);
  const objShort = proj?.shortName || proj?.name || 'Без проекта';

  let readyPositions = 0;
  let prelimPositions = 0;
  let incompletePositions = 0;

  for (const item of req.items) {
    const ev = evaluateItemCompleteness(item);
    if (ev.isCompleteForExact) readyPositions += 1;
    else if (ev.hasMinimumAirflow) prelimPositions += 1;
    else incompletePositions += 1;
  }

  const mappedStatus: RawCabinetRequestSnapshot['status'] =
    req.status === 'draft'
      ? 'draft'
      : req.status === 'preliminary'
        ? 'prelim'
        : req.status === 'exact_review'
          ? 'sent'
          : 'closed';

  const statusLabelMap: Record<SelectionRequest['status'], string> = {
    draft: 'Черновик',
    preliminary: 'Предварительный подбор',
    exact_review: 'На точном подборе',
    proposal_ready: 'ТКП готово',
  };

  return {
    id: req.id,
    code: req.code,
    title: req.title,
    objId: req.projectId,
    objShort,
    kind: 'Подбор оборудования',
    status: mappedStatus,
    statusLabel: statusLabelMap[req.status],
    turnWho: req.turn === 'designer' ? 'вы' : req.turn === 'veza' ? 'ВЕЗА' : '—',
    turnNote: req.turn === 'designer' ? 'дополнить и отправить' : 'в работе',
    ver: req.revision ?? 1,
    whenIso: req.updatedAt,
    dueIso: req.dueAt,
    note: req.vezaEngineerComment || req.engineerNote,
    totalPositions: req.items.length,
    sentPositions: req.status === 'draft' ? 0 : req.items.length,
    readyPositions,
    prelimPositions,
    incompletePositions,
  };
}

function buildMessageSnapshots(
  threads: ChatThread[],
  projects: HvacProject[],
): RawCabinetMessageSnapshot[] {
  const out: RawCabinetMessageSnapshot[] = [];

  for (const thread of threads) {
    // Последнее живое сообщение: удалённые и служебные строки в уведомление не идут.
    const lastMsg = [...thread.messages]
      .reverse()
      .find((m) => !m.deletedAt && m.kind !== 'system');
    if (!lastMsg) continue;
    const proj = projects.find((p) => p.id === thread.projectId);
    const objShort = proj?.shortName || proj?.name || 'Проект';
    const isVeza = lastMsg.sender === 'veza';
    const initials =
      lastMsg.authorInitials ||
      lastMsg.authorName
        .split(/\s+/)
        .slice(0, 2)
        .map((p) => p[0]?.toUpperCase() || '')
        .join('');

    out.push({
      channelKey: thread.id,
      lastMessageId: lastMsg.id,
      objId: thread.projectId,
      objShort,
      channelId: thread.id,
      channelTitle: thread.section || thread.subject,
      unread: thread.unreadCount,
      authorName: lastMsg.authorName,
      authorInitials: initials || 'ВЗ',
      authorRole: lastMsg.authorRole || (isVeza ? thread.vezaRole : 'Проектировщик'),
      isVezaSpecialist: isVeza,
      whenIso: lastMsg.timestamp,
      text: lastMsg.text || (lastMsg.attachments?.[0] ?? lastMsg.attachment)?.label || '',
      hasAttachment: Boolean(lastMsg.attachments?.length || lastMsg.attachment),
      attachment: (lastMsg.attachments?.[0] ?? lastMsg.attachment)?.label,
    });
  }

  return out;
}

export interface CabinetBootstrapData {
  currentUser: UserProfile;
  users: UserProfile[];
  organizations: Organization[];
  invites: InviteRecord[];
  sessions: UserSession[];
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
  events: AuditEvent[];
  notifications: CabinetNotificationItem[];
  notificationCounts: NotificationCounts;
  readRevisions: Record<string, string>;
  dismissedRevisions: Record<string, string>;
}

export interface AuthOverviewData {
  authenticated: boolean;
  currentUser: UserProfile | null;
  users: UserProfile[];
  sampleInvites: Array<Pick<InviteRecord, 'token' | 'email' | 'orgName' | 'role' | 'status'>>;
}

export async function fetchAuthOverview(): Promise<AuthOverviewData> {
  return runMockRequest('состояние авторизации', () => {
    const db = getDb();
    const currentUser = db.currentUserId
      ? db.users.find((u) => u.id === db.currentUserId) ?? null
      : null;
    const nowMs = Date.now();
    const sampleInvites = db.invites.slice(0, 4).map((inv) => {
      const expMs = Date.parse(inv.expiresAt);
      const effectiveStatus =
        inv.status === 'active' && !Number.isNaN(expMs) && expMs < nowMs
          ? 'expired'
          : inv.status;
      return {
        token: inv.token,
        email: inv.email,
        orgName: inv.orgName,
        role: inv.role,
        status: effectiveStatus,
      };
    });
    return clone({
      authenticated: Boolean(currentUser),
      currentUser,
      users: db.users,
      sampleInvites,
    });
  });
}

function buildNotificationBundle(user: UserProfile) {
  const db = getDb();
  const visibleProjects = db.projects.filter((p) => can(user, 'project:read', p));
  const visibleProjectIds = new Set(visibleProjects.map((p) => p.id));

  const visibleRequests = db.requests.filter((r) => visibleProjectIds.has(r.projectId));
  const visibleThreads = chat.listThreadsForViewer(db, user).filter((t) =>
    visibleProjectIds.has(t.projectId),
  );

  const payload = {
    requests: visibleRequests.map((r) => buildRequestSnapshot(r, visibleProjects)),
    messages: buildMessageSnapshots(visibleThreads, visibleProjects),
  };

  const notifications = buildCabinetNotifications(payload, {
    recipientRole: user.role,
  });
  const readRevisions = { ...(db.notificationReadByUser[user.id] ?? {}) };
  const dismissedRevisions = { ...(db.notificationDismissedByUser[user.id] ?? {}) };
  const notificationCounts = getNotificationCounts(
    notifications,
    readRevisions,
    dismissedRevisions,
  );

  return {
    notifications,
    notificationCounts,
    readRevisions,
    dismissedRevisions,
  };
}

export async function fetchCabinetBootstrap(actor?: UserProfile): Promise<CabinetBootstrapData> {
  return runMockRequest('загрузка данных кабинета', () => {
    const db = getDb();
    const user = resolveUser(actor);
    const projects = db.projects.filter((p) => can(user, 'project:read', p));
    const projectIds = new Set(projects.map((p) => p.id));

    const rooms = db.rooms.filter((r) => projectIds.has(r.projectId));
    const systems = db.systems.filter((s) => projectIds.has(s.projectId));
    const calculations = db.calculations.filter((c) => projectIds.has(c.projectId));
    const requirements = db.requirements.filter((r) => projectIds.has(r.projectId));
    const positions = db.positions.filter((p) => projectIds.has(p.projectId));
    const requests = db.requests.filter((r) => projectIds.has(r.projectId));
    const threads = chat.listThreadsForViewer(db, user).filter((t) => projectIds.has(t.projectId));

    const events = eventLog.listVisible(user, {
      resolveProject: findProject,
      limit: 40,
    });

    const notifBundle = buildNotificationBundle(user);
    const organizations = isVezaStaff(user)
      ? db.organizations
      : db.organizations.filter((o) => o.id === user.orgId);

    const nowMs = Date.now();
    const invites = can(user, 'invite:read')
      ? db.invites
          .map((inv) => {
            const expMs = Date.parse(inv.expiresAt);
            const effectiveStatus =
              inv.status === 'active' && !Number.isNaN(expMs) && expMs < nowMs
                ? ('expired' as const)
                : inv.status;
            return { ...inv, status: effectiveStatus };
          })
          .filter((inv) => (isVezaStaff(user) ? true : inv.orgId === user.orgId))
      : [];

    const thisSession = getRuntime().currentSessionId?.() ?? null;
    const sessions = db.sessions
      .filter((s) => s.userId === user.id)
      .map((s) => (thisSession ? { ...s, current: s.id === thisSession } : s));

    // Проектировщик видит коллег своей организации и сотрудников ВЕЗА,
    // но не пользователей других организаций.
    const users = isVezaStaff(user)
      ? db.users
      : db.users.filter((u) => u.orgId === user.orgId || isVezaStaff(u));
    return clone({
      currentUser: user,
      users,
      organizations,
      invites,
      sessions,
      verificationPolicy: db.verificationPolicy,
      projects,
      rooms,
      systems,
      catalog: db.catalog,
      calculations,
      requirements,
      positions,
      requests,
      threads,
      events,
      ...notifBundle,
    });
  });
}

export async function switchCurrentUser(userId: string): Promise<CabinetBootstrapData> {
  return runMockRequest('смена пользователя', () => {
    const db = getDb();
    const found = db.users.find((u) => u.id === userId);
    if (!found) {
      throw new ApiError('NOT_FOUND', `Пользователь ${userId} не найден.`);
    }
    db.currentUserId = found.id;
    // Ensure switched user has an active session entry
    if (!db.sessions.some((s) => s.userId === found.id && s.current)) {
      const nowIso = new Date().toISOString();
      db.sessions.unshift({
        id: newId('sess'),
        userId: found.id,
        deviceLabel: 'Браузер · Текущая сессия',
        location: db.organizations.find((o) => o.id === found.orgId)?.city || 'Россия',
        createdAt: nowIso,
        lastActiveAt: nowIso,
        current: true,
      });
    }
    return null;
  }).then(() => fetchCabinetBootstrap());
}

export async function fetchPortalCounts(
  actor?: UserProfile,
): Promise<{ drafts: number; unread: number; userLabel: string; authenticated: boolean }> {
  return runMockRequest('счётчики портала', () => {
    const db = getDb();
    const user = pickActor(actor) ?? (db.currentUserId ? db.users.find((u) => u.id === db.currentUserId) : undefined);
    if (!user) {
      return { drafts: 0, unread: 0, userLabel: '', authenticated: false };
    }
    const visibleProjectIds = new Set(
      db.projects.filter((p) => can(user, 'project:read', p)).map((p) => p.id),
    );
    const drafts = db.requests.filter(
      (r) => visibleProjectIds.has(r.projectId) && r.status === 'draft',
    ).length;
    const unread = chat.listThreadsForViewer(db, user)
      .filter((t) => visibleProjectIds.has(t.projectId))
      .reduce((acc, t) => acc + t.unreadCount, 0);
    return {
      drafts,
      unread,
      userLabel: `${user.name} · ${user.orgName}`,
      authenticated: true,
    };
  });
}

export interface CreateProjectWizardInput {
  project: Omit<HvacProject, 'id'>;
  rooms?: Omit<Room, 'id' | 'projectId'>[];
  systems?: Omit<HvacSystem, 'id' | 'projectId'>[];
}

const MUTABLE_PROJECT_FIELDS = [
  'name',
  'shortName',
  'code',
  'color',
  'city',
  'address',
  'buildingType',
  'floors',
  'stage',
  'customer',
  'generalDesigner',
  'gip',
  'winterDesignTempC',
  'deadline',
  'curatorName',
  'systemsSummary',
  'description',
  'settings',
] as const;

function pickMutableProjectFields(
  source: Partial<HvacProject> | Record<string, unknown>,
): Partial<HvacProject> {
  const out: Record<string, unknown> = {};
  const raw = source as Record<string, unknown>;
  for (const key of MUTABLE_PROJECT_FIELDS) {
    if (key in raw && raw[key] !== undefined) {
      out[key] = raw[key];
    }
  }
  return out as Partial<HvacProject>;
}

/** Проверка присланного объекта проекта до создания (LK_4, G4): раньше неполный
 *  объект (без списка систем, без города, без настроек климата) ронял сервер
 *  с TypeError и ответом 500. Теперь — ошибка VALIDATION (400) с понятным текстом.
 *  Кабинет всегда шлёт полный объект, поэтому законный путь не меняется. */
function assertProjectWizardInput(input: unknown): asserts input is CreateProjectWizardInput {
  const isObj = (v: unknown): v is Record<string, unknown> =>
    typeof v === 'object' && v !== null && !Array.isArray(v);
  if (!isObj(input) || !isObj(input.project)) {
    throw new ApiError('VALIDATION', 'Не переданы данные проекта.');
  }
  const p = input.project;
  const missing: string[] = [];
  if (typeof p.name !== 'string' || !p.name.trim()) missing.push('название');
  if (typeof p.city !== 'string') missing.push('город');
  if (typeof p.stage !== 'string' || !p.stage.trim()) missing.push('стадия');
  if (typeof p.deadline !== 'string') missing.push('срок');
  if (typeof p.curatorName !== 'string') missing.push('куратор ВЕЗА');
  if (typeof p.description !== 'string') missing.push('описание');
  if (missing.length > 0) {
    throw new ApiError('VALIDATION', `Не хватает данных проекта: ${missing.join(', ')}.`);
  }
  if (
    p.systemsSummary !== undefined &&
    !(Array.isArray(p.systemsSummary) && p.systemsSummary.every((s) => typeof s === 'string'))
  ) {
    throw new ApiError('VALIDATION', 'Список систем проекта должен быть списком строк.');
  }
  if (p.winterDesignTempC !== undefined && p.winterDesignTempC !== null && typeof p.winterDesignTempC !== 'number') {
    throw new ApiError('VALIDATION', 'Расчётная зимняя температура должна быть числом.');
  }
  if (
    p.settings !== undefined &&
    p.settings !== null &&
    !(isObj(p.settings) && isObj(p.settings.climate) && typeof p.settings.climate.winterC === 'number')
  ) {
    throw new ApiError('VALIDATION', 'Настройки проекта неполные: нет климата (зимней температуры).');
  }
  if (input.systems !== undefined && !(Array.isArray(input.systems) && input.systems.every((s) => isObj(s) && typeof s.tag === 'string'))) {
    throw new ApiError('VALIDATION', 'Системы проекта переданы неверно: у каждой нужно обозначение.');
  }
  if (input.rooms !== undefined && !(Array.isArray(input.rooms) && input.rooms.every((r) => isObj(r)))) {
    throw new ApiError('VALIDATION', 'Помещения проекта переданы неверно.');
  }
}

export async function createProject(
  input: Omit<HvacProject, 'id'>,
  actor?: UserProfile,
): Promise<HvacProject> {
  return createProjectWithData({ project: input }, actor);
}

export async function createProjectWithData(
  input: CreateProjectWizardInput,
  actor?: UserProfile,
): Promise<HvacProject> {
  return runMockRequest('создание проекта', () => {
    const db = getDb();
    const user = resolveUser(actor);
    if (!can(user, 'project:create')) {
      throw new ApiError('FORBIDDEN', 'У вашей роли нет прав на создание проектов.');
    }
    assertProjectWizardInput(input);

    const pInput = input.project;
    const id = newId('proj');
    const shortName = pInput.shortName?.trim() || shortProjectName(pInput.name.trim());
    const code = pInput.code?.trim() || `2026-ОВ-${String(db.projects.length + 120)}`;
    const color = pInput.color || '#2B7A34';
    const settings =
      pInput.settings ??
      buildDefaultProjectSettings({
        city: pInput.city,
        buildingType: pInput.buildingType,
        color,
        deadline: pInput.deadline,
        code,
        stage: pInput.stage,
        actorName: user.name,
        atIso: new Date().toISOString(),
        winterOverrideC: pInput.winterDesignTempC,
      });

    const createdSystems: HvacSystem[] = (input.systems ?? []).map((s, idx) => ({
      ...s,
      id: newId('sys'),
      projectId: id,
    }));

    const createdRooms: Room[] = (input.rooms ?? []).map((r, idx) => ({
      ...r,
      id: newId('room'),
      projectId: id,
    }));

    const systemsSummary =
      createdSystems.length > 0
        ? createdSystems.map((s) =>
            s.airflowM3h ? `${s.tag} (${s.airflowM3h.value} ${s.airflowM3h.unit})` : s.tag,
          )
        : Array.isArray(pInput.systemsSummary) && pInput.systemsSummary.length > 0
          ? pInput.systemsSummary
          : ['П1 (проектируется)'];

    const safeInput = pickMutableProjectFields(pInput);
    const created: HvacProject = {
      name: pInput.name,
      city: pInput.city,
      stage: pInput.stage,
      deadline: pInput.deadline,
      curatorName: pInput.curatorName,
      description: pInput.description,
      ...safeInput,
      id,
      shortName,
      code,
      color,
      winterDesignTempC: settings.climate.winterC,
      orgId: user.orgId,
      ownerUserId: user.id,
      invitedUserIds: [],
      systemsSummary,
      archived: false,
      settings,
    };

    db.projects.unshift(created);
    if (createdRooms.length > 0) {
      db.rooms.push(...createdRooms);
    }
    if (createdSystems.length > 0) {
      db.systems.push(...createdSystems);
    }

    eventLog.record({
      actor: user,
      projectId: created.id,
      entityKind: 'project',
      entityId: created.id,
      action: 'project.created',
      summary: `Создан проект «${created.name}» (${created.city}, ${created.stage})${
        createdRooms.length || createdSystems.length
          ? ` · импортировано: ${createdRooms.length} пом., ${createdSystems.length} сист.`
          : ''
      }`,
      after: {
        name: created.name,
        stage: created.stage,
        city: created.city,
        roomsCount: createdRooms.length,
        systemsCount: createdSystems.length,
      },
      visibility: 'all',
      resolutionLevel: 'self',
    });

    return clone(created);
  });
}

function markProjectCalculationsStale(
  projectId: string,
  impactGroup: CalcImpactGroup,
  staleReason: string,
): string[] {
  const db = getDb();
  const projectCalcs = db.calculations.filter(
    (c) => c.projectId === projectId && c.state !== 'archived',
  );
  const affected = detectAffectedCalculations(projectCalcs, impactGroup);
  const affectedIds: string[] = [];
  for (const calc of affected) {
    calc.stale = true;
    calc.staleReason = staleReason;
    calc.state = 'stale';
    affectedIds.push(calc.id);
  }
  return affectedIds;
}

export async function updateProject(
  projectId: string,
  patch: Partial<Omit<HvacProject, 'id'>>,
  options?: { impactGroup?: CalcImpactGroup; staleReason?: string },
  actor?: UserProfile,
): Promise<{ project: HvacProject; staleCalculationIds: string[] }> {
  return runMockRequest('обновление настроек проекта', () => {
    const db = getDb();
    const user = resolveUser(actor);
    const idx = db.projects.findIndex((p) => p.id === projectId);
    if (idx === -1) {
      throw new ApiError('NOT_FOUND', `Проект ${projectId} не найден.`);
    }
    const prev = db.projects[idx];
    if (!can(user, 'project:edit', prev)) {
      throw new ApiError('FORBIDDEN', 'У вашей роли нет прав на изменение настроек проекта.');
    }

    const safePatch = pickMutableProjectFields(patch);
    const next: HvacProject = {
      ...prev,
      ...safePatch,
      id: prev.id,
      orgId: prev.orgId,
      ownerUserId: prev.ownerUserId,
      invitedUserIds: prev.invitedUserIds,
      archived: prev.archived,
      winterDesignTempC:
        safePatch.settings?.climate.winterC ??
        safePatch.winterDesignTempC ??
        prev.winterDesignTempC,
      color: safePatch.color ?? safePatch.settings?.color ?? prev.color,
    };

    db.projects[idx] = next;

    const staleCalculationIds =
      options?.impactGroup && options.staleReason
        ? markProjectCalculationsStale(projectId, options.impactGroup, options.staleReason)
        : [];

    eventLog.record({
      actor: user,
      projectId: next.id,
      entityKind: 'project',
      entityId: next.id,
      action: options?.impactGroup ? `project.settings.${options.impactGroup}` : 'project.updated',
      summary: options?.staleReason
        ? `Настройки «${next.shortName || next.name}»: ${options.staleReason}${
            staleCalculationIds.length > 0
              ? ` (устарело расчётов: ${staleCalculationIds.length})`
              : ''
          }`
        : `Обновлены настройки проекта «${next.shortName || next.name}»`,
      before: {
        name: prev.name,
        city: prev.city,
        stage: prev.stage,
        winterDesignTempC: prev.winterDesignTempC,
      },
      after: {
        name: next.name,
        city: next.city,
        stage: next.stage,
        winterDesignTempC: next.winterDesignTempC,
        staleCount: staleCalculationIds.length,
      },
      visibility: 'all',
      resolutionLevel: 'self',
    });

    return { project: clone(next), staleCalculationIds };
  });
}

export async function saveProjectRooms(
  projectId: string,
  rooms: Room[],
  options?: { staleReason?: string },
  actor?: UserProfile,
): Promise<{ rooms: Room[]; staleCalculationIds: string[] }> {
  return runMockRequest('сохранение таблицы помещений', () => {
    const db = getDb();
    const user = resolveUser(actor);
    const proj = findProject(projectId);
    if (!proj) {
      throw new ApiError('NOT_FOUND', `Проект ${projectId} не найден.`);
    }
    if (!can(user, 'project:edit', proj)) {
      throw new ApiError('FORBIDDEN', 'Нет прав на редактирование помещений проекта.');
    }

    const normalized = rooms.map((r) => ({ ...r, projectId }));
    const prevCount = db.rooms.filter((r) => r.projectId === projectId).length;
    db.rooms = [...db.rooms.filter((r) => r.projectId !== projectId), ...normalized];

    const staleReason = options?.staleReason ?? `Изменена экспликация помещений (${normalized.length} шт.)`;
    const staleCalculationIds = markProjectCalculationsStale(projectId, 'rooms', staleReason);

    eventLog.record({
      actor: user,
      projectId,
      entityKind: 'room',
      entityId: projectId,
      action: 'rooms.updated',
      summary: `${proj.shortName || proj.name}: обновлены помещения (${prevCount} → ${normalized.length})`,
      before: { count: prevCount },
      after: { count: normalized.length, staleCount: staleCalculationIds.length },
      visibility: 'all',
      resolutionLevel: 'self',
    });

    return { rooms: clone(normalized), staleCalculationIds };
  });
}

export async function saveProjectSystems(
  projectId: string,
  systems: HvacSystem[],
  options?: { staleReason?: string },
  actor?: UserProfile,
): Promise<{ systems: HvacSystem[]; staleCalculationIds: string[] }> {
  return runMockRequest('сохранение таблицы систем', () => {
    const db = getDb();
    const user = resolveUser(actor);
    const proj = findProject(projectId);
    if (!proj) {
      throw new ApiError('NOT_FOUND', `Проект ${projectId} не найден.`);
    }
    if (!can(user, 'project:edit', proj)) {
      throw new ApiError('FORBIDDEN', 'Нет прав на редактирование систем проекта.');
    }

    const normalized = systems.map((s) => ({ ...s, projectId }));
    const prevCount = db.systems.filter((s) => s.projectId === projectId).length;
    db.systems = [...db.systems.filter((s) => s.projectId !== projectId), ...normalized];

    if (normalized.length > 0) {
      proj.systemsSummary = normalized.map((s) =>
        s.airflowM3h ? `${s.tag} (${s.airflowM3h.value} ${s.airflowM3h.unit})` : s.tag,
      );
    }

    const staleReason = options?.staleReason ?? `Изменена таблица систем (${normalized.length} шт.)`;
    const staleCalculationIds = markProjectCalculationsStale(projectId, 'systems', staleReason);

    eventLog.record({
      actor: user,
      projectId,
      entityKind: 'system',
      entityId: projectId,
      action: 'systems.updated',
      summary: `${proj.shortName || proj.name}: обновлены системы (${prevCount} → ${normalized.length})`,
      before: { count: prevCount },
      after: { count: normalized.length, staleCount: staleCalculationIds.length },
      visibility: 'all',
      resolutionLevel: 'self',
    });

    return { systems: clone(normalized), staleCalculationIds };
  });
}

export async function archiveProject(
  projectId: string,
  archived: boolean,
  actor?: UserProfile,
): Promise<HvacProject> {
  return runMockRequest(archived ? 'архивирование проекта' : 'восстановление проекта', () => {
    const db = getDb();
    const user = resolveUser(actor);
    const proj = findProject(projectId);
    if (!proj) {
      throw new ApiError('NOT_FOUND', `Проект ${projectId} не найден.`);
    }
    if (!can(user, 'project:archive', proj)) {
      throw new ApiError('FORBIDDEN', 'Архивировать проект может только владелец или администратор.');
    }

    proj.archived = archived;

    eventLog.record({
      actor: user,
      projectId: proj.id,
      entityKind: 'project',
      entityId: proj.id,
      action: archived ? 'project.archived' : 'project.restored',
      summary: archived
        ? `Проект «${proj.shortName || proj.name}» перенесён в архив`
        : `Проект «${proj.shortName || proj.name}» восстановлен из архива`,
      after: { archived },
      visibility: 'all',
      resolutionLevel: 'self',
    });

    return clone(proj);
  });
}

export async function transferProjectOrganization(
  projectId: string,
  targetOrgId: string,
  actor?: UserProfile,
): Promise<HvacProject> {
  return runMockRequest('передача проекта организации', () => {
    const db = getDb();
    const user = resolveUser(actor);
    const proj = findProject(projectId);
    if (!proj) {
      throw new ApiError('NOT_FOUND', `Проект ${projectId} не найден.`);
    }
    if (!can(user, 'project:archive', proj)) {
      throw new ApiError('FORBIDDEN', 'Передать проект в другую организацию может только владелец или администратор.');
    }
    const targetOrg = db.organizations.find((o) => o.id === targetOrgId);
    if (!targetOrg) {
      throw new ApiError('NOT_FOUND', 'Целевая организация не найдена.');
    }
    const canTransferToTarget =
      user.role === 'admin' ||
      user.orgId === targetOrg.id ||
      can(user, 'org:manage');
    if (!canTransferToTarget) {
      throw new ApiError('FORBIDDEN', 'Передать проект можно только в свою организацию или с правами администратора.');
    }

    const prevOrgId = proj.orgId;
    proj.orgId = targetOrg.id;
    // Keep previous owner invited so they don't lose visibility unexpectedly
    if (prevOrgId !== targetOrg.id && user.id && !proj.invitedUserIds?.includes(user.id)) {
      proj.invitedUserIds = [...(proj.invitedUserIds ?? []), user.id];
    }

    eventLog.record({
      actor: user,
      projectId: proj.id,
      entityKind: 'project',
      entityId: proj.id,
      action: 'project.transferred',
      summary: `Проект «${proj.shortName || proj.name}» передан в организацию ${targetOrg.name}`,
      before: { orgId: prevOrgId },
      after: { orgId: targetOrg.id },
      visibility: 'all',
      resolutionLevel: 'self',
    });

    return clone(proj);
  });
}

export async function deleteProject(
  projectId: string,
  actor?: UserProfile,
): Promise<void> {
  return runMockRequest('удаление проекта', () => {
    const db = getDb();
    const user = resolveUser(actor);
    const idx = db.projects.findIndex((p) => p.id === projectId);
    if (idx === -1) {
      throw new ApiError('NOT_FOUND', `Проект ${projectId} не найден.`);
    }
    const proj = db.projects[idx];
    if (!can(user, 'project:delete', proj)) {
      throw new ApiError('FORBIDDEN', 'Удалить проект может только владелец или администратор.');
    }

    db.projects.splice(idx, 1);
    db.rooms = db.rooms.filter((r) => r.projectId !== projectId);
    db.systems = db.systems.filter((s) => s.projectId !== projectId);
    db.calculations = db.calculations.filter((c) => c.projectId !== projectId);
    db.requirements = db.requirements.filter((r) => r.projectId !== projectId);
    db.positions = db.positions.filter((p) => p.projectId !== projectId);
    db.requests = db.requests.filter((r) => r.projectId !== projectId);
    db.threads = db.threads.filter((t) => t.projectId !== projectId);

    eventLog.record({
      actor: user,
      projectId: proj.id,
      entityKind: 'project',
      entityId: proj.id,
      action: 'project.deleted',
      summary: `Удалён проект «${proj.name}» (${proj.code || proj.city})`,
      before: { id: proj.id, name: proj.name },
      visibility: 'all',
      resolutionLevel: 'self',
    });
  });
}

export async function saveCalculation(
  input: Omit<SavedCalculation, 'id' | 'createdAt'> & { id?: string },
  actor?: UserProfile,
): Promise<SavedCalculation> {
  return runMockRequest('сохранение расчёта', () => {
    const db = getDb();
    const user = resolveUser(actor);
    const proj = findProject(input.projectId);
    if (!can(user, 'calc:write', proj)) {
      throw new ApiError('FORBIDDEN', 'Нет прав на сохранение расчёта в этот проект.');
    }

    const nowIso = new Date().toISOString();
    const isPreliminary = Boolean(
      input.preliminary || (input.inputs && hasEstimatedFields(input.inputs)),
    );
    const nextState = isPreliminary ? 'preliminary' : 'actual';

    // If updating an existing calculation, create a new revision and archive the prior snapshot (§2.4)
    if (input.id) {
      const existingIdx = db.calculations.findIndex((c) => c.id === input.id);
      if (existingIdx !== -1) {
        const prev = db.calculations[existingIdx];
        const prevProj = findProject(prev.projectId);
        if (!can(user, 'calc:write', prevProj)) {
          throw new ApiError('FORBIDDEN', 'Нет прав на изменение этого расчёта.');
        }
        const prevRev = prev.revision ?? 1;
        const archivedSnapshot = {
          revision: prevRev,
          savedAt: prev.updatedAt || prev.createdAt,
          savedBy: prev.createdBy || user.name,
          state: 'archived' as const,
          summary: prev.summary,
          airflowM3h: prev.airflowM3h,
          estimatedPressurePa: prev.estimatedPressurePa,
          thermalPowerKw: prev.thermalPowerKw,
          inputs: prev.inputs ? clone(prev.inputs) : undefined,
          tableRows: prev.tableRows ? clone(prev.tableRows) : undefined,
        };
        const nextRev = prevRev + 1;
        const updated: SavedCalculation = {
          ...prev,
          ...input,
          id: prev.id,
          createdAt: prev.createdAt,
          updatedAt: nowIso,
          createdBy: user.name,
          revision: nextRev,
          state: nextState,
          preliminary: isPreliminary,
          stale: false,
          staleReason: undefined,
          staleReasons: undefined,
          revisions: [archivedSnapshot, ...(prev.revisions ?? [])],
        };
        db.calculations[existingIdx] = updated;

        // Mark any other calculations that read from this calc as stale (no auto-recalc §2.4)
        for (const other of db.calculations) {
          if (other.id === updated.id || other.state === 'archived') continue;
          const usesThis = other.inputs?.some(
            (f) => f.source.kind === 'calc' && f.source.refId === updated.id,
          );
          if (usesThis) {
            other.stale = true;
            other.state = 'stale';
            other.staleReason = `Обновлён источник «${updated.title}» (ред. ${nextRev})`;
          }
        }

        // Propagate staleness to linked Requirements and EquipmentPositions (§2.8)
        for (const req of db.requirements) {
          const sameCalc = req.sourceCalcId === updated.id;
          const sameDraftSystem =
            !req.sourceCalcId &&
            req.projectId === updated.projectId &&
            updated.systemTag &&
            req.systemTag.toLowerCase() === updated.systemTag.toLowerCase();
          if (sameCalc || sameDraftSystem) {
            req.sourceCalcId = updated.id;
            req.state = 'stale';
            req.staleReason = `Обновлён расчёт «${updated.title}» (ред. ${nextRev}: ${updated.summary})`;
            req.updatedAt = nowIso;
            for (const pos of db.positions) {
              if (pos.requirementId === req.id) {
                pos.sourceCalcId = updated.id;
                pos.state = 'stale';
                pos.staleReason = `Изменился расчёт «${updated.title}» (ред. ${nextRev}) — требуется переподбор`;
                pos.updatedAt = nowIso;
              }
            }
          }
        }

        eventLog.record({
          actor: user,
          projectId: updated.projectId,
          entityKind: 'calculation',
          entityId: updated.id,
          action: 'calculation.revision_saved',
          summary: `Сохранена ред. ${nextRev} расчёта «${updated.title}» (${updated.summary})`,
          before: { revision: prevRev, summary: prev.summary },
          after: {
            revision: nextRev,
            state: updated.state,
            airflowM3h: updated.airflowM3h,
            estimatedPressurePa: updated.estimatedPressurePa,
            thermalPowerKw: updated.thermalPowerKw,
          },
          visibility: 'all',
          resolutionLevel: 'self',
        });

        return clone(updated);
      }
    }

    const created: SavedCalculation = {
      ...input,
      id: newId('calc'),
      createdAt: nowIso,
      updatedAt: nowIso,
      createdBy: user.name,
      revision: input.revision ?? 1,
      state: nextState,
      preliminary: isPreliminary,
      stale: false,
      staleReason: undefined,
      staleReasons: undefined,
      feeds: input.feeds ?? [],
      revisions: input.revisions ?? [],
    };
    db.calculations.unshift(created);

    // If a requirement already existed from an unsaved draft of this system, link and flag stale when values differ
    if (created.systemTag) {
      for (const req of db.requirements) {
        if (
          !req.sourceCalcId &&
          req.projectId === created.projectId &&
          req.systemTag.toLowerCase() === created.systemTag.toLowerCase()
        ) {
          req.sourceCalcId = created.id;
          const reqAirflow = req.params.find((p) => p.key === 'airflowM3h')?.value;
          const reqPressure = req.params.find((p) => p.key === 'pressurePa')?.value;
          const changed =
            (typeof reqAirflow === 'number' &&
              Math.abs(reqAirflow - created.airflowM3h) > 1) ||
            (typeof reqPressure === 'number' &&
              typeof created.estimatedPressurePa === 'number' &&
              Math.abs(reqPressure - created.estimatedPressurePa) > 1);
          if (changed) {
            req.state = 'stale';
            req.staleReason = `Сохранён расчёт «${created.title}» (ред. ${created.revision}: ${created.summary})`;
            req.updatedAt = nowIso;
            for (const pos of db.positions) {
              if (pos.requirementId === req.id) {
                pos.sourceCalcId = created.id;
                pos.state = 'stale';
                pos.staleReason = `Изменился расчёт «${created.title}» (ред. ${created.revision}) — требуется переподбор`;
                pos.updatedAt = nowIso;
              }
            }
          }
        }
      }
    }

    eventLog.record({
      actor: user,
      projectId: created.projectId,
      entityKind: 'calculation',
      entityId: created.id,
      action: 'calculation.saved',
      summary: `Сохранён расчёт «${created.title}» · ред. ${created.revision} (${created.summary})`,
      after: {
        revision: created.revision,
        state: created.state,
        airflowM3h: created.airflowM3h,
        estimatedPressurePa: created.estimatedPressurePa,
        thermalPowerKw: created.thermalPowerKw,
      },
      visibility: 'all',
      resolutionLevel: 'self',
    });

    return clone(created);
  });
}

export async function applyCalculationToSystem(
  params: {
    projectId: string;
    systemTag: string;
    calcId?: string;
    programTitle: string;
    revision: number;
    preliminary?: boolean;
    airflowM3h?: number;
    pressurePa?: number;
    heatKw?: number;
    coolKw?: number;
  },
  actor?: UserProfile,
): Promise<{ system: HvacSystem; staleCalculationIds: string[] }> {
  return runMockRequest('запись расчёта в систему проекта', () => {
    const db = getDb();
    const user = resolveUser(actor);
    const proj = findProject(params.projectId);
    if (!proj) {
      throw new ApiError('NOT_FOUND', 'Проект не найден.');
    }
    if (!can(user, 'calc:write', proj)) {
      throw new ApiError('FORBIDDEN', 'Нет прав на запись результатов в системы проекта.');
    }

    const tag = params.systemTag.trim() || 'П1';
    let sys = db.systems.find(
      (s) => s.projectId === params.projectId && s.tag.toLowerCase() === tag.toLowerCase(),
    );

    const sourceLabel = `${params.programTitle} · ред. ${params.revision}${
      params.preliminary ? ' (предв.)' : ''
    }`;
    const source = {
      kind: 'calc' as const,
      refId: params.calcId,
      revision: params.revision,
      label: sourceLabel,
    };

    if (!sys) {
      sys = {
        id: newId('sys'),
        projectId: params.projectId,
        tag,
        kind: tag.toLowerCase().startsWith('в') ? 'exhaust' : 'supply',
        rooms: [],
      };
      db.systems.push(sys);
    }

    const writtenKeys: string[] = [];
    if (typeof params.airflowM3h === 'number' && params.airflowM3h > 0) {
      sys.airflowM3h = { value: params.airflowM3h, unit: 'м³/ч', source, manualOverride: false };
      writtenKeys.push(`L = ${params.airflowM3h} м³/ч`);
    }
    if (typeof params.pressurePa === 'number' && params.pressurePa > 0) {
      sys.pressurePa = { value: params.pressurePa, unit: 'Па', source, manualOverride: false };
      writtenKeys.push(`Pсв = ${params.pressurePa} Па`);
    }
    if (typeof params.heatKw === 'number' && params.heatKw > 0) {
      sys.heatKw = { value: params.heatKw, unit: 'кВт', source, manualOverride: false };
      writtenKeys.push(`Qнагр = ${params.heatKw} кВт`);
    }
    if (typeof params.coolKw === 'number' && params.coolKw > 0) {
      sys.coolKw = { value: params.coolKw, unit: 'кВт', source, manualOverride: false };
      writtenKeys.push(`Qохл = ${params.coolKw} кВт`);
    }

    // Record feed on the saved calculation if it exists
    if (params.calcId) {
      const calc = db.calculations.find((c) => c.id === params.calcId);
      if (calc) {
        const nextFeed = {
          kind: 'system' as const,
          refId: sys.id,
          label: `система ${sys.tag} (${writtenKeys.join(', ')})`,
          key: writtenKeys.join(','),
          revision: params.revision,
        };
        calc.feeds = [
          nextFeed,
          ...(calc.feeds ?? []).filter((f) => !(f.kind === 'system' && f.refId === sys!.id)),
        ];
      }
    }

    // Mark other calculations that depend on this system as stale (skip the source calc itself)
    const staleCalculationIds: string[] = [];
    for (const c of db.calculations) {
      if (c.projectId !== params.projectId || c.id === params.calcId || c.state === 'archived') {
        continue;
      }
      const readsSystem = c.inputs?.some(
        (f) => f.source.kind === 'system' && f.source.refId === sys!.id,
      );
      if (readsSystem) {
        c.stale = true;
        c.state = 'stale';
        c.staleReason = `Обновлена система ${sys.tag} из «${sourceLabel}»`;
        staleCalculationIds.push(c.id);
      }
    }

    // §2.8: If system has a full operating point and no requirement/position yet, create a waiting Requirement automatically
    if (sys.airflowM3h?.value && sys.pressurePa?.value) {
      const hasReq = db.requirements.some(
        (r) =>
          r.projectId === params.projectId &&
          r.systemTag.toLowerCase() === sys!.tag.toLowerCase(),
      );
      if (!hasReq) {
        const nowIso = new Date().toISOString();
        const inferredCat: EquipmentCategory =
          sys.kind === 'exhaust' || sys.kind === 'smoke' ? 'fan' : 'ahu';
        const autoParams: CalcField[] = [
          { key: 'airflowM3h', value: sys.airflowM3h.value, unit: 'м³/ч', source },
          { key: 'pressurePa', value: sys.pressurePa.value, unit: 'Па', source },
        ];
        if (sys.heatKw?.value) {
          autoParams.push({ key: 'heatKw', value: sys.heatKw.value, unit: 'кВт', source });
        }
        if (sys.coolKw?.value) {
          autoParams.push({ key: 'coolKw', value: sys.coolKw.value, unit: 'кВт', source });
        }
        db.requirements.unshift({
          id: `req-equip-${Date.now()}`,
          projectId: params.projectId,
          systemTag: sys.tag,
          category: inferredCat,
          title: `${inferredCat === 'fan' ? 'Вентилятор' : 'Установка'} ${sys.tag}`,
          revision: 1,
          params: autoParams,
          limits: [],
          state: 'waiting',
          sourceCalcId: params.calcId,
          sourceCalcTitle: params.programTitle,
          sourceCalcRevision: params.revision,
          createdAt: nowIso,
          updatedAt: nowIso,
        });
      }
    }

    eventLog.record({
      actor: user,
      projectId: params.projectId,
      entityKind: 'system',
      entityId: sys.id,
      action: 'calculation.applied_to_system',
      summary: `В систему ${sys.tag} записано из «${sourceLabel}»: ${writtenKeys.join(', ')}`,
      after: { systemTag: sys.tag, writtenKeys, revision: params.revision },
      visibility: 'all',
      resolutionLevel: 'self',
    });

    return { system: clone(sys), staleCalculationIds };
  });
}

export async function archiveCalculation(
  calcId: string,
  archived = true,
  actor?: UserProfile,
): Promise<SavedCalculation> {
  return runMockRequest(archived ? 'архивирование расчёта' : 'восстановление расчёта', () => {
    const db = getDb();
    const user = resolveUser(actor);
    const calc = db.calculations.find((c) => c.id === calcId);
    if (!calc) {
      throw new ApiError('NOT_FOUND', 'Расчёт не найден.');
    }
    const proj = findProject(calc.projectId);
    if (!can(user, 'calc:write', proj)) {
      throw new ApiError('FORBIDDEN', 'Нет прав на изменение статуса расчёта.');
    }
    calc.state = archived ? 'archived' : calc.preliminary ? 'preliminary' : 'actual';
    calc.updatedAt = new Date().toISOString();

    eventLog.record({
      actor: user,
      projectId: calc.projectId,
      entityKind: 'calculation',
      entityId: calc.id,
      action: archived ? 'calculation.archived' : 'calculation.restored',
      summary: archived
        ? `Расчёт «${calc.title}» перенесён в архив`
        : `Расчёт «${calc.title}» восстановлен из архива`,
      visibility: 'all',
      resolutionLevel: 'self',
    });

    return clone(calc);
  });
}

/**
 * Detaches a calculation from the project chain (§2.2):
 * Downstream calculations that took values from this calc keep their numeric values,
 * while their field sources switch to 'manual'.
 */
export async function detachCalculationFromChain(
  calcId: string,
  actor?: UserProfile,
): Promise<{ calculation: SavedCalculation; affectedDownstreamCount: number }> {
  return runMockRequest('отвязка расчёта от цепочки', () => {
    const db = getDb();
    const user = resolveUser(actor);
    const calc = db.calculations.find((c) => c.id === calcId);
    if (!calc) {
      throw new ApiError('NOT_FOUND', 'Расчёт не найден.');
    }
    const proj = findProject(calc.projectId);
    if (!can(user, 'calc:write', proj)) {
      throw new ApiError('FORBIDDEN', 'Нет прав на изменение связей расчёта.');
    }

    let affectedDownstreamCount = 0;
    for (const other of db.calculations) {
      if (other.id === calcId || !other.inputs) continue;
      const { fields, detachedCount } = detachFieldSourcesForCalc(other.inputs, calcId);
      if (detachedCount > 0) {
        other.inputs = fields;
        affectedDownstreamCount += 1;
      }
    }

    calc.feeds = [];
    calc.updatedAt = new Date().toISOString();

    eventLog.record({
      actor: user,
      projectId: calc.projectId,
      entityKind: 'calculation',
      entityId: calc.id,
      action: 'calculation.detached',
      summary: `Расчёт «${calc.title}» отвязан от цепочки (затронуто зависимых: ${affectedDownstreamCount})`,
      visibility: 'all',
      resolutionLevel: 'self',
    });

    return { calculation: clone(calc), affectedDownstreamCount };
  });
}

export async function createRequestDraft(
  projectId?: string,
  initialItem?: Omit<SelectionRequest['items'][number], 'id'>,
  actor?: UserProfile,
): Promise<SelectionRequest> {
  return runMockRequest('создание черновика заявки', () => {
    const db = getDb();
    const user = resolveUser(actor);
    const accessibleProjects = db.projects.filter((p) => can(user, 'project:read', p));
    const targetProject =
      accessibleProjects.find((p) => p.id === projectId) ?? accessibleProjects[0];

    if (!targetProject || !can(user, 'request:write', targetProject)) {
      throw new ApiError('FORBIDDEN', 'Нет прав на создание заявки в выбранном проекте.');
    }

    const nowIso = new Date().toISOString();
    const codeNumber = String(420 + db.requests.length);
    const created: SelectionRequest = {
      id: `req-${Date.now()}`,
      code: `ЗВ-2026-0${codeNumber}`,
      title: initialItem
        ? `${targetProject.shortName || targetProject.name} — подбор ${initialItem.systemTag}`
        : `${targetProject.shortName || targetProject.name} — новый черновик`,
      projectId: targetProject.id,
      status: 'draft',
      allowPartialData: true,
      revision: 1,
      turn: 'designer',
      createdAt: nowIso,
      updatedAt: nowIso,
      engineerNote: '',
      items: initialItem
        ? [{ ...initialItem, id: `item-${Date.now()}` }]
        : [
            {
              id: `item-${Date.now()}`,
              systemTag: 'П1',
              category: 'ahu',
              airflowM3h: undefined,
              pressurePa: undefined,
              heaterType: 'Уточняется',
              execution: 'Уточняется',
              quantity: 1,
            },
          ],
    };

    db.requests.unshift(created);

    eventLog.record({
      actor: user,
      projectId: created.projectId,
      entityKind: 'request',
      entityId: created.id,
      action: 'request.draft_created',
      summary: `Создан черновик ${created.code} (${created.items.length} поз.)`,
      after: { status: created.status, itemsCount: created.items.length },
      visibility: 'all',
      resolutionLevel: 'self',
    });

    return clone(created);
  });
}

// Поля заявки, которые меняет только сервер (сотрудники, срок, результат). Клиентская копия их не задаёт.
const SERVER_MANAGED_REQUEST_FIELDS = [
  'code',
  'createdAt',
  'vezaEngineerComment',
  'slaAlerts',
  'coreStatus',
  'statusHistory',
  'settingsSnapshot',
  'assignedStaffId',
  'assignedStaffName',
  'resultVersions',
  'approvedVersion',
  'closeReason',
  'submittedAt',
  'submittedBy',
  'staleAfterResult',
] as const;

export async function updateRequest(
  updated: SelectionRequest,
  actor?: UserProfile,
): Promise<SelectionRequest> {
  return runMockRequest('обновление заявки', () => {
    const db = getDb();
    const user = resolveUser(actor);
    const idx = db.requests.findIndex((r) => r.id === updated.id);
    if (idx === -1) {
      throw new ApiError('NOT_FOUND', `Заявка ${updated.id} не найдена.`);
    }

    const prev = db.requests[idx];
    const prevProj = findProject(prev.projectId);
    if (!can(user, 'request:write', prevProj)) {
      throw new ApiError('FORBIDDEN', 'Нет прав на изменение этой заявки.');
    }
    if (updated.projectId && updated.projectId !== prev.projectId) {
      const nextProj = findProject(updated.projectId);
      if (!can(user, 'request:write', nextProj)) {
        throw new ApiError('FORBIDDEN', 'Нет прав на перенос заявки в выбранный проект.');
      }
    }

    // Статус, срок, назначение, версии результата и снимок настроек ведёт сервер. Браузер
    // присылает свою копию заявки, и она может быть устаревшей или подделанной: берём из
    // неё только то, что проектировщик правит сам (название, позиции, примечание, проект).
    const prevRaw = prev as SelectionRequest & Record<string, unknown>;
    const isDraft = (prevRaw.coreStatus ?? prev.status) === 'draft';
    const SUBMIT_TARGETS = ['draft', 'preliminary', 'exact_review', 'submitted', 'pending_confirmation'];
    const requestedStatus = isDraft && SUBMIT_TARGETS.includes(updated.status as string) ? updated.status : prev.status;
    const statusChanged = prev.status !== requestedStatus;
    const next = {
      ...updated,
      status: requestedStatus,
      updatedAt: new Date().toISOString(),
      revision: statusChanged ? (prev.revision ?? 1) + 1 : prev.revision ?? 1,
      turn: isDraft
        ? requestedStatus === 'exact_review'
          ? 'veza'
          : requestedStatus === 'preliminary'
            ? isVezaStaff(user)
              ? 'designer'
              : 'veza'
            : requestedStatus === 'draft'
              ? 'designer'
              : 'veza'
        : prev.turn,
      dueAt: prev.dueAt,
    } as SelectionRequest & Record<string, unknown>;
    for (const key of SERVER_MANAGED_REQUEST_FIELDS) {
      if (key in prevRaw) (next as Record<string, unknown>)[key] = prevRaw[key];
      else delete next[key];
    }
    if (!isDraft && updated.projectId !== prev.projectId) next.projectId = prev.projectId;

    db.requests[idx] = next;

    eventLog.record({
      actor: user,
      projectId: next.projectId,
      entityKind: 'request',
      entityId: next.id,
      action: statusChanged ? `request.status.${next.status}` : 'request.updated',
      summary: statusChanged
        ? `${next.code}: статус изменён (${prev.status} → ${next.status})`
        : `${next.code}: обновлены данные заявки (${next.items.length} поз.)`,
      before: { status: prev.status, itemsCount: prev.items.length },
      after: { status: next.status, itemsCount: next.items.length },
      visibility: 'all',
      resolutionLevel: next.status === 'draft' ? 'self' : 'engineer',
    });

    return clone(next);
  });
}

export async function deleteRequest(
  requestId: string,
  actor?: UserProfile,
): Promise<void> {
  return runMockRequest('удаление заявки', () => {
    const db = getDb();
    const user = resolveUser(actor);
    const idx = db.requests.findIndex((r) => r.id === requestId);
    if (idx === -1) {
      throw new ApiError('NOT_FOUND', `Заявка ${requestId} не найдена.`);
    }
    const existing = db.requests[idx];
    const proj = findProject(existing.projectId);
    if (!can(user, 'request:write', proj)) {
      throw new ApiError('FORBIDDEN', 'Нет прав на удаление заявки.');
    }
    const existingStatus = (existing as SelectionRequest & { coreStatus?: string }).coreStatus ?? existing.status;
    if (existingStatus !== 'draft') {
      throw new ApiError('VALIDATION', 'Удалить можно только черновик. Отправленная заявка остаётся в журнале ВЕЗА.');
    }

    db.requests.splice(idx, 1);

    eventLog.record({
      actor: user,
      projectId: existing.projectId,
      entityKind: 'request',
      entityId: existing.id,
      action: 'request.deleted',
      summary: `Удалён черновик ${existing.code}`,
      before: { code: existing.code, status: existing.status },
      visibility: 'all',
      resolutionLevel: 'self',
    });
  });
}

export async function sendMessage(
  threadId: string,
  text: string,
  attachment?: ChatAttachment,
  options?: { internal?: boolean; clientId?: string; replyToId?: string; mentions?: string[] },
  actor?: UserProfile,
): Promise<ChatThread> {
  return runMockRequest('отправка сообщения', () => {
    const db = getDb();
    const user = resolveUser(actor);
    const res = sendThroughChat(db, user, threadId, {
      text,
      attachments: attachment ? [attachment] : undefined,
      ...options,
    });
    const thread = db.threads.find((t) => t.id === res.threadId);
    return clone(chat.threadForViewer(db, thread as ChatThread, user));
  });
}

function sendThroughChat(
  db: ReturnType<typeof getDb>,
  user: UserProfile,
  threadId: string,
  input: Parameters<typeof chat.postChatMessage>[3],
): ChatPageResult & { threadId: string } {
  const res = chat.postChatMessage(db, user, threadId, input, Date.now());
  const thread = db.threads.find((t) => t.id === threadId) as ChatThread;
  const sent = res.messages[0];
  if (!res.duplicate && sent) {
    eventLog.record({
      actor: user,
      projectId: thread.projectId,
      entityKind: 'message',
      entityId: sent.id,
      action: input.internal ? 'message.internal_note' : 'message.sent',
      summary: input.internal
        ? `Внутренняя заметка ВЕЗА в «${thread.subject}»`
        : `${user.name}: сообщение в «${thread.subject}»`,
      after: { threadId: thread.id, hasAttachment: Boolean(sent.attachments?.length) },
      visibility: input.internal ? 'veza_only' : 'all',
      resolutionLevel: 'engineer',
    });
  }
  return { ...res, threadId };
}

/** Новое сообщение в тему. Тот же `clientId` — то же сообщение, без дубля. */
export async function postChatMessage(
  threadId: string,
  input: {
    text: string;
    clientId?: string;
    replyToId?: string;
    mentions?: string[];
    attachments?: ChatAttachment[];
    files?: ChatFileInput[];
    storageFiles?: chat.PostInput['storageFiles'];
  },
  actor?: UserProfile,
): Promise<ChatPageResult> {
  return runMockRequest('отправка сообщения', () => {
    const db = getDb();
    const user = resolveUser(actor);
    // Внутренние заметки — не через этот вход: клиент кабинета их не пишет.
    const { text, clientId, replyToId, mentions, attachments, files, storageFiles } = input;
    return clone(sendThroughChat(db, user, threadId, { text, clientId, replyToId, mentions, attachments, files, storageFiles }));
  });
}

export async function fetchChatMessages(
  threadId: string,
  query: {
    beforeSeq?: number;
    afterSeq?: number;
    sinceRev?: number;
    aroundSeq?: number;
    limit?: number;
  } = {},
  actor?: UserProfile,
): Promise<ChatPageResult> {
  return runMockRequest('загрузка переписки', () => {
    const db = getDb();
    return clone(chat.fetchChatPage(db, resolveUser(actor), threadId, query ?? {}, Date.now()));
  });
}

export async function editChatMessage(
  threadId: string,
  messageId: string,
  text: string,
  actor?: UserProfile,
): Promise<ChatPageResult> {
  return runMockRequest('правка сообщения', () => {
    const db = getDb();
    return clone(chat.editChatMessage(db, resolveUser(actor), threadId, messageId, text, Date.now()));
  });
}

export async function deleteChatMessage(
  threadId: string,
  messageId: string,
  actor?: UserProfile,
): Promise<ChatPageResult> {
  return runMockRequest('удаление сообщения', () => {
    const db = getDb();
    return clone(chat.deleteChatMessage(db, resolveUser(actor), threadId, messageId, Date.now()));
  });
}

export async function pinChatMessage(
  threadId: string,
  messageId: string,
  pinned: boolean,
  actor?: UserProfile,
): Promise<ChatPageResult> {
  return runMockRequest('закрепление сообщения', () => {
    const db = getDb();
    return clone(chat.pinChatMessage(db, resolveUser(actor), threadId, messageId, pinned, Date.now()));
  });
}

/** Отметить прочитанным до `upToSeq` (без него — всю тему). Отметка только растёт. */
export async function markChatRead(
  threadId: string,
  upToSeq?: number,
  actor?: UserProfile,
): Promise<ChatPageResult> {
  return runMockRequest('прочтение диалога', () => {
    const db = getDb();
    return clone(chat.markChatRead(db, resolveUser(actor), threadId, upToSeq, Date.now()));
  });
}

/** Проектировщик открывает обращение в поддержку или обсуждение в проекте. */
export async function createChatTopic(
  input: Parameters<typeof chat.createChatTopic>[2],
  actor?: UserProfile,
): Promise<ChatThread> {
  return runMockRequest('создание темы', () => {
    const db = getDb();
    return clone(chat.createChatTopic(db, resolveUser(actor), input));
  });
}

/** Список тем с последним сообщением и счётчиками: для опроса списка. */
export async function fetchChatThreads(actor?: UserProfile): Promise<ChatThread[]> {
  return runMockRequest('список переписки', () => {
    const db = getDb();
    const user = resolveUser(actor);
    const projectIds = new Set(db.projects.filter((p) => can(user, 'project:read', p)).map((p) => p.id));
    return clone(chat.listThreadsForViewer(db, user, 1).filter((t) => projectIds.has(t.projectId)));
  });
}

export async function searchChat(
  query: string,
  threadId?: string,
  actor?: UserProfile,
): Promise<ChatSearchHit[]> {
  return runMockRequest('поиск по переписке', () => {
    const db = getDb();
    return clone(chat.searchChatMessages(db, resolveUser(actor), query, threadId));
  });
}

export async function fetchChatFile(
  fileId: string,
  actor?: UserProfile,
): Promise<{ name: string; mime: string; size: number; dataBase64: string }> {
  return runMockRequest('загрузка вложения', () => {
    const db = getDb();
    return chat.getChatFile(db, resolveUser(actor), fileId);
  });
}

export async function markThreadRead(
  threadId: string,
  actor?: UserProfile,
): Promise<void> {
  return runMockRequest('прочтение диалога', () => {
    const db = getDb();
    const user = resolveUser(actor);
    const thread = db.threads.find((t) => t.id === threadId);
    if (!thread) return;
    if (!can(user, 'project:read', findProject(thread.projectId))) return;
    chat.markAllRead(db, user, thread);
  });
}

export async function markNotificationRead(
  item: CabinetNotificationItem,
  actor?: UserProfile,
): Promise<{
  readRevisions: Record<string, string>;
  counts: NotificationCounts;
}> {
  return runMockRequest('отметка уведомления прочитанным', () => {
    const db = getDb();
    const user = resolveUser(actor);
    if (!db.notificationReadByUser[user.id]) {
      db.notificationReadByUser[user.id] = {};
    }
    db.notificationReadByUser[user.id][item.baseKey] = item.revisionKey;

    const target = item.target;
    if (target.screen === 'chat') {
      const thread = db.threads.find((t) => t.id === target.ch);
      if (thread && can(user, 'project:read', findProject(thread.projectId))) {
        chat.markAllRead(db, user, thread);
      }
    }

    const bundle = buildNotificationBundle(user);
    return {
      readRevisions: bundle.readRevisions,
      counts: bundle.notificationCounts,
    };
  });
}

export async function dismissNotification(
  item: CabinetNotificationItem,
  actor?: UserProfile,
): Promise<{
  dismissedRevisions: Record<string, string>;
  counts: NotificationCounts;
}> {
  return runMockRequest('скрытие уведомления', () => {
    const db = getDb();
    const user = resolveUser(actor);
    if (!db.notificationDismissedByUser[user.id]) {
      db.notificationDismissedByUser[user.id] = {};
    }
    db.notificationDismissedByUser[user.id][item.baseKey] = item.revisionKey;
    const bundle = buildNotificationBundle(user);
    return {
      dismissedRevisions: bundle.dismissedRevisions,
      counts: bundle.notificationCounts,
    };
  });
}

export async function markAllNotificationsRead(
  actor?: UserProfile,
): Promise<{
  readRevisions: Record<string, string>;
  counts: NotificationCounts;
}> {
  return runMockRequest('прочтение всех уведомлений', () => {
    const db = getDb();
    const user = resolveUser(actor);
    const before = buildNotificationBundle(user);
    if (!db.notificationReadByUser[user.id]) {
      db.notificationReadByUser[user.id] = {};
    }
    for (const item of before.notifications) {
      db.notificationReadByUser[user.id][item.baseKey] = item.revisionKey;
    }

    const visibleProjectIds = new Set(
      db.projects.filter((p) => can(user, 'project:read', p)).map((p) => p.id),
    );
    for (const thread of db.threads) {
      if (visibleProjectIds.has(thread.projectId)) {
        chat.markAllRead(db, user, thread);
      }
    }

    eventLog.markAllRead(user, findProject);

    const after = buildNotificationBundle(user);
    return {
      readRevisions: after.readRevisions,
      counts: after.notificationCounts,
    };
  });
}

export async function listVisibleEvents(
  projectId?: string,
  actor?: UserProfile,
): Promise<AuditEvent[]> {
  return runMockRequest('лента событий', () => {
    const user = resolveUser(actor);
    return eventLog.listVisible(user, {
      projectId,
      resolveProject: findProject,
      limit: 50,
    });
  });
}

// ---------- Step 1.6: Requirements & VEZA Selection Modules ----------

export interface CreateRequirementInput {
  projectId: string;
  systemTag: string;
  category?: EquipmentCategory | string;
  title?: string;
  airflowM3h: number;
  pressurePa?: number;
  heatKw?: number;
  coolKw?: number;
  execution?: string;
  limits?: string[];
  sourceCalcId?: string;
  sourceCalcTitle?: string;
  sourceCalcRevision?: number;
  preliminary?: boolean;
}

export async function createRequirementFromCalc(
  input: CreateRequirementInput,
  actor?: UserProfile,
): Promise<Requirement> {
  return runMockRequest('создание требования к оборудованию', () => {
    const db = getDb();
    const user = resolveUser(actor);
    const proj = findProject(input.projectId);
    if (!proj) {
      throw new ApiError('NOT_FOUND', 'Проект не найден.');
    }
    if (!can(user, 'calc:write', proj)) {
      throw new ApiError('FORBIDDEN', 'Нет прав на создание требований в этом проекте.');
    }
    if (!Number.isFinite(input.airflowM3h) || input.airflowM3h <= 0) {
      throw new ApiError('VALIDATION', 'Для требования к оборудованию нужен положительный расход воздуха L.');
    }

    const nowIso = new Date().toISOString();
    const tag = input.systemTag.trim() || 'П1';
    const category = input.category
      ? normalizeRequirementCategory(String(input.category))
      : tag.toLowerCase().startsWith('в') || tag.toLowerCase().startsWith('ду')
        ? 'fan'
        : 'ahu';

    const sourceLabel = input.sourceCalcTitle
      ? `${input.sourceCalcTitle} · ред. ${input.sourceCalcRevision ?? 1}${input.preliminary ? ' (предв.)' : ''}`
      : 'введено вручную';
    const baseSource = input.sourceCalcId
      ? {
          kind: 'calc' as const,
          refId: input.sourceCalcId,
          revision: input.sourceCalcRevision ?? 1,
          label: sourceLabel,
        }
      : { kind: 'manual' as const, label: sourceLabel };

    const params: CalcField[] = [
      { key: 'airflowM3h', value: Math.round(input.airflowM3h), unit: 'м³/ч', source: baseSource },
    ];
    if (typeof input.pressurePa === 'number' && input.pressurePa > 0) {
      params.push({
        key: 'pressurePa',
        value: Math.round(input.pressurePa),
        unit: 'Па',
        source: baseSource,
      });
    }
    if (typeof input.heatKw === 'number' && input.heatKw > 0) {
      params.push({
        key: 'heatKw',
        value: Number(input.heatKw.toFixed(1)),
        unit: 'кВт',
        source: baseSource,
      });
    }
    if (typeof input.coolKw === 'number' && input.coolKw > 0) {
      params.push({
        key: 'coolKw',
        value: Number(input.coolKw.toFixed(1)),
        unit: 'кВт',
        source: baseSource,
      });
    }
    if (input.execution && input.execution !== 'Все') {
      params.push({
        key: 'execution',
        value: input.execution,
        source: { kind: 'manual', label: 'ограничение' },
      });
    }

    const limits = [...(input.limits ?? [])];
    const noiseRule = proj.settings?.rules.find((r) => r.key === 'noise_limit');
    if (noiseRule && !limits.some((l) => l.toLowerCase().includes('шум'))) {
      limits.push(`Предел шума в помещении ≤ ${noiseRule.value} дБА`);
      params.push({
        key: 'noiseLimitDbA',
        value: noiseRule.value,
        unit: 'дБА',
        source: { kind: 'project', refId: `${proj.id}:rule.noise_limit`, label: 'правило проекта' },
      });
    }

    // Reuse existing requirement for same project + systemTag + category (bumping revision)
    const existingIdx = db.requirements.findIndex(
      (r) =>
        r.projectId === input.projectId &&
        r.systemTag.toLowerCase() === tag.toLowerCase() &&
        normalizeRequirementCategory(r.category) === category,
    );

    let saved: Requirement;
    if (existingIdx !== -1) {
      const prev = db.requirements[existingIdx];
      const nextRev = (prev.revision ?? 1) + 1;
      saved = {
        ...prev,
        title:
          input.title?.trim() ||
          prev.title ||
          `${category === 'fan' ? 'Вентилятор' : category === 'valve' ? 'Клапан' : 'Установка'} ${tag}`,
        revision: nextRev,
        params,
        limits,
        state: 'waiting',
        sourceCalcId: input.sourceCalcId ?? prev.sourceCalcId,
        sourceCalcTitle: input.sourceCalcTitle ?? prev.sourceCalcTitle,
        sourceCalcRevision: input.sourceCalcRevision ?? prev.sourceCalcRevision,
        staleReason: undefined,
        updatedAt: nowIso,
      };
      db.requirements[existingIdx] = saved;

      // If a position already existed for this requirement, mark it stale until re-accepted
      if (saved.positionId) {
        const pos = db.positions.find((p) => p.id === saved.positionId);
        if (pos) {
          pos.state = 'stale';
          pos.staleReason = `Требование ${tag} обновлено до ред. ${nextRev} — подтвердите подбор`;
          pos.updatedAt = nowIso;
        }
      }
    } else {
      saved = {
        id: `req-equip-${Date.now()}`,
        projectId: input.projectId,
        systemTag: tag,
        category,
        title:
          input.title?.trim() ||
          `${category === 'fan' ? 'Вентилятор' : category === 'valve' ? 'Клапан' : category === 'heater' ? 'Завеса / АВО' : 'Установка'} ${tag}`,
        revision: 1,
        params,
        limits,
        state: 'waiting',
        sourceCalcId: input.sourceCalcId,
        sourceCalcTitle: input.sourceCalcTitle,
        sourceCalcRevision: input.sourceCalcRevision,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      db.requirements.unshift(saved);
    }

    // Record feed link on source calculation
    if (input.sourceCalcId) {
      const calc = db.calculations.find((c) => c.id === input.sourceCalcId);
      if (calc) {
        const nextFeed = {
          kind: 'requirement' as const,
          refId: saved.id,
          label: `требование ${saved.systemTag} (ред. ${saved.revision})`,
          key: saved.systemTag,
          revision: input.sourceCalcRevision ?? calc.revision ?? 1,
        };
        calc.feeds = [
          nextFeed,
          ...(calc.feeds ?? []).filter((f) => !(f.kind === 'requirement' && f.refId === saved.id)),
        ];
      }
    }

    eventLog.record({
      actor: user,
      projectId: saved.projectId,
      entityKind: 'requirement',
      entityId: saved.id,
      action: existingIdx !== -1 ? 'requirement.updated' : 'requirement.created',
      summary: `Требование ${saved.systemTag} (ред. ${saved.revision}): L = ${Math.round(input.airflowM3h)} м³/ч${input.pressurePa ? `, Pсв = ${Math.round(input.pressurePa)} Па` : ''}`,
      after: {
        systemTag: saved.systemTag,
        category: saved.category,
        revision: saved.revision,
        sourceCalcId: saved.sourceCalcId,
      },
      visibility: 'all',
      resolutionLevel: 'self',
    });

    return clone(saved);
  });
}

export async function acceptSelectionVariant(
  input: {
    requirementId: string;
    unitId: string;
    preferredExecution?: string;
  },
  actor?: UserProfile,
): Promise<{ requirement: Requirement; position: EquipmentPosition }> {
  return runMockRequest('принятие подбора ВЕЗА в позицию', () => {
    const db = getDb();
    const user = resolveUser(actor);
    const reqIdx = db.requirements.findIndex((r) => r.id === input.requirementId);
    if (reqIdx === -1) {
      throw new ApiError('NOT_FOUND', 'Требование к оборудованию не найдено.');
    }
    const req = db.requirements[reqIdx];
    const proj = findProject(req.projectId);
    if (!can(user, 'calc:write', proj)) {
      throw new ApiError('FORBIDDEN', 'Нет прав на принятие подбора в этот проект.');
    }

    const moduleResponse = runVezaSelectionModule(
      { requirement: req, preferredExecution: input.preferredExecution },
      db.catalog,
    );
    const chosenVariant =
      moduleResponse.variants.find((v) => v.unitId === input.unitId) ??
      moduleResponse.variants[0];
    if (!chosenVariant) {
      throw new ApiError('NOT_FOUND', 'Подходящий вариант в модуле подбора ВЕЗА не найден.');
    }

    const existingPosIdx = req.positionId
      ? db.positions.findIndex((p) => p.id === req.positionId)
      : db.positions.findIndex((p) => p.requirementId === req.id);

    const rawPosition = buildPositionFromSelection({
      requirement: req,
      moduleResponse,
      variant: chosenVariant,
      existingPositionId: existingPosIdx !== -1 ? db.positions[existingPosIdx].id : undefined,
    });

    // Step 1.7: run automatic validation engine and apply active policy ('full' | 'risk')
    const verificationRecord = evaluatePositionValidation(
      rawPosition,
      proj,
      db.verificationPolicy,
    );
    const nextPosition: EquipmentPosition = {
      ...rawPosition,
      verification: verificationRecord.status,
      verificationRecord,
    };

    if (existingPosIdx !== -1) {
      db.positions[existingPosIdx] = nextPosition;
    } else {
      db.positions.unshift(nextPosition);
    }

    const updatedReq: Requirement = {
      ...req,
      state: 'selected',
      positionId: nextPosition.id,
      staleReason: undefined,
      updatedAt: nextPosition.updatedAt,
    };
    db.requirements[reqIdx] = updatedReq;

    eventLog.record({
      actor: user,
      projectId: nextPosition.projectId,
      entityKind: 'position',
      entityId: nextPosition.id,
      action: existingPosIdx !== -1 ? 'position.reselected' : 'position.created',
      summary: `Позиция ${nextPosition.systemTag}: принят подбор ${nextPosition.model} (${nextPosition.moduleName} ${nextPosition.moduleVersion}, кат. ${nextPosition.catalogVersion}) по требованию ред. ${nextPosition.requirementRevision}`,
      after: {
        model: nextPosition.model,
        requirementId: nextPosition.requirementId,
        requirementRevision: nextPosition.requirementRevision,
        moduleVersion: nextPosition.moduleVersion,
        catalogVersion: nextPosition.catalogVersion,
      },
      visibility: 'all',
      resolutionLevel: 'self',
    });

    return {
      requirement: clone(updatedReq),
      position: clone(nextPosition),
    };
  });
}

export async function updatePositionAccessories(
  positionId: string,
  accessories: Accessory[],
  actor?: UserProfile,
): Promise<EquipmentPosition> {
  return runMockRequest('обновление комплектующих позиции', () => {
    const db = getDb();
    const user = resolveUser(actor);
    const idx = db.positions.findIndex((p) => p.id === positionId);
    if (idx === -1) {
      throw new ApiError('NOT_FOUND', 'Позиция оборудования не найдена.');
    }
    const pos = db.positions[idx];
    const proj = findProject(pos.projectId);
    if (!can(user, 'calc:write', proj)) {
      throw new ApiError('FORBIDDEN', 'Нет прав на изменение комплектующих позиции.');
    }
    pos.accessories = clone(accessories);
    pos.updatedAt = new Date().toISOString();
    return clone(pos);
  });
}

export async function reopenStaleRequirement(
  requirementId: string,
  actor?: UserProfile,
): Promise<Requirement> {
  return runMockRequest('обновление устаревшего требования', () => {
    const db = getDb();
    const user = resolveUser(actor);
    const idx = db.requirements.findIndex((r) => r.id === requirementId);
    if (idx === -1) {
      throw new ApiError('NOT_FOUND', 'Требование не найдено.');
    }
    const req = db.requirements[idx];
    const proj = findProject(req.projectId);
    if (!can(user, 'calc:write', proj)) {
      throw new ApiError('FORBIDDEN', 'Нет прав на обновление требования.');
    }

    const nowIso = new Date().toISOString();
    const nextRev = (req.revision ?? 1) + 1;
    let nextParams = clone(req.params);
    let nextCalcRev = req.sourceCalcRevision;

    if (req.sourceCalcId) {
      const calc = db.calculations.find((c) => c.id === req.sourceCalcId);
      if (calc) {
        nextCalcRev = calc.revision ?? 1;
        const src = {
          kind: 'calc' as const,
          refId: calc.id,
          revision: nextCalcRev,
          label: `${req.sourceCalcTitle || calc.title} · ред. ${nextCalcRev}`,
        };
        const updateOrPush = (key: string, value: number | undefined, unit: string) => {
          if (!value || value <= 0) return;
          const pIdx = nextParams.findIndex((p) => p.key === key);
          const field: CalcField = { key, value, unit, source: src };
          if (pIdx !== -1) nextParams[pIdx] = field;
          else nextParams.push(field);
        };
        updateOrPush('airflowM3h', Math.round(calc.airflowM3h), 'м³/ч');
        updateOrPush('pressurePa', calc.estimatedPressurePa ? Math.round(calc.estimatedPressurePa) : undefined, 'Па');
        updateOrPush('heatKw', calc.thermalPowerKw ? Number(calc.thermalPowerKw.toFixed(1)) : undefined, 'кВт');
      }
    }

    const updated: Requirement = {
      ...req,
      revision: nextRev,
      params: nextParams,
      sourceCalcRevision: nextCalcRev,
      state: 'waiting',
      staleReason: undefined,
      updatedAt: nowIso,
    };
    db.requirements[idx] = updated;

    eventLog.record({
      actor: user,
      projectId: updated.projectId,
      entityKind: 'requirement',
      entityId: updated.id,
      action: 'requirement.synced_from_calc',
      summary: `Требование ${updated.systemTag} синхронизировано до ред. ${nextRev} по актуальному расчёту`,
      visibility: 'all',
      resolutionLevel: 'self',
    });

    return clone(updated);
  });
}

/* ============================================================================
 * STEP 1.7 — AUTO-VALIDATION POLICY & VEZA ENGINEER VERIFICATION LOOP
 * ============================================================================ */

export async function setVerificationPolicy(
  policy: VerificationPolicy,
  actor?: UserProfile,
): Promise<{ policy: VerificationPolicy; positions: EquipmentPosition[] }> {
  return runMockRequest('обновление политики проверки подборов', () => {
    const db = getDb();
    const user = resolveUser(actor);
    db.verificationPolicy = policy;

    // Re-evaluate unreviewed positions under the newly selected policy
    for (let i = 0; i < db.positions.length; i += 1) {
      const pos = db.positions[i];
      const currentStatus = pos.verificationRecord?.status ?? pos.verification;
      if (
        pos.supplier === 'ВЕЗА' &&
        currentStatus !== 'verified' &&
        currentStatus !== 'corrected' &&
        currentStatus !== 'rejected'
      ) {
        const proj = findProject(pos.projectId);
        const rec = evaluatePositionValidation(pos, proj, policy);
        db.positions[i] = {
          ...pos,
          verification: rec.status,
          verificationRecord: rec,
        };
      }
    }

    eventLog.record({
      actor: user,
      entityKind: 'position',
      entityId: 'verification-policy',
      action: 'verification.policy_changed',
      summary: `Политика проверки подборов переключена на «${policy === 'full' ? 'Полная проверка (full)' : 'Выборочная по рискам (risk)'}»`,
      visibility: 'all',
      resolutionLevel: 'engineer',
    });

    return clone({
      policy: db.verificationPolicy,
      positions: db.positions,
    });
  });
}

export interface ReviewPositionInput {
  positionId: string;
  decision: 'in_review' | 'verified' | 'corrected' | 'rejected';
  note?: string;
  correctedModel?: string;
  correctedExecution?: string;
  rejectionHint?: string;
}

export async function reviewEquipmentPosition(
  input: ReviewPositionInput,
  actor?: UserProfile,
): Promise<EquipmentPosition> {
  return runMockRequest('проверка подбора инженером ВЕЗА', () => {
    const db = getDb();
    const user = resolveUser(actor);
    const idx = db.positions.findIndex((p) => p.id === input.positionId);
    if (idx === -1) {
      throw new ApiError('NOT_FOUND', 'Позиция оборудования не найдена.');
    }
    const prev = db.positions[idx];
    const proj = findProject(prev.projectId);
    const nowIso = new Date().toISOString();

    const baseRecord =
      prev.verificationRecord ??
      evaluatePositionValidation(prev, proj, db.verificationPolicy);

    let nextPos: EquipmentPosition = { ...prev, updatedAt: nowIso };
    let actionSummary = '';

    if (input.decision === 'in_review') {
      nextPos = {
        ...nextPos,
        verification: 'in_review',
        verificationRecord: {
          ...baseRecord,
          status: 'in_review',
          takenBy: user.name,
        },
      };
      actionSummary = `Позиция ${prev.systemTag} (${prev.model || prev.kind}) взята в проверку (${user.name})`;
    } else if (input.decision === 'verified') {
      nextPos = {
        ...nextPos,
        state: prev.state === 'preliminary' ? 'selected' : prev.state,
        verification: 'verified',
        verificationRecord: {
          ...baseRecord,
          status: 'verified',
          reviewedBy: user.name,
          reviewedAt: nowIso,
          decisionNote: input.note?.trim() || 'Подбор проверен инженером ВЕЗА без замечаний.',
        },
      };
      actionSummary = `Подбор ${prev.systemTag} (${prev.model || prev.kind}) проверен инженером ВЕЗА`;
    } else if (input.decision === 'corrected') {
      const nextModel = input.correctedModel?.trim() || prev.model;
      const nextExec = input.correctedExecution?.trim() || prev.execution;
      const changes: string[] = [];
      if (nextModel && nextModel !== prev.model) {
        changes.push(`Модель: ${prev.model || '—'} → ${nextModel}`);
      }
      if (nextExec && nextExec !== prev.execution) {
        changes.push(`Исполнение: ${prev.execution || '—'} → ${nextExec}`);
      }
      if (input.note?.trim()) {
        changes.push(input.note.trim());
      }
      if (changes.length === 0) {
        changes.push('Уточнены параметры комплектации инженером ВЕЗА');
      }

      nextPos = {
        ...nextPos,
        model: nextModel,
        execution: nextExec,
        state: 'selected',
        verification: 'corrected',
        accessories: prev.accessories.map((a) =>
          nextModel && nextModel !== prev.model && a.origin === 'manual'
            ? { ...a, checkAfterModelChange: true }
            : a,
        ),
        verificationRecord: {
          ...baseRecord,
          status: 'corrected',
          reviewedBy: user.name,
          reviewedAt: nowIso,
          decisionNote: input.note?.trim() || 'Подбор скорректирован инженером ВЕЗА.',
          correctionDiff: {
            fromModel: prev.model,
            toModel: nextModel,
            changes,
          },
        },
      };
      actionSummary = `Подбор ${prev.systemTag} исправлен инженером ВЕЗА: ${changes.join('; ')}`;
    } else {
      const reason = input.note?.trim();
      if (!reason) {
        throw new ApiError('VALIDATION', 'Укажите причину отклонения подбора.');
      }
      nextPos = {
        ...nextPos,
        verification: 'rejected',
        verificationRecord: {
          ...baseRecord,
          status: 'rejected',
          reviewedBy: user.name,
          reviewedAt: nowIso,
          decisionNote: reason,
          rejectionHint:
            input.rejectionHint?.trim() ||
            'Уточните исходные данные в расчёте или выберите альтернативный типоразмер.',
        },
      };
      actionSummary = `Подбор ${prev.systemTag} отклонён инженером ВЕЗА: ${reason}`;
    }

    db.positions[idx] = nextPos;

    // Feedback loop: post a message in the project's chat thread so designer gets immediate notification
    if (input.decision !== 'in_review') {
      const projThread =
        db.threads.find((t) => t.projectId === nextPos.projectId && !t.requestId) ??
        db.threads.find((t) => t.projectId === nextPos.projectId);
      if (projThread) {
        chat.appendThreadMessage(projThread, {
          sender: 'veza',
          authorId: user.id,
          authorName: user.name,
          authorInitials: user.initials,
          authorRole: user.roleLabel,
          timestamp: nowIso,
          text: `${actionSummary}.${nextPos.verificationRecord?.rejectionHint ? ` Рекомендация: ${nextPos.verificationRecord.rejectionHint}` : ''}`,
        });
        projThread.turn = 'designer';
      }
    }

    eventLog.record({
      actor: user,
      projectId: nextPos.projectId,
      entityKind: 'position',
      entityId: nextPos.id,
      action: `position.verification_${input.decision}`,
      summary: actionSummary,
      before: { model: prev.model, verification: prev.verification },
      after: { model: nextPos.model, verification: nextPos.verification },
      visibility: 'all',
      resolutionLevel: 'engineer',
    });

    return clone(nextPos);
  });
}

/* ============================================================================
 * STEP 1.8 & 1.9 — PARTIAL REQUEST SPLIT, MANUAL POSITION & KP GATE FROM SPEC
 * ============================================================================ */

export async function splitPartialRequestSubmission(
  params: {
    sourceRequestId: string;
    selectedItemIds: string[];
    targetStatus: 'preliminary' | 'exact_review';
  },
  actor?: UserProfile,
): Promise<{ submitted: SelectionRequest; remaining: SelectionRequest | null }> {
  return runMockRequest('частичная отправка позиций заявки', () => {
    const db = getDb();
    const user = resolveUser(actor);
    const idx = db.requests.findIndex((r) => r.id === params.sourceRequestId);
    if (idx === -1) {
      throw new ApiError('NOT_FOUND', 'Заявка не найдена.');
    }
    const source = db.requests[idx];
    const proj = findProject(source.projectId);
    if (!can(user, 'request:write', proj)) {
      throw new ApiError('FORBIDDEN', 'Нет прав на отправку заявки.');
    }
    if (source.status !== 'draft') {
      throw new ApiError('VALIDATION', 'Частичная отправка доступна только для заявки в статусе черновика.');
    }

    const selectedSet = new Set(params.selectedItemIds);
    const chosenItems = source.items.filter((i) => selectedSet.has(i.id));
    const leftoverItems = source.items.filter((i) => !selectedSet.has(i.id));

    if (chosenItems.length === 0) {
      throw new ApiError('VALIDATION', 'Выберите хотя бы одну позицию для отправки.');
    }

    const nowIso = new Date().toISOString();
    const dueAt = new Date(Date.now() + 4 * 3600 * 1000).toISOString();

    if (leftoverItems.length === 0) {
      // All items selected — submit the source request directly
      const updated: SelectionRequest = {
        ...source,
        status: params.targetStatus,
        completenessLevel: params.targetStatus === 'exact_review' ? 'final' : 'preliminary',
        allowPartialData: params.targetStatus === 'preliminary',
        turn: 'veza',
        dueAt,
        updatedAt: nowIso,
      };
      db.requests[idx] = updated;
      return { submitted: clone(updated), remaining: null };
    }

    // Create a new submitted request for the selected items and keep leftover items in draft
    const nextCodeNum = 420 + db.requests.length + 1;
    const submitted: SelectionRequest = {
      ...clone(source),
      id: `req-part-${Date.now()}`,
      code: `ЗВ-2026-0${nextCodeNum}`,
      title: `${source.title} (${chosenItems.map((i) => i.systemTag).join(', ')})`,
      status: params.targetStatus,
      completenessLevel: params.targetStatus === 'exact_review' ? 'final' : 'preliminary',
      allowPartialData: params.targetStatus === 'preliminary',
      revision: 1,
      revisions: [
        {
          revision: 1,
          savedAt: nowIso,
          savedBy: user.name,
          summary: `Частичная отправка (${chosenItems.length} из ${source.items.length} поз.)`,
          changes: chosenItems.map((i) => `Отправлена система ${i.systemTag}`),
        },
      ],
      turn: 'veza',
      dueAt,
      createdAt: nowIso,
      updatedAt: nowIso,
      items: clone(chosenItems),
      vezaEngineerComment:
        'Частичная заявка принята в работу ВЕЗА. Оставшиеся позиции сохранены в исходном черновике.',
    };

    const remaining: SelectionRequest = {
      ...source,
      items: clone(leftoverItems),
      updatedAt: nowIso,
    };

    db.requests[idx] = remaining;
    db.requests.unshift(submitted);

    eventLog.record({
      actor: user,
      projectId: submitted.projectId,
      entityKind: 'request',
      entityId: submitted.id,
      action: 'request.partial_submitted',
      summary: `Частичная отправка ${submitted.code} (${chosenItems.map((i) => i.systemTag).join(', ')}); в черновике осталось ${leftoverItems.length} поз.`,
      visibility: 'all',
      resolutionLevel: 'engineer',
    });

    return { submitted: clone(submitted), remaining: clone(remaining) };
  });
}

export async function addManualEquipmentPosition(
  input: {
    projectId: string;
    systemTag: string;
    kind: string;
    model: string;
    supplier: string;
    airflowM3h?: number;
    pressurePa?: number;
    qty?: number;
    unit?: string;
    massKg?: number;
    execution?: string;
  },
  actor?: UserProfile,
): Promise<EquipmentPosition> {
  return runMockRequest('добавление позиции оборудования вручную', () => {
    const db = getDb();
    const user = resolveUser(actor);
    const proj = findProject(input.projectId);
    if (!proj) throw new ApiError('NOT_FOUND', 'Проект не найден.');
    if (!can(user, 'calc:write', proj)) {
      throw new ApiError('FORBIDDEN', 'Нет прав на добавление позиций в этот проект.');
    }
    const tag = input.systemTag.trim();
    if (!tag) throw new ApiError('VALIDATION', 'Укажите обозначение системы (например, В3).');

    const nowIso = new Date().toISOString();
    const src = { kind: 'manual' as const, label: 'Введено вручную' };
    const params: CalcField[] = [];
    if (input.airflowM3h && input.airflowM3h > 0) {
      params.push({ key: 'airflowM3h', value: input.airflowM3h, unit: 'м³/ч', source: src });
    }
    if (input.pressurePa && input.pressurePa > 0) {
      params.push({ key: 'pressurePa', value: input.pressurePa, unit: 'Па', source: src });
    }

    const created: EquipmentPosition = {
      id: `pos-manual-${Date.now()}`,
      projectId: input.projectId,
      systemTag: tag,
      kind: input.kind.trim() || 'Оборудование ОВиК',
      model: input.model.trim() || undefined,
      execution: input.execution?.trim() || undefined,
      params,
      qty: Math.max(1, Math.round(input.qty ?? 1)),
      unit: input.unit?.trim() || 'шт.',
      massKg: input.massKg && input.massKg > 0 ? input.massKg : undefined,
      supplier: input.supplier.trim() || 'Другой поставщик',
      state: 'manual',
      operatingPoint: input.airflowM3h
        ? { airflowM3h: input.airflowM3h, pressurePa: input.pressurePa }
        : undefined,
      accessories: [],
      docs: [],
      updatedAt: nowIso,
    };

    db.positions.push(created);

    eventLog.record({
      actor: user,
      projectId: created.projectId,
      entityKind: 'position',
      entityId: created.id,
      action: 'position.manual_created',
      summary: `Добавлена ручная позиция ${created.systemTag}: ${created.kind} ${created.model || ''} (${created.supplier})`,
      visibility: 'all',
      resolutionLevel: 'self',
    });

    return clone(created);
  });
}

export async function createKpRequestFromSpec(
  projectId: string,
  actor?: UserProfile,
): Promise<SelectionRequest> {
  return runMockRequest('запрос КП по спецификации', () => {
    const db = getDb();
    const user = resolveUser(actor);
    const proj = findProject(projectId);
    if (!proj) throw new ApiError('NOT_FOUND', 'Проект не найден.');
    if (!can(user, 'request:write', proj)) {
      throw new ApiError('FORBIDDEN', 'Нет прав на формирование запроса КП.');
    }

    const unified = buildUnifiedProjectPositions(projectId, db.positions, db.requests);
    const readiness = evaluateKpReadiness(unified, db.verificationPolicy);
    if (!readiness.ready) {
      throw new ApiError(
        'VALIDATION',
        `Запрос КП заблокирован проверкой (${db.verificationPolicy === 'full' ? 'полная проверка' : 'риск-политика'}): ${readiness.blockers[0]}`,
      );
    }

    const vezaPositions = unified.filter((p) => p.supplier === 'ВЕЗА');
    const nowIso = new Date().toISOString();
    const nextCodeNum = 430 + db.requests.length + 1;

    const kpRequest: SelectionRequest = {
      id: `req-kp-${Date.now()}`,
      code: `КП-2026-0${nextCodeNum}`,
      title: `Запрос КП по спецификации — ${proj.shortName || proj.name}`,
      projectId,
      status: 'exact_review',
      completenessLevel: 'kp',
      allowPartialData: false,
      revision: 1,
      turn: 'veza',
      dueAt: new Date(Date.now() + 8 * 3600 * 1000).toISOString(),
      createdAt: nowIso,
      updatedAt: nowIso,
      engineerNote: `Сформировано из спецификации проекта (${vezaPositions.length} поз. ВЕЗА + комплектующие). Все позиции прошли проверку.`,
      vezaEngineerComment: 'Спецификация принята менеджером ВЕЗА на расчёт коммерческого предложения.',
      items: vezaPositions.map((p, idx) => ({
        id: `kp-item-${Date.now()}-${idx}`,
        systemTag: p.systemTag,
        category: p.kind.toLowerCase().includes('вентил')
          ? 'fan'
          : p.kind.toLowerCase().includes('клапан')
            ? 'valve'
            : 'ahu',
        modelHint: p.model,
        airflowM3h: p.operatingPoint?.airflowM3h,
        pressurePa: p.operatingPoint?.pressurePa,
        execution: (p.execution as SelectionRequest['items'][number]['execution']) || 'Общепромышленное',
        quantity: p.qty || 1,
        notes:
          p.accessories.filter((a) => a.needed).length > 0
            ? `Комплектующие: ${p.accessories
                .filter((a) => a.needed)
                .map((a) => `${a.name} (${a.qty} ${a.unit})`)
                .join(', ')}`
            : undefined,
      })),
    };

    db.requests.unshift(kpRequest);

    eventLog.record({
      actor: user,
      projectId,
      entityKind: 'request',
      entityId: kpRequest.id,
      action: 'request.kp_created_from_spec',
      summary: `Сформирован запрос КП ${kpRequest.code} по спецификации (${vezaPositions.length} поз. ВЕЗА)`,
      visibility: 'all',
      resolutionLevel: 'engineer',
    });

    return clone(kpRequest);
  });
}



// Приёмка и возврат опубликованной версии результата заявки проектировщиком (R08).
export async function approveResult(
  requestId: string,
  versionNumber: number,
  actor?: UserProfile,
): Promise<{ id: string; status: 'approved'; approvedVersion: number }> {
  return runMockRequest('приёмка результата заявки', () => {
    const db = getDb();
    const user = resolveUser(actor);
    const req = db.requests.find((r) => r.id === requestId) as (SelectionRequest & {
      coreStatus?: string;
      resultVersions?: ResultVersion[];
      approvedVersion?: number;
      statusHistory?: Array<{ at: number; status: string }>;
    }) | undefined;
    if (!req) throw new ApiError('NOT_FOUND', 'Заявка не найдена.');
    const proj = findProject(req.projectId);
    if (!can(user, 'request:write', proj)) throw new ApiError('FORBIDDEN', 'Нет прав на эту заявку.');
    const versions = req.resultVersions ?? [];
    const latest = versions[versions.length - 1];
    if (!latest || latest.n !== versionNumber) {
      throw new ApiError('VALIDATION', 'Принять можно только последнюю опубликованную версию результата.');
    }
    const approveCheck = canApproveVersion(latest);
    if (!approveCheck.ok) {
      throw new ApiError('VALIDATION', approveCheck.reason ?? 'Есть позиции, которые ещё ждут ответа');
    }
    const nowIso = new Date().toISOString();
    const tr = applyTransition(
      { requestId: req.id, projectId: req.projectId, status: (req.coreStatus ?? req.status) as any, updatedAt: req.updatedAt },
      { to: 'approved', actor: { id: user.id, role: 'designer' }, at: nowIso, payload: { version: versionNumber } },
    );
    if (!tr.ok) throw new ApiError('VALIDATION', tr.message);
    req.coreStatus = 'approved';
    (req as { status: string }).status = 'approved';
    req.approvedVersion = versionNumber;
    req.updatedAt = nowIso;
    if (Array.isArray(req.statusHistory)) req.statusHistory.push({ at: Date.now(), status: 'approved' });
    eventLog.record({
      actor: user,
      projectId: req.projectId,
      entityKind: 'request',
      entityId: req.id,
      action: 'result.approved',
      summary: `Принят результат «Изм. ${versionNumber}» по заявке ${req.code || req.id}`,
      visibility: 'all',
      resolutionLevel: 'self',
    });
    return { id: req.id, status: 'approved', approvedVersion: versionNumber };
  });
}

export async function returnResult(
  requestId: string,
  versionNumber: number,
  comments: Array<{ positionId?: string; text: string }>,
  actor?: UserProfile,
): Promise<{ id: string; status: 'returned'; version: number }> {
  return runMockRequest('возврат результата заявки', () => {
    const db = getDb();
    const user = resolveUser(actor);
    const req = db.requests.find((r) => r.id === requestId) as (SelectionRequest & {
      coreStatus?: string;
      resultVersions?: ResultVersion[];
      statusHistory?: Array<{ at: number; status: string }>;
    }) | undefined;
    if (!req) throw new ApiError('NOT_FOUND', 'Заявка не найдена.');
    const proj = findProject(req.projectId);
    if (!can(user, 'request:write', proj)) throw new ApiError('FORBIDDEN', 'Нет прав на эту заявку.');
    const cleanComments = Array.isArray(comments)
      ? comments.filter((c) => typeof c?.text === 'string' && c.text.trim().length > 0)
      : [];
    if (cleanComments.length === 0) {
      throw new ApiError('VALIDATION', 'Для возврата результата нужен хотя бы один комментарий.');
    }
    const versions = req.resultVersions ?? [];
    const latest = versions[versions.length - 1];
    if (!latest || latest.n !== versionNumber) {
      throw new ApiError('VALIDATION', 'Вернуть можно только последнюю опубликованную версию результата.');
    }
    const nowIso = new Date().toISOString();
    const tr = applyTransition(
      { requestId: req.id, projectId: req.projectId, status: (req.coreStatus ?? req.status) as any, updatedAt: req.updatedAt },
      { to: 'returned', actor: { id: user.id, role: 'designer' }, at: nowIso, payload: { version: versionNumber } },
    );
    if (!tr.ok) throw new ApiError('VALIDATION', tr.message);
    req.coreStatus = 'returned';
    (req as { status: string }).status = 'returned';
    req.turn = 'veza';
    req.updatedAt = nowIso;
    if (Array.isArray(req.statusHistory)) req.statusHistory.push({ at: Date.now(), status: 'returned' });

    let thread = db.threads.find((t) => t.projectId === req.projectId);
    if (!thread) {
      thread = {
        id: `thr-${req.projectId}`,
        projectId: req.projectId,
        title: req.title || 'Переписка по заявке',
        topic: 'Заявка',
        unreadCount: 0,
        updatedAt: nowIso,
        messages: [],
      } as any;
      db.threads.push(thread!);
    }
    for (const c of cleanComments) {
      thread!.messages.push({
        id: `msg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        authorId: user.id,
        authorName: user.name,
        authorRole: user.role,
        text: c.positionId ? `[Позиция ${c.positionId}] ${c.text.trim()}` : c.text.trim(),
        createdAt: nowIso,
      } as any);
    }
    thread!.updatedAt = nowIso;
    eventLog.record({
      actor: user,
      projectId: req.projectId,
      entityKind: 'request',
      entityId: req.id,
      action: 'result.returned',
      summary: `Возврат результата «Изм. ${versionNumber}» с замечаниями (${cleanComments.length})`,
      visibility: 'all',
      resolutionLevel: 'self',
    });
    return { id: req.id, status: 'returned', version: versionNumber };
  });
}