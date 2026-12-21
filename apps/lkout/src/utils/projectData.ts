import type {
  BuildingType,
  FieldSource,
  FieldValue,
  HvacProject,
  HvacSystem,
  HvacSystemKind,
  ProjectSettings,
  Room,
  SavedCalculation,
} from '../types/hvac';
import {
  calculateBarometricPressureKPa,
  findSp131City,
  getDefaultIndoorPresets,
  getRegionalVezaManager,
  SP131_CITIES,
} from '../data/sp131Climate';

export interface ProjectRuleDefinition {
  key: string;
  label: string;
  defaultValue: number;
  unit: string;
}

export const DEFAULT_PROJECT_RULES: ProjectRuleDefinition[] = [
  { key: 'v_main', label: 'Макс. скорость в магистрали', defaultValue: 6.5, unit: 'м/с' },
  { key: 'v_branch', label: 'Макс. скорость в ответвлениях', defaultValue: 4.0, unit: 'м/с' },
  { key: 'v_grille', label: 'Макс. скорость у решёток', defaultValue: 2.0, unit: 'м/с' },
  { key: 'imbalance_max', label: 'Допустимая невязка ветвей', defaultValue: 10, unit: '%' },
  { key: 'reserve_pressure', label: 'Запас по напору вентилятора', defaultValue: 10, unit: '%' },
  { key: 'reserve_power', label: 'Запас по тепловой / холод. мощности', defaultValue: 10, unit: '%' },
  { key: 'reserve_flow', label: 'Запас по расходу воздуха', defaultValue: 5, unit: '%' },
  { key: 'v_water', label: 'Макс. скорость теплоносителя', defaultValue: 1.2, unit: 'м/с' },
  { key: 'noise_limit', label: 'Базовый предел шума в помещениях', defaultValue: 40, unit: 'дБА' },
];

export const SYSTEM_KIND_LABELS: Record<HvacSystemKind, string> = {
  supply: 'Приточная',
  exhaust: 'Вытяжная',
  supplyExhaust: 'Приточно-вытяжная (ПВ)',
  smoke: 'Дымоудаление (ДУ)',
  pressurization: 'Подпор воздуха (ПД)',
  local: 'Местная / завеса',
};

/**
 * Builds complete ProjectSettings for a project based on SP 131 city data and building type.
 */
