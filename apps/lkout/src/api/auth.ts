import type {
  EngineeringSection,
  InviteRecord,
  Organization,
  ReferralSource,
  UserProfile,
  UserRole,
  UserSession,
} from '../types/hvac';
import { ApiError, runMockRequest } from './client';
import { eventLog } from './events';
import { getDb } from './mockDb';
import { newId } from './ids';
import { getRuntime, pickActor } from './runtime';
import { can, isVezaStaff } from './permissions';

function clone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

import { ROLE_TITLES } from './roles';
export { ROLE_TITLES };

const DESIGNER_ROLES: ReadonlySet<UserRole> = new Set([
  'designer_owner',
  'designer_member',
  'designer_viewer',
]);

function resolveActor(actor?: UserProfile): UserProfile {
  const db = getDb();
  const given = pickActor(actor);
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


// ---------- одноразовые коды: срок и число попыток ----------

const CODE_TTL_MS = 10 * 60 * 1000;
const CODE_MAX_ATTEMPTS = 5;

function storedCode(code: string): string {
  const h = getRuntime().hashCode;
  return h ? h(code) : code.trim();
}

function startCode(key: string): void {
  const db = getDb();
  db.codeMeta ??= {};
  db.codeMeta[key] = { expiresAt: new Date(Date.now() + CODE_TTL_MS).toISOString(), attempts: 0 };
}

function dropCode(key: string): void {
  const db = getDb();
  if (db.codeMeta) delete db.codeMeta[key];
}

/** Проверяет код: срок 10 минут, не больше 5 неверных попыток на один выданный код. */
function checkCode(key: string, expected: string | undefined, given: string, wrongMessage: string): void {
  const db = getDb();
  const meta = db.codeMeta?.[key];
  if (!expected || !meta) {
    throw new ApiError('VALIDATION', wrongMessage);
  }
  if (Date.parse(meta.expiresAt) < Date.now()) {
    throw new ApiError('VALIDATION', 'Срок действия кода истёк. Запросите новый код.');
  }
  if (meta.attempts >= CODE_MAX_ATTEMPTS) {
    throw new ApiError('VALIDATION', 'Слишком много неверных попыток. Запросите новый код.');
  }
  if (storedCode(given) !== expected) {
    meta.attempts += 1;
    throw new ApiError('VALIDATION', wrongMessage);
  }
}

/** Сессия, с которой пришёл запрос. */
function currentSessionIdFor(user: UserProfile): string | undefined {
  const fromRuntime = getRuntime().currentSessionId?.();
  if (fromRuntime) return fromRuntime;
  return getDb().sessions.find((x) => x.userId === user.id && x.current)?.id;
}

function assertPasswordPolicy(password: string, label: string): void {
  if (password.length < 8) {
    throw new ApiError('VALIDATION', `${label} должен содержать минимум 8 символов.`);
  }
  if (password.length > 200) {
    throw new ApiError('VALIDATION', `${label} не должен быть длиннее 200 символов.`);
  }
}

function makeInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'ПЗ';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

function computeEffectiveInviteStatus(invite: InviteRecord, now = new Date()): InviteRecord['status'] {
  if (invite.status === 'used' || invite.status === 'revoked') {
    return invite.status;
  }
  const expMs = Date.parse(invite.expiresAt);
  if (!Number.isNaN(expMs) && expMs < now.getTime()) {
    return 'expired';
  }
  return 'active';
}

function formatRoleLabel(role: UserRole, orgName: string, section?: EngineeringSection): string {
  const shortOrg = orgName
    .replace(/^ООО\s+«|»$|^АО\s+«/g, '')
    .replace(/-Инжиниринг$/i, '');
  switch (role) {
    case 'designer_owner':
      return `ГИП ${section || 'ОВиК'} (владелец) · ${shortOrg}`;
    case 'designer_member':
      return `Инженер ${section || 'ОВиК'} (участник) · ${shortOrg}`;
    case 'designer_viewer':
      return `Инженер ${section || 'ОВиК'} (чтение) · ${shortOrg}`;
    case 'veza_engineer':
      return `Инженер ${section || 'ОВиК'} · ВЕЗА`;
    case 'veza_manager':
      return 'Менеджер проектов · ВЕЗА';
    case 'veza_head':
      return 'Руководитель инжиниринга · ВЕЗА';
    case 'admin':
      return 'Администратор · ВЕЗА';
  }
}

export interface CreateInviteInput {
  email: string;
  recipientName?: string;
  role: UserRole;
  orgId: string;
  newOrgName?: string;
  newOrgCity?: string;
  section?: EngineeringSection;
  expiresInDays?: number;
}

export async function listOrganizations(actor?: UserProfile): Promise<Organization[]> {
  return runMockRequest('список организаций', () => {
    const db = getDb();
    const user = resolveActor(actor);
    if (isVezaStaff(user)) {
      return clone(db.organizations);
    }
    return clone(db.organizations.filter((o) => o.id === user.orgId));
  });
}

export async function listInvites(actor?: UserProfile): Promise<InviteRecord[]> {
  return runMockRequest('список приглашений', () => {
    const db = getDb();
    const user = resolveActor(actor);
    if (!can(user, 'invite:read')) {
      throw new ApiError('FORBIDDEN', 'У вашей роли нет доступа к управлению приглашениями.');
    }

    const now = new Date();
    const list = db.invites
      .map((inv) => ({ ...inv, status: computeEffectiveInviteStatus(inv, now) }))
      .filter((inv) => (isVezaStaff(user) ? true : inv.orgId === user.orgId));

    return clone(list);
  });
}

export async function createInvite(
  input: CreateInviteInput,
  actor?: UserProfile,
): Promise<InviteRecord> {
  return runMockRequest('создание личной ссылки-приглашения', () => {
    const db = getDb();
    const user = resolveActor(actor);

    const email = input.email.trim().toLowerCase();
    if (!email || !email.includes('@')) {
      throw new ApiError('VALIDATION', 'Укажите корректный адрес электронной почты.');
    }

    const isPartnerInvite = !isVezaStaff(user) ? false : input.orgId !== user.orgId || !DESIGNER_ROLES.has(input.role);
    if (!can(user, 'invite:create_colleague')) {
      throw new ApiError('FORBIDDEN', 'Ваша роль не позволяет приглашать пользователей.');
    }

    // Designer owner can only invite colleagues into their own org with designer roles
    if (!isVezaStaff(user)) {
      if (input.orgId !== user.orgId) {
        throw new ApiError(
          'FORBIDDEN',
          'Владелец проекта может приглашать коллег только в свою организацию.',
        );
      }
      if (!DESIGNER_ROLES.has(input.role)) {
        throw new ApiError(
          'FORBIDDEN',
          'Нельзя выдавать внутренние роли ВЕЗА из проектной организации.',
        );
      }
    } else if (isPartnerInvite && !can(user, 'invite:create_partner')) {
      throw new ApiError(
        'FORBIDDEN',
        'Приглашать партнёрские бюро может менеджер ВЕЗА, руководитель или администратор.',
      );
    }

    // Resolve or create organization
    let org = db.organizations.find((o) => o.id === input.orgId);
    if (!org && input.newOrgName?.trim()) {
      if (!can(user, 'org:manage')) {
        throw new ApiError('FORBIDDEN', 'Нет прав на создание новой организации.');
      }
      org = {
        id: newId('org'),
        name: input.newOrgName.trim(),
        city: input.newOrgCity?.trim() || 'Москва',
        isVeza: false,
        assignedManagerId: user.role === 'veza_manager' ? user.id : 'u-veza-manager',
        assignedManagerName:
          user.role === 'veza_manager' ? user.name : 'Менеджер ВЕЗА',
      };
      db.organizations.push(org);
    }

    if (!org) {
      throw new ApiError('NOT_FOUND', 'Выбранная организация не найдена.');
    }

    const now = new Date();
    const days = Math.max(1, Math.min(30, input.expiresInDays ?? 14));
    const expiresAt = new Date(now.getTime() + days * 24 * 60 * 60 * 1000).toISOString();
    const token = `veza-${getRuntime().makeToken()}`;

    const record: InviteRecord = {
      id: newId('inv'),
      token,
      email,
      recipientName: input.recipientName?.trim() || undefined,
      role: input.role,
      orgId: org.id,
      orgName: org.name,
      section: input.section ?? 'ОВиК',
      invitedById: user.id,
      invitedByName: user.name,
      assignedManagerName: org.assignedManagerName,
      createdAt: now.toISOString(),
      expiresAt,
      status: 'active',
    };

    db.invites.unshift(record);

    eventLog.record({
      actor: user,
      entityKind: 'auth',
      entityId: record.id,
      action: 'invite.created',
      summary: `Выдана личная ссылка для ${record.recipientName || record.email} (${ROLE_TITLES[record.role]}, ${record.orgName})`,
      after: {
        email: record.email,
        role: record.role,
        orgId: record.orgId,
        expiresAt: record.expiresAt,
      },
      visibility: isVezaStaff(user) ? 'veza_only' : 'all',
      resolutionLevel: 'self',
    });

    return clone(record);
  });
}

export async function revokeInvite(inviteId: string, actor?: UserProfile): Promise<InviteRecord> {
  return runMockRequest('отзыв приглашения', () => {
    const db = getDb();
    const user = resolveActor(actor);
    if (!can(user, 'invite:create_colleague')) {
      throw new ApiError('FORBIDDEN', 'Нет прав на отзыв приглашения.');
    }
    const inv = db.invites.find((i) => i.id === inviteId);
    if (!inv) {
      throw new ApiError('NOT_FOUND', 'Приглашение не найдено.');
    }
    if (!isVezaStaff(user) && inv.orgId !== user.orgId) {
      throw new ApiError('FORBIDDEN', 'Нельзя отзывать приглашения другой организации.');
    }

    inv.status = 'revoked';
    inv.revokedAt = new Date().toISOString();
    return clone(inv);
  });
}

export async function reissueInvite(inviteId: string, actor?: UserProfile): Promise<InviteRecord> {
  const db = getDb();
  const inv = db.invites.find((i) => i.id === inviteId);
  if (!inv) {
    throw new ApiError('NOT_FOUND', 'Приглашение не найдено.');
  }
  return createInvite(
    {
      email: inv.email,
      recipientName: inv.recipientName,
      role: inv.role,
      orgId: inv.orgId,
      section: inv.section,
      expiresInDays: 14,
    },
    actor,
  );
}

export interface InviteValidationResult {
  status: InviteRecord['status'] | 'not_found';
  invite?: InviteRecord;
  message: string;
}

export async function validateInviteToken(token: string): Promise<InviteValidationResult> {
  return runMockRequest('проверка личной ссылки', () => {
    const db = getDb();
    const clean = token.trim();
    const inv = db.invites.find((i) => i.token === clean);
    if (!inv) {
      return {
        status: 'not_found',
        message: 'Ссылка не найдена или содержит ошибку. Проверьте адрес или запросите новую у менеджера ВЕЗА.',
      };
    }

    const effective = computeEffectiveInviteStatus(inv);
    inv.status = effective;

    if (effective === 'expired') {
      return {
        status: 'expired',
        invite: clone(inv),
        message: 'Срок действия личной ссылки (14 дней) истёк. Запросите новую ссылку у менеджера ВЕЗА.',
      };
    }
    if (effective === 'used') {
      return {
        status: 'used',
        invite: clone(inv),
        message: 'Эта одноразовая ссылка уже использована. Войдите в кабинет по почте и паролю или запросите новую ссылку.',
      };
    }
    if (effective === 'revoked') {
      return {
        status: 'revoked',
        invite: clone(inv),
        message: 'Приглашение было отозвано. Обратитесь к менеджеру ВЕЗА для выдачи новой ссылки.',
      };
    }

    return {
      status: 'active',
      invite: clone(inv),
      message: 'Личная ссылка действительна.',
    };
  });
}

export async function requestNewInviteLink(
  token: string,
  requesterEmail?: string,
): Promise<{ ok: true; managerName: string; requestedAt: string }> {
  return runMockRequest('запрос новой ссылки', () => {
    const db = getDb();
    const inv = db.invites.find((i) => i.token === token.trim());
    const nowIso = new Date().toISOString();
    const managerName = inv?.assignedManagerName || 'Менеджер ВЕЗА';
    const email = requesterEmail?.trim() || inv?.email || 'не указан';

    if (inv) {
      inv.reissueRequestedAt = nowIso;
    }

    const systemActor = db.users.find((u) => u.role === 'veza_manager') ?? db.users[0];
    eventLog.record({
      actor: systemActor,
      entityKind: 'auth',
      entityId: inv?.id ?? newId('reissue'),
      action: 'invite.reissue_requested',
      summary: `Запрошена новая личная ссылка для ${email} (менеджер: ${managerName})`,
      after: { token, email, requestedAt: nowIso },
      visibility: 'veza_only',
      resolutionLevel: 'self',
    });

    return { ok: true, managerName, requestedAt: nowIso };
  });
}

export async function sendInviteVerificationCode(
  token: string,
): Promise<{ email: string; demoCode: string; expiresInSec: number }> {
  return runMockRequest('отправка кода подтверждения на почту', () => {
    const db = getDb();
    const inv = db.invites.find((i) => i.token === token.trim());
    if (!inv || computeEffectiveInviteStatus(inv) !== 'active') {
      throw new ApiError('VALIDATION', 'Личная ссылка неактивна.');
    }
    const code = getRuntime().makeCode('email');
    db.emailCodesByToken[inv.token] = storedCode(code);
    startCode(`email:${inv.token}`);
    getRuntime().sendMail?.({
      to: inv.email,
      subject: 'Код подтверждения кабинета ВЕЗА',
      text: `Код подтверждения: ${code}. Действует 10 минут.`,
    });
    return { email: inv.email, demoCode: code, expiresInSec: 600 };
  });
}

export async function verifyInviteEmailCode(
  token: string,
  code: string,
): Promise<{ verified: true }> {
  return runMockRequest('проверка кода подтверждения', () => {
    const db = getDb();
    const cleanToken = token.trim();
    checkCode(
      `email:${cleanToken}`,
      db.emailCodesByToken[cleanToken],
      code,
      'Неверный код подтверждения. Проверьте письмо или запросите код повторно.',
    );
    return { verified: true };
  });
}

export interface CompleteInviteRegistrationInput {
  token: string;
  verificationCode: string;
  fullName: string;
  password: string;
  section: EngineeringSection;
  referralSource: ReferralSource;
  consentAccepted: boolean;
  deviceLabel?: string;
}

export async function completeInviteRegistration(
  input: CompleteInviteRegistrationInput,
): Promise<UserProfile> {
  return runMockRequest('завершение регистрации по ссылке', () => {
    const db = getDb();
    const inv = db.invites.find((i) => i.token === input.token.trim());
    if (!inv || computeEffectiveInviteStatus(inv) !== 'active') {
      throw new ApiError('VALIDATION', 'Ссылка истекла или уже использована.');
    }
    checkCode(
      `email:${inv.token}`,
      db.emailCodesByToken[inv.token],
      input.verificationCode,
      'Почта не подтверждена. Введите код из письма.',
    );
    if (input.fullName.trim().length < 3) {
      throw new ApiError('VALIDATION', 'Укажите имя и фамилию (минимум 3 символа).');
    }
    assertPasswordPolicy(input.password, 'Пароль');
    if (!input.consentAccepted) {
      throw new ApiError('VALIDATION', 'Необходимо согласие на обработку персональных данных.');
    }

    const nowIso = new Date().toISOString();
    const emailLower = inv.email.toLowerCase();

    // Update existing user with same email or create new profile
    let user = db.users.find((u) => u.email.toLowerCase() === emailLower);
    if (!user) {
      user = {
        id: newId('u'),
        name: input.fullName.trim(),
        initials: makeInitials(input.fullName),
        email: emailLower,
        role: inv.role,
        roleLabel: formatRoleLabel(inv.role, inv.orgName, input.section),
        orgId: inv.orgId,
        orgName: inv.orgName,
        section: input.section,
        assignedManagerName: inv.assignedManagerName,
        referralSource: input.referralSource,
        emailVerified: true,
        consentAcceptedAt: nowIso,
        accessGrantedAt: nowIso,
      };
      db.users.push(user);
    } else {
      user.name = input.fullName.trim();
      user.initials = makeInitials(input.fullName);
      user.section = input.section;
      user.referralSource = input.referralSource;
      user.emailVerified = true;
      user.consentAcceptedAt = nowIso;
      user.accessGrantedAt = nowIso;
    }

    db.passwordsByEmail[emailLower] = getRuntime().hashPassword(input.password);
    inv.status = 'used';
    inv.usedAt = nowIso;
    inv.usedByUserId = user.id;
    delete db.emailCodesByToken[inv.token];
    dropCode(`email:${inv.token}`);

    // Activate session for new user
    for (const s of db.sessions) {
      if (s.userId === user.id) s.current = false;
    }
    db.sessions.unshift({
      id: newId('sess'),
      userId: user.id,
      deviceLabel: input.deviceLabel || 'Браузер · Текущее устройство',
      location: db.organizations.find((o) => o.id === user.orgId)?.city || 'Россия',
      createdAt: nowIso,
      lastActiveAt: nowIso,
      current: true,
    });

    db.currentUserId = user.id;

    // Emit required Step 1.1 pilot & 1C event: «доступ получен»
    eventLog.record({
      actor: user,
      entityKind: 'auth',
      entityId: user.id,
      action: 'access.granted',
      summary: `Доступ получен: ${user.name} (${user.orgName}, ${ROLE_TITLES[user.role]}, источник: ${input.referralSource})`,
      after: {
        userId: user.id,
        role: user.role,
        orgId: user.orgId,
        orgName: user.orgName,
        section: user.section,
        referralSource: input.referralSource,
        invitedById: inv.invitedById,
        inviteId: inv.id,
        consentAcceptedAt: nowIso,
      },
      visibility: 'all',
      resolutionLevel: 'self',
    });

    return clone(user);
  });
}

export async function signInWithPassword(
  email: string,
  password: string,
  deviceLabel?: string,
): Promise<UserProfile> {
  return runMockRequest('вход в личный кабинет', () => {
    const db = getDb();
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !password) {
      throw new ApiError('VALIDATION', 'Введите электронную почту и пароль.');
    }

    const user = db.users.find((u) => u.email.toLowerCase() === cleanEmail);
    const savedPass = db.passwordsByEmail[cleanEmail];
    if (!user || !getRuntime().verifyPassword(savedPass, password)) {
      throw new ApiError('FORBIDDEN', 'Неверная электронная почта или пароль.');
    }
    if ((user as { accessStatus?: string }).accessStatus === 'rejected') {
      throw new ApiError('FORBIDDEN', 'Доступ в кабинет отклонён. Обратитесь к представителю ВЕЗА.');
    }

    const nowIso = new Date().toISOString();
    for (const s of db.sessions) {
      if (s.userId === user.id) s.current = false;
    }
    db.sessions.unshift({
      id: newId('sess'),
      userId: user.id,
      deviceLabel: deviceLabel || 'Браузер · Текущее устройство',
      location: db.organizations.find((o) => o.id === user.orgId)?.city || 'Россия',
      createdAt: nowIso,
      lastActiveAt: nowIso,
      current: true,
    });
    db.currentUserId = user.id;

    return clone(user);
  });
}

