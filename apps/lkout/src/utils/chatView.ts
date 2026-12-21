// Представление переписки: строки ленты, разбор текста, подсказки в поле ввода.
// Чистые функции, чтобы проверять их без браузера.
import { parseHashtags, type HashtagRef } from '@veza/core';
import type { SyncMessage } from '../../server/chatModel';

/** Сообщения одного автора идут одним блоком, если пауза не больше этого. */
export const GROUP_GAP_MS = 5 * 60 * 1000;

export type FeedRow =
  | { kind: 'day'; key: string; label: string }
  | { kind: 'unread'; key: string; count: number }
  | { kind: 'system'; key: string; message: SyncMessage }
  | {
      kind: 'message';
      key: string;
      message: SyncMessage;
      /** Продолжение блока: имя и аватар не повторяются. */
      continued: boolean;
      /** Последнее в блоке: под ним время и галочки. */
      endsGroup: boolean;
    };

const MONTHS_GEN = [
  'января', 'февраля', 'марта', 'апреля', 'мая', 'июня',
  'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря',
];

export function dayKey(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'unknown';
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

export function dayLabel(iso: string, now: Date): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const startOf = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((startOf(now) - startOf(d)) / 86_400_000);
  if (diff === 0) return 'Сегодня';
  if (diff === 1) return 'Вчера';
  const base = `${d.getDate()} ${MONTHS_GEN[d.getMonth()]}`;
  return d.getFullYear() === now.getFullYear() ? base : `${base} ${d.getFullYear()}`;
}

export function timeLabel(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function fullDateLabel(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getDate()} ${MONTHS_GEN[d.getMonth()]} ${d.getFullYear()}, ${timeLabel(iso)}`;
}

function sameBlock(prev: SyncMessage, next: SyncMessage): boolean {
  if (prev.kind === 'system' || next.kind === 'system') return false;
  if (prev.deletedAt && !next.deletedAt) return false;
  if ((prev.authorId ?? prev.authorName) !== (next.authorId ?? next.authorName)) return false;
  if (dayKey(prev.timestamp) !== dayKey(next.timestamp)) return false;
  const gap = Date.parse(next.timestamp) - Date.parse(prev.timestamp);
  return gap >= 0 && gap <= GROUP_GAP_MS;
}

export interface RowsOptions {
  now: Date;
  /** Первое непрочитанное: перед ним линия «Новые сообщения». */
  unreadFromSeq?: number | null;
  unreadCount?: number;
}

/** Плоский список строк ленты: даты, линия непрочитанного, блоки сообщений. */
export function buildRows(messages: SyncMessage[], opts: RowsOptions): FeedRow[] {
  const rows: FeedRow[] = [];
  let lastDay = '';
  let prev: SyncMessage | null = null;
  let unreadPlaced = false;
  for (let i = 0; i < messages.length; i += 1) {
    const m = messages[i];
    const dk = dayKey(m.timestamp);
    if (dk !== lastDay) {
      rows.push({ kind: 'day', key: `day:${dk}`, label: dayLabel(m.timestamp, opts.now) });
      lastDay = dk;
      prev = null;
    }
    if (!unreadPlaced && opts.unreadFromSeq != null && m.seq !== undefined && m.seq >= opts.unreadFromSeq) {
      rows.push({ kind: 'unread', key: 'unread', count: opts.unreadCount ?? 0 });
      unreadPlaced = true;
      prev = null;
    }
    if (m.kind === 'system') {
      rows.push({ kind: 'system', key: m.id, message: m });
      prev = null;
      continue;
    }
    const continued = prev !== null && sameBlock(prev, m);
    const next = messages[i + 1];
    const endsGroup = !next || next.kind === 'system' || !sameBlock(m, next) || dayKey(next.timestamp) !== dk;
    rows.push({ kind: 'message', key: m.id, message: m, continued, endsGroup });
    prev = m;
  }
  return rows;
}

// ---------- разбор текста сообщения ----------

export type TextToken =
  | { kind: 'text'; text: string }
  | { kind: 'url'; text: string; href: string }
  | { kind: 'hashtag'; text: string; ref: HashtagRef }
  | { kind: 'mention'; text: string; userId: string };

const URL_RE = /\b(?:https?:\/\/|www\.)[^\s<>"«»]+/giu;
const TRAILING_PUNCT = /[.,;:!?)»\]]+$/u;

export interface MentionTarget {
  id: string;
  name: string;
}

/** Режет текст на куски: адреса, хэштеги, упоминания. Адрес не трогает хэштегами. */
export function tokenizeText(text: string, mentions: MentionTarget[] = []): TextToken[] {
  type Span = { start: number; end: number; token: TextToken };
  const spans: Span[] = [];

  for (const m of text.matchAll(URL_RE)) {
    const start = m.index ?? 0;
    const raw = m[0];
    const trimmed = raw.replace(TRAILING_PUNCT, '');
    const href = /^www\./i.test(trimmed) ? `https://${trimmed}` : trimmed;
    spans.push({ start, end: start + trimmed.length, token: { kind: 'url', text: trimmed, href } });
  }
  for (const h of parseHashtags(text)) {
    spans.push({ start: h.start, end: h.end, token: { kind: 'hashtag', text: text.slice(h.start, h.end), ref: h.ref } });
  }
  // Упоминания: «@Имя Фамилия» из списка участников, самое длинное имя первым.
  const names = [...mentions].sort((a, b) => b.name.length - a.name.length);
  let from = 0;
  for (;;) {
    const at = text.indexOf('@', from);
    if (at < 0) break;
    from = at + 1;
    if (at > 0 && /[\p{L}\p{N}_]/u.test(text[at - 1])) continue;
    const hit = names.find((n) => text.slice(at + 1, at + 1 + n.name.length).toLowerCase() === n.name.toLowerCase());
    if (!hit) continue;
    const end = at + 1 + hit.name.length;
    if (end < text.length && /[\p{L}\p{N}_]/u.test(text[end])) continue;
    spans.push({ start: at, end, token: { kind: 'mention', text: text.slice(at, end), userId: hit.id } });
  }

  spans.sort((a, b) => a.start - b.start || b.end - a.end);
  const out: TextToken[] = [];
  let pos = 0;
  for (const s of spans) {
    if (s.start < pos) continue; // пересечение (хэштег внутри адреса и т. п.)
    if (s.start > pos) out.push({ kind: 'text', text: text.slice(pos, s.start) });
    out.push(s.token);
    pos = s.end;
  }
  if (pos < text.length) out.push({ kind: 'text', text: text.slice(pos) });
  return out;
}

