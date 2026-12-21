import type {
  Cell,
  EquipmentCategory,
  EquipmentPosition,
  FieldSource,
  HovsRow,
  HvacProject,
  HvacSystem,
  PositionState,
  RequestEquipmentItem,
  RequestFieldState,
  Room,
  SavedCalculation,
  SelectionRequest,
  SpecRow,
} from '../types/hvac';
import { formatCategoryShort } from './hvacCalculations';
import { VERIFICATION_STATUS_META } from './selectionValidation';

export const REQUEST_FIELD_STATE_META: Record<
  RequestFieldState,
  { label: string; shortLabel: string; badgeClass: string }
> = {
  specified: {
    label: 'Задано',
    shortLabel: 'Задано',
    badgeClass: 'bg-[var(--green-soft)] text-[var(--green-text)]',
  },
  estimated: {
    label: 'Оценочно',
    shortLabel: 'Оценочно',
    badgeClass: 'bg-[var(--accent-soft)] text-[var(--accent-text)]',
  },
  engineer: {
    label: 'Определит инженер ВЕЗА',
    shortLabel: 'Опр. инженер',
    badgeClass: 'bg-[var(--sky-soft)] text-[var(--sky-text)]',
  },
  later: {
    label: 'Будет позже',
    shortLabel: 'Позже',
    badgeClass: 'bg-[var(--amber-soft)] text-[var(--amber-text)]',
  },
  not_needed: {
    label: 'Не нужно',
    shortLabel: 'Не нужно',
    badgeClass: 'bg-[var(--hover)] text-[var(--text-3)]',
  },
};

export const POSITION_STATE_META: Record<
  PositionState,
  { label: string; dotClass: string; textClass: string }
> = {
  selected: {
    label: 'Готово',
    dotClass: 'bg-[var(--green)]',
    textClass: 'text-[var(--green-text)]',
  },
  preliminary: {
    label: 'Предварительно',
    dotClass: 'bg-[var(--sky)]',
    textClass: 'text-[var(--sky-text)]',
  },
  atVeza: {
    label: 'У ВЕЗА',
    dotClass: 'bg-[var(--accent)]',
    textClass: 'text-[var(--accent-text)]',
  },
  draft: {
    label: 'Черновик',
    dotClass: 'bg-[var(--text-3)]',
    textClass: 'text-[var(--text-2)]',
  },
  manual: {
    label: 'Вручную',
    dotClass: 'bg-[var(--line-2)]',
    textClass: 'text-[var(--text-2)]',
  },
  stale: {
    label: 'Требует пересчёта',
    dotClass: 'bg-[var(--amber)]',
    textClass: 'text-[var(--amber-text)]',
  },
};

/**
 * Computes human-readable "было → стало" diff between two versions of request items (Step 1.8).
 */
export function computeRequestRevisionDiff(
  prevItems: RequestEquipmentItem[],
  nextItems: RequestEquipmentItem[],
): string[] {
  const changes: string[] = [];
  const prevByKey = new Map(prevItems.map((i) => [i.id, i]));
  const nextByKey = new Map(nextItems.map((i) => [i.id, i]));

  for (const next of nextItems) {
    const prev = prevByKey.get(next.id);
    if (!prev) {
      changes.push(
        `Добавлена система ${next.systemTag} (${next.airflowM3h ? `${next.airflowM3h} м³/ч` : 'без расхода'})`,
      );
      continue;
    }
    if (prev.airflowM3h !== next.airflowM3h) {
      changes.push(
        `${next.systemTag} · расход L: ${prev.airflowM3h ?? '—'} → ${next.airflowM3h ?? '—'} м³/ч`,
      );
    }
    if (prev.pressurePa !== next.pressurePa) {
      changes.push(
        `${next.systemTag} · напор ΔP: ${prev.pressurePa ?? 'не задан'} → ${next.pressurePa ?? 'не задан'} Па`,
      );
    }
    if (prev.execution !== next.execution) {
      changes.push(
        `${next.systemTag} · исполнение: ${prev.execution ?? '—'} → ${next.execution ?? '—'}`,
      );
    }
    if (prev.heaterType !== next.heaterType) {
      changes.push(
        `${next.systemTag} · нагреватель: ${prev.heaterType ?? '—'} → ${next.heaterType ?? '—'}`,
      );
    }
    if (prev.quantity !== next.quantity) {
      changes.push(`${next.systemTag} · кол-во: ${prev.quantity} → ${next.quantity} шт.`);
    }
    if (prev.winterTempC !== next.winterTempC || prev.supplyTempC !== next.supplyTempC) {
      changes.push(
        `${next.systemTag} · температуры: ${prev.winterTempC ?? '—'}/${prev.supplyTempC ?? '—'} → ${next.winterTempC ?? '—'}/${next.supplyTempC ?? '—'} °C`,
      );
    }
  }

  for (const prev of prevItems) {
    if (!nextByKey.has(prev.id)) {
      changes.push(`Удалена позиция ${prev.systemTag}`);
    }
  }

  return changes;
}

