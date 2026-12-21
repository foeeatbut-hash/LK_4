// Очередь заявок для сотрудников ВЕЗА: GET /api/staff/queue (R05).
import type { IncomingMessage, ServerResponse } from 'node:http';
import { externalRequestLabel, isActiveRequestStatus } from '@veza/core';
import { getDb } from '../../src/api/mockDb';
import { buildStaffSlaView } from '../sla/watch';
import { sendStaffJson, type StaffActor, type StaffContext } from './events';
import { normalizePositionStatus, type StaffPositionRecord } from './positions';
import { computeRequestAllowed, ensureStatusHistory, normalizeRequestStatus, type StaffRequestRecord } from './requests';

export function handleStaffQueue(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  actor: StaffActor,
  ctx: StaffContext,
): void {
  if (req.method !== 'GET') {
    sendStaffJson(res, 405, { ok: false, code: 'METHOD_NOT_ALLOWED', message: 'Ожидается GET.' });
    return;
  }

  const filter = (url.searchParams.get('filter') ?? 'all').trim();
  const eqClass = (url.searchParams.get('class') ?? '').trim().toLowerCase();
  const q = (url.searchParams.get('q') ?? '').trim().toLowerCase();
  const db = getDb();
  const nowMs = ctx.now ? ctx.now() : Date.now();

  let cards = (db.requests as StaffRequestRecord[])
    .filter((r) => {
      const st = normalizeRequestStatus(r);
      return isActiveRequestStatus(st) && st !== 'pending_confirmation';
    })
    .map((r) => {
      const status = normalizeRequestStatus(r);
      const proj = db.projects.find((p) => p.id === r.projectId);
      const positions = (db.positions as StaffPositionRecord[]).filter((p) => p.requestId === r.id);
      const positionCounts: Record<string, number> = {};
      for (const p of positions) {
        const pst = normalizePositionStatus(p);
        positionCounts[pst] = (positionCounts[pst] ?? 0) + 1;
      }
      const sla = buildStaffSlaView(
        ensureStatusHistory(r, nowMs),
        nowMs,
        r.settingsSnapshot ?? ctx.settingsStore.get(),
      );
      return {
        requestId: r.id,
        code: r.code,
        title: r.title,
        projectId: r.projectId,
        projectName: proj?.name ?? '',
        orgId: proj?.orgId ?? '',
        orgName: db.organizations.find((o) => o.id === proj?.orgId)?.name ?? '',
        status,
        externalLabel: externalRequestLabel(status),
        turn: status === 'waiting_designer' || status === 'published' ? 'designer' : 'veza',
        sla,
        assignedStaffId: r.assignedStaffId ?? null,
        assignedStaffName: r.assignedStaffName ?? null,
        positionCounts,
        allowed: computeRequestAllowed(status, actor),
        mineByPosition: positions.some(
          (p) => normalizePositionStatus(p) === 'in_review' && p.takenByStaffId === actor.staffId,
        ),
        classes: [...new Set(positions.map((p) => String(p.kind ?? '').toLowerCase()).filter(Boolean))],
      };
    });

  if (filter === 'mine') {
    // «Мои»: назначенные мне и те, где у меня есть позиции в проверке.
    cards = cards.filter((c) => c.assignedStaffId === actor.staffId || c.mineByPosition);
  } else if (filter === 'unassigned') {
    cards = cards.filter((c) => !c.assignedStaffId);
  } else if (filter === 'overdue') {
    cards = cards.filter((c) => c.sla.band === 'red' && c.sla.state !== 'paused');
  }
  if (eqClass) {
    cards = cards.filter((c) => c.classes.includes(eqClass));
  }
  if (q) {
    cards = cards.filter(
      (c) =>
        c.title.toLowerCase().includes(q) ||
        c.code.toLowerCase().includes(q) ||
        c.projectName.toLowerCase().includes(q) ||
        c.orgName.toLowerCase().includes(q),
    );
  }

  // Сначала просроченные, потом по сроку; заявки на паузе (ход у проектировщика) — в конце.
  const rank = (c: (typeof cards)[number]) => (c.sla.state === 'paused' ? 2 : c.sla.band === 'red' ? 0 : 1);
  cards.sort((a, b) => {
    if (rank(a) !== rank(b)) return rank(a) - rank(b);
    const da = a.sla.deadlineUtc ? Date.parse(a.sla.deadlineUtc) : Number.MAX_SAFE_INTEGER;
    const dbTime = b.sla.deadlineUtc ? Date.parse(b.sla.deadlineUtc) : Number.MAX_SAFE_INTEGER;
    return da - dbTime;
  });

  sendStaffJson(res, 200, { ok: true, items: cards });
}
