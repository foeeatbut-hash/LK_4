import type { Express, Request, Response } from 'express';
import { getPrisma, broadcast } from '../context.js';
import { actorMay, isAdminActor } from '../projectAccess.js';
import { canSeeProject, roleGrantsOf } from './members.js';
import { itemHistory } from '../docflowHistory.js';
import { RemarkError, listRemarks, addRemarks, updateRemark } from '../docflowRemarks.js';
import { ArchiveError, recordArchive } from '../docflowArchive.js';

/**
 * Строка ВДР: история (смены статуса и выпуски), лист замечаний и архив
 * ревизий (решения владельца 20.12.2026, п. 4, 7, 8). Права — общая таблица
 * server/vdrPermissions.ts: чтение — docflow.view, замечания — docflow.edit
 * (как правка строки), архив — docflow.issue (он часть «Следующей ревизии»);
 * здесь они проверяются ещё раз вместе с доступом к проекту строки.
 */
const actorOf = (req: Request) => (req as any).authUser || null;

async function itemFor(req: Request, right: string) {
  const actor = actorOf(req);
  for (const permission of new Set(['docflow.view', right])) {
    if (!await actorMay(actor, roleGrantsOf, permission)) throw Object.assign(new Error('Недостаточно прав для этого действия документооборота'), { status: 403 });
  }
  const item = await getPrisma().docRegisterItem.findUnique({ where: { id: String(req.params.id) } });
  if (!item) throw Object.assign(new Error('Строка реестра уже удалена'), { status: 404, code: 'RECORD_GONE' });
  if (!await canSeeProject(String(actor.id), item.projectId, isAdminActor(actor))) throw Object.assign(new Error('Проект недоступен'), { status: 403 });
  return { item, actorId: String(actor.id) };
}

function fail(res: Response, err: any) {
  if (err instanceof RemarkError) return res.status(err.status).json({ error: err.message, ...err.extra });
  if (err instanceof ArchiveError || err?.status) return res.status(err.status || 400).json({ error: err.message, ...(err.code ? { code: err.code } : {}) });
  res.status(500).json({ error: err?.message || 'Ошибка строки реестра' });
}

export function registerVdrItemDocRoutes(app: Express): void {
  const announce = (projectId: string, registerId: string) => broadcast('vdr:changed', { projectId, registerId });

  app.get('/api/vdr/items/:id/history', async (req: Request, res: Response) => {
    try {
      const { item } = await itemFor(req, 'docflow.view');
      res.json({ history: await itemHistory(getPrisma(), item.id) });
    } catch (err) { fail(res, err); }
  });

  app.get('/api/vdr/items/:id/remarks', async (req: Request, res: Response) => {
    try {
      const { item } = await itemFor(req, 'docflow.view');
      res.json({ remarks: await listRemarks(getPrisma(), item.id) });
    } catch (err) { fail(res, err); }
  });

  // Новые замечания: по одному из карточки или пачкой; `returnLinkId` — из какого возврата
  app.post('/api/vdr/items/:id/remarks', async (req: Request, res: Response) => {
    try {
      const { item, actorId } = await itemFor(req, 'docflow.edit');
      const list = Array.isArray(req.body?.remarks) ? req.body.remarks : [req.body || {}];
      const returnLinkId = typeof req.body?.returnLinkId === 'string' && req.body.returnLinkId ? req.body.returnLinkId : undefined;
      const remarks = await addRemarks(getPrisma(), item.id, list, actorId, returnLinkId);
      announce(item.projectId, item.registerId);
      res.json({ remarks });
    } catch (err) { fail(res, err); }
  });

  app.put('/api/vdr/items/:id/remarks/:remarkId', async (req: Request, res: Response) => {
    try {
      const { item, actorId } = await itemFor(req, 'docflow.edit');
      const remark = await updateRemark(getPrisma(), item.id, String(req.params.remarkId), req.body || {}, actorId);
      announce(item.projectId, item.registerId);
      res.json({ remark });
    } catch (err) { fail(res, err); }
  });

  // Копия выпущенной ревизии уже лежит в «Архив ревизий» (её сделал мост файлов): записать, где она
  app.post('/api/vdr/items/:id/archive', async (req: Request, res: Response) => {
    try {
      const { item, actorId } = await itemFor(req, 'docflow.issue');
      const b = req.body || {};
      const str = (v: unknown) => (typeof v === 'string' ? v : '');
      const done = await recordArchive(getPrisma(), item.id, { revisionId: str(b.revisionId), folderKey: str(b.folderKey), relativePath: str(b.relativePath), fileName: str(b.fileName), sha256: str(b.sha256) }, actorId);
      announce(item.projectId, item.registerId);
      res.json({ archive: { revisionId: done.record.id, revision: done.record.revision, folderKey: done.record.archiveFolderKey, relativePath: done.record.archivePath, archivedAt: done.record.archivedAt }, repeated: done.repeated });
    } catch (err) { fail(res, err); }
  });
}
