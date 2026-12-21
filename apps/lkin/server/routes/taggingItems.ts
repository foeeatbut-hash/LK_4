/**
 * «Тегирование»: позиции стенда, исключения, выдача номеров, ввоз и вывод файла.
 * Позиции стенда — тестовые: правило проверяется на них, настоящие теги не затрагиваются.
 */
import type { Express } from 'express';
import { randomUUID } from 'node:crypto';
import { getPrisma } from '../context.js';
import {
  allocateMany, composeTag, counterScopeKey, explain, parseTag, planImport, stateFromUsed, validateRegistry, validateReserve, tagKeyOf,
  type CounterReserve, type DictMap, type EngineItem, type Issue, type SchemeDef, type SeqSegment, type TagOverride,
} from '../../src/tagging/engine/index.js';
import {
  actorOf, addHistory, activeFor, allocateNumbers, bad, checkRev, composeFor, defOf, engineItemOf, handle, itemOut, latestOf, loadDictMap, parseJson, today, type VersionRow,
} from '../taggingStore.js';

const BASE = '/api/projects/:projectId/tagging';

/** Id резерва счётчика; у резервов, заведённых до E9 без id, — заменитель по месту в списке и диапазону */
export const reserveIdOf = (r: { id?: string; from: number; to: number }, index: number): string => r.id || `legacy-${index}-${r.from}-${r.to}`;
const STATUSES = ['draft', 'active', 'frozen', 'issued', 'retired'];

interface Resolved { schemeId: string; code: string; version: string; def: SchemeDef }

/** Схема позиции: по привязке или по `schemeId`; версия — закреплённая за позицией либо последняя опубликованная */
async function schemeOfItem(db: any, projectId: string, row: { objectType?: string; schemeId?: string | null; schemeVersion?: string }, cache: Map<string, Resolved | null>): Promise<Resolved | null> {
  const key = `${row.schemeId || ''}|${row.schemeVersion || ''}|${row.objectType || ''}`;
  if (cache.has(key)) return cache.get(key)!;
  let out: Resolved | null = null;
  if (row.schemeId) {
    const s = await db.tagScheme.findUnique({ where: { id: row.schemeId } });
    if (s && (s.projectId === projectId || s.projectId === null)) {
      const versions: VersionRow[] = await db.tagSchemeVersion.findMany({ where: { schemeId: s.id } });
      const v = versions.find((x) => x.version === row.schemeVersion) || latestOf(versions);
      if (v) out = { schemeId: s.id, code: s.code, version: v.version, def: defOf(v) };
    }
  } else if (row.objectType) {
    const a = await activeFor(db, projectId, row.objectType);
    if (a) out = { schemeId: a.scheme.id, code: a.scheme.code, version: a.version.version, def: a.def };
  }
  cache.set(key, out);
  return out;
}

