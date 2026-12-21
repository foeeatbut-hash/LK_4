/**
 * «Тегирование»: миграции между версиями схемы — расчёт плана, решения, применение
 * к стенду одной транзакцией, откат; чтение настоящих тегов проекта «только для
 * чтения» и применение к ним через путь записи «Тегов» (writeTags) за флагом.
 */
import type { Express } from 'express';
import { randomUUID } from 'node:crypto';
import { getPrisma } from '../context.js';
import {
  parseTag, planMigration, planRollback, staleItems, tagKeyOf, applyBlocker,
  type EngineItem, type MigInput, type MigOptions, type MigrationPlan, type PlanRow, type Resolution, type SchemeDef, type TagOverride,
} from '../../src/tagging/engine/index.js';
import { actorOf, addHistory, bad, defOf, handle, loadDictMap, parseJson, today, type VersionRow } from '../taggingStore.js';
import { writeTags } from '../tagWrite.js';
import { recordChangeSets, tagChangeContext, TAG_SOURCE, updateSet } from '../tagHistory.js';

const BASE = '/api/projects/:projectId/tagging';

async function registryItems(db: any, projectId: string, objectType: string, limit = 20000): Promise<EngineItem[]> {
  const tags = await db.tag.findMany({ where: { projectId }, take: limit, orderBy: { identifier: 'asc' } });
  return tags.map((t: any) => {
    const meta = parseJson<Record<string, any>>(t.metadata, {});
    const tg = meta.tagging || {};
    return {
      id: t.id, tag: String(t.identifier || ''), objectType, attrs: { wbs: t.wbs || '', fluid: t.fluid || '', brand: t.brand || '', department: t.department || '', ...(tg.attrs || {}) },
      values: tg.values || {}, override: tg.override || null, status: 'active', version: t.updatedAt ? new Date(t.updatedAt).getTime() : 0,
    } as EngineItem;
  });
}

async function sandboxItems(db: any, projectId: string, schemeId: string): Promise<EngineItem[]> {
  const rows = await db.tagSandboxItem.findMany({ where: { projectId, schemeId, status: { not: 'retired' } }, orderBy: { createdAt: 'asc' } });
  const byId = new Map(rows.map((r: any) => [r.id, r]));
  return rows.map((r: any) => ({
    id: r.id, tag: r.tag, objectType: r.objectType, attrs: parseJson(r.attrsJson, {}), values: parseJson(r.valuesJson, {}), parentId: r.parentId && byId.has(r.parentId) ? r.parentId : null,
    parentTag: r.parentId && !byId.has(r.parentId) ? undefined : undefined, status: r.status, override: parseJson<TagOverride | null>(r.overrideJson, null), docs: r.docs, version: r.rev,
  }));
}

async function buildInput(db: any, m: any, options: MigOptions): Promise<MigInput> {
  const from: VersionRow | null = await db.tagSchemeVersion.findUnique({ where: { id: m.fromVersionId } });
  const to: VersionRow | null = await db.tagSchemeVersion.findUnique({ where: { id: m.toVersionId } });
  if (!from || !to || from.schemeId !== m.schemeId || to.schemeId !== m.schemeId) return bad('Версии схемы не найдены', 404);
  const dicts = await loadDictMap(db, m.projectId);
  const scheme = await db.tagScheme.findUnique({ where: { id: m.schemeId } });
  if (!scheme || (scheme.projectId !== m.projectId && scheme.projectId !== null)) return bad('Схема не найдена', 404);
  const items = m.source === 'registry' ? await registryItems(db, m.projectId, scheme?.objectType || defOf(to).objectType) : await sandboxItems(db, m.projectId, m.schemeId);
  const aliasKeys = (await db.tagAlias.findMany({ where: { projectId: m.projectId, source: m.source }, select: { oldKey: true } })).map((a: any) => a.oldKey);
  const own = new Set(items.map((i) => tagKeyOf(i.tag, defOf(to).uniqueness)));
  const external: string[] = aliasKeys.filter((k: string) => !own.has(k));
  if (m.source === 'sandbox') {
    const others = await db.tagSandboxItem.findMany({ where: { projectId: m.projectId, NOT: { schemeId: m.schemeId } }, select: { tagKey: true } });
    for (const o of others) external.push(o.tagKey);
  }
  return { from: defOf(from), to: defOf(to), fromDicts: dicts, toDicts: dicts, items, options: { ...options, date: today(), externalKeys: external, schemeCode: scheme?.code } };
}

