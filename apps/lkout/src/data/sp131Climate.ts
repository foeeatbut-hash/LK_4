import type { BuildingType } from '../types/hvac';

export interface Sp131CityRecord {
  city: string;
  region: string;
  /** t_н холодной пятидневки с обеспеченностью 0,92, °C */
  winterC: number;
  /** Параметры А (тёплый период): температура °C и удельная энтальпия кДж/кг */
  summerA: { t: number; i: number };
  /** Параметры Б (тёплый период): температура °C и удельная энтальпия кДж/кг */
  summerB: { t: number; i: number };
  /** Средняя относительная влажность наиболее жаркого месяца (15:00), % */
  humidityPct: number;
  /** Максимальная из средних скоростей ветра по румбам за январь, м/с */
  windSpeedMs: number;
  /** Высота метеостанции / города над уровнем моря, м */
  altitudeM: number;
  /** Ответственный менеджер ВЕЗА по региону */
  vezaRegionManager: string;
}

/**
 * Справочные данные СП 131.13330.2020 «Строительная климатология»
 * для ключевых городов проектирования ОВиК в РФ.
 */
export const SP131_CITIES: Sp131CityRecord[] = [
  {
    city: 'Москва',
    region: 'ЦФО',
    winterC: -26,
    summerA: { t: 23.1, i: 52.0 },
    summerB: { t: 28.7, i: 57.6 },
    humidityPct: 54,
    windSpeedMs: 3.8,
    altitudeM: 156,
    vezaRegionManager: 'Региональный менеджер ВЕЗА ЦФО',
  },
  {
    city: 'Москва / МО',
    region: 'ЦФО',
    winterC: -26,
    summerA: { t: 23.1, i: 52.0 },
    summerB: { t: 28.7, i: 57.6 },
    humidityPct: 54,
    windSpeedMs: 3.8,
    altitudeM: 160,
    vezaRegionManager: 'Региональный менеджер ВЕЗА ЦФО',
  },
  {
    city: 'Санкт-Петербург',
    region: 'СЗФО',
    winterC: -24,
    summerA: { t: 21.6, i: 48.2 },
    summerB: { t: 26.5, i: 54.4 },
    humidityPct: 58,
    windSpeedMs: 4.1,
    altitudeM: 4,
    vezaRegionManager: 'Региональный менеджер ВЕЗА СЗФО',
  },
  {
    city: 'Казань',
    region: 'ПФО',
    winterC: -31,
    summerA: { t: 23.9, i: 51.4 },
    summerB: { t: 29.8, i: 57.2 },
    humidityPct: 51,
    windSpeedMs: 4.3,
    altitudeM: 116,
    vezaRegionManager: 'Региональный менеджер ВЕЗА Поволжье',
  },
  {
    city: 'Краснодар',
    region: 'ЮФО',
    winterC: -19,
    summerA: { t: 28.4, i: 59.5 },
    summerB: { t: 33.0, i: 66.2 },
    humidityPct: 48,
    windSpeedMs: 3.5,
    altitudeM: 33,
    vezaRegionManager: 'Региональный менеджер ВЕЗА Юг',
  },
  {
    city: 'Ростов-на-Дону',
    region: 'ЮФО',
    winterC: -20,
    summerA: { t: 27.6, i: 57.1 },
    summerB: { t: 32.8, i: 63.0 },
    humidityPct: 45,
    windSpeedMs: 4.9,
    altitudeM: 77,
    vezaRegionManager: 'Региональный менеджер ВЕЗА Юг',
  },
  {
    city: 'Сочи',
    region: 'ЮФО',
    winterC: -3,
    summerA: { t: 26.8, i: 66.5 },
    summerB: { t: 29.6, i: 72.1 },
    humidityPct: 68,
    windSpeedMs: 2.9,
    altitudeM: 57,
    vezaRegionManager: 'Региональный менеджер ВЕЗА Юг',
  },
  {
    city: 'Екатеринбург',
    region: 'УрФО',
    winterC: -32,
    summerA: { t: 22.8, i: 48.6 },
    summerB: { t: 28.5, i: 55.0 },
    humidityPct: 52,
    windSpeedMs: 3.9,
    altitudeM: 283,
    vezaRegionManager: 'Региональный менеджер ВЕЗА Урал',
  },
  {
    city: 'Новосибирск',
    region: 'СФО',
    winterC: -37,
    summerA: { t: 23.6, i: 50.1 },
    summerB: { t: 29.5, i: 56.3 },
    humidityPct: 51,
    windSpeedMs: 4.4,
    altitudeM: 177,
    vezaRegionManager: 'Региональный менеджер ВЕЗА Сибирь',
  },
  {
    city: 'Нижний Новгород',
    region: 'ПФО',
    winterC: -29,
    summerA: { t: 23.0, i: 50.8 },
    summerB: { t: 28.7, i: 56.6 },
    humidityPct: 54,
    windSpeedMs: 3.6,
    altitudeM: 157,
    vezaRegionManager: 'Региональный менеджер ВЕЗА Поволжье',
  },
  {
    city: 'Самара',
    region: 'ПФО',
    winterC: -29,
    summerA: { t: 25.1, i: 52.3 },
    summerB: { t: 31.1, i: 58.2 },
    humidityPct: 47,
    windSpeedMs: 4.1,
    altitudeM: 137,
    vezaRegionManager: 'Региональный менеджер ВЕЗА Поволжье',
  },
  {
    city: 'Уфа',
    region: 'ПФО',
    winterC: -33,
    summerA: { t: 24.0, i: 50.6 },
    summerB: { t: 30.2, i: 56.4 },
    humidityPct: 50,
    windSpeedMs: 3.8,
    altitudeM: 197,
    vezaRegionManager: 'Региональный менеджер ВЕЗА Поволжье',
  },
  {
    city: 'Пермь',
    region: 'ПФО',
    winterC: -35,
    summerA: { t: 22.8, i: 49.0 },
    summerB: { t: 28.7, i: 55.1 },
    humidityPct: 53,
    windSpeedMs: 3.7,
    altitudeM: 171,
    vezaRegionManager: 'Региональный менеджер ВЕЗА Урал',
  },
  {
    city: 'Челябинск',
    region: 'УрФО',
    winterC: -33,
    summerA: { t: 23.6, i: 49.5 },
    summerB: { t: 29.8, i: 55.7 },
    humidityPct: 49,
    windSpeedMs: 4.0,
    altitudeM: 228,
    vezaRegionManager: 'Региональный менеджер ВЕЗА Урал',
  },
  {
    city: 'Красноярск',
    region: 'СФО',
    winterC: -37,
    summerA: { t: 23.0, i: 49.2 },
    summerB: { t: 29.1, i: 55.4 },
    humidityPct: 51,
    windSpeedMs: 3.6,
    altitudeM: 277,
    vezaRegionManager: 'Региональный менеджер ВЕЗА Сибирь',
  },
  {
    city: 'Воронеж',
    region: 'ЦФО',
    winterC: -24,
    summerA: { t: 25.1, i: 53.1 },
    summerB: { t: 30.8, i: 59.0 },
    humidityPct: 49,
    windSpeedMs: 4.2,
    altitudeM: 154,
    vezaRegionManager: 'Региональный менеджер ВЕЗА ЦФО',
  },
  {
    city: 'Волгоград',
    region: 'ЮФО',
    winterC: -23,
    summerA: { t: 28.0, i: 54.6 },
    summerB: { t: 33.7, i: 60.2 },
    humidityPct: 39,
    windSpeedMs: 5.2,
    altitudeM: 145,
    vezaRegionManager: 'Региональный менеджер ВЕЗА Юг',
  },
  {
    city: 'Тюмень',
    region: 'УрФО',
    winterC: -35,
    summerA: { t: 23.3, i: 49.7 },
    summerB: { t: 29.2, i: 56.1 },
    humidityPct: 52,
    windSpeedMs: 3.4,
    altitudeM: 102,
    vezaRegionManager: 'Региональный менеджер ВЕЗА Урал',
  },
  {
    city: 'Калининград',
    region: 'СЗФО',
    winterC: -17,
    summerA: { t: 21.8, i: 50.1 },
    summerB: { t: 26.8, i: 56.0 },
    humidityPct: 62,
    windSpeedMs: 4.4,
    altitudeM: 21,
    vezaRegionManager: 'Региональный менеджер ВЕЗА СЗФО',
  },
  {
    city: 'Владивосток',
    region: 'ДФО',
    winterC: -24,
    summerA: { t: 23.2, i: 61.2 },
    summerB: { t: 26.8, i: 67.5 },
    humidityPct: 79,
    windSpeedMs: 7.2,
    altitudeM: 187,
    vezaRegionManager: 'Региональный менеджер ВЕЗА Восток',
  },
  {
    city: 'Хабаровск',
    region: 'ДФО',
    winterC: -30,
    summerA: { t: 25.0, i: 59.8 },
    summerB: { t: 29.9, i: 66.8 },
    humidityPct: 65,
    windSpeedMs: 5.4,
    altitudeM: 76,
    vezaRegionManager: 'Региональный менеджер ВЕЗА Восток',
  },
  {
    city: 'Мурманск',
    region: 'СЗФО',
    winterC: -27,
    summerA: { t: 17.5, i: 41.2 },
    summerB: { t: 23.4, i: 47.0 },
    humidityPct: 60,
    windSpeedMs: 5.6,
    altitudeM: 51,
    vezaRegionManager: 'Региональный менеджер ВЕЗА СЗФО',
  },
];

