import type { UserRole } from '../types/domain';
import { formatRelativeTimeRu, isIsoDateString } from './timeFormat';

export type NotificationCategory = 'draft' | 'message';
export type NotificationFilter = 'all' | 'draft' | 'message';
export type NotificationTone = 'green' | 'amber' | 'sky' | 'neutral';

export interface RawCabinetRequestSnapshot {
  id: string;
  code?: string;
  title: string;
  objId: string;
  objShort: string;
  kind: string;
  status: 'draft' | 'need' | 'prelim' | 'sent' | 'closed';
  statusLabel: string;
  turnWho: string;
  turnNote: string;
  ver: number;
  /** ISO 8601 timestamp (preferred). Legacy display strings remain tolerated safely. */
  whenIso?: string;
  when?: string;
  dueIso?: string;
  due?: string;
  note?: string;
  ask?: string;
  totalPositions: number;
  sentPositions: number;
  readyPositions: number;
  prelimPositions: number;
  incompletePositions: number;
  lastHistoryWhat?: string;
  lastHistoryWhenIso?: string;
  lastHistoryWhen?: string;
}

export interface RawCabinetMessageSnapshot {
  channelKey: string;
  lastMessageId?: string;
  objId: string;
  objShort: string;
  channelId: string;
  channelTitle: string;
  unread: number;
  authorName: string;
  authorInitials: string;
  authorRole: string;
  isVezaSpecialist: boolean;
  /** ISO 8601 timestamp (preferred). */
  whenIso?: string;
  when?: string;
  text: string;
  hasAttachment?: boolean;
  attachment?: string;
  bind?: string;
}

export interface RawCabinetSyncPayload {
  requests: RawCabinetRequestSnapshot[];
  messages: RawCabinetMessageSnapshot[];
}

export type NotificationTarget =
  | { screen: 'rqv'; rq: string; projectId?: string }
  | { screen: 'chat'; chObj: string; ch: string };

export interface CabinetNotificationItem {
  baseKey: string;
  revisionKey: string;
  category: NotificationCategory;
  tone: NotificationTone;
  code?: string;
  statusLabel: string;
  title: string;
  subtitle: string;
  detail: string;
  metaNote?: string;
  hasAttachment: boolean;
  unreadCount?: number;
  author?: {
    name: string;
    initials: string;
    role: string;
  };
  /** Canonical ISO timestamp for deterministic chronological sorting. */
  whenIso: string;
  /** Formatted display string computed strictly at render/build time. */
  when: string;
  priority: number;
  defaultUnread: boolean;
  target: NotificationTarget;
}

export interface NotificationCounts {
  totalVisible: number;
  totalUnread: number;
  draftUnread: number;
  messageUnread: number;
  draftTotal: number;
  messageTotal: number;
}

export interface BuildNotificationsOptions {
  recipientRole?: UserRole;
  now?: Date;
}

const FRESH_THRESHOLD_MS = 5 * 60 * 1000;

function isVezaRecipient(role?: UserRole): boolean {
  return (
    role === 'veza_engineer' ||
    role === 'veza_manager' ||
    role === 'veza_head' ||
    role === 'admin'
  );
}

function resolveTimestamp(
  isoCandidate: string | undefined,
  legacyCandidate: string | undefined,
  now: Date,
): { whenIso: string; when: string; isFresh: boolean } {
  if (isoCandidate && isIsoDateString(isoCandidate)) {
    const parsed = Date.parse(isoCandidate);
    const diffMs = now.getTime() - parsed;
    return {
      whenIso: isoCandidate,
      when: formatRelativeTimeRu(isoCandidate, now),
      isFresh: diffMs >= -60_000 && diffMs <= FRESH_THRESHOLD_MS,
    };
  }

  if (legacyCandidate && isIsoDateString(legacyCandidate)) {
    const parsed = Date.parse(legacyCandidate);
    const diffMs = now.getTime() - parsed;
    return {
      whenIso: legacyCandidate,
      when: formatRelativeTimeRu(legacyCandidate, now),
      isFresh: diffMs >= -60_000 && diffMs <= FRESH_THRESHOLD_MS,
    };
  }

  // Fallback for legacy non-ISO display strings in old payloads
  const display = legacyCandidate || '';
  return {
    whenIso: '',
    when: display,
    isFresh: display === 'сейчас',
  };
}