// ---------- подсказки в поле ввода ----------

export interface TriggerMatch {
  trigger: '@' | '#';
  /** Позиция символа-триггера. */
  start: number;
  query: string;
}

/** Есть ли у курсора незавершённое «@имя» или «#тег». */
export function triggerAt(text: string, caret: number): TriggerMatch | null {
  const head = text.slice(0, caret);
  const m = /(?:^|[\s(«"'])([@#])([\p{L}\p{N}_ -]{0,40})$/u.exec(head);
  if (!m) return null;
  const trigger = m[1] as '@' | '#';
  const query = m[2];
  // В «@» имя состоит из слов через пробел (не больше трёх); в «#» пробел завершает тег.
  if (trigger === '#' && /\s/.test(query)) return null;
  if (trigger === '@' && query.split(/\s+/).length > 3) return null;
  const start = head.length - query.length - 1;
  return { trigger, start, query };
}

export function applySuggestion(text: string, match: TriggerMatch, caret: number, insert: string): { text: string; caret: number } {
  const before = text.slice(0, match.start);
  const after = text.slice(caret);
  const filler = after.startsWith(' ') ? '' : ' ';
  const next = `${before}${insert}${filler}${after}`;
  return { text: next, caret: before.length + insert.length + 1 };
}

/** Фильтр участников по набранному после «@»: по началу любого слова имени. */
export function filterByNameQuery<T extends { name: string }>(items: T[], query: string): T[] {
  const q = query.trim().toLowerCase();
  if (!q) return items;
  return items.filter((i) =>
    i.name
      .toLowerCase()
      .split(/\s+/)
      .some((w) => w.startsWith(q)) || i.name.toLowerCase().startsWith(q),
  );
}

/** Подсвечивает найденное: возвращает куски текста, `hit` — совпадения. */
export function highlightParts(text: string, query: string): Array<{ text: string; hit: boolean }> {
  const q = query.trim();
  if (!q || q.startsWith('#')) return [{ text, hit: false }];
  const lower = text.toLowerCase();
  const ql = q.toLowerCase();
  const out: Array<{ text: string; hit: boolean }> = [];
  let pos = 0;
  for (;;) {
    const at = lower.indexOf(ql, pos);
    if (at < 0) break;
    if (at > pos) out.push({ text: text.slice(pos, at), hit: false });
    out.push({ text: text.slice(at, at + q.length), hit: true });
    pos = at + q.length;
  }
  if (pos < text.length) out.push({ text: text.slice(pos), hit: false });
  return out.length ? out : [{ text, hit: false }];
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} Б`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} КБ`;
  return `${(bytes / 1024 / 1024).toFixed(1).replace('.', ',')} МБ`;
}

/** Номер заявки из кода: `ЗВ-2026-0418` -> 418. Так #З-418 находит заявку. */
export function requestNumberOf(code: string): number | null {
  const m = /(\d+)(?!.*\d)/.exec(code);
  return m ? Number(m[1]) : null;
}

/** Ключ хэштега: `#З-12` и `#з12` дают один ключ. */
export function hashtagKey(ref: HashtagRef): string {
  switch (ref.kind) {
    case 'department':
      return `dep:${ref.code.toLowerCase()}`;
    case 'request':
      return `req:${ref.number}`;
    case 'position':
      return `pos:${ref.number}`;
    default:
      return `free:${ref.tag}`;
  }
}
