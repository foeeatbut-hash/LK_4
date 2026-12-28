/**
 * Выгрузка установки в JSON для плагина UniTR (E3.series).
 *
 * Плагин строит функциональную схему по файлу на установку: две линии блоков,
 * Line1 — приток, Line2 — вытяжка, столбцами с шагом StepX. Образец формата —
 * XXX-777-01.json от заказчика (декабрь 2026). Из него взято:
 *
 * - линия начинается блоком «Начало установки» и кончается «Конец установки»;
 * - линии выровнены по столбцам: элемент Line2[i] стоит под Line1[i]. Двухуровневый
 *   блок (рекуператор, начало, конец) стоит в Line1 с IsTwoStory = true, а в Line2
 *   на том же месте повторён с IsTwoStory = false и без тега. Пустое место линии —
 *   «Воздуховод / Проходной»;
 * - вытяжка в Line2 идёт справа налево: массив — против хода воздуха, а блок берётся
 *   в варианте «_Влево», если такой есть в каталоге;
 * - EquipmentTag — краткий тег плагина (К, Fp1, Fv1, ТО, ФО, ТП, ПУ, В), а не
 *   «Краткое обозначение» классификатора (КР, ФВД); EquipmentName — из словаря
 *   плагина EquipNames.txt, с его написанием.
 *
 * Модуль чистый: на входе узлы установки с подобранными решениями и каталог, на выходе объект для JSON.stringify и замечания.
 */
import { canonicalMainClass, normText } from './solutionDefaults';
import type { E3Solution, E3SolutionBook } from './solutionTypes';

/** Линия установки: приток, вытяжка или обе сразу (рекуператор, двухуровневые решения) */
export type E3Line = 'supply' | 'exhaust' | 'common';

/** Линия узла: сказал расчёт — она; иначе рекуператор и двухуровневые общие, «вытяжка» в названии — вытяжная */
function lineOf(n: { cls: string; name: string; twoLevel: boolean; line?: E3Line }): E3Line {
  if (n.line) return n.line;
  if (n.cls === 'РЕКУПЕРАТОР' || n.twoLevel) return 'common';
  return /вытяж|удален|exhaust/i.test(n.name) ? 'exhaust' : 'supply';
}

export interface UnitrElement {
  MainClass: string;
  SubClass: string;
  SchemaName: string;
  IsTwoStory: boolean;
  EquipmentTag: string | null;
  EquipmentName: string | null;
  Description: string;
}

export interface UnitrInstall {
  InstallCode: string;
  SheetName: string;
  Description: string;
  StartX: number;
  StartY: number;
  StepX: number;
  CreateSheet: boolean;
  UseLine2: boolean;
  Line2OffsetY: number;
  Template: string;
  Line1: UnitrElement[];
  Line2: UnitrElement[];
}

export interface UnitrNode {
  id: string;
  /** Тип Flux */
  cls: string;
  name: string;
  /** Порядок по ходу воздуха внутри установки */
  order: number;
  /** Линия, если известна из расчёта (часть установки «приток»/«вытяжка») */
  line?: E3Line;
  solution?: E3Solution | null;
  /** Владелец позиции в дереве оборудования */
  parentId?: string | null;
  /** Блок установки, где стоит позиция: по нему узел регулирующий находит свой теплообменник */
  block?: string;
  /** Тег Flux — для замечаний */
  tag?: string;
  /** Идентификаторы из карточки. Пустой массив исключает подстановку подписи. */
  componentTags?: string[];
  projectTags?: readonly string[];
}

export interface UnitrOptions {
  /** Только Description. Краткий EquipmentTag остаётся ключом UniTR. */
  includeProjectTags?: boolean;
  /** Номер листа; по умолчанию «1» */
  sheetName?: string;
  description?: string;
  template?: string;
  startX?: number;
  startY?: number;
  stepX?: number;
  line2OffsetY?: number;
  createSheet?: boolean;
}

export const UNITR_DEFAULTS = { startX: 30, startY: 370, stepX: 50, line2OffsetY: -140, template: 'A2_последующий', createSheet: true } as const;
export const UNITR_TEMPLATES = ['A2_последующий', 'A3_последующий'] as const;

