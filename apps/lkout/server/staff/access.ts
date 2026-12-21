// Управление анкетами доступа и ссылками представителей: /api/staff/access/* и /api/staff/rep-links* (R04, R05).
import type { IncomingMessage, ServerResponse } from 'node:http';
import { applyTransition, type RequestStatus } from '@veza/core';
import { getDb } from '../../src/api/mockDb';
import type { UserProfile } from '../../src/types/domain';
import { readStaffJson, recordStaffEvent, sendStaffJson, type StaffActor, type StaffContext } from './events';
import { ensureStatusHistory, normalizeRequestStatus, syncDueAt, type StaffRequestRecord } from './requests';

const LINK_DAYS = [30, 90, 180] as const;

// Координатор и администратор видят и меняют всё; представитель — только свои ссылки и анкеты по ним.
function seesAll(actor: StaffActor): boolean {
  return actor.role === 'coordinator' || actor.role === 'admin';
}

export async function handleStaffRepLinksRoute(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  actor: StaffActor,
  ctx: StaffContext,
): Promise<void> {
  if (url.pathname === '/api/staff/rep-links' && req.method === 'GET') {
    const links = ctx.repLinkStore.listLinks().filter((l) => seesAll(actor) || l.staffId === actor.staffId);
    sendStaffJson(res, 200, { ok: true, links });
    return;
  }
  if (url.pathname === '/api/staff/rep-links' && req.method === 'POST') {
    if (!['representative', 'coordinator', 'admin'].includes(actor.role)) {
      sendStaffJson(res, 403, { ok: false, code: 'FORBIDDEN', message: 'Создавать ссылки может представитель или координатор.' });
      return;
    }
    const body = await readStaffJson<{ region?: string; orgHint?: string; expiresInDays?: number }>(req, res);
    if (!body) return;
    const region = typeof body.region === 'string' ? body.region.trim() : '';
    if (!region || region.length > 120) {
      sendStaffJson(res, 400, { ok: false, code: 'VALIDATION', message: 'Укажите регион (до 120 знаков).' });
      return;
    }
    const orgHint = typeof body.orgHint === 'string' ? body.orgHint.trim() : '';
    if (orgHint.length > 200) {
      sendStaffJson(res, 400, { ok: false, code: 'VALIDATION', message: 'Подсказка организации не длиннее 200 знаков.' });
      return;
    }
    const days = body.expiresInDays ?? 90;
    if (!(LINK_DAYS as readonly number[]).includes(days)) {
      sendStaffJson(res, 400, { ok: false, code: 'VALIDATION', message: 'Срок действия ссылки: 30, 90 или 180 дней.' });
      return;
    }
    const link = ctx.repLinkStore.createLink({
      staffId: actor.staffId,
      staffName: actor.name,
      region,
      orgHint: orgHint || undefined,
      expiresInDays: days,
    });
    ctx.scheduleSave();
    sendStaffJson(res, 200, { ok: true, link });
    return;
  }
  const delMatch = url.pathname.match(/^\/api\/staff\/rep-links\/([^/]+)$/);
  if (delMatch && req.method === 'DELETE') {
    const id = decodeURIComponent(delMatch[1]);
    const existing = ctx.repLinkStore.listLinks().find((l) => l.id === id);
    if (!existing || (!seesAll(actor) && existing.staffId !== actor.staffId)) {
      // Чужую ссылку не раскрываем: для представителя её «нет».
      sendStaffJson(res, 404, { ok: false, code: 'NOT_FOUND', message: 'Ссылка не найдена.' });
      return;
    }
    const revoked = ctx.repLinkStore.revokeLink(id);
    sendStaffJson(res, 200, { ok: true, link: revoked });
    return;
  }
  sendStaffJson(res, 404, { ok: false, code: 'NOT_FOUND', message: 'Нет такого адреса.' });
}

// Заявки пользователя, которые ждут решения по доступу (или остались черновиками).
function requestsOfUser(userId: string, statuses: readonly RequestStatus[]): StaffRequestRecord[] {
  const db = getDb();
  return (db.requests as StaffRequestRecord[]).filter((r) => {
    if (!statuses.includes(normalizeRequestStatus(r))) return false;
    if (r.submittedBy) return r.submittedBy === userId;
    return db.projects.find((p) => p.id === r.projectId)?.ownerUserId === userId;
  });
}