export async function signOut(): Promise<void> {
  return runMockRequest('выход из учётной записи', () => {
    const db = getDb();
    if (db.currentUserId) {
      const user = db.users.find((u) => u.id === db.currentUserId);
      const thisSession = user ? currentSessionIdFor(user) : undefined;
      db.sessions = db.sessions.filter((s) => !(s.userId === db.currentUserId && s.id === thisSession));
      if (user) {
        eventLog.record({
          actor: user,
          entityKind: 'auth',
          entityId: user.id,
          action: 'auth.signed_out',
          summary: `${user.name}: выход из текущей сессии`,
          visibility: 'author_only',
          resolutionLevel: 'self',
        });
      }
    }
    db.currentUserId = null;
  });
}

export async function requestPasswordReset(
  email: string,
): Promise<{ email: string; demoCode: string }> {
  return runMockRequest('запрос восстановления пароля', () => {
    const db = getDb();
    const cleanEmail = email.trim().toLowerCase();
    const user = db.users.find((u) => u.email.toLowerCase() === cleanEmail);
    if (!user) {
      // Ответ одинаковый для любой почты: по нему нельзя узнать, кто зарегистрирован.
      return { email: cleanEmail, demoCode: '' };
    }
    const code = getRuntime().makeCode('reset');
    db.resetCodesByEmail[cleanEmail] = storedCode(code);
    startCode(`reset:${cleanEmail}`);
    getRuntime().sendMail?.({
      to: cleanEmail,
      subject: 'Восстановление пароля кабинета ВЕЗА',
      text: `Код восстановления: ${code}. Действует 10 минут.`,
    });
    return { email: cleanEmail, demoCode: code };
  });
}

