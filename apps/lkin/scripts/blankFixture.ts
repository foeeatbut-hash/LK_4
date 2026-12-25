/** Придуманный проект для проверок шаблонов бланков: два шкафа управления и то, чем они управляют. */
import { CLASSES } from '../equipment/classes';
import type { BlankPosition, BlankWorld } from '../office/blank/types';

type Seed = Partial<Omit<BlankPosition, 'params'>> & { key: string; params?: Record<string, string> };
/** Характеристики записаны коротко: «Группа|Имя, единица» → значение */
export function position(s: Seed): BlankPosition {
  const { params = {}, ...rest } = s;
  return {
    tag: '', name: '', brand: '', code: '', cls: 'ПРОЧЕЕ', kind: '', system: '', department: '', wbs: '', fluid: '', unit: '', parent: '', parts: [], links: [], by: [], ...rest,
    params: Object.entries(params).map(([k, value]) => {
      const [, group, key, unit] = /^([^|]+)\|(.+?)(?:; (.+))?$/.exec(k)!;
      return { group, key, value, unit: unit || '' };
    }),
  };
}
export function fixture(): BlankWorld {
  const list = [
    position({ key: 'el:1', tag: 'ШУ-01', name: 'Шкаф управления ШКВАЛ-1', brand: 'ШКВАЛ-В-37', cls: 'ШКАФ', system: 'П1', links: ['el:11', 'el:12', 'el:13'],
      params: { 'Питание|Номинальный ток; А': '63', 'Питание|Напряжение; В': '400', 'Корпус|Степень защиты': 'IP54' } }),
    position({ key: 'el:2', tag: 'ШУ-02', name: 'Шкаф управления ШКВАЛ-2', brand: 'ШКВАЛ-В-11', cls: 'ШКАФ', system: 'П2', links: ['el:21'],
      params: { 'Питание|Номинальный ток; А': '', 'Питание|Напряжение; В': '400' } }),
    position({ key: 'el:3', tag: 'ШУ-03', name: 'Шкаф без нагрузки', cls: 'ШКАФ', system: 'П3', params: { 'Питание|Номинальный ток; А': '16' } }),
    position({ key: 'el:11', tag: 'В-01', name: 'Вентилятор ВСК', cls: 'ВЕНТИЛЯТОР', system: 'П1', by: ['el:1'], params: { 'Двигатель|Мощность; кВт': '7,5', 'Аэродинамика|Расход воздуха, м³/ч; м³/ч': '12 500' } }),
    position({ key: 'el:12', tag: 'В-02', name: 'Вентилятор ВСК', cls: 'ВЕНТИЛЯТОР', system: 'П1', by: ['el:1'], params: { 'Двигатель|Мощность; кВт': '11', 'Аэродинамика|Расход воздуха, м³/ч; м³/ч': '9 000' } }),
    position({ key: 'el:13', tag: 'КЛ-10', name: 'Клапан «Гермик»', cls: 'КЛАПАН', system: 'П1', by: ['el:1'], params: { 'Размеры|Сечение; мм': '600×400' } }),
    position({ key: 'el:21', tag: 'В-03', name: 'Вентилятор & Ко <осевой>', cls: 'ВЕНТИЛЯТОР', system: 'П2', by: ['el:2'], params: { 'Двигатель|Мощность; кВт': '3' } }),
  ];
  return {
    positions: new Map(list.map((p) => [p.key, p])),
    project: new Map([
      ['code', { code: 'code', title: 'Код проекта', text: 'ПР-07', unit: '' }],
      ['own.gip', { code: 'own.gip', title: 'Главный инженер', text: '', unit: '' }],
    ]),
    classes: new Map<string, string>([...CLASSES.map((c) => [c.id, c.title] as [string, string]), ['ШКАФ', 'Шкаф управления']]),
  };
}
