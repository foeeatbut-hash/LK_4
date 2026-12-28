/**
 * Выгрузка JSON для UniTR: настройки, выбранные решения и отметки о выгрузке (e3/jsonSettings.ts).
 *
 * Одна настройка на проект (`e3_json:<проект>`). Файлы собирает окно: данные те же, что на экране, и
 * человек видит ровно то, что уйдёт. Менять запись и отмечать выгрузку может только тот, у кого есть
 * право `e3.export`.
 */
import type { Express, Request, Response } from 'express';
import { applyJsonPatch, readJsonDoc, type JsonDoc } from '../../e3/jsonSettings.js';
import { isPrivilegedUser } from '../accessPolicy.js';
import { catalogSettingRaw, claimCatalogSetting } from '../catalogWorkspace.js';
import { broadcast, getPrisma, sendError } from '../context.js';
import { canSeeProject } from './members.js';

const CONFLICT = 'Настройки выгрузки прямо сейчас меняет коллега. Повторите';
const keyOf = (projectId: string) => `e3_json:${projectId}`;

/** `canUseProject` подменяется только в проверке */
export function registerE3JsonRoutes(
  app: Express, can: (user: any, feature: string) => boolean,
  deps: { canUseProject?: (user: any, projectId: string) => Promise<boolean> } = {},
): void {
  const canUseProject = deps.canUseProject || (async (user: any, projectId: string) => canSeeProject(String(user?.id || ''), projectId, isPrivilegedUser(user)));
  const handle = (write: boolean, fn: (projectId: string, req: Request, user: any, db: any) => Promise<JsonDoc | { error: string }>) => async (req: Request, res: Response) => {
    try {
      const user = (req as any).authUser, projectId = String(req.params.projectId || '');
      if (!user?.id) return res.status(401).json({ error: 'Нужно войти в программу' });
      if (!projectId || projectId.length > 100) return res.status(400).json({ error: 'Не указан проект' });
      if (write && !can(user, 'e3.export')) return res.status(403).json({ error: 'Нужно право «Выгрузка в E3»' });
      if (!(await canUseProject(user, projectId))) return res.status(403).json({ error: 'Нет доступа к проекту. Попросите добавить вас в состав.' });
      const out = await fn(projectId, req, user, getPrisma());
      res.status('error' in out ? 400 : 200).json(out);
    } catch (e: any) { sendError(res, e, e?.status || 500); }
  };

  app.get('/api/projects/:projectId/e3-json', handle(false, async (projectId, _req, _user, db) => {
    const raw = await catalogSettingRaw(db, keyOf(projectId));
    return readJsonDoc(raw ? JSON.parse(raw) : null);
  }));

  app.patch('/api/projects/:projectId/e3-json', handle(true, async (projectId, req, user, db) => {
    // Правки разных узлов сходятся сами: не успели записать раньше коллеги — кладём свою поверх его записи
    for (let turn = 0; ; turn++) {
      const raw = await catalogSettingRaw(db, keyOf(projectId));
      const next = applyJsonPatch(readJsonDoc(raw ? JSON.parse(raw) : null), req.body, { by: String(user.name || user.symbol || 'Сотрудник'), at: new Date().toISOString() });
      if ('error' in next) return next;
      try { await claimCatalogSetting(db, keyOf(projectId), raw, next.doc, CONFLICT); } catch (e: any) { if (e?.status !== 409 || turn >= 20) throw e; await new Promise((r) => setTimeout(r, Math.random() * 20 * (turn + 1))); continue; }
      broadcast('e3:changed', { entity: 'json', projectId });
      return next.doc;
    }
  }));
}
