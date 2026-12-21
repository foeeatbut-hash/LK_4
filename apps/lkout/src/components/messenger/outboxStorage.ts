// Постоянная очередь исходящих сообщений (п. 5.1): переживает перезагрузку вкладки,
// изолирована по userId и ограничена по объёму.
const PREFIX = 'veza_chat_outbox_v1:';
const MAX_STORAGE_BYTES = 1_500_000;

export interface PersistedOutboxItem {
  threadId: string;
  clientId: string;
  text: string;
  replyToId?: string;
  mentions?: string[];
  createdAt: string;
}

function keyOf(userId: string): string {
  return `${PREFIX}${userId || 'anon'}`;
}

export function loadPersistedOutbox(userId: string): PersistedOutboxItem[] {
  if (typeof localStorage === 'undefined' || !userId) return [];
  try {
    const raw = localStorage.getItem(keyOf(userId));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (x): x is PersistedOutboxItem =>
        Boolean(x) &&
        typeof x === 'object' &&
        typeof (x as PersistedOutboxItem).threadId === 'string' &&
        typeof (x as PersistedOutboxItem).clientId === 'string' &&
        typeof (x as PersistedOutboxItem).text === 'string',
    );
  } catch {
    return [];
  }
}

export function savePersistedOutbox(userId: string, items: PersistedOutboxItem[]): boolean {
  if (typeof localStorage === 'undefined' || !userId) return false;
  try {
    if (items.length === 0) {
      localStorage.removeItem(keyOf(userId));
      return true;
    }
    const serialized = JSON.stringify(items);
    if (serialized.length > MAX_STORAGE_BYTES) {
      // Оставляем самые свежие сообщения в пределах лимита
      const trimmed = items.slice(-25);
      const small = JSON.stringify(trimmed);
      if (small.length > MAX_STORAGE_BYTES) return false;
      localStorage.setItem(keyOf(userId), small);
      return true;
    }
    localStorage.setItem(keyOf(userId), serialized);
    return true;
  } catch {
    return false;
  }
}

export function clearOtherUsersOutbox(activeUserId: string): void {
  if (typeof localStorage === 'undefined') return;
  try {
    const keep = keyOf(activeUserId);
    const toRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (k && k.startsWith(PREFIX) && k !== keep) toRemove.push(k);
    }
    for (const k of toRemove) localStorage.removeItem(k);
  } catch {}
}
