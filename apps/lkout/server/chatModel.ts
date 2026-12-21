// Синхронизация переписки: порядок, дубли, повторная отправка, чтение,
// постраничная выдача, поправка на часы. Чистые функции: ни сети, ни DOM, ни
// часов — время передаёт вызывающий. Ими пользуются и сервер (src/api/local.ts),
// и браузер (src/components/messenger), поэтому правила на обеих сторонах одни.
//
// Модель (подробно — docs/lkout/messenger.md):
//  - `seq` — место сообщения в теме. Назначает сервер, растёт на 1, не меняется.
//  - `rev` — версия: общий счётчик темы, растёт при любой записи (новое,
//    правка, удаление, закрепление). Поэтому «что изменилось» — это `rev > N`.
//  - `clientId` — ключ повторной отправки: сервер по нему не создаёт дубль.
//  - Удалённое — надгробие (`deletedAt`), оно не возвращается к жизни.

import type { ChatMessage } from '../src/types/hvac';

// ---------- правила, общие для сервера и браузера ----------

/** Сколько после отправки автор может править и удалять своё сообщение. */
export const EDIT_WINDOW_MS = 24 * 60 * 60 * 1000;
export const MAX_TEXT_LENGTH = 4000;
export const MAX_PINNED = 10;
export const DEFAULT_PAGE = 40;
export const MAX_PAGE = 100;
/** Сколько раз кабинет сам повторяет отправку при обрыве связи. */
export const MAX_AUTO_RETRIES = 5;

export type SyncErrorCode = 'NETWORK' | 'VALIDATION' | 'FORBIDDEN' | 'NOT_FOUND';

export function canEditMessage(
  msg: Pick<ChatMessage, 'authorId' | 'timestamp' | 'deletedAt' | 'kind' | 'seq'>,
  viewerId: string,
  serverNowMs: number,
): boolean {
  if (msg.kind === 'system' || msg.deletedAt || msg.seq === undefined) return false;
  if (!msg.authorId || msg.authorId !== viewerId) return false;
  const created = Date.parse(msg.timestamp);
  if (Number.isNaN(created)) return false;
  return serverNowMs - created <= EDIT_WINDOW_MS;
}

/** Удалять можно на тех же условиях, что и править. */
export const canDeleteMessage = canEditMessage;

// ---------- сообщения в браузере: свои и ещё не подтверждённые ----------

export interface PendingMeta {
  state: 'sending' | 'failed';
  attempts: number;
  error?: string;
  /** Когда повторить сам (мс по часам браузера). */
  retryAt?: number;
}

export type SyncMessage = ChatMessage & { pending?: PendingMeta };

export function isPending(m: SyncMessage): boolean {
  return m.pending !== undefined;
}

export function localIdFor(clientId: string): string {
  return `local:${clientId}`;
}

