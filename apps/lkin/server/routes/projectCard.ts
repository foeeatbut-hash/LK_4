import type { Express, Request, Response } from 'express';
import { broadcast, getPrisma, sendError } from '../context.js';
import { isPrivilegedUser } from '../accessPolicy.js';
import { sendGuardRefusal, sendRecordGone } from '../versionGuard.js';
import { canSeeProject } from './members.js';
import {
  CardRefusal, createOwnField, ownFields, projectCard, projectFieldSpecs, projectHistory, saveProjectCard, updateOwnField, type CardActor,
} from '../projectCard.js';
import type { ProjectCardChanges } from '../../shared/projectCard.js';

/**
 * Карточка проекта и свои поля отдела (server/projectCard.ts). Видимость проекта в адресе
 * проверяет общий страж registerProjectEntityGuard, право записи — шлюз permRoutes.ts и `enforce`.
 */

type Enforce = (req: Request, res: Response, feature: string) => Promise<boolean>;

/** Карточка, свои поля или сам проект изменились: окна перечитывают. Пустой номер — перемена касается всех проектов */
export const announceProject = (projectId: string): void => broadcast('project:changed', { projectId });

export const cardActor = (req: Request): CardActor => {
  const me = (req as any).authUser;
  return { id: me?.id ? String(me.id) : null, name: String(me?.name || me?.symbol || '') };
};

/** Название закрытого проекта не раскрываем: достаточно того, что код занят */
export async function codeTakenText(req: Request, twin: { id: string; name: string }, code: string): Promise<string> {
  const me = (req as any).authUser;
  return await canSeeProject(me?.id || '', twin.id, isPrivilegedUser(me)) ? `Код «${code}» уже у проекта «${twin.name}».` : `Код «${code}» уже занят другим проектом.`;
}

export function sendCardRefusal(res: Response, err: any): void {
  if (err instanceof CardRefusal) { res.status(err.status).json({ ...err.body, code: err.code, error: err.message }); return; }
  if (sendGuardRefusal(res, err)) return;
  sendError(res, err);
}

export function registerProjectCardRoutes(app: Express, enforce: Enforce): void {
  const route = (work: (req: Request, res: Response) => Promise<unknown>) => async (req: Request, res: Response) => {
    try { await work(req, res); } catch (err) { sendCardRefusal(res, err); }
  };

  app.get('/api/projects/:projectId/card', route(async (req, res) => {
    const card = await projectCard(getPrisma(), req.params.projectId);
    if (!card) return sendRecordGone(res, 'project');
    return res.json(card);
  }));

  app.get('/api/projects/:projectId/card/history', route(async (req, res) => res.json({ changes: await projectHistory(getPrisma(), req.params.projectId) })));

  app.put('/api/projects/:projectId/card', route(async (req, res) => {
    if (!(await enforce(req, res, 'project.manage'))) return;
    const { projectId } = req.params;
    const changes = req.body?.changes;
    if (!changes || typeof changes !== 'object' || Array.isArray(changes)) throw new CardRefusal(400, 'PROJECT_FIELD_INVALID', 'Нет перечня правок');
    const saved = await saveProjectCard(getPrisma(), {
      projectId, changes: changes as ProjectCardChanges, actor: cardActor(req),
      codeTaken: req.body?.duplicateCode === 'allow' ? undefined : (twin, code) => codeTakenText(req, twin, code),
    });
    if (!saved) return sendRecordGone(res, 'project');
    announceProject(projectId);
    res.json(await projectCard(getPrisma(), projectId));
  }));

  // Перечень полей без значений: из чего собирать шаблон, когда проект ещё не выбран
  app.get('/api/project-fields', route(async (_req, res) => {
    const prisma = getPrisma();
    const specs = await projectFieldSpecs(prisma);
    res.json({ fields: specs.filter((s) => !s.archived).map(({ rev: _r, sort: _s, ...f }) => ({ ...f, key: `project.${f.code}` })), own: await ownFields(prisma) });
  }));

  app.post('/api/project-fields', route(async (req, res) => {
    if (!(await enforce(req, res, 'project.manage'))) return;
    const field = await createOwnField(getPrisma(), req.body || {});
    announceProject('');
    res.json({ field });
  }));

  app.put('/api/project-fields/:id', route(async (req, res) => {
    if (!(await enforce(req, res, 'project.manage'))) return;
    const { rev, title, unit, options, archived } = req.body || {};
    if (!Number.isInteger(rev)) throw new CardRefusal(400, 'PROJECT_FIELD_INVALID', 'Не указано, какую запись поля правят');
    const input = Object.fromEntries(Object.entries({ title, unit, options, archived }).filter(([, v]) => v !== undefined));
    const field = await updateOwnField(getPrisma(), req.params.id, rev, input);
    announceProject('');
    res.json({ field });
  }));
}
