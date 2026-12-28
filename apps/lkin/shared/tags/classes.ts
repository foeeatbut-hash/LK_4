/**
 * Коды тега: буквы, их названия и мелкие правила письма.
 *
 * Внутренний код позиции — `U012-F01-PDS01`: установка, агрегат, деталь.
 * Отдельные вентиляторы, сетевые клапаны и завесы стоят сами: `V0007`, `K0049`, `Z0004`.
 */

export type Domain = 'air' | 'el' | 'kip' | 'unit';

/** буквы → [название, раздел, название во множественном числе] */
export const CLASSES: Record<string, [string, Domain, string]> = {
  U: ['Установка', 'unit', 'Установки'],
  V: ['Вентилятор', 'air', 'Вентиляторы'], K: ['Клапан', 'air', 'Клапаны'], F: ['Фильтр', 'air', 'Фильтры'],
  N: ['Нагреватель', 'air', 'Нагреватели'], X: ['Охладитель', 'air', 'Охладители'], R: ['Рекуператор', 'air', 'Рекуператоры'],
  G: ['Шумоглушитель', 'air', 'Шумоглушители'], S: ['Смесительный узел', 'air', 'Смесительные узлы'], Y: ['Увлажнитель', 'air', 'Увлажнители'],
  P: ['Насос', 'air', 'Насосы'], W: ['Стена вентиляторов', 'air', 'Стены вентиляторов'], Z: ['Воздушная завеса', 'air', 'Воздушные завесы'],
  M: ['Электродвигатель, привод', 'el', 'Двигатели и приводы'], UZ: ['Частотный преобразователь', 'el', 'Частотные преобразователи'],
  SA: ['Ремонтный выключатель', 'el', 'Выключатели'], EK: ['ТЭН', 'el', 'ТЭНы'], SB: ['Кнопка аварийная', 'el', 'Кнопки'],
  XT: ['Клеммная коробка', 'el', 'Клеммные коробки'], EL: ['Освещение секции', 'el', 'Освещение'], A: ['Щит', 'el', 'Щиты'],
  TT: ['Датчик температуры', 'kip', 'Датчики температуры'], TS: ['Термостат', 'kip', 'Термостаты'], PDS: ['Реле перепада', 'kip', 'Реле перепада'],
  PDT: ['Датчик перепада', 'kip', 'Датчики перепада'], ZS: ['Концевой выключатель', 'kip', 'Концевые выключатели'], PT: ['Датчик давления', 'kip', 'Датчики давления'],
  FT: ['Датчик расхода', 'kip', 'Датчики расхода'], MT: ['Датчик влажности', 'kip', 'Датчики влажности'], AT: ['Датчик CO2', 'kip', 'Датчики CO2'],
  AS: ['Датчик дыма', 'kip', 'Датчики дыма'], TG: ['Термометр', 'kip', 'Термометры'], PG: ['Манометр', 'kip', 'Манометры'],
  FS: ['Реле протока', 'kip', 'Реле протока'], LS: ['Реле уровня', 'kip', 'Реле уровня'], ST: ['Датчик оборотов', 'kip', 'Датчики оборотов'],
};
export const isLetter = (l: unknown): l is string => typeof l === 'string' && Object.hasOwn(CLASSES, l);
export const className = (l: string): string => (CLASSES[l]?.[0] ?? l).split(',')[0];
export const domainOf = (l: string): Domain => CLASSES[l]?.[1] ?? 'air';
export const manyOf = (l: string): string => CLASSES[l]?.[2] ?? l;

/** Детали: стоят у агрегата, а не сами по себе в установке */
export const DEEP: ReadonlySet<string> = new Set(['M', 'UZ', 'SA', 'PDS', 'ZS', 'EK', 'SB', 'EL', 'FS', 'ST', 'P']);

/** Отдельные единицы: [во множественном числе, в единственном] */
export const STANDALONE: Record<string, [string, string]> = {
  V: ['Отдельные вентиляторы', 'Отдельный вентилятор'], K: ['Сетевые клапаны', 'Сетевой клапан'], Z: ['Воздушные завесы', 'Воздушная завеса'],
};

/** Общее для проекта: щиты, датчик наружного воздуха */
export const COMMON = 'U000';

const letterCache = new Map<string, string>();
/** Буквы последней части кода: `U012-F01-PDS01` → `PDS` */
export function letterOf(code: string): string {
  let l = letterCache.get(code);
  if (l === undefined) { l = /^([A-Z]+)\d+$/.exec(code.slice(code.lastIndexOf('-') + 1))?.[1] ?? 'U'; letterCache.set(code, l); }
  return l;
}
export const unitOf = (code: string): string => { const i = code.indexOf('-'); return i < 0 ? code : code.slice(0, i); };
export const parentCode = (code: string): string => { const i = code.lastIndexOf('-'); return i < 0 ? '' : code.slice(0, i); };
export const depthOf = (code: string): number => code.split('-').length;
export const isStandalone = (code: string): boolean => /^[VKZ]\d{4}/.test(code);
/** Группа на поле: отдельные единицы одной буквы собраны вместе */
export const groupOf = (code: string): string => (isStandalone(code) ? `${code[0]}*` : unitOf(code));
export const within = (code: string, root: string): boolean => code === root || code.startsWith(`${root}-`);

const LOOK: Record<string, string> = { а: 'a', в: 'b', е: 'e', к: 'k', м: 'm', н: 'h', о: 'o', р: 'p', с: 'c', т: 't', у: 'y', х: 'x' };
/** Для поиска: русские буквы, похожие на латинские, считаются теми же */
export const alike = (t: string): string => t.toLowerCase().replace(/[авекмнорстух]/g, (c) => LOOK[c]);
/** Для тега: похожие русские буквы заменяются латинскими, остальные остаются и видны проверке */
export const latin = (t: string): string => t.toUpperCase().replace(/[АВЕКМНОРСТУХ]/g, (c) => LOOK[c.toLowerCase()].toUpperCase());
export const hasCyrillic = (t: string): boolean => /[А-ЯЁ]/i.test(t);

export const num = (n: number): string => String(n).replace(/(\d)(?=(\d{3})+$)/g, '$1 ');
/** «3 тега»: число со словом в нужной форме */
export const count = (n: number, one: string, few: string, many: string): string =>
  `${num(n)} ${n % 10 === 1 && n % 100 !== 11 ? one : n % 10 > 1 && n % 10 < 5 && (n % 100 < 10 || n % 100 > 20) ? few : many}`;
export const tagsWord = (n: number): string => count(n, 'тег', 'тега', 'тегов');
export const unitsWord = (n: number): string => count(n, 'установка', 'установки', 'установок');
export const pad = (n: number, w: number): string => String(n).padStart(w, '0');
