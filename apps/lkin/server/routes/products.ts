/**
 * «Каталог»: записи общей базы и базы проекта (server/products.ts).
 *
 * Читать может каждый, кто видит проект. База проекта меняется по праву «Каталог
 * проекта», общая — по праву «Пополнение общей базы» или «Общая база
 * каталога».
 * Ответ любой записи — свежий список, чтобы окно не собирало его само.
 */
import type { Express, Request, Response } from 'express';
import { AppError, broadcast, getPrisma, sendError } from '../context.js';
import { actorMay, isAdminActor, isRealProjectId } from '../projectAccess.js';
import { canSeeProject, roleGrantsOf } from './members.js';
import { moveToCommon, parseInputs, parseRefs, productRecords, removeProducts, restoreProducts, saveProducts } from '../products.js';
import { sendGuardRefusal } from '../versionGuard.js';

async function projectOf(actor: any, raw: unknown): Promise<string | null> {
  if (!actor?.id) throw new AppError(401, 'Нужно войти в программу');
  if (raw === undefined || raw === null || raw === '') return null;
  if (!isRealProjectId(raw) || String(raw).length > 100) throw new AppError(400, 'Выберите проект');
  const id = String(raw);
  if (!await getPrisma().project.findUnique({ where: { id }, select: { id: true } })) throw new AppError(404, 'Проект не найден');
  if (!await canSeeProject(actor.id, id, isAdminActor(actor))) throw new AppError(403, 'Нет доступа к проекту. Попросите добавить вас в состав.');
  return id;
}

async function rightsOf(actor: any) {
  const may = (feature: string) => actorMay(actor, roleGrantsOf, feature);
  return { common: await may('catalog.manage') || await may('catalog.edit'), project: await may('catalog.project') };
}

export function registerProductRoutes(app: Express) {
  const view = async (actor: any, projectId: string | null) => ({ records: await productRecords(getPrisma(), projectId), can: await rightsOf(actor) });

  app.get('/api/catalog/products', async (req: Request, res: Response) => {
    try { const actor = (req as any).authUser; res.json(await view(actor, await projectOf(actor, req.query.projectId))); }
    catch (err: any) { sendError(res, err); }
  });

  /** projectId — проект, в котором открыт каталог; base — какую базу меняют */
  const write = (needs: 'one' | 'both', fn: (body: any, target: string | null, actorId: string) => Promise<string[] | void>) =>
    async (req: Request, res: Response) => {
      try {
        const actor = (req as any).authUser, projectId = await projectOf(actor, req.body?.projectId), base = req.body?.base, can = await rightsOf(actor);
        if (base !== 'common' && base !== 'project') throw new AppError(400, 'Не указано, какую базу менять');
        if (base === 'project' && !projectId) throw new AppError(400, 'Выберите проект');
        if ((base === 'project' || needs === 'both') && !can.project) throw new AppError(403, 'Нужно право «Каталог проекта». Его выдаёт администратор.');
        if ((base === 'common' || needs === 'both') && !can.common) throw new AppError(403, 'Менять общую базу каталога может тот, у кого есть право «Пополнение общей базы». Его выдаёт администратор.');
        const ids = await fn(req.body, base === 'project' ? projectId : null, actor.id) || [];
        broadcast('catalog:changed', { projectId: base === 'project' && needs === 'one' ? projectId : null });
        res.json({ ...await view(actor, projectId), ids });
      } catch (err: any) { if (!sendGuardRefusal(res, err)) sendError(res, err); }
    };

  app.post('/api/catalog/products/save', write('one', (body, target, actorId) => saveProducts(getPrisma(), target, parseInputs(body.records), actorId)));
  app.post('/api/catalog/products/remove', write('one', (body, target, actorId) => removeProducts(getPrisma(), target, parseRefs(body.records), actorId)));
  app.post('/api/catalog/products/restore', write('one', (body, target, actorId) => restoreProducts(getPrisma(), target, parseRefs(body.records), actorId)));
  app.post('/api/catalog/products/to-common', write('both', (body, target, actorId) => moveToCommon(getPrisma(), target!, parseRefs(body.records)[0], actorId)));
}