export function buildDefaultProjectSettings(input: {
  city: string;
  buildingType?: BuildingType;
  color?: string;
  deadline?: string;
  code?: string;
  stage?: HvacProject['stage'];
  actorName?: string;
  atIso?: string;
  winterOverrideC?: number;
}): ProjectSettings {
  const cityRec = findSp131City(input.city);
  const actor = input.actorName || 'Проектировщик';
  const at = input.atIso || '2026-11-20T09:00:00.000Z';
  const altitudeM = cityRec ? cityRec.altitudeM : 0;
  const pressureKPa = calculateBarometricPressureKPa(altitudeM);
  // Сроки считаем от срока выдачи; без него — 30 дней от сегодня. Согласование габаритов — за 15 дней до выдачи.
  const issueMs = Date.parse(input.deadline ?? '');
  const issueBase = Number.isNaN(issueMs) ? Date.now() + 30 * 86_400_000 : issueMs;
  const issueDate = new Date(issueBase).toISOString().slice(0, 10);
  const gaugeDate = new Date(Math.max(Date.now(), issueBase - 15 * 86_400_000)).toISOString().slice(0, 10);
  const manualFields: string[] = [];

  const hasWinterOverride =
    typeof input.winterOverrideC === 'number' && Number.isFinite(input.winterOverrideC);
  let winterC = cityRec ? cityRec.winterC : 0;
  if (hasWinterOverride && (!cityRec || input.winterOverrideC !== cityRec.winterC)) {
    winterC = input.winterOverrideC!;
    manualFields.push('winterC');
  }
  const climateSource: 'СП 131' | 'вручную' | 'не задан' = cityRec
    ? manualFields.length > 0
      ? 'вручную'
      : 'СП 131'
    : manualFields.length > 0
      ? 'вручную'
      : 'не задан';

  return {
    climate: {
      winterC,
      summerA: cityRec ? { ...cityRec.summerA } : { t: 0, i: 0 },
      summerB: cityRec ? { ...cityRec.summerB } : { t: 0, i: 0 },
      humidityPct: cityRec?.humidityPct,
      windSpeedMs: cityRec?.windSpeedMs,
      pressureKPa,
      altitudeM,
      source: climateSource,
      manualFields,
    },
    indoor: getDefaultIndoorPresets(input.buildingType ?? 'Общественное / офисы'),
    rules: DEFAULT_PROJECT_RULES.map((r) => ({
      key: r.key,
      label: r.label,
      value: r.defaultValue,
      unit: r.unit,
      setBy: actor,
      at,
    })),
    milestones: [
      {
        id: 'ms-issue',
        title:
          input.stage === 'Стадия РД'
            ? 'Выдача РД ОВиК'
            : input.stage === 'Тендер'
              ? 'Сдача тендерной спецификации'
              : 'Выдача стадии П',
        date: issueDate,
        remindDaysBefore: 5,
      },
      {
        id: 'ms-expertise',
        title: 'Согласование габаритов венткамер',
        date: gaugeDate,
        remindDaysBefore: 3,
      },
    ],
    documents: {
      docCode: input.code || '2026-ОВ',
      stampTitle: 'Раздел ОВиК · Отопление, вентиляция и кондиционирование',
      exportFormats: ['PDF', 'XLSX', 'DWG'],
      bimProfile: 'Revit 2024 + IFC 4 (ВЕЗА)',
    },
    vezaContact: {
      managerName: getRegionalVezaManager(input.city),
      engineers: [
        { section: 'ОВиК', name: 'Инженер ВЕЗА' },
        { section: 'ДУ', name: 'Инженер ВЕЗА' },
        { section: 'КИПиА', name: 'Инженер ВЕЗА' },
      ],
      slaHours: 4,
      crm1cDealId: `1С-СД-${(input.code || '2026').replace(/[^0-9]/g, '').slice(-4) || '0418'}`,
    },
    notifications: {
      cabinet: true,
      email: true,
      telegram: false,
      mode: 'instant',
    },
    color: input.color || '#2B7A34',
  };
}

/**
 * Ensures a project always has populated settings (lazily synthesized from its city/stage if omitted).
 */
export function resolveProjectSettings(project: HvacProject): ProjectSettings {
  if (project.settings) {
    return project.settings;
  }
  return buildDefaultProjectSettings({
    city: project.city,
    buildingType: project.buildingType,
    color: project.color,
    deadline: project.deadline,
    code: project.code,
    stage: project.stage,
    winterOverrideC: project.winterDesignTempC,
  });
}

export type CalcImpactGroup =
  | 'climate'
  | 'indoor'
  | 'rules'
  | 'rooms'
  | 'systems';

/**
 * Determines which saved calculations in a project will be marked stale
 * when a given group of project settings/data changes (§1.2).
 */
export function detectAffectedCalculations(
  projectCalculations: SavedCalculation[],
  impactGroup: CalcImpactGroup,
): SavedCalculation[] {
  if (projectCalculations.length === 0) return [];

  switch (impactGroup) {
    case 'climate':
      // Climate impacts thermal (heater) and room/ventilation calculations most; duct sizing if density changes
      return projectCalculations.filter(
        (c) => c.kind === 'heater' || c.kind === 'room' || c.kind === 'duct',
      );
    case 'indoor':
      return projectCalculations.filter((c) => c.kind === 'room' || c.kind === 'heater');
    case 'rules':
      return projectCalculations.filter((c) => c.kind === 'duct' || c.kind === 'heater');
    case 'rooms':
      return projectCalculations.filter((c) => c.kind === 'room' || c.kind === 'duct');
    case 'systems':
      return projectCalculations;
    default:
      return [];
  }
}

