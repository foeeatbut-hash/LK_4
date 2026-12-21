/**
 * Автоподбор КИП по составу установки (specs/tagging-design.md, «Автоподбор КИП по составу
 * установки»; решено 20.12: стартовый набор правил задаём сами, с автоматчиками согласуем позже).
 *
 *  • LKIN проходит по агрегатам установки и берёт правила «условие → прибор» из справочника
 *    «Шаблоны КИП» (SQL, таблица TagKipRule). Теги сам не создаёт: инженер принимает нужные строки,
 *    они становятся черновиками с пометкой «подобрано автоматически»;
 *  • прибор не предлагается, если у того же владельца уже есть позиция того же кода и назначения
 *    из любого источника (XML, опросный лист, вручную). Позиция того же кода без назначения
 *    (обычно из XML) закрывает одно правило этого кода;
 *  • обязательные отмечены сразу; правило бывает обязательным только при условии
 *    («TT наружного воздуха — да, если есть N или R»);
 *  • если состав установки поменялся, видно, какие подобранные приборы больше не нужны.
 *  • условием бывает и признак проекта (G2): «АЭС», «есть дренаж» (TagSettings, «Коды и правила») —
 *    projectWhen «правило только при признаке», в requiredWhen — «@nuclear».
 *
 * Двигатели, приводы, насосы и частотники — не КИП: их отсутствие ловит проверка состава.
 * Модуль чистый: его читают сервер и окно.
 */
import type { ClassDef } from './format';

export interface KipRule {
  code: string;
  /** Код агрегата-владельца; '' — установка в целом */
  ownerClass: string;
  /** Вид владельца: части слов через «|», '' — любой */
  ownerKind?: string;
  /** Класс того, внутри чего стоит владелец */
  ownerUnder?: string;
  kipCode: string;
  purpose: string;
  place?: string;
  required: boolean;
  /** Обязателен, если в установке есть: «N,R», «EK,Y:паров»; «@nuclear», «@drainage» — признак проекта */
  requiredWhen?: string;
  /** Предлагается только при признаке проекта: «nuclear», «drainage» через запятую (любой); пусто — всегда */
  projectWhen?: string;
  /** Прибор установки по ходу воздуха: 'start' — в начале, иначе в конце */
  airPos?: string;
  why: string;
  status?: string;
  sort?: number;
}