export function compareMessages(a: SyncMessage, b: SyncMessage): number {
  const ap = a.seq === undefined;
  const bp = b.seq === undefined;
  // Неподтверждённые всегда после подтверждённых: серверный порядок главнее часов браузера.
  if (ap !== bp) return ap ? 1 : -1;
  if (!ap && !bp) {
    if (a.seq !== b.seq) return (a.seq as number) - (b.seq as number);
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  }
  const at = Date.parse(a.timestamp);
  const bt = Date.parse(b.timestamp);
  if (at !== bt && !Number.isNaN(at) && !Number.isNaN(bt)) return at - bt;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function revOf(m: ChatMessage): number {
  return m.rev ?? 0;
}

/** Какая из двух копий одного сообщения верна. Новая версия главнее; при равных
 *  версиях побеждает удалённое, а затем серверная копия. */
export function pickNewer(current: SyncMessage, incoming: ChatMessage): SyncMessage {
  if (current.seq === undefined) return incoming;
  const cr = revOf(current);
  const ir = revOf(incoming);
  if (ir > cr) return incoming;
  if (ir < cr) return current;
  if (current.deletedAt && !incoming.deletedAt) return current;
  return incoming;
}

/** Вливает присланные сервером сообщения в список. Дубли по `id` и по `clientId`
 *  сливаются, свои неподтверждённые заменяются серверной копией. */
export function mergeMessages(current: SyncMessage[], incoming: ChatMessage[]): SyncMessage[] {
  const byId = new Map<string, SyncMessage>();
  const byClient = new Map<string, string>(); // clientId -> id в byId
  for (const m of current) {
    byId.set(m.id, m);
    if (m.clientId) byClient.set(m.clientId, m.id);
  }
  for (const inc of incoming) {
    const clean: ChatMessage = stripPending(inc);
    const sameId = byId.get(clean.id);
    if (sameId) {
      byId.set(clean.id, pickNewer(sameId, clean));
      continue;
    }
    const localId = clean.clientId ? byClient.get(clean.clientId) : undefined;
    const local = localId ? byId.get(localId) : undefined;
    if (local && localId) {
      byId.delete(localId);
      byId.set(clean.id, clean);
      byClient.set(clean.clientId as string, clean.id);
      continue;
    }
    byId.set(clean.id, clean);
    if (clean.clientId) byClient.set(clean.clientId, clean.id);
  }
  return [...byId.values()].sort(compareMessages);
}

function stripPending(m: ChatMessage): ChatMessage {
  if (!('pending' in m)) return m;
  const { pending: _p, ...rest } = m as SyncMessage;
  return rest;
}

export interface PendingInput {
  clientId: string;
  text: string;
  author: { id: string; name: string; initials?: string; role?: string };
  /** Время по часам сервера (см. ClockSync.now). */
  atMs: number;
  replyToId?: string;
  attachments?: ChatMessage['attachments'];
  mentions?: string[];
}

export function createPending(input: PendingInput): SyncMessage {
  return {
    id: localIdFor(input.clientId),
    clientId: input.clientId,
    sender: 'user',
    authorId: input.author.id,
    authorName: input.author.name,
    authorInitials: input.author.initials,
    authorRole: input.author.role,
    timestamp: new Date(input.atMs).toISOString(),
    text: input.text,
    replyToId: input.replyToId,
    attachments: input.attachments,
    mentions: input.mentions,
    pending: { state: 'sending', attempts: 0 },
  };
}

export function patchPending(
  list: SyncMessage[],
  clientId: string,
  patch: Partial<PendingMeta> | null,
): SyncMessage[] {
  if (patch === null) return list.filter((m) => !(m.clientId === clientId && m.pending));
  return list.map((m) =>
    m.clientId === clientId && m.pending ? { ...m, pending: { ...m.pending, ...patch } } : m,
  );
}

// ---------- повторная отправка ----------

/** Пауза перед очередной попыткой: 1, 2, 4, 8, 16 с, потолок 30 с, разброс ±20 %. */
export function backoffDelay(attempt: number, random: () => number = Math.random): number {
  const n = Math.max(1, Math.floor(attempt));
  const base = Math.min(30_000, 1000 * 2 ** (n - 1));
  const jitter = 1 + (random() * 2 - 1) * 0.2;
  return Math.round(base * jitter);
}

/** Повторять сам только при обрыве связи: отказ по правилам от повтора не пройдёт. */
export function shouldAutoRetry(code: SyncErrorCode, attempts: number): boolean {
  return code === 'NETWORK' && attempts < MAX_AUTO_RETRIES;
}

// ---------- поправка на часы ----------

/** Разница между часами сервера и браузера. Берём измерение с самым коротким
 *  ответом: чем он короче, тем меньше погрешность (способ NTP). */
export class ClockSync {
  private best: { rtt: number; offset: number } | null = null;
  private samples: Array<{ rtt: number; offset: number }> = [];

  observe(serverNowMs: number, sentAtMs: number, receivedAtMs: number): void {
    const rtt = receivedAtMs - sentAtMs;
    if (!Number.isFinite(serverNowMs) || !Number.isFinite(rtt) || rtt < 0 || rtt > 30_000) return;
    const offset = serverNowMs - (sentAtMs + rtt / 2);
    this.samples.push({ rtt, offset });
    if (this.samples.length > 8) this.samples.shift();
    this.best = this.samples.reduce((a, b) => (b.rtt < a.rtt ? b : a));
  }

  get offsetMs(): number {
    return this.best?.offset ?? 0;
  }

  /** Сейчас по часам сервера. */
  now(clientNowMs: number): number {
    return clientNowMs + this.offsetMs;
  }
}

// ---------- прочитанное ----------

export interface UnreadScope {
  viewerId: string;
  /** Видит ли смотрящий внутренние заметки ВЕЗА. */
  seesInternal?: boolean;
}

/** Считается ли сообщение «новым для смотрящего». */
export function countsAsUnread(m: ChatMessage, scope: UnreadScope): boolean {
  if (m.seq === undefined || m.deletedAt || m.kind === 'system') return false;
  if (m.internal && !scope.seesInternal) return false;
  return m.authorId !== scope.viewerId;
}

export function unreadMessages(
  messages: ChatMessage[],
  readSeq: number,
  scope: UnreadScope,
): ChatMessage[] {
  return messages.filter((m) => (m.seq as number) > readSeq && countsAsUnread(m, scope));
}

export function firstUnreadSeq(
  messages: ChatMessage[],
  readSeq: number,
  scope: UnreadScope,
): number | null {
  let best: number | null = null;
  for (const m of messages) {
    if (m.seq === undefined || m.seq <= readSeq || !countsAsUnread(m, scope)) continue;
    if (best === null || m.seq < best) best = m.seq;
  }
  return best;
}

/** Отметка прочтения только растёт, не выходит за последнее сообщение и
 *  повтор того же запроса ничего не меняет. */
export function advanceReadMarker(current: number, upTo: number, lastSeq: number): number {
  if (!Number.isFinite(upTo)) return current;
  return Math.max(current, Math.min(Math.floor(upTo), lastSeq));
}

/** Прочитано ли моё сообщение другой стороной. */
export function readByPeer(m: ChatMessage, peerReadSeq: number): boolean {
  return m.seq !== undefined && m.seq <= peerReadSeq;
}

// ---------- постраничная выдача ----------

export interface PageQuery {
  /** Старше этого `seq` (подгрузка вверх). */
  beforeSeq?: number;
  /** Новее этого `seq` (подгрузка вниз). */
  afterSeq?: number;
  /** Изменённое после этой версии темы (опрос). */
  sinceRev?: number;
  /** Окно вокруг сообщения (переход к найденному и к непрочитанному). */
  aroundSeq?: number;
  limit?: number;
}

export interface PageSlice<T> {
  items: T[];
  hasMoreBefore: boolean;
  hasMoreAfter: boolean;
}

export function clampLimit(limit: number | undefined): number {
  if (limit === undefined || !Number.isFinite(limit)) return DEFAULT_PAGE;
  return Math.min(MAX_PAGE, Math.max(1, Math.floor(limit)));
}

/** Выбирает страницу из полного списка темы. `all` — по возрастанию `seq`. */
function seqOf(m: { seq?: number }): number {
  return m.seq ?? 0;
}

export function selectPage<T extends { seq?: number; rev?: number }>(
  all: readonly T[],
  q: PageQuery,
): PageSlice<T> {
  const limit = clampLimit(q.limit);
  const n = all.length;

  if (q.sinceRev !== undefined) {
    const changed = all.filter((m) => (m.rev ?? 0) > (q.sinceRev as number)).sort((a, b) => (a.rev ?? 0) - (b.rev ?? 0));
    const items = changed.slice(0, limit);
    return { items, hasMoreBefore: false, hasMoreAfter: changed.length > items.length };
  }
  if (q.aroundSeq !== undefined) {
    if (n === 0) return { items: [], hasMoreBefore: false, hasMoreAfter: false };
    // Ближайшее к искомому сообщение: исчезнувшие `seq` (скрытые заметки) не мешают.
    let idx = all.findIndex((m) => seqOf(m) >= (q.aroundSeq as number));
    if (idx < 0) idx = n - 1;
    let from = Math.max(0, idx - Math.floor(limit / 2));
    const to = Math.min(n, from + limit);
    from = Math.max(0, to - limit);
    return { items: all.slice(from, to), hasMoreBefore: from > 0, hasMoreAfter: to < n };
  }
  if (q.beforeSeq !== undefined) {
    const older = all.filter((m) => seqOf(m) < (q.beforeSeq as number));
    const items = older.slice(Math.max(0, older.length - limit));
    return { items, hasMoreBefore: older.length > items.length, hasMoreAfter: older.length < n };
  }
  if (q.afterSeq !== undefined) {
    const newer = all.filter((m) => seqOf(m) > (q.afterSeq as number));
    const items = newer.slice(0, limit);
    const firstSeq = items[0] ? seqOf(items[0]) : (q.afterSeq as number);
    return {
      items,
      hasMoreBefore: all.some((m) => seqOf(m) <= (q.afterSeq as number) && seqOf(m) < firstSeq),
      hasMoreAfter: newer.length > items.length,
    };
  }
  const items = all.slice(Math.max(0, n - limit));
  return { items: [...items], hasMoreBefore: n > items.length, hasMoreAfter: false };
}

// ---------- состояние открытой темы в браузере ----------

export interface ThreadSyncState {
  messages: SyncMessage[];
  /** Курсор опроса: самая большая `rev`, которую мы уже видели. */
  rev: number;
  hasMoreBefore: boolean;
  /** Окно не доходит до конца темы (после перехода к найденному). */
  hasMoreAfter: boolean;
}

export interface ServerPage {
  messages: ChatMessage[];
  /** Версия темы на момент ответа. */
  rev: number;
  hasMoreBefore: boolean;
  hasMoreAfter: boolean;
}

/** `merge` — результат своей записи (отправка, правка): сообщения вливаются,
 *  курсор опроса не двигается, чтобы не пропустить чужие сообщения между. */
export type PageMode = 'latest' | 'around' | 'older' | 'newer' | 'delta' | 'merge';

export const EMPTY_SYNC: ThreadSyncState = {
  messages: [],
  rev: 0,
  hasMoreBefore: false,
  hasMoreAfter: false,
};

/** Применяет ответ сервера. Ответы могут прийти не по порядку: старая версия
 *  сообщения новую не затирает, курсор не отступает. */
export function applyPage(state: ThreadSyncState, page: ServerPage, mode: PageMode): ThreadSyncState {
  const pendings = state.messages.filter(isPending);
  const maxItemRev = page.messages.reduce((acc, m) => Math.max(acc, revOf(m)), 0);

  switch (mode) {
    case 'latest':
    case 'around': {
      const confirmed = mergeMessages([], page.messages);
      const sent = new Set(confirmed.map((m) => m.clientId).filter(Boolean));
      const stillPending = pendings.filter((m) => !m.clientId || !sent.has(m.clientId));
      return {
        messages: [...confirmed, ...stillPending].sort(compareMessages),
        rev: Math.max(state.rev, page.rev),
        hasMoreBefore: page.hasMoreBefore,
        hasMoreAfter: page.hasMoreAfter,
      };
    }
    case 'merge':
      return { ...state, messages: mergeMessages(state.messages, page.messages) };
    case 'older':
      return {
        ...state,
        messages: mergeMessages(state.messages, page.messages),
        hasMoreBefore: page.hasMoreBefore,
      };
    case 'newer':
      return {
        ...state,
        messages: mergeMessages(state.messages, page.messages),
        hasMoreAfter: page.hasMoreAfter,
      };
    case 'delta': {
      // Окно «вокруг»: новые сообщения за его краем не добавляем, меняем только то, что есть.
      const known = new Set(state.messages.map((m) => m.id));
      const known2 = new Set(state.messages.map((m) => m.clientId).filter(Boolean));
      const items = state.hasMoreAfter
        ? page.messages.filter((m) => known.has(m.id) || (m.clientId && known2.has(m.clientId)))
        : page.messages;
      return {
        ...state,
        messages: mergeMessages(state.messages, items),
        rev: Math.max(state.rev, page.hasMoreAfter ? maxItemRev : Math.max(page.rev, maxItemRev)),
      };
    }
  }
}

// ---------- старые данные без seq/rev ----------

/** Достраивает `seq` и `rev` у сообщений, сохранённых до появления этой модели.
 *  Порядок — по времени, при равенстве — как лежали. Идемпотентна. */
export function normalizeMessages(messages: ChatMessage[]): { messages: ChatMessage[]; rev: number } {
  const hasAll = messages.every((m) => m.seq !== undefined && m.rev !== undefined);
  if (hasAll) {
    return { messages, rev: messages.reduce((a, m) => Math.max(a, m.rev as number), 0) };
  }
  const indexed = messages.map((m, i) => ({ m, i }));
  const withSeq = indexed.filter(({ m }) => m.seq !== undefined);
  const without = indexed
    .filter(({ m }) => m.seq === undefined)
    .sort((a, b) => Date.parse(a.m.timestamp) - Date.parse(b.m.timestamp) || a.i - b.i);
  let seq = withSeq.reduce((a, { m }) => Math.max(a, m.seq as number), 0);
  let rev = messages.reduce((a, m) => Math.max(a, m.rev ?? 0), 0);
  const out = new Map<ChatMessage, ChatMessage>();
  for (const { m } of without) {
    seq += 1;
    rev += 1;
    out.set(m, { ...m, seq, rev });
  }
  for (const { m } of withSeq) {
    if (m.rev === undefined) {
      rev += 1;
      out.set(m, { ...m, rev });
    }
  }
  const result = messages.map((m) => out.get(m) ?? m).sort((a, b) => (a.seq as number) - (b.seq as number));
  return { messages: result, rev };
}