function getParamNumber(position: EquipmentPosition, key: string): number | undefined {
  const found = position.params.find((p) => p.key === key);
  if (found && typeof found.value === 'number' && Number.isFinite(found.value)) {
    return found.value;
  }
  return undefined;
}

/**
 * Unifies equipment positions for a project from:
 * 1. Explicit EquipmentPosition registry (selection modules, manual, catalog)
 * 2. SelectionRequest items (drafts and sent requests) — without duplicating existing systemTag!
 * Per TZ-3 §1.1: "Одна позиция проходит путь черновик → у ВЕЗА → предварительно → готово, не размножаясь."
 */
function inferPositionCategory(pos: EquipmentPosition): EquipmentCategory {
  const kind = pos.kind.toLowerCase();
  const model = (pos.model ?? '').toUpperCase();
  const mod = (pos.moduleId ?? '').toLowerCase();
  if (
    mod.includes('valve') ||
    kind.includes('клап') ||
    kind.includes('кпу') ||
    model.includes('КПУ') ||
    model.includes('КПД') ||
    model.includes('КЛАРА') ||
    model.includes('ГЕК') ||
    model.includes('АВК')
  ) {
    return 'valve';
  }
  if (
    kind.includes('установ') ||
    kind.includes('кондиционер') ||
    kind.includes('пву') ||
    kind.includes('вероса') ||
    model.includes('ВЕРОСА')
  ) {
    return 'ahu';
  }
  if (
    mod === 'hemah-heater' ||
    kind.includes('нагрев') ||
    kind.includes('калориф') ||
    kind.includes('завес') ||
    kind.includes('аво')
  ) {
    return 'heater';
  }
  if (
    mod === 'osa-axial' ||
    kind.includes('вентил') ||
    kind.includes('вран') ||
    model.includes('ОСА') ||
    model.includes('ВРАН') ||
    model.includes('КРОС')
  ) {
    return 'fan';
  }
  return 'ahu';
}

