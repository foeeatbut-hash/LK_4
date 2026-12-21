/**
 * «Тегирование» → «Сверка»: пакет реестра проектировщика, маршруты `/api/projects/:projectId/tagging/lk/…`
 * (specs/tagging-design-part2.md, «Пакет импорта»). Вызываются из registerTaggingRegistryRoutes.
 *
 * Права (таблица — server/taggingPermissions.ts, здесь та же проверка в обработчике):
 *  • загрузить файл, указать столбцы, решать по строкам, выгружать вопросы — «Стенд проверки»
 *    (tagging.edit). Допущение: в документе «решать по строкам» — новое право tagging.review,
 *    но это предложение; пока решает тот, у кого tagging.edit;
 *  • применить и откатить — «Миграция тегов» (tagging.migrate), откат — с комментарием;
 *  • новая версия маски — «Схемы и справочники» (tagging.scheme);
 *  • снять чужую блокировку раньше 8 часов — только администратор (пишется в журнал).
 */
import type { Express, Request } from 'express';
import { getPrisma } from '../context.js';
import { actorOf, handle } from '../taggingStore.js';
import { assertTagPerm } from '../tagPermission.js';
import { isPrivilegedUser } from '../accessPolicy.js';
import {
  applyBatch, batchView, cancelBatch, continueBatch, decideRows, planRegistryImport, rematchBatch, rollbackBatch, rollbackPlan,
} from '../tagRegistryImport.js';
import {
  applyPreview, createRegistry, importAnswers, listRegistries, masks, newMaskFromBatch, previewRegistry, projectTagOrigin, questionsWorkbook,
  recalcConflicts, takeOver, waitingRegistries,
} from '../tagRegistryPackage.js';

const BASE = '/api/projects/:projectId/tagging/lk';
const pid = (req: Request) => String(req.params.projectId);
const bid = (req: Request) => String(req.params.id);
const isAdmin = (req: Request) => isPrivilegedUser((req as any).authUser);
const safeJson = (raw: unknown): any => { try { return typeof raw === 'string' && raw ? JSON.parse(raw) : {}; } catch { return {}; } };

