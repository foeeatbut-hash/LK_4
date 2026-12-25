/** Наименование позиции всегда берётся из правила тега, а не из файла расчёта. */
import { className, COMMON, depthOf, letterOf, parentCode } from './classes.js';
import type { TagRow } from './types.js';

/** ключ, буквы, когда, наименование */
export const NAME_KINDS: Array<[string, string, string, string]> = [
  ['Up', 'U', 'Приточная', 'Установка приточная'], ['Uv', 'U', 'Вытяжная', 'Установка вытяжная'], ['Ub', 'U', 'Приточно-вытяжная', 'Установка приточно-вытяжная'],
  ['V', 'V', 'В установке', 'Вентилятор'], ['Vr', 'V', 'Отдельный радиальный', 'Вентилятор радиальный'], ['Vo', 'V', 'Отдельный осевой', 'Вентилятор осевой'],
  ['K', 'K', 'В установке', 'Клапан воздушный'], ['Ks', 'K', 'Сетевой', 'Клапан сетевой'],
  ['Nw', 'N', 'Жидкостный', 'Нагреватель жидкостный'], ['Ne', 'N', 'С ТЭНами', 'Нагреватель электрический'],
  ['M', 'M', 'У вентилятора, насоса', 'Электродвигатель'], ['Mk', 'M', 'У клапана, узла', 'Электропривод'],
  ['A', 'A', 'Управление', 'Щит управления'], ['Ap', 'A', 'Питание', 'Щит питания'],
  ['TT', 'TT', 'В установке', 'Датчик температуры'], ['Tn', 'TT', 'Общий для проекта', 'Датчик наружного воздуха'],
];
const BY_KIND = new Map(NAME_KINDS.map((k) => [k[0], k[3]]));

type Named = Pick<TagRow, 'code' | 'name' | 'kind'>;
/** Вид наименования позиции: одна буква в разных местах зовётся по-разному */
export function nameKind(r: Named, hasCode: (code: string) => boolean = () => false): string {
  const c = letterOf(r.code), t = `${r.kind} ${r.name}`, deep = depthOf(r.code) > 1;
  switch (c) {
    case 'U': return unitKind(t);
    case 'V': return deep ? 'V' : /осев/i.test(t) ? 'Vo' : 'Vr';
    case 'K': return deep ? 'K' : 'Ks';
    case 'N': return /электр/i.test(t) || hasCode(`${r.code}-EK01`) ? 'Ne' : 'Nw';
    case 'M': return deep && ['K', 'S'].includes(letterOf(parentCode(r.code))) ? 'Mk' : 'M';
    case 'A': return /питан/i.test(t) && !/управл/i.test(t) ? 'Ap' : 'A';
    case 'TT': return r.code.startsWith(`${COMMON}-`) ? 'Tn' : 'TT';
    default: return c;
  }
}
export const unitKind = (t: string): 'Up' | 'Uv' | 'Ub' => (/приточно.?вытяж/i.test(t) ? 'Ub' : /вытяж/i.test(t) ? 'Uv' : 'Up');
export const nameTemplate = (kind: string, names: Record<string, string>): string => names[kind] ?? BY_KIND.get(kind) ?? className(kind);

/** Наименование по шаблону. Позиция со своим тегом из спецификации сохраняет и своё наименование. */
export function nameOf(r: Pick<TagRow, 'code' | 'name' | 'kind' | 'brand' | 'spec' | 'nick' | 'brought'>, names: Record<string, string>, hasCode?: (code: string) => boolean): string {
  if (r.brought && r.name) return r.name;
  const t = nameTemplate(nameKind(r, hasCode), names)
    .replaceAll('{обозначение}', r.nick).replaceAll('{марка}', r.brand).replaceAll('{характеристика}', r.spec).replace(/\s+/g, ' ').trim();
  return t || className(letterOf(r.code));
}
