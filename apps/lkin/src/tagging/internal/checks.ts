/**
 * Проверка тегов до выдачи (specs/tagging-design.md, «Проверка тегов до выдачи»).
 *
 * Ошибка не даёт утвердить тег. Предупреждение даёт, но только после отметки «видел» с
 * комментарием (одной на группу одинаковых предупреждений). Правила одни для окна и сервера:
 * результат не зависит от того, кто нажал кнопку.
 */
import { checkInternalTag, fullTagOf, internalKeyOf, shortOf, twinsOf, type ClassDef, type Segment } from './format';

export type PositionStatus = 'draft' | 'approved' | 'issued' | 'void';
export interface PositionLike {
  id: string;
  level: 'unit' | 'aggregate' | 'component';
  unitNo: number;
  classCode: string;
  seq: number;
  parentId: string | null;
  code: string;
  status: PositionStatus;
  source: string;
  elementId?: string | null;
  name?: string;
  attrs?: Record<string, string>;
  projectTag?: string;
  /** Текст для узнавания вида и модели: параметры из XML (наружный клапан, привод LF24-S) */
  text?: string;
}

export interface CheckIssue {
  positionId: string;
  /** Код проверки — он же группа для общей отметки «видел» */
  code: string;
  severity: 'error' | 'warning';
  message: string;
  /** Что именно отмечено «видел»: предупреждение снимается отметкой только с тем же отпечатком */
  fingerprint: string;
  /** Отмечено «видел» */
  acknowledged?: boolean;
}

export interface CheckContext {
  classes: ClassDef[];
  projectCode: string;
  /** Узлы оборудования, к которым привязаны позиции: есть ли, снят ли, вид узла */
  elements?: Map<string, { status?: string; role?: string | null; sourceKind?: string | null; equipType?: string | null } | null>;
  /** Узлы XML установок без позиции: positionId установки → названия */
  untagged?: Map<string, string[]>;
  /** Узлы XML, для которых нет кода (неизвестный вид): positionId установки → пояснения */
  unknown?: Map<string, string[]>;
  /** Позиции с несверенными изменениями XML («было → стало» без «видел») */
  pendingXml?: Set<string>;
  /** Код при последней выдаче: изменился — нужна пометка «к переизданию» */
  lastIssued?: Map<string, string>;
  /** Действующие проектные теги всех позиций: нормальный вид → id позиции */
  projectTags?: Map<string, string[]>;
  /** Отметки «видел» (отпечатки) */
  acks?: Set<string>;
  /** Признаки проекта (TagSettings): АЭС — обязательные атрибуты позиций */
  project?: { nuclear?: boolean };
}

/**
 * Атрибуты позиции АЭС (specs/tagging-design.md, «Требования АЭС»): класс безопасности (НП-001-15),
 * категория сейсмостойкости (НП-031-01), канал, здание, помещение. Допущение G2: обязательны у всех
 * позиций проекта с признаком «АЭС», значение наследуется от владельца (задали у установки — есть у
 * её агрегатов); неприменимое пишут словом «нет».
 */
export const NUCLEAR_ATTRS: Array<{ key: string; title: string; alt?: string[] }> = [
  { key: 'safetyClass', title: 'класс безопасности' },
  { key: 'seismic', title: 'категория сейсмостойкости' },
  { key: 'channel', title: 'канал', alt: ['safetyChannel'] },
  { key: 'building', title: 'здание' },
  { key: 'room', title: 'помещение' },
];

/** Значение атрибута АЭС у позиции: своё или ближайшего владельца */
export function nuclearAttrOf(p: PositionLike, byId: Map<string, PositionLike>, key: string, alt: string[] = []): string {
  let o: PositionLike | undefined = p;
  for (let depth = 0; o && depth < 10; depth++) {
    for (const k of [key, ...alt]) { const v = String(o.attrs?.[k] ?? '').trim(); if (v) return v; }
    o = o.parentId ? byId.get(o.parentId) : undefined;
  }
  return '';
}