export function registerTaggingRegistryImportRoutes(app: Express): void {
  const db = () => getPrisma();

  // ── Реестры и маска ──
  app.get(`${BASE}/registries`, handle(async (req, res) => { res.json({ registries: await listRegistries(db(), pid(req)), masks: await masks(db(), pid(req)) }); }));
  app.post(`${BASE}/registries`, handle(async (req, res) => {
    await assertTagPerm(req, 'tagging.edit');
    res.json({ registry: await createRegistry(db(), pid(req), req.body || {}, actorOf(req)) });
  }));
  app.post(`${BASE}/masks`, handle(async (req, res) => {
    await assertTagPerm(req, 'tagging.scheme');
    const batchId = String(req.body?.batchId || '');
    const mask = await newMaskFromBatch(db(), pid(req), batchId, String(req.body?.note || ''), actorOf(req));
    // Разбор заново — сразу, если маску завёл тот, кто ведёт пакет; иначе он нажмёт «Разобрать заново»
    let view: any = null;
    try { view = await rematchBatch(db(), pid(req), batchId, actorOf(req), { maskChanged: true }); } catch (e: any) { if (e?.status !== 423) throw e; }
    res.json({ mask: { version: mask.version, shapes: safeJson(mask.shapesJson) }, view });
  }));

  // ── Пакеты ──
  app.get(`${BASE}/import`, handle(async (req, res) => {
    const projectId = pid(req);
    const all = await db().tagImportBatch.findMany({ where: { projectId }, orderBy: { createdAt: 'asc' }, select: { id: true } });
    const list = await db().tagImportBatch.findMany({ where: { projectId }, orderBy: { createdAt: 'desc' }, take: 50, omit: { fileBase64: true, snapshotJson: true } });
    const regs = await db().tagRegistry.findMany({ where: { projectId } });
    res.json({
      batches: list.map(({ fileBase64: _f, snapshotJson: _s, summaryJson, ...b }: any) => ({
        ...b, summary: safeJson(summaryJson), no: all.findIndex((x: any) => x.id === b.id) + 1, registryName: regs.find((r: any) => r.id === b.registryId)?.name || '',
      })),
      waiting: await waitingRegistries(db(), projectId),
    });
  }));
  app.post(`${BASE}/import/preview`, handle(async (req, res) => {
    await assertTagPerm(req, 'tagging.edit');
    res.json(await previewRegistry(db(), pid(req), req.body || {}, actorOf(req)));
  }));
  app.post(`${BASE}/import/plan`, handle(async (req, res) => {
    await assertTagPerm(req, 'tagging.edit');
    try { res.json(await planRegistryImport(db(), pid(req), req.body || {}, actorOf(req), { isAdmin: isAdmin(req) })); } catch (e: any) {
      if (e?.lockedBy !== undefined) return res.status(409).json({ error: e.message, lockedBy: e.lockedBy, stale: !!e.stale, batchId: e.batchId, code: 'IMPORT_LOCKED' });
      if (e?.code === 'REVISION_OLDER') return res.status(409).json({ error: e.message, code: e.code, rollbackChain: e.rollbackChain });
      throw e;
    }
  }));
  app.post(`${BASE}/import/answers`, handle(async (req, res) => {
    await assertTagPerm(req, 'tagging.edit');
    res.json(await importAnswers(db(), pid(req), req.body || {}, actorOf(req)));
  }));
  app.get(`${BASE}/import/:id`, handle(async (req, res) => { res.json(await batchView(db(), pid(req), bid(req))); }));
  app.get(`${BASE}/import/:id/file`, handle(async (req, res) => {
    const b = await db().tagImportBatch.findUnique({ where: { id: bid(req) } });
    if (!b || b.projectId !== pid(req) || !b.fileBase64) return res.status(404).json({ error: 'Копии файла нет: пакет старый или файл больше 8 МБ' });
    res.json({ fileName: b.fileName, contentBase64: b.fileBase64 });
  }));
  app.post(`${BASE}/import/:id/decide`, handle(async (req, res) => {
    await assertTagPerm(req, 'tagging.edit');
    const n = await decideRows(db(), pid(req), bid(req), req.body || {}, actorOf(req));
    res.json({ changed: n, ...(await batchView(db(), pid(req), bid(req))) });
  }));
  app.post(`${BASE}/import/:id/continue`, handle(async (req, res) => {
    await assertTagPerm(req, 'tagging.edit');
    res.json(await continueBatch(db(), pid(req), bid(req), String(req.body?.comment || ''), actorOf(req)));
  }));
  app.post(`${BASE}/import/:id/rematch`, handle(async (req, res) => {
    await assertTagPerm(req, 'tagging.edit');
    res.json(await rematchBatch(db(), pid(req), bid(req), actorOf(req), { maskChanged: !!req.body?.maskChanged }));
  }));
  app.post(`${BASE}/import/:id/recalc`, handle(async (req, res) => {
    await assertTagPerm(req, 'tagging.edit');
    res.json(await recalcConflicts(db(), pid(req), bid(req), actorOf(req)));
  }));
  app.post(`${BASE}/import/:id/takeover`, handle(async (req, res) => {
    await assertTagPerm(req, 'tagging.edit');
    res.json(await takeOver(db(), pid(req), bid(req), actorOf(req), { isAdmin: isAdmin(req), release: !!req.body?.release }));
  }));
  app.get(`${BASE}/import/:id/preview-apply`, handle(async (req, res) => { res.json(await applyPreview(db(), pid(req), bid(req))); }));
  app.post(`${BASE}/import/:id/apply`, handle(async (req, res) => {
    await assertTagPerm(req, 'tagging.migrate');
    try { res.json(await applyBatch(db(), pid(req), bid(req), actorOf(req), { comment: String(req.body?.comment || '') })); } catch (e: any) {
      if (e?.code === 'BULK_CONFLICT') return res.status(409).json({ error: e.message, code: e.code, conflicts: e.conflicts });
      throw e;
    }
  }));
  app.get(`${BASE}/import/:id/rollback-plan`, handle(async (req, res) => { res.json(await rollbackPlan(db(), pid(req), bid(req))); }));
  app.post(`${BASE}/import/:id/rollback`, handle(async (req, res) => {
    await assertTagPerm(req, 'tagging.migrate');
    const b = req.body || {};
    try { res.json(await rollbackBatch(db(), pid(req), bid(req), !!b.confirm, actorOf(req), { comment: String(b.comment || ''), includeChanged: Array.isArray(b.includeChanged) ? b.includeChanged.map(String) : [] })); } catch (e: any) {
      if (e?.issuedAfter) return res.status(409).json({ error: e.message, issuedAfter: e.issuedAfter, code: 'ISSUED_AFTER' });
      throw e;
    }
  }));
  app.post(`${BASE}/import/:id/cancel`, handle(async (req, res) => {
    await assertTagPerm(req, 'tagging.edit');
    await cancelBatch(db(), pid(req), bid(req), actorOf(req), { isAdmin: isAdmin(req) });
    res.json({ ok: true });
  }));
  app.post(`${BASE}/import/:id/questions`, handle(async (req, res) => {
    await assertTagPerm(req, 'tagging.edit');
    res.json(await questionsWorkbook(db(), pid(req), bid(req), actorOf(req)));
  }));

  // ── Откуда проектный тег (значок «i» на карточке позиции) ──
  app.get(`${BASE}/positions/:id/project-tag-origin`, handle(async (req, res) => { res.json(await projectTagOrigin(db(), pid(req), bid(req))); }));
}