export function registerTaggingItemRoutes(app: Express): void {
  const db = () => getPrisma();

  async function computeIssues(projectId: string): Promise<{ rows: any[]; issues: Map<string, Issue[]>; duplicates: number; gaps: number; dicts: DictMap }> {
    const rows = await db().tagSandboxItem.findMany({ where: { projectId }, orderBy: { createdAt: 'asc' } });
    const dicts = await loadDictMap(db(), projectId);
    const cache = new Map<string, Resolved | null>();
    const resolved = new Map<string, Resolved | null>();
    for (const r of rows) resolved.set(r.id, await schemeOfItem(db(), projectId, r, cache));
    const byId = new Map<string, any>(rows.map((r: any) => [r.id, r]));
    const aliases = await db().tagAlias.findMany({ where: { projectId, source: 'sandbox' }, select: { oldKey: true } });
    const items: EngineItem[] = rows.map((r: any) => engineItemOf(r, r.parentId ? byId.get(r.parentId)?.tag : undefined));
    const check = validateRegistry(items, (it) => { const x = resolved.get(it.id); return x ? { scheme: x.def, dicts, code: x.code } : null; }, { date: today(), externalKeys: aliases.map((a: any) => a.oldKey) });
    return { rows, issues: check.byId, duplicates: check.duplicates.length, gaps: check.gaps.length, dicts };
  }

  app.get(`${BASE}/items`, handle(async (req, res) => {
    const projectId = String(req.params.projectId);
    const { rows, issues, duplicates, gaps } = await computeIssues(projectId);
    const q = String(req.query.q || '').trim().toUpperCase();
    const status = String(req.query.status || '');
    const onlyIssues = req.query.issues === '1';
    const onlyEx = req.query.exceptions === '1';
    const objectType = String(req.query.objectType || '');
    const seg = String(req.query.seg || '');
    const segVal = String(req.query.segval || '').toUpperCase();
    let list = rows.map((r: any) => ({ ...itemOut(r), issues: (issues.get(r.id) || []).map((i) => ({ code: i.code, severity: i.severity, segment: i.segment, message: i.message, hint: i.hint })) }));
    const all = list;
    if (q) list = list.filter((i: any) => i.tag.toUpperCase().includes(q) || Object.values(i.attrs).some((v: any) => String(v).toUpperCase().includes(q)));
    if (status) list = list.filter((i: any) => i.status === status);
    if (objectType) list = list.filter((i: any) => i.objectType === objectType);
    if (onlyIssues) list = list.filter((i: any) => i.issues.some((x: any) => x.severity === 'error'));
    if (onlyEx) list = list.filter((i: any) => i.override);
    if (seg) list = list.filter((i: any) => String(i.values[seg] ?? '').toUpperCase() === segVal);
    const limit = Math.min(Number(req.query.limit) || 2000, 20000);
    const offset = Number(req.query.offset) || 0;
    res.json({
      total: list.length, items: list.slice(offset, offset + limit),
      summary: {
        all: all.length, errors: all.filter((i: any) => i.issues.some((x: any) => x.severity === 'error')).length, warnings: all.filter((i: any) => !i.issues.some((x: any) => x.severity === 'error') && i.issues.length).length,
        exceptions: all.filter((i: any) => i.override).length, frozen: all.filter((i: any) => i.status === 'frozen' || i.status === 'issued').length, duplicates, gaps,
      },
    });
  }));

  /** Создание позиции: схема по привязке, номера — из счётчика, тег — по схеме */
  async function createItem(projectId: string, b: any, actor: { id: string; name: string }, cache: Map<string, Resolved | null>): Promise<any> {
    const objectType = String(b.objectType || '');
    const sch = await schemeOfItem(db(), projectId, { objectType, schemeId: b.schemeId || null, schemeVersion: b.schemeVersion || '' }, cache);
    if (!sch) return bad(`Для типа «${objectType}» в проекте нет схемы: создайте привязку`, 422);
    const dicts = await loadDictMap(db(), projectId);
    const attrs: Record<string, string> = { ...(b.attrs || {}) };
    let values: Record<string, string> = { ...(b.values || {}) };
    let parentTag: string | undefined;
    if (b.parentId) {
      const p = await db().tagSandboxItem.findUnique({ where: { id: String(b.parentId) } });
      if (!p || p.projectId !== projectId) return bad('Родитель не найден', 404);
      parentTag = p.tag;
    }
    if (b.tag && !Object.keys(values).length) {
      const pr = parseTag(sch.def, String(b.tag), dicts, { date: today() });
      if (!pr.candidates[0] || !pr.ok) return bad(`Тег «${b.tag}» не разобран по схеме «${sch.code}»`, 422);
      values = pr.candidates[0].values;
    }
    let r = composeTag(sch.def, dicts, { attrs, values, parentTag, date: today() });
    for (const need of r.needsCounters) {
      const seg = sch.def.segments.find((s) => s.key === need.key) as SeqSegment;
      const [a] = await allocateNumbers(projectId, sch.schemeId, sch.code, sch.def, seg, r.values, 1, actor.name);
      values[seg.key] = a.text;
      r = composeTag(sch.def, dicts, { attrs, values: { ...values }, parentTag, date: today() });
    }
    if (!r.complete || (r.issues.some((i) => i.severity === 'error') && !b.allowInvalid)) {
      throw Object.assign(new Error(r.issues.find((i) => i.severity === 'error')?.message || 'Тег не собран'), { status: 422, issues: r.issues });
    }
    const id = randomUUID();
    const row = await db().tagSandboxItem.create({
      data: { id, projectId, objectType, schemeId: sch.schemeId, schemeVersion: sch.version, attrsJson: JSON.stringify(attrs), valuesJson: JSON.stringify(r.values), tag: r.tag, tagKey: tagKeyOf(r.tag, sch.def.uniqueness), parentId: b.parentId || null, status: STATUSES.includes(b.status) ? b.status : 'active', createdById: actor.id || null },
    });
    await addHistory(db(), { projectId, itemId: id, kind: 'created', after: { tag: r.tag, values: r.values } }, actor);
    return row;
  }

  const failure = (res: any, e: any) => {
    if (e?.issues) return res.status(e.status || 422).json({ error: e.message, issues: e.issues.map((i: Issue) => ({ ...i, explain: explain(i) })) });
    throw e;
  };

  app.post(`${BASE}/items`, handle(async (req, res) => {
    try {
      const row = await createItem(String(req.params.projectId), req.body || {}, actorOf(req), new Map());
      res.json({ item: itemOut(row) });
    } catch (e) { failure(res, e); }
  }));

  app.patch(`${BASE}/items/:id`, handle(async (req, res) => {
    const projectId = String(req.params.projectId);
    const row = await db().tagSandboxItem.findUnique({ where: { id: String(req.params.id) } });
    if (!row || row.projectId !== projectId) return bad('Позиция не найдена', 404);
    checkRev(row.rev, req.body?.rev, 'Позиция');
    // E10: статус этим маршрутом не меняется (для него `/status`), поэтому присланный `status`
    // больше не открывает правку замороженной или выданной позиции
    if (row.status === 'frozen' || row.status === 'issued') bad('Позиция заморожена: сначала снимите заморозку', 409);
    const sch = await schemeOfItem(db(), projectId, row, new Map());
    if (!sch) return bad('Схема позиции не найдена', 422);
    const dicts = await loadDictMap(db(), projectId);
    const attrs = { ...parseJson<Record<string, string>>(row.attrsJson, {}), ...(req.body?.attrs || {}) };
    const values = { ...parseJson<Record<string, string>>(row.valuesJson, {}), ...(req.body?.values || {}) };
    for (const [k, v] of Object.entries(values)) if (v === '' || v === null) delete values[k];
    const ov = parseJson<TagOverride | null>(row.overrideJson, null);
    const parent = row.parentId ? await db().tagSandboxItem.findUnique({ where: { id: row.parentId } }) : null;
    const c = composeFor(sch.def, dicts, { attrs, values, override: ov, parentTag: parent?.tag }, today());
    const tag = c.tag || row.tag;
    const data: any = { attrsJson: JSON.stringify(attrs), valuesJson: JSON.stringify(c.compose.values && c.compose.complete ? c.compose.values : values), tag, tagKey: tagKeyOf(tag, sch.def.uniqueness), rev: { increment: 1 } };
    const upd = await db().tagSandboxItem.updateMany({ where: { id: row.id, projectId, rev: row.rev }, data });
    if (!upd.count) bad('Позицию изменил другой человек', 409);
    await addHistory(db(), { projectId, itemId: row.id, kind: 'changed', before: { tag: row.tag, values: parseJson(row.valuesJson, {}) }, after: { tag, values } }, actorOf(req));
    res.json({ item: itemOut(await db().tagSandboxItem.findUnique({ where: { id: row.id } })), issues: c.compose.issues.map((i) => ({ ...i, explain: explain(i) })) });
  }));

  app.delete(`${BASE}/items/:id`, handle(async (req, res) => {
    const projectId = String(req.params.projectId);
    const row = await db().tagSandboxItem.findUnique({ where: { id: String(req.params.id) } });
    if (!row || row.projectId !== projectId) return bad('Позиция не найдена', 404);
    await db().tagSandboxItem.delete({ where: { id: row.id } });
    await addHistory(db(), { projectId, itemId: row.id, kind: 'deleted', before: { tag: row.tag } }, actorOf(req));
    res.json({ ok: true });
  }));

  app.post(`${BASE}/items/:id/status`, handle(async (req, res) => {
    const projectId = String(req.params.projectId);
    const row = await db().tagSandboxItem.findUnique({ where: { id: String(req.params.id) } });
    if (!row || row.projectId !== projectId) return bad('Позиция не найдена', 404);
    const status = String(req.body?.status || '');
    if (!STATUSES.includes(status)) bad('Неизвестный статус');
    await db().tagSandboxItem.update({ where: { id: row.id }, data: { status, rev: { increment: 1 } } });
    await addHistory(db(), { projectId, itemId: row.id, kind: status === 'frozen' ? 'frozen' : 'changed', before: { status: row.status }, after: { status }, reason: String(req.body?.reason || '') }, actorOf(req));
    res.json({ ok: true });
  }));

  app.post(`${BASE}/items/:id/override`, handle(async (req, res) => {
    const projectId = String(req.params.projectId);
    const row = await db().tagSandboxItem.findUnique({ where: { id: String(req.params.id) } });
    if (!row || row.projectId !== projectId) return bad('Позиция не найдена', 404);
    checkRev(row.rev, req.body?.rev, 'Позиция');
    const b = req.body || {};
    if (!String(b.reason || '').trim()) bad('Для исключения нужна причина', 422);
    if (b.mode !== 'tag' && b.mode !== 'segments') bad('Вид исключения: tag или segments');
    if (b.mode === 'tag' && !String(b.tag || '').trim()) bad('Не указан тег исключения', 422);
    const actor = actorOf(req);
    const ov: TagOverride = {
      mode: b.mode, ...(b.mode === 'tag' ? { tag: String(b.tag).trim() } : { values: b.values || {} }), waive: Array.isArray(b.waive) ? b.waive.map(String) : [],
      reason: String(b.reason).trim(), by: actor.name, at: new Date().toISOString(), scope: b.scope === 'locked' ? 'locked' : 'item', ...(b.expiresAt ? { expiresAt: String(b.expiresAt) } : {}),
    };
    const sch = await schemeOfItem(db(), projectId, row, new Map());
    if (!sch) return bad('Схема позиции не найдена', 422);
    const parent = row.parentId ? await db().tagSandboxItem.findUnique({ where: { id: row.parentId } }) : null;
    const c = composeFor(sch.def, await loadDictMap(db(), projectId), { attrs: parseJson(row.attrsJson, {}), values: parseJson(row.valuesJson, {}), override: ov, parentTag: parent?.tag }, today());
    if (!c.tag) bad('С таким исключением тег не собирается', 422);
    await db().tagSandboxItem.update({ where: { id: row.id }, data: { overrideJson: JSON.stringify(ov), tag: c.tag, tagKey: tagKeyOf(c.tag, sch.def.uniqueness), rev: { increment: 1 } } });
    await addHistory(db(), { projectId, itemId: row.id, kind: 'override', before: { tag: row.tag }, after: { tag: c.tag, override: ov }, reason: ov.reason }, actor);
    res.json({ ok: true, tag: c.tag });
  }));

  app.delete(`${BASE}/items/:id/override`, handle(async (req, res) => {
    const projectId = String(req.params.projectId);
    const row = await db().tagSandboxItem.findUnique({ where: { id: String(req.params.id) } });
    if (!row || row.projectId !== projectId) return bad('Позиция не найдена', 404);
    const sch = await schemeOfItem(db(), projectId, row, new Map());
    if (!sch) return bad('Схема позиции не найдена', 422);
    const parent = row.parentId ? await db().tagSandboxItem.findUnique({ where: { id: row.parentId } }) : null;
    const c = composeFor(sch.def, await loadDictMap(db(), projectId), { attrs: parseJson(row.attrsJson, {}), values: parseJson(row.valuesJson, {}), override: null, parentTag: parent?.tag }, today());
    const tag = c.tag || row.tag;
    await db().tagSandboxItem.update({ where: { id: row.id }, data: { overrideJson: '', tag, tagKey: tagKeyOf(tag, sch.def.uniqueness), rev: { increment: 1 } } });
    await addHistory(db(), { projectId, itemId: row.id, kind: 'override-removed', before: { tag: row.tag }, after: { tag } }, actorOf(req));
    res.json({ ok: true, tag });
  }));

  app.get(`${BASE}/items/:id/history`, handle(async (req, res) => {
    const projectId = String(req.params.projectId);
    const itemId = String(req.params.id);
    const rows = await db().tagHistory.findMany({ where: { itemId, projectId }, orderBy: { at: 'desc' }, take: 200 });
    const aliases = await db().tagAlias.findMany({ where: { itemId, projectId }, orderBy: { createdAt: 'desc' } });
    res.json({ history: rows.map((r: any) => ({ id: r.id, at: r.at, userName: r.userName, kind: r.kind, before: parseJson(r.beforeJson, null), after: parseJson(r.afterJson, null), reason: r.reason, migrationId: r.migrationId })), aliases });
  }));

  app.get(`${BASE}/aliases`, handle(async (req, res) => {
    const code = String(req.query.code || '').trim();
    const rows = await db().tagAlias.findMany({ where: { projectId: String(req.params.projectId), ...(code ? { oldKey: tagKeyOf(code) } : {}) }, orderBy: { createdAt: 'desc' }, take: 500 });
    res.json({ aliases: rows });
  }));

  app.post(`${BASE}/items/bulk`, handle(async (req, res) => {
    const projectId = String(req.params.projectId);
    const ids: string[] = Array.isArray(req.body?.ids) ? req.body.ids.map(String) : [];
    if (!ids.length) bad('Не выбраны позиции');
    const action = String(req.body?.action || '');
    if (action === 'delete') await db().tagSandboxItem.deleteMany({ where: { projectId, id: { in: ids } } });
    else if (action === 'status' && STATUSES.includes(String(req.body?.status))) await db().tagSandboxItem.updateMany({ where: { projectId, id: { in: ids } }, data: { status: String(req.body.status) } });
    else bad('Неизвестное действие');
    res.json({ ok: true, count: ids.length });
  }));

  /**
   * Сегмент номера и занятые номера области счётчика `схема|сегмент|область…` (для проверки резерва).
   * Схема не нашлась (область завели вручную) — сегмент «как есть», без пределов ширины.
   */
  async function seqOfScope(projectId: string, scopeKey: string): Promise<{ seg: SeqSegment; used: number[] }> {
    const [schemeCode, segKey] = scopeKey.split('|');
    const fallback: SeqSegment = { key: segKey || 'n', kind: 'seq', digits: 6 } as SeqSegment;
    const scheme = await db().tagScheme.findFirst({ where: { code: schemeCode, OR: [{ projectId }, { projectId: null }] } });
    if (!scheme) return { seg: fallback, used: [] };
    const versions: VersionRow[] = await db().tagSchemeVersion.findMany({ where: { schemeId: scheme.id } });
    const v = latestOf(versions) || latestOf(versions, 'any');
    const seg = (v ? defOf(v).segments || [] : []).find((x: any) => x.key === segKey && x.kind === 'seq') as SeqSegment | undefined;
    if (!seg) return { seg: fallback, used: [] };
    const rows = await db().tagSandboxItem.findMany({ where: { projectId, schemeId: scheme.id }, select: { valuesJson: true } });
    const used: number[] = [];
    for (const r of rows) {
      const vals = parseJson<Record<string, string>>(r.valuesJson, {});
      if (counterScopeKey(scheme.code, seg, vals) === scopeKey && /^\d+$/.test(vals[seg.key] ?? '')) used.push(parseInt(vals[seg.key], 10));
    }
    return { seg, used };
  }

  // ── Выдача номеров (контракт) ─────────────────────────────────────────
  app.post(`${BASE}/generate`, handle(async (req, res) => {
    const projectId = String(req.params.projectId);
    const b = req.body || {};
    const actor = actorOf(req);
    const a = await activeFor(db(), projectId, String(b.objectType || ''), String(b.discipline || ''));
    if (!a) return bad(`Для типа «${b.objectType}» нет схемы`, 422);
    const dicts = await loadDictMap(db(), projectId);
    const count = Math.max(1, Math.min(Number(b.count) || 1, 5000));
    const first = composeTag(a.def, dicts, { attrs: b.attrs, values: b.values, parentTag: b.parentTag, date: today() });
    const tags: any[] = [];
    if (!first.needsCounters.length) tags.push(first);
    else {
      const seg = a.def.segments.find((s) => s.key === first.needsCounters[0].key) as SeqSegment;
      // Пробная сборка с первым номером области, без записи (V3: номера «сгорали», когда тег не собирался
      // из-за пустого обязательного сегмента). Не собирается не из-за номера — счётчик не трогаем
      const probe = allocateMany(seg, stateFromUsed([]), a.def.counters, 1, { values: first.values })[0];
      const trial = probe?.ok ? composeTag(a.def, dicts, { attrs: b.attrs, values: { ...(b.values || {}), [seg.key]: probe.text }, parentTag: b.parentTag, date: today() }) : null;
      const blocking = trial ? trial.issues.filter((i) => i.severity === 'error' && i.segment !== seg.key) : [];
      if (blocking.length) {
        tags.push({ ...first, tag: '', ok: false, values: first.values, issues: trial!.issues.filter((i) => i.segment !== seg.key) });
      } else {
        const nums = await allocateNumbers(projectId, a.scheme.id, a.scheme.code, a.def, seg, first.values, count, actor.name);
        for (const n of nums) tags.push(composeTag(a.def, dicts, { attrs: b.attrs, values: { ...(b.values || {}), [seg.key]: n.text }, parentTag: b.parentTag, date: today() }));
      }
    }
    const out: any[] = [];
    for (const t of tags) {
      let id: string | undefined;
      if (b.persist && t.ok) {
        const row = await createItem(projectId, { objectType: b.objectType, discipline: b.discipline, attrs: b.attrs, values: t.values, parentId: b.parentId }, actor, new Map());
        id = row.id;
      }
      out.push({ tag: t.tag, ok: t.ok, values: t.values, parts: t.parts, issues: t.issues.map((i: Issue) => ({ ...i, explain: explain(i) })), id });
    }
    res.json({ scheme: { code: a.scheme.code, version: a.version.version }, tags: out });
  }));

  app.post(`${BASE}/counters/reserve`, handle(async (req, res) => {
    const projectId = String(req.params.projectId);
    const b = req.body || {};
    const scopeKey = String(b.scopeKey || '');
    const from = Number(b.from), to = Number(b.to);
    if (!scopeKey || !(from >= 0) || !(to >= from)) bad('Нужны область счётчика и диапазон');
    const c = await db().tagCounter.findUnique({ where: { projectId_scopeKey: { projectId, scopeKey } } });
    const existing = parseJson<CounterReserve[]>(c?.reservedJson, []);
    // E9: у резерва свой id — по нему его потом снимают (раньше id не было, и удаление не находило ничего)
    const reserve: CounterReserve = { id: randomUUID(), from, to, owner: String(b.owner || actorOf(req).name), ...(b.reason ? { reason: String(b.reason) } : {}), ...(b.expiresAt ? { expiresAt: String(b.expiresAt) } : {}) };
    // E9: резерв проверяется до записи — не пересекается ли с занятыми номерами и с другими резервами
    const seg = await seqOfScope(projectId, scopeKey);
    const issues = validateReserve(seg.seg, { used: seg.used, reserved: existing }, reserve).filter((i) => i.severity === 'error');
    if (issues.length) return res.status(422).json({ error: issues[0].message, issues });
    const reserved = [...existing, reserve];
    if (c) {
      const upd = await db().tagCounter.updateMany({ where: { id: c.id, rev: c.rev }, data: { reservedJson: JSON.stringify(reserved), rev: { increment: 1 } } });
      if (!upd.count) bad('Счётчик занят другим запросом, повторите', 409);
    } else await db().tagCounter.create({ data: { projectId, scopeKey, next: 1, reservedJson: JSON.stringify(reserved) } });
    res.json({ ok: true, reserved, reserve });
  }));

  app.get(`${BASE}/counters`, handle(async (req, res) => {
    const rows = await db().tagCounter.findMany({ where: { projectId: String(req.params.projectId) }, orderBy: { scopeKey: 'asc' } });
    // У старых резервов (до E9) id не было: отдаём им постоянный заменитель, по нему их и снимают
    res.json({ counters: rows.map((r: any) => ({ scopeKey: r.scopeKey, next: r.next, reserved: parseJson<CounterReserve[]>(r.reservedJson, []).map((x, i) => ({ ...x, id: reserveIdOf(x, i) })) })) });
  }));

  // ── Ввоз и вывод ──────────────────────────────────────────────────────
  app.post(`${BASE}/import/plan`, handle(async (req, res) => {
    const projectId = String(req.params.projectId);
    const sch = await schemeOfItem(db(), projectId, { objectType: String(req.body?.objectType || '') }, new Map());
    if (!sch) return bad('Для этого типа объектов нет схемы', 422);
    const rows = await db().tagSandboxItem.findMany({ where: { projectId }, select: { tagKey: true, id: true } });
    const plan = planImport(req.body?.rows || [], req.body?.mapping || [], sch.def, await loadDictMap(db(), projectId), new Map(rows.map((r: any) => [r.tagKey, r.id])), { date: today(), skipHeader: req.body?.skipHeader !== false });
    if (plan.rows.length > 20000) bad('В файле больше 20 000 строк', 413);
    res.json({ plan, scheme: { code: sch.code, version: sch.version } });
  }));

  app.post(`${BASE}/import/commit`, handle(async (req, res) => {
    const projectId = String(req.params.projectId);
    const objectType = String(req.body?.objectType || '');
    const sch = await schemeOfItem(db(), projectId, { objectType }, new Map());
    if (!sch) return bad('Для этого типа объектов нет схемы', 422);
    const actor = actorOf(req);
    const asException = !!req.body?.unparsedAsException;
    let created = 0, skipped = 0;
    const dictMap = await loadDictMap(db(), projectId);
    const data: any[] = [];
    for (const r of (req.body?.rows || []) as any[]) {
      const asEx = asException && !r.parsed && r.tag && !r.dupInFile && r.action === 'error';
      if (r.action !== 'create' && !asEx) { skipped++; continue; }
      let tag = String(r.tag || '');
      let override: TagOverride | null = null;
      if (!r.parsed) {
        if (!asException || !tag) { skipped++; continue; }
        override = { mode: 'tag', tag, reason: 'Ввоз из файла: тег не разобран по схеме', by: actor.name, at: new Date().toISOString(), scope: 'item' };
      } else tag = composeTag(sch.def, dictMap, { values: r.values, parentTag: undefined }).tag || tag;
      data.push({
        id: randomUUID(), projectId, objectType, schemeId: sch.schemeId, schemeVersion: sch.version, attrsJson: JSON.stringify(r.attrs || {}), valuesJson: JSON.stringify(r.values || {}),
        tag, tagKey: tagKeyOf(tag, sch.def.uniqueness), status: 'active', overrideJson: override ? JSON.stringify(override) : '', createdById: actor.id || null,
      });
    }
    for (let i = 0; i < data.length; i += 500) await db().tagSandboxItem.createMany({ data: data.slice(i, i + 500) });
    created = data.length;
    const historyRows = data.slice(0, 2000).map((d) => ({
      projectId, itemId: d.id, kind: 'created', userId: actor.id || null, userName: actor.name, afterJson: JSON.stringify({ tag: d.tag }), reason: 'Ввоз из файла',
    }));
    for (let i = 0; i < historyRows.length; i += 500) await db().tagHistory.createMany({ data: historyRows.slice(i, i + 500) });
    res.json({ created, skipped });
  }));

  app.get(`${BASE}/export.xlsx`, handle(async (req, res) => {
    const projectId = String(req.params.projectId);
    const { rows, issues } = await computeIssues(projectId);
    const ExcelJS = (await import('exceljs')).default;
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Стенд тегирования');
    const keys: string[] = [];
    for (const r of rows) for (const k of Object.keys(parseJson<Record<string, string>>(r.valuesJson, {}))) if (!keys.includes(k)) keys.push(k);
    ws.columns = [{ header: 'Тег', key: 'tag', width: 28 }, { header: 'Тип', key: 'type', width: 14 }, { header: 'Версия схемы', key: 'ver', width: 12 }, ...keys.map((k) => ({ header: k, key: `v_${k}`, width: 10 })),
      { header: 'Статус', key: 'status', width: 10 }, { header: 'Исключение', key: 'ex', width: 36 }, { header: 'Замечания', key: 'iss', width: 60 }];
    ws.getRow(1).font = { bold: true };
    ws.views = [{ state: 'frozen', ySplit: 1 }];
    for (const r of rows) {
      const v = parseJson<Record<string, string>>(r.valuesJson, {});
      const ov = parseJson<TagOverride | null>(r.overrideJson, null);
      ws.addRow({ tag: r.tag, type: r.objectType, ver: r.schemeVersion, ...Object.fromEntries(keys.map((k) => [`v_${k}`, v[k] ?? ''])), status: r.status, ex: ov ? `${ov.reason} (${ov.by || ''})` : '', iss: (issues.get(r.id) || []).map((i) => i.message).join('; ') });
    }
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="tagging-stand.xlsx"`);
    await wb.xlsx.write(res);
    res.end();
  }));

  app.get(`${BASE}/report`, handle(async (req, res) => {
    const { rows, issues, duplicates, gaps } = await computeIssues(String(req.params.projectId));
    const list = rows.filter((r: any) => (issues.get(r.id) || []).length).map((r: any) => ({ id: r.id, tag: r.tag, issues: issues.get(r.id) }));
    res.json({ total: rows.length, duplicates, gaps, withIssues: list.length, items: list.slice(0, 1000) });
  }));
}
