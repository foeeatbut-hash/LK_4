import { isVezaRole, type Role } from './roles';

// Типы событий — язык связи LKOUT и LKIN (integration.md, раздел 4).
// Уведомления, лента и метрики строятся только из них, поэтому список закрытый:
// новый тип добавляется здесь и в документе одновременно.
export const EVENT_TYPES = [
  'access.requested',
  'access.confirmed',
  'requirement.changed',
  'position.selected',
  'position.auto_checked',
  'position.queued',
  'position.in_review',
  'position.verified',
  'position.corrected',
  'position.rejected',
  'request.submitted',
  'request.confirmed',
  'request.accepted',
  'request.waiting_designer',
  'request.resumed',
  'request.published',
  'request.closed',
  'result.approved',
  'result.returned',
  'message.sent',
  'sla.warning',
  'sla.overdue',
  // Настройки кабинета проектировщика (link-programs.md, раздел 5): кто и было → стало. Видны только ВЕЗА.
  'settings.changed',
  // Файлы проекта (integration.md, раздел 6): видны обеим сторонам.
  'file.added',
  'file.changed',
  'file.removed',
] as const;
export type EventType = (typeof EVENT_TYPES)[number];

export const EVENT_VISIBILITIES = ['all', 'veza_only', 'author_only'] as const;
export type EventVisibility = (typeof EVENT_VISIBILITIES)[number];

// Где решение принято: измеряет долю обращений, дошедших до инженера (Р1).
export type ResolutionLevel = 'self' | 'assistant' | 'engineer';

export interface DomainEvent {
  type: EventType;
  /** Кто сделал; `system` — сервер. */
  actor: { id: string; role: Role };
  /** ISO-время UTC. Ядро само время не берёт — его передаёт вызывающий. */
  at: string;
  projectId: string;
  /** К чему относится событие: заявка, позиция, файл. */
  subject: { kind: 'request' | 'position' | 'file' | 'project' | 'message'; id: string };
  from?: string;
  to?: string;
  visibility: EventVisibility;
  resolutionLevel?: ResolutionLevel;
  /** Произвольные данные; перед выдачей проектировщику проходят stripInternal. */
  payload?: Record<string, unknown>;
}

export interface Viewer {
  id: string;
  role: Role;
}

// Видимость:
//  - `all` видят все;
//  - `veza_only` — только сторона ВЕЗА, проектировщик никогда;
//  - `author_only` — только автор события. Сотрудникам ВЕЗА чужие
//    `author_only` не открываем: безопаснее показать меньше, чем утечь.
export function visibleTo(event: Pick<DomainEvent, 'visibility' | 'actor'>, viewer: Viewer): boolean {
  switch (event.visibility) {
    case 'all':
      return true;
    case 'veza_only':
      return isVezaRole(viewer.role);
    case 'author_only':
      return event.actor.id === viewer.id;
    default:
      // Незнакомое значение (испорченные данные) — не показываем.
      return false;
  }
}

// Внутренние данные ВЕЗА: цены, заметки, нагрузка, баллы сложности,
// уверенность помощника. Ловим по имени ключа, а не по месту в схеме: новое
// поле с таким именем не должно утечь только потому, что про него забыли.
// Точные имена — для коротких слов, которые как подстрока дали бы ложные
// срабатывания («load» внутри «payload» и «download»).
// Инженерные поля `margin` (запас по давлению/скорости/расходу) и `notes`
// (инженерные примечания к подбору) не вырезаются; коммерческая маржа,
// внутренние заметки и секреты продолжают фильтроваться.
const INTERNAL_EXACT = new Set(['load', 'workload', 'loadfactor']);
const INTERNAL_PARTS =
  /(price|cost|score|confidence|internal|workload|discount|profitmargin|grossmargin|netmargin|salesmargin|commercialmargin|markup|staffnote|vezanote|privatenote|password|secret|token)/;

function normalizeKey(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9]/g, '');
}

export function isInternalKey(key: string): boolean {
  const k = normalizeKey(key);
  return INTERNAL_EXACT.has(k) || INTERNAL_PARTS.test(k);
}

const MAX_DEPTH = 32;

// Возвращает копию без внутренних полей, исходный объект не меняет.
// Глубина ограничена: полезная нагрузка — JSON, а не граф с циклами.
export function stripInternal<T>(payload: T): T {
  return strip(payload, 0) as T;
}

function strip(value: unknown, depth: number): unknown {
  if (depth > MAX_DEPTH) return undefined;
  if (Array.isArray(value)) return value.map((item) => strip(item, depth + 1));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, inner] of Object.entries(value as Record<string, unknown>)) {
      if (isInternalKey(key)) continue;
      out[key] = strip(inner, depth + 1);
    }
    return out;
  }
  return value;
}

// Событие так, как его видит зритель: null — не видит вовсе. Проектировщику
// полезная нагрузка всегда чистится, даже если событие помечено `all`.
export function eventForViewer(event: DomainEvent, viewer: Viewer): DomainEvent | null {
  if (!visibleTo(event, viewer)) return null;
  if (isVezaRole(viewer.role) || !event.payload) return event;
  return { ...event, payload: stripInternal(event.payload) };
}
