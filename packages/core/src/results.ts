// Неизменяемые версии результата заявки «Изм. N» (карточка R08).
// Чистая логика без DOM, базы и сети: одинаково работает в LKOUT и LKIN.

export type ResultPositionStatus = 'verified' | 'corrected' | 'rejected' | 'waiting';

export interface ResultDiffItem {
  field: string;
  was: string;
  now: string;
}

export interface ResultPosition {
  positionId: string;
  status: ResultPositionStatus;
  variant?: unknown;
  diff?: ResultDiffItem[];
  reason?: string;
  whatToDo?: string;
  hash?: string;
}

export interface ResultVersion {
  n: number;
  requestId: string;
  createdAt: string;
  createdBy: string;
  note?: string;
  positions: ResultPosition[];
}

export interface ResultVersionMeta {
  requestId: string;
  createdAt: string;
  createdBy: string;
  note?: string;
}

export interface VersionDiffEntry {
  positionId: string;
  change: 'added' | 'changed' | 'removed';
}

function deepClone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    Object.freeze(value);
    for (const v of Object.values(value as Record<string, unknown>)) {
      deepFreeze(v);
    }
  }
  return value;
}

function canonicalPosition(pos: ResultPosition): string {
  return JSON.stringify({
    positionId: pos.positionId,
    status: pos.status,
    variant: pos.variant ?? null,
    diff: pos.diff ?? null,
    reason: pos.reason ?? null,
    whatToDo: pos.whatToDo ?? null,
    hash: pos.hash ?? null,
  });
}

/** Публиковать можно, если есть хотя бы одна позиция с решением (не `waiting`). */
export function canPublish(decisions: readonly ResultPosition[]): { ok: boolean; reason?: string } {
  if (!Array.isArray(decisions) || decisions.length === 0) {
    return { ok: false, reason: 'В заявке нет позиций для публикации.' };
  }
  const hasDecided = decisions.some((d) => d.status !== 'waiting');
  if (!hasDecided) {
    return { ok: false, reason: 'Нет ни одной позиции с решением инженера.' };
  }
  return { ok: true };
}

/** Проверяет, можно ли принять версию: нельзя, если остались позиции со статусом `waiting`. */
export function canApproveVersion(version: ResultVersion): { ok: boolean; reason?: string } {
  const hasWaiting = version.positions.some((p) => p.status === 'waiting');
  if (hasWaiting) {
    return { ok: false, reason: 'Есть позиции, которые ещё ждут ответа' };
  }
  return { ok: true };
}

/**
 * Собирает следующую неизменяемую версию результата: номер растёт на 1,
 * содержимое глубоко клонируется и замораживается, чтобы прошлую версию нельзя было изменить.
 */
export function buildVersion(
  prev: ResultVersion | null,
  decisions: readonly ResultPosition[],
  meta: ResultVersionMeta,
): ResultVersion {
  const nextN = prev ? prev.n + 1 : 1;
  const positions = decisions.map((d) => deepClone(d));
  const version: ResultVersion = {
    n: nextN,
    requestId: meta.requestId,
    createdAt: meta.createdAt,
    createdBy: meta.createdBy,
    ...(meta.note !== undefined ? { note: meta.note } : {}),
    positions,
  };
  return deepFreeze(version);
}

/** Сравнение двух версий результата по позициям. */
export function diffVersions(a: ResultVersion, b: ResultVersion): VersionDiffEntry[] {
  const mapA = new Map<string, ResultPosition>();
  for (const p of a.positions) mapA.set(p.positionId, p);
  const mapB = new Map<string, ResultPosition>();
  for (const p of b.positions) mapB.set(p.positionId, p);

  const out: VersionDiffEntry[] = [];
  for (const p of b.positions) {
    const prev = mapA.get(p.positionId);
    if (!prev) {
      out.push({ positionId: p.positionId, change: 'added' });
    } else if (canonicalPosition(prev) !== canonicalPosition(p)) {
      out.push({ positionId: p.positionId, change: 'changed' });
    }
  }
  for (const p of a.positions) {
    if (!mapB.has(p.positionId)) {
      out.push({ positionId: p.positionId, change: 'removed' });
    }
  }
  return out;
}