/** Стартовые правила (таблица «Стартовые правила» в specs/tagging-design.md) */
export const STARTER_KIP_RULES: KipRule[] = [
  // Установка в целом: наружный раньше приточного по ходу воздуха (U001-TT01, U001-TT02)
  { code: 'U-TT-OUT', ownerClass: '', kipCode: 'TT', purpose: 'наружный воздух', place: 'на входе установки', required: false, requiredWhen: 'N,R', airPos: 'start', why: 'Датчик наружного воздуха нужен, когда есть нагреватель или рекуператор' },
  { code: 'U-TT-SUP', ownerClass: '', kipCode: 'TT', purpose: 'приточный воздух', place: 'после последней секции', required: true, why: 'Температура приточного воздуха — основа регулирования' },
  { code: 'U-AT', ownerClass: '', kipCode: 'AT', purpose: 'CO2', place: 'вытяжка или помещение', required: false, why: 'По опросному листу: регулирование по CO2' },
  { code: 'U-AS', ownerClass: '', kipCode: 'AS', purpose: 'дым или газ', place: 'канал', required: false, why: 'По опросному листу: датчик дыма или газа с порогом' },
  { code: 'U-FT', ownerClass: '', kipCode: 'FT', purpose: 'расход воздуха', place: 'канал', required: false, why: 'По опросному листу: измерение расхода' },
  // Фильтр
  { code: 'F-PDS', ownerClass: 'F', kipCode: 'PDS', purpose: 'перепад на фильтре', place: 'на фильтре', required: true, why: 'Реле перепада на каждый фильтр: контроль загрязнения' },
  // Водяной нагреватель
  { code: 'N-TS', ownerClass: 'N', kipCode: 'TS', purpose: 'защита от замерзания', place: 'после нагревателя, по воздуху', required: true, why: 'Термостат защиты водяного нагревателя от замерзания' },
  { code: 'N-TT', ownerClass: 'N', kipCode: 'TT', purpose: 'обратная вода', place: 'обратный трубопровод', required: true, why: 'Температура обратной воды: защита от замерзания и регулирование' },
  // Электронагреватель (ТЭН): обычно приборы уже в секции — проверить по XML
  { code: 'EK-TS-AUTO', ownerClass: 'EK', kipCode: 'TS', purpose: 'перегрев, самовозврат', place: 'в секции', required: true, why: 'Защита электронагревателя от перегрева с самовозвратом' },
  { code: 'EK-TS-MAN', ownerClass: 'EK', kipCode: 'TS', purpose: 'перегрев, ручной возврат', place: 'в секции', required: true, why: 'Защита электронагревателя от перегрева с ручным возвратом' },
  { code: 'EK-PDS', ownerClass: 'EK', kipCode: 'PDS', purpose: 'поток воздуха', place: 'в секции', required: true, why: 'Контроль потока воздуха — блокировка включения электронагревателя' },
  // Вентилятор
  { code: 'V-PDS', ownerClass: 'V', kipCode: 'PDS', purpose: 'работа вентилятора', place: 'на вентиляторе', required: false, requiredWhen: 'EK,Y:паров', why: 'Контроль работы вентилятора; обязателен при электронагревателе или паровом увлажнителе' },
  { code: 'V-M-TS', ownerClass: 'M', ownerUnder: 'V', kipCode: 'TS', purpose: 'термоконтакт двигателя', place: 'в двигателе', required: false, why: 'Термоконтакт двигателя вентилятора' },
  { code: 'V-PDT', ownerClass: 'V', kipCode: 'PDT', purpose: 'расход по измерительному патрубку', place: 'патрубок вентилятора', required: false, why: 'Поддержание расхода по перепаду на измерительном патрубке' },
  // Допущение G2: «для крупных вентиляторов и АЭС» — у проекта АЭС обязательны, в остальных по выбору
  { code: 'V-VT', ownerClass: 'V', kipCode: 'VT', purpose: 'вибрация', place: 'на вентиляторе', required: false, requiredWhen: '@nuclear', why: 'Для крупных вентиляторов и АЭС' },
  { code: 'V-ST', ownerClass: 'V', kipCode: 'ST', purpose: 'частота вращения', place: 'на вентиляторе', required: false, requiredWhen: '@nuclear', why: 'Для крупных вентиляторов и АЭС' },
  // Клапаны: обратному ничего не нужно
  { code: 'K-OUT-ZS', ownerClass: 'K', ownerKind: 'наружн', kipCode: 'ZS', purpose: 'положение клапана', place: 'на приводе', required: false, why: 'Концевой выключатель наружного клапана' },
  { code: 'K-FIRE-ZS', ownerClass: 'K', ownerKind: 'огнезадерж|дымоудал|противопожар', kipCode: 'ZS', purpose: 'контроль положения', place: 'на приводе', required: true, why: 'Как правило, нужен по противопожарной части проекта; требование уточнить по СП 7.13130' },
  // Рекуператоры
  { code: 'R-PL-TT', ownerClass: 'R', ownerKind: 'пластин', kipCode: 'TT', purpose: 'вытяжной воздух после рекуператора', place: 'после рекуператора', required: true, why: 'Защита от обмерзания: нужен этот датчик или реле перепада PDS' },
  { code: 'R-PL-PDS', ownerClass: 'R', ownerKind: 'пластин', kipCode: 'PDS', purpose: 'обмерзание рекуператора', place: 'на рекуператоре', required: false, why: 'Защита от обмерзания вместо датчика температуры' },
  { code: 'R-ROT-ST', ownerClass: 'R', ownerKind: 'ротор', kipCode: 'ST', purpose: 'вращение ротора', place: 'на роторе', required: true, why: 'Контроль вращения ротора' },
  { code: 'R-GLY-TT', ownerClass: 'R', ownerKind: 'гликол', kipCode: 'TT', purpose: 'температура контура', place: 'гликолевый контур', required: true, why: 'Температура гликолевого контура' },
  // Охладитель
  { code: 'X-TT', ownerClass: 'X', kipCode: 'TT', purpose: 'воздух после охладителя', place: 'после охладителя', required: false, why: 'Температура после охладителя' },
  // Реле уровня в поддоне — только у проекта с признаком «есть дренаж» (Коды и правила)
  { code: 'X-LS', ownerClass: 'X', kipCode: 'LS', purpose: 'уровень в поддоне', place: 'поддон', required: false, projectWhen: 'drainage', why: 'Реле уровня в поддоне, если есть дренаж' },
  // Увлажнитель
  { code: 'Y-MT', ownerClass: 'Y', kipCode: 'MT', purpose: 'влажность для регулирования', place: 'канал или помещение', required: true, why: 'Влажность для регулирования увлажнения' },
  // Ограничитель максимальной влажности после парового увлажнителя. Код MS (M — влажность, S — реле
  // по ГОСТ 21.208) — допущение G2 по примеру из документа, добавлен в справочник кодов
  { code: 'Y-STEAM-MS', ownerClass: 'Y', ownerKind: 'паров', kipCode: 'MS', purpose: 'ограничитель максимальной влажности', place: 'после увлажнителя', required: true, why: 'Паровой увлажнитель: ограничитель максимальной влажности после него' },
];