export const PROJECT_COLOR_SWATCHES: { hex: string; label: string }[] = [
  { hex: '#2B7A34', label: 'Изумрудный ВЕЗА' },
  { hex: '#1D6FA5', label: 'Синий сталь' },
  { hex: '#B4690E', label: 'Охра / янтарь' },
  { hex: '#7C4DFF', label: 'Индиго' },
  { hex: '#C0392B', label: 'Кирпичный' },
  { hex: '#0F766E', label: 'Морской' },
];

export const BUILDING_TYPES: BuildingType[] = [
  'Общественное / офисы',
  'Жилое',
  'Производственное / склад',
  'Медицинское',
  'Образование / спорт',
];

/**
 * Барометрическое давление воздуха (кПа) по высоте над уровнем моря H (м),
 * стандартная атмосфера (ГОСТ 4401 / СП 131).
 */
export function calculateBarometricPressureKPa(altitudeM: number): number {
  const safeH = Number.isFinite(altitudeM) ? Math.max(-400, Math.min(5000, altitudeM)) : 0;
  const p = 101.325 * Math.pow(1 - 2.25577e-5 * safeH, 5.25588);
  return Math.round(p * 100) / 100;
}

/**
 * Поиск города в справочнике СП 131 (точное или частичное совпадение без учёта регистра).
 */
