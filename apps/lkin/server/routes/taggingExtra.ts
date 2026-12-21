/**
 * Дополнительные маршруты «Тегирования» (п. 3):
 * 3.1 обновление базовой схемы, 3.2 резервы счётчиков,
 * 3.3 правило четырёх глаз (настройки, submit/reject), 3.4 влияние на документы (только чтение).
 */
import type { Express } from 'express';
import { getPrisma } from '../context.js';
import {
  extractOverlay, planBaseUpgrade,
  type CounterReserve, type SchemeOverlay,
} from '../../src/tagging/engine/index.js';
import { actorOf, addHistory, bad, checkRev, defOf, handle, latestOf, parseJson, type VersionRow } from '../taggingStore.js';
import { getTagDocImpact } from '../taggingDocImpact.js';
import { reserveIdOf } from './taggingItems.js';
import { assertLibraryWriter, assertTagPerm } from '../tagPermission.js';

const BASE = '/api/projects/:projectId/tagging';

export function registerTaggingExtraRoutes(app: Express): void {
  const db = () => getPrisma();
  const requireScheme = async (schemeId: string, projectId: string) => {
    const scheme = await db().tagScheme.findUnique({ where: { id: schemeId } });
    if (!scheme || (scheme.projectId !== projectId && scheme.projectId !== null)) return bad('Схема не найдена', 404);
    return scheme;
  };

  // ── 3.3 Настройки тегирования проекта (fourEyes) ──
  app.get(`${BASE}/settings`, handle(async (req, res) => {
    const projectId = String(req.params.projectId);
    const row = await db().tagSettings.findUnique({ where: { projectId } });
    res.json({ projectId, fourEyes: Boolean(row?.fourEyes), rev: row?.rev ?? 0 });
  }));

  // E6: правило «четырёх глаз» меняет тот, кто утверждает схемы (tagging.publish), со сверкой
  // `rev` и записью в журнал «Тегирования»: раньше выключить его мог любой, кто видит проект
  app.put(`${BASE}/settings`, handle(async (req, res) => {
    const projectId = String(req.params.projectId);
    await assertTagPerm(req, 'tagging.publish');
    const fourEyes = Boolean(req.body?.fourEyes);
    const existing = await db().tagSettings.findUnique({ where: { projectId } });
    checkRev(existing?.rev ?? 0, req.body?.rev, 'Настройки тегирования');
    let out: { fourEyes: boolean; rev: number };
    if (existing) {
      const upd = await db().tagSettings.updateMany({ where: { projectId, rev: existing.rev }, data: { fourEyes, rev: { increment: 1 } } });
      if (!upd.count) bad('Настройки тегирования изменил другой человек. Обновите страницу и повторите.', 409);
      out = { fourEyes, rev: existing.rev + 1 };
    } else {
      const created = await db().tagSettings.create({ data: { projectId, fourEyes, rev: 1 } });
      out = { fourEyes: created.fourEyes, rev: created.rev };
    }
    if (!existing || existing.fourEyes !== fourEyes) {
      await addHistory(db(), { projectId, itemId: `settings:${projectId}`, kind: 'settings', before: { fourEyes: Boolean(existing?.fourEyes) }, after: { fourEyes }, reason: String(req.body?.reason || '') }, actorOf(req));
    }
    res.json({ projectId, ...out });
  }));

  // ── 3.3 Отправка черновика на проверку (draft -> review) и возврат (review -> draft) ──
  app.post(`${BASE}/schemes/:id/versions/:vid/submit`, handle(async (req, res) => {
    const projectId = String(req.params.projectId);
    const scheme = await requireScheme(String(req.params.id), projectId);
    assertLibraryWriter(req, scheme.projectId); // E8: библиотечная схема — только администратор
    const actor = actorOf(req);
    const v = await db().tagSchemeVersion.findUnique({ where: { id: String(req.params.vid) } });
    if (!v || v.schemeId !== scheme.id) return bad('Версия схемы не найдена', 404);
    if (v.status !== 'draft') return bad('На проверку можно отправить только черновик', 409);
    const updated = await db().tagSchemeVersion.update({
      where: { id: v.id },
      data: { status: 'review', submittedById: actor.id || null, submittedAt: new Date(), reviewNote: '', rev: { increment: 1 } },
    });
    res.json({ id: updated.id, status: updated.status, submittedById: updated.submittedById, submittedAt: updated.submittedAt, rev: updated.rev });
  }));

  app.post(`${BASE}/schemes/:id/versions/:vid/reject`, handle(async (req, res) => {
    const projectId = String(req.params.projectId);
    const scheme = await requireScheme(String(req.params.id), projectId);
    assertLibraryWriter(req, scheme.projectId); // E8: библиотечная схема — только администратор
    const actor = actorOf(req);
    const v = await db().tagSchemeVersion.findUnique({ where: { id: String(req.params.vid) } });
    if (!v || v.schemeId !== scheme.id) return bad('Версия схемы не найдена', 404);
    if (v.status !== 'review') return bad('Отклонить можно только версию на проверке', 409);
    const note = String(req.body?.note || '').trim();
    const updated = await db().tagSchemeVersion.update({
      where: { id: v.id },
      data: { status: 'draft', reviewNote: note, reviewedById: actor.id || null, reviewedAt: new Date(), rev: { increment: 1 } },
    });
    res.json({ id: updated.id, status: updated.status, reviewNote: updated.reviewNote, rev: updated.rev });
  }));

  // ── 3.1 Предпросмотр обновления базовой схемы ──
  app.post(`${BASE}/schemes/:id/base-upgrade/preview`, handle(async (req, res) => {
    const projectId = String(req.params.projectId);
    const scheme = await requireScheme(String(req.params.id), projectId);
    if (!scheme.extendsId) return bad('Схема не унаследована от базовой', 422);
    await requireScheme(scheme.extendsId, projectId);
    const baseVersions: VersionRow[] = await db().tagSchemeVersion.findMany({ where: { schemeId: scheme.extendsId } });
    const latestBase = latestOf(baseVersions);
    const oldBase = baseVersions.find((x) => x.version === scheme.extendsVersion) || baseVersions[0];
    if (!latestBase || !oldBase) return bad('У базовой схемы нет версий', 422);
    const derivedVersions: VersionRow[] = await db().tagSchemeVersion.findMany({ where: { schemeId: scheme.id } });
    const curDerived = latestOf(derivedVersions) || derivedVersions[0];
    if (!curDerived) return bad('У проектной схемы нет версий', 422);
    const savedOverlay = parseJson<SchemeOverlay>(scheme.overlayJson, {});
    const overlay = Object.keys(savedOverlay).length ? savedOverlay : extractOverlay(defOf(oldBase), defOf(curDerived));
    const plan = planBaseUpgrade(defOf(oldBase), defOf(latestBase), overlay);
    res.json({
      fromBaseVersion: oldBase.version,
      toBaseVersion: latestBase.version,
      conflicts: plan.conflicts,
      changed: plan.changed,
      def: plan.def,
    });
  }));

  // ── 3.2 Удаление резерва счётчика по id ──
  app.delete(`${BASE}/counters/reserve/:reserveId`, handle(async (req, res) => {
    const projectId = String(req.params.projectId);
    const reserveId = String(req.params.reserveId);
    const scopeKey = String(req.query.scopeKey || '');
    const counters = await db().tagCounter.findMany({ where: { projectId, ...(scopeKey ? { scopeKey } : {}) } });
    for (const c of counters) {
      const list = parseJson<CounterReserve[]>(c.reservedJson, []);
      // E9: резерв ищется по своему id, а старый (без id) — по заменителю из списка счётчиков
      const filtered = list.filter((r, i) => reserveIdOf(r, i) !== reserveId);
      if (filtered.length !== list.length) {
        const upd = await db().tagCounter.updateMany({
          where: { id: c.id, rev: c.rev },
          data: { reservedJson: JSON.stringify(filtered), rev: { increment: 1 } },
        });
        if (!upd.count) bad('Счётчик занят другим запросом, повторите', 409);
        res.json({ ok: true, removed: reserveId });
        return;
      }
    }
    bad('Резерв не найден', 404);
  }));

  // ── 3.4 Влияние на документы (строго read-only) ──
  app.get(`${BASE}/doc-impact`, handle(async (req, res) => {
    const projectId = String(req.params.projectId);
    const raw = String(req.query.tags || req.query.tag || '');
    const tags = raw.split(',').map((s) => s.trim()).filter(Boolean);
    const impact = await getTagDocImpact(db(), projectId, tags);
    res.json({ ok: true, impact });
  }));
}
