/**
 * «Тегирование»: схемы, версии, справочники, привязки, пакеты, перенос между проектами
 * и расчётные маршруты (проверка, разбор, предпросмотр) — часть контракта `tagging.contract/1`
 * (docs/lkin/tagging.md, раздел 12). Позиции — taggingItems.ts, миграции — taggingMigrations.ts.
 */
import type { Express, Request } from 'express';
import { randomUUID } from 'node:crypto';
import { getPrisma } from '../context.js';
import { canSeeProject } from './members.js';
import { isPrivilegedUser } from '../accessPolicy.js';
import {
  CONTRACT_VERSION, buildPackage, bumpVersion, checksum, compareVersion, compileScheme, diffSchemes, emptyScheme, explain, parseTag, planTransfer,
  readPackage, remapScheme, resolveBinding, bindingConflicts, suggestBump, validateDictionary, validateScheme, composeTag,
  type CodeMappingRow, type DictItem, type PackageScheme, type SchemeDef, type TaggingPackage,
} from '../../src/tagging/engine/index.js';
import {
  actorOf, bad, checkRev, defOf, dictItemOf, dictRowData, handle, latestOf, loadDictMap, parseJson, today, type VersionRow,
} from '../taggingStore.js';
import { ensureTaggingDemo } from '../taggingSeed.js';
import { assertLibraryWriter } from '../tagPermission.js';
import { registerTaggingRegistryRoutes } from './taggingRegistry.js';

const BASE = '/api/projects/:projectId/tagging';

/** Схемы и справочники проекта и библиотеки; чужой проект недоступен */
export async function projectPackage(projectId: string, name: string): Promise<TaggingPackage> {
  const db = getPrisma();
  const schemes = await db.tagScheme.findMany({ where: { projectId, archived: false } });
  const out: PackageScheme[] = [];
  for (const s of schemes) {
    const versions: VersionRow[] = await db.tagSchemeVersion.findMany({ where: { schemeId: s.id } });
    const v = latestOf(versions);
    if (v) out.push({ code: s.code, name: s.name, objectType: s.objectType, version: v.version, changelog: v.changelog, def: defOf(v) });
  }
  const used = new Set<string>();
  for (const s of out) for (const g of s.def.segments) if (g.kind === 'dict') used.add(g.dictionary);
  const dm = await loadDictMap(db, projectId);
  const bindings = (await db.tagBinding.findMany({ where: { projectId } })).map((b: any) => ({ objectType: b.objectType, discipline: b.discipline || undefined, schemeCode: schemes.find((s: any) => s.id === b.schemeId)?.code || '', pinnedVersion: b.pinnedVersion || undefined })).filter((b: any) => b.schemeCode);
  return buildPackage({ name, schemes: out, dictionaries: [...used].map((c) => dm[c]).filter(Boolean), bindings });
}

async function projectState(projectId: string): Promise<{ schemes: PackageScheme[]; dictionaries: any[] }> {
  const p = await projectPackage(projectId, '');
  return { schemes: p.schemes, dictionaries: Object.values(await loadDictMap(getPrisma(), projectId)).filter((d) => d) };
}

