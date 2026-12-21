/**
 * Стартовый справочник кодов классов (решения владельца 20.12, specs/tagging-design.md,
 * «Справочник кодов»). Живёт в SQL (таблица TagClassCode): этот список — только то,
 * чем справочник заполняется в первый раз. Новый тип добавляется записью, без правки кода.
 *
 * Как класс узнаётся у позиции оборудования (`match`): сначала по виду узла XML ВЕРОСА
 * (`kinds`, самое точное), затем по роли позиции в составе (`roles`, equipment/roles.ts),
 * затем по типу блока (`equipTypes`). Неизвестный вид — без тега, в списке «нет кода».
 */
import type { ClassDef } from './format';

export const STARTER_CLASSES: ClassDef[] = [
  // ── Правило 1. Агрегат ОВ — одна буква по первой букве русского названия ──
  { code: 'V', rule: 'ov', name: 'Вентилятор', level: 'aggregate', tagged: true, match: { kinds: ['cadFanFreeAssem', 'cadFanAssem'], roles: ['ВЕНТИЛЯТОР'], equipTypes: ['ВЕНТИЛЯТОР'] }, map: { kks: ['KN'], iec: ['GQ'], unitr: ['В'] } },
  { code: 'K', rule: 'ov', name: 'Клапан', level: 'aggregate', tagged: true, match: { kinds: ['cadConnAssem'], roles: ['КЛАПАН'], equipTypes: ['КЛАПАН'] }, map: { kks: ['KA'], iec: ['QM', 'QN'], unitr: ['К', 'КС', 'КР'] } },
  { code: 'F', rule: 'ov', name: 'Фильтр', level: 'aggregate', tagged: true, match: { kinds: ['cadPFilterCell', 'cadBFilterCell'], roles: ['ФИЛЬТР'], equipTypes: ['ФИЛЬТР'] }, map: { kks: ['KT'], unitr: ['Ф', 'Fp1', 'Fv1'] } },
  { code: 'N', rule: 'ov', name: 'Воздухонагреватель', level: 'aggregate', tagged: true, match: { kinds: ['cadHeater'], roles: ['НАГРЕВАТЕЛЬ'], equipTypes: ['НАГРЕВАТЕЛЬ'] }, map: { kks: ['KC'], unitr: ['ТО'] } },
  { code: 'X', rule: 'ov', name: 'Воздухоохладитель', level: 'aggregate', tagged: true, match: { roles: ['ОХЛАДИТЕЛЬ'], equipTypes: ['ОХЛАДИТЕЛЬ'] }, map: { kks: ['KC'], unitr: ['ХО', 'ФО'] } },
  { code: 'R', rule: 'ov', name: 'Рекуператор', level: 'aggregate', tagged: true, match: { roles: ['РЕКУПЕРАТОР'], equipTypes: ['РЕКУПЕРАТОР'] }, map: { kks: ['KC'], unitr: ['ТР', 'ТП', 'ЖТУ'] } },
  { code: 'Y', rule: 'ov', name: 'Увлажнитель', level: 'aggregate', tagged: true, match: { roles: ['УВЛАЖНИТЕЛЬ'], equipTypes: ['УВЛАЖНИТЕЛЬ'] }, map: { unitr: ['ПУ', 'СУ', 'ФУ'] } },
  { code: 'G', rule: 'ov', name: 'Шумоглушитель', level: 'aggregate', tagged: true, match: { roles: ['ШУМОГЛУШИТЕЛЬ'], equipTypes: ['ШУМОГЛУШИТЕЛЬ'] }, map: { kks: ['BS'] } },
  { code: 'P', rule: 'ov', name: 'Насос', level: 'aggregate', tagged: true, match: { roles: ['НАСОС'], equipTypes: ['НАСОС'] }, map: { kks: ['KP'], iec: ['GP'] } },
  { code: 'S', rule: 'ov', name: 'Смесительный узел (обвязка)', level: 'aggregate', tagged: true, match: { roles: ['ОБВЯЗКА'], equipTypes: ['ОБВЯЗКА'] } },
  // ── Правило 2. Электрика — буквы ГОСТ 2.710 ──
  { code: 'EK', rule: 'el', name: 'Электронагреватель, ТЭН', level: 'component', tagged: true, match: { kinds: ['ElectroHeater'], roles: ['ТЭН'] }, map: { iec: ['EB'] } },
  { code: 'M', rule: 'el', name: 'Электродвигатель, электропривод', level: 'component', tagged: true, match: { kinds: ['cadEMotor', 'cadConnAct'], roles: ['ДВИГАТЕЛЬ', 'ПРИВОД'] }, map: { kks: ['-M'], iec: ['MA'] } },
  { code: 'UZ', rule: 'el', name: 'Частотный преобразователь, устройство плавного пуска', level: 'component', tagged: true, map: { iec: ['TA'] } },
  { code: 'SA', rule: 'el', name: 'Ремонтный выключатель, переключатель', level: 'component', tagged: true },
  { code: 'SB', rule: 'el', name: 'Кнопка аварийного останова', level: 'component', tagged: true, match: { kinds: ['cadEmergencyStopButtonKit'] } },
  // Клеммные коробки и освещение тегируются по флагу проекта — по умолчанию нет
  { code: 'XT', rule: 'el', name: 'Клеммная коробка', level: 'component', tagged: false, match: { kinds: ['cadConnectionBoxKit'], roles: ['КОРОБКА'] } },
  { code: 'EL', rule: 'el', name: 'Освещение секции, УФ-лампа', level: 'component', tagged: false, match: { kinds: ['cadLightSwitchKit'] } },
  { code: 'A', rule: 'el', name: 'Щит: ШСАУ, щит питания', level: 'aggregate', tagged: true, map: { kks: ['GH'] } },
  // ── Правило 3. КИП — буквы ГОСТ 21.208 ──
  { code: 'TT', rule: 'kip', name: 'Датчик температуры', level: 'component', tagged: true },
  { code: 'TS', rule: 'kip', name: 'Термостат защиты от замерзания, термозащита двигателя', level: 'component', tagged: true, match: { kinds: ['cadCapillaryThermostat'] } },
  { code: 'TG', rule: 'kip', name: 'Термометр местный', level: 'component', tagged: true },
  { code: 'PT', rule: 'kip', name: 'Датчик давления', level: 'component', tagged: true },
  { code: 'PDT', rule: 'kip', name: 'Датчик перепада давления', level: 'component', tagged: true },
  { code: 'PDS', rule: 'kip', name: 'Реле перепада давления', level: 'component', tagged: true, match: { kinds: ['cadPressureDropSensor'] } },
  { code: 'PG', rule: 'kip', name: 'Манометр местный', level: 'component', tagged: true },
  { code: 'FT', rule: 'kip', name: 'Датчик расхода воздуха', level: 'component', tagged: true },
  { code: 'FS', rule: 'kip', name: 'Реле протока', level: 'component', tagged: true },
  { code: 'MT', rule: 'kip', name: 'Датчик влажности', level: 'component', tagged: true },
  // Допущение G2: ограничитель максимальной влажности после парового увлажнителя — M влажность + S реле
  // (ГОСТ 21.208), код из примера документа; в базы со справочником добавляется сам (loadClasses)
  { code: 'MS', rule: 'kip', name: 'Ограничитель максимальной влажности (гигростат)', level: 'component', tagged: true },
  { code: 'AT', rule: 'kip', name: 'Датчик CO2, газоанализатор', level: 'component', tagged: true },
  { code: 'AS', rule: 'kip', name: 'Датчик дыма или газа с порогом', level: 'component', tagged: true },
  { code: 'LS', rule: 'kip', name: 'Реле уровня (дренаж)', level: 'component', tagged: true },
  { code: 'ZS', rule: 'kip', name: 'Концевой выключатель, положение клапана', level: 'component', tagged: true },
  { code: 'ST', rule: 'kip', name: 'Датчик частоты вращения', level: 'component', tagged: true },
  { code: 'VT', rule: 'kip', name: 'Датчик вибрации', level: 'component', tagged: true },
];