const lowerText = (s: unknown) => String(s ?? '').toLowerCase().replace(/ё/g, 'е');
const textOfPos = (p: PositionLike) => lowerText([p.name, p.attrs?.kind, p.text].filter(Boolean).join(' '));
/**
 * Привод с возвратной пружиной: так написано в параметрах или названии, отмечено атрибутом
 * spring, или модель из серий с пружиной (Belimo TF, LF, NF, SF, AF, EF, BF…) — допущение G2
 */
export function hasSpringReturn(p: PositionLike): boolean {
  const flag = lowerText(p.attrs?.spring).trim();
  if (['yes', 'да', '1', 'true', 'есть'].includes(flag)) return true;
  if (['no', 'нет', '0', 'false'].includes(flag)) return false;
  const t = textOfPos(p);
  return /пружин|spring|возвратн/.test(t) || /(^|[^a-zа-я])(tf|lf|nf|sf|af|ef|blf|bfl|bfn|bf)\s?-?\d{2,3}/.test(t);
}

const STATUS_TITLE: Record<string, string> = { draft: 'Черновик', approved: 'Утверждён', issued: 'Выдан', void: 'Снят' };
export const statusTitle = (s: string): string => STATUS_TITLE[s] || s;

/** Код позиции, каким он должен быть по владельцу (путь установка → агрегат → компонент) */
export function expectedCode(p: PositionLike, byId: Map<string, PositionLike>): string {
  if (p.level === 'unit') return shortOf(p.unitNo, []);
  const path: Segment[] = [{ code: p.classCode, seq: p.seq }];
  if (p.level === 'component') {
    let o = p.parentId ? byId.get(p.parentId) : undefined;
    while (o && o.level === 'component') o = o.parentId ? byId.get(o.parentId) : undefined;
    if (o && o.level === 'aggregate') path.unshift({ code: o.classCode, seq: o.seq });
  }
  return shortOf(p.unitNo, path);
}

const has = (list: PositionLike[], parentId: string, code: string) => list.some((x) => x.parentId === parentId && x.classCode === code && x.status !== 'void');