/** Применить пакет к проекту: справочники — заменить, схемы — новая версия-черновик */
export async function applyPackage(req: Request, projectId: string, pkg: TaggingPackage, mapping: CodeMappingRow[] = []): Promise<{ schemes: number; dictionaries: number }> {
  const db = getPrisma();
  const actor = actorOf(req);
  let nd = 0, ns = 0;
  for (const d of pkg.dictionaries) {
    const issues = validateDictionary(d).filter((i) => i.severity === 'error');
    if (issues.length) bad(`Справочник «${d.code}» не принят: ${issues[0].message}`, 422);
    const row = await db.tagDict.findFirst({ where: { projectId, code: d.code } });
    const id = row?.id || randomUUID();
    if (!row) await db.tagDict.create({ data: { id, projectId, code: d.code, name: d.name, external: !!d.external } });
    else await db.tagDict.update({ where: { id }, data: { name: d.name, external: !!d.external, rev: { increment: 1 } } });
    await db.tagDictItem.deleteMany({ where: { dictId: id } });
    await db.tagDictItem.createMany({ data: d.items.map((it, i) => ({ id: randomUUID(), ...dictRowData(it, id, i) })) });
    nd++;
  }
  for (const s of pkg.schemes) {
    const def = remapScheme(s.def, mapping);
    let scheme = await db.tagScheme.findFirst({ where: { projectId, code: s.code } });
    if (!scheme) scheme = await db.tagScheme.create({ data: { projectId, code: s.code, name: s.name, objectType: s.objectType || def.objectType, createdById: actor.id || null } });
    const versions: VersionRow[] = await db.tagSchemeVersion.findMany({ where: { schemeId: scheme.id } });
    const pub = latestOf(versions);
    if (pub && checksum(defOf(pub)) === checksum(def)) continue;
    const draft = versions.find((v) => v.status === 'draft');
    const version = pub ? suggestBump(pub.version, defOf(pub), def) === pub.version ? bumpVersion(pub.version, 'patch') : suggestBump(pub.version, defOf(pub), def) : s.version || '1.0.0';
    if (draft) await db.tagSchemeVersion.update({ where: { id: draft.id }, data: { definitionJson: JSON.stringify(def), version, changelog: `Из пакета «${pkg.name}»`, rev: { increment: 1 } } });
    else await db.tagSchemeVersion.create({ data: { schemeId: scheme.id, version, status: 'draft', definitionJson: JSON.stringify(def), changelog: `Из пакета «${pkg.name}»`, createdById: actor.id || null } });
    ns++;
  }
  return { schemes: ns, dictionaries: nd };
}