/**
 * "One parameter — one truth" (§2.1):
 * When editing a FieldValue manually:
 * - If the value originated from a calculation (source.kind === 'calc') and the new value differs,
 *   marks manualOverride = true and stores `divergedFrom` so the UI displays
 *   «изменено вручную · расходится с <Источник> (<было>)» with «Вернуть» / «Оставить».
 * - If it was already diverged and user types back the original calc value, automatically clears divergence.
 */
export function applyManualOverrideToFieldValue(
  current: FieldValue | undefined,
  nextValue: number,
  unit: string,
): FieldValue {
  if (!current) {
    return {
      value: nextValue,
      unit,
      source: { kind: 'manual', label: 'вручную' },
      manualOverride: false,
    };
  }

  // Case 1: already diverged from a calculation
  if (current.divergedFrom) {
    if (nextValue === current.divergedFrom.value) {
      return {
        value: current.divergedFrom.value,
        unit: current.unit || unit,
        source: { ...current.divergedFrom.source },
        manualOverride: false,
      };
    }
    return {
      ...current,
      value: nextValue,
      manualOverride: true,
    };
  }

  // Case 2: value currently comes straight from a calculation
  if (current.source.kind === 'calc' && nextValue !== current.value) {
    return {
      value: nextValue,
      unit: current.unit || unit,
      source: { kind: 'manual', label: 'изменено вручную' },
      manualOverride: true,
      divergedFrom: {
        value: current.value,
        source: { ...current.source },
      },
    };
  }

  // Case 3: estimate / file / manual
  return {
    value: nextValue,
    unit: current.unit || unit,
    source:
      nextValue === current.value
        ? current.source
        : { kind: 'manual', label: 'вручную' },
    manualOverride: false,
  };
}

/** Reverts a manually overridden system parameter back to its linked calculation value (§2.1 «Вернуть»). */
export function revertFieldOverride(field: FieldValue): FieldValue {
  if (!field.divergedFrom) return field;
  return {
    value: field.divergedFrom.value,
    unit: field.unit,
    source: { ...field.divergedFrom.source },
    manualOverride: false,
  };
}

/** Confirms keeping the manual override and clears the divergence warning (§2.1 «Оставить»). */
export function acceptManualOverride(field: FieldValue): FieldValue {
  return {
    value: field.value,
    unit: field.unit,
    source: { kind: 'manual', label: 'вручную (подтверждено)' },
    manualOverride: false,
  };
}

/**
 * Parses Russian/European numeric strings with spaces, commas, or shorthand units ("4,5 тыс" -> 4500).
 */
export function parseFlexibleNumber(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  let cleaned = raw.trim().toLowerCase();
  if (!cleaned || cleaned === '—' || cleaned === '–' || cleaned === '-' || cleaned === '−') return undefined;
  cleaned = cleaned.replace(/[−–—]/g, '-');

  let multiplier = 1;
  if (/тыс/.test(cleaned)) {
    multiplier = 1000;
    cleaned = cleaned.replace(/тыс\.?/g, '');
  }
  // Remove units like м3/ч, Па, кВт, м2, м, чел
  cleaned = cleaned
    .replace(/м[²³23](\/ч)?/g, '')
    .replace(/(квт|вт|па|г\/ч|чел\.?)/g, '')
    .replace(/\s+/g, '');

  const lastComma = cleaned.lastIndexOf(',');
  const lastDot = cleaned.lastIndexOf('.');
  if (lastComma >= 0 && lastDot >= 0) {
    const decimalSep = lastComma > lastDot ? ',' : '.';
    const groupSep = decimalSep === ',' ? '.' : ',';
    cleaned = cleaned.split(groupSep).join('').replace(decimalSep, '.');
  } else if ((cleaned.match(/\./g) ?? []).length > 1) {
    cleaned = cleaned.replace(/\./g, '');
  } else if ((cleaned.match(/,/g) ?? []).length > 1) {
    cleaned = cleaned.replace(/,/g, '');
  } else {
    cleaned = cleaned.replace(',', '.');
  }

  const match = cleaned.match(/[+-]?\d+(?:\.\d+)?(?:e[+-]?\d+)?/);
  if (!match) return undefined;
  const num = Number(match[0]) * multiplier;
  if (!Number.isFinite(num)) return undefined;
  return Math.abs(num) >= 1 || num === 0
    ? Math.round(num * 100) / 100
    : Number(num.toPrecision(6));
}

