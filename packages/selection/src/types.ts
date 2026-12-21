// Типы программ подбора и снимка каталога. Без зависимостей: пакет читают и
// LKOUT (кабинет проектировщика), и LKIN («Подбор»), результаты у них
// совпадают потому, что код и данные одни.

export type ProgramId = 'osa-axial' | 'air-valve' | 'fire-valve' | 'check-valve' | 'hemah-heater';

export type InputValue = number | string | boolean | undefined;
export type ProgramInput = Record<string, InputValue>;

export interface InputField {
  key: string;
  label: string;
  type: 'number' | 'choice';
  unit?: string;
  /** Пределы числового поля: за ними ввод считается ошибкой, а не «ничего не подошло». */
  min?: number;
  max?: number;
  default?: number | string;
  required?: boolean;
  options?: Array<{ value: string; label: string }>;
  hint?: string;
}

export interface ProgramDescriptor {
  id: ProgramId;
  title: string;
  /** Версия логики программы: меняется при любой правке расчёта. */
  version: string;
  /** Класс оборудования в терминах LKOUT. */
  equipmentClass: 'fan' | 'valve' | 'heater';
  /** Источник каталога в человеческом виде. */
  catalogTitle: string;
  fields: InputField[];
}

export interface SourceRef {
  file: string;
  edition: string;
  /** Физическая страница PDF — по ней открывается каталог. */
  page: number;
  /** Подпись для людей: «стр. 21 PDF (печатная 20)». */
  label: string;
}

/** Признаки для `decideVerification` из `@veza/core` (те же имена и смысл). */
export interface VariantTraits {
  smoke?: boolean;
  pressurization?: boolean;
  fireResistant?: boolean;
  ex?: boolean;
  marine?: boolean;
  custom?: boolean;
  estimatedInput?: boolean;
}

export interface KeyValue {
  key: string;
  label: string;
  value: number | string;
  unit?: string;
  /** true — число прочитано из таблицы каталога; false — посчитано по модели. */
  exact: boolean;
}

export interface Margin {
  kind: 'pressure' | 'airflow' | 'power' | 'velocity' | 'capacity';
  /** Запас, % от требуемого (может быть отрицательным в предупреждающих вариантах). */
  percent: number;
  text: string;
}

export interface Variant {
  programId: ProgramId;
  programVersion: string;
  catalogEdition: string;
  /** Устойчивый идентификатор модели внутри программы. */
  modelId: string;
  /** Обозначение для бланка. */
  designation: string;
  series: string;
  execution?: string;
  /** Рабочая точка: расход, давление и т. д. */
  operatingPoint: Record<string, number>;
  values: KeyValue[];
  margin?: Margin;
  source: SourceRef;
  /** Подбор по оценочным данным: по `@veza/core` позиция идёт инженеру. */
  estimated: boolean;
  estimatedReasons: string[];
  traits: VariantTraits;
  notes: string[];
  /** Порядок показа: меньше — лучше. */
  rank: number;
}

export interface Warning {
  code: string;
  text: string;
}

export interface SelectResult {
  programId: ProgramId;
  programVersion: string;
  catalogEdition: string;
  variants: Variant[];
  warnings: Warning[];
  estimated: boolean;
}

/* ---------------------------- снимок каталога ---------------------------- */

export interface SnapshotSource {
  id: string;
  file: string;
  edition: string;
  sha256?: string;
}

export interface OsaCurve {
  curve: number;
  wheelMod: string;
  wheelIndex: string;
  powerKw: number;
  motorIndex: string;
  motorFrame: string;
  currentA: number | null;
  massKg01: number | null;
  massKg02: number | null;
  lengthMm01: number | null;
  lengthMm02: number | null;
}

export interface OsaSizePoles {
  size: string;
  diameterMm: number;
  poles: number;
  rpm: number;
  /** Физическая страница PDF с таблицей и графиком. */
  page: number;
  /** Оценка границ области параметров (график в каталоге — рисунок). */
  envelope: { qMaxM3h: number; pMaxPa: number };
  curves: OsaCurve[];
}

export interface AirFreeAreaTable {
  /** Физическая страница PDF с таблицей «Живое сечение». */
  page: number;
  cols: number[];
  rows: Array<{ h: number; areas: number[] }>;
}

export interface ValveFamily {
  id: string;
  code: string;
  title: string;
  kind: 'air' | 'fire' | 'check';
  shapes: Array<'rect' | 'round'>;
  /** Диапазоны размеров, мм. */
  h?: [number, number];
  w?: [number, number];
  d?: [number, number];
  dSeries?: number[];
  step?: number;
  pressurePa?: number;
  leakageClass?: number;
  ei?: number;
  functions?: string[];
  maxVelocityMs?: number;
  minVelocityMs?: number;
  velocityExact: boolean;
  /** Файл и издание, на страницы которого ссылается introPage. */
  file: string;
  edition: string;
  introPage: number;
  rangesFrom: string;
  /** Таблицы «Живое сечение» каталога для этого семейства (если они разобраны). */
  freeArea?: AirFreeAreaTable[];
}

export interface ActuatorRef {
  code: string;
  voltage: number;
  torqueNm: number;
  springReturn: boolean;
  page: number;
}

export interface HeaterLadderItem {
  id: string;
  widthMm: number;
  heightMm: number;
}

export interface CatalogSnapshot {
  schema: 1;
  /** Общая подпись издания для людей. */
  edition: string;
  /** Издание по программам: входит в хэш результата. */
  editions: Record<ProgramId, string>;
  sources: SnapshotSource[];
  osa: {
    file: string;
    edition: string;
    model: {
      phi: number;
      psi: number;
      etaPeak: number;
      rpm: Record<string, number>;
      /** Опорные точки каталога, по которым подобраны φ и ψ. */
      anchors: Array<{ poles: number; qMaxM3h: number; pMaxPa: number; page: number }>;
      note: string;
    };
    sizes: OsaSizePoles[];
  };
  valves: {
    file: string;
    fireFile: string;
    edition: string;
    fireEdition: string;
    /** Медиана отношения живого сечения к габаритной площади по всем таблицам каталога. */
    freeAreaRatio: number;
    families: ValveFamily[];
    actuators: ActuatorRef[];
    actuatorFile: string;
    actuatorEdition: string;
  };
  heaters: {
    available: false;
    reason: string;
    ladder: HeaterLadderItem[];
    rowsDt1K: number[];
  };
}
