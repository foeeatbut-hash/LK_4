/**
 * Демо «Тегирования»: проект PDH2 со схемами из процедуры PDH2-0000-00Z-0003,
 * опубликованной версией 1.0.0, черновиком 1.1.0 (для репетиции миграции) и
 * позициями стенда из примеров процедуры. Повторный запуск ничего не дублирует.
 */
import { randomUUID } from 'node:crypto';
import { getPrisma, upsertSetting } from './context.js';
import { nextProjectId } from './entityIds.js';
import { pdh2Dicts, pdh2Schemes, pdh2Tags } from '../src/tagging/engine/fixtures/pdh2.js';
import { checksum, composeTag, tagKeyOf, type SchemeDef } from '../src/tagging/engine/index.js';
import { dictRowData } from './taggingStore.js';

const OBJECT_TYPES: Record<string, string> = {
  mech_equipment: 'mech', mech_driver: 'driver', line: 'line', pipeline: 'pipeline', valve: 'valve', elec_main: 'elec', cubicle: 'cubicle',
  nozzle: 'nozzle', instrument: 'instrument', building: 'building', room: 'room', cable_electric: 'cable',
};

/** Версия 1.1.0 для репетиции: код «Резервуар» заменён, добавлена зона, строгая длина */
function draftVariant(def: SchemeDef): SchemeDef {
  return { ...def, maxLength: 24, description: `${def.description || ''} Черновик 1.1.0: ограничена длина тега.`.trim() };
}

export async function ensureTaggingDemo(projectId: string, force = false): Promise<{ schemes: number; items: number }> {
  const db = getPrisma();
  if (!force && await db.tagScheme.count({ where: { projectId } })) return { schemes: 0, items: 0 };
  let nSchemes = 0;
  const dictIds = new Map<string, string>();
  for (const d of Object.values(pdh2Dicts)) {
    let row = await db.tagDict.findFirst({ where: { projectId, code: d.code } });
    if (!row) {
      row = await db.tagDict.create({ data: { projectId, code: d.code, name: d.name } });
      await db.tagDictItem.createMany({ data: d.items.map((it, i) => ({ id: randomUUID(), ...dictRowData(it, row!.id, i) })) });
    }
    dictIds.set(d.code, row.id);
  }
  const schemeIds = new Map<string, string>();
  for (const [key, def] of Object.entries(pdh2Schemes)) {
    let s = await db.tagScheme.findFirst({ where: { projectId, code: key } });
    if (!s) {
      s = await db.tagScheme.create({ data: { projectId, code: key, name: def.label, objectType: OBJECT_TYPES[key] || def.objectType } });
      await db.tagSchemeVersion.create({ data: { schemeId: s.id, version: '1.0.0', status: 'published', definitionJson: JSON.stringify(def), changelog: 'Первая версия по процедуре PDH2-0000-00Z-0003, ред. 06', approvalRef: 'PDH2-0000-00Z-0003', checksum: checksum(def), publishedAt: new Date() } });
      if (key === 'mech_equipment' || key === 'valve') await db.tagSchemeVersion.create({ data: { schemeId: s.id, version: '1.1.0', status: 'draft', definitionJson: JSON.stringify(draftVariant(def)), changelog: '' } });
      nSchemes++;
    }
    schemeIds.set(key, s.id);
  }
  if (!(await db.tagBinding.count({ where: { projectId } }))) {
    await db.tagBinding.createMany({ data: Object.keys(pdh2Schemes).map((k) => ({ id: randomUUID(), projectId, objectType: OBJECT_TYPES[k], discipline: '', schemeId: schemeIds.get(k)!, isDefault: false })) });
  }
  let nItems = 0;
  if (!(await db.tagSandboxItem.count({ where: { projectId } }))) {
    const byTag = new Map<string, string>();
    for (const t of pdh2Tags) {
      const def = pdh2Schemes[t.scheme];
      const parentSeg = def.segments.find((s) => s.kind === 'parent');
      const parentTag = parentSeg ? t.values[parentSeg.key] : undefined;
      const r = composeTag(def, pdh2Dicts, { values: t.values, parentTag });
      if (!r.tag) continue;
      const id = randomUUID();
      byTag.set(r.tag, id);
      await db.tagSandboxItem.create({
        data: {
          id, projectId, objectType: OBJECT_TYPES[t.scheme], schemeId: schemeIds.get(t.scheme), schemeVersion: '1.0.0',
          attrsJson: JSON.stringify({ source: 'Пример из процедуры PDH2' }), valuesJson: JSON.stringify(r.values), tag: r.tag, tagKey: tagKeyOf(r.tag, def.uniqueness),
          parentId: parentTag ? byTag.get(parentTag) || null : null, status: nItems % 17 === 5 ? 'frozen' : 'active', docs: nItems % 17 === 5 ? 3 : 0,
        },
      });
      nItems++;
    }
  }
  return { schemes: nSchemes, items: nItems };
}

/** Демо-проект PDH2 — только по просьбе (LKIN_TAGGING_DEMO=1): в рабочей базе выдуманному проекту не место */
export async function seedTaggingDemoOnce(log: (m: string) => void): Promise<void> {
  if (process.env.LKIN_TAGGING_DEMO !== '1') return;
  const db = getPrisma();
  if (await db.appSetting.findFirst({ where: { key: 'tagging.demoSeeded', userId: null } })) return;
  let project = await db.project.findFirst({ where: { code: 'PDH2', system: false } });
  if (!project) project = await db.project.create({ data: { id: await nextProjectId(db), name: 'PDH2 — демо Тегирования', code: 'PDH2', description: 'Правила нумерации из процедуры PDH2-0000-00Z-0003' } });
  const r = await ensureTaggingDemo(project.id);
  await upsertSetting('tagging.demoSeeded', null, JSON.stringify({ projectId: project.id, at: new Date().toISOString() }));
  log(`[Тегирование] демо-проект PDH2: схем ${r.schemes}, позиций стенда ${r.items}`);
}
