import type { Express, Request, Response } from 'express';
import { pack } from '../../equipment/units/wire.js';
import { AppError, getPrisma, sendError } from '../context.js';
import { cleanChanges, fromFiles, readRows, saveChanges } from '../equipment/store.js';
import { cardActor } from './projectCard.js';

/**
 * Программа «Оборудование». Видимость проекта проверяет общий страж
 * registerProjectEntityGuard, право «Правка характеристик» — permRoutes.
 */
export interface EquipmentDeps { enforce: (req: Request, res: Response, feature: string) => Promise<boolean> }
const keysOf = (x: unknown): string[] => (Array.isArray(x) ? [...new Set(x.filter((k): k is string => typeof k === 'string' && !!k))] : []);

export function registerEquipmentRoutes(app: Express, deps: EquipmentDeps): void {
  app.get('/api/projects/:projectId/equipment', async (req, res) => {
    try {
      const only = req.query.keys === undefined ? null : new Set(String(req.query.keys).split(','));
      const rows = await readRows(getPrisma(), req.params.projectId);
      res.json(pack(only ? rows.filter((r) => only.has(r.key)) : rows));
    } catch (e) { sendError(res, e); }
  });

  app.post('/api/projects/:projectId/equipment/changes', async (req, res) => {
    try {
      const { projectId } = req.params;
      if (!(await getPrisma().project.findUnique({ where: { id: projectId }, select: { id: true } }))) throw new AppError(404, 'Проекта больше нет');
      const give = keysOf(req.body?.give), drop = keysOf(req.body?.drop);
      const changes = Array.isArray(req.body?.changes) && !req.body.changes.length && (give.length || drop.length) ? [] : cleanChanges(req.body?.changes);
      if (fromFiles(changes) && !(await deps.enforce(req, res, 'equipment.import'))) return;
      res.json(await saveChanges(projectId, { changes, give, drop, op: String(req.body?.op || '').slice(0, 40) }, cardActor(req)));
    } catch (e) { sendError(res, e); }
  });
}
