// Расчёт метрик пилота и маршрут GET /api/staff/summary?from=&to= (R13).
import type { IncomingMessage, ServerResponse } from 'node:http';
import { isActiveRequestStatus, type PortalSettings } from '@veza/core';
import { eventLog } from '../../src/api/events';
import { getDb } from '../../src/api/mockDb';
import type { AuditEvent } from '../../src/types/domain';
import { buildStaffSlaView } from '../sla/watch';
import { sendStaffJson, type StaffActor, type StaffContext } from './events';
import { normalizePositionStatus, type StaffPositionRecord } from './positions';
import { ensureStatusHistory, normalizeRequestStatus, type StaffRequestRecord } from './requests';

export interface EngineerLoadRow {
  staffId: string;
  staffName: string;
  activeRequests: number;
  activePositions: number;
  overdueRequests: number;
  decidedInPeriod: number;
}

export interface PilotSummary {
  period: { from: string; to: string };
  eventsCount: number;
  requests: { total: number; active: number; closed: number };
  checks: { total: number; autoCount: number; manualCount: number; autoSharePct: number; manualSharePct: number };
  sla: { overdueCount: number; overdueSharePct: number };
  decisions: {
    total: number;
    verified: number;
    corrected: number;
    rejected: number;
    correctedSharePct: number;
    rejectedSharePct: number;
    correctedOrRejectedSharePct: number;
  };
  results: { published: number; approved: number; returned: number; approvedSharePct: number; returnedSharePct: number };
  engineers: EngineerLoadRow[];
}

export interface SummaryInput {
  fromMs: number;
  toMs: number;
  nowMs: number;
  events: readonly AuditEvent[];
  requests: readonly StaffRequestRecord[];
  positions: readonly StaffPositionRecord[];
  settings: PortalSettings;
}

const DAY_MS = 24 * 60 * 60 * 1000;

function pct(part: number, whole: number): number {
  if (whole <= 0) return 0;
  return Math.round((part / whole) * 1000) / 10;
}

function inRange(iso: string | undefined, fromMs: number, toMs: number): boolean {
  if (!iso) return false;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) && ms >= fromMs && ms <= toMs;
}

function eventTargetStatus(ev: AuditEvent): string | undefined {
  if (!ev.after || typeof ev.after !== 'object') return undefined;
  const st = (ev.after as Record<string, unknown>).status;
  return typeof st === 'string' ? st : undefined;
}

function parseDateParam(raw: string | null, endOfDay: boolean): number | null {
  if (!raw || !raw.trim()) return null;
  const v = raw.trim();
  const ms = /^\d{4}-\d{2}-\d{2}$/.test(v)
    ? Date.parse(`${v}T${endOfDay ? '23:59:59.999' : '00:00:00.000'}Z`)
    : Date.parse(v);
  return Number.isFinite(ms) ? ms : Number.NaN;
}

