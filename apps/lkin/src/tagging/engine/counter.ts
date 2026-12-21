/**
 * Порядковые номера: область счётчика, выдача следующего, проверка ручного номера,
 * пропуски, резервы, повторное использование номеров удалённых.
 * Чистые функции: атомарность выдачи обеспечивает сервер (docs/lkin/tagging.md, 12.4).
 */
import type { GapPolicy, Issue, SeqSegment } from './types';
import { seqMax, seqStart, seqText } from './scheme';

export interface CounterReserve {
  id?: string;
  from: number;
  to: number;
  numbers?: number[];
  owner?: string;
  reason?: string;
  expiresAt?: string;
}

export interface CounterState {
  /** Занятые номера области */
  used: number[];
  reserved?: CounterReserve[];
  /** Номера удалённых позиций */
  retired?: Array<{ n: number; at: string }>;
  /** Высшая выданная отметка: номер ниже неё без позиции — дыра, а не «свободно» */
  floor?: number;
}

export interface AllocPolicy { gaps: GapPolicy; reuse: string }

export type Alloc = { ok: true; n: number; text: string } | { ok: false; reason: 'exhausted'; message: string };

export function counterScopeKey(schemeCode: string, seg: SeqSegment, values: Record<string, string>): string {
  return [schemeCode, seg.key, ...(seg.scopeBy || []).map((k) => `${k}=${values[k] ?? ''}`)].join('|');
}

export function reuseAllowed(reuse: string, retiredAt: string, now: string): boolean {
  if (reuse === 'always') return true;
  const m = /^afterDays:(\d+)$/.exec(reuse || '');
  if (!m) return false;
  const days = (Date.parse(now) - Date.parse(retiredAt)) / 86400000;
  return Number.isFinite(days) && days >= Number(m[1]);
}

function blockedSet(state: CounterState, policy: AllocPolicy, now: string): Set<number> {
  const s = new Set<number>(state.used);
  for (const r of state.retired || []) if (!reuseAllowed(policy.reuse, r.at, now)) s.add(r.n);
  return s;
}

const reserveActive = (r: CounterReserve, now?: string): boolean => {
  if (!r.expiresAt) return true;
  const exp = Date.parse(r.expiresAt);
  const cur = Date.parse(now || new Date().toISOString());
  return !Number.isFinite(exp) || exp > cur;
};

const reserveContains = (r: CounterReserve, n: number): boolean =>
  Array.isArray(r.numbers) && r.numbers.length > 0 ? r.numbers.includes(n) : n >= r.from && n <= r.to;

const reservedBy = (state: CounterState, n: number, owner?: string, now?: string) =>
  (state.reserved || []).find((r) => reserveActive(r, now) && reserveContains(r, n) && r.owner !== owner);

/** Следующий номер области по политике */
export function allocateSeq(seg: SeqSegment, state: CounterState, policy: AllocPolicy, opts: { values?: Record<string, string>; now?: string; owner?: string } = {}): Alloc {
  const now = opts.now || new Date().toISOString();
  const start = seqStart(seg, opts.values);
  const step = seg.step ?? 1;
  const max = seqMax(seg);
  const blocked = blockedSet(state, policy, now);
  let n: number;
  if (policy.gaps === 'fill' || !blocked.size && state.floor === undefined) {
    n = start;
  } else {
    const hi = Math.max(...blocked, state.floor ?? -Infinity);
    n = hi === -Infinity ? start : Math.max(start, hi + step);
  }
  while (n <= max && (blocked.has(n) || reservedBy(state, n, opts.owner, now))) n += step;
  if (n > max) return { ok: false, reason: 'exhausted', message: `Диапазон номеров исчерпан (до ${max})` };
  return { ok: true, n, text: seqText(seg, n) };
}

/** Выдать несколько номеров подряд (массовое создание) */
export function allocateMany(seg: SeqSegment, state: CounterState, policy: AllocPolicy, count: number, opts: { values?: Record<string, string>; now?: string; owner?: string } = {}): Alloc[] {
  const st: CounterState = { ...state, used: [...state.used] };
  const out: Alloc[] = [];
  for (let i = 0; i < count; i++) {
    const a = allocateSeq(seg, st, policy, opts);
    out.push(a);
    if (!a.ok) break;
    st.used.push(a.n);
  }
  return out;
}

