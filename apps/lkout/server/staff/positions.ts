// Отбор позиций на проверку и маршруты POST /api/staff/positions/:id/{take,decide} (R05).
import { createHash } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  applyPositionTransition,
  canPositionTransition,
  decideVerificationFor,
  POSITION_STATUSES,
  type ClientContext,
  type FrozenSettings,
  type PositionFacts,
  type PositionState as CorePositionState,
  type PositionStatus as CorePositionStatus,
  type PositionTraits,
  type VerificationDecision,
} from '@veza/core';
import { getDb } from '../../src/api/mockDb';
import type { EquipmentPosition } from '../../src/types/domain';
import type { RequestEquipmentItem, SelectionRequest } from '../../src/types/hvac';
import { normalizeRequestStatus, type StaffRequestRecord } from './requests';
import { readStaffJson, recordStaffEvent, sendStaffJson, toCoreRole, type StaffActor, type StaffContext } from './events';

export interface PositionDecisionDiffItem {
  field: string;
  was: string;
  now: string;
}

export interface StaffPositionDecision {
  decision: 'verified' | 'corrected' | 'rejected';
  variant?: unknown;
  diff?: PositionDecisionDiffItem[];
  reason?: string;
  whatToDo?: string;
  decidedBy: string;
  decidedByName: string;
  decidedAt: string;
}

export interface StaffPositionRecord extends EquipmentPosition {
  coreStatus?: CorePositionStatus;
  resultVersion?: string;
  requirementHash?: string;
  takenByStaffId?: string;
  takenByStaffName?: string;
  verificationDecision?: VerificationDecision;
  staffDecision?: StaffPositionDecision;
  traits?: PositionTraits;
}

const POS_STATUS_SET = new Set<string>(POSITION_STATUSES);

export function normalizePositionStatus(pos: StaffPositionRecord): CorePositionStatus {
  if (pos.coreStatus && POS_STATUS_SET.has(pos.coreStatus)) return pos.coreStatus;
  if (pos.verification && POS_STATUS_SET.has(pos.verification)) return pos.verification as CorePositionStatus;
  if (pos.state === 'stale') return 'stale';
  return 'auto_ok';
}

export function computePositionAllowed(status: CorePositionStatus, actor: StaffActor): string[] {
  const coreRole = toCoreRole(actor.role);
  if (!coreRole) return [];
  const allowed: string[] = [];
  if (canPositionTransition(status, 'in_review', coreRole)) allowed.push('take');
  if (
    canPositionTransition(status, 'verified', coreRole) ||
    canPositionTransition(status, 'corrected', coreRole) ||
    canPositionTransition(status, 'rejected', coreRole)
  ) {
    allowed.push('decide');
  }
  return allowed;
}

function hashRequirement(pos: StaffPositionRecord): string {
  const raw = JSON.stringify({
    systemTag: pos.systemTag,
    kind: pos.kind,
    execution: pos.execution ?? '',
    params: pos.params ?? [],
    qty: pos.qty,
  });
  return createHash('sha256').update(raw).digest('hex').slice(0, 16);
}

function toCorePositionState(pos: StaffPositionRecord): CorePositionState {
  return {
    positionId: pos.id,
    projectId: pos.projectId,
    status: normalizePositionStatus(pos),
    resultVersion: pos.resultVersion ?? 'v1',
    requirementHash: pos.requirementHash ?? pos.resultHash ?? hashRequirement(pos),
    updatedAt: pos.updatedAt ?? new Date().toISOString(),
  };
}

function extractTraitsFromItem(item: RequestEquipmentItem): PositionTraits {
  const exec = (item.execution ?? '').toLowerCase();
  const tag = (item.systemTag ?? '').toUpperCase();
  const hasEstimatedField = Object.values(item.fieldStates ?? {}).some((s) => s === 'estimated');
  return {
    smoke: exec.includes('дымоуд') || tag.startsWith('ДУ'),
    pressurization: tag.startsWith('ПД'),
    fireResistant: exec.includes('огнест'),
    ex: exec.includes('взрыв') || /\bex\b/i.test(exec),
    marine: exec.includes('морск'),
    custom: exec.includes('нестандарт'),
    estimatedInput: hasEstimatedField || undefined,
  };
}

