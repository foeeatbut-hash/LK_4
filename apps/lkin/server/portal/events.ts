import type { Server as SocketIOServer } from 'socket.io';
import type { EventEnvelope } from '@veza/core';
import { resolvePortalPermissions, type PermEntryLike, type PortalUserLike } from './permissions';

export interface PortalChangedPayload {
  requestId?: string;
  positionId?: string;
  kind: EventEnvelope['event']['type'];
}

export interface PortalEventsDeps {
  /** Передать соседним компьютерам (server/liveRelay.ts) */
  relay?: (event: string, payload: unknown) => void;
  io: SocketIOServer;
  getAuthUser: (userId: string) => Promise<PortalUserLike | null>;
  effectivePermsOf: (user: PortalUserLike) => Promise<Record<string, PermEntryLike>>;
  notify?: (userId: string, category: string, title: string, body?: string, targetRoute?: string) => Promise<void> | void;
  now?: () => number;
}

const EVENT_TITLES: Partial<Record<EventEnvelope['event']['type'], string>> = {
  'request.submitted': 'Новая заявка проектировщика',
  'request.resumed': 'Проектировщик ответил по заявке',
  'result.returned': 'Результат возвращён на доработку',
  'result.approved': 'Результат заявки принят',
  'requirement.changed': 'Изменены требования после результата',
  'sla.warning': 'Приближается срок по заявке',
  'sla.overdue': 'Просрочен срок по заявке',
};

function readString(obj: Record<string, unknown> | undefined, key: string): string | undefined {
  const v = obj?.[key];
  return typeof v === 'string' && v.trim() ? v.trim() : undefined;
}

export function extractPortalChanged(envelope: EventEnvelope): PortalChangedPayload {
  const { event } = envelope;
  const payload = event.payload;
  const requestId = event.subject.kind === 'request' ? event.subject.id : readString(payload, 'requestId');
  const positionId = event.subject.kind === 'position' ? event.subject.id : readString(payload, 'positionId');

  const out: PortalChangedPayload = { kind: event.type };
  if (requestId) out.requestId = requestId;
  if (positionId) out.positionId = positionId;
  return out;
}

export function createPortalEventDispatcher(deps: PortalEventsDeps) {
  return {
    async handleEvent(envelope: EventEnvelope): Promise<void> {
      const changed = extractPortalChanged(envelope);
      await this.showChanged(changed);
      // Кабинет сообщает о событии одному серверу, а окна сотрудников открыты на разных
      deps.relay?.('portal:changed', changed);

      // Назначенному инженеру дополнительно отправляем личное уведомление (если событие не от него самого).
      const payload = envelope.event.payload;
      const assigneeId =
        readString(payload, 'assignedTo') ||
        readString(payload, 'engineerId') ||
        readString(payload, 'assignedStaffId');

      if (assigneeId && assigneeId !== envelope.event.actor.id && deps.notify) {
        const title = EVENT_TITLES[envelope.event.type] || 'Обновление по заявке проектировщика';
        const body = changed.requestId ? `Заявка ${changed.requestId}: ${envelope.event.type}` : envelope.event.type;
        const route = changed.requestId ? `/requests/${changed.requestId}` : '/requests';
        await deps.notify(assigneeId, 'portal', title, body, route);
      }
    },

    /** Показать изменение окнам этого компьютера */
    async showChanged(changed: PortalChangedPayload): Promise<void> {
      const nowMs = deps.now?.() ?? Date.now();
      // Собираем уникальных подключённых пользователей и шлём только тем, у кого есть requests.view.
      const userIds = new Set<string>();
      for (const socket of deps.io.sockets.sockets.values()) {
        const uid = String(socket.data?.userId || (socket as unknown as { userId?: string }).userId || '');
        if (uid) userIds.add(uid);
      }

      for (const uid of userIds) {
        const user = await deps.getAuthUser(uid);
        if (!user) continue;
        const granted = resolvePortalPermissions(user, await deps.effectivePermsOf(user), nowMs);
        if (granted.includes('requests.view')) {
          deps.io.to(`user:${uid}`).emit('portal:changed', changed);
        }
      }
    },
  };
}