/** Пустое место линии (образец: «Воздуховод / 1 уровень / Проходной») */
export const UNITR_PASS: UnitrElement = Object.freeze({
  MainClass: 'Воздуховод', SubClass: '1 уровень', SchemaName: 'Проходной', IsTwoStory: false, EquipmentTag: null, EquipmentName: null, Description: '',
}) as UnitrElement;

/** Начало и конец, если в каталоге их нет: строки классификатора ФСА как есть */
const FALLBACK_ENDS: Record<string, Pick<E3Solution, 'mainClass' | 'subclass' | 'name' | 'description'>> = {
  Начало_1УР: { mainClass: 'Начало установки', subclass: '1 уровень', name: 'Начало_1УР', description: 'Начало установки приточной одноуровневое' },
  Начало_2УР_ПВ_Р: { mainClass: 'Начало установки', subclass: '2 уровня', name: 'Начало_2УР_ПВ_Р', description: 'Начало установки приточно-вытяжной двухуровневое с рекуперацией' },
  Начало_2УР_ПВ_БР: { mainClass: 'Начало установки', subclass: '2 уровня', name: 'Начало_2УР_ПВ_БР', description: 'Начало установки приточно-вытяжной двухуровневое без рекуперации' },
  Конец_1УР: { mainClass: 'Конец установки', subclass: '1 уровень', name: 'Конец_1УР', description: 'Конец установки приточной одноуровневый' },
  Конец_2УР_ПВ: { mainClass: 'Конец установки', subclass: '2 уровня', name: 'Конец_2УР_ПВ', description: 'Конец установки приточно-вытяжной двухуровневый' },
};

/** Словарь плагина EquipNames.txt; написание «Вохдухоувлажнитель» — как в словаре */
const EQUIP_NAMES: Record<string, string> = {
  клапаны: 'Клапан', фильтры: 'Фильтр', теплоутилизатор: 'Теплоутилизатор', 'узел регулирующий': 'Узел регулирующий',
  нагреватель: 'Воздухонагреватель', вентилятор: 'Вентилятор', 'вентилятор ес': 'Вентилятор', охладитель: 'Воздухоохладитель',
  увлажнители: 'Вохдухоувлажнитель',
};

const has = (text: string, ...words: string[]) => words.some((w) => text.includes(w));

/**
 * Краткий тег плагина (EquipTags.txt) по классу решения и тексту решения и позиции.
 * Номер ставится только фильтрам (Fp1, Fp2 — приток, Fv1 — вытяжка), как в образце.
 * Вентилятор — «В», как в образце, хотя словарь плагина знает F1/F2.
 */
export function unitrTag(sol: E3Solution, node: Pick<UnitrNode, 'name'>, line: 'supply' | 'exhaust', counters: Map<string, number>): string | null {
  const cls = normText(canonicalMainClass(sol.mainClass));
  const t = normText(`${sol.subclass} ${sol.description} ${sol.name} ${node.name}`);
  const confirmed = (key: string, allowed: string[]) => {
    const value = normText(sol.features?.[key]).toUpperCase();
    return sol.featuresConfirmed && allowed.includes(value) ? value : null;
  };
  const next = (key: string) => { const n = (counters.get(key) || 0) + 1; counters.set(key, n); return n; };
  switch (cls) {
    case 'клапаны': return has(t, 'север') ? 'КС' : has(t, 'рецирк') ? 'КР' : 'К';
    case 'фильтры': return line === 'exhaust' ? `Fv${next('Fv')}` : `Fp${next('Fp')}`;
    case 'вентилятор': case 'вентилятор ес': return 'В';
    case 'нагреватель': case 'узел регулирующий':
      if (cls === 'нагреватель') {
        const kind = confirmed('heater.type', ['ТО', 'Э']);
        if (kind) return kind;
      }
      return has(t, 'электрическ', 'электронагрев', 'электрокалорифер') || /_э(?:230|400)?(?:_|\s|$)/.test(t) ? 'Э' : has(t, 'паров') ? 'ПО' : has(t, 'газ') ? 'ГН' : has(t, 'дизел') ? 'ДН'
        : has(t, 'промежуточн') ? 'ТПТР' : 'ТО';
    case 'охладитель': {
      // В описаниях ХО_КРАБ/ВКИ встречается ККБ. Вид берём из кода охладителя.
      const code = normText(sol.short).toUpperCase();
      if (['ХО', 'ФО', 'ХМ'].includes(code)) return code;
      return has(t, 'компрессорно') ? 'ХМ' : has(t, 'фреон', 'непосредствен', 'ккб', 'фо_') ? 'ФО' : 'ХО';
    }
    case 'теплоутилизатор': return confirmed('recup.type', ['ТР', 'ТП', 'ЖТУ']) ?? (has(t, 'ротор') ? 'ТР' : has(t, 'жидк', 'гликол', 'промежуточн') ? 'ЖТУ' : 'ТП');
    case 'увлажнители': return confirmed('humid.type', ['СУ', 'ФУ', 'ПУ']) ?? (has(t, 'сотов') ? 'СУ' : has(t, 'форсун') ? 'ФУ' : 'ПУ');
    default: return null;
  }
}

