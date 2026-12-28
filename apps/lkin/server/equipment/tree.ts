/**
 * Оборудование проекта деревом «установка → блоки → позиции с тегами».
 *
 * Так его читают «Бланки», Офис, Чат, справка и схема E3. Своей таблицы у дерева нет:
 * это те же позиции (positions.ts), тип позиции известен из файла, правки людей уже внутри.
 */
import type { ClassId } from '../../equipment/classes.js';
import { positionTags, type PositionTagRow } from '../tags/service.js';
import { readPositions } from './positions.js';

export interface TreeComponent {
  id: string;
  /** Ключ позиции внутри «Оборудования»: по нему записываются правки */
  key: string;
  name: string; itemCode: string; equipType: ClassId; equipClass: ClassId; role: string; model: string;
  /** JSON: { groups: [{ title, params: [{ key, value, unit }] }] } */
  specs: string;
  tags: PositionTagRow[]; parentElementId: string | null; sourceOrder: number; /** Линия воздуха из расчёта */ line: '' | 'supply' | 'exhaust'; sourceKind: string; manual: boolean; status: 'OK';
}
export interface TreeSystem { id: string; name: string; category: string; fileName: string; projectId: string; monoblocks: Array<{ id: string; name: string; components: TreeComponent[] }> }

/** Код строки самой установки: по нему соседи отличают её от элементов */
export const UNIT_CODE = '__unit__';
const CLASS_OF: Record<string, ClassId> = {
  U: 'УСТАНОВКА', AK: 'УСТАНОВКА', SS: 'УСТАНОВКА', PG: 'УВЛАЖНИТЕЛЬ', V: 'ВЕНТИЛЯТОР', M: 'ДВИГАТЕЛЬ', F: 'ФИЛЬТР', N: 'НАГРЕВАТЕЛЬ', X: 'ОХЛАДИТЕЛЬ', S: 'ОБВЯЗКА',
  K: 'КЛАПАН', Mk: 'ПРИВОД', G: 'ШУМОГЛУШИТЕЛЬ', R: 'РЕКУПЕРАТОР', A: 'ШКАФ', Z: 'ЗАВЕСА', Y: 'УВЛАЖНИТЕЛЬ', XT: 'КОРОБКА', SA: 'ОСНАЩЕНИЕ', SB: 'ОСНАЩЕНИЕ', EL: 'ОСНАЩЕНИЕ',
  PDS: 'ДАТЧИК', TS: 'ДАТЧИК', PDT: 'ДАТЧИК', TT: 'ДАТЧИК', PT: 'ДАТЧИК',
};
export const classOfKind = (kind: string): ClassId => CLASS_OF[kind] || 'ПРОЧЕЕ';

export async function readSystems(db: any, projectId: string): Promise<TreeSystem[]> {
  const [positions, tags] = await Promise.all([readPositions(db, projectId), positionTags(db, projectId)]);
  const systems = new Map<string, TreeSystem>(), blocks = new Map<string, TreeSystem['monoblocks'][number]>();
  for (const p of positions) {
    let system = systems.get(p.systemId);
    // Первой у системы всегда идёт она сама: установка или отдельное изделие
    if (!system) systems.set(p.systemId, system = { id: p.systemId, name: p.nick || p.kks || p.brand || p.name, category: p.kind === 'U' ? p.name : '', fileName: p.file, projectId, monoblocks: [] });
    const blockId = `${p.systemId}#${p.block}`;
    let block = blocks.get(blockId);
    if (!block) { blocks.set(blockId, block = { id: blockId, name: p.block, components: [] }); system.monoblocks.push(block); }
    const cls = classOfKind(p.kind);
    block.components.push({
      id: p.id, key: p.key, name: p.name, itemCode: p.kind === 'U' ? UNIT_CODE : p.kks, equipType: cls, equipClass: cls, role: cls, model: p.brand,
      specs: JSON.stringify({ groups: p.groups.map(([title, rows]) => ({ title, params: rows.map(([key, value, unit]) => ({ key, value, unit: unit || '' })) })) }),
      tags: tags.get(p.id) || [], parentElementId: p.insideId, sourceOrder: p.order, line: p.line, sourceKind: p.from, manual: p.from === 'cat' || p.from === 'hand', status: 'OK',
    });
  }
  return [...systems.values()];
}

export interface TreeElement extends TreeComponent { monoblock: { id: string; name: string; system: TreeSystem } }
/** Все позиции проекта подряд, у каждой видно, в каком она блоке и установке */
export const elementsOf = (systems: TreeSystem[]): TreeElement[] => systems.flatMap((system) => system.monoblocks.flatMap((m) => m.components.map((c) => ({ ...c, monoblock: { id: m.id, name: m.name, system } }))));
export const readElements = async (db: any, projectId: string): Promise<TreeElement[]> => elementsOf(await readSystems(db, projectId));

/** Поставить позиции их тегам: поле componentElements у каждого тега */
export function placeTags<T extends { id: string }>(tags: T[], elements: TreeElement[]): Array<T & { componentElements: TreeElement[] }> {
  const at = new Map<string, TreeElement[]>();
  for (const el of elements) for (const t of el.tags) { const list = at.get(t.id); if (list) list.push(el); else at.set(t.id, [el]); }
  return tags.map((t) => ({ ...t, componentElements: at.get(t.id) || [] }));
}