/** Проверка номера, введённого вручную */
export function checkManualSeq(seg: SeqSegment, state: CounterState, policy: AllocPolicy, n: number, opts: { values?: Record<string, string>; now?: string; owner?: string; selfN?: number } = {}): Issue[] {
  const out: Issue[] = [];
  const e = (code: string, message: string, hint?: string): Issue => ({ code, severity: 'error', segment: seg.key, message, hint });
  const now = opts.now || new Date().toISOString();
  if (n > seqMax(seg) || n < (seg.min ?? 0)) out.push(e('seq-range', `Номер ${n} вне диапазона`));
  const others = { ...state, used: state.used.filter((u) => u !== opts.selfN) };
  const next = allocateSeq(seg, others, policy, opts);
  const hint = next.ok ? `Следующий свободный: ${next.text}` : undefined;
  if (others.used.includes(n)) out.push(e('seq-used', `Номер ${seqText(seg, n)} уже занят`, hint));
  const ret = (state.retired || []).find((r) => r.n === n);
  if (ret && !reuseAllowed(policy.reuse, ret.at, now)) out.push(e('seq-retired', `Номер ${seqText(seg, n)} принадлежал удалённой позиции и не используется повторно`, hint));
  const res = reservedBy(state, n, opts.owner, now);
  if (res) out.push(e('seq-reserved', `Номер ${seqText(seg, n)} зарезервирован${res.owner ? ` за ${res.owner}` : ''}`, hint));
  if (policy.gaps === 'forbid' && next.ok && n > next.n && !out.length) out.push(e('seq-gap', `Политика запрещает пропуски: допустим номер ${next.text}`, hint));
  const step = seg.step ?? 1;
  if (step > 1 && (n - seqStart(seg, opts.values)) % step !== 0) out.push({ code: 'seq-step', severity: 'warning', segment: seg.key, message: `Номер ${n} не попадает в шаг ${step}` });
  return out;
}

/** Пропущенные номера между наименьшим и наибольшим занятыми */
export function seqGaps(seg: SeqSegment, used: number[]): number[] {
  if (!used.length) return [];
  const set = new Set(used);
  const step = seg.step ?? 1;
  const lo = Math.min(...used), hi = Math.max(...used);
  const out: number[] = [];
  for (let n = lo; n <= hi; n += step) if (!set.has(n)) out.push(n);
  return out;
}

/** Состояние счётчика по существующим позициям области (для первой выдачи) */
export function stateFromUsed(used: number[], extra: Partial<CounterState> = {}): CounterState {
  return { used: [...new Set(used)].sort((a, b) => a - b), ...extra };
}

/** Проверка нового резерва счётчика (диапазон, пересечения с занятыми и активными резервами). */
export function validateReserve(seg: SeqSegment, state: CounterState, reserve: CounterReserve, now = new Date().toISOString()): Issue[] {
  const out: Issue[] = [];
  const err = (code: string, message: string): Issue => ({ code, severity: 'error', segment: seg.key, message });
  const min = seg.min ?? 0;
  const max = seqMax(seg);
  const nums = Array.isArray(reserve.numbers) && reserve.numbers.length > 0
    ? [...new Set(reserve.numbers)].sort((a, b) => a - b)
    : null;
  if (nums) {
    if (nums.some((n) => !Number.isInteger(n) || n < min || n > max)) {
      out.push(err('reserve-range', `Часть номеров резерва выходит за диапазон ${min}..${max}`));
    }
  } else {
    if (!Number.isInteger(reserve.from) || !Number.isInteger(reserve.to) || reserve.from > reserve.to) {
      out.push(err('reserve-range', 'Начало диапазона резерва не может быть больше конца'));
    } else if (reserve.from < min || reserve.to > max) {
      out.push(err('reserve-range', `Диапазон резерва выходит за пределы ${min}..${max}`));
    }
  }
  const usedSet = new Set(state.used);
  const checkN = (n: number) => {
    if (usedSet.has(n)) return 'used';
    for (const r of state.reserved || []) {
      if (r.id && reserve.id && r.id === reserve.id) continue;
      if (reserveActive(r, now) && reserveContains(r, n)) return 'reserved';
    }
    return null;
  };
  if (nums) {
    for (const n of nums) {
      const hit = checkN(n);
      if (hit === 'used') { out.push(err('reserve-used', `Номер ${seqText(seg, n)} уже занят`)); break; }
      if (hit === 'reserved') { out.push(err('reserve-overlap', `Номер ${seqText(seg, n)} уже входит в другой резерв`)); break; }
    }
  } else if (reserve.from <= reserve.to) {
    const cap = Math.min(reserve.to, reserve.from + 5000);
    for (let n = reserve.from; n <= cap; n += 1) {
      const hit = checkN(n);
      if (hit === 'used') { out.push(err('reserve-used', `Номер ${seqText(seg, n)} уже занят`)); break; }
      if (hit === 'reserved') { out.push(err('reserve-overlap', `Номер ${seqText(seg, n)} пересекается с существующим резервом`)); break; }
    }
  }
  return out;
}

/** Сводка по области счётчика: занято, в активных резервах, выведено, следующий свободный. */
export function counterSummary(seg: SeqSegment, state: CounterState, policy: AllocPolicy, now = new Date().toISOString()) {
  const activeReserves = (state.reserved || []).filter((r) => reserveActive(r, now));
  let reservedCount = 0;
  for (const r of activeReserves) {
    reservedCount += Array.isArray(r.numbers) && r.numbers.length > 0 ? r.numbers.length : Math.max(0, r.to - r.from + 1);
  }
  const next = allocateSeq(seg, state, policy, { now });
  return {
    used: state.used.length,
    reserved: reservedCount,
    activeReserves: activeReserves.length,
    retired: (state.retired || []).length,
    next: next.ok ? next.text : null,
  };
}