const equipName = (sol: E3Solution): string | null => EQUIP_NAMES[normText(canonicalMainClass(sol.mainClass))] || sol.mainClass || null;

const element = (sol: Pick<E3Solution, 'mainClass' | 'subclass' | 'name' | 'description'>, two: boolean, tag: string | null, name: string | null): UnitrElement => ({
  MainClass: canonicalMainClass(sol.mainClass), SubClass: sol.subclass, SchemaName: sol.name, IsTwoStory: two, EquipmentTag: tag, EquipmentName: name, Description: sol.description || '',
});

/** Чей это столбец схемы. Символ не попадает в JSON, но переживает копирование элемента */
const NODE: unique symbol = Symbol('node');
type Column = UnitrElement & { [NODE]?: string | null };

/** Копия двухуровневого блока на второй линии: без тега и без второго этажа */
const shadow = (e: UnitrElement): Column => ({ ...e, [NODE]: null, IsTwoStory: false, EquipmentTag: null, EquipmentName: null });

const HEAT = ['НАГРЕВАТЕЛЬ', 'ОХЛАДИТЕЛЬ'];
const isRegulator = (n: UnitrNode) => !!n.solution && normText(canonicalMainClass(n.solution.mainClass)) === 'узел регулирующий';

/** Позиция без своего столбца: её рисует другой узел (`by`) */
export interface UnitrCovered { node: UnitrNode; why: string; by: string[]; /** Датчик внутри узла: так и должно быть, говорить об этом не нужно */ quiet?: boolean }

/**
 * Узлы, которые в схему UniTR не идут отдельным блоком:
 * - датчик, который стоит на другом узле схемы (реле на фильтре, термостат на нагревателе) — он часть решения этого узла;
 * - блок, у которого есть подпозиция того же типа (панель с клапаном и сам клапан) — остаётся подпозиция;
 * - нагреватель или охладитель, у которого есть свой узел регулирующий с решением — схема узла его и рисует
 *   (образец: водяной нагреватель — «УР_ВЕКТОР…» с тегом ТО).
 */
export function dropCovered(nodes: UnitrNode[]): { kept: UnitrNode[]; dropped: UnitrCovered[] } {
  const ids = new Set(nodes.map((n) => n.id));
  const children = new Map<string, UnitrNode[]>();
  for (const n of nodes) if (n.parentId) children.set(n.parentId, [...(children.get(n.parentId) || []), n]);
  // В расчёте узел регулирующий стоит рядом с теплообменником, а не внутри него: связь видна только по блоку
  const inBlock = new Map<string, UnitrNode[]>();
  for (const n of nodes) if (n.block) inBlock.set(n.block, [...(inBlock.get(n.block) || []), n]);
  const dropped: UnitrCovered[] = [];
  const kept = nodes.filter((n) => {
    if (n.cls === 'ДАТЧИК' && n.parentId && ids.has(n.parentId)) { dropped.push({ node: n, why: 'входит в решение узла, на котором стоит', by: [n.parentId], quiet: true }); return false; }
    const kids = children.get(n.id) || [];
    const same = kids.filter((k) => k.cls === n.cls && k.solution);
    if (same.length) { dropped.push({ node: n, why: 'есть подпозиция того же типа', by: same.map((k) => k.id) }); return false; }
    if (HEAT.includes(n.cls)) {
      let own = kids.filter(isRegulator);
      if (!own.length && n.block) {
        const near = inBlock.get(n.block)!;
        if (near.filter((x) => HEAT.includes(x.cls)).length === 1) own = near.filter((x) => isRegulator(x) && !ids.has(x.parentId || ''));
      }
      if (own.length) { dropped.push({ node: n, why: 'его рисует узел регулирующий', by: own.map((k) => k.id) }); return false; }
    }
    return true;
  });
  return { kept, dropped };
}

