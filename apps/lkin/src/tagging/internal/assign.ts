/**
 * Присвоение внутренних тегов по составу установки из XML ВЕРОСА (specs/tagging-design.md,
 * «Структура внутреннего тега», «Как нумерация реализуется надёжно»).
 *
 * Чистая часть: какие позиции оборудования получают тег, какого класса и чей владелец.
 * Номера выдаёт только сервер (счётчик в транзакции); здесь — порядок по ходу воздуха.
 *
 *  • блок без оборудования (сервисная камера, пустая секция) тега не получает;
 *  • блок, внутри которого есть агрегат (вентилятор в блоке), тега не получает — получает агрегат;
 *  • компонент пишется относительно ближайшего тегируемого агрегата, а настоящий владелец
 *    хранится отдельно (термозащита двигателя вентилятора — U001-V01-TS01 с владельцем M01);
 *  • класс с признаком «не тегируется» (клеммные коробки, освещение) пропускается;
 *  • неизвестный вид — в список «нет кода»: человек выбирает тип или добавляет код.
 */
import { classOfElement, type ElementLike } from './classes';
import type { ClassDef } from './format';

export interface ElementNode extends ElementLike {
  id: string;
  name: string;
  itemCode?: string;
  parentElementId?: string | null;
  sourceOrder?: number;
  status?: string;
  monoblockId?: string;
}

export interface PlannedPosition {
  elementId: string;
  /** Владелец в базе: позиция-элемент или установка ('') */
  parentElementId: string;
  /** Владелец в теге: ближайший агрегат или установка ('') */
  pathOwnerElementId: string;
  classCode: string;
  level: 'aggregate' | 'component';
  name: string;
  airOrder: number;
}

export interface UnknownElement { elementId: string; name: string; reason: string }

/** Позиции, которые получат тег, по ходу воздуха (порядок появления в файле) */
export function planUnitPositions(elements: ElementNode[], classes: ClassDef[], opts: { tagBoxes?: boolean; tagLights?: boolean } = {}): { planned: PlannedPosition[]; unknown: UnknownElement[] } {
  const live = elements.filter((e) => e.status !== 'REMOVED' && e.itemCode !== '__unit__');
  const byId = new Map(live.map((e) => [e.id, e]));
  const ordered = [...live].sort((a, b) => (Number(a.sourceOrder) || 0) - (Number(b.sourceOrder) || 0) || a.id.localeCompare(b.id));
  const childrenOf = new Map<string, ElementNode[]>();
  for (const e of ordered) if (e.parentElementId) (childrenOf.get(e.parentElementId) || childrenOf.set(e.parentElementId, []).get(e.parentElementId)!).push(e);
  const cls = new Map<string, ClassDef | null>();
  for (const e of ordered) cls.set(e.id, classOfElement(e, classes));
  const taggedClass = (c: ClassDef | null): boolean => {
    if (!c) return false;
    // Клеммные коробки и освещение — по флагу проекта; без флага — как отмечено в справочнике
    if (c.code === 'XT') return opts.tagBoxes ?? c.tagged;
    if (c.code === 'EL') return opts.tagLights ?? c.tagged;
    return c.tagged;
  };
  const hasAggregateInside = (id: string): boolean => (childrenOf.get(id) || []).some((k) => {
    const c = cls.get(k.id);
    return (taggedClass(c) && c!.level === 'aggregate') || hasAggregateInside(k.id);
  });

  const planned: PlannedPosition[] = [];
  const unknown: UnknownElement[] = [];
  const plannedIds = new Set<string>();
  const levelOf = new Map<string, 'aggregate' | 'component'>();
  const pathOwnerOf = new Map<string, string>();
  ordered.forEach((e, i) => {
    const c = cls.get(e.id) || null;
    const role = String(e.role || '');
    if (role === 'БЛОК') {
      if (hasAggregateInside(e.id)) return;
      if (c && taggedClass(c)) {
        // блок сам по себе агрегат (фильтр, клапан без вложенного узла)
      } else {
        const t = String(e.equipType || '').toUpperCase();
        if (t && t !== 'ПРОЧЕЕ' && t !== 'БЛОК' && !(childrenOf.get(e.id) || []).length) unknown.push({ elementId: e.id, name: e.name, reason: `Для секции «${e.name}» (${t.toLowerCase()}) нет кода: выберите тип или добавьте код` });
        return;
      }
    } else if (!c) {
      if (role === 'ДАТЧИК' || role === 'ОСНАЩЕНИЕ') unknown.push({ elementId: e.id, name: e.name, reason: `Для «${e.name}» нет кода: выберите тип прибора` });
      return;
    }
    if (!c || !taggedClass(c)) return;
    // Ближайший тегируемый предок — настоящий владелец; ближайший агрегат — владелец в теге
    let p = e.parentElementId ? byId.get(e.parentElementId) : undefined;
    while (p && !plannedIds.has(p.id)) p = p.parentElementId ? byId.get(p.parentElementId) : undefined;
    const level: 'aggregate' | 'component' = c.level === 'component' ? 'component' : 'aggregate';
    const parentElementId = level === 'aggregate' ? '' : (p?.id || '');
    const pathOwnerElementId = level === 'aggregate' ? '' : (p ? (levelOf.get(p.id) === 'aggregate' ? p.id : (pathOwnerOf.get(p.id) || '')) : '');
    planned.push({ elementId: e.id, parentElementId, pathOwnerElementId, classCode: c.code, level, name: e.name, airOrder: Number(e.sourceOrder) || i });
    plannedIds.add(e.id);
    levelOf.set(e.id, level);
    pathOwnerOf.set(e.id, pathOwnerElementId);
  });
  return { planned, unknown };
}

