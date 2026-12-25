/**
 * Данные проекта для шаблонов бланков: позиции, их характеристики и связи.
 *
 * Срез тот же, что у документов Офиса (server/projectSlice.ts): значение в бланке
 * обязано совпасть со значением в «Оборудовании» — с ручными правками инженера.
 *
 * Чем управляет шкаф, известно из трёх мест, по старшинству:
 *   1. отмечено руками в «Бланках» (таблица PositionLink);
 *   2. подвешено к тегу шкафа на холсте «Тегов» (metadata.connections);
 *   3. ни того ни другого нет, а шкаф стоит внутри установки — всё, чем в ней управляют.
 * Убранное руками (off) не возвращается ниоткуда.
 */
import { CLASSES, classOf, looksLikeCabinet, modelOf } from '../../equipment/classes.js';
import type { BlankParam, BlankPosition, BlankProjectField, BlankWorld } from '../../office/blank/types.js';
import { getPrisma } from '../context.js';
import { projectFieldSpecs, projectTexts } from '../projectCard.js';
import { loadProjectAliases, loadProjectSlice, normalizeSpecs, parseJsonSafe } from '../projectSlice.js';
import { overrideKey } from '../specUtils.js';

const CONTROLLED = new Set(['ВЕНТИЛЯТОР', 'ДВИГАТЕЛЬ', 'КЛАПАН', 'ПРИВОД', 'НАСОС', 'ДАТЧИК', 'ТЭН', 'НАГРЕВАТЕЛЬ', 'ЗАВЕСА', 'УВЛАЖНИТЕЛЬ', 'РЕКУПЕРАТОР']);
export type LinkOrigin = 'hand' | 'canvas' | 'inside';
/** Связи с тем, откуда они: `<откуда>\n<куда>` */
export type LinkOrigins = Map<string, LinkOrigin>;
export interface ProjectBlankWorld extends BlankWorld { origins: LinkOrigins }

const elKey = (id: string) => `el:${id}`;
const tagKey = (id: string) => `tag:${id}`;

function paramsOf(el: any, aliases: Array<{ name: string; unit?: string; members: string[] }>): BlankParam[] {
  const overrides = parseJsonSafe(el.overrides) || {};
  const out: BlankParam[] = [];
  const seen = new Set<string>();
  for (const g of normalizeSpecs(el.specs).groups) {
    for (const p of g.params || []) {
      const at = overrideKey(g.title, String(p.key));
      if (!p.key || seen.has(at)) continue;
      seen.add(at);
      out.push({ group: g.title, key: String(p.key), value: String((at in overrides ? overrides[at] : p.value) ?? '').trim(), unit: String(p.unit || '') });
    }
  }
  // Общее имя для характеристик, которые в разных бланках названы по-разному
  for (const a of aliases) {
    if (out.some((x) => x.key === a.name)) continue;
    const hits = a.members.map((m) => out.find((x) => `${x.group}|${x.key}` === m)).filter((x): x is BlankParam => !!x);
    const hit = hits.find((x) => x.value) || hits[0];
    if (hit) out.push({ group: 'Общие имена', key: a.name, value: hit.value, unit: a.unit || hit.unit });
  }
  return out;
}

async function projectFields(projectId: string): Promise<Map<string, BlankProjectField>> {
  const db = getPrisma();
  const [texts, specs] = await Promise.all([projectTexts(db, projectId), projectFieldSpecs(db, projectId)]);
  // Убранный параметр в новых шаблонах не предлагается, но в старых ещё читается, пока в нём что-то записано
  return new Map(specs.filter((s: any) => !s.archived || texts?.texts.get(s.code)).map((s) => [s.code, {
    code: s.code, title: s.title, text: texts?.texts.get(s.code) ?? '', unit: s.unit || '',
  }]));
}