export function buildUnifiedProjectPositions(
  projectId: string,
  positions: EquipmentPosition[],
  requests: SelectionRequest[],
): EquipmentPosition[] {
  const projectPositions = positions.filter((p) => p.projectId === projectId);
  const existingIds = new Set(projectPositions.map((p) => p.id));
  const existingCompositeKeys = new Set(
    projectPositions.map(
      (p) => `${p.systemTag.trim().toLowerCase()}::${inferPositionCategory(p)}`,
    ),
  );

  const synthetic: EquipmentPosition[] = [];
  const projectRequests = requests.filter((r) => r.projectId === projectId);

  for (const req of projectRequests) {
    const reqState: PositionState =
      req.status === 'draft'
        ? 'draft'
        : req.status === 'proposal_ready'
          ? 'selected'
          : 'atVeza';

    for (const item of req.items) {
      const tagKey = item.systemTag.trim().toLowerCase();
      if (!tagKey) continue;
      const syntheticId = `pos-req-${req.id}-${item.id}`;
      const compositeKey = `${tagKey}::${item.category}`;
      if (existingIds.has(syntheticId) || existingCompositeKeys.has(compositeKey)) continue;
      existingIds.add(syntheticId);
      existingCompositeKeys.add(compositeKey);

      const src: FieldSource = {
        kind: 'manual',
        refId: req.id,
        revision: req.revision ?? 1,
        label: `Заявка ${req.code}`,
      };

      const params = [
        ...(typeof item.airflowM3h === 'number'
          ? [
              {
                key: 'airflowM3h',
                value: item.airflowM3h,
                unit: 'м³/ч',
                source: src,
                estimated: item.fieldStates?.airflowM3h === 'estimated',
              },
            ]
          : []),
        ...(typeof item.pressurePa === 'number'
          ? [
              {
                key: 'pressurePa',
                value: item.pressurePa,
                unit: 'Па',
                source: src,
                estimated: item.fieldStates?.pressurePa === 'estimated',
              },
            ]
          : []),
      ];

      synthetic.push({
        id: `pos-req-${req.id}-${item.id}`,
        projectId,
        systemTag: item.systemTag,
        kind: formatCategoryShort(item.category),
        model: item.modelHint || undefined,
        execution: item.execution && item.execution !== 'Уточняется' ? item.execution : undefined,
        params,
        qty: item.quantity || 1,
        unit: 'шт.',
        supplier: 'ВЕЗА',
        state: reqState,
        requestId: req.id,
        operatingPoint: item.airflowM3h
          ? {
              airflowM3h: item.airflowM3h,
              pressurePa: item.pressurePa,
            }
          : undefined,
        accessories: [],
        docs: [],
        updatedAt: req.updatedAt,
      });
    }
  }

  return [...projectPositions, ...synthetic].sort((a, b) =>
    a.systemTag.localeCompare(b.systemTag, 'ru', { numeric: true }),
  );
}

export interface ExtendedHovsRow extends HovsRow {
  positionId: string;
  verification?: EquipmentPosition['verification'];
  supplier: string;
  model?: string;
}

/**
 * Builds GOST 21.602-2016 HOVS rows (1 row per system; accessories do NOT appear in HOVS).
 */
