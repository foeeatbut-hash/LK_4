/**
 * «Тегирование» → внутренний реестр тегов: маршруты `/api/projects/:projectId/tagging/lk/…`
 * (задание TAG, часть 3; specs/tagging-design.md). База — server/tagRegistry.ts и
 * server/tagRegistryImport.ts, правила — src/tagging/internal.
 *
 * Права: читать — всем, кто видит проект; вести позиции, утверждать и выдавать — «Стенд
 * проверки» (tagging.edit: утверждает любой с правом правки, решено 20.12); справочник кодов —
 * «Схемы и справочники»; применение и откат пакета реестра — «Миграция тегов». Таблица —
 * server/taggingPermissions.ts, здесь — та же проверка в обработчике.
 */
import type { Express, Request } from 'express';
import { getPrisma } from '../context.js';
import { actorOf, bad, handle } from '../taggingStore.js';
import { assertTagPerm } from '../tagPermission.js';
import {
  ackXmlChange, acknowledge, addClass, approve, assignSystem, compact, createManual, issue, loadClasses, positionOut,
  ekubExport, projectCodeOf, projectTagFlags, relinkElement, removePosition, runChecks, summarize, unapprove, updateClass, xmlChanges,
} from '../tagRegistry.js';
import { registerTaggingRegistryImportRoutes } from './taggingRegistryImport.js';
import { acceptKip, dismissKip, kipProposals, kipSummary, loadKipRules, restoreKip } from '../tagKip.js';
import { checkInternalTag, projectCodeProblems, searchPositions } from '../../src/tagging/internal/index.js';

const BASE = '/api/projects/:projectId/tagging/lk';
/** Флаги проекта в TagSettings: XT и EL — по флагу проекта; АЭС и дренаж — условия проверок и КИП */
const FLAG_KEYS = ['tagBoxes', 'tagLights', 'nuclear', 'drainage'] as const;
const pid = (req: Request) => String(req.params.projectId);

