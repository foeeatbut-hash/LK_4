import type { Express, Request, Response } from 'express';
import { broadcast, getPrisma, sendError } from '../context.js';
import { isPrivilegedUser } from '../accessPolicy.js';
import { sendGuardRefusal, sendRecordGone } from '../versionGuard.js';
import { canSeeProject } from './members.js';
import {
  CardRefusal, createParam, projectCard, projectParams, projectHistory, saveProjectCard, updateParam, type CardActor, type ParamInput,
} from '../projectCard.js';
import { withCodeChange } from '../tags/service.js';
import type { ProjectCardChanges } from '../../shared/projectCard.js';

/**
 * Карточка проекта и параметры, которые заводит администратор (server/projectCard.ts). Видимость проекта в адресе
 * проверяет общий страж registerProjectEntityGuard, право записи — шлюз permRoutes.ts и `enforce`.
 */

type Enforce = (req: Request, res: Response, feature: string) => Promise<boolean>;

/** Карточка, параметры или сам проект изменились: окна перечитывают. */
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

/** Состав параметров проекта ведёт администратор, а значения в карточке — каждый, кто правит проекты */
function assertAdmin(req: Request): void {
  if (!isPrivilegedUser((req as any).authUser)) throw new CardRefusal(403, 'ADMIN_ONLY', 'Параметры проекта настраивает администратор');
}

function paramInput(body: any): ParamInput {
  const { title, type, unit, options, value, archived } = body || {};
  if (value !== undefined && (typeof value !== 'object' || !value || typeof value.value !== 'string')) throw new CardRefusal(400, 'PROJECT_FIELD_INVALID', 'Значение не прочитано');
  return Object.fromEntries(Object.entries({ title, type, unit, options, value, archived }).filter(([, v]) => v !== undefined));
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
    const saved = await withCodeChange(projectId, 'code' in changes, () => saveProjectCard(getPrisma(), {
      projectId, changes: changes as ProjectCardChanges, actor: cardActor(req),
      codeTaken: req.body?.duplicateCode === 'allow' ? undefined : (twin, code) => codeTakenText(req, twin, code),
    }));
    if (!saved) return sendRecordGone(res, 'project');
    announceProject(projectId);
    res.json(await projectCard(getPrisma(), projectId));
  }));

  // Все параметры администратора, вместе с убранными: из них настройка и состоит
  app.get('/api/projects/:projectId/params', route(async (req, res) => res.json({ params: await projectParams(getPrisma(), req.params.projectId) })));

  app.post('/api/projects/:projectId/params', route(async (req, res) => {
    if (!(await enforce(req, res, 'project.manage'))) return;
    assertAdmin(req);
    const param = await createParam(getPrisma(), req.params.projectId, paramInput(req.body), cardActor(req));
    announceProject(req.params.projectId);
    res.json({ param });
  }));

  app.put('/api/projects/:projectId/params/:id', route(async (req, res) => {
    if (!(await enforce(req, res, 'project.manage'))) return;
    assertAdmin(req);
    if (!Number.isInteger(req.body?.rev)) throw new CardRefusal(400, 'PROJECT_FIELD_INVALID', 'Не указано, какую запись параметра правят');
    const param = await updateParam(getPrisma(), req.params.projectId, req.params.id, req.body.rev, paramInput(req.body), cardActor(req));
    announceProject(req.params.projectId);
    res.json({ param });
  }));
}
