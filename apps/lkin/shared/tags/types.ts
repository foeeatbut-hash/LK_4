/** Строка «Тегов»: тег одной позиции «Оборудования» вместе с тем, что о ней известно. */
export type TagState = 'draft' | 'ok' | 'out' | 'void';
/** Вопрос к человеку: позиции больше нет, на её месте другая марка или уточнён тип */
export type TagQuestion = '' | 'gone' | 'brand' | 'type';
/** Откуда тег проекта: принесён файлом, поставлен правилом, списком или сопоставлен человеком */
export type TagOrigin = '' | 'src' | 'rule' | 'list' | 'hand';
export type Actuality = 'none' | 'actual' | 'info' | 'warning' | 'critical' | 'draft';

export interface TagRow {
  id: string;
  version: number;
  /** Постоянный номер позиции в «Оборудовании» */
  pos: string;
  /** Внутренний код: место в дереве и тег компании без кода проекта */
  code: string;
  state: TagState;
  /** Тег проекта целиком; пусто, если его ещё нет */
  proj: string;
  origin: TagOrigin;
  /** Каким правилом поставлен: вид, начало и номер. По ним правило продолжает счёт */
  ruleKind: string;
  rulePrefix: string;
  ruleNumber: number;
  /** Место по ходу воздуха */
  order: number;
  question: TagQuestion;
  /** Новая марка или буквы нового типа */
  questionTo: string;
  /** Человек уже решил оставить тег: `gone` без позиции или буквы типа, о котором больше не спрашивать */
  kept: string;
  /** Тег выдавали: его номер не отдаётся никому и никогда */
  issued: boolean;
  /** Прежний тег: по нему тоже находится */
  old: string;
  act: Actuality;
  comments: number;
  // ── из «Оборудования», здесь только читается ──
  name: string;
  brand: string;
  spec: string;
  /** Обозначение установки в расчёте */
  nick: string;
  file: string;
  /** Вид, как его назвало «Оборудование» */
  kind: string;
  /** Тег, пришедший вместе с позицией */
  brought: string;
}

/** Позиция «Оборудования» в том виде, в каком её отдаёт server/equipment/positions.ts */
export interface Position {
  id: string;
  parentId: string | null;
  unitId: string;
  /** Где стоит на самом деле; у изделия со своим кодом это чужая установка */
  insideId?: string | null;
  letter: string;
  kind?: string | null;
  name?: string | null;
  brand?: string | null;
  spec?: string | null;
  order?: number | null;
  file?: string | null;
  nick?: string | null;
  kks?: string | null;
  /** Тег просили дать позже */
  hold?: boolean | null;
}