export const RULE_TITLE: Record<string, string> = {
  ov: 'Агрегат ОВ — одна буква',
  el: 'Электрика — ГОСТ 2.710',
  kip: 'КИП — ГОСТ 21.208',
};
export const LEVEL_TITLE: Record<string, string> = { unit: 'Установка', aggregate: 'Агрегат', component: 'Компонент' };

/** Позиция оборудования в том виде, в каком её видит подбор класса */
export interface ElementLike { role?: string | null; sourceKind?: string | null; equipType?: string | null; equipClass?: string | null }

/** Класс позиции оборудования: вид узла XML → роль → тип блока. null — кода нет */
export function classOfElement(el: ElementLike, classes: ClassDef[]): ClassDef | null {
  const live = classes.filter((c) => c.status !== 'retired');
  const kind = String(el.sourceKind || '');
  if (kind) { const c = live.find((x) => (x.match?.kinds || []).includes(kind)); if (c) return c; }
  const role = String(el.role || '');
  if (role && role !== 'БЛОК' && role !== 'ПРОЧЕЕ' && role !== 'ДАТЧИК' && role !== 'ОСНАЩЕНИЕ') {
    const c = live.find((x) => (x.match?.roles || []).includes(role));
    if (c) return c;
  }
  if (role === 'БЛОК') {
    const t = String(el.equipType || '').toUpperCase();
    const c = live.find((x) => (x.match?.equipTypes || []).includes(t));
    if (c) return c;
  }
  return null;
}