export function validateSyncPayload(input: unknown): RawCabinetSyncPayload {
  if (!input || typeof input !== 'object') {
    return { requests: [], messages: [] };
  }
  const obj = input as Record<string, unknown>;
  const requests = Array.isArray(obj.requests)
    ? (obj.requests.filter(
        (r) => r && typeof r === 'object' && typeof (r as Record<string, unknown>).id === 'string',
      ) as RawCabinetRequestSnapshot[])
    : [];
  const messages = Array.isArray(obj.messages)
    ? (obj.messages.filter(
        (m) =>
          m &&
          typeof m === 'object' &&
          typeof (m as Record<string, unknown>).channelKey === 'string',
      ) as RawCabinetMessageSnapshot[])
    : [];
  return { requests, messages };
}

export function formatDraftProgress(
  req: RawCabinetRequestSnapshot,
  options?: { isFresh?: boolean; recipientIsVeza?: boolean },
): {
  statusLabel: string;
  detail: string;
  tone: NotificationTone;
  metaNote?: string;
  priority: number;
  defaultUnread: boolean;
} {
  const recipientIsVeza = options?.recipientIsVeza ?? false;
  const isFresh = options?.isFresh ?? false;

  if (req.status === 'draft') {
    if (req.sentPositions > 0) {
      const remaining = Math.max(0, req.totalPositions - req.sentPositions);
      return {
        statusLabel: `Черновик · отправлено ${req.sentPositions} из ${req.totalPositions}`,
        detail:
          req.lastHistoryWhat
            ? `Последнее действие: ${req.lastHistoryWhat}. Осталось в черновике: ${remaining}.`
            : `Часть позиций уже в работе у инженера ВЕЗА, ${remaining} поз. можно дополнить позже.`,
        tone: 'green',
        metaNote: req.ver > 0 ? `ред. ${req.ver}` : undefined,
        priority: 85,
        defaultUnread: true,
      };
    }

    if (req.totalPositions === 0) {
      return {
        statusLabel: 'Черновик · ждёт исходные данные',
        detail:
          req.note?.trim() ||
          'Позиции ещё не добавлены — можно заполнить только расход воздуха и отправить на предварительный подбор.',
        tone: 'neutral',
        metaNote: 'Виден только вашей организации',
        priority: 45,
        defaultUnread: false,
      };
    }

    const parts: string[] = [];
    if (req.readyPositions > 0) {
      parts.push(
        `${req.readyPositions} поз. ${req.readyPositions === 1 ? 'готова' : 'готовы'} к точному подбору`,
      );
    }
    if (req.prelimPositions > 0) {
      parts.push(`${req.prelimPositions} поз. — только предварительные данные`);
    }
    if (req.incompletePositions > 0) {
      parts.push(
        `${req.incompletePositions} поз. ${req.incompletePositions === 1 ? 'требует' : 'требуют'} расхода`,
      );
    }

    const canSend = req.readyPositions > 0 || req.prelimPositions > 0;
    return {
      statusLabel: canSend
        ? `Черновик · ${req.readyPositions + req.prelimPositions} из ${req.totalPositions} к отправке`
        : 'Черновик · заполнение параметров',
      detail:
        parts.length > 0
          ? parts.join('; ') + '.'
          : req.note?.trim() || 'Черновик сохранён в проекте.',
      tone: canSend ? 'amber' : 'neutral',
      metaNote: 'Можно отправить с неполными данными',
      priority: canSend ? 72 : 48,
      defaultUnread: canSend,
    };
  }

  if (req.status === 'need') {
    return {
      statusLabel: recipientIsVeza ? 'Ждёт ответа проектировщика' : 'Нужны данные по заявке',
      detail: req.ask?.trim() || 'Запрошено уточнение исходных параметров.',
      tone: 'amber',
      metaNote: recipientIsVeza ? 'Ход за проектировщиком' : 'Ход за вами',
      priority: recipientIsVeza ? 68 : 95,
      defaultUnread: !recipientIsVeza,
    };
  }

  if (req.status === 'prelim') {
    return {
      statusLabel: recipientIsVeza
        ? 'Выдан предварительный подбор'
        : 'Предварительный подбор готов',
      detail:
        req.note?.trim() ||
        'Подготовлен предварительный подбор с допущениями — проверьте и уточните параметры.',
      tone: 'sky',
      metaNote: req.ver > 0 ? `ред. ${req.ver} · ждёт проверки` : 'Ждёт проверки',
      priority: recipientIsVeza ? 64 : 90,
      defaultUnread: !recipientIsVeza,
    };
  }

  if (req.status === 'sent') {
    const isSupplemented = req.ver > 1;
    return {
      statusLabel: recipientIsVeza
        ? isSupplemented
          ? `Дополнена проектировщиком · ред. ${req.ver}`
          : 'Новая заявка в очереди'
        : isSupplemented
          ? `Дополнена · ред. ${req.ver} в работе`
          : isFresh
            ? 'Отправлена инженеру ВЕЗА'
            : 'Принята инженером ВЕЗА',
      detail:
        req.lastHistoryWhat
          ? `${req.lastHistoryWhat}.`
          : req.due
            ? `Заявка в отделе подбора, ориентировочный ответ до ${req.due}.`
            : 'Заявка принята в обработку.',
      tone: 'green',
      metaNote: req.due ? `Ответ до ${req.due}` : req.ver > 0 ? `ред. ${req.ver}` : undefined,
      priority: recipientIsVeza ? 96 : isFresh ? 94 : isSupplemented ? 82 : 60,
      defaultUnread: recipientIsVeza || isSupplemented || isFresh,
    };
  }

  return {
    statusLabel: req.statusLabel || 'Закрыта',
    detail: 'Обработка заявки завершена, документы доступны в карточке проекта.',
    tone: 'neutral',
    metaNote: req.ver > 0 ? `ред. ${req.ver}` : undefined,
    priority: 15,
    defaultUnread: false,
  };
}

