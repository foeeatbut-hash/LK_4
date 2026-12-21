import type { DomainEvent, EventType, ResolutionLevel } from '../events';
import type { Role } from '../roles';

// Статусы проверки позиции (integration.md, раздел 3; decisions.md, Р2).
export const POSITION_STATUSES = [
  'auto_ok',
  'auto_warn',
  'queued',
  'in_review',
  'verified',
  'corrected',
  'rejected',
  'stale',
] as const;
export type PositionStatus = (typeof POSITION_STATUSES)[number];

export const POSITION_LABELS: Record<PositionStatus, string> = {
  auto_ok: 'предварительный · автопроверка пройдена',
  auto_warn: 'предварительный · есть замечания',
  queued: 'на проверке у инженера',
  in_review: 'проверяется инженером',
  verified: 'проверен инженером',
  corrected: 'исправлен инженером',
  rejected: 'отклонён',
  stale: 'требует повторной проверки',
};

// Позиция считается «предварительной» везде (экран, бланк, ХОВС), пока
// инженер не вынес решение.
export function isPreliminary(status: PositionStatus): boolean {
  return status !== 'verified' && status !== 'corrected';
}

interface Rule {
  roles: readonly Role[];
  event: EventType;
}

const AUTO: Rule = { roles: ['system'], event: 'position.auto_checked' };
const ENGINEER: readonly Role[] = ['engineer', 'coordinator'];

const T: Record<PositionStatus, Partial<Record<PositionStatus, Rule>>> = {
  auto_ok: { queued: { roles: ['system'], event: 'position.queued' } },
  auto_warn: { queued: { roles: ['system'], event: 'position.queued' } },
  queued: { in_review: { roles: ENGINEER, event: 'position.in_review' } },
  in_review: {
    verified: { roles: ENGINEER, event: 'position.verified' },
    corrected: { roles: ENGINEER, event: 'position.corrected' },
    rejected: { roles: ENGINEER, event: 'position.rejected' },
    // Инженер вернул позицию в очередь (не его раздел, конец смены).
    queued: { roles: ENGINEER, event: 'position.queued' },
  },
  verified: {},
  corrected: {},
  rejected: {},
  // После пересчёта — снова автопроверка.
  stale: { auto_ok: AUTO, auto_warn: AUTO },
};
// В `stale` можно попасть из любого состояния, кроме неё самой, —
// это не обычный переход, а следствие смены входных данных (markStaleIfChanged).

export function canPositionTransition(from: PositionStatus, to: PositionStatus, role: Role): boolean {
  if (to === 'stale') return from !== 'stale' && role === 'system';
  return T[from]?.[to]?.roles.includes(role) ?? false;
}

// Статус привязан к версии результата и к хэшу требования, по которому
// он получен. Решение инженера про «старую» версию к новой не относится.
export interface PositionState {
  positionId: string;
  projectId: string;
  status: PositionStatus;
  /** Версия результата подбора, к которой относится статус. */
  resultVersion: string;
  /** Хэш входных требований, по которым получен результат. */
  requirementHash: string;
  /** Для `corrected`: что изменено. */
  diff?: string;
  /** Для `corrected` и `rejected`. */
  reason?: string;
  /** Для `rejected`: что делать проектировщику. */
  action?: string;
  updatedAt: string;
}

export type PositionErrorCode =
  | 'not_allowed'
  | 'role_forbidden'
  | 'diff_required'
  | 'reason_required'
  | 'action_required'
  | 'version_mismatch'
  | 'hash_required';

export type PositionResult =
  | { ok: true; state: PositionState; event: DomainEvent }
  | { ok: false; code: PositionErrorCode; message: string };

export interface PositionTransitionInput {
  to: Exclude<PositionStatus, 'stale'>;
  actor: { id: string; role: Role };
  at: string;
  /** Версия, которую смотрел инженер: если уже другая — решение не принимаем. */
  resultVersion?: string;
  /** Для перехода из `stale` в `auto_*`: новые версия и хэш после пересчёта. */
  recalculated?: { resultVersion: string; requirementHash: string };
  diff?: string;
  reason?: string;
  action?: string;
  resolutionLevel?: ResolutionLevel;
}