/** Выравнивание двух рядов одного участка: сдвиг короткого ряда, при котором больше всего одинаковых классов стоят друг под другом */
function alignSegment(top: UnitrElement[], bottom: UnitrElement[]): [UnitrElement[], UnitrElement[]] {
  const width = Math.max(top.length, bottom.length);
  const pad = (row: UnitrElement[], at: number) => [...Array(at).fill(UNITR_PASS), ...row, ...Array(width - at - row.length).fill(UNITR_PASS)].map((e) => ({ ...e }));
  const shortIsTop = top.length < bottom.length;
  const short = shortIsTop ? top : bottom;
  const long = shortIsTop ? bottom : top;
  let best = 0; let bestScore = -1;
  for (let at = 0; at <= width - short.length; at++) {
    const score = short.reduce((acc, e, i) => acc + (normText(e.MainClass) === normText(long[at + i].MainClass) ? 1 : 0), 0);
    if (score > bestScore) { best = at; bestScore = score; }
  }
  return shortIsTop ? [pad(top, best), pad(bottom, 0)] : [pad(top, 0), pad(bottom, best)];
}

function pickEnd(book: Pick<E3SolutionBook, 'solutions'>, name: string): Pick<E3Solution, 'mainClass' | 'subclass' | 'name' | 'description'> | null {
  const found = (book.solutions || []).find((s) => !s.removed && normText(s.name) === normText(name));
  return found || FALLBACK_ENDS[name] || null;
}

/** Решение «…_Влево» к решению, если оно есть в каталоге (регистр в каталоге бывает разный) */
function leftOf(book: Pick<E3SolutionBook, 'solutions'>, sol: E3Solution): E3Solution | null {
  if (normText(sol.name).endsWith('_влево')) return sol;
  const cls = normText(canonicalMainClass(sol.mainClass));
  const want = normText(`${sol.name}_влево`);
  return (book.solutions || []).find((s) => !s.removed && normText(s.name) === want && normText(canonicalMainClass(s.mainClass)) === cls) || null;
}

export interface UnitrResult {
  install: UnitrInstall;
  warnings: string[];
  /** Чей столбец: id узла; null — начало, конец, проход или повтор общего блока */
  columns: { line1: Array<string | null>; line2: Array<string | null> };
  /** Узлы без решения: в файл не попали */
  missing: string[];
  /** Позиции, которые рисует другой узел */
  covered: Record<string, string>;
}

/**
 * Собрать JSON одной установки.
 * `installCode` — тег установки («3700-A01-HU-001A»).
 */
