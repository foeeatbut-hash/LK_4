import type { Express, Request, Response } from 'express';
import { getPrisma, resolveProjectId, sendError } from '../context.js';
import { searchProject, searchSlice } from '../projectSearch.js';

/** Общий поиск (Ctrl+K) */
export function registerProjectSearchRoutes(app: Express): void {
  app.get('/api/search', async (req: Request, res: Response) => {
    try {
      const q = String(req.query.q || '');
      const projectId = q.trim().length < 2 ? '' : await resolveProjectId(req.query.projectId as string);
      if (!projectId) return res.json({ hits: [] });
      res.json({ hits: searchProject(await searchSlice(getPrisma(), projectId, String((req as any).authUser?.id || '')), q) });
    } catch (err: any) { sendError(res, err); }
  });
}