export function buildCabinetNotifications(
  rawPayload: RawCabinetSyncPayload,
  options?: BuildNotificationsOptions,
): CabinetNotificationItem[] {
  const payload = validateSyncPayload(rawPayload);
  const now = options?.now ?? new Date();
  const recipientIsVeza = isVezaRecipient(options?.recipientRole);
  const items: CabinetNotificationItem[] = [];

  for (const req of payload.requests) {
    if (req.status === 'closed') continue;
    // VEZA staff does not see private unsent drafts of designers
    if (recipientIsVeza && req.status === 'draft' && req.sentPositions === 0) continue;

    const ts = resolveTimestamp(
      req.lastHistoryWhenIso || req.whenIso,
      req.lastHistoryWhen || req.when,
      now,
    );
    const progress = formatDraftProgress(req, {
      isFresh: ts.isFresh,
      recipientIsVeza,
    });
    const baseKey = `req:${req.id}`;
    const revisionKey = [
      req.id,
      req.status,
      req.ver,
      req.sentPositions,
      req.readyPositions,
      req.prelimPositions,
      req.totalPositions,
      req.lastHistoryWhat || '',
    ].join('|');

    items.push({
      baseKey,
      revisionKey,
      category: 'draft',
      tone: progress.tone,
      code: req.code || req.id,
      statusLabel: progress.statusLabel,
      title: req.title,
      subtitle: `${req.objShort} · ${req.kind}`,
      detail: progress.detail,
      metaNote: progress.metaNote,
      hasAttachment: false,
      whenIso: ts.whenIso,
      when: ts.when,
      priority: progress.priority,
      defaultUnread: progress.defaultUnread,
      target: { screen: 'rqv', rq: req.id, projectId: req.objId },
    });
  }

  for (const msg of payload.messages) {
    // Designers get VEZA specialist messages; VEZA staff gets designer messages
    const isRelevantCounterparty = recipientIsVeza
      ? !msg.isVezaSpecialist
      : msg.isVezaSpecialist;
    if (!isRelevantCounterparty) continue;

    const hasUnread = msg.unread > 0;
    const baseKey = `msg:${msg.channelKey}`;
    const ts = resolveTimestamp(msg.whenIso, msg.when, now);
    // Prefer deterministic lastMessageId over text prefix
    const messageToken = msg.lastMessageId || `${ts.whenIso || ts.when}|${msg.text.length}`;
    const revisionKey = `${msg.channelKey}|${msg.unread}|${messageToken}`;
    const hasAttachment = Boolean(msg.hasAttachment ?? msg.attachment);

    items.push({
      baseKey,
      revisionKey,
      category: 'message',
      tone: hasUnread ? 'green' : 'neutral',
      statusLabel: hasUnread
        ? msg.unread > 1
          ? `Новых сообщений: ${msg.unread}`
          : recipientIsVeza
            ? 'Новое сообщение проектировщика'
            : 'Новое сообщение от ВЕЗА'
        : recipientIsVeza
          ? 'Сообщение проектировщика'
          : 'Сообщение специалиста ВЕЗА',
      title: msg.authorName,
      subtitle: `${msg.objShort} · ${msg.channelTitle}`,
      detail: msg.text,
      metaNote: msg.attachment || (msg.bind ? `Привязка: ${msg.bind}` : undefined),
      hasAttachment,
      unreadCount: msg.unread,
      author: {
        name: msg.authorName,
        initials: msg.authorInitials,
        role: msg.authorRole,
      },
      whenIso: ts.whenIso,
      when: ts.when,
      priority: hasUnread ? 92 + Math.min(msg.unread, 5) : 35,
      defaultUnread: hasUnread,
      target: { screen: 'chat', chObj: msg.objId, ch: msg.channelId },
    });
  }

  items.sort((a, b) => {
    if (b.priority !== a.priority) return b.priority - a.priority;
    if (a.whenIso && b.whenIso && a.whenIso !== b.whenIso) {
      return b.whenIso.localeCompare(a.whenIso);
    }
    return a.baseKey.localeCompare(b.baseKey, 'ru');
  });

  return items;
}