export function checkPositions(positions: PositionLike[], ctx: CheckContext): CheckIssue[] {
  const out: CheckIssue[] = [];
  const byId = new Map(positions.map((p) => [p.id, p]));
  const classes = new Map(ctx.classes.map((c) => [c.code, c]));
  const add = (p: PositionLike, code: string, severity: 'error' | 'warning', message: string, detail = '') => {
    const fingerprint = `${code}|${p.id}|${detail}`;
    out.push({ positionId: p.id, code, severity, message, fingerprint, ...(severity === 'warning' && ctx.acks?.has(fingerprint) ? { acknowledged: true } : {}) });
  };
  const live = positions.filter((p) => p.status !== 'void');
  for (const p of live) {
    // Написание и справочник
    const full = fullTagOf(ctx.projectCode, p.code);
    const chk = checkInternalTag(full, ctx.classes, ctx.projectCode || undefined);
    for (const pr of chk.problems) add(p, pr.code === 'unknown-class' || pr.code === 'retired-class' || pr.code === 'level' ? 'class' : pr.code === 'board-unit' ? 'board-unit' : 'format', pr.severity, pr.message + (pr.fix ? ` Правильно: ${pr.fix}` : ''), pr.code);
    if (p.level !== 'unit' && p.classCode && !classes.has(p.classCode)) add(p, 'class', 'error', `Кода ${p.classCode} нет в справочнике классов`);
    // Путь тега совпадает с владельцем
    const want = expectedCode(p, byId);
    if (internalKeyOf(want) !== internalKeyOf(p.code)) add(p, 'path', 'error', `Путь тега не совпадает с владельцем: по составу должно быть ${want}`, want);
    // Владелец снят, а позиция действует
    const owner = p.parentId ? byId.get(p.parentId) : undefined;
    if (owner && owner.status === 'void') add(p, 'owner-void', 'warning', `Владелец ${owner.code} снят, а позиция действует`);
    // Код не совпадает с узлом XML
    const el = p.elementId ? ctx.elements?.get(p.elementId) : undefined;
    if (p.elementId && ctx.elements) {
      if (el === null || el === undefined) add(p, 'xml-gone', 'warning', 'Позиции нет в XML: узел удалён. Снимите тег или привяжите позицию заново');
      else if (el.status === 'REMOVED') add(p, 'xml-gone', 'warning', 'Позиция снята в последнем расчёте XML');
      else if (el.sourceKind) {
        const byKind = ctx.classes.find((c) => (c.match?.kinds || []).includes(String(el.sourceKind)));
        if (byKind && byKind.code !== p.classCode) add(p, 'xml-kind', 'warning', `Код ${p.classCode} не совпадает с узлом XML ${el.sourceKind}: по нему — ${byKind.code}`, byKind.code);
      }
    }
    // Состав агрегата и обязательный КИП
    if (p.level === 'aggregate') {
      if (p.classCode === 'V' && !has(live, p.id, 'M')) add(p, 'composition', 'warning', 'У вентилятора нет двигателя M');
      if (p.classCode === 'F' && !has(live, p.id, 'PDS')) add(p, 'kip-missing', 'warning', 'У фильтра нет реле перепада PDS');
      if (p.classCode === 'N' && !has(live, p.id, 'EK') && !has(live, p.id, 'TS')) add(p, 'kip-missing', 'warning', 'У водяного нагревателя нет термостата защиты от замерзания TS');
    }
    // Наружный клапан при водяном нагревателе: привод с возвратной пружиной (защита от замерзания;
    // «проверка «привод с возвратной пружиной, если есть N»», таблица автоподбора КИП)
    if (p.level === 'component' && p.classCode === 'M' && owner && owner.classCode === 'K' && /наружн/.test(textOfPos(owner))
      && live.some((x) => x.unitNo === p.unitNo && x.level === 'aggregate' && x.classCode === 'N' && !has(live, x.id, 'EK')) && !hasSpringReturn(p)) {
      add(p, 'spring-return', 'warning', `Привод наружного клапана ${owner.code}: при водяном нагревателе нужен привод с возвратной пружиной, а по модели и параметрам этого не видно`);
    }
    // Атрибуты АЭС: пока не заполнены, позицию не утвердить и не выдать
    if (ctx.project?.nuclear) {
      const missing = NUCLEAR_ATTRS.filter((a) => !nuclearAttrOf(p, byId, a.key, a.alt)).map((a) => a.title);
      if (missing.length) add(p, 'nuclear-attrs', 'error', `У позиции АЭС не заполнено: ${missing.join(', ')}. Неприменимое отметьте словом «нет»`, missing.join(','));
    }
    // Обязательные атрибуты КИП
    const cls = classes.get(p.classCode);
    if (cls?.rule === 'kip' && (!String(p.attrs?.purpose || '').trim() || !String(p.attrs?.signal || '').trim())) {
      add(p, 'kip-attrs', 'warning', 'У прибора КИП не указаны назначение или тип сигнала');
    }
    // Проектный тег: двойники и совпадение с чужим
    if (p.projectTag) {
      const tw = twinsOf(p.projectTag);
      if (tw.positions.length) add(p, 'twin', 'warning', `В проектном теге кириллица, похожая на латиницу. Похоже на: ${tw.suggestion}`, tw.suggestion);
      const holders = ctx.projectTags?.get(internalKeyOf(p.projectTag)) || [];
      if (holders.filter((id) => id !== p.id).length) add(p, 'dup-project-tag', 'error', `Проектный тег ${p.projectTag} стоит ещё у ${holders.filter((id) => id !== p.id).length} позиции`);
    }
    const clash = (ctx.projectTags?.get(internalKeyOf(full)) || []).filter((id) => id !== p.id);
    if (clash.length) add(p, 'clash-project', 'error', `Внутренний тег ${full} совпал с проектным тегом другой позиции`);
    if (ctx.pendingXml?.has(p.id)) add(p, 'xml-pending', 'error', 'XML новее: есть изменения «было → стало», которые никто не смотрел. Утверждать и выдавать нельзя');
    const last = ctx.lastIssued?.get(p.id);
    if (p.status === 'issued' && last && internalKeyOf(last) !== internalKeyOf(p.code)) add(p, 'reissue', 'warning', `Тег менялся после выдачи (был ${last}): документы — к переизданию`, last);
    // Позиции XML без тега — у установки
    if (p.level === 'unit') for (const name of ctx.untagged?.get(p.id) || []) add(p, 'xml-untagged', 'warning', `Пропущена позиция XML: «${name}» без тега`, name);
    // Секция или прибор, для которых нет кода: пока ошибка, установку не утвердить
    if (p.level === 'unit') for (const why of ctx.unknown?.get(p.id) || []) add(p, 'no-code', 'error', why, why);
  }
  // Пропуски номеров у черновиков: есть V01 и V03, нет V02
  const scopes = new Map<string, PositionLike[]>();
  for (const p of positions) {
    if (p.level === 'unit') continue;
    const key = `${p.unitNo}|${pathOwnerKey(p, byId)}|${p.classCode}`;
    (scopes.get(key) || scopes.set(key, []).get(key)!).push(p);
  }
  for (const list of scopes.values()) {
    const used = new Set(list.map((x) => x.seq));
    const max = Math.max(...list.map((x) => x.seq));
    const missing: number[] = [];
    for (let n = 1; n < max; n++) if (!used.has(n)) missing.push(n);
    if (!missing.length) continue;
    const drafts = list.filter((x) => x.status === 'draft');
    if (!drafts.length) continue;
    const top = drafts.sort((a, b) => b.seq - a.seq)[0];
    add(top, 'gap', 'warning', `Пропуск номера: нет ${missing.map((n) => String(n).padStart(2, '0')).join(', ')}. Черновики можно уплотнить`, missing.join(','));
  }
  return out;
}

