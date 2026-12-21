/**
 * JSON для Екуба (плагин E3.series, UniTR) из внутреннего реестра тегов (specs/tagging-design.md,
 * «Что нужно для плагина Екуб»; part2, «Связь со статусами и с Екубом»). Модуль чистый: его читают
 * сервер и наборы проверок.
 *
 *  • один файл на установку, имя файла — от GUID установки (`<InstallUid>.json`), а не от основного
 *    тега: после замены тега на проектный плагин не строит вторую схему;
 *  • поля плагина остаются как есть, новые лежат рядом (формат lk.e3.unit/1): ElementUid, ParentUid,
 *    InternalTag, ProjectTag, TagStatus, InternalStatus, ClassCode, Iec81346Class, EquipmentTag, PreviousTag;
 *  • EquipmentTag — короткая подпись плагина (В, К, Fp1, ТО), как в модуле «E3 флакс»
 *    (e3/unitrJson.ts, unitrTag). Здесь она выводится по коду класса и виду позиции — допущение G2:
 *    без решений E3 точнее не узнать; у двигателей и КИП подписи нет (null, как у плагина);
 *  • PreviousTag — прежний основной тег: у позиции с проектным тегом — прежний проектный (заменён в
 *    новой ревизии реестра) или, если его не было, внутренний; без проектного тега — прежнее
 *    внутреннее обозначение (псевдоним), иначе пусто;
 *  • черновики идут с InternalStatus: draft — это не выдача, номера не замораживаются.
 */
import { fullTagOf, type ClassDef } from './format';

export const EKUB_SCHEMA = 'lk.e3.unit/1';

export interface EkubPosition {
  id: string;
  level: 'unit' | 'aggregate' | 'component';
  unitNo: number;
  classCode: string;
  parentId: string | null;
  code: string;
  status: string;
  projectTag?: string | null;
  approvedAt?: string | Date | null;
  issuedAt?: string | Date | null;
  name?: string;
  line?: string;
  airOrder?: number;
  /** Текст для вида: название и параметры из XML */
  text?: string;
}

export interface EkubDesignation {
  positionId: string;
  /** INTERNAL | PROJECT | … */
  scheme: string;
  value: string;
  valueNorm: string;
  /** confirmed | superseded | withdrawn | disputed | void */
  status: string;
  validTo?: string | Date | null;
  createdAt?: string | Date | null;
}

const lower = (s: unknown) => String(s ?? '').toLowerCase().replace(/ё/g, 'е');
const has = (t: string, ...words: string[]) => words.some((w) => t.includes(w));
const time = (d: unknown) => { const n = d ? new Date(d as any).getTime() : 0; return Number.isFinite(n) ? n : 0; };

export const ekubFileName = (installUid: string): string => `${String(installUid || 'установка').replace(/[\\/:*?"<>|]+/g, '_')}.json`;

export const internalStatusOf = (p: Pick<EkubPosition, 'approvedAt' | 'issuedAt'>): 'draft' | 'approved' | 'issued' => (p.approvedAt ? (p.issuedAt ? 'issued' : 'approved') : 'draft');

/** Класс IEC 81346-2 из соответствий справочника кодов (V → GQ, M → MA); нет — пусто */
export function iecClassOf(cls: ClassDef | undefined): string {
  const list = (cls?.map as any)?.iec;
  return Array.isArray(list) && list.length ? String(list[0]) : '';
}

/**
 * Подпись плагина по коду класса и виду позиции (как unitrTag в e3/unitrJson.ts): номер только у
 * фильтров (Fp1, Fp2 — приток, Fv1 — вытяжка); `counters` — на одну установку.
 */