export async function loadWorld(projectId: string): Promise<ProjectBlankWorld> {
  const [slice, aliases, project, marks, lists] = await Promise.all([
    loadProjectSlice(projectId), loadProjectAliases(projectId), projectFields(projectId),
    getPrisma().positionLink.findMany({ where: { projectId } }),
    getPrisma().dictionary.findMany({ where: { projectId }, select: { id: true, name: true } }),
  ]);
  const listName = new Map<string, string>(lists.map((d: any) => [d.id, String(d.name || '')]));
  const positions = new Map<string, BlankPosition>();
  const keyOfTag = new Map<string, string>();
  const unitOfSystem = new Map<string, string>();
  const bySystem = new Map<string, any[]>();
  for (const e of slice.elements) {
    if (e.itemCode === '__unit__') unitOfSystem.set(e._system.id, elKey(e.id));
    if (!bySystem.has(e._system.id)) bySystem.set(e._system.id, []);
    bySystem.get(e._system.id)!.push(e);
  }
  for (const e of slice.elements) {
    // «Общие данные» моноблока — страница бланка, а не изделие
    if (String(e.itemCode).endsWith('_общие') && !(e.tags || []).length) continue;
    const isUnit = e.itemCode === '__unit__';
    const tag = (e.tags || [])[0];
    for (const t of e.tags || []) if (!keyOfTag.has(t.id)) keyOfTag.set(t.id, elKey(e.id));
    positions.set(elKey(e.id), {
      key: elKey(e.id), tag: String(tag?.identifier || ''), name: isUnit ? String(e._system.name || '') : String(e.name || ''),
      brand: String(tag?.brand || modelOf(e.specs) || ''), code: isUnit ? '' : String(e.itemCode || ''),
      cls: e._class, kind: e._kind, system: String(e._system.name || ''),
      department: String(tag?.department || ''), wbs: String(tag?.wbs || ''), fluid: String(tag?.fluid || ''),
      params: paramsOf(e, aliases), unit: isUnit ? '' : unitOfSystem.get(e._system.id) || '', parent: e.parentElementId ? elKey(e.parentElementId) : '',
      parts: [], links: [], by: [],
    });
  }
  for (const t of slice.tags) {
    if (keyOfTag.has(t.id)) continue;
    const meta = parseJsonSafe(t.metadata) || {};
    // Своего названия у тега нет: им служит первое действующее описание
    const notes: any[] = Array.isArray(meta.descriptions) ? meta.descriptions : [];
    const name = String(meta.name || (notes.find((d) => d?.status === 'actual') || notes[0])?.text || '');
    const known = String(meta.equipType || meta.type || '').toUpperCase();
    keyOfTag.set(t.id, tagKey(t.id));
    positions.set(tagKey(t.id), {
      key: tagKey(t.id), tag: String(t.identifier || ''), name, brand: String(t.brand || ''), code: '',
      cls: looksLikeCabinet(`${name} ${t.brand || ''}`) ? 'ШКАФ' : classOf({ name, equipType: known }), kind: '', system: '',
      department: String(t.department || ''), wbs: String(t.wbs || ''), fluid: String(t.fluid || ''), unit: '', parent: '', parts: [], links: [], by: [],
      params: Object.entries(meta.dynamicFields || {}).map(([k, v]) => ({ group: 'Поля тега', key: listName.get(k) || k, value: String(v ?? ''), unit: '' })),
    });
  }
  nest(positions, slice.tags, keyOfTag);
  const origins = linkUp(positions, slice.tags, keyOfTag, marks);
  return { positions, project, classes: new Map(CLASSES.map((c) => [c.id, c.title])), origins };
}

/** Кто внутри кого. Установка держит всё своё, владелец — всё, что внутри него, на любой глубине */
function nest(positions: Map<string, BlankPosition>, tags: any[], keyOfTag: Map<string, string>): void {
  for (const t of tags) {
    const key = keyOfTag.get(t.id)!;
    const p = positions.get(key)!;
    const parent = keyOfTag.get(String((parseJsonSafe(t.metadata) || {}).parentId || ''));
    if (key.startsWith('tag:') && parent && parent !== key) p.parent = parent;
  }
  for (const p of positions.values()) {
    if (p.parent && !positions.has(p.parent)) p.parent = '';
    const seen = new Set([p.key]);
    let top = '';
    for (let at = p.parent; at && !seen.has(at); at = positions.get(at)!.parent) { seen.add(at); positions.get(at)!.parts.push(p.key); top = at; }
    if (!p.unit && top && positions.get(top)!.cls === 'УСТАНОВКА') p.unit = top;
    if (p.unit && !seen.has(p.unit)) positions.get(p.unit)?.parts.push(p.key);
  }
}

function linkUp(positions: Map<string, BlankPosition>, tags: any[], keyOfTag: Map<string, string>, marks: any[]): LinkOrigins {
  const origins: LinkOrigins = new Map();
  const pair = (a: string, b: string) => `${a}\n${b}`;
  const off = new Set<string>(marks.filter((m) => m.off).map((m) => pair(m.fromKey, m.toKey)));
  const add = (from: string, to: string, origin: LinkOrigin) => {
    if (from === to || !positions.has(from) || !positions.has(to) || off.has(pair(from, to)) || origins.has(pair(from, to))) return;
    origins.set(pair(from, to), origin);
    positions.get(from)!.links.push(to);
    positions.get(to)!.by.push(from);
  };
  for (const m of marks) if (!m.off) add(m.fromKey, m.toKey, 'hand');
  for (const t of tags) {
    // connections — дети тега на холсте: то, что подвешено к шкафу, он и ведёт
    const list = (parseJsonSafe(t.metadata) || {}).connections;
    const a = keyOfTag.get(t.id)!;
    for (const id of Array.isArray(list) ? list : []) {
      const b = keyOfTag.get(String(id));
      if (b && positions.get(a)!.cls === 'ШКАФ') add(a, b, 'canvas');
    }
  }
  for (const p of positions.values()) {
    if (p.cls !== 'ШКАФ' || p.links.length || !p.unit) continue;
    // Два шкафа в одной установке: кто чем управляет, программа не знает и не гадает
    const parts = positions.get(p.unit)!.parts.map((k) => positions.get(k)!);
    if (parts.filter((x) => x.cls === 'ШКАФ').length > 1) continue;
    for (const x of parts) if (x.tag && CONTROLLED.has(x.cls)) add(p.key, x.key, 'inside');
  }
  const order = (keys: string[]) => keys.sort((a, b) => positions.get(a)!.tag.localeCompare(positions.get(b)!.tag, 'ru', { numeric: true }));
  for (const p of positions.values()) { order(p.links); order(p.by); order(p.parts); }
  return origins;
}