export async function handleStaffAccessRoute(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  actor: StaffActor,
  ctx: StaffContext,
): Promise<void> {
  if (url.pathname === '/api/staff/access' && req.method === 'GET') {
    const raw = url.searchParams.get('status');
    const status = raw === 'pending' || raw === 'confirmed' || raw === 'rejected' ? raw : undefined;
    const applications = ctx.repLinkStore
      .listApplications(status)
      .filter((a) => seesAll(actor) || a.repStaffId === actor.staffId);
    sendStaffJson(res, 200, { ok: true, applications });
    return;
  }
  const match = url.pathname.match(/^\/api\/staff\/access\/([^/]+)\/(confirm|reject)$/);
  if (!match || req.method !== 'POST') {
    sendStaffJson(res, 404, { ok: false, code: 'NOT_FOUND', message: 'Нет такого адреса.' });
    return;
  }
  if (!['admin', 'coordinator', 'representative'].includes(actor.role)) {
    sendStaffJson(res, 403, { ok: false, code: 'FORBIDDEN', message: 'Подтверждать или отклонять доступ может представитель, координатор или администратор.' });
    return;
  }
  const userId = decodeURIComponent(match[1]);
  const action = match[2];
  const db = getDb();
  const user = db.users.find((u) => u.id === userId) as (UserProfile & { accessStatus?: string }) | undefined;
  const application = ctx.repLinkStore.getApplication(userId);
  if (!user) {
    sendStaffJson(res, 404, { ok: false, code: 'NOT_FOUND', message: 'Пользователь не найден.' });
    return;
  }
  if (!seesAll(actor) && (!application || application.repStaffId !== actor.staffId)) {
    sendStaffJson(res, 403, { ok: false, code: 'FORBIDDEN', message: 'Эту анкету обрабатывает представитель по своей ссылке или координатор.' });
    return;
  }
  // Повтор решения — 409. Подтвердить можно ранее отклонённую анкету (ошибка представителя),
  // отклонить — и ждущую, и уже подтверждённую (отзыв доступа).
  if (action === 'confirm' && user.accessStatus === 'confirmed') {
    sendStaffJson(res, 409, { ok: false, code: 'TRANSITION', message: 'Анкета уже подтверждена.' });
    return;
  }
  if (action === 'reject' && user.accessStatus === 'rejected') {
    sendStaffJson(res, 409, { ok: false, code: 'TRANSITION', message: 'Анкета уже отклонена.' });
    return;
  }
  const body = await readStaffJson<{ orgId?: string; newOrg?: { name: string; city: string }; crmId?: string; reason?: string }>(req, res);
  if (!body) return;
  const nowMs = ctx.now ? ctx.now() : Date.now();
  const nowIso = new Date(nowMs).toISOString();

  if (action === 'confirm') {
    const oldOrgId = user.orgId;
    let targetOrg = body.orgId ? db.organizations.find((o) => o.id === body.orgId) : undefined;
    if (body.orgId && !targetOrg) {
      sendStaffJson(res, 404, { ok: false, code: 'NOT_FOUND', message: 'Организация не найдена.' });
      return;
    }
    const newName = typeof body.newOrg?.name === 'string' ? body.newOrg.name.trim() : '';
    if (!targetOrg && body.newOrg !== undefined && !newName) {
      sendStaffJson(res, 400, { ok: false, code: 'VALIDATION', message: 'Укажите название новой организации.' });
      return;
    }
    if (!targetOrg && newName) {
      const city = (body.newOrg?.city ?? '').trim() || '—';
      const pending = oldOrgId?.startsWith('org-pending-') ? db.organizations.find((o) => o.id === oldOrgId) : undefined;
      if (pending) {
        // Временную организацию анкеты делаем настоящей: проекты проектировщика остаются в ней.
        pending.name = newName;
        pending.city = city;
        targetOrg = pending;
      } else {
        targetOrg = { id: `org-${nowMs}`, name: newName, city, isVeza: false };
        db.organizations.push(targetOrg);
      }
    }
    if (targetOrg) {
      user.orgId = targetOrg.id;
      user.orgName = targetOrg.name;
      // Проекты проектировщика переезжают вместе с ним, иначе его заявки не попадут в организацию.
      if (oldOrgId && oldOrgId !== targetOrg.id) {
        for (const p of db.projects) {
          if (p.orgId === oldOrgId && p.ownerUserId === user.id) p.orgId = targetOrg.id;
        }
      }
    }
    user.accessStatus = 'confirmed';
    ctx.repLinkStore.markConfirmed(userId, body.crmId);

    const promotedRequests: string[] = [];
    for (const r of requestsOfUser(userId, ['pending_confirmation'])) {
      const tr = applyTransition(
        { requestId: r.id, projectId: r.projectId, status: 'pending_confirmation', updatedAt: r.updatedAt ?? nowIso },
        { to: 'submitted', actor: { id: actor.staffId, role: 'coordinator' }, at: nowIso },
      );
      if (!tr.ok) continue;
      r.coreStatus = 'submitted';
      (r as { status: string }).status = 'submitted';
      r.submittedAt = nowIso;
      r.updatedAt = nowIso;
      r.turn = 'veza';
      // Срок на принятие начинается с подтверждения, а не с отправки.
      ensureStatusHistory(r, nowMs).push({ at: nowMs, status: 'submitted' });
      syncDueAt(r, nowMs, ctx);
      promotedRequests.push(r.id);
      recordStaffEvent(ctx, tr.event, {
        actorName: actor.name,
        summary: `Заявка ${r.code || r.id} передана в работу после подтверждения доступа`,
      });
    }
    recordStaffEvent(
      ctx,
      {
        type: 'access.confirmed',
        actor: { id: actor.staffId, role: 'coordinator' },
        at: nowIso,
        projectId: '',
        subject: { kind: 'project', id: userId },
        visibility: 'all',
        // Событие видит и проектировщик: номер в CRM сюда не кладём, он хранится в заявке на доступ (repLinkStore)
        payload: { userId, orgId: user.orgId },
      },
      { actorName: actor.name, summary: `Доступ подтверждён: ${user.name}` },
    );
    ctx.sendMail({
      to: user.email,
      subject: 'Доступ в кабинет ВЕЗА подтверждён',
      text: 'Представитель ВЕЗА подтвердил вашу учётную запись. Все ожидавшие заявки переданы в работу.',
    });
    ctx.scheduleSave();
    sendStaffJson(res, 200, { ok: true, userId, promotedRequests });
    return;
  }

  const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
  if (!reason) {
    sendStaffJson(res, 400, { ok: false, code: 'VALIDATION', message: 'Укажите причину отклонения: проектировщик её увидит.' });
    return;
  }
  if (reason.length > 1000) {
    sendStaffJson(res, 400, { ok: false, code: 'VALIDATION', message: 'Причина не длиннее 1000 знаков.' });
    return;
  }
  user.accessStatus = 'rejected';
  ctx.repLinkStore.markRejected(userId, reason);
  ctx.closeAllUserSessions(userId);
  // Закрываем только заявки самого отклонённого пользователя, которые ещё не дошли до инженеров.
  const closedRequests: string[] = [];
  for (const r of requestsOfUser(userId, ['draft', 'pending_confirmation'])) {
    const from = normalizeRequestStatus(r);
    const tr = applyTransition(
      { requestId: r.id, projectId: r.projectId, status: from, updatedAt: r.updatedAt ?? nowIso },
      { to: 'closed', actor: { id: actor.staffId, role: 'coordinator' }, at: nowIso, payload: { reason } },
    );
    if (!tr.ok) continue;
    r.coreStatus = 'closed';
    (r as { status: string }).status = 'closed';
    r.closeReason = reason;
    r.updatedAt = nowIso;
    ensureStatusHistory(r, nowMs).push({ at: nowMs, status: 'closed' });
    delete r.dueAt;
    closedRequests.push(r.id);
    recordStaffEvent(ctx, tr.event, {
      actorName: actor.name,
      summary: `Заявка ${r.code || r.id} закрыта: доступ отклонён`,
    });
  }
  ctx.sendMail({
    to: user.email,
    subject: 'Запрос доступа в кабинет ВЕЗА отклонён',
    text: `Ваш запрос доступа отклонён. Причина: ${reason}`,
  });
  ctx.scheduleSave();
  sendStaffJson(res, 200, { ok: true, userId, closedRequests });
}