export function buildUnitrInstall(installCode: string, input: UnitrNode[], book: Pick<E3SolutionBook, 'solutions'>, opts: UnitrOptions = {}): UnitrResult {
  const warnings: string[] = [];
  const label = (n: UnitrNode) => n.tag || n.name || n.id;
  const ordered = input.map((n) => {
    const s = n.solution;
    if (!s || (!s.removed && normText(s.name) && normText(s.mainClass))) return n;
    warnings.push(`${label(n)}: ${s.removed ? 'решение снято' : 'не задан класс или имя схемы'}`);
    return { ...n, solution: null };
  }).sort((a, b) => a.order - b.order);
  const { kept, dropped } = dropCovered(ordered);
  for (const d of dropped) if (d.node.solution && !d.quiet) warnings.push(`${label(d.node)}: не выгружен отдельным блоком — ${d.why}`);
  const noSolution = kept.filter((n) => !n.solution);
  if (noSolution.length) warnings.push(`Без типового решения, в JSON не попали: ${noSolution.map(label).join(', ')}`);
  const nodes = kept.filter((n) => n.solution);

  const lineOfNode = (n: UnitrNode): E3Line => lineOf({ cls: n.cls, name: n.name, twoLevel: !!n.solution?.twoLevel, ...(n.line ? { line: n.line } : {}) });
  // Двухуровневое решение стоит на обеих линиях, даже если часть установки в расчёте помечена
  const lineFinal = (n: UnitrNode): E3Line => (n.solution?.twoLevel || n.cls === 'РЕКУПЕРАТОР' ? 'common' : lineOfNode(n));
  const supply = nodes.filter((n) => lineFinal(n) === 'supply');
  const exhaust = nodes.filter((n) => lineFinal(n) === 'exhaust');
  const common = nodes.filter((n) => lineFinal(n) === 'common');
  const two = exhaust.length > 0 || common.length > 0;
  const counters = new Map<string, number>();

  // Если панель или теплообменник рисует другой узел, их теги и детали переходят к нему
  const behind = new Map<string, UnitrCovered[]>();
  for (const d of dropped) for (const id of d.by) behind.set(id, [...(behind.get(id) || []), d]);
  const tagsOf = (n: UnitrNode) => [...(n.projectTags ?? [n.tag])].map((x) => (x || '').trim()).filter(Boolean);
  const projectDescription = (n: UnitrNode, description: string): string => {
    if (!opts.includeProjectTags) return description;
    const tags = new Set<string>();
    const parts = new Set<string>();
    const seen = new Set<string>();
    const take = (x: UnitrNode) => {
      if (seen.has(x.id)) return;
      seen.add(x.id);
      for (const part of x.componentTags || []) parts.add(part);
      for (const tag of tagsOf(x)) tags.add(tag);
      for (const d of behind.get(x.id) || []) {
        if (!d.quiet) take(d.node);
        else if (tagsOf(d.node).length) parts.add(`${d.node.cls}: ${tagsOf(d.node).join(', ')}`);
      }
    };
    take(n);
    return [description, tags.size ? `Тег: ${[...tags].join(', ')}` : '', ...parts].filter(Boolean).join(' — ');
  };

  const toElement = (n: UnitrNode, line: 'supply' | 'exhaust'): UnitrElement => {
    let sol = n.solution!;
    if (line === 'exhaust') {
      const left = leftOf(book, sol);
      if (left) sol = left;
      else warnings.push(`${label(n)}: в каталоге нет варианта «${sol.name}_Влево» — на линии вытяжки стоит обычный`);
    }
    const block = element(sol, two && lineFinal(n) === 'common', unitrTag(sol, n, line, counters), equipName(sol));
    block.Description = projectDescription(n, block.Description);
    return Object.assign(block, { [NODE]: n.id });
  };

  const recup = common.some((n) => n.cls === 'РЕКУПЕРАТОР' || normText(canonicalMainClass(n.solution!.mainClass)) === 'теплоутилизатор');
  const startName = !two ? 'Начало_1УР' : recup ? 'Начало_2УР_ПВ_Р' : 'Начало_2УР_ПВ_БР';
  const endName = !two ? 'Конец_1УР' : 'Конец_2УР_ПВ';
  const start = pickEnd(book, startName)!;
  const end = pickEnd(book, endName)!;
  if (start === FALLBACK_ENDS[startName]) warnings.push(`В каталоге нет «${startName}» — взята строка классификатора ФСА`);
  if (end === FALLBACK_ENDS[endName]) warnings.push(`В каталоге нет «${endName}» — взята строка классификатора ФСА`);

  let line1: UnitrElement[];
  let line2: UnitrElement[] = [];
  if (!two) {
    line1 = nodes.map((n) => toElement(n, 'supply'));
    line1 = [element(start, false, '', ''), ...line1, element(end, false, null, null)];
  } else {
    // Участки между двухуровневыми блоками. Приток — по ходу воздуха слева направо.
    // Вытяжка идёт навстречу: участок j по её ходу (до j-го общего блока) — это участок k − j слева,
    // и внутри участка её блоки стоят против хода воздуха
    const k = common.length;
    const segSupply: UnitrNode[][] = Array.from({ length: k + 1 }, () => []);
    const exhaustEls: UnitrElement[][] = Array.from({ length: k + 1 }, () => []);
    const before = (n: UnitrNode) => common.filter((c) => c.order < n.order).length;
    for (const n of supply) segSupply[before(n)].push(n);
    // Нумеруем фильтры по ходу вытяжки, до разворота участков для схемы.
    for (const n of exhaust) exhaustEls[k - before(n)].push(toElement(n, 'exhaust'));
    if (k && !exhaust.length) warnings.push('Есть общий блок, но нет отдельных решений вытяжки — проверьте вторую линию');
    else if (recup && exhaust.every((n) => before(n) === k)) warnings.push('Положение вытяжных блоков относительно рекуператора взято по порядку в расчёте — проверьте вытяжную линию');
    const supplyEls = segSupply.map((seg) => seg.map((n) => toElement(n, 'supply')));
    for (const segment of exhaustEls) segment.reverse();
    const commonEls = common.map((n) => toElement(n, 'supply'));
    const startEl = element(start, true, '', '');
    const endEl = element(end, true, null, null);
    line1 = [startEl];
    line2 = [shadow(startEl)];
    for (let i = 0; i <= k; i++) {
      const [top, bottom] = alignSegment(supplyEls[i], exhaustEls[i]);
      line1.push(...top); line2.push(...bottom);
      if (i < k) { line1.push(commonEls[i]); line2.push(shadow(commonEls[i])); }
    }
    line1.push(endEl); line2.push(shadow(endEl));
  }

  const plain = (line: UnitrElement[]) => line.map((e): UnitrElement => { const { [NODE]: _node, ...rest } = e as Column; return rest; });
  const whose = (line: UnitrElement[]) => line.map((e) => (e as Column)[NODE] ?? null);
  const install: UnitrInstall = {
    InstallCode: installCode,
    SheetName: opts.sheetName || '1',
    Description: opts.description || `Установка - ${installCode}`,
    StartX: opts.startX ?? UNITR_DEFAULTS.startX,
    StartY: opts.startY ?? UNITR_DEFAULTS.startY,
    StepX: opts.stepX ?? UNITR_DEFAULTS.stepX,
    CreateSheet: opts.createSheet ?? UNITR_DEFAULTS.createSheet,
    UseLine2: two,
    Line2OffsetY: opts.line2OffsetY ?? UNITR_DEFAULTS.line2OffsetY,
    Template: opts.template || UNITR_DEFAULTS.template,
    Line1: plain(line1),
    Line2: plain(line2),
  };
  return {
    install, warnings, columns: { line1: whose(line1), line2: whose(line2) },
    missing: noSolution.map((n) => n.id), covered: Object.fromEntries(dropped.map((d) => [d.node.id, d.why])),
  };
}