export function findSp131City(cityQuery: string): Sp131CityRecord | null {
  const q = cityQuery.trim().toLowerCase();
  if (!q) return null;
  const exact = SP131_CITIES.find((c) => c.city.toLowerCase() === q);
  if (exact) return exact;
  return (
    SP131_CITIES.find(
      (c) => c.city.toLowerCase().includes(q) || q.includes(c.city.toLowerCase()),
    ) ?? null
  );
}

export function getRegionalVezaManager(city: string): string {
  const found = findSp131City(city);
  return found?.vezaRegionManager ?? 'Региональный менеджер ВЕЗА';
}

export interface IndoorRoomPreset {
  tWinter: number;
  tSummer: number;
  rh?: number;
  perPersonM3h?: number;
  airChangesIn?: number;
  airChangesOut?: number;
  noiseDbA?: number;
}

/**
 * Внутренние параметры помещений по умолчанию (по типу здания).
 * В интерфейсе помечаются «проверить по СП 60.13330 и заданию».
 */
export function getDefaultIndoorPresets(
  buildingType: BuildingType = 'Общественное / офисы',
): Record<string, IndoorRoomPreset> {
  if (buildingType === 'Медицинское') {
    return {
      'Операционная / чистая зона': {
        tWinter: 21,
        tSummer: 22,
        rh: 50,
        perPersonM3h: 60,
        airChangesIn: 10,
        airChangesOut: 8,
        noiseDbA: 35,
      },
      Палата: {
        tWinter: 21,
        tSummer: 24,
        rh: 45,
        perPersonM3h: 80,
        airChangesIn: 2,
        airChangesOut: 2,
        noiseDbA: 30,
      },
      'Кабинет врача': {
        tWinter: 21,
        tSummer: 24,
        rh: 45,
        perPersonM3h: 60,
        airChangesIn: 2,
        airChangesOut: 2,
        noiseDbA: 35,
      },
      Санузел: {
        tWinter: 20,
        tSummer: 25,
        airChangesOut: 5,
        noiseDbA: 45,
      },
    };
  }

  if (buildingType === 'Производственное / склад') {
    return {
      'Склад класса А': {
        tWinter: 16,
        tSummer: 26,
        rh: 50,
        perPersonM3h: 30,
        airChangesIn: 1,
        airChangesOut: 1,
        noiseDbA: 55,
      },
      'Зона погрузки / экспедиция': {
        tWinter: 14,
        tSummer: 28,
        airChangesIn: 1.5,
        airChangesOut: 1.5,
        noiseDbA: 60,
      },
      'АБК / офисы': {
        tWinter: 21,
        tSummer: 24,
        rh: 45,
        perPersonM3h: 60,
        airChangesIn: 2,
        airChangesOut: 2,
        noiseDbA: 40,
      },
      Санузел: {
        tWinter: 20,
        tSummer: 25,
        airChangesOut: 5,
        noiseDbA: 45,
      },
    };
  }

  if (buildingType === 'Жилое') {
    return {
      'Жилая комната': {
        tWinter: 21,
        tSummer: 24,
        rh: 45,
        perPersonM3h: 30,
        airChangesIn: 1,
        airChangesOut: 1,
        noiseDbA: 30,
      },
      Кухня: {
        tWinter: 20,
        tSummer: 25,
        airChangesOut: 3,
        noiseDbA: 35,
      },
      Санузел: {
        tWinter: 22,
        tSummer: 25,
        airChangesOut: 5,
        noiseDbA: 40,
      },
      'Коридор / МОП': {
        tWinter: 18,
        tSummer: 26,
        airChangesIn: 0.5,
        airChangesOut: 0.5,
        noiseDbA: 45,
      },
    };
  }

  return {
    Офис: {
      tWinter: 21,
      tSummer: 24,
      rh: 45,
      perPersonM3h: 60,
      airChangesIn: 2,
      airChangesOut: 2,
      noiseDbA: 40,
    },
    Переговорная: {
      tWinter: 21,
      tSummer: 23,
      rh: 45,
      perPersonM3h: 40,
      airChangesIn: 4,
      airChangesOut: 4,
      noiseDbA: 35,
    },
    'Коридор / холл': {
      tWinter: 18,
      tSummer: 25,
      airChangesIn: 1,
      airChangesOut: 1,
      noiseDbA: 45,
    },
    Санузел: {
      tWinter: 20,
      tSummer: 25,
      airChangesOut: 6,
      noiseDbA: 45,
    },
  };
}