export function buildHovsRows(params: {
  project: HvacProject | null | undefined;
  positions: EquipmentPosition[];
  systems: HvacSystem[];
  rooms: Room[];
  calculations: SavedCalculation[];
}): ExtendedHovsRow[] {
  const { project, positions, systems, rooms, calculations } = params;
  const projectId = project?.id;
  const projSystems = systems.filter((s) => s.projectId === projectId);
  const projRooms = rooms.filter((r) => r.projectId === projectId);
  const projCalcs = calculations.filter(
    (c) => c.projectId === projectId && c.state !== 'archived',
  );

  return positions.map((pos) => {
    const sys = projSystems.find(
      (s) => s.tag.trim().toLowerCase() === pos.systemTag.trim().toLowerCase(),
    );
    const linkedRooms = projRooms.filter((r) =>
      r.systems.some((st) => st.trim().toLowerCase() === pos.systemTag.trim().toLowerCase()),
    );
    const roomLabel =
      linkedRooms.length > 0
        ? linkedRooms.map((r) => `${r.no} ${r.name}`).join(', ')
        : sys?.rooms && sys.rooms.length > 0
          ? sys.rooms.join(', ')
          : 'Обслуживаемые помещения уточняются';

    const isCoolingCalc = (c: SavedCalculation): boolean => {
      if (c.program !== 'heatCool') return false;
      const modeVal = c.inputs?.find((inp) => inp.key === 'mode')?.value;
      if (typeof modeVal === 'string') return modeVal === 'cooling';
      return c.details?.['Режим'] === 'Охлаждение';
    };

    const heaterCalc = projCalcs.find(
      (c) =>
        (c.program === 'heatCool' || c.program === 'id' || c.kind === 'heater') &&
        !isCoolingCalc(c) &&
        c.systemTag?.toLowerCase() === pos.systemTag.toLowerCase(),
    );

    const coolerCalc = projCalcs.find(
      (c) =>
        isCoolingCalc(c) &&
        c.systemTag?.toLowerCase() === pos.systemTag.toLowerCase(),
    );

    const posSource: FieldSource = {
      kind: pos.moduleName ? 'catalog' : 'manual',
      refId: pos.id,
      revision: pos.requirementRevision,
      label: pos.moduleName
        ? `${pos.moduleName} · треб. ред. ${pos.requirementRevision ?? 1}`
        : pos.requestId
          ? 'Заявка ВЕЗА'
          : 'Введено вручную',
    };

    const airflow =
      pos.operatingPoint?.airflowM3h ??
      getParamNumber(pos, 'airflowM3h') ??
      sys?.airflowM3h?.value;
    const airflowSrc: FieldSource =
      pos.params.find((p) => p.key === 'airflowM3h')?.source ??
      sys?.airflowM3h?.source ??
      posSource;

    const pressure =
      pos.operatingPoint?.pressurePa ??
      getParamNumber(pos, 'pressurePa') ??
      sys?.pressurePa?.value;
    const pressureSrc: FieldSource =
      pos.params.find((p) => p.key === 'pressurePa')?.source ??
      sys?.pressurePa?.source ??
      posSource;

    const heatKw =
      pos.operatingPoint?.heatKw ??
      getParamNumber(pos, 'heatKw') ??
      sys?.heatKw?.value ??
      heaterCalc?.thermalPowerKw;

    const coolKw =
      pos.operatingPoint?.coolKw ??
      getParamNumber(pos, 'coolKw') ??
      sys?.coolKw?.value ??
      coolerCalc?.thermalPowerKw;

    const motorPower = pos.operatingPoint?.motorPowerKw;
    const winterT = project?.settings?.climate.winterC ?? project?.winterDesignTempC ?? -24;

    const verStatus = pos.verificationRecord?.status ?? pos.verification;
    const noteParts: string[] = [];
    if (pos.state === 'preliminary') noteParts.push('предварительно, уточняется');
    if (pos.state === 'draft') noteParts.push('черновик заявки');
    if (pos.state === 'atVeza') noteParts.push('ждёт подбора ВЕЗА');
    if (pos.state === 'stale') noteParts.push('требует пересчёта');
    if (verStatus) noteParts.push(VERIFICATION_STATUS_META[verStatus].shortLabel);

    const makeCell = (value: string | number, source: FieldSource, unit?: string): Cell => ({
      value,
      unit,
      source,
    });

    const kindLower = pos.kind.toLowerCase();
    const modelUpper = (pos.model ?? '').toUpperCase();
    const category = inferPositionCategory(pos);
    const isAhu =
      category === 'ahu' ||
      kindLower.includes('установ') ||
      kindLower.includes('кондиционер') ||
      kindLower.includes('пву') ||
      kindLower.includes('вероса') ||
      modelUpper.includes('ВЕРОСА');
    const isValve = category === 'valve';
    const isHeaterOnly = category === 'heater';
    const hasFanSection = isAhu || category === 'fan';

    const fanRpm = getParamNumber(pos, 'rpm') ?? getParamNumber(pos, 'fanRpm');
    const motorRpm = getParamNumber(pos, 'motorRpm') ?? fanRpm;

    const getCalcInputNum = (
      key: string,
      calc: SavedCalculation | undefined = heaterCalc,
    ): number | undefined => {
      const f = calc?.inputs?.find((inp) => inp.key === key);
      if (f && typeof f.value === 'number' && Number.isFinite(f.value)) return f.value;
      return undefined;
    };
    const isElectricHeater =
      kindLower.includes('электр') ||
      modelUpper.includes('ЭК') ||
      Object.values(heaterCalc?.details ?? {}).some((v) => /электр/i.test(v));
    const heaterTFrom =
      getCalcInputNum('outdoorTempC') ??
      getCalcInputNum('tIn') ??
      getCalcInputNum('winterOutdoorT') ??
      getParamNumber(pos, 'winterTempC') ??
      winterT;
    const heaterTTo =
      getCalcInputNum('supplyTempC') ??
      getCalcInputNum('tOut') ??
      getCalcInputNum('winterSupplyT') ??
      getParamNumber(pos, 'supplyTempC') ??
      18;
    const waterSup =
      getCalcInputNum('waterSupplyC') ??
      getCalcInputNum('waterSupplyT') ??
      getCalcInputNum('wSup');
    const waterRet =
      getCalcInputNum('waterReturnC') ??
      getCalcInputNum('waterReturnT') ??
      getCalcInputNum('wRet');
    const heaterMediumLabel = isElectricHeater
      ? 'Электро'
      : waterSup !== undefined && waterRet !== undefined
        ? `Вода ${waterSup}/${waterRet} °C`
        : heaterCalc?.details?.['Теплоноситель'] || heaterCalc?.details?.coolant || undefined;
    const coolerSrc: FieldSource = coolerCalc
      ? { kind: 'calc', refId: coolerCalc.id, label: coolerCalc.title }
      : posSource;
    const coolerTFrom =
      getCalcInputNum('outdoorTempC', coolerCalc) ??
      project?.settings?.climate.summerB.t ??
      28;
    const coolerTTo = getCalcInputNum('supplyTempC', coolerCalc) ?? 14;
    const heaterSrc: FieldSource = heaterCalc
      ? { kind: 'calc', refId: heaterCalc.id, label: heaterCalc.title }
      : posSource;

    return {
      positionId: pos.id,
      systemTag: pos.systemTag,
      count: pos.qty || 1,
      rooms: roomLabel,
      model: pos.model,
      supplier: pos.supplier,
      verification: verStatus,
      unit: pos.model ? makeCell(pos.model, posSource) : undefined,
      fan: {
        type:
          hasFanSection && pos.model
            ? makeCell(isAhu ? 'EC / радиальный в составе ЦК' : pos.model, posSource)
            : undefined,
        execution: pos.execution ? makeCell(pos.execution, posSource) : undefined,
        L: airflow ? makeCell(airflow, airflowSrc, 'м³/ч') : undefined,
        P: pressure ? makeCell(pressure, pressureSrc, 'Па') : undefined,
        n: hasFanSection && fanRpm ? makeCell(fanRpm, posSource, 'об/мин') : undefined,
      },
      motor: {
        type: hasFanSection && pos.model ? makeCell('Асинхр. / EC', posSource) : undefined,
        N: (hasFanSection || isHeaterOnly) && motorPower ? makeCell(motorPower, posSource) : undefined,
        n: hasFanSection && motorRpm ? makeCell(motorRpm, posSource, 'об/мин') : undefined,
      },
      heater:
        !isValve && heatKw && heatKw > 0
          ? {
              type: makeCell(isElectricHeater ? 'Электрический' : 'Водяной ВНВ', heaterSrc),
              qty: makeCell(1, posSource, 'шт.'),
              tFrom: makeCell(
                heaterTFrom,
                heaterCalc ? heaterSrc : { kind: 'project', label: 'Климат СП 131' },
                '°C',
              ),
              tTo: makeCell(heaterTTo, heaterSrc, '°C'),
              Qw: makeCell(Math.round(heatKw * 1000), heaterSrc, 'Вт'),
              dP: !isElectricHeater && isAhu ? makeCell(65, posSource, 'Па') : undefined,
              medium: heaterMediumLabel ? makeCell(heaterMediumLabel, heaterSrc) : undefined,
            }
          : undefined,
      cooler:
        !isValve && !isHeaterOnly && coolKw && coolKw > 0
          ? {
              type: makeCell('Водяной ВОВ', coolerSrc),
              qty: makeCell(1, posSource, 'шт.'),
              tFrom: makeCell(
                coolerTFrom,
                coolerCalc ? coolerSrc : { kind: 'project', label: 'Климат СП 131' },
                '°C',
              ),
              tTo: makeCell(coolerTTo, coolerSrc, '°C'),
              Qw: makeCell(Math.round(coolKw * 1000), coolerSrc, 'Вт'),
              dP: makeCell(90, posSource, 'Па'),
            }
          : undefined,
      filter: isAhu
        ? {
            type: makeCell('Кассетный G4 / F7', posSource),
            qty: makeCell(1, posSource, 'компл.'),
            dP: makeCell(120, posSource, 'Па'),
          }
        : undefined,
      note: noteParts.join(' · ') || '—',
      state: pos.state,
    };
  });
}