/** Имя файла для плагина: тег установки, без символов, которых не любит Windows */
export const unitrFileName = (installCode: string): string => `${String(installCode || 'установка').replace(/[\\/:*?"<>|]+/g, '_')}.json`;

/** Текст файла: отступ 2, как в образце */
export const unitrText = (install: UnitrInstall): string => `${JSON.stringify(install, null, 2)}\n`;


/** Теги подчинённых позиций, для которых в каталоге нет самостоятельной схемы.
 * Идём только по явным связям дерева до ближайшего узла схемы. */
export function componentTagIndex(items: readonly {
  id: string; parentId?: string | null; cls: string; tags: string[];
}[], nodes: ReadonlySet<string>) {
  const byId = new Map(items.map(it => [it.id, it]));
  const byOwner = new Map<string, string[]>();
  const unmatched: string[] = [];
  for (const it of items) {
    if (nodes.has(it.id) || !it.tags.length) continue;
    const seen = new Set([it.id]);
    let owner = it.parentId;
    while (owner && !nodes.has(owner) && !seen.has(owner)) {
      seen.add(owner);
      owner = byId.get(owner)?.parentId;
    }
    const value = [it.cls, it.tags.join(', ')].filter(Boolean).join(': ');
    if (owner && nodes.has(owner)) {
      const list = byOwner.get(owner) || [];
      list.push(value);
      byOwner.set(owner, list);
    } else unmatched.push(value);
  }
  return { byOwner, unmatched };
}