function extractTraitsFromPosition(pos: StaffPositionRecord): PositionTraits {
  if (pos.traits) return pos.traits;
  const exec = (pos.execution ?? '').toLowerCase();
  const tag = (pos.systemTag ?? '').toUpperCase();
  return {
    smoke: exec.includes('дымоуд') || tag.startsWith('ДУ'),
    pressurization: tag.startsWith('ПД'),
    fireResistant: exec.includes('огнест'),
    ex: exec.includes('взрыв') || /\bex\b/i.test(exec),
    marine: exec.includes('морск'),
    custom: exec.includes('нестандарт'),
    estimatedInput: pos.estimated || undefined,
  };
}

function extractAirflow(pos: StaffPositionRecord): number | undefined {
  if (typeof pos.operatingPoint?.airflowM3h === 'number') return pos.operatingPoint.airflowM3h;
  const field = pos.params?.find((p) => p.key === 'airflowM3h' || p.key === 'L');
  return typeof field?.value === 'number' ? field.value : undefined;
}

export function ensureRequestPositions(req: SelectionRequest, nowIso: string): StaffPositionRecord[] {
  const db = getDb();
  const existing = (db.positions as StaffPositionRecord[]).filter((p) => p.requestId === req.id);
  if (existing.length > 0) return existing;

  const created: StaffPositionRecord[] = (req.items ?? []).map((item, idx) => {
    const pos: StaffPositionRecord = {
      id: `pos-${req.id}-${item.id || idx + 1}`,
      projectId: req.projectId,
      requestId: req.id,
      systemTag: item.systemTag || `П${idx + 1}`,
      kind: item.category || 'ahu',
      model: item.modelHint,
      execution: item.execution,
      params: [
        ...(item.airflowM3h !== undefined
          ? [{ key: 'airflowM3h', value: item.airflowM3h, unit: 'м³/ч', source: { kind: 'manual' as const, label: 'Заявка' } }]
          : []),
        ...(item.pressurePa !== undefined
          ? [{ key: 'pressurePa', value: item.pressurePa, unit: 'Па', source: { kind: 'manual' as const, label: 'Заявка' } }]
          : []),
      ],
      qty: item.quantity || 1,
      unit: 'шт',
      supplier: 'ВЕЗА',
      state: 'preliminary',
      verification: 'auto_ok',
      coreStatus: 'auto_ok',
      resultVersion: 'v1',
      traits: extractTraitsFromItem(item),
      estimated: Object.values(item.fieldStates ?? {}).some((s) => s === 'estimated') || undefined,
      operatingPoint:
        item.airflowM3h !== undefined ? { airflowM3h: item.airflowM3h, pressurePa: item.pressurePa } : undefined,
      updatedAt: nowIso,
      accessories: [],
      docs: [],
    };
    pos.requirementHash = hashRequirement(pos);
    db.positions.push(pos);
    return pos;
  });
  return created;
}

export function evaluateRequestVerification(
  req: SelectionRequest,
  frozenSettings: FrozenSettings,
  client: ClientContext,
  nowIso: string,
  ctx: StaffContext,
): StaffPositionRecord[] {
  const positions = ensureRequestPositions(req, nowIso);
  for (const pos of positions) {
    const autoStatus: 'auto_ok' | 'auto_warn' =
      pos.verificationRecord?.autoStatus ?? (pos.verification === 'auto_warn' ? 'auto_warn' : 'auto_ok');
    const facts: PositionFacts = {
      id: pos.id,
      traits: extractTraitsFromPosition(pos),
      airflowM3h: extractAirflow(pos),
      autoStatus,
    };
    const decision = decideVerificationFor(frozenSettings, facts, client);
    pos.verificationDecision = decision;
    pos.resultVersion = pos.resultVersion ?? 'v1';
    pos.requirementHash = pos.requirementHash ?? hashRequirement(pos);

    if (decision.decision === 'engineer') {
      const tr = applyPositionTransition(
        {
          positionId: pos.id,
          projectId: pos.projectId,
          status: autoStatus,
          resultVersion: pos.resultVersion,
          requirementHash: pos.requirementHash,
          updatedAt: pos.updatedAt ?? nowIso,
        },
        { to: 'queued', actor: { id: 'system', role: 'system' }, at: nowIso },
      );
      if (tr.ok) {
        pos.coreStatus = tr.state.status;
        pos.verification = 'queued';
        pos.state = 'atVeza';
        pos.updatedAt = tr.state.updatedAt;
        recordStaffEvent(ctx, tr.event, {
          actorName: 'Система',
          summary: `Позиция ${pos.systemTag} направлена инженеру`,
        });
      }
    } else {
      pos.coreStatus = autoStatus;
      pos.verification = autoStatus;
      pos.updatedAt = nowIso;
    }
  }
  return positions;
}

