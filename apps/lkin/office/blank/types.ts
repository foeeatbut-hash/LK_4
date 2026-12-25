/**
 * Данные, из которых собирается документ по шаблону: позиции проекта, их
 * характеристики и связи, поля карточки проекта.
 *
 * Один вид на всех: сервер собирает его из базы (server/blank/data.ts), язык
 * параметров (lang.ts) читает, проверки подставляют свой.
 */

export interface BlankParam { group: string; key: string; value: string; unit: string }

/** Позиция: тег вместе с оборудованием, на котором он стоит. Есть только что-то одно — остальное пусто */
export interface BlankPosition {
  /** `el:<id>` у позиции оборудования, `tag:<id>` у тега без оборудования */
  key: string;
  tag: string; name: string; brand: string; code: string;
  /** Тип кодом (equipment/classes.ts) и вид */
  cls: string; kind: string;
  system: string; department: string; wbs: string; fluid: string;
  params: BlankParam[];
  unit: string; parent: string;
  /** Всё, что внутри; чем управляет; кем управляется — ключи позиций */
  parts: string[]; links: string[]; by: string[];
}

export interface BlankProjectField { code: string; title: string; text: string; unit: string }

export interface BlankWorld {
  positions: Map<string, BlankPosition>;
  project: Map<string, BlankProjectField>;
  /** Код типа → подпись: КЛАПАН → Клапан */
  classes: Map<string, string>;
}

export type BlankFormat = 'word' | 'excel';
/** each — документ на каждую выбранную позицию, one — один на все */
export type BlankMode = 'each' | 'one';

export interface BlankRules { mode: BlankMode; forClass: string; filter: string; fileName: string }

/** Значение, которое легло в документ: по этой записи видно, что с тех пор изменилось */
export interface BlankValue { n: number; x: string; v: string; it?: string; row?: string; i?: number }

export interface BlankMissing { key: string; tag: string; name: string; text: string }

/** Беда шаблона. error — документ не собрать, warn — соберётся, но на это стоит взглянуть */
export interface BlankProblem { src: string; text: string; level: 'error' | 'warn'; hint?: string[] }
export interface BlankQuestion { text: string; byDefault: string; options: string[] }

/** Корень адреса, под которым редакторы Офиса открывают шаблон из базы (server/blank/place.ts) */
export const TEMPLATE_ROOT = 'lk-templates';
export interface BlankDocRef { rootId: string; relativePath: string }

/** Что показано в галерее */
export interface BlankTemplateView {
  id: string; projectId: string; name: string; note: string; shelf: string; format: BlankFormat; rules: BlankRules; rulesRev: number;
  rev: number; sha: string; size: number; hasScript: boolean; createdBy: string; updatedBy: string; createdAt: string; updatedAt: string; archived: boolean;
}
/** Позиция для списков: характеристик здесь нет, их у проекта слишком много */
export interface BlankPick { key: string; tag: string; name: string; brand: string; cls: string; kind: string; system: string; unit: string; links: number }
export interface BlankParamInfo { cls: string; group: string; key: string; unit: string; filled: number; total: number }
export interface BlankData {
  positions: BlankPick[]; classes: Array<{ id: string; title: string; plural: string }>;
  project: BlankProjectField[]; params: BlankParamInfo[];
}
/** Квадратик шаблона с тем, что в него ляжет для выбранной позиции */
export interface BlankChipView { raw: string; label: string; tone: string; where: string; count: number; value: string | null; missing: string; problems: BlankProblem[] }
export interface BlankInspect { chips: BlankChipView[]; broken: Array<{ src: string; text: string }>; questions: BlankQuestion[]; missing: BlankMissing[]; fileName: string; problems: number }

/** Что даёт одно выражение для позиции-примера: панель показывает это рядом с названием параметра */
export interface BlankTried { text: string; empty: boolean; problems: BlankProblem[] }

export interface BlankPlanRow { key: string; title: string; name: string; fileName: string; missing: BlankMissing[]; count: number }
export interface BlankMadeRow { key: string; title: string; status: 'made' | 'skipped' | 'failed'; name: string; note: string; missing: BlankMissing[]; id: string; ref: BlankDocRef | null }

export type BlankState = 'ok' | 'changed' | 'template' | 'gone' | 'elsewhere' | 'issued' | 'orphan';
export interface BlankChange { label: string; from: string; to: string }
export interface BlankMadeView {
  id: string; templateId: string; templateName: string; title: string; name: string; host: string; here: boolean; path: string; ref: BlankDocRef | null;
  by: string; at: string; updatedAt: string; issuedAt: string; format: BlankFormat;
}
export interface BlankCheck { id: string; state: BlankState; changes: BlankChange[]; /** Состав строк другой: значения по одному не обновить */ reshaped: boolean; touched: boolean; text: string }
export type BlankLinkOrigin = 'hand' | 'canvas' | 'inside';
/** Какие файлы можно взять за шаблон */
export const MASTER_FORMATS: Record<string, BlankFormat | undefined> = { '.docx': 'word', '.xlsx': 'excel' };

/** Вид первой страницы для карточки галереи: текст и таблицы без картинок. chip — это квадратик */
export type SketchText = Array<{ s: string; chip?: boolean; bold?: boolean }>;
export type SketchBlock =
  | { t: 'p'; text: SketchText; size: number; align: 'left' | 'center' | 'right' }
  | { t: 'table'; rows: SketchText[][]; widths: number[] };
export interface BlankSketch { landscape: boolean; header: SketchBlock[]; body: SketchBlock[]; footer: SketchBlock[] }
