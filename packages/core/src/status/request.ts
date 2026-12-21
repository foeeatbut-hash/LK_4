import type { DomainEvent, EventType } from '../events';
import type { Role } from '../roles';

// Статусы заявки и внешние названия (integration.md, раздел 3).
export const REQUEST_STATUSES = [
  'draft',
  'submitted',
  'pending_confirmation',
  'accepted',
  'waiting_designer',
  'published',
  'approved',
  'returned',
  'closed',
] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];

// Что видит проектировщик. Внутренние названия наружу не уходят.
export const REQUEST_EXTERNAL_LABELS: Record<RequestStatus, string> = {
  draft: 'Черновик',
  submitted: 'Отправлена',
  pending_confirmation: 'Отправлена · ждёт подтверждения доступа',
  accepted: 'Принята в работу',
  waiting_designer: 'Нужен ваш ответ',
  published: 'Результат готов',
  approved: 'Принята',
  returned: 'Возвращена с замечанием',
  closed: 'Закрыта',
};

export function externalRequestLabel(status: RequestStatus): string {
  return REQUEST_EXTERNAL_LABELS[status];
}

interface TransitionRule {
  roles: readonly Role[];
  /** Событие, которое сервер пишет при этом переходе. */
  event: EventType;
}

// Координатор может всё, что инженер: он подменяет дежурного (Р1, ред. 2).
// Проектировщик сам двигает только свою часть: отправка, ответ на вопрос,
// приёмка или возврат результата, отмена.
const T: Record<RequestStatus, Partial<Record<RequestStatus, TransitionRule>>> = {
  draft: {
    submitted: { roles: ['designer'], event: 'request.submitted' },
    // Анкета ещё не подтверждена представителем: заявка не уходит инженерам.
    pending_confirmation: { roles: ['designer', 'system'], event: 'request.submitted' },
    closed: { roles: ['designer', 'coordinator'], event: 'request.closed' },
  },
  pending_confirmation: {
    submitted: { roles: ['system', 'coordinator'], event: 'request.confirmed' },
    closed: { roles: ['designer', 'coordinator'], event: 'request.closed' },
  },
  submitted: {
    accepted: { roles: ['engineer', 'coordinator'], event: 'request.accepted' },
    closed: { roles: ['designer', 'coordinator'], event: 'request.closed' },
  },
  accepted: {
    waiting_designer: { roles: ['engineer', 'coordinator'], event: 'request.waiting_designer' },
    published: { roles: ['engineer', 'coordinator'], event: 'request.published' },
    closed: { roles: ['designer', 'coordinator'], event: 'request.closed' },
  },
  waiting_designer: {
    // Ответил проектировщик — ход снова у ВЕЗА, часы идут дальше.
    accepted: { roles: ['designer', 'coordinator'], event: 'request.resumed' },
    closed: { roles: ['designer', 'coordinator'], event: 'request.closed' },
  },
  published: {
    approved: { roles: ['designer'], event: 'result.approved' },
    returned: { roles: ['designer'], event: 'result.returned' },
    closed: { roles: ['coordinator'], event: 'request.closed' },
  },
  returned: {
    accepted: { roles: ['engineer', 'coordinator'], event: 'request.accepted' },
    closed: { roles: ['designer', 'coordinator'], event: 'request.closed' },
  },
  approved: {
    closed: { roles: ['system', 'coordinator', 'designer'], event: 'request.closed' },
  },
  closed: {},
};

export const REQUEST_TRANSITIONS = T;

export function allowedRolesFor(from: RequestStatus, to: RequestStatus): readonly Role[] {
  return T[from]?.[to]?.roles ?? [];
}

export function canTransition(from: RequestStatus, to: RequestStatus, role: Role): boolean {
  return allowedRolesFor(from, to).includes(role);
}

// Статусы, в которых заявка занимает место в лимите проектировщика:
// отправлена и ещё не доведена до конца. Черновик и конец пути — нет.
const ACTIVE: ReadonlySet<RequestStatus> = new Set([
  'submitted',
  'pending_confirmation',
  'accepted',
  'waiting_designer',
  'published',
  'returned',
]);

export function isActiveRequestStatus(status: RequestStatus): boolean {
  return ACTIVE.has(status);
}

export interface RequestState {
  requestId: string;
  projectId: string;
  status: RequestStatus;
  /** ISO-время последнего перехода. */
  updatedAt: string;
}

export type TransitionErrorCode = 'unknown_status' | 'same_status' | 'not_allowed' | 'role_forbidden';

export type TransitionResult =
  | { ok: true; state: RequestState; event: DomainEvent }
  | { ok: false; code: TransitionErrorCode; message: string };

export interface TransitionInput {
  to: RequestStatus;
  actor: { id: string; role: Role };
  /** Время передаёт вызывающий: ядро часов не читает. */
  at: string;
  payload?: Record<string, unknown>;
}

// Чистая функция: состояние не меняется, возвращается новое и событие.
// Ошибка — значением с кодом, чтобы сервер отвечал по коду, а не по тексту.
export function applyTransition(state: RequestState, input: TransitionInput): TransitionResult {
  const { to, actor, at } = input;
  if (!REQUEST_STATUSES.includes(state.status) || !REQUEST_STATUSES.includes(to)) {
    return { ok: false, code: 'unknown_status', message: `Неизвестный статус: ${state.status} → ${to}` };
  }
  if (state.status === to) {
    return { ok: false, code: 'same_status', message: `Заявка уже в статусе ${to}` };
  }
  const rule = T[state.status][to];
  if (!rule) {
    return { ok: false, code: 'not_allowed', message: `Переход ${state.status} → ${to} не разрешён` };
  }
  if (!rule.roles.includes(actor.role)) {
    return { ok: false, code: 'role_forbidden', message: `Роль ${actor.role} не может перевести ${state.status} → ${to}` };
  }
  const event: DomainEvent = {
    type: rule.event,
    actor,
    at,
    projectId: state.projectId,
    subject: { kind: 'request', id: state.requestId },
    from: state.status,
    to,
    visibility: 'all',
    ...(input.payload ? { payload: input.payload } : {}),
  };
  return { ok: true, state: { ...state, status: to, updatedAt: at }, event };
}