export function registerTaggingRegistryRoutes(app: Express): void {
  const db = () => getPrisma();

  // ── Состояние раздела: позиции, установки оборудования, сводка проверки ──
  app.get(`${BASE}/state`, handle(async (req, res) => {
    const projectId = pid(req);
    const [{ issues, positions, projectCode }, { rows: classRows }, systems] = await Promise.all([
      runChecks(db(), projectId), loadClasses(db()),
      db().equipmentSystem.findMany({ where: { projectId }, select: { id: true, name: true, category: true, fileName: true }, orderBy: { name: 'asc' } }),
    ]);
    const sum = summarize(issues);
    res.json({
      projectCode, projectCodeProblems: projectCodeProblems(projectCode),
      classes: classRows.map((r: any) => ({ code: r.code, rule: r.rule, name: r.name, level: r.level, tagged: r.tagged, status: r.status, replacedBy: r.replacedBy, note: r.note, rev: r.rev, match: safeJson(r.matchJson), map: safeJson(r.mapJson) })),
      positions: positions.map((p: any) => positionOut(p, projectCode)),
      systems: systems.map((s: any) => ({ ...s, unit: positions.find((p: any) => p.systemId === s.id && p.level === 'unit' && p.status !== 'void')?.id || null })),
      issues, summary: { errors: sum.errors, warnings: sum.warnings, unacked: sum.unacked },
      flags: await projectTagFlags(db(), projectId),
    });
  }));

  // ── Флаги проекта: клеммные коробки и освещение получают теги «по флагу проекта» (решено 20.12);
  //    признаки «АЭС» и «есть дренаж» — условия проверок и автоподбора КИП (G2, допущение) ──
  app.put(`${BASE}/project-flags`, handle(async (req, res) => {
    await assertTagPerm(req, 'tagging.scheme');
    const projectId = pid(req);
    const before = await db().tagSettings.findUnique({ where: { projectId } });
    const data: any = {};
    for (const k of FLAG_KEYS) if (typeof req.body?.[k] === 'boolean') data[k] = req.body[k];
    if (!Object.keys(data).length) bad('Нечего менять');
    if (before) {
      if (req.body?.rev !== undefined && Number(req.body.rev) !== before.rev) bad('Настройки изменил другой человек. Обновите и повторите.', 409);
      const upd = await db().tagSettings.updateMany({ where: { projectId, rev: before.rev }, data: { ...data, rev: { increment: 1 } } });
      if (!upd.count) bad('Настройки изменил другой человек. Обновите и повторите.', 409);
    } else await db().tagSettings.create({ data: { projectId, ...data } });
    await addHistoryOf(req, projectId, 'lk.flags', Object.fromEntries(FLAG_KEYS.map((k) => [k, !!before?.[k]])), Object.fromEntries(FLAG_KEYS.map((k) => [k, data[k] ?? !!before?.[k]])));
    const row = await db().tagSettings.findUnique({ where: { projectId } });
    res.json({ ...Object.fromEntries(FLAG_KEYS.map((k) => [k, !!row?.[k]])), rev: row?.rev ?? 1 });
  }));

  // ── Справочник кодов ──
  app.post(`${BASE}/classes`, handle(async (req, res) => {
    await assertTagPerm(req, 'tagging.scheme');
    const row = await addClass(db(), req.body, actorOf(req));
    await addHistoryOf(req, `class:${row.code}`, 'lk.class', undefined, { code: row.code, name: row.name, rule: row.rule });
    res.json({ class: row });
  }));
  app.put(`${BASE}/classes/:code`, handle(async (req, res) => {
    await assertTagPerm(req, 'tagging.scheme');
    const row = await updateClass(db(), String(req.params.code), req.body);
    await addHistoryOf(req, `class:${row.code}`, 'lk.class', undefined, { code: row.code, status: row.status, name: row.name, tagged: row.tagged, replacedBy: row.replacedBy });
    res.json({ class: row });
  }));

  // Проверка написания на лету (ничего не пишет)
  app.post(`${BASE}/check-tag`, handle(async (req, res) => {
    const { classes } = await loadClasses(db());
    const projectCode = await projectCodeOf(db(), pid(req));
    res.json(checkInternalTag(String(req.body?.tag || ''), classes, projectCode || undefined));
  }));

  // ── Позиции ──
  app.post(`${BASE}/assign`, handle(async (req, res) => {
    await assertTagPerm(req, 'tagging.edit');
    const systemId = String(req.body?.systemId || '');
    if (!systemId) bad('Не выбрана установка');
    const unitNo = req.body?.unitNo === undefined || req.body?.unitNo === '' ? undefined : Number(req.body.unitNo);
    if (unitNo !== undefined && (!Number.isInteger(unitNo) || unitNo < 1 || unitNo > 999)) bad('Номер установки — от 1 до 999');
    const r = await assignSystem(db(), pid(req), systemId, actorOf(req), { unitNo });
    const code = await projectCodeOf(db(), pid(req));
    res.json({ created: r.created.map((p) => positionOut(p, code)), already: r.already, unknown: r.unknown, unit: positionOut(r.unit, code) });
  }));
  app.post(`${BASE}/positions`, handle(async (req, res) => {
    await assertTagPerm(req, 'tagging.edit');
    const row = await createManual(db(), pid(req), req.body || {}, actorOf(req));
    res.json({ position: positionOut(row, await projectCodeOf(db(), pid(req))) });
  }));
  app.patch(`${BASE}/positions/:id`, handle(async (req, res) => {
    await assertTagPerm(req, 'tagging.edit');
    const p = await db().tagPosition.findUnique({ where: { id: String(req.params.id) } });
    if (!p || p.projectId !== pid(req)) bad('Позиция не найдена', 404);
    if (req.body?.rev !== undefined && Number(req.body.rev) !== p.rev) bad('Позицию изменил другой человек. Обновите и повторите.', 409);
    const data: any = { rev: { increment: 1 } };
    if (typeof req.body?.name === 'string') data.name = req.body.name.trim();
    if (req.body?.attrs && typeof req.body.attrs === 'object') data.attrsJson = JSON.stringify({ ...safeJson(p.attrsJson), ...req.body.attrs });
    const upd = await db().tagPosition.updateMany({ where: { id: p.id, rev: p.rev }, data });
    if (!upd.count) bad('Позицию изменил другой человек. Обновите и повторите.', 409);
    await addHistoryOf(req, p.id, 'lk.changed', { name: p.name, attrs: safeJson(p.attrsJson) }, { name: data.name ?? p.name, attrs: data.attrsJson ? JSON.parse(data.attrsJson) : safeJson(p.attrsJson) });
    res.json({ position: positionOut(await db().tagPosition.findUnique({ where: { id: p.id } }), await projectCodeOf(db(), pid(req))) });
  }));
  app.delete(`${BASE}/positions/:id`, handle(async (req, res) => {
    await assertTagPerm(req, 'tagging.edit');
    res.json(await removePosition(db(), pid(req), String(req.params.id), String(req.query.reason || req.body?.reason || ''), actorOf(req)));
  }));
  app.get(`${BASE}/positions/:id/history`, handle(async (req, res) => {
    const rows = await db().tagHistory.findMany({ where: { projectId: pid(req), itemId: String(req.params.id) }, orderBy: { at: 'desc' }, take: 200 });
    const designations = await db().tagDesignation.findMany({ where: { projectId: pid(req), positionId: String(req.params.id) }, orderBy: { createdAt: 'desc' } });
    const issues = await db().tagIssue.findMany({ where: { projectId: pid(req), positionId: String(req.params.id) }, orderBy: { createdAt: 'desc' }, take: 50 });
    res.json({ history: rows.map(historyOut), designations, issues });
  }));

  // ── Проверка, «видел», утверждение ──
  app.post(`${BASE}/check`, handle(async (req, res) => {
    const { issues } = await runChecks(db(), pid(req));
    res.json({ issues, summary: (({ errors, warnings, unacked }) => ({ errors, warnings, unacked }))(summarize(issues)) });
  }));
  app.post(`${BASE}/ack`, handle(async (req, res) => {
    await assertTagPerm(req, 'tagging.edit');
    res.json({ acknowledged: await acknowledge(db(), pid(req), Array.isArray(req.body?.acks) ? req.body.acks : [], actorOf(req)) });
  }));
  app.post(`${BASE}/approve`, handle(async (req, res) => {
    await assertTagPerm(req, 'tagging.edit');
    const ids: string[] = Array.isArray(req.body?.ids) ? req.body.ids.map(String) : [];
    if (!ids.length) bad('Не выбраны позиции');
    res.json(await approve(db(), pid(req), ids, Array.isArray(req.body?.acks) ? req.body.acks : [], actorOf(req)));
  }));
  app.post(`${BASE}/unapprove`, handle(async (req, res) => {
    await assertTagPerm(req, 'tagging.edit');
    const ids: string[] = Array.isArray(req.body?.ids) ? req.body.ids.map(String) : [];
    res.json(await unapprove(db(), pid(req), ids, String(req.body?.reason || ''), actorOf(req)));
  }));
  app.post(`${BASE}/compact`, handle(async (req, res) => {
    await assertTagPerm(req, 'tagging.edit');
    const unitNo = req.body?.unitNo === undefined || req.body?.unitNo === null ? null : Number(req.body.unitNo);
    res.json({ changes: await compact(db(), pid(req), unitNo, !!req.body?.apply, actorOf(req)) });
  }));

  // ── Изменения XML ──
  app.get(`${BASE}/xml-changes`, handle(async (req, res) => { res.json(await xmlChanges(db(), pid(req))); }));
  app.post(`${BASE}/xml-changes/ack`, handle(async (req, res) => {
    await assertTagPerm(req, 'tagging.edit');
    const ids: string[] = Array.isArray(req.body?.positionIds) ? req.body.positionIds.map(String) : [String(req.body?.positionId || '')];
    for (const id of ids.filter(Boolean)) await ackXmlChange(db(), pid(req), id, String(req.body?.comment || ''), actorOf(req));
    res.json({ ok: true, count: ids.filter(Boolean).length });
  }));
  app.post(`${BASE}/xml-changes/relink`, handle(async (req, res) => {
    await assertTagPerm(req, 'tagging.edit');
    await relinkElement(db(), pid(req), String(req.body?.positionId || ''), String(req.body?.elementId || ''), actorOf(req));
    res.json({ ok: true });
  }));

  // ── Выдача ──
  app.post(`${BASE}/issue`, handle(async (req, res) => {
    await assertTagPerm(req, 'tagging.edit');
    try {
      const r = await issue(db(), pid(req), { ...(req.body || {}), kind: req.body?.kind === 'json' ? 'excel' : req.body?.kind }, actorOf(req));
      res.json(r);
    } catch (e: any) {
      if (e?.drafts) return res.status(409).json({ error: e.message, drafts: e.drafts, code: 'DRAFTS_IN_ISSUE' });
      throw e;
    }
  }));
  app.post(`${BASE}/export/json`, handle(async (req, res) => {
    // JSON для Екуба: можно всегда, черновики с пометкой; это не выдача и номера не замораживает
    await assertTagPerm(req, 'tagging.edit');
    const projectId = pid(req);
    // Файл на установку, имя — от GUID установки; установок несколько — один zip (G2, раздел «Екуб»)
    const unitIds: string[] = Array.isArray(req.body?.unitIds) ? req.body.unitIds.map(String).filter(Boolean) : [];
    let ids: string[] | undefined;
    if (unitIds.length) {
      const units = await db().tagPosition.findMany({ where: { projectId, id: { in: unitIds }, level: 'unit', status: { not: 'void' } }, select: { id: true, unitNo: true } });
      if (!units.length) bad('Установка не найдена', 404);
      const inUnits = await db().tagPosition.findMany({ where: { projectId, unitNo: { in: units.map((u: any) => u.unitNo) }, status: { not: 'void' } }, select: { id: true } });
      ids = inUnits.map((p: any) => p.id);
    }
    const r = await issue(db(), projectId, { kind: 'json', target: 'Екуб', ids }, actorOf(req));
    const revision = await db().tagIssueBatch.count({ where: { projectId, kind: 'json' } });
    const { json, files } = await ekubExport(db(), projectId, revision, unitIds.length ? unitIds : undefined);
    let zipBase64 = '';
    let zipName = '';
    if (files.length > 1) {
      const JSZip = (await import('jszip')).default;
      const zip = new JSZip();
      for (const f of files) zip.file(f.name, JSON.stringify(f.json, null, 2));
      zipBase64 = await zip.generateAsync({ type: 'base64', compression: 'DEFLATE' });
      zipName = `${(await projectCodeOf(db(), projectId)) || 'проект'}-екуб-${revision}.zip`;
    }
    res.json({ batchId: r.batch.id, drafts: r.drafts, json, files, zipBase64, zipName });
  }));
  app.get(`${BASE}/issues`, handle(async (req, res) => {
    res.json({ batches: await db().tagIssueBatch.findMany({ where: { projectId: pid(req) }, orderBy: { createdAt: 'desc' }, take: 200 }) });
  }));

  // ── Поиск сверху: по тегу, тегу проекта, прежним обозначениям, GUID и модели (part2, «экраны») ──
  app.get(`${BASE}/search`, handle(async (req, res) => {
    const projectId = pid(req);
    const q = String(req.query.q || '').slice(0, 120);
    if (q.trim().length < 2) return res.json({ hits: [] });
    const [rows, designations, projectCode] = await Promise.all([
      db().tagPosition.findMany({ where: { projectId } }),
      db().tagDesignation.findMany({ where: { projectId }, select: { positionId: true, scheme: true, value: true, status: true } }),
      projectCodeOf(db(), projectId),
    ]);
    const hits = searchPositions(q, rows.map((r: any) => ({ id: r.id, level: r.level, unitNo: r.unitNo, code: r.code, status: r.status, name: r.name, projectTag: r.projectTag, elementId: r.elementId, params: safeJson(r.paramsJson) })), designations, projectCode, 30);
    const byId = new Map<string, any>(rows.map((r: any) => [r.id, r]));
    res.json({ hits: hits.map((h) => ({ ...h, position: positionOut(byId.get(h.positionId), projectCode) })) });
  }));

  // ── «Оборудование» → плашка у установки: «Теги: черновик · N» и «Открыть в Тегировании» (процесс, этап 4) ──
  app.get(`${BASE}/system-tags`, handle(async (req, res) => {
    const projectId = pid(req);
    const systemId = String(req.query.systemId || '');
    if (!systemId) bad('Не выбрана установка');
    const unit = await db().tagPosition.findFirst({ where: { projectId, systemId, level: 'unit', status: { not: 'void' } } });
    if (!unit) return res.json({ unit: null, total: 0, drafts: 0 });
    const inUnit = await db().tagPosition.findMany({ where: { projectId, unitNo: unit.unitNo, status: { not: 'void' } }, select: { approvedAt: true } });
    res.json({ unit: positionOut(unit, await projectCodeOf(db(), projectId)), total: inUnit.length, drafts: inUnit.filter((p: any) => !p.approvedAt).length });
  }));

  // ── Автоподбор КИП: предложения по составу установки, принять, убрать, вернуть ──
  app.get(`${BASE}/kip/rules`, handle(async (_req, res) => { res.json({ rules: await loadKipRules(db()) }); }));
  app.get(`${BASE}/kip`, handle(async (req, res) => {
    const unitId = String(req.query.unitId || '');
    if (!unitId) bad('Не выбрана установка');
    res.json(await kipProposals(db(), pid(req), unitId));
  }));
  app.post(`${BASE}/kip/accept`, handle(async (req, res) => {
    await assertTagPerm(req, 'tagging.edit');
    const keys: string[] = Array.isArray(req.body?.keys) ? req.body.keys.map(String) : [];
    res.json(await acceptKip(db(), pid(req), String(req.body?.unitId || ''), keys, actorOf(req)));
  }));
  app.post(`${BASE}/kip/dismiss`, handle(async (req, res) => {
    await assertTagPerm(req, 'tagging.edit');
    const keys: string[] = Array.isArray(req.body?.keys) ? req.body.keys.map(String) : [];
    res.json({ dismissed: await dismissKip(db(), pid(req), keys, String(req.body?.comment || ''), actorOf(req)) });
  }));
  app.post(`${BASE}/kip/restore`, handle(async (req, res) => {
    await assertTagPerm(req, 'tagging.edit');
    const keys: string[] = Array.isArray(req.body?.keys) ? req.body.keys.map(String) : [];
    res.json({ restored: await restoreKip(db(), pid(req), keys) });
  }));

  // ── Входящие: всё, что ждёт человека ──
  app.get(`${BASE}/inbox`, handle(async (req, res) => {
    const projectId = pid(req);
    const [{ issues, positions, projectCode }, xml, planned, systems] = await Promise.all([
      runChecks(db(), projectId), xmlChanges(db(), projectId),
      db().tagImportBatch.findFirst({ where: { projectId, status: 'planned' }, orderBy: { createdAt: 'desc' } }),
      db().equipmentSystem.findMany({ where: { projectId }, select: { id: true, name: true } }),
    ]);
    const kip = await kipSummary(db(), projectId).catch(() => []);
    const byId = new Map<string, any>(positions.map((p: any) => [p.id, p]));
    const code = (id: string) => (byId.get(id) ? positionOut(byId.get(id), projectCode).fullCode : '');
    const unitsWithDrafts = positions.filter((p: any) => p.level === 'unit' && p.status !== 'void').map((u: any) => {
      const inUnit = positions.filter((p: any) => p.unitNo === u.unitNo && p.status !== 'void');
      const drafts = inUnit.filter((p: any) => !p.approvedAt).length;
      const errs = issues.filter((i) => i.severity === 'error' && inUnit.some((p: any) => p.id === i.positionId)).length;
      const warns = issues.filter((i) => i.severity === 'warning' && !i.acknowledged && inUnit.some((p: any) => p.id === i.positionId)).length;
      return { unitId: u.id, code: positionOut(u, projectCode).fullCode, name: u.name, positions: inUnit.length, drafts, errors: errs, warnings: warns };
    }).filter((u: any) => u.drafts);
    const disputed = planned ? await db().tagImportRow.count({ where: { batchId: planned.id, color: { in: ['yellow', 'red'] }, decision: 'proposed' } }) : 0;
    const untaggedSystems = systems.filter((s: any) => !positions.some((p: any) => p.systemId === s.id && p.level === 'unit' && p.status !== 'void'));
    res.json({
      errors: issues.filter((i) => i.severity === 'error').map((i) => ({ ...i, tag: code(i.positionId) })),
      xml: { changed: xml.changed.length, gone: xml.gone.length, fresh: xml.fresh.length, questions: xml.questions.length, items: [...xml.changed.map((c: any) => ({ kind: 'changed', tag: c.position.fullCode, positionId: c.position.id, text: c.changes.slice(0, 3).map((x: any) => `${x.key}: ${x.before || '—'} → ${x.after || '—'}`).join('; ') })), ...xml.gone.map((g: any) => ({ kind: 'gone', tag: g.position.fullCode, positionId: g.position.id, text: g.reason })), ...xml.fresh.map((f: any) => ({ kind: 'fresh', tag: f.unit.fullCode, positionId: f.unit.id, text: `В XML появилась позиция «${f.name}» (${f.classCode}): тега у неё нет` }))].slice(0, 200) },
      toApprove: unitsWithDrafts,
      registry: planned ? { batchId: planned.id, fileName: planned.fileName, disputed, by: planned.createdByName } : null,
      untaggedSystems,
      kip,
    });
  }));

  // ── Реестр проектировщика: пакет импорта (G3) — server/routes/taggingRegistryImport.ts ──
  registerTaggingRegistryImportRoutes(app);

  // ── Журнал ──
  app.get(`${BASE}/journal`, handle(async (req, res) => {
    const rows = await db().tagHistory.findMany({ where: { projectId: pid(req), kind: { startsWith: 'lk.' } }, orderBy: { at: 'desc' }, take: 300 });
    res.json({ history: rows.map(historyOut) });
  }));

  async function addHistoryOf(req: Request, itemId: string, kind: string, before: unknown, after: unknown): Promise<void> {
    const actor = actorOf(req);
    await db().tagHistory.create({ data: { projectId: pid(req), itemId, kind, userId: actor.id || null, userName: actor.name, beforeJson: before === undefined ? '' : JSON.stringify(before), afterJson: after === undefined ? '' : JSON.stringify(after), reason: '' } });
  }
}

function safeJson(raw: unknown): any { try { return typeof raw === 'string' && raw ? JSON.parse(raw) : {}; } catch { return {}; } }
const historyOut = (r: any) => ({ id: r.id, at: r.at, userName: r.userName, kind: r.kind, itemId: r.itemId, before: safeJson(r.beforeJson), after: safeJson(r.afterJson), reason: r.reason });