/** Снимок характеристик позиции для сверки ревизий: имя, тип, модель и все параметры «группа / ключ» */
export function paramsSnapshot(el: { name?: string; equipType?: string; specs?: string | null; role?: string; sourceKind?: string | null }): Record<string, string> {
  const out: Record<string, string> = {};
  if (el.name) out['Название'] = String(el.name);
  if (el.equipType) out['Тип'] = String(el.equipType);
  if (el.sourceKind) out['Вид узла'] = String(el.sourceKind);
  let groups: any[] = [];
  try { const s = typeof el.specs === 'string' ? JSON.parse(el.specs || '{}') : el.specs || {}; groups = Array.isArray(s?.groups) ? s.groups : []; } catch { groups = []; }
  for (const g of groups) {
    for (const p of Array.isArray(g?.params) ? g.params : []) {
      const key = `${String(g?.title || '').trim()} / ${String(p?.key || '').trim()}`;
      const value = `${String(p?.value ?? '').trim()}${p?.unit ? ` ${String(p.unit).trim()}` : ''}`.trim();
      if (key.trim() !== '/') out[key] = value;
    }
  }
  return out;
}

export interface SnapshotChange { key: string; before: string; after: string }

/** «Было → стало» по двум снимкам; пустое — изменений нет */
export function diffSnapshot(before: Record<string, string>, after: Record<string, string>): SnapshotChange[] {
  const keys = [...new Set([...Object.keys(before || {}), ...Object.keys(after || {})])].sort();
  const out: SnapshotChange[] = [];
  for (const k of keys) {
    const a = before?.[k] ?? '';
    const b = after?.[k] ?? '';
    if (a !== b) out.push({ key: k, before: a, after: b });
  }
  return out;
}

/** Отпечаток снимка: «видел» относится к этому состоянию и снимается, если XML изменится снова */
export function snapshotPrint(s: Record<string, string>): string {
  const text = Object.keys(s).sort().map((k) => `${k}=${s[k]}`).join('\n');
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(36);
}

/**
 * Похожесть снятой позиции и нового узла XML (тот же класс, та же установка): «это тот же?».
 * Совпавшие параметры к общему числу — грубо, но человек решает всё равно сам (решено 20.12).
 */
export function similarity(a: Record<string, string>, b: Record<string, string>): number {
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => k !== 'Название');
  if (!keys.length) return 0;
  let same = 0;
  for (const k of keys) if ((a[k] ?? '') === (b[k] ?? '') && (a[k] ?? '') !== '') same++;
  return same / keys.length;
}
