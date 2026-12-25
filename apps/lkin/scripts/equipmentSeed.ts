/** Придуманное оборудование для проверок: строки спецификации и расчёт установки в том виде, в каком их отдаёт разбор файлов */
import { emptyDoc, type Change } from '../equipment/units/docs';
import { SG } from '../equipment/units/specification.js';

const g = (rows: Array<[string, string, string?]>, title = SG) => [[title, rows.map(([k, v, u]) => [k, v, u || ''])]];
const el = (t: string, l: string, name: string, brand: string, rows: Array<[string, string, string?]> = []) => ({ t, row: '1.1', file: 'Спецификация 9.1', name, brand, l, own: '', dis: '', g: g(rows) });

/** Установка из спецификации с шестью элементами */
export const specUnit = (code: string, air = 12000) => ({
  t: code, row: '1', file: 'Спецификация 9.1', name: 'Кондиционер центральный', brand: 'ТЕСТ-1', l: 'U', own: 'U', dis: '', g: g([['Расход воздуха', String(air), 'м³/ч']]),
  els: [
    el(`${code}_KA10`, 'K', 'Клапан воздушный', 'КВ-1'), el(`${code}_KT10`, 'F', 'Фильтр', 'ФК', [['Класс очистки', 'F7']]), el(`${code}_KC10`, 'X', 'Охладитель', 'ОХ', [['Холодопроизводительность', '40', 'кВт']]),
    el(`${code}_KN01`, 'V', 'Вентилятор', 'ВР-5', [['Расход воздуха', String(air), 'м³/ч']]), el(`${code}_KN02`, 'V', 'Вентилятор', 'ВР-5', [['Расход воздуха', String(air), 'м³/ч']]), el(`${code}_GH01`, 'A', 'Шкаф управления', 'ШУ-1'),
  ],
});
export const specSolo = (code: string) => ({ ...el(code, 'K', 'Клапан противопожарный', 'КП-1', [['Управление', 'электрическое']]), own: 'K', els: [] });

/** Расчёт установки: блоки с фильтром и вентилятором с двигателем */
export const calcUnit = (name: string, fan = 'ВСК-6') => ({
  file: `${name}.xml`, name, brand: 'РАСЧЁТ-6', type: 'приточная', unknown: [],
  lines: [{ dir: 'приток', air: 9000, net: 400, side: '', mass: 900, kw: 8, chain: 'Ф-В', groups: [], mono: [{ pos: '1', L: 2000, W: 1200, H: 1200, h: 1200, mass: 900, blocks: [
    { pos: '1.1', bt: '', name: 'Фильтр', g: [], els: [{ k: 'F01', l: 'F', name: 'Фильтр', brand: 'ФВК', up: '', g: [['Фильтр', [['Класс фильтрации', 'F7', '']]]] }] },
    { pos: '1.2', bt: '', name: 'Вентилятор', g: [], els: [{ k: 'V01', l: 'V', name: 'Вентилятор', brand: fan, up: '', g: [['Рабочая точка', [['Расход воздуха', '9000', 'м³/ч']]]] }, { k: 'V01-M01', l: 'M', name: 'Электродвигатель', brand: 'АИР', up: 'V01', g: [['Электродвигатель', [['Номинальная мощность', '7,5', 'кВт']]]] }] },
  ] }] }],
});
export const addUnit = (key: string, ord: number, src: any): Change => ({ op: 'new', key, ord, doc: emptyDoc('unit', src) });
export const addSolo = (key: string, ord: number, src: any): Change => ({ op: 'new', key, ord, doc: emptyDoc('solo', src) });

type Group = [string, Array<[string, string, string?]>];
/** Отдельное изделие строкой таблицы: `l` — вид (V вентилятор, K клапан, F фильтр) */
export const soloRow = (projectId: string, key: string, l: string, groups: Group[] = [], ord = 1) => ({
  projectId, key, ord, rev: `${projectId}:${key}:${JSON.stringify(groups)}`,
  body: JSON.stringify(emptyDoc('solo', { kks: key, row: '1', file: 'Спецификация 9.1', name: key, brand: 'ТЕСТ', l, own: l, dis: '', g: groups.map(([t, rows]) => [t, rows.map(([k, v, u]) => [k, v, u || ''])]) })),
});
/** Подставная таблица позиций для проверок без базы */
export const recordTable = (rows: ReturnType<typeof soloRow>[] = []) => ({
  findMany: async ({ where }: any) => rows.map((r) => ({ id: r.rev, ...r })).filter((r) => (where?.projectId ? r.projectId === where.projectId : true) && (where?.id?.in ? where.id.in.includes(r.id) : true)),
});
