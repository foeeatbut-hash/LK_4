import type { Express, Request, Response } from 'express';
import { broadcast } from '../context.js';
import { docflowScope } from '../docflowScope.js';
import { DocflowPlanError } from '../docflowPlans.js';
import { BindingError, listBindings, createBinding, markObjectGone } from '../docflowBindings.js';

/**
 * Документ объекта программы для панели «Офис» справа (server/docflowBindings.ts).
 * Чтение — docflow.view, привязка и пометка «объект удалён» — docflow.edit
 * (общая таблица server/vdrPermissions.ts и ещё раз docflowScope).
 */
const fail = (res: Response, err: any) => {
  if (err instanceof BindingError || err instanceof DocflowPlanError) return res.status(err.status).json({ error: err.message, ...((err as any).extra || {}) });
  res.status(500).json({ error: err?.message || 'Ошибка привязки документа' });
};

export function registerDocflowBindingRoutes(app: Express): void {
  app.get('/api/docflow/bindings', async (req: Request, res: Response) => {
    try {
      const { projectId, prisma } = await docflowScope(req);
      res.json(await listBindings(prisma, { projectId, program: req.query.program, objectId: req.query.objectId, itemId: req.query.itemId }));
    } catch (err) { fail(res, err); }
  });

  app.post('/api/docflow/bindings', async (req: Request, res: Response) => {
    try {
      const { projectId, actorId, prisma } = await docflowScope(req, 'docflow.edit');
      const answer = await createBinding(prisma, { ...(req.body || {}), projectId }, actorId);
      broadcast('vdr:changed', { projectId });
      res.json(answer);
    } catch (err) { fail(res, err); }
  });

  app.post('/api/docflow/bindings/gone', async (req: Request, res: Response) => {
    try {
      const { projectId, prisma } = await docflowScope(req, 'docflow.edit');
      const answer = await markObjectGone(prisma, { projectId, program: req.body?.program, objectId: req.body?.objectId });
      broadcast('vdr:changed', { projectId });
      res.json(answer);
    } catch (err) { fail(res, err); }
  });
}