/** Позиция в том виде, в каком её видит подбор КИП */
export interface KipPositionLike {
  id: string;
  level: 'unit' | 'aggregate' | 'component';
  classCode: string;
  parentId: string | null;
  status: string;
  code: string;
  name?: string;
  airOrder?: number;
  source?: string;
  attrs?: Record<string, string>;
  /** Текст для узнавания вида: название, вид узла, параметры из XML */
  text?: string;
}

export interface KipProposal {
  /** «владелец|правило» — по нему принимают и убирают */
  key: string;
  rule: string;
  ownerId: string;
  ownerCode: string;
  ownerName: string;
  kipCode: string;
  kipName: string;
  purpose: string;
  place: string;
  required: boolean;
  why: string;
  airOrder: number;
}
export interface KipObsolete { positionId: string; code: string; reason: string }

export const kipKey = (ownerId: string, rule: string): string => `${ownerId}|${rule}`;
export const kipDismissPrint = (key: string): string => `kip|${key}`;

const lower = (s: unknown) => String(s ?? '').toLowerCase().replace(/ё/g, 'е');
const kindMatches = (want: string | undefined, text: string): boolean => {
  const parts = String(want || '').split('|').map((x) => lower(x).trim()).filter(Boolean);
  return !parts.length || parts.some((x) => text.includes(x));
};
const textOf = (p: KipPositionLike): string => lower([p.name, p.attrs?.kind, p.text].filter(Boolean).join(' '));

/** Признаки проекта для условий правил (TagSettings, «Коды и правила») */
export interface KipProject { nuclear?: boolean; drainage?: boolean }

const PROJECT_FLAG: Record<string, keyof KipProject> = { nuclear: 'nuclear', аэс: 'nuclear', drainage: 'drainage', drain: 'drainage', дренаж: 'drainage' };
/** Признак проекта по слову; неизвестное слово — не выполнено */
const projectHas = (word: string, project: KipProject): boolean => {
  const w = lower(word).trim();
  const neg = w.startsWith('!');
  const key = PROJECT_FLAG[neg ? w.slice(1) : w];
  const on = key ? !!project[key] : false;
  return neg ? (key ? !on : false) : on;
};

/** Правило предлагается при этих признаках проекта (пусто — всегда; через запятую — любой) */
export function projectFits(when: string | undefined, project: KipProject = {}): boolean {
  const tokens = String(when || '').split(',').map((x) => x.trim()).filter(Boolean);
  return !tokens.length || tokens.some((t) => projectHas(t, project));
}

/** Условие «обязателен, если в установке есть …» выполнено; «@nuclear» — признак проекта */
function requiredBy(when: string | undefined, live: KipPositionLike[], project: KipProject = {}): boolean {
  const tokens = String(when || '').split(',').map((x) => x.trim()).filter(Boolean);
  return tokens.some((t) => {
    if (t.startsWith('@')) return projectHas(t.slice(1), project);
    const [code, kind] = t.split(':');
    return live.some((p) => p.classCode === code && kindMatches(kind, textOf(p)));
  });
}

/** Правило подходит владельцу: класс, вид, «внутри чего» */
export function ruleFits(rule: KipRule, owner: KipPositionLike, byId: Map<string, KipPositionLike>): boolean {
  if (rule.status === 'retired') return false;
  if (rule.ownerClass === '' ? owner.level !== 'unit' : owner.classCode !== rule.ownerClass) return false;
  if (!kindMatches(rule.ownerKind, textOf(owner))) return false;
  if (rule.ownerUnder) {
    const parent = owner.parentId ? byId.get(owner.parentId) : undefined;
    if (!parent || parent.classCode !== rule.ownerUnder) return false;
  }
  return true;
}