const trimPlan = (p: MigrationPlan) => ({ summary: p.summary, ready: p.ready, aliases: p.aliases.length, rows: p.rows });

export function registerTaggingMigrationRoutes(app: Express): void {
  const db = () => getPrisma();
  const load = async (req: any) => {
    const m = await db().tagMigration.findUnique({ where: { id: String(req.params.id) } });
    if (!m || m.projectId !== String(req.params.projectId)) return bad('Миграция не найдена', 404);
    return m;
  };

  app.get(`${BASE}/migrations`, handle(async (req, res) => {
    const rows = await db().tagMigration.findMany({ where: { projectId: String(req.params.projectId) }, orderBy: { createdAt: 'desc' }, take: 100 });
    res.json({ migrations: rows.map((m: any) => ({ id: m.id, schemeId: m.schemeId, fromVersion: m.fromVersion, toVersion: m.toVersion, source: m.source, status: m.status, summary: parseJson(m.summaryJson, {}), createdAt: m.createdAt, appliedAt: m.appliedAt })) });
  }));

  app.post(`${BASE}/migrations`, handle(async (req, res) => {
    const projectId = String(req.params.projectId);
    const b = req.body || {};
    const from = await db().tagSchemeVersion.findUnique({ where: { id: String(b.fromVersionId || '') } });
    const to = await db().tagSchemeVersion.findUnique({ where: { id: String(b.toVersionId || '') } });
    if (!from || !to || from.schemeId !== to.schemeId) return bad('Нужны две версии одной схемы', 422);
    const scheme = await db().tagScheme.findUnique({ where: { id: from.schemeId } });
    if (!scheme || (scheme.projectId !== projectId && scheme.projectId !== null)) return bad('Схема не найдена', 404);
    if (from.id === to.id) bad('Версии совпадают', 422);
    const source = b.source === 'registry' ? 'registry' : 'sandbox';
    const options: MigOptions = { includeFrozen: !!b.options?.includeFrozen, segmentMap: b.options?.segmentMap, codeMap: b.options?.codeMap, resolutions: [] };
    const m = { id: randomUUID(), projectId, schemeId: from.schemeId, fromVersionId: from.id, toVersionId: to.id, source };
    const plan = planMigration(await buildInput(db(), m, options));
    await db().tagMigration.create({ data: { id: m.id, projectId, schemeId: from.schemeId, fromVersion: from.version, toVersion: to.version, source, optionsJson: JSON.stringify({ ...options, fromVersionId: from.id, toVersionId: to.id }), planJson: JSON.stringify(plan.rows), summaryJson: JSON.stringify(plan.summary), createdById: actorOf(req).id || null } });
    res.json({ id: m.id, ...trimPlan(plan) });
  }));

  app.get(`${BASE}/migrations/:id`, handle(async (req, res) => {
    const m = await load(req);
    const rows: PlanRow[] = parseJson(m.planJson, []);
    const opts = parseJson<any>(m.optionsJson, {});
    res.json({ id: m.id, status: m.status, fromVersion: m.fromVersion, toVersion: m.toVersion, source: m.source, summary: parseJson(m.summaryJson, {}), ready: (parseJson<any>(m.summaryJson, {}).conflict || 0) === 0, rows, options: { includeFrozen: opts.includeFrozen, resolutions: opts.resolutions || [], segmentMap: opts.segmentMap, codeMap: opts.codeMap } });
  }));

  app.delete(`${BASE}/migrations/:id`, handle(async (req, res) => {
    const m = await load(req);
    if (m.status === 'applied') bad('Применённую миграцию удалить нельзя: её откатывают', 409);
    await db().tagMigration.delete({ where: { id: m.id } });
    res.json({ ok: true });
  }));

  app.put(`${BASE}/migrations/:id/resolutions`, handle(async (req, res) => {
    const m = await load(req);
    if (m.status !== 'planned') bad('Решения принимаются только у рассчитанной миграции', 409);
    const opts = parseJson<any>(m.optionsJson, {});
    const more: Resolution[] = Array.isArray(req.body?.resolutions) ? req.body.resolutions : [];
    const kept = (req.body?.replace ? [] : (opts.resolutions || []) as Resolution[]).filter((r) => !(r.itemId && more.some((x) => x.itemId === r.itemId)));
    const options: MigOptions = { ...opts, resolutions: [...kept, ...more] };
    if (typeof req.body?.includeFrozen === 'boolean') options.includeFrozen = req.body.includeFrozen;
    const plan = planMigration(await buildInput(db(), { ...m, fromVersionId: opts.fromVersionId, toVersionId: opts.toVersionId }, options));
    await db().tagMigration.update({ where: { id: m.id }, data: { optionsJson: JSON.stringify({ ...options, fromVersionId: opts.fromVersionId, toVersionId: opts.toVersionId }), planJson: JSON.stringify(plan.rows), summaryJson: JSON.stringify(plan.summary) } });
    res.json({ id: m.id, ...trimPlan(plan) });
  }));

  async function checkFresh(m: any, plan: MigrationPlan): Promise<string[]> {
    const current = m.source === 'registry'
      ? (await db().tag.findMany({ where: { projectId: m.projectId, id: { in: plan.rows.map((r) => r.itemId) } }, select: { id: true, identifier: true, updatedAt: true } })).map((t: any) => ({ id: t.id, tag: t.identifier, version: t.updatedAt ? new Date(t.updatedAt).getTime() : 0 }))
      : (await db().tagSandboxItem.findMany({ where: { projectId: m.projectId, id: { in: plan.rows.map((r) => r.itemId) } }, select: { id: true, tag: true, rev: true } })).map((t: any) => ({ id: t.id, tag: t.tag, version: t.rev }));
    return staleItems(plan, current);
  }

  const planOf = (m: any): MigrationPlan => {
    const rows: PlanRow[] = parseJson(m.planJson, []);
    return { rows, summary: parseJson(m.summaryJson, {}), ready: (parseJson<any>(m.summaryJson, {}).conflict || 0) === 0, aliases: [], codeMap: {} } as MigrationPlan;
  };

  app.post(`${BASE}/migrations/:id/apply`, handle(async (req, res) => {
    const projectId = String(req.params.projectId);
    const m = await load(req);
    if (m.source !== 'sandbox') bad('К настоящим тегам применяют маршрутом apply-registry', 409);
    if (m.status !== 'planned') bad('Миграция уже применена или откачена', 409);
    const plan = planOf(m);
    const block = applyBlocker(plan);
    if (block) bad(block, 409);
    const stale = await checkFresh(m, plan);
    if (stale.length) return res.status(409).json({ error: `План устарел: изменены позиции (${stale.length}). Пересчитайте план.`, stale });
    const opts = parseJson<any>(m.optionsJson, {});
    const to: VersionRow | null = await db().tagSchemeVersion.findUnique({ where: { id: opts.toVersionId } });
    if (!to) return bad('Целевая версия не найдена', 404);
    const toDef: SchemeDef = defOf(to);
    const actor = actorOf(req);
    let changed = 0;
    await db().$transaction(async (tx: any) => {
      for (const r of plan.rows) {
        if (r.status === 'blocked' || r.status === 'deferred') continue;
        const data: any = { schemeVersion: m.toVersion, valuesJson: JSON.stringify(r.newValues), tag: r.finalTag, tagKey: tagKeyOf(r.finalTag, toDef.uniqueness), rev: { increment: 1 } };
        if (r.newOverride) data.overrideJson = JSON.stringify({ ...r.newOverride, by: actor.name, at: new Date().toISOString() });
        if (r.status === 'kept') { delete data.valuesJson; }
        const upd = await tx.tagSandboxItem.updateMany({ where: { id: r.itemId, projectId, rev: r.version ?? 0 }, data });
        if (!upd.count) throw Object.assign(new Error('Позицию изменили во время применения'), { status: 409 });
        if (r.finalTag !== r.oldTag) changed++;
        await addHistory(tx, { projectId, itemId: r.itemId, kind: 'migrated', before: { tag: r.oldTag, values: r.oldValues }, after: { tag: r.finalTag, values: r.newValues }, reason: `Версия ${m.fromVersion} → ${m.toVersion}`, migrationId: m.id }, actor);
        if (r.alias) await tx.tagAlias.create({ data: { projectId, source: 'sandbox', itemId: r.itemId, oldCode: r.alias.oldTag, oldKey: tagKeyOf(r.alias.oldTag, toDef.uniqueness), newCode: r.finalTag, kind: r.alias.kind, migrationId: m.id } });
      }
      await tx.tagMigration.update({ where: { id: m.id }, data: { status: 'applied', appliedAt: new Date(), appliedById: actor.id || null } });
    }, { timeout: 60000 });
    res.json({ ok: true, changed });
  }));

  app.post(`${BASE}/migrations/:id/rollback`, handle(async (req, res) => {
    const projectId = String(req.params.projectId);
    const m = await load(req);
    if (m.status !== 'applied') bad('Откатывать можно только применённую миграцию', 409);
    if (m.source !== 'sandbox') bad('Откат применения к настоящим тегам делают в «Тегах»', 409);
    const plan = planOf(m);
    const cur = await db().tagSandboxItem.findMany({ where: { projectId, id: { in: plan.rows.map((r) => r.itemId) } }, select: { id: true, tag: true } });
    const rb = planRollback(plan.rows, cur);
    const actor = actorOf(req);
    const opts = parseJson<any>(m.optionsJson, {});
    const from: VersionRow | null = await db().tagSchemeVersion.findUnique({ where: { id: opts.fromVersionId } });
    const fromDef = from ? defOf(from) : null;
    await db().$transaction(async (tx: any) => {
      for (const r of rb.restore) {
        const row = plan.rows.find((x) => x.itemId === r.itemId)!;
        await tx.tagSandboxItem.update({ where: { id: r.itemId }, data: { tag: r.toTag, tagKey: tagKeyOf(r.toTag, fromDef?.uniqueness), valuesJson: JSON.stringify(row.oldValues), schemeVersion: m.fromVersion, ...(row.newOverride ? { overrideJson: '' } : {}), rev: { increment: 1 } } });
        await addHistory(tx, { projectId, itemId: r.itemId, kind: 'rolledback', before: { tag: r.fromTag }, after: { tag: r.toTag }, migrationId: m.id }, actor);
      }
      await tx.tagAlias.deleteMany({ where: { projectId, migrationId: m.id, itemId: { in: rb.restore.map((r) => r.itemId) } } });
      await tx.tagMigration.update({ where: { id: m.id }, data: { status: 'rolledback', rolledBackAt: new Date() } });
    });
    res.json({ ok: true, restored: rb.restore.length, skipped: rb.skipped });
  }));

  // ── Настоящие теги: чтение для пробного прогона и применение за флагом ──
  app.get(`${BASE}/registry/summary`, handle(async (req, res) => {
    const projectId = String(req.params.projectId);
    const total = await db().tag.count({ where: { projectId } });
    const sample = await db().tag.findMany({ where: { projectId }, take: 8, orderBy: { identifier: 'asc' }, select: { identifier: true } });
    res.json({ total, sample: sample.map((t: any) => t.identifier), applyEnabled: process.env.LKIN_TAGGING_REGISTRY_APPLY === '1' });
  }));

  /** Как настоящие теги проекта разбираются схемой: сколько разобрано, сколько нет */
  app.post(`${BASE}/calc/registry-check`, handle(async (req, res) => {
    const projectId = String(req.params.projectId);
    const v: VersionRow | null = await db().tagSchemeVersion.findUnique({ where: { id: String(req.body?.versionId || '') } });
    if (!v) return bad('Версия не найдена', 404);
    const scheme = await db().tagScheme.findUnique({ where: { id: v.schemeId } });
    if (!scheme || (scheme.projectId !== projectId && scheme.projectId !== null)) return bad('Версия не найдена', 404);
    const def = defOf(v);
    const dicts = await loadDictMap(db(), projectId);
    const tags = await db().tag.findMany({ where: { projectId }, select: { id: true, identifier: true }, take: 20000 });
    let ok = 0, ambiguous = 0;
    const bad_: Array<{ id: string; tag: string; problem: string }> = [];
    for (const t of tags) {
      const r = parseTag(def, String(t.identifier || ''), dicts, { date: today() });
      if (r.ok) { ok++; if (r.ambiguous) ambiguous++; } else if (bad_.length < 200) bad_.push({ id: t.id, tag: t.identifier, problem: r.candidates[0]?.issues.find((i) => i.severity === 'error')?.message || r.issues[0]?.message || 'не разобран' });
    }
    res.json({ total: tags.length, ok, ambiguous, unparsed: tags.length - ok, problems: bad_ });
  }));

  app.post(`${BASE}/migrations/:id/apply-registry`, handle(async (req, res) => {
    const projectId = String(req.params.projectId);
    if (process.env.LKIN_TAGGING_REGISTRY_APPLY !== '1') bad('Применение к настоящим тегам выключено (LKIN_TAGGING_REGISTRY_APPLY). Оно будет доступно из программы «Теги».', 403);
    const m = await load(req);
    if (m.source !== 'registry' || m.status !== 'planned') bad('Нужна рассчитанная миграция настоящих тегов', 409);
    const plan = planOf(m);
    const block = applyBlocker(plan);
    if (block) bad(block, 409);
    const stale = await checkFresh(m, plan);
    if (stale.length) return res.status(409).json({ error: `План устарел: изменены теги (${stale.length}). Пересчитайте план.`, stale });
    const rows = plan.rows.filter((r) => r.finalTag !== r.oldTag && !['blocked', 'deferred'].includes(r.status));
    const olds = new Set(rows.map((r) => r.oldTag.toUpperCase()));
    if (rows.some((r) => olds.has(r.finalTag.toUpperCase()))) bad('Среди изменений есть обмен тегами: он требует двух проходов, которых нет в этой версии', 409);
    const opts = parseJson<any>(m.optionsJson, {});
    const to: VersionRow | null = await db().tagSchemeVersion.findUnique({ where: { id: opts.toVersionId } });
    const ids = rows.map((r) => r.itemId);
    const before = new Map<string, any>((await db().tag.findMany({ where: { projectId, id: { in: ids } } })).map((t: any) => [t.id, t]));
    const ctx = tagChangeContext(req, projectId, TAG_SOURCE.tagging);
    await writeTags(getPrisma(), rows.map((r) => ({
      id: r.itemId,
      input: { fields: { identifier: r.finalTag }, metadata: { tagging: { scheme: m.schemeId, version: m.toVersion, values: r.newValues, ...(r.newOverride ? { override: { ...r.newOverride, by: actorOf(req).name, at: new Date().toISOString() } } : {}) } }, version: r.version ? new Date(r.version).toISOString() : null },
    })), {
      record: async (tx, results) => {
        await recordChangeSets(tx, ctx, results.map((x) => (before.get(x.tag.id) ? updateSet(before.get(x.tag.id), x.tag) : null)));
        for (const r of rows) {
          if (r.alias) await tx.tagAlias.create({ data: { projectId, source: 'registry', itemId: r.itemId, oldCode: r.alias.oldTag, oldKey: tagKeyOf(r.alias.oldTag), newCode: r.finalTag, kind: r.alias.kind, migrationId: m.id } });
        }
      },
    });
    void to;
    await db().tagMigration.update({ where: { id: m.id }, data: { status: 'applied', appliedAt: new Date(), appliedById: actorOf(req).id || null } });
    res.json({ ok: true, changed: rows.length });
  }));
}
