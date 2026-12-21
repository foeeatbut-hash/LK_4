import type {
  BuildingType,
  FieldSource,
  FieldValue,
  HvacProject,
  HvacSystem,
  HvacSystemKind,
  ProjectSettings,
  Room,
} from '../types/hvac';
import {
  BUILDING_TYPES,
  findSp131City,
  PROJECT_COLOR_SWATCHES,
  SP131_CITIES,
} from '../data/sp131Climate';
import { inferSystemKind } from './projectData';
import { shortProjectName } from './timeFormat';

export const PROJECT_EXPORT_SCHEMA_VERSION = 1;

const ALLOWED_STAGES: HvacProject['stage'][] = [
  'Стадия П',
  'Стадия РД',
  'Тендер',
  'Реконструкция',
];

const ALLOWED_SYSTEM_KINDS: HvacSystemKind[] = [
  'supply',
  'exhaust',
  'supplyExhaust',
  'smoke',
  'pressurization',
  'local',
];

export interface ProjectExportPayload {
  schemaVersion: number;
  exportedAt: string;
  project: {
    name: string;
    shortName?: string;
    code?: string;
    color?: string;
    city: string;
    address?: string;
    buildingType?: BuildingType;
    floors?: number;
    stage: HvacProject['stage'];
    customer?: string;
    generalDesigner?: string;
    gip?: string;
    deadline?: string;
    description?: string;
    settings?: ProjectSettings;
  };
  rooms: Array<Omit<Room, 'id' | 'projectId'>>;
  systems: Array<Omit<HvacSystem, 'id' | 'projectId'>>;
}

export interface ParsedProjectImport {
  name: string;
  shortName: string;
  code: string;
  color: string;
  city: string;
  address?: string;
  buildingType: BuildingType;
  floors?: number;
  stage: HvacProject['stage'];
  customer?: string;
  generalDesigner?: string;
  gip?: string;
  deadline: string;
  description: string;
  settingsOverride?: Partial<ProjectSettings>;
  rooms: Room[];
  systems: HvacSystem[];
}

export type ProjectImportParseResult =
  | { ok: true; data: ParsedProjectImport; warnings: string[] }
  | { ok: false; error: string };

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asCleanString(value: unknown, maxLen = 240): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen);
}

function asFiniteNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const num = Number(value.replace(/\s+/g, '').replace(',', '.'));
    if (Number.isFinite(num)) return num;
  }
  return undefined;
}

function asNonNegativeNumber(value: unknown): number | undefined {
  const num = asFiniteNumber(value);
  return num !== undefined && num >= 0 ? num : undefined;
}

function asPositiveNumber(value: unknown): number | undefined {
  const num = asFiniteNumber(value);
  return num !== undefined && num > 0 ? num : undefined;
}

function sanitizeFieldValue(
  raw: unknown,
  defaultUnit: string,
  fallbackSource: FieldSource,
  allowZero = false,
): FieldValue | undefined {
  const parseNum = allowZero ? asNonNegativeNumber : asPositiveNumber;
  if (typeof raw === 'number' && Number.isFinite(raw) && (allowZero ? raw >= 0 : raw > 0)) {
    return { value: raw, unit: defaultUnit, source: fallbackSource };
  }
  if (!isPlainRecord(raw)) return undefined;
  const val = parseNum(raw.value);
  if (val === undefined) return undefined;
  const unit = asCleanString(raw.unit, 20) || defaultUnit;
  const rawSource = isPlainRecord(raw.source) ? raw.source : null;
  const label = rawSource ? asCleanString(rawSource.label, 80) : '';
  return {
    value: val,
    unit,
    source: label
      ? { kind: 'file', label }
      : fallbackSource,
  };
}

function sanitizeHexColor(raw: unknown): string {
  const str = asCleanString(raw, 16);
  if (/^#[0-9a-fA-F]{6}$/.test(str)) return str;
  return PROJECT_COLOR_SWATCHES[0].hex;
}

const FORBIDDEN_MAP_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function isValidIsoCalendarDate(str: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return !Number.isNaN(dt.getTime()) && dt.toISOString().slice(0, 10) === str;
}

function sanitizeIsoDate(raw: unknown): string {
  const str = asCleanString(raw, 32);
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) {
    if (isValidIsoCalendarDate(str)) return str;
  } else if (str) {
    const parsed = Date.parse(str);
    if (!Number.isNaN(parsed)) {
      return new Date(parsed).toISOString().slice(0, 10);
    }
  }
  const fallback = new Date();
  fallback.setDate(fallback.getDate() + 30);
  return fallback.toISOString().slice(0, 10);
}