export interface ExtendedSpecRow extends SpecRow {
  isAccessory: boolean;
  parentPos?: string;
  state: PositionState;
  verification?: EquipmentPosition['verification'];
}

/**
 * Builds GOST 21.110-2013 Form 1 Specification rows.
 * Each EquipmentPosition becomes Поз. N, and each checked accessory (`needed: true`)
 * immediately follows as Поз. N.1, N.2 with note "к поз. N".
 */
export function buildSpecificationRows(
  positions: EquipmentPosition[],
  options?: { groupBy?: 'system' | 'section' },
): ExtendedSpecRow[] {
  const groupBy = options?.groupBy ?? 'system';
  const rows: ExtendedSpecRow[] = [];
  let posCounter = 0;

  for (const pos of positions) {
    posCounter += 1;
    const posNum = pos.specPos || String(posCounter);
    const airflow = pos.operatingPoint?.airflowM3h ?? getParamNumber(pos, 'airflowM3h');
    const pressure = pos.operatingPoint?.pressurePa ?? getParamNumber(pos, 'pressurePa');
    const heatKw = pos.operatingPoint?.heatKw ?? getParamNumber(pos, 'heatKw');
    const motor = pos.operatingPoint?.motorPowerKw;

    const techParts: string[] = [];
    if (airflow) techParts.push(`L = ${airflow.toLocaleString('ru-RU')} м³/ч`);
    if (pressure) techParts.push(`P = ${pressure} Па`);
    if (heatKw) techParts.push(`Q = ${heatKw} кВт`);
    if (motor) techParts.push(`N = ${motor}`);
    if (pos.execution) techParts.push(`исполнение: ${pos.execution}`);

    const name = `${pos.kind}${techParts.length > 0 ? `, ${techParts.join(', ')}` : ''}`;
    const verStatus = pos.verificationRecord?.status ?? pos.verification;
    const noteParts: string[] = [];
    if (pos.state === 'preliminary') noteParts.push('предварительно');
    if (pos.state === 'draft') noteParts.push('черновик');
    if (pos.state === 'atVeza') noteParts.push('на подборе ВЕЗА');
    if (pos.state === 'stale') noteParts.push('требует пересчёта');
    if (verStatus) noteParts.push(VERIFICATION_STATUS_META[verStatus].shortLabel);

    const groupLabel =
      groupBy === 'system' ? `Система ${pos.systemTag}` : 'Оборудование ОВиК';

    const specKindLower = pos.kind.toLowerCase();
    const specModelUpper = (pos.model ?? '').toUpperCase();
    const estimatedMass =
      pos.massKg ??
      (specKindLower.includes('установ') ||
      specKindLower.includes('кондиционер') ||
      specKindLower.includes('пву') ||
      specKindLower.includes('вероса') ||
      specModelUpper.includes('ВЕРОСА')
        ? 420
        : specKindLower.includes('вентил') || specModelUpper.includes('КРОС')
          ? 86
          : 24);

    rows.push({
      pos: posNum,
      name,
      typeMark: pos.model || 'По опросному листу',
      code: pos.series ? `VZ-${pos.series}` : undefined,
      supplier: pos.supplier,
      unit: pos.unit || 'шт.',
      qty: pos.qty || 1,
      massKg: estimatedMass,
      note: noteParts.join(' · ') || '—',
      positionId: pos.id,
      group: groupLabel,
      isAccessory: false,
      state: pos.state,
      verification: verStatus,
    });

    // Checked accessories follow directly under parent position with "к поз. N"
    const activeAccessories = pos.accessories.filter((a) => a.needed);
    activeAccessories.forEach((acc, accIdx) => {
      const accPos = `${posNum}.${accIdx + 1}`;
      const accNoteParts = [`к поз. ${posNum}`];
      if (acc.origin === 'manual') accNoteParts.push('добавлено вручную');
      if (acc.checkAfterModelChange) accNoteParts.push('проверить: модель изменилась');

      rows.push({
        pos: accPos,
        name: acc.name,
        typeMark: acc.model || 'По подбору ВЕЗА',
        supplier: acc.supplier || pos.supplier,
        unit: acc.unit || 'шт.',
        qty: (acc.qty || 1) * (pos.qty || 1),
        massKg: acc.massKg ?? 12,
        note: accNoteParts.join(' · '),
        positionId: pos.id,
        accessoryId: acc.id,
        group: groupBy === 'system' ? `Система ${pos.systemTag}` : 'Комплектующие и изделия',
        isAccessory: true,
        parentPos: posNum,
        state: pos.state,
        verification: verStatus,
      });
    });
  }

  return rows;
}