export function computePilotSummary(input: SummaryInput): PilotSummary {
  const { fromMs, toMs, nowMs, events, requests, positions, settings } = input;
  const periodEvents = events.filter((e) => inRange(e.at, fromMs, toMs));

  const periodReqIds = new Set<string>();
  const overdueReqIds = new Set<string>();
  const queuedPosIds = new Set<string>();
  const selfPosIds = new Set<string>();
  const decidedInPeriodByStaff = new Map<string, { name: string; count: number }>();

  let verified = 0;
  let corrected = 0;
  let rejected = 0;
  let published = 0;
  let approved = 0;
  let returned = 0;

  for (const ev of periodEvents) {
    if (ev.entityKind === 'request') periodReqIds.add(ev.entityId);
    if (ev.action === 'sla.overdue') overdueReqIds.add(ev.entityId);
    else if (ev.action === 'request.published') published += 1;
    else if (ev.action === 'result.approved' || ev.action === 'request.approved') approved += 1;
    else if (ev.action === 'result.returned' || ev.action === 'request.returned') returned += 1;

    const toStatus = eventTargetStatus(ev);
    if (ev.action === 'position.queued' || (ev.entityKind === 'position' && toStatus === 'queued')) queuedPosIds.add(ev.entityId);
    if (ev.entityKind === 'position' && ev.resolutionLevel === 'self') selfPosIds.add(ev.entityId);

    if (ev.entityKind === 'position' && (toStatus === 'verified' || toStatus === 'corrected' || toStatus === 'rejected')) {
      if (toStatus === 'verified') verified += 1;
      else if (toStatus === 'corrected') corrected += 1;
      else rejected += 1;
      if (ev.actorId && ev.actorId !== 'system') {
        const cur = decidedInPeriodByStaff.get(ev.actorId) ?? { name: ev.actorName || ev.actorId, count: 0 };
        cur.count += 1;
        decidedInPeriodByStaff.set(ev.actorId, cur);
      }
    }
  }

  for (const r of requests) {
    if (inRange(r.submittedAt ?? r.updatedAt, fromMs, toMs)) periodReqIds.add(r.id);
  }

  let activeReqCount = 0;
  let closedReqCount = 0;
  const engMap = new Map<string, EngineerLoadRow>();
  const ensureEng = (staffId: string, staffName: string): EngineerLoadRow => {
    let row = engMap.get(staffId);
    if (!row) {
      row = {
        staffId,
        staffName: staffName || staffId,
        activeRequests: 0,
        activePositions: 0,
        overdueRequests: 0,
        decidedInPeriod: decidedInPeriodByStaff.get(staffId)?.count ?? 0,
      };
      engMap.set(staffId, row);
    }
    return row;
  };

  for (const r of requests) {
    const st = normalizeRequestStatus(r);
    const active = isActiveRequestStatus(st) && st !== 'pending_confirmation';
    const isClosed = st === 'approved' || st === 'closed';
    const sla = buildStaffSlaView(ensureStatusHistory(r, nowMs), nowMs, r.settingsSnapshot ?? settings);
    if (periodReqIds.has(r.id)) {
      if (active) activeReqCount += 1;
      if (isClosed) closedReqCount += 1;
      if (sla.band === 'red') overdueReqIds.add(r.id);
    }
    if (active && r.assignedStaffId) {
      const row = ensureEng(r.assignedStaffId, r.assignedStaffName ?? r.assignedStaffId);
      row.activeRequests += 1;
      if (sla.band === 'red') row.overdueRequests += 1;
    }
  }

  const periodPositions = positions.filter((p) => (p.requestId ? periodReqIds.has(p.requestId) : false));
  for (const p of positions) {
    const pst = normalizePositionStatus(p);
    if ((pst === 'queued' || pst === 'in_review') && p.takenByStaffId) {
      ensureEng(p.takenByStaffId, p.takenByStaffName ?? p.takenByStaffId).activePositions += 1;
    }
  }
  for (const [staffId, info] of decidedInPeriodByStaff) ensureEng(staffId, info.name);

  let manualCount = 0;
  let autoCount = 0;
  for (const p of periodPositions) {
    const pst = normalizePositionStatus(p);
    const isManual =
      queuedPosIds.has(p.id) ||
      p.verificationDecision?.decision === 'engineer' ||
      pst === 'queued' || pst === 'in_review' || pst === 'verified' || pst === 'corrected' || pst === 'rejected';
    if (isManual) manualCount += 1;
    else autoCount += 1;
  }
  if (periodPositions.length === 0) {
    manualCount = queuedPosIds.size;
    autoCount = selfPosIds.size;
  }

  const checksTotal = autoCount + manualCount;
  const decisionsTotal = verified + corrected + rejected;
  const requestsTotal = periodReqIds.size;
  const slaBase = closedReqCount > 0 ? closedReqCount : requestsTotal;

  const engineers = [...engMap.values()].sort(
    (a, b) => b.activeRequests - a.activeRequests || b.activePositions - a.activePositions || a.staffName.localeCompare(b.staffName, 'ru'),
  );

  return {
    period: { from: new Date(fromMs).toISOString(), to: new Date(toMs).toISOString() },
    eventsCount: periodEvents.length,
    requests: { total: requestsTotal, active: activeReqCount, closed: closedReqCount },
    checks: { total: checksTotal, autoCount, manualCount, autoSharePct: pct(autoCount, checksTotal), manualSharePct: pct(manualCount, checksTotal) },
    sla: { overdueCount: overdueReqIds.size, overdueSharePct: pct(overdueReqIds.size, slaBase) },
    decisions: {
      total: decisionsTotal, verified, corrected, rejected,
      correctedSharePct: pct(corrected, decisionsTotal),
      rejectedSharePct: pct(rejected, decisionsTotal),
      correctedOrRejectedSharePct: pct(corrected + rejected, decisionsTotal),
    },
    results: { published, approved, returned, approvedSharePct: pct(approved, published), returnedSharePct: pct(returned, published) },
    engineers,
  };
}

export function handleStaffSummary(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  _actor: StaffActor,
  ctx: StaffContext,
): void {
  if (req.method !== 'GET') {
    sendStaffJson(res, 405, { ok: false, code: 'METHOD_NOT_ALLOWED', message: 'Ожидается GET.' });
    return;
  }
  const nowMs = ctx.now ? ctx.now() : Date.now();
  const parsedFrom = parseDateParam(url.searchParams.get('from'), false);
  const parsedTo = parseDateParam(url.searchParams.get('to'), true);
  if (Number.isNaN(parsedFrom) || Number.isNaN(parsedTo)) {
    sendStaffJson(res, 400, { ok: false, code: 'VALIDATION', message: 'Неверный формат дат from/to.' });
    return;
  }
  const toMs = parsedTo ?? nowMs;
  const fromMs = parsedFrom ?? toMs - 28 * DAY_MS;
  if (fromMs > toMs) {
    sendStaffJson(res, 400, { ok: false, code: 'VALIDATION', message: 'Дата from не может быть позже to.' });
    return;
  }
  const db = getDb();
  const summary = computePilotSummary({
    fromMs, toMs, nowMs,
    events: eventLog.snapshot(),
    requests: db.requests as StaffRequestRecord[],
    positions: db.positions as StaffPositionRecord[],
    settings: ctx.settingsStore.get(),
  });
  sendStaffJson(res, 200, { ok: true, summary });
}