function detectDelimitedSeparator(text: string): string {
  let inQuotes = false;
  let seenTabs = 0;
  let seenSemicolons = 0;
  let records = 0;
  for (let i = 0; i < text.length && records < 5; i += 1) {
    const ch = text[i];
    if (ch === '"') {
      if (inQuotes && text[i + 1] === '"') {
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (!inQuotes) {
      if (ch === '\t') seenTabs += 1;
      else if (ch === ';') seenSemicolons += 1;
      else if (ch === '\n') records += 1;
    }
  }
  if (seenTabs > 0) return '\t';
  if (seenSemicolons > 0) return ';';
  return ',';
}

function parseDelimitedRows(rawText: string): string[][] {
  const text = rawText.replace(/^\uFEFF/, '');
  if (!text.trim()) return [];

  const delimiter = detectDelimitedSeparator(text);
  const rows: string[][] = [];
  let cells: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '"') {
      if (inQuotes && text[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      cells.push(current.trim());
      current = '';
    } else if ((ch === '\r' || ch === '\n') && !inQuotes) {
      if (ch === '\r' && text[i + 1] === '\n') {
        i += 1;
      }
      cells.push(current.trim());
      current = '';
      if (cells.some((c) => c !== '')) {
        rows.push(cells);
      }
      cells = [];
    } else {
      current += ch;
    }
  }

  cells.push(current.trim());
  if (cells.some((c) => c !== '')) {
    rows.push(cells);
  }
  return rows;
}

function looksLikeHeaderRow(cells: string[]): boolean {
  const joined = cells.join(' ').toLowerCase();
  return (
    /(^|\s)(№|номер|помещение|название|обозначение|система|площадь|расход)/.test(joined) &&
    cells.every((c) => parseFlexibleNumber(c) === undefined || /м2|м3|квт|па/i.test(c))
  );
}

/**
 * Parses tab-separated (Excel clipboard) or semicolon-separated rows into Room drafts.
 * Expected column order: № | Название | Тип | Этаж | Площадь м² | Высота м | Люди | Системы
 */
export function parseExcelRooms(
  rawText: string,
  projectId: string,
  sourceLabel = 'вставка Excel',
): { rooms: Room[]; skippedLines: number } {
  const parsedRows = parseDelimitedRows(rawText);

  const rooms: Room[] = [];
  let skippedLines = 0;

  parsedRows.forEach((cells, idx) => {
    if (idx === 0 && looksLikeHeaderRow(cells)) {
      return;
    }
    if (cells.length < 2) {
      skippedLines += 1;
      return;
    }

    const no = cells[0] || String(100 + rooms.length + 1);
    const name = cells[1] || `Помещение ${no}`;
    const type = cells[2] || 'Офис';
    const floor = cells[3] || '1';
    const areaM2 = parseFlexibleNumber(cells[4]) ?? 25;
    const heightM = parseFlexibleNumber(cells[5]) ?? 3.0;
    const people = parseFlexibleNumber(cells[6]);
    const systemsRaw = cells[7] || '';
    const systems = systemsRaw
      .split(/[,;/\s]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const heatGain = parseFlexibleNumber(cells[8]);

    const fileSource: FieldSource = { kind: 'file', label: sourceLabel };

    rooms.push({
      id: `room-imp-${Date.now()}-${idx}`,
      projectId,
      no,
      name,
      type,
      floor,
      areaM2,
      heightM,
      people: people !== undefined ? Math.round(people) : undefined,
      heatGainW:
        heatGain !== undefined
          ? { value: heatGain, unit: 'Вт', source: fileSource }
          : undefined,
      systems: systems.length > 0 ? systems : ['П1'],
    });
  });

  return { rooms, skippedLines };
}

export function inferSystemKind(tagOrType: string): HvacSystemKind {
  const s = tagOrType.trim().toLowerCase();
  if (/пв|приточно-вытяж|рекуп/.test(s)) return 'supplyExhaust';
  if (/ду|дым/.test(s)) return 'smoke';
  if (/пд|подпор/.test(s)) return 'pressurization';
  if (/вз|завес|местн/.test(s)) return 'local';
  if (/выт|^в[0-9]|^ве/.test(s)) return 'exhaust';
  return 'supply';
}

/**
 * Parses tab-separated (Excel clipboard) or semicolon-separated rows into HvacSystem drafts.
 * Expected column order: Обозначение | Тип | Помещения | Место установки | L (м³/ч) | Pсв (Па) | Qнагр (кВт) | Qохл (кВт)
 */
export function parseExcelSystems(
  rawText: string,
  projectId: string,
  sourceLabel = 'вставка Excel',
): { systems: HvacSystem[]; skippedLines: number } {
  const parsedRows = parseDelimitedRows(rawText);

  const systems: HvacSystem[] = [];
  let skippedLines = 0;

  parsedRows.forEach((cells, idx) => {
    if (idx === 0 && looksLikeHeaderRow(cells)) {
      return;
    }
    const tag = cells[0]?.trim();
    if (!tag) {
      skippedLines += 1;
      return;
    }

    const kind = inferSystemKind(cells[1] || tag);
    const rooms = (cells[2] || '')
      .split(/[,;]+/)
      .map((r) => r.trim())
      .filter(Boolean);
    const place = cells[3]?.trim() || undefined;
    const airflow = parseFlexibleNumber(cells[4]);
    const pressure = parseFlexibleNumber(cells[5]);
    const heatKw = parseFlexibleNumber(cells[6]);
    const coolKw = parseFlexibleNumber(cells[7]);

    const src: FieldSource = { kind: 'file', label: sourceLabel };

    systems.push({
      id: `sys-imp-${Date.now()}-${idx}`,
      projectId,
      tag,
      kind,
      rooms,
      place,
      airflowM3h:
        airflow !== undefined ? { value: airflow, unit: 'м³/ч', source: src } : undefined,
      pressurePa:
        pressure !== undefined ? { value: pressure, unit: 'Па', source: src } : undefined,
      heatKw: heatKw !== undefined ? { value: heatKw, unit: 'кВт', source: src } : undefined,
      coolKw: coolKw !== undefined ? { value: coolKw, unit: 'кВт', source: src } : undefined,
    });
  });

  return { systems, skippedLines };
}

export const SAMPLE_EXCEL_ROOMS_TSV = `№\tНазвание\tТип\tЭтаж\tПлощадь м²\tВысота м\tЛюди\tСистемы
301\tОфис отдела разработки\tОфис\t3\t140\t3,3\t24\tП1, В1
302\tМалая переговорная\tПереговорная\t3\t28\t3,3\t10\tП1, В1
303\tСанузел мужской и женский\tСанузел\t3\t18\t3,0\t0\tВ2`;

export const SAMPLE_EXCEL_SYSTEMS_TSV = `Обозначение\tТип\tПомещения\tМесто установки\tL, м³/ч\tPсв, Па\tQнагр, кВт\tQохл, кВт
П2\tПриточная\t301, 302\tВенткамера 3 эт.\t4,5 тыс\t320\t54\t28
В2\tВытяжная\t303\tКровля (стакан СТАМ)\t1 200\t240\t\t
ПВ1\tПриточно-вытяжная\t201, 202\tВенткамера кровли\t6 800\t380\t42\t34`;