function pathOwnerKey(p: PositionLike, byId: Map<string, PositionLike>): string {
  if (p.level !== 'component') return 'unit';
  let o = p.parentId ? byId.get(p.parentId) : undefined;
  while (o && o.level === 'component') o = o.parentId ? byId.get(o.parentId) : undefined;
  return o && o.level === 'aggregate' ? o.id : 'unit';
}

/** Сводка «3 ошибки, 7 предупреждений» и что мешает утвердить */
export function summarize(issues: CheckIssue[]): { errors: number; warnings: number; unacked: number; blocking: Set<string> } {
  const blocking = new Set<string>();
  let errors = 0, warnings = 0, unacked = 0;
  for (const i of issues) {
    if (i.severity === 'error') { errors++; blocking.add(i.positionId); } else { warnings++; if (!i.acknowledged) unacked++; }
  }
  return { errors, warnings, unacked, blocking };
}

/**
 * Перенумерация черновиков по ходу воздуха (кнопка «Уплотнить»): трогает только черновики;
 * выданные, утверждённые и снятые номера остаются на месте, черновики занимают свободные
 * номера по порядку. Возвращает «было → станет».
 */
export function planCompaction(positions: PositionLike[], airOrder: Map<string, number>): Array<{ id: string; from: number; to: number }> {
  const byId = new Map(positions.map((p) => [p.id, p]));
  const scopes = new Map<string, PositionLike[]>();
  for (const p of positions) {
    if (p.level === 'unit') continue;
    const key = `${p.unitNo}|${pathOwnerKey(p, byId)}|${p.classCode}`;
    (scopes.get(key) || scopes.set(key, []).get(key)!).push(p);
  }
  const out: Array<{ id: string; from: number; to: number }> = [];
  for (const list of scopes.values()) {
    const fixed = new Set(list.filter((x) => x.status !== 'draft').map((x) => x.seq));
    const drafts = list.filter((x) => x.status === 'draft').sort((a, b) => (airOrder.get(a.id) ?? 0) - (airOrder.get(b.id) ?? 0) || a.seq - b.seq);
    let n = 1;
    for (const d of drafts) {
      while (fixed.has(n)) n++;
      if (d.seq !== n) out.push({ id: d.id, from: d.seq, to: n });
      n++;
    }
  }
  return out;
}