function sanitizeStage(raw: unknown): HvacProject['stage'] {
  const str = asCleanString(raw, 40);
  const lower = str.toLowerCase();
  const found = ALLOWED_STAGES.find((s) => s.toLowerCase() === lower);
  if (found) return found;
  if (lower === 'рд' || lower.includes('рабоч')) return 'Стадия РД';
  if (lower === 'п' || lower.includes('проектн')) return 'Стадия П';
  if (lower.includes('тендер')) return 'Тендер';
  if (lower.includes('реконстр')) return 'Реконструкция';
  return 'Стадия П';
}

function sanitizeBuildingType(raw: unknown): BuildingType {
  const str = asCleanString(raw, 60);
  const lower = str.toLowerCase();
  if (!lower) return 'Общественное / офисы';
  const exact = BUILDING_TYPES.find((b) => b.toLowerCase() === lower);
  if (exact) return exact;
  const partial = BUILDING_TYPES.find((b) => {
    const bLow = b.toLowerCase();
    const stem = lower.slice(0, Math.min(5, lower.length));
    return bLow.includes(lower) || (stem.length >= 4 && bLow.includes(stem));
  });
  return partial ?? 'Общественное / офисы';
}

function sanitizeRooms(rawRooms: unknown, fileLabel: string): Room[] {
  if (!Array.isArray(rawRooms)) return [];
  const source: FieldSource = { kind: 'file', label: fileLabel };
  const result: Room[] = [];
  rawRooms.slice(0, 200).forEach((item, idx) => {
    if (!isPlainRecord(item)) return;
    const name = asCleanString(item.name, 120);
    if (!name) return;
    const no = asCleanString(item.no, 24) || String(idx + 1);
    const type = asCleanString(item.type, 60) || 'Офис';
    const floor = asCleanString(item.floor, 24) || '1';
    const areaM2 = asPositiveNumber(item.areaM2) ?? 20;
    const heightM = asPositiveNumber(item.heightM) ?? 3.0;
    const people = asNonNegativeNumber(item.people);
    const systems = Array.isArray(item.systems)
      ? item.systems.map((s) => asCleanString(s, 24)).filter(Boolean)
      : [];
    result.push({
      id: `imp-room-${idx + 1}`,
      projectId: 'draft-proj',
      no,
      name,
      type,
      floor,
      areaM2,
      heightM,
      people: people !== undefined ? Math.round(people) : undefined,
      heatGainW: sanitizeFieldValue(item.heatGainW, 'Вт', source, true),
      moistureGh: sanitizeFieldValue(item.moistureGh, 'г/ч', source, true),
      systems,
    });
  });
  return result;
}

function sanitizeSystems(rawSystems: unknown, fileLabel: string): HvacSystem[] {
  if (!Array.isArray(rawSystems)) return [];
  const source: FieldSource = { kind: 'file', label: fileLabel };
  const result: HvacSystem[] = [];
  rawSystems.slice(0, 150).forEach((item, idx) => {
    if (!isPlainRecord(item)) return;
    const tag = asCleanString(item.tag, 24);
    if (!tag) return;
    const rawKind = asCleanString(item.kind, 24) as HvacSystemKind;
    const kind: HvacSystemKind = ALLOWED_SYSTEM_KINDS.includes(rawKind)
      ? rawKind
      : inferSystemKind(tag);
    const rooms = Array.isArray(item.rooms)
      ? item.rooms.map((r) => asCleanString(r, 80)).filter(Boolean)
      : [];
    const place = asCleanString(item.place, 120) || undefined;
    result.push({
      id: `imp-sys-${idx + 1}`,
      projectId: 'draft-proj',
      tag,
      kind,
      rooms,
      place,
      airflowM3h: sanitizeFieldValue(item.airflowM3h, 'м³/ч', source),
      pressurePa: sanitizeFieldValue(item.pressurePa, 'Па', source),
      heatKw: sanitizeFieldValue(item.heatKw, 'кВт', source),
      coolKw: sanitizeFieldValue(item.coolKw, 'кВт', source),
    });
  });
  return result;
}