export async function confirmPasswordReset(
  email: string,
  code: string,
  newPassword: string,
): Promise<{ ok: true }> {
  return runMockRequest('сброс пароля', () => {
    const db = getDb();
    const cleanEmail = email.trim().toLowerCase();
    checkCode(`reset:${cleanEmail}`, db.resetCodesByEmail[cleanEmail], code, 'Неверный код восстановления.');
    assertPasswordPolicy(newPassword, 'Новый пароль');
    db.passwordsByEmail[cleanEmail] = getRuntime().hashPassword(newPassword);
    delete db.resetCodesByEmail[cleanEmail];
    dropCode(`reset:${cleanEmail}`);
    // Старые входы после смены пароля недействительны
    const resetUser = db.users.find((u) => u.email.toLowerCase() === cleanEmail);
    if (resetUser) db.sessions = db.sessions.filter((s) => s.userId !== resetUser.id);
    return { ok: true };
  });
}

export async function changePassword(
  currentPassword: string,
  newPassword: string,
  actor?: UserProfile,
): Promise<{ ok: true }> {
  return runMockRequest('смена пароля', () => {
    const db = getDb();
    const user = resolveActor(actor);
    const key = user.email.toLowerCase();
    if (!getRuntime().verifyPassword(db.passwordsByEmail[key], currentPassword)) {
      throw new ApiError('FORBIDDEN', 'Текущий пароль указан неверно.');
    }
    assertPasswordPolicy(newPassword, 'Новый пароль');
    db.passwordsByEmail[key] = getRuntime().hashPassword(newPassword);
    // Смена пароля завершает входы на других устройствах
    const keepSession = currentSessionIdFor(user);
    db.sessions = db.sessions.filter((s) => s.userId !== user.id || s.id === keepSession);

    eventLog.record({
      actor: user,
      entityKind: 'auth',
      entityId: user.id,
      action: 'auth.password_changed',
      summary: `${user.name}: пароль успешно изменён`,
      visibility: 'author_only',
      resolutionLevel: 'self',
    });

    return { ok: true };
  });
}