export async function handleStaffPositions(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  actor: StaffActor,
  ctx: StaffContext,
): Promise<void> {
  const match = url.pathname.match(/^\/api\/staff\/positions\/([^/]+)\/(take|decide)$/);
  if (!match) {
    sendStaffJson(res, 404, { ok: false, code: 'NOT_FOUND', message: 'Нет такого адреса.' });
    return;
  }
  if (req.method !== 'POST') {
    sendStaffJson(res, 405, { ok: false, code: 'METHOD_NOT_ALLOWED', message: 'Ожидается POST.' });
    return;
  }
  const coreRole = toCoreRole(actor.role);
  if (!coreRole) {
    sendStaffJson(res, 403, {
      ok: false,
      code: 'FORBIDDEN',
      message: 'Представитель не может проверять позиции или выносить решения.',
    });
    return;
  }

  const positionId = decodeURIComponent(match[1]);
  const action = match[2] as 'take' | 'decide';
  const db = getDb();
  const pos = (db.positions as StaffPositionRecord[]).find((p) => p.id === positionId);
  if (!pos) {
    sendStaffJson(res, 404, { ok: false, code: 'NOT_FOUND', message: 'Позиция не найдена.' });
    return;
  }

  const nowIso = new Date(ctx.now ? ctx.now() : Date.now()).toISOString();
  const state = toCorePositionState(pos);

  // Проверять позиции можно, пока заявка в работе ВЕЗА (принята, возвращена, ждёт ответа
  // или опубликована); закрытая, принятая и неотправленная — только чтение.
  const parent = (db.requests as StaffRequestRecord[]).find((r) => r.id === pos.requestId);
  if (parent) {
    const parentStatus = normalizeRequestStatus(parent);
    if (parentStatus === 'draft' || parentStatus === 'pending_confirmation' || parentStatus === 'closed' || parentStatus === 'approved') {
      sendStaffJson(res, 409, {
        ok: false,
        code: 'TRANSITION',
        message: 'Заявка сейчас закрыта для проверки позиций.',
      });
      return;
    }
  }
  // Чужую позицию в проверке решает тот, кто её взял, или координатор.
  if (
    action === 'decide' &&
    coreRole === 'engineer' &&
    state.status === 'in_review' &&
    pos.takenByStaffId &&
    pos.takenByStaffId !== actor.staffId
  ) {
    sendStaffJson(res, 403, {
      ok: false,
      code: 'FORBIDDEN',
      message: `Позицию проверяет ${pos.takenByStaffName ?? 'другой сотрудник'}. Решение — за ним или за координатором.`,
    });
    return;
  }

  if (action === 'take') {
    const tr = applyPositionTransition(state, {
      to: 'in_review',
      actor: { id: actor.staffId, role: coreRole },
      at: nowIso,
    });
    if (!tr.ok) {
      sendStaffJson(res, 409, { ok: false, code: 'TRANSITION', coreCode: tr.code, message: tr.message });
      return;
    }
    pos.coreStatus = tr.state.status;
    pos.verification = 'in_review';
    pos.takenByStaffId = actor.staffId;
    pos.takenByStaffName = actor.name;
    pos.updatedAt = tr.state.updatedAt;
    recordStaffEvent(ctx, tr.event, { actorName: actor.name, summary: `Позиция ${pos.systemTag} взята в проверку` });
    ctx.scheduleSave();
    sendStaffJson(res, 200, {
      ok: true,
      position: { ...pos, status: pos.coreStatus, allowed: computePositionAllowed(pos.coreStatus, actor) },
    });
    return;
  }

  const body = await readStaffJson<{
    decision?: 'verified' | 'corrected' | 'rejected';
    variant?: unknown;
    diff?: PositionDecisionDiffItem[];
    reason?: string;
    whatToDo?: string;
    resultVersion?: string;
  }>(req, res);
  if (!body) return;

  const decision = body.decision;
  if (decision !== 'verified' && decision !== 'corrected' && decision !== 'rejected') {
    sendStaffJson(res, 400, { ok: false, code: 'VALIDATION', message: 'Нужно решение: verified, corrected или rejected.' });
    return;
  }

  // Разница — список строк «параметр, было, стало»; всё остальное отсекаем до записи.
  let diff: PositionDecisionDiffItem[] | undefined;
  if (body.diff !== undefined) {
    const valid =
      Array.isArray(body.diff) &&
      body.diff.length <= 50 &&
      body.diff.every(
        (d) =>
          d !== null &&
          typeof d === 'object' &&
          typeof d.field === 'string' &&
          d.field.trim() !== '' &&
          typeof d.was === 'string' &&
          typeof d.now === 'string',
      );
    if (!valid) {
      sendStaffJson(res, 400, { ok: false, code: 'VALIDATION', message: 'Разница задана неверно: нужны строки «параметр, было, стало».' });
      return;
    }
    diff = body.diff.map((d) => ({ field: d.field.trim(), was: d.was, now: d.now }));
  }
  for (const [label, value] of [['Причина', body.reason], ['Что сделать', body.whatToDo]] as const) {
    if (value !== undefined && (typeof value !== 'string' || value.length > 1000)) {
      sendStaffJson(res, 400, { ok: false, code: 'VALIDATION', message: `${label}: не длиннее 1000 знаков.` });
      return;
    }
  }
  const diffText = diff && diff.length > 0 ? diff.map((d) => `${d.field}: ${d.was} → ${d.now}`).join('; ') : '';
  const tr = applyPositionTransition(state, {
    to: decision,
    actor: { id: actor.staffId, role: coreRole },
    at: nowIso,
    diff: diffText || undefined,
    reason: body.reason,
    action: body.whatToDo,
    resolutionLevel: 'engineer',
    ...(typeof body.resultVersion === 'string' ? { resultVersion: body.resultVersion } : {}),
  });
  if (!tr.ok) {
    const isValidation = tr.code === 'diff_required' || tr.code === 'reason_required' || tr.code === 'action_required';
    sendStaffJson(res, isValidation ? 400 : 409, {
      ok: false,
      code: isValidation ? 'VALIDATION' : 'TRANSITION',
      coreCode: tr.code,
      message: tr.message,
    });
    return;
  }

  pos.coreStatus = tr.state.status;
  pos.verification = decision;
  pos.state = decision === 'rejected' ? 'stale' : 'selected';
  pos.updatedAt = tr.state.updatedAt;
  pos.staffDecision = {
    decision,
    ...(body.variant !== undefined ? { variant: body.variant } : {}),
    ...(diff ? { diff } : {}),
    ...(body.reason ? { reason: body.reason.trim() } : {}),
    ...(body.whatToDo ? { whatToDo: body.whatToDo.trim() } : {}),
    decidedBy: actor.staffId,
    decidedByName: actor.name,
    decidedAt: nowIso,
  };

  recordStaffEvent(ctx, tr.event, {
    actorName: actor.name,
    summary: `Решение по позиции ${pos.systemTag}: ${{ verified: 'проверена', corrected: 'исправлена', rejected: 'отклонена' }[decision]}`,
  });
  ctx.scheduleSave();
  sendStaffJson(res, 200, {
    ok: true,
    position: { ...pos, status: pos.coreStatus, allowed: computePositionAllowed(pos.coreStatus, actor) },
  });
}