function sanitizeSettingsOverride(raw: unknown): Partial<ProjectSettings> | undefined {
  if (!isPlainRecord(raw)) return undefined;
  const out: Partial<ProjectSettings> = {};

  if (isPlainRecord(raw.climate)) {
    const c = raw.climate;
    const winterC = asFiniteNumber(c.winterC);
    const pressureKPa = asPositiveNumber(c.pressureKPa);
    const altitudeM = asFiniteNumber(c.altitudeM);
    const sA = isPlainRecord(c.summerA)
      ? { t: asFiniteNumber(c.summerA.t), i: asFiniteNumber(c.summerA.i) }
      : null;
    const sB = isPlainRecord(c.summerB)
      ? { t: asFiniteNumber(c.summerB.t), i: asFiniteNumber(c.summerB.i) }
      : null;
    if (
      winterC !== undefined &&
      pressureKPa !== undefined &&
      altitudeM !== undefined &&
      sA &&
      sA.t !== undefined &&
      sA.i !== undefined &&
      sB &&
      sB.t !== undefined &&
      sB.i !== undefined
    ) {
      const source =
        c.source === 'СП 131' || c.source === 'вручную' || c.source === 'не задан'
          ? c.source
          : 'вручную';
      const humidityPct = asNonNegativeNumber(c.humidityPct);
      const windSpeedMs = asNonNegativeNumber(c.windSpeedMs);
      const manualFields = Array.isArray(c.manualFields)
        ? c.manualFields.map((m) => asCleanString(m, 40)).filter(Boolean)
        : undefined;
      out.climate = {
        winterC,
        summerA: { t: sA.t, i: sA.i },
        summerB: { t: sB.t, i: sB.i },
        humidityPct: humidityPct !== undefined && humidityPct <= 100 ? humidityPct : undefined,
        windSpeedMs,
        pressureKPa,
        altitudeM,
        source,
        manualFields,
      };
    }
  }

  if (isPlainRecord(raw.indoor)) {
    const indoor: ProjectSettings['indoor'] = {};
    for (const [key, val] of Object.entries(raw.indoor)) {
      const cleanKey = asCleanString(key, 60);
      if (!cleanKey || FORBIDDEN_MAP_KEYS.has(cleanKey) || !isPlainRecord(val)) continue;
      const tWinter = asFiniteNumber(val.tWinter);
      const tSummer = asFiniteNumber(val.tSummer);
      if (tWinter === undefined || tSummer === undefined) continue;
      indoor[cleanKey] = {
        tWinter,
        tSummer,
        rh: asNonNegativeNumber(val.rh),
        perPersonM3h: asNonNegativeNumber(val.perPersonM3h),
        airChangesIn: asNonNegativeNumber(val.airChangesIn),
        airChangesOut: asNonNegativeNumber(val.airChangesOut),
        noiseDbA: asNonNegativeNumber(val.noiseDbA),
      };
    }
    if (Object.keys(indoor).length > 0) out.indoor = indoor;
  }

  if (Array.isArray(raw.rules)) {
    const rules: ProjectSettings['rules'] = [];
    for (const item of raw.rules) {
      if (!isPlainRecord(item)) continue;
      const key = asCleanString(item.key, 60);
      const value = asFiniteNumber(item.value);
      const unit = asCleanString(item.unit, 24);
      if (!key || value === undefined || !unit) continue;
      rules.push({
        key,
        label: asCleanString(item.label, 120) || undefined,
        value,
        unit,
        setBy: asCleanString(item.setBy, 80) || 'Импорт JSON',
        at: asCleanString(item.at, 40) || new Date().toISOString(),
      });
    }
    if (rules.length > 0) out.rules = rules;
  }

  if (Array.isArray(raw.milestones)) {
    const milestones: ProjectSettings['milestones'] = [];
    for (const item of raw.milestones) {
      if (!isPlainRecord(item)) continue;
      const title = asCleanString(item.title, 120);
      const date = asCleanString(item.date, 32);
      if (!title || !isValidIsoCalendarDate(date)) continue;
      milestones.push({
        id: asCleanString(item.id, 60) || undefined,
        title,
        date,
        remindDaysBefore: asNonNegativeNumber(item.remindDaysBefore),
      });
    }
    if (milestones.length > 0) out.milestones = milestones;
  }

  if (isPlainRecord(raw.documents)) {
    const docCode = asCleanString(raw.documents.docCode, 60);
    const stampTitle = asCleanString(raw.documents.stampTitle, 160);
    const bimProfile = asCleanString(raw.documents.bimProfile, 80);
    const exportFormats = Array.isArray(raw.documents.exportFormats)
      ? raw.documents.exportFormats.map((f) => asCleanString(f, 20)).filter(Boolean)
      : [];
    if (docCode || stampTitle || bimProfile || exportFormats.length > 0) {
      out.documents = {
        docCode: docCode || '2026-ОВ',
        stampTitle: stampTitle || 'Раздел ОВиК',
        exportFormats: exportFormats.length > 0 ? exportFormats : ['PDF', 'XLSX'],
        bimProfile: bimProfile || 'Revit 2024 + IFC 4 (ВЕЗА)',
      };
    }
  }

  if (isPlainRecord(raw.vezaContact)) {
    const managerName = asCleanString(raw.vezaContact.managerName, 100);
    const slaHours = asPositiveNumber(raw.vezaContact.slaHours);
    const validSections = new Set(['ОВиК', 'КИПиА', 'Холод', 'ДУ', 'Менеджер', 'КП']);
    const engineers = Array.isArray(raw.vezaContact.engineers)
      ? raw.vezaContact.engineers
          .filter(
            (e): e is Record<string, unknown> =>
              isPlainRecord(e) &&
              typeof e.section === 'string' &&
              validSections.has(e.section) &&
              typeof e.name === 'string' &&
              e.name.trim().length > 0,
          )
          .map((e) => ({
            section: e.section as ProjectSettings['vezaContact'] extends { engineers: (infer T)[] }
              ? T extends { section: infer S }
                ? S
                : never
              : never,
            name: asCleanString(e.name, 100),
          }))
      : [];
    if (managerName && slaHours !== undefined) {
      out.vezaContact = {
        managerName,
        engineers,
        slaHours,
        crm1cDealId: asCleanString(raw.vezaContact.crm1cDealId, 60) || undefined,
      };
    }
  }

  if (isPlainRecord(raw.notifications)) {
    const n = raw.notifications;
    if (
      typeof n.cabinet === 'boolean' &&
      typeof n.email === 'boolean' &&
      typeof n.telegram === 'boolean' &&
      (n.mode === 'instant' || n.mode === 'digest')
    ) {
      out.notifications = {
        cabinet: n.cabinet,
        email: n.email,
        telegram: n.telegram,
        mode: n.mode,
      };
    }
  }

  if (typeof raw.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(raw.color.trim())) {
    out.color = raw.color.trim();
  }

  return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * Serializes a project together with its rooms and systems into a portable VEZA JSON export file.
 */
export function serializeProjectToJson(
  project: HvacProject,
  rooms: Room[],
  systems: HvacSystem[],
): string {
  const payload: ProjectExportPayload = {
    schemaVersion: PROJECT_EXPORT_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    project: {
      name: project.name,
      shortName: project.shortName,
      code: project.code,
      color: project.color,
      city: project.city,
      address: project.address,
      buildingType: project.buildingType,
      floors: project.floors,
      stage: project.stage,
      customer: project.customer,
      generalDesigner: project.generalDesigner,
      gip: project.gip,
      deadline: project.deadline,
      description: project.description,
      settings: project.settings,
    },
    rooms: rooms
      .filter((r) => r.projectId === project.id)
      .map(({ id: _id, projectId: _pid, ...rest }) => rest),
    systems: systems
      .filter((s) => s.projectId === project.id)
      .map(({ id: _id, projectId: _pid, ...rest }) => rest),
  };
  return JSON.stringify(payload, null, 2);
}

/**
 * Parses and sanitizes an uploaded VEZA project JSON file (either wrapped export or flat project object).
 */
export function parseProjectImportJson(
  rawText: string,
  fileName = 'импорт JSON',
): ProjectImportParseResult {
  if (!rawText || !rawText.trim()) {
    return { ok: false, error: 'Файл JSON пуст. Выберите корректный файл экспорта проекта.' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return {
      ok: false,
      error: 'Не удалось разобрать JSON — проверьте синтаксис файла экспорта.',
    };
  }

  if (!isPlainRecord(parsed)) {
    return {
      ok: false,
      error: 'Неверная структура файла: ожидается JSON-объект проекта ВЕЗА.',
    };
  }

  const projectNode = isPlainRecord(parsed.project) ? parsed.project : parsed;
  const name = asCleanString(projectNode.name, 160);
  if (name.length < 2) {
    return {
      ok: false,
      error: 'В файле отсутствует обязательное поле названия проекта («name»).',
    };
  }

  const warnings: string[] = [];
  const rawCity = asCleanString(projectNode.city, 80);
  const matchedCity = rawCity ? findSp131City(rawCity) : undefined;
  const city = matchedCity ? matchedCity.city : rawCity;
  if (rawCity && !matchedCity) {
    warnings.push(`Город «${rawCity}» не найден в СП 131 — климат нужно задать вручную.`);
  }

  const rawRooms = Array.isArray(parsed.rooms)
    ? parsed.rooms
    : Array.isArray(projectNode.rooms)
      ? projectNode.rooms
      : [];
  const rawSystems = Array.isArray(parsed.systems)
    ? parsed.systems
    : Array.isArray(projectNode.systems)
      ? projectNode.systems
      : [];

  const fileLabel = `JSON · ${fileName}`;
  const rooms = sanitizeRooms(rawRooms, fileLabel);
  const systems = sanitizeSystems(rawSystems, fileLabel);

  const rawSettings = sanitizeSettingsOverride(projectNode.settings);

  const shortName = asCleanString(projectNode.shortName, 40) || shortProjectName(name);
  const code = asCleanString(projectNode.code, 40);
  const color = sanitizeHexColor(projectNode.color);
  const stage = sanitizeStage(projectNode.stage);
  const buildingType = sanitizeBuildingType(projectNode.buildingType);
  const deadline = sanitizeIsoDate(projectNode.deadline);
  const description = asCleanString(projectNode.description, 400);
  const address = asCleanString(projectNode.address, 200) || undefined;
  const customer = asCleanString(projectNode.customer, 140) || undefined;
  const generalDesigner = asCleanString(projectNode.generalDesigner, 140) || undefined;
  const gip = asCleanString(projectNode.gip, 100) || undefined;
  const floors = asPositiveNumber(projectNode.floors);

  return {
    ok: true,
    warnings,
    data: {
      name,
      shortName,
      code,
      color,
      city,
      address,
      buildingType,
      floors: floors ? Math.round(floors) : undefined,
      stage,
      customer,
      generalDesigner,
      gip,
      deadline,
      description,
      settingsOverride: rawSettings,
      rooms,
      systems,
    },
  };
}

export const SAMPLE_PROJECT_EXPORT_JSON = JSON.stringify(
  {
    schemaVersion: PROJECT_EXPORT_SCHEMA_VERSION,
    exportedAt: '2026-11-24T10:00:00.000Z',
    project: {
      name: 'ТЦ «Кристалл», очередь 2',
      shortName: 'ТЦ Кристалл',
      code: '2026-ОВ-314',
      color: '#0D7A6F',
      city: 'Казань',
      address: 'ул. Петербургская, 44',
      buildingType: 'Общественное / офисы',
      floors: 4,
      stage: 'Стадия РД',
      customer: 'ООО «Волга Девелопмент»',
      generalDesigner: 'АО «ТатПроект»',
      gip: 'Сафин Р.М.',
      deadline: '2027-02-15',
      description: 'Торговые галереи и фудкорт, приточно-вытяжные установки с роторной рекуперацией.',
    },
    rooms: [
      {
        no: '201',
        name: 'Торговая галерея 2 эт.',
        type: 'Офис / опенспейс',
        floor: '2',
        areaM2: 420,
        heightM: 4.2,
        people: 85,
        systems: ['П1', 'В1'],
      },
      {
        no: '202',
        name: 'Зона фудкорта',
        type: 'Кафе / зал',
        floor: '2',
        areaM2: 180,
        heightM: 4.0,
        people: 60,
        systems: ['П2', 'В2'],
      },
    ],
    systems: [
      {
        tag: 'П1',
        kind: 'supplyExhaust',
        rooms: ['201'],
        place: 'Венткамера кровли',
        airflowM3h: {
          value: 8500,
          unit: 'м³/ч',
          source: { kind: 'file', label: 'ТЦ Кристалл JSON' },
        },
        pressurePa: {
          value: 420,
          unit: 'Па',
          source: { kind: 'file', label: 'ТЦ Кристалл JSON' },
        },
      },
      {
        tag: 'В1',
        kind: 'exhaust',
        rooms: ['201'],
        place: 'Венткамера кровли',
        airflowM3h: {
          value: 8100,
          unit: 'м³/ч',
          source: { kind: 'file', label: 'ТЦ Кристалл JSON' },
        },
        pressurePa: {
          value: 340,
          unit: 'Па',
          source: { kind: 'file', label: 'ТЦ Кристалл JSON' },
        },
      },
    ],
  },
  null,
  2,
);