function escHtml(value: string | number | undefined | null): string {
  if (value === undefined || value === null) return '—';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Generates Excel-compatible Spreadsheet HTML (.xls) for GOST 21.602-2016 HOVS.
 */
export function generateHovsExcelHtml(project: HvacProject | null, rows: ExtendedHovsRow[]): string {
  const title = project ? `${project.code || ''} ${project.name}`.trim() : 'Проект ОВиК';
  const bodyRows = rows
    .map(
      (r) => `<tr>
        <td>${escHtml(r.systemTag)}</td>
        <td>${escHtml(r.count)}</td>
        <td>${escHtml(r.rooms)}</td>
        <td>${escHtml(r.unit?.value ?? '—')}</td>
        <td>${escHtml(r.fan.type?.value ?? '—')}</td>
        <td>${escHtml(r.fan.execution?.value ?? '—')}</td>
        <td>${escHtml(r.fan.L?.value ?? '—')}</td>
        <td>${escHtml(r.fan.P?.value ?? '—')}</td>
        <td>${escHtml(r.motor.N?.value ?? '—')}</td>
        <td>${escHtml(r.heater ? `${r.heater.tFrom?.value ?? '—'}…${r.heater.tTo?.value ?? '—'} °C / ${r.heater.Qw?.value ?? '—'} Вт` : '—')}</td>
        <td>${escHtml(r.cooler ? `${r.cooler.tFrom?.value ?? '—'}…${r.cooler.tTo?.value ?? '—'} °C / ${r.cooler.Qw?.value ?? '—'} Вт` : '—')}</td>
        <td>${escHtml(r.filter?.type?.value ?? '—')}</td>
        <td>${escHtml(r.note)}</td>
      </tr>`,
    )
    .join('\n');

  return `<!DOCTYPE html>
<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel">
<head><meta charset="utf-8" /><title>ХОВС — ${escHtml(title)}</title>
<style>
  body { font-family: Arial, sans-serif; font-size: 11px; color: #111; }
  h1 { font-size: 14px; margin-bottom: 6px; }
  table { border-collapse: collapse; width: 100%; }
  th, td { border: 1px solid #333; padding: 4px 6px; text-align: left; vertical-align: top; }
  th { background: #eef3ef; font-weight: bold; }
</style></head>
<body>
  <h1>Характеристика отопительно-вентиляционных систем (ГОСТ 21.602-2016) — ${escHtml(title)}</h1>
  <table>
    <thead>
      <tr>
        <th rowspan="2">Обозн. системы</th>
        <th rowspan="2">Кол-во</th>
        <th rowspan="2">Обслуживаемые помещения</th>
        <th rowspan="2">Тип (марка) установки</th>
        <th colspan="4">Вентилятор</th>
        <th rowspan="2">Двигатель N, кВт</th>
        <th rowspan="2">Воздухонагреватель</th>
        <th rowspan="2">Воздухоохладитель</th>
        <th rowspan="2">Фильтр</th>
        <th rowspan="2">Примечание</th>
      </tr>
      <tr>
        <th>Тип</th>
        <th>Исполнение</th>
        <th>L, м³/ч</th>
        <th>P, Па</th>
      </tr>
    </thead>
    <tbody>${bodyRows}</tbody>
  </table>
</body></html>`;
}

/**
 * Generates Excel-compatible Spreadsheet HTML (.xls) for GOST 21.110-2013 Form 1 Specification.
 */
export function generateSpecExcelHtml(project: HvacProject | null, rows: ExtendedSpecRow[]): string {
  const title = project ? `${project.code || ''} ${project.name}`.trim() : 'Проект ОВиК';
  const bodyRows = rows
    .map(
      (r) => `<tr>
        <td>${escHtml(r.pos)}</td>
        <td>${escHtml(r.name)}</td>
        <td>${escHtml(r.typeMark)}</td>
        <td>${escHtml(r.code ?? '—')}</td>
        <td>${escHtml(r.supplier)}</td>
        <td>${escHtml(r.unit)}</td>
        <td>${escHtml(r.qty)}</td>
        <td>${escHtml(r.massKg ?? '—')}</td>
        <td>${escHtml(r.note)}</td>
      </tr>`,
    )
    .join('\n');

  return `<!DOCTYPE html>
<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel">
<head><meta charset="utf-8" /><title>Спецификация — ${escHtml(title)}</title>
<style>
  body { font-family: Arial, sans-serif; font-size: 11px; color: #111; }
  h1 { font-size: 14px; margin-bottom: 6px; }
  table { border-collapse: collapse; width: 100%; }
  th, td { border: 1px solid #333; padding: 4px 6px; text-align: left; vertical-align: top; }
  th { background: #eef3ef; font-weight: bold; }
</style></head>
<body>
  <h1>Спецификация оборудования, изделий и материалов (ГОСТ 21.110-2013, форма 1) — ${escHtml(title)}</h1>
  <table>
    <thead>
      <tr>
        <th>Поз.</th>
        <th>Наименование и техническая характеристика</th>
        <th>Тип, марка оборудования</th>
        <th>Код продукции</th>
        <th>Поставщик</th>
        <th>Ед. изм.</th>
        <th>Кол-во</th>
        <th>Масса ед., кг</th>
        <th>Примечание</th>
      </tr>
    </thead>
    <tbody>${bodyRows}</tbody>
  </table>
</body></html>`;
}

export function downloadTextArtifact(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Triggers clean browser PDF print dialog via hidden iframe (avoids window.open in iframe hosts).
 */
export function printHtmlAsPdf(html: string, fallbackFilename: string): void {
  try {
    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    iframe.setAttribute('aria-hidden', 'true');
    document.body.appendChild(iframe);
    const doc = iframe.contentDocument || iframe.contentWindow?.document;
    if (doc) {
      doc.open();
      doc.write(html);
      doc.close();
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
      window.setTimeout(() => {
        if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
      }, 2000);
      return;
    }
  } catch {
    // Fallback to downloadable printable HTML
  }
  downloadTextArtifact(fallbackFilename, html, 'text/html;charset=utf-8');
}