export function equipmentTagOf(p: EkubPosition, kids: EkubPosition[], counters: Map<string, number>): string | null {
  if (p.level !== 'aggregate') return null;
  const t = lower(`${p.name || ''} ${p.text || ''}`);
  const next = (key: string) => { const n = (counters.get(key) || 0) + 1; counters.set(key, n); return n; };
  switch (p.classCode) {
    case 'V': return 'В';
    case 'K': return has(t, 'север') ? 'КС' : has(t, 'рецирк') ? 'КР' : 'К';
    case 'F': return p.line === 'exhaust' || has(t, 'вытяж') ? `Fv${next('Fv')}` : `Fp${next('Fp')}`;
    case 'N': return kids.some((k) => k.classCode === 'EK' && k.status !== 'void') || has(t, 'электр') ? 'Э' : has(t, 'паров') ? 'ПО' : 'ТО';
    case 'X': return has(t, 'фреон', 'непосредств', 'ккб') ? 'ФО' : 'ХО';
    case 'R': return has(t, 'ротор') ? 'ТР' : has(t, 'гликол', 'жидк', 'промежуточн') ? 'ЖТУ' : 'ТП';
    case 'Y': return has(t, 'сотов') ? 'СУ' : has(t, 'форсун') ? 'ФУ' : 'ПУ';
    default: return null;
  }
}

/** Прежний основной тег позиции (см. шапку) */
export function previousTagOf(p: EkubPosition, designations: EkubDesignation[], projectCode: string): string {
  const mine = designations.filter((d) => d.positionId === p.id);
  const latest = (list: EkubDesignation[]) => list.sort((a, b) => time(b.validTo || b.createdAt) - time(a.validTo || a.createdAt))[0];
  if (p.projectTag) {
    const before = latest(mine.filter((d) => d.scheme === 'PROJECT' && d.status === 'superseded'));
    return before ? before.value : fullTagOf(projectCode, p.code);
  }
  const alias = latest(mine.filter((d) => d.scheme === 'INTERNAL' && d.valueNorm && d.valueNorm !== p.code));
  return alias ? fullTagOf(projectCode, alias.valueNorm) : '';
}

/** Один файл на установку: шапка формата и поля установки, элементы по ходу воздуха */
export function ekubUnitFiles(positions: EkubPosition[], classes: ClassDef[], designations: EkubDesignation[], projectCode: string, revision: number, exportedAt: string): Array<{ name: string; unitId: string; json: any }> {
  const byId = new Map(positions.map((p) => [p.id, p]));
  const cls = new Map(classes.map((c) => [c.code, c]));
  const units = positions.filter((p) => p.level === 'unit' && p.status !== 'void').sort((a, b) => a.unitNo - b.unitNo);
  return units.map((u) => {
    const inUnit = positions.filter((p) => p.unitNo === u.unitNo && p.id !== u.id && p.status !== 'void').sort((a, b) => (a.airOrder || 0) - (b.airOrder || 0) || a.code.localeCompare(b.code));
    const counters = new Map<string, number>();
    const json = {
      SchemaVersion: EKUB_SCHEMA, ExportRevision: revision, ExportedAt: exportedAt,
      InstallUid: u.id, InstallInternalTag: fullTagOf(projectCode, u.code), InstallProjectTag: u.projectTag || '',
      InstallCode: u.projectTag || fullTagOf(projectCode, u.code), InternalStatus: internalStatusOf(u), PreviousTag: previousTagOf(u, designations, projectCode),
      Elements: inUnit.map((p) => ({
        ElementUid: p.id, ParentUid: p.parentId || u.id, InternalTag: p.code, ProjectTag: p.projectTag || '',
        TagStatus: p.projectTag ? 'confirmed' : '', InternalStatus: internalStatusOf(p), ClassCode: p.classCode,
        Iec81346Class: iecClassOf(cls.get(p.classCode)),
        EquipmentTag: equipmentTagOf(p, inUnit.filter((k) => k.parentId === p.id), counters),
        PreviousTag: previousTagOf(p, designations, projectCode),
        ParentTag: p.parentId ? byId.get(p.parentId)?.code || '' : u.code, Name: p.name || '',
      })),
    };
    return { name: ekubFileName(u.id), unitId: u.id, json };
  });
}