export async function updateMyProfile(
  patch: { name?: string; section?: EngineeringSection },
  actor?: UserProfile,
): Promise<UserProfile> {
  return runMockRequest('обновление профиля', () => {
    const db = getDb();
    const user = resolveActor(actor);
    const stored = db.users.find((u) => u.id === user.id);
    if (!stored) {
      throw new ApiError('NOT_FOUND', 'Профиль не найден.');
    }
    if (patch.name && patch.name.trim().length >= 2) {
      stored.name = patch.name.trim();
      stored.initials = makeInitials(stored.name);
    }
    if (patch.section) {
      stored.section = patch.section;
      stored.roleLabel = formatRoleLabel(stored.role, stored.orgName, patch.section);
    }
    return clone(stored);
  });
}

export async function listMySessions(actor?: UserProfile): Promise<UserSession[]> {
  return runMockRequest('список активных сессий', () => {
    const db = getDb();
    const user = resolveActor(actor);
    const thisSession = getRuntime().currentSessionId?.() ?? null;
    return clone(
      db.sessions
        .filter((s) => s.userId === user.id)
        .map((s) => (thisSession ? { ...s, current: s.id === thisSession } : s)),
    );
  });
}

export async function registerOtherDeviceSession(
  deviceLabel: string,
  location: string,
  actor?: UserProfile,
): Promise<UserSession[]> {
  return runMockRequest('вход с другого устройства', () => {
    const db = getDb();
    const user = resolveActor(actor);
    const nowIso = new Date().toISOString();
    const added: UserSession = {
      id: newId('sess-ext'),
      userId: user.id,
      deviceLabel: deviceLabel.trim() || 'Ноутбук · Внешнее устройство',
      location: location.trim() || 'Москва',
      createdAt: nowIso,
      lastActiveAt: nowIso,
      current: false,
    };
    db.sessions.unshift(added);

    eventLog.record({
      actor: user,
      entityKind: 'auth',
      entityId: added.id,
      action: 'auth.session_added',
      summary: `${user.name}: зафиксирован вход с другого устройства (${added.deviceLabel})`,
      visibility: 'author_only',
      resolutionLevel: 'self',
    });

    return clone(db.sessions.filter((s) => s.userId === user.id));
  });
}

export async function revokeOtherSessions(actor?: UserProfile): Promise<UserSession[]> {
  return runMockRequest('завершение других сессий', () => {
    const db = getDb();
    const user = resolveActor(actor);
    const keepSession = currentSessionIdFor(user);
    db.sessions = db.sessions.filter((s) => s.userId !== user.id || s.id === keepSession);
    return clone(
      db.sessions
        .filter((s) => s.userId === user.id)
        .map((s) => ({ ...s, current: s.id === keepSession })),
    );
  });
}
