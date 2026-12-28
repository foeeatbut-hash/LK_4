import type { Express, Request, Response } from 'express';
import { getPrisma, sendError } from '../context.js';
import { assertGlobalFamily, catalogAllowed, catalogFailure, catalogGrants, type CatalogAction } from '../catalogWorkspace.js';
interface Deps { ensure: (db: any) => Promise<void>; read: (db: any) => Promise<any>; can: (user: any, feature: string) => boolean }
const actor = (req: Request) => (req as any).authUser;
/** Права на справочник, проверка обучения подбора и возврат шаблона бланка. Встраивается раньше маршрутов catalog.ts. */
export function registerCatalogWorkspaceRoutes(app: Express, deps: Deps) {
  const handle = (fn: (req: Request, res: Response, db: any) => Promise<any>) => async (req: Request, res: Response) => {
    try { if (!actor(req)?.id) return res.status(401).json({ error: 'Нужно войти в программу' }); const db = getPrisma(); await deps.ensure(db); await fn(req, res, db); }
    catch (e: any) { sendError(res, e, e?.status || (e?.code === 'P2002' ? 409 : 500)); }
  };
  app.get('/api/catalog/rights', handle(async (req, res, db) => {
    const user = actor(req), grants = (await catalogGrants(db)).filter((g) => g.userId === user.id);
    const allowed = async (action: CatalogAction) => await catalogAllowed(db, user, action, {}, deps.can) || grants.some((g) => g.action === action);
    res.json({ edit: await allowed('edit'), import: await allowed('import') });
  }));
  app.post('/api/catalog/learn', async (req, res, next) => {
    try {
      const db = getPrisma(); await deps.ensure(db);
      if (!await catalogAllowed(db, actor(req), 'edit', { classId: req.body?.classId }, deps.can)) catalogFailure(403, 'Общие правила подбора меняет редактор каталога');
      const family = (await deps.read(db)).families.find((f: any) => f.id === req.body?.familyId && f.classId === req.body?.classId);
      if (!family) catalogFailure(400, 'Опубликованная модель не найдена');
      next();
    } catch (e: any) { sendError(res, e, e.status || 500); }
  });
  app.post('/api/catalog/revisions/:id/restore', handle(async (req, res, db) => {
    const rev = await db.catalogRevision.findUnique({ where: { id: String(req.params.id) } });
    if (rev?.entity !== 'template') catalogFailure(404, 'Снимок шаблона не найден');
    const snapshot = JSON.parse(rev.snapshotJson);
    const current = await db.blankTemplate.findUnique({ where: { id: rev.entityId } });
    if (!deps.can(actor(req), 'blanks.manage') || (snapshot.scope === 'PERSONAL' && snapshot.ownerId !== actor(req).id) || (current?.scope === 'PERSONAL' && current.ownerId !== actor(req).id)) catalogFailure(403, 'Нет права восстановления шаблона');
    if (!snapshot.layoutJson) catalogFailure(400, 'Снимок шаблона не содержит данных');
    const { id, createdAt, updatedAt, ...fields } = snapshot;
    await db.$transaction(async (tx: any) => {
      if (current) await tx.catalogRevision.create({ data: { entity: 'template', entityId: id, action: 'restore', snapshotJson: JSON.stringify(current), userId: actor(req).id } });
      await tx.blankTemplate.upsert({ where: { id }, create: { id, ...fields }, update: fields });
    });
    res.json({ ok: true, id });
  }));
  app.delete('/api/catalog/learn/:id', handle(async (req, res, db) => {
    const row = await db.catalogLearn.findUnique({ where: { id: String(req.params.id) } });
    if (row) await assertGlobalFamily(db, 'family', row.familyId);
    if (row && !await catalogAllowed(db, actor(req), 'edit', { classId: row.classId }, deps.can)) catalogFailure(403, 'Общие правила подбора меняет редактор каталога');
    if (row) await db.catalogLearn.delete({ where: { id: row.id } }); res.json({ ok: true });
  }));
}