export function registerTaggingRoutes(app: Express): void {
  const db = () => getPrisma();
  // Внутренний реестр тегов (…/tagging/lk/…): подключается здесь, чтобы не трогать server.ts
  registerTaggingRegistryRoutes(app);
  const inProjectScope = (recordProjectId: string | null | undefined, projectId: string): boolean =>
    recordProjectId === projectId || recordProjectId === null;
  const requireScheme = async (schemeId: string, projectId: string, msg = 'Схема не найдена') => {
    const scheme = await db().tagScheme.findUnique({ where: { id: schemeId } });
    if (!scheme || !inProjectScope(scheme.projectId, projectId)) return bad(msg, 404);
    return scheme;
  };
  const requireDict = async (dictId: string, projectId: string) => {
    const d = await db().tagDict.findUnique({ where: { id: dictId } });
    if (!d || !inProjectScope(d.projectId, projectId)) return bad('Справочник не найден', 404);
    return d;
  };
  // E8: читать библиотеку может любой проект, а писать в неё — только администратор
  const writableScheme = async (req: Request, schemeId: string, projectId: string, msg?: string) => {
    const scheme = await requireScheme(schemeId, projectId, msg);
    assertLibraryWriter(req, scheme.projectId);
    return scheme;
  };
  const writableDict = async (req: Request, dictId: string, projectId: string) => {
    const d = await requireDict(dictId, projectId);
    assertLibraryWriter(req, d.projectId);
    return d;
  };

  app.get(`${BASE}/overview`, handle(async (req, res) => {
    const projectId = String(req.params.projectId);
    const [schemes, bindings, dicts] = await Promise.all([
      db().tagScheme.findMany({ where: { OR: [{ projectId }, { projectId: null }] }, orderBy: { code: 'asc' } }),
      db().tagBinding.findMany({ where: { projectId } }),
      db().tagDict.findMany({ where: { OR: [{ projectId }, { projectId: null }] }, orderBy: { code: 'asc' } }),
    ]);
    const schemeIds = schemes.map((s: any) => s.id);
    const dictIds = dicts.map((d: any) => d.id);
    const ids = new Set(schemeIds);
    const [versions, counts] = await Promise.all([
      schemeIds.length ? db().tagSchemeVersion.findMany({ where: { schemeId: { in: schemeIds } }, orderBy: { createdAt: 'asc' } }) : [],
      dictIds.length ? db().tagDictItem.groupBy({ by: ['dictId'], where: { dictId: { in: dictIds } }, _count: { _all: true } }) : [],
    ]);
    const [items, aliases, migrations] = await Promise.all([
      db().tagSandboxItem.count({ where: { projectId } }), db().tagAlias.count({ where: { projectId } }), db().tagMigration.count({ where: { projectId } }),
    ]);
    const bindingRows = bindings.map((b: any) => ({ id: b.id, objectType: b.objectType, discipline: b.discipline, schemeId: b.schemeId, pinnedVersion: b.pinnedVersion, isDefault: b.isDefault }));
    res.json({
      contract: CONTRACT_VERSION,
      schemes: schemes.map((s: any) => ({
        id: s.id, projectId: s.projectId, code: s.code, name: s.name, objectType: s.objectType, extendsId: s.extendsId, archived: s.archived, rev: s.rev,
        versions: versions.filter((v: any) => v.schemeId === s.id && ids.has(v.schemeId)).map((v: any) => ({
          id: v.id, version: v.version, status: v.status, changelog: v.changelog, approvalRef: v.approvalRef, checksum: v.checksum, rev: v.rev, publishedAt: v.publishedAt, updatedAt: v.updatedAt,
        })),
      })),
      bindings: bindingRows,
      bindingIssues: bindingConflicts(bindings.map((b: any) => ({ objectType: b.objectType, discipline: b.discipline || undefined, schemeCode: schemes.find((s: any) => s.id === b.schemeId)?.code || b.schemeId }))).map((i) => i.message),
      dictionaries: dicts.map((d: any) => ({ id: d.id, projectId: d.projectId, code: d.code, name: d.name, external: d.external, rev: d.rev, count: counts.find((c: any) => c.dictId === d.id)?._count._all || 0 })),
      counts: { items, aliases, migrations },
    });
  }));

  // ── Схемы ──────────────────────────────────────────────────────────────
  app.get(`${BASE}/schemes/:id`, handle(async (req, res) => {
    const scheme = await requireScheme(String(req.params.id), String(req.params.projectId));
    const versions = await db().tagSchemeVersion.findMany({ where: { schemeId: scheme.id }, orderBy: { createdAt: 'asc' } });
    res.json({ scheme: { ...scheme, overlay: parseJson(scheme.overlayJson, {}) }, versions: versions.map((v: any) => ({ ...v, definition: defOf(v), definitionJson: undefined })) });
  }));

  app.post(`${BASE}/schemes`, handle(async (req, res) => {
    const projectId = String(req.params.projectId);
    const b = req.body || {};
    const code = String(b.code || '').trim();
    if (!/^[A-Za-z][A-Za-z0-9_-]{0,39}$/.test(code)) bad('Код схемы: латиница, цифры, «_» и «-», начинается с буквы');
    if (b.library) assertLibraryWriter(req, null);
    const name = String(b.name || '').trim() || code;
    if (await db().tagScheme.findFirst({ where: { projectId: b.library ? null : projectId, code } })) bad(`Схема с кодом «${code}» уже есть`, 409);
    let def: SchemeDef = b.def;
    let extendsId: string | null = null;
    if (b.fromSchemeId) {
      const src = await requireScheme(String(b.fromSchemeId), projectId, 'Исходная схема не найдена');
      const lv = latestOf(await db().tagSchemeVersion.findMany({ where: { schemeId: src.id } }), 'any');
      if (!lv) return bad('У исходной схемы нет версий');
      def = defOf(lv);
      if (b.inherit) extendsId = src.id;
    }
    if (!def) def = emptyScheme(String(b.objectType || code), name);
    const scheme = await db().tagScheme.create({ data: { projectId: b.library ? null : projectId, code, name, objectType: def.objectType || String(b.objectType || ''), extendsId, createdById: actorOf(req).id || null } });
    const version = await db().tagSchemeVersion.create({ data: { schemeId: scheme.id, version: '1.0.0', status: 'draft', definitionJson: JSON.stringify(def), createdById: actorOf(req).id || null } });
    res.json({ scheme, versionId: version.id });
  }));

  app.put(`${BASE}/schemes/:id`, handle(async (req, res) => {
    const s = await writableScheme(req, String(req.params.id), String(req.params.projectId));
    checkRev(s.rev, req.body?.rev, 'Схема');
    const data: any = { rev: { increment: 1 } };
    if (typeof req.body?.name === 'string') data.name = req.body.name.trim() || s.name;
    if (typeof req.body?.objectType === 'string') data.objectType = req.body.objectType.trim();
    if (typeof req.body?.archived === 'boolean') data.archived = req.body.archived;
    const upd = await db().tagScheme.updateMany({ where: { id: s.id, rev: s.rev }, data });
    if (!upd.count) bad('Схему изменил другой человек', 409);
    res.json({ ok: true });
  }));

  app.delete(`${BASE}/schemes/:id`, handle(async (req, res) => {
    const id = String(req.params.id);
    await writableScheme(req, id, String(req.params.projectId));
    if (await db().tagSandboxItem.count({ where: { schemeId: id } })) bad('У схемы есть позиции стенда: её можно только архивировать', 409);
    if (await db().tagBinding.count({ where: { schemeId: id } })) bad('Схема используется в привязке проекта', 409);
    await db().tagSchemeVersion.deleteMany({ where: { schemeId: id } });
    await db().tagScheme.delete({ where: { id } });
    res.json({ ok: true });
  }));

  app.put(`${BASE}/schemes/:id/versions/:vid`, handle(async (req, res) => {
    const projectId = String(req.params.projectId);
    const scheme = await writableScheme(req, String(req.params.id), projectId);
    const v = await db().tagSchemeVersion.findUnique({ where: { id: String(req.params.vid) } });
    if (!v || v.schemeId !== scheme.id) return bad('Версия не найдена', 404);
    if (v.status !== 'draft') bad('Опубликованную версию править нельзя: создайте новый черновик', 409);
    checkRev(v.rev, req.body?.rev, 'Черновик');
    const def: SchemeDef = req.body?.def;
    if (!def || !Array.isArray(def.segments)) bad('Нет описания схемы');
    const issues = validateScheme(def, await loadDictMap(db(), projectId));
    // E7: кто последним правил определение — ему же публиковать нельзя при «четырёх глазах»
    const data: any = { definitionJson: JSON.stringify(def), lastEditedById: actorOf(req).id || null, rev: { increment: 1 } };
    if (typeof req.body?.version === 'string') { if (!/^\d+\.\d+\.\d+$/.test(req.body.version)) bad('Версия вида 1.2.3'); data.version = req.body.version; }
    if (typeof req.body?.changelog === 'string') data.changelog = req.body.changelog;
    const upd = await db().tagSchemeVersion.updateMany({ where: { id: v.id, rev: v.rev }, data });
    if (!upd.count) bad('Черновик изменил другой человек', 409);
    res.json({ ok: true, rev: v.rev + 1, issues: issues.map((i) => ({ ...i, explain: explain(i) })) });
  }));

  app.post(`${BASE}/schemes/:id/versions`, handle(async (req, res) => {
    const scheme = await writableScheme(req, String(req.params.id), String(req.params.projectId));
    const schemeId = scheme.id;
    const versions: VersionRow[] = await db().tagSchemeVersion.findMany({ where: { schemeId } });
    const draft = versions.find((v) => v.status === 'draft');
    if (draft) return res.json({ id: draft.id, existing: true });
    const pub = latestOf(versions);
    if (!pub) return bad('Нет опубликованной версии, от которой отталкиваться');
    const v = await db().tagSchemeVersion.create({ data: { schemeId, version: bumpVersion(pub.version, 'minor'), status: 'draft', definitionJson: pub.definitionJson, createdById: actorOf(req).id || null, lastEditedById: actorOf(req).id || null } });
    res.json({ id: v.id, existing: false });
  }));

  app.post(`${BASE}/schemes/:id/versions/:vid/publish`, handle(async (req, res) => {
    const projectId = String(req.params.projectId);
    const scheme = await writableScheme(req, String(req.params.id), projectId);
    const v = await db().tagSchemeVersion.findUnique({ where: { id: String(req.params.vid) } });
    if (!v || v.schemeId !== scheme.id) return bad('Версия не найдена', 404);
    if (v.status !== 'draft' && v.status !== 'review') bad('Опубликовать можно только черновик или версию на проверке', 409);
    const version = String(req.body?.version || v.version);
    const changelog = String(req.body?.changelog ?? v.changelog).trim();
    if (!changelog) bad('Для публикации нужен список изменений', 422);
    const siblings: VersionRow[] = await db().tagSchemeVersion.findMany({ where: { schemeId: v.schemeId } });
    const last = latestOf(siblings);
    if (last && compareVersion(version, last.version) <= 0) bad(`Номер версии должен быть выше ${last.version}`, 422);
    const def = defOf(v);
    const issues = validateScheme(def, await loadDictMap(db(), projectId)).filter((i) => i.severity === 'error');
    if (issues.length) return res.status(422).json({ error: `Схема не проходит проверку: ${issues[0].message}`, issues });
    const actor = actorOf(req);
    const settings = await db().tagSettings.findUnique({ where: { projectId } });
    const fourEyesEnabled = Boolean(settings?.fourEyes) || process.env.LKIN_TAGGING_FOUR_EYES === '1';
    // E7: при «четырёх глазах» публикуется только версия на проверке, и не тем, кто её создал,
    // отправил или последним правил: иначе Б переписывал черновик А и сам же его публиковал
    if (fourEyesEnabled && v.status !== 'review') bad('Включено правило четырёх глаз: сначала отправьте версию на проверку', 409);
    if (fourEyesEnabled && actor.id && (v.createdById === actor.id || v.submittedById === actor.id || v.lastEditedById === actor.id)) {
      bad('Включено правило четырёх глаз: утверждать должен другой человек, не автор и не последний правивший', 403);
    }
    const now = new Date();
    const reviewMeta = v.status === 'review' ? { reviewedById: actor.id || null, reviewedAt: now } : {};
    await db().tagSchemeVersion.update({
      where: { id: v.id },
      data: {
        version,
        changelog,
        approvalRef: String(req.body?.approvalRef || ''),
        status: 'published',
        checksum: checksum(def),
        publishedById: actor.id || null,
        publishedAt: now,
        ...reviewMeta,
        rev: { increment: 1 },
      },
    });
    res.json({ ok: true, version });
  }));

  app.post(`${BASE}/schemes/:id/versions/:vid/archive`, handle(async (req, res) => {
    const projectId = String(req.params.projectId);
    const scheme = await writableScheme(req, String(req.params.id), projectId);
    const v = await db().tagSchemeVersion.findUnique({ where: { id: String(req.params.vid) } });
    if (!v || v.schemeId !== scheme.id) return bad('Версия не найдена', 404);
    if (await db().tagBinding.count({ where: { projectId, schemeId: v.schemeId, pinnedVersion: v.version } })) bad('На эту версию закреплена привязка проекта', 409);
    await db().tagSchemeVersion.update({ where: { id: v.id }, data: { status: 'archived', rev: { increment: 1 } } });
    res.json({ ok: true });
  }));

  app.get(`${BASE}/schemes/:id/diff`, handle(async (req, res) => {
    const scheme = await requireScheme(String(req.params.id), String(req.params.projectId));
    const a = await db().tagSchemeVersion.findUnique({ where: { id: String(req.query.from || '') } });
    const b = await db().tagSchemeVersion.findUnique({ where: { id: String(req.query.to || '') } });
    if (!a || !b || a.schemeId !== scheme.id || b.schemeId !== scheme.id) return bad('Версии не найдены', 404);
    res.json(diffSchemes(defOf(a), defOf(b)));
  }));

  // ── Справочники ────────────────────────────────────────────────────────
  app.get(`${BASE}/dictionaries/:id`, handle(async (req, res) => {
    const projectId = String(req.params.projectId);
    const d = await requireDict(String(req.params.id), projectId);
    const items = await db().tagDictItem.findMany({ where: { dictId: d.id }, orderBy: { sort: 'asc' } });
    const dict = { code: d.code, name: d.name, external: d.external, items: items.map(dictItemOf) };
    const scopedSchemes = await db().tagScheme.findMany({ where: { OR: [{ projectId }, { projectId: null }] }, select: { id: true } });
    const scopedSchemeIds = scopedSchemes.map((s: any) => s.id);
    const used: Array<{ scheme: string; segment: string }> = [];
    const scopedVersions = scopedSchemeIds.length
      ? await db().tagSchemeVersion.findMany({ where: { schemeId: { in: scopedSchemeIds } }, select: { schemeId: true, definitionJson: true, status: true } })
      : [];
    for (const v of scopedVersions) {
      const def = defOf(v);
      for (const s of def?.segments || []) if (s.kind === 'dict' && s.dictionary === d.code) used.push({ scheme: v.schemeId, segment: s.key });
    }
    res.json({ id: d.id, rev: d.rev, projectId: d.projectId, dictionary: dict, issues: validateDictionary(dict as any), usedIn: used });
  }));

  app.post(`${BASE}/dictionaries`, handle(async (req, res) => {
    const projectId = String(req.params.projectId);
    const code = String(req.body?.code || '').trim();
    if (!/^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(code)) bad('Код справочника: латиница, цифры и «_»');
    if (req.body?.library) assertLibraryWriter(req, null);
    if (await db().tagDict.findFirst({ where: { projectId: req.body?.library ? null : projectId, code } })) bad(`Справочник «${code}» уже есть`, 409);
    const d = await db().tagDict.create({ data: { projectId: req.body?.library ? null : projectId, code, name: String(req.body?.name || code), external: !!req.body?.external } });
    res.json({ id: d.id });
  }));

  app.put(`${BASE}/dictionaries/:id`, handle(async (req, res) => {
    const d = await writableDict(req, String(req.params.id), String(req.params.projectId));
    checkRev(d.rev, req.body?.rev, 'Справочник');
    const items: DictItem[] = Array.isArray(req.body?.items) ? req.body.items : bad('Нет списка кодов');
    const dict = { code: d.code, name: String(req.body?.name ?? d.name), external: !!req.body?.external, items };
    const errors = validateDictionary(dict as any).filter((i) => i.severity === 'error');
    if (errors.length) return res.status(422).json({ error: errors[0].message, issues: errors });
    await db().$transaction(async (tx: any) => {
      const upd = await tx.tagDict.updateMany({ where: { id: d.id, rev: d.rev }, data: { name: dict.name, external: dict.external, rev: { increment: 1 } } });
      if (!upd.count) bad('Справочник изменил другой человек', 409);
      await tx.tagDictItem.deleteMany({ where: { dictId: d.id } });
      await tx.tagDictItem.createMany({ data: items.map((it, i) => ({ id: randomUUID(), ...dictRowData(it, d.id, i) })) });
    });
    res.json({ ok: true, rev: d.rev + 1 });
  }));

  app.delete(`${BASE}/dictionaries/:id`, handle(async (req, res) => {
    const projectId = String(req.params.projectId);
    const d = await writableDict(req, String(req.params.id), projectId);
    const versionsToCheck = d.projectId
      ? await (async () => {
          const ps = await db().tagScheme.findMany({ where: { projectId: d.projectId }, select: { id: true } });
          const ids = ps.map((s: any) => s.id);
          return ids.length ? db().tagSchemeVersion.findMany({ where: { schemeId: { in: ids } }, select: { definitionJson: true } }) : [];
        })()
      : await db().tagSchemeVersion.findMany({ select: { definitionJson: true } });
    for (const v of versionsToCheck) {
      if ((defOf(v)?.segments || []).some((s) => s.kind === 'dict' && s.dictionary === d.code)) bad('На справочник ссылаются схемы', 409);
    }
    await db().tagDictItem.deleteMany({ where: { dictId: d.id } });
    await db().tagDict.delete({ where: { id: d.id } });
    res.json({ ok: true });
  }));

  // ── Привязки ───────────────────────────────────────────────────────────
  app.put(`${BASE}/bindings`, handle(async (req, res) => {
    const projectId = String(req.params.projectId);
    const list: any[] = Array.isArray(req.body?.bindings) ? req.body.bindings : bad('Нет списка привязок');
    const schemes = await db().tagScheme.findMany({ where: { OR: [{ projectId }, { projectId: null }] } });
    const rows = list.map((b) => ({ objectType: String(b.objectType || '').trim(), discipline: String(b.discipline || ''), schemeId: String(b.schemeId || ''), pinnedVersion: String(b.pinnedVersion || ''), isDefault: !!b.isDefault }));
    for (const r of rows) {
      if (!r.objectType) bad('У привязки нет типа объекта');
      if (!schemes.some((s: any) => s.id === r.schemeId)) bad('Привязка ссылается на неизвестную схему');
    }
    const conflicts = bindingConflicts(rows.map((r) => ({ objectType: r.objectType, discipline: r.discipline || undefined, schemeCode: r.schemeId })));
    if (conflicts.length) bad(conflicts[0].message, 422);
    await db().$transaction(async (tx: any) => {
      await tx.tagBinding.deleteMany({ where: { projectId } });
      await tx.tagBinding.createMany({ data: rows.map((r) => ({ id: randomUUID(), projectId, ...r })) });
    });
    res.json({ ok: true });
  }));

  app.get(`${BASE}/resolve`, handle(async (req, res) => {
    const projectId = String(req.params.projectId);
    const bindings = await db().tagBinding.findMany({ where: { projectId } });
    const schemes = await db().tagScheme.findMany({ where: { OR: [{ projectId }, { projectId: null }] } });
    const r = resolveBinding(bindings.map((b: any) => ({ objectType: b.objectType, discipline: b.discipline || undefined, schemeCode: schemes.find((s: any) => s.id === b.schemeId)?.code || '', pinnedVersion: b.pinnedVersion || undefined })), { objectType: String(req.query.objectType || ''), discipline: String(req.query.discipline || '') || undefined });
    res.json(r);
  }));

  // ── Пакеты и перенос ───────────────────────────────────────────────────
  app.get(`${BASE}/packages/export`, handle(async (req, res) => {
    const projectId = String(req.params.projectId);
    const proj = await db().project.findUnique({ where: { id: projectId }, select: { name: true } });
    res.json(await projectPackage(projectId, proj?.name || projectId));
  }));

  app.post(`${BASE}/packages/preview`, handle(async (req, res) => {
    let pkg: TaggingPackage;
    try { const r = readPackage(req.body?.package); pkg = r.pkg; if (!r.checksumOk) res.setHeader('X-Tagging-Checksum', 'mismatch'); } catch (e: any) { return bad(e.message, 422); }
    const plan = planTransfer(pkg, await projectState(String(req.params.projectId)));
    res.json({ plan, checksumOk: res.getHeader('X-Tagging-Checksum') !== 'mismatch' });
  }));

  app.post(`${BASE}/packages/import`, handle(async (req, res) => {
    let pkg: TaggingPackage;
    try { const r = readPackage(req.body?.package); pkg = r.pkg; if (!r.checksumOk && !req.body?.acceptBadChecksum) bad('Отпечаток пакета не сходится: файл изменён. Подтвердите ввод', 422); } catch (e: any) { return bad(e.message, e.status || 422); }
    res.json(await applyPackage(req, String(req.params.projectId), pkg, req.body?.mapping || []));
  }));

  async function sourcePackage(req: Request): Promise<TaggingPackage> {
    const sid = String(req.body?.sourceProjectId || req.query.sourceProjectId || '');
    if (!sid) bad('Не выбран проект-источник');
    const user = (req as any).authUser;
    if (!(await canSeeProject(String(user.id), sid, isPrivilegedUser(user)))) bad('Проект-источник недоступен', 403);
    const proj = await db().project.findUnique({ where: { id: sid }, select: { name: true } });
    return projectPackage(sid, proj?.name || sid);
  }

  app.post(`${BASE}/transfer/preview`, handle(async (req, res) => {
    const pkg = await sourcePackage(req);
    res.json({ plan: planTransfer(pkg, await projectState(String(req.params.projectId))), source: { name: pkg.name, schemes: pkg.schemes.length, dictionaries: pkg.dictionaries.length } });
  }));

  app.post(`${BASE}/transfer/apply`, handle(async (req, res) => {
    const pkg = await sourcePackage(req);
    res.json(await applyPackage(req, String(req.params.projectId), pkg, req.body?.mapping || []));
  }));

  app.post(`${BASE}/seed-demo`, handle(async (req, res) => {
    res.json(await ensureTaggingDemo(String(req.params.projectId), true));
  }));

  // ── Расчётные маршруты (ничего не пишут): проверка, разбор, предпросмотр ─
  const defFrom = async (req: Request): Promise<{ def: SchemeDef; dicts: any }> => {
    const projectId = String(req.params.projectId);
    let def: SchemeDef | undefined = req.body?.def;
    if (!def && req.body?.versionId) {
      const v = await db().tagSchemeVersion.findUnique({ where: { id: String(req.body.versionId) } });
      if (!v) return bad('Версия не найдена', 404);
      await requireScheme(v.schemeId, projectId, 'Версия не найдена');
      def = defOf(v);
    }
    if (!def) return bad('Нет схемы для расчёта');
    return { def, dicts: await loadDictMap(db(), projectId) };
  };

  app.post(`${BASE}/calc/compile`, handle(async (req, res) => {
    const { def, dicts } = await defFrom(req);
    const c = compileScheme(def, dicts);
    res.json({ regex: c.regex, flags: c.flags, fragments: c.fragments, errors: c.errors, issues: validateScheme(def, dicts) });
  }));

  app.post(`${BASE}/calc/preview`, handle(async (req, res) => {
    const { def, dicts } = await defFrom(req);
    const r = composeTag(def, dicts, { attrs: req.body?.attrs, values: req.body?.values, parentTag: req.body?.parentTag, date: today() });
    res.json({ ...r, issues: r.issues.map((i) => ({ ...i, explain: explain(i) })) });
  }));

  app.post(`${BASE}/calc/parse`, handle(async (req, res) => {
    const { def, dicts } = await defFrom(req);
    const r = parseTag(def, String(req.body?.tag || ''), dicts, { date: today() });
    res.json({ ...r, candidates: r.candidates.map((c) => ({ ...c, issues: c.issues.map((i) => ({ ...i, explain: explain(i) })) })) });
  }));
}
