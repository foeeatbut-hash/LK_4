import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_PORTAL_SETTINGS } from '@veza/core';
import type { AuditEvent } from '../src/types/domain';
import type { StaffPositionRecord } from './staff/positions';
import type { StaffRequestRecord } from './staff/requests';
import { computePilotSummary } from './staff/summary';

function ev(partial: Partial<AuditEvent> & Pick<AuditEvent, 'id' | 'at' | 'entityKind' | 'entityId' | 'action'>): AuditEvent {
  return {
    actorId: 's-eng-1',
    actorName: 'Петров А.',
    actorRole: 'veza_engineer',
    summary: partial.action,
    visibility: 'all',
    readBy: [],
    ...partial,
  };
}

test('R13: computePilotSummary считает заявки, доли проверок, SLA, решения, результаты и нагрузку', () => {
  const fromMs = Date.parse('2026-11-01T00:00:00Z');
  const toMs = Date.parse('2026-11-27T23:59:59Z');
  const nowMs = Date.parse('2026-11-27T12:00:00Z');

  const requests = [
    {
      id: 'req-1', projectId: 'p1', code: 'З-1', title: 'Приточка', status: 'approved', coreStatus: 'approved',
      submittedAt: '2026-11-10T09:00:00Z', updatedAt: '2026-11-11T10:00:00Z',
      assignedStaffId: 's-eng-1', assignedStaffName: 'Петров А.',
      statusHistory: [{ at: Date.parse('2026-11-10T09:00:00Z'), status: 'approved' }],
    },
    {
      id: 'req-2', projectId: 'p1', code: 'З-2', title: 'Дымоудаление', status: 'accepted', coreStatus: 'accepted',
      submittedAt: '2026-11-20T09:00:00Z', updatedAt: '2026-11-20T10:00:00Z',
      assignedStaffId: 's-eng-1', assignedStaffName: 'Петров А.',
      statusHistory: [{ at: Date.parse('2026-11-20T09:00:00Z'), status: 'accepted' }],
    },
  ] as unknown as StaffRequestRecord[];

  const positions = [
    { id: 'pos-1', requestId: 'req-1', coreStatus: 'auto_ok' },
    { id: 'pos-2', requestId: 'req-1', coreStatus: 'verified' },
    { id: 'pos-3', requestId: 'req-1', coreStatus: 'corrected' },
    { id: 'pos-4', requestId: 'req-2', coreStatus: 'in_review', takenByStaffId: 's-eng-1', takenByStaffName: 'Петров А.' },
  ] as unknown as StaffPositionRecord[];

  const events: AuditEvent[] = [
    ev({ id: 'e1', at: '2026-11-10T09:05:00Z', entityKind: 'position', entityId: 'pos-2', action: 'position.queued' }),
    ev({ id: 'e2', at: '2026-11-10T10:00:00Z', entityKind: 'position', entityId: 'pos-2', action: 'position.decided', after: { status: 'verified' } }),
    ev({ id: 'e3', at: '2026-11-10T11:00:00Z', entityKind: 'position', entityId: 'pos-3', action: 'position.decided', after: { status: 'corrected' } }),
    ev({ id: 'e4', at: '2026-11-10T12:00:00Z', entityKind: 'position', entityId: 'pos-5', action: 'position.decided', after: { status: 'rejected' } }),
    ev({ id: 'e5', at: '2026-11-10T13:00:00Z', entityKind: 'request', entityId: 'req-1', action: 'request.published' }),
    ev({ id: 'e6', at: '2026-11-11T09:00:00Z', entityKind: 'request', entityId: 'req-1', action: 'result.approved' }),
  ];

  const summary = computePilotSummary({ fromMs, toMs, nowMs, events, requests, positions, settings: DEFAULT_PORTAL_SETTINGS });
  assert.equal(summary.requests.total, 2);
  assert.equal(summary.checks.autoCount, 1);
  assert.equal(summary.checks.manualCount, 3);
  assert.equal(summary.decisions.verified, 1);
  assert.equal(summary.decisions.corrected, 1);
  assert.equal(summary.decisions.rejected, 1);
  assert.equal(summary.results.published, 1);
  assert.equal(summary.results.approved, 1);
  assert.equal(summary.results.approvedSharePct, 100);
  assert.equal(summary.engineers.length, 1);
  assert.equal(summary.engineers[0]!.activeRequests, 1);
  assert.equal(summary.engineers[0]!.activePositions, 1);
  assert.equal(summary.engineers[0]!.decidedInPeriod, 3);
});
