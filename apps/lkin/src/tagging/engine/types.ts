/**
 * Модель «Тегирования»: схема тега, сегменты, правила, справочники.
 * Чистые типы: без базы, React и сети. Описание — docs/lkin/tagging.md, раздел 2.
 */

export type CaseMode = 'upper' | 'lower' | 'keep';

/** Условие включения сегмента или правила: смотрит значение другого сегмента */
export interface Cond {
  key: string;
  equals?: string;
  in?: string[];
  notIn?: string[];
  filled?: boolean;
  empty?: boolean;
}

export type SegmentKind = 'fixed' | 'dict' | 'seq' | 'text' | 'derived' | 'parent';

export type Transform = 'copy' | 'upper' | 'lower' | 'pad' | 'substr' | 'first' | 'map' | 'digits';

interface SegmentBase {
  key: string;
  label: string;
  kind: SegmentKind;
  /** Пустое значение допустимо: сегмент и его разделитель пропускаются */
  optional?: boolean;
  /** Разделитель перед сегментом; '' — слитно; не задан — разделитель схемы */
  sep?: string;
  case?: CaseMode;
  minLen?: number;
  maxLen?: number;
  /** Сегмент входит в тег, только если условие истинно */
  when?: Cond;
  hint?: string;
}

export interface FixedSegment extends SegmentBase { kind: 'fixed'; literal: string }
export interface DictSegment extends SegmentBase {
  kind: 'dict';
  dictionary: string;
  allowDeprecated?: boolean;
  /** Допустимое подмножество кодов справочника */
  limit?: string[];
}
export interface SeqSegment extends SegmentBase {
  kind: 'seq';
  digits: number;
  pad?: boolean;
  start?: number;
  step?: number;
  min?: number;
  max?: number;
  /** Ключи сегментов, значения которых задают область счётчика */
  scopeBy?: string[];
  /** Начало нумерации зависит от значения другого сегмента */
  startBy?: { key: string; map: Record<string, number> };
}
export interface TextSegment extends SegmentBase {
  kind: 'text';
  /** Регулярное выражение, которому должно соответствовать всё значение */
  pattern?: string;
}
export interface DerivedSegment extends SegmentBase {
  kind: 'derived';
  from: 'attr' | 'segment' | 'parent';
  source: string;
  transform?: Transform;
  args?: Array<string | number>;
  map?: Record<string, string>;
  pattern?: string;
}
export interface ParentSegment extends SegmentBase {
  kind: 'parent';
  /** 'tag' (по умолчанию) — тег родителя целиком; иначе ключ его сегмента */
  part?: string;
}

export type Segment = FixedSegment | DictSegment | SeqSegment | TextSegment | DerivedSegment | ParentSegment;

export type Severity = 'error' | 'warning';

interface RuleBase { id: string; severity?: Severity; message?: string }
export type Rule =
  | (RuleBase & { kind: 'required'; segment: string; when?: Cond })
  | (RuleBase & { kind: 'allowed'; segment: string; whenKey: string; map: Record<string, string[]> })
  | (RuleBase & { kind: 'forbid'; all: Record<string, string[]> })
  | (RuleBase & { kind: 'range'; segment: string; min?: number; max?: number })
  | (RuleBase & { kind: 'pattern'; segment?: string; regex: string; negate?: boolean })
  | (RuleBase & { kind: 'maxLength'; value: number });

export type GapPolicy = 'allow' | 'fill' | 'forbid';

export interface SchemeDef {
  format: 1;
  objectType: string;
  label: string;
  description?: string;
  separator: string;
  case: CaseMode;
  maxLength?: number;
  /** Допустимые символы тега: регулярное выражение одного символа в классе, например `[A-Z0-9./-]` */
  charset?: string;
  segments: Segment[];
  rules: Rule[];
  uniqueness: { scope: 'project' | 'scheme' | 'objectType'; caseSensitive: boolean; ignoreSeparators?: boolean };
  counters: { gaps: GapPolicy; reuse: string };
  parent?: { objectType?: string; required: boolean };
  sample?: Record<string, string>;
}

export interface DictItem {
  code: string;
  name: string;
  nameEn?: string;
  parent?: string;
  group?: string;
  validFrom?: string;
  validTo?: string;
  status?: 'active' | 'deprecated' | 'retired';
  aliases?: string[];
  replacedBy?: string;
}

export interface Dictionary {
  code: string;
  name: string;
  version?: string;
  /** Справочник приложен не целиком: пользователь загружает его сам */
  external?: boolean;
  items: DictItem[];
}
export type DictMap = Record<string, Dictionary>;

export interface Issue {
  code: string;
  severity: Severity;
  segment?: string;
  message: string;
  hint?: string;
  rule?: string;
  value?: string;
}

export interface Part {
  key: string;
  text: string;
  kind: SegmentKind;
  /** Откуда значение */
  source: 'input' | 'derived' | 'fixed' | 'parent' | 'counter';
  sep: string;
  missing?: boolean;
}

export interface ComposeContext {
  attrs?: Record<string, string>;
  values?: Record<string, string>;
  parentTag?: string;
  parentValues?: Record<string, string>;
  /** Дата проверки периодов справочников, ISO (YYYY-MM-DD). Не задана — периоды не проверяются */
  date?: string;
}

export interface ComposeResult {
  /** Готовый тег; пусто, если не хватает значений */
  tag: string;
  /** Тег с заглушками на месте недостающих значений */
  preview: string;
  complete: boolean;
  ok: boolean;
  parts: Part[];
  values: Record<string, string>;
  issues: Issue[];
  needsCounters: Array<{ key: string }>;
}

export interface Candidate {
  values: Record<string, string>;
  parts: Part[];
  issues: Issue[];
}

export interface ParseResult {
  ok: boolean;
  ambiguous: boolean;
  candidates: Candidate[];
  issues: Issue[];
}

export type OverrideScope = 'item' | 'locked';

export interface TagOverride {
  mode: 'segments' | 'tag';
  values?: Record<string, string>;
  tag?: string;
  waive?: string[];
  reason: string;
  by?: string;
  at?: string;
  scope?: OverrideScope;
  expiresAt?: string;
}

export type ItemStatus = 'draft' | 'active' | 'frozen' | 'issued' | 'retired';

/** Позиция в том виде, в каком её видит ядро */
export interface EngineItem {
  id: string;
  tag: string;
  objectType?: string;
  attrs?: Record<string, string>;
  values?: Record<string, string>;
  parentId?: string | null;
  parentTag?: string;
  status?: ItemStatus;
  override?: TagOverride | null;
  docs?: number;
  version?: number;
}

export interface SchemeOverlay {
  set?: Partial<Pick<SchemeDef, 'label' | 'description' | 'separator' | 'case' | 'maxLength' | 'charset' | 'uniqueness' | 'counters' | 'parent' | 'sample'>>;
  patch?: Record<string, Partial<Segment>>;
  add?: Array<{ after?: string | null; segment: Segment }>;
  remove?: string[];
  rulesAdd?: Rule[];
  rulesRemove?: string[];
}

export interface Binding {
  objectType: string;
  discipline?: string;
  schemeCode: string;
  /** Закреплённая версия; не задана — последняя опубликованная */
  pinnedVersion?: string;
  isDefault?: boolean;
}