const filled = (s: string | undefined): s is string => typeof s === 'string' && s.trim().length > 0;

export function applyPositionTransition(state: PositionState, input: PositionTransitionInput): PositionResult {
  const { to, actor, at } = input;
  const rule = T[state.status]?.[to];
  if (!rule) {
    return { ok: false, code: 'not_allowed', message: `Переход ${state.status} → ${to} не разрешён` };
  }
  if (!rule.roles.includes(actor.role)) {
    return { ok: false, code: 'role_forbidden', message: `Роль ${actor.role} не может перевести ${state.status} → ${to}` };
  }
  // Решение инженера относится к версии, которую он видел. Если за это время
  // требование изменилось, позиция уже `stale` и сюда не дойдёт; эта проверка
  // ловит гонку, когда пересчёт дал новую версию, а инженер смотрел старую.
  if (input.resultVersion !== undefined && input.resultVersion !== state.resultVersion) {
    return { ok: false, code: 'version_mismatch', message: 'Решение относится к устаревшей версии результата' };
  }

  let next: PositionState = { ...state, status: to, updatedAt: at };
  delete next.diff;
  delete next.reason;
  delete next.action;

  if (state.status === 'stale') {
    const r = input.recalculated;
    if (!r || !filled(r.requirementHash) || !filled(r.resultVersion)) {
      return { ok: false, code: 'hash_required', message: 'После пересчёта нужны новая версия и хэш требования' };
    }
    next = { ...next, resultVersion: r.resultVersion, requirementHash: r.requirementHash };
  }
  if (to === 'corrected') {
    if (!filled(input.diff)) return { ok: false, code: 'diff_required', message: 'Для «исправлен» нужна разница' };
    if (!filled(input.reason)) return { ok: false, code: 'reason_required', message: 'Для «исправлен» нужна причина' };
    next.diff = input.diff.trim();
    next.reason = input.reason.trim();
  }
  if (to === 'rejected') {
    if (!filled(input.reason)) return { ok: false, code: 'reason_required', message: 'Для «отклонён» нужна причина' };
    if (!filled(input.action)) return { ok: false, code: 'action_required', message: 'Для «отклонён» нужно указать, что делать' };
    next.reason = input.reason.trim();
    next.action = input.action.trim();
  }

  const payload: Record<string, unknown> = { resultVersion: next.resultVersion };
  if (next.diff) payload.diff = next.diff;
  if (next.reason) payload.reason = next.reason;
  if (next.action) payload.action = next.action;
  const event: DomainEvent = {
    type: rule.event,
    actor,
    at,
    projectId: state.projectId,
    subject: { kind: 'position', id: state.positionId },
    from: state.status,
    to,
    visibility: 'all',
    ...(input.resolutionLevel ? { resolutionLevel: input.resolutionLevel } : {}),
    payload,
  };
  return { ok: true, state: next, event };
}

// Вызывается при любом чтении или записи требований: если хэш входных данных
// ушёл от того, по которому получен статус, позиция становится `stale`.
// Событие `requirement.changed` — причина, а не отдельный переход.
export function markStaleIfChanged(
  state: PositionState,
  currentRequirementHash: string,
  at: string,
): { changed: false; state: PositionState } | { changed: true; state: PositionState; event: DomainEvent } {
  if (state.status === 'stale' || state.requirementHash === currentRequirementHash) {
    return { changed: false, state };
  }
  const next: PositionState = { ...state, status: 'stale', updatedAt: at };
  delete next.diff;
  delete next.reason;
  delete next.action;
  const event: DomainEvent = {
    type: 'requirement.changed',
    actor: { id: 'system', role: 'system' },
    at,
    projectId: state.projectId,
    subject: { kind: 'position', id: state.positionId },
    from: state.status,
    to: 'stale',
    visibility: 'all',
    payload: { previousHash: state.requirementHash, currentHash: currentRequirementHash },
  };
  return { changed: true, state: next, event };
}
