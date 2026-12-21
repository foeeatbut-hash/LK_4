// Публикация неизменяемых версий результата заявки (R08).
import { buildVersion, canPublish, type ResultPosition, type ResultVersion } from '@veza/core';
import { getDb } from '../../src/api/mockDb';
import { normalizePositionStatus, type StaffPositionRecord } from './positions';

export function collectResultPositions(requestId: string): ResultPosition[] {
  const db = getDb();
  const positions = (db.positions as StaffPositionRecord[]).filter((p) => p.requestId === requestId);
  // Позиции, которые автопроверка пропустила без инженера (`auto_ok`, `auto_warn`), в версию
  // не входят: они остаются «предварительными» и не должны блокировать приёмку как «ждут ответа».
  const inResult = positions.filter((p) => {
    const st = normalizePositionStatus(p);
    return st !== 'auto_ok' && st !== 'auto_warn';
  });
  return inResult.map((p): ResultPosition => {
    const st = normalizePositionStatus(p);
    if (st === 'verified' || st === 'corrected' || st === 'rejected') {
      return {
        positionId: p.id,
        status: st,
        ...(p.staffDecision?.variant !== undefined ? { variant: p.staffDecision.variant } : {}),
        ...(p.staffDecision?.diff ? { diff: p.staffDecision.diff } : {}),
        ...(p.staffDecision?.reason ? { reason: p.staffDecision.reason } : {}),
        ...(p.staffDecision?.whatToDo ? { whatToDo: p.staffDecision.whatToDo } : {}),
        hash: p.requirementHash ?? p.resultHash,
      };
    }
    return {
      positionId: p.id,
      status: 'waiting',
      hash: p.requirementHash ?? p.resultHash,
    };
  });
}

export function publishNextResultVersion(params: {
  requestId: string;
  existingVersions: ResultVersion[];
  createdBy: string;
  createdAt: string;
  note?: string;
}): { ok: true; version: ResultVersion; versions: ResultVersion[] } | { ok: false; reason: string } {
  const decisions = collectResultPositions(params.requestId);
  const check = canPublish(decisions);
  if (!check.ok) {
    return { ok: false, reason: check.reason ?? 'Нечего публиковать.' };
  }
  const prev = params.existingVersions.length > 0 ? params.existingVersions[params.existingVersions.length - 1]! : null;
  const version = buildVersion(prev, decisions, {
    requestId: params.requestId,
    createdAt: params.createdAt,
    createdBy: params.createdBy,
    note: params.note,
  });
  return {
    ok: true,
    version,
    versions: [...params.existingVersions, version],
  };
}