export function isNotificationUnread(
  item: CabinetNotificationItem,
  readRevisions: Record<string, string>,
): boolean {
  if (!item.defaultUnread) return false;
  return readRevisions[item.baseKey] !== item.revisionKey;
}

export function filterNotifications(
  items: CabinetNotificationItem[],
  filter: NotificationFilter,
  onlyUnread: boolean,
  readRevisions: Record<string, string>,
  dismissedRevisions: Record<string, string>,
): CabinetNotificationItem[] {
  return items.filter((item) => {
    if (dismissedRevisions[item.baseKey] === item.revisionKey) return false;
    if (filter !== 'all' && item.category !== filter) return false;
    if (onlyUnread && !isNotificationUnread(item, readRevisions)) return false;
    return true;
  });
}

export function getNotificationCounts(
  items: CabinetNotificationItem[],
  readRevisions: Record<string, string>,
  dismissedRevisions: Record<string, string>,
): NotificationCounts {
  let totalVisible = 0;
  let totalUnread = 0;
  let draftUnread = 0;
  let messageUnread = 0;
  let draftTotal = 0;
  let messageTotal = 0;

  for (const item of items) {
    if (dismissedRevisions[item.baseKey] === item.revisionKey) continue;
    totalVisible += 1;
    if (item.category === 'draft') draftTotal += 1;
    if (item.category === 'message') messageTotal += 1;

    if (isNotificationUnread(item, readRevisions)) {
      totalUnread += 1;
      if (item.category === 'draft') draftUnread += 1;
      if (item.category === 'message') messageUnread += 1;
    }
  }

  return {
    totalVisible,
    totalUnread,
    draftUnread,
    messageUnread,
    draftTotal,
    messageTotal,
  };
}