/**
 * Предложения по одной установке (позиции этой установки, включая её саму) и подобранные
 * раньше приборы, которые больше не нужны. `dismissed` — ключи, убранные человеком.
 */
export function proposeKip(positions: KipPositionLike[], rules: KipRule[], classes: ClassDef[], dismissed: Set<string> = new Set(), project: KipProject = {}): { proposals: KipProposal[]; obsolete: KipObsolete[] } {
  const live = positions.filter((p) => p.status !== 'void');
  const byId = new Map(positions.map((p) => [p.id, p]));
  const kipClass = new Map(classes.filter((c) => c.status !== 'retired').map((c) => [c.code, c]));
  const active = rules.filter((r) => r.status !== 'retired' && kipClass.has(r.kipCode) && projectFits(r.projectWhen, project)).sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0) || a.code.localeCompare(b.code));
  const maxAir = Math.max(0, ...live.map((p) => Number(p.airOrder) || 0));
  const proposals: KipProposal[] = [];
  for (const owner of live) {
    const fitting = active.filter((r) => ruleFits(r, owner, byId));
    if (!fitting.length) continue;
    // Что уже стоит у владельца: по коду; назначение различает два прибора одного кода
    const byCode = new Map<string, KipRule[]>();
    for (const r of fitting) (byCode.get(r.kipCode) || byCode.set(r.kipCode, []).get(r.kipCode)!).push(r);
    for (const [code, list] of byCode) {
      const have = live.filter((p) => p.parentId === owner.id && p.classCode === code);
      const free = [...have];
      const open: KipRule[] = [];
      for (const r of list) {
        const at = free.findIndex((p) => lower(p.attrs?.purpose).trim() === lower(r.purpose).trim() || p.attrs?.rule === r.code);
        if (at >= 0) free.splice(at, 1); else open.push(r);
      }
      for (const r of [...open]) {
        const at = free.findIndex((p) => !String(p.attrs?.purpose || '').trim());
        if (at >= 0) { free.splice(at, 1); open.splice(open.indexOf(r), 1); }
      }
      for (const r of open) {
        const key = kipKey(owner.id, r.code);
        if (dismissed.has(key)) continue;
        const air = owner.level === 'unit' ? (r.airPos === 'start' ? 0 : maxAir + 1) : Number(owner.airOrder) || 0;
        proposals.push({
          key, rule: r.code, ownerId: owner.id, ownerCode: owner.code, ownerName: owner.name || '', kipCode: r.kipCode, kipName: kipClass.get(r.kipCode)?.name || r.kipCode,
          purpose: r.purpose, place: r.place || '', required: !!r.required || requiredBy(r.requiredWhen, live, project), why: r.why, airOrder: air,
        });
      }
    }
  }
  proposals.sort((a, b) => a.airOrder - b.airOrder || a.ownerCode.localeCompare(b.ownerCode) || active.findIndex((r) => r.code === a.rule) - active.findIndex((r) => r.code === b.rule));
  // Подобранные раньше приборы, чьё правило больше не подходит владельцу
  const obsolete: KipObsolete[] = [];
  const ruleBy = new Map(rules.map((r) => [r.code, r]));
  for (const p of live.filter((x) => x.source === 'kip-auto')) {
    const owner = p.parentId ? byId.get(p.parentId) : undefined;
    const rule = p.attrs?.rule ? ruleBy.get(p.attrs.rule) : undefined;
    if (!owner || owner.status === 'void') obsolete.push({ positionId: p.id, code: p.code, reason: 'Владелец снят: прибор, скорее всего, больше не нужен' });
    else if (rule && !projectFits(rule.projectWhen, project)) obsolete.push({ positionId: p.id, code: p.code, reason: 'Признак проекта, по которому прибор подобран, снят в «Коды и правила»' });
    else if (rule && !ruleFits(rule, owner, byId)) obsolete.push({ positionId: p.id, code: p.code, reason: `Состав изменился: правило «${rule.why}» больше не подходит ${owner.code}` });
    else if (p.attrs?.rule && !rule) obsolete.push({ positionId: p.id, code: p.code, reason: 'Правило подбора выведено из справочника' });
  }
  return { proposals, obsolete };
}
