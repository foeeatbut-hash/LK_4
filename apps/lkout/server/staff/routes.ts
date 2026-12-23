import { handleStaffSummary } from './summary';
// Единый маршрутизатор внутреннего входа /api/staff/* (R05).
import type { IncomingMessage, ServerResponse } from 'node:http';
import { requireService } from '../service/keys';
import { handleStaffEvents, sendStaffJson, type StaffContext } from './events';
import { handleStaffQueue } from './queue';
import { handleStaffRequests } from './requests';
import { handleStaffPositions } from './positions';
import { handleStaffAccessRoute, handleStaffRepLinksRoute } from './access';
import { handleStaffSettings } from './settings';
import { handleStaffThreads } from './threads';

export async function handleStaffRoutes(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  ctx: StaffContext,
): Promise<boolean> {
  if (!url.pathname.startsWith('/api/staff/')) return false;

  const verified = requireService('lkin_to_lkout', ctx.serviceKeyStore, req, res);
  if (!verified) return true;

  if (verified.actor.kind !== 'staff') {
    sendStaffJson(res, 403, {
      ok: false,
      code: 'FORBIDDEN',
      message: 'Внутренние маршруты /api/staff/* доступны только от имени сотрудника ВЕЗА.',
    });
    return true;
  }

  const actor = verified.actor;

  if (url.pathname === '/api/staff/queue') {
    handleStaffQueue(req, res, url, actor, ctx);
    return true;
  }
  if (url.pathname === '/api/staff/requests' || url.pathname.startsWith('/api/staff/requests/')) {
    await handleStaffRequests(req, res, url, actor, ctx);
    return true;
  }
  if (url.pathname === '/api/staff/threads' || url.pathname.startsWith('/api/staff/threads/')) {
    await handleStaffThreads(req, res, url, actor, ctx);
    return true;
  }
  if (url.pathname.startsWith('/api/staff/positions/')) {
    await handleStaffPositions(req, res, url, actor, ctx);
    return true;
  }
  if (url.pathname === '/api/staff/access' || url.pathname.startsWith('/api/staff/access/')) {
    await handleStaffAccessRoute(req, res, url, actor, ctx);
    return true;
  }
  if (url.pathname === '/api/staff/rep-links' || url.pathname.startsWith('/api/staff/rep-links/')) {
    await handleStaffRepLinksRoute(req, res, url, actor, ctx);
    return true;
  }
  if (url.pathname === '/api/staff/settings') {
    await handleStaffSettings(req, res, actor, ctx);
    return true;
  }
  if (url.pathname === '/api/staff/summary') { handleStaffSummary(req, res, url, actor, ctx); return true; }
  if (url.pathname === '/api/staff/events') {
    handleStaffEvents(req, res, url);
    return true;
  }

  sendStaffJson(res, 404, { ok: false, code: 'NOT_FOUND', message: 'Нет такого адреса.' });
  return true;
}
