/**
 * Пакет реестра проектировщика (specs/tagging-design-part2.md, «Пакет импорта: реестры, ревизии,
 * права, история, откат»): чистые правила без базы.
 *
 *  • реестр — поток ревизий одного источника; ревизию и «полный / частичный» LKIN угадывает по
 *    имени файла, человек поправляет;
 *  • каждая строка новой ревизии получает «что поменялось» против последней применённой ревизии
 *    того же реестра: без изменений, новый, переименован, перенос, снят, нет пары, спорный;
 *  • снятие осторожное: частичный объём или больше 5 % — по умолчанию «Оставить до ответа»,
 *    полный реестр снимает больше 20 % — стоп, дальше только с комментарием;
 *  • маска проектных тегов — набор форм тега по образцу реестра (буква → A, цифра → 9,
 *    разделители как есть). Допущение: в документе маска — «схема проекта», её устройство не
 *    описано; форма тега — самый простой способ узнать «не ту маску» (меньше 80 % строк по ней).
 */
import { compareKey } from './registryImport';

export const WITHDRAW_SOFT = 0.05;
export const WITHDRAW_STOP = 0.2;
export const MASK_MIN_SHARE = 0.8;
/** Блокировка пакета: через столько часов без действий другой может «Продолжить за него» */
export const LOCK_HOURS = 8;

export type RowChange = 'same' | 'new' | 'renamed' | 'moved' | 'withdrawn' | 'nopair' | 'disputed' | 'second-source' | 'foreign' | 'skipped' | '';

export const CHANGE_TITLE: Record<string, string> = {
  same: 'без изменений', new: 'новый', renamed: 'переименован', moved: 'перенос или обмен', withdrawn: 'снят в реестре',
  nopair: 'нет пары', disputed: 'спорный', 'second-source': 'второй источник', foreign: 'вне нашей поставки', skipped: 'пропущено', '': '',
};

/**
 * Решения по строке. Четыре для любой строки (Принять, Другая позиция — это «Принять» с другой
 * позицией, Не наше, Вопрос) + «Создать кандидата» для тега без позиции + «Снять / Оставить до
 * ответа» для снятого тега. Прежние значения (Отклонить, Спорный, Отложить) остаются у старых пакетов.
 */
export const DECISION_TITLE: Record<string, string> = {
  proposed: 'Не решено', accepted: 'Принять', foreign: 'Не наше', question: 'Вопрос', create: 'Создать кандидата',
  withdraw: 'Снять', keep: 'Оставить до ответа', same: 'Без изменений',
  rejected: 'Отклонено', disputed: 'Спорный', deferred: 'Отложено',
};
export const NEW_DECISIONS = ['proposed', 'accepted', 'foreign', 'question', 'create', 'withdraw', 'keep'] as const;
export const OLD_DECISIONS = ['rejected', 'disputed', 'deferred'] as const;

/** Ответы проектировщика в «Запросе» */
export const ANSWERS: Array<{ value: 'agree' | 'next-rev' | 'disagree'; label: string }> = [
  { value: 'agree', label: 'согласен' }, { value: 'next-rev', label: 'исправим в следующей ревизии' }, { value: 'disagree', label: 'не согласен' },
];
export function answerOf(text: unknown): 'agree' | 'next-rev' | 'disagree' | '' {
  const s = String(text ?? '').trim().toLowerCase().replace(/ё/g, 'е');
  if (!s) return '';
  if (/^не\s*соглас/.test(s)) return 'disagree';
  if (/исправ|следующ|next/.test(s)) return 'next-rev';
  if (/^соглас|^да$|^agree/.test(s)) return 'agree';
  return '';
}

// ── Ревизия и объём из имени файла ─────────────────────────────────────

/** «Реестр_ОВ_revB.xlsx» → B, «KKS_ред2.xlsx» → 2, «… rev. C1» → C1; не нашли — пусто */
export function revisionFromFileName(name: string): string {
  const base = String(name || '').replace(/\.[^.]+$/, '');
  const m = /(?:^|[^a-zа-я])(?:rev|ред|изм|ревизия|r)\.?\s*[-_]?\s*([a-z]{1,2}\d{0,2}|\d{1,3})(?![a-zа-я])/i.exec(base);
  return m ? m[1].toUpperCase() : '';
}
export function scopeFromFileName(name: string): 'full' | 'partial' {
  return /частич|partial|выборк|только|дополн/i.test(String(name || '')) ? 'partial' : 'full';
}

/** Порядок ревизий: буквы A…Z, AA…; после букв — цифры 0, 1, 2 (как ревизии документов). Неизвестное — 0 */
export function revisionRank(rev: string): number {
  const s = String(rev || '').trim().toUpperCase();
  if (!s) return 0;
  if (/^\d+$/.test(s)) return 100000 + Number(s);
  const m = /^([A-Z]{1,2})(\d{0,2})$/.exec(s);
  if (!m) return 0;
  const letters = m[1].split('').reduce((n, ch) => n * 27 + (ch.charCodeAt(0) - 64), 0);
  return letters * 100 + (m[2] ? Number(m[2]) : 0);
}
/** <0 — a старше b, 0 — та же или нельзя сравнить, >0 — a новее */
export function compareRevision(a: string, b: string): number {
  const ra = revisionRank(a), rb = revisionRank(b);
  if (!ra || !rb) return 0;
  return ra - rb;
}

// ── Маска проектных тегов ─────────────────────────────────────────────

export function shapeOf(tag: string): string {
  return compareKey(tag).replace(/[A-Z]/g, 'A').replace(/\d/g, '9');
}
/** Маска по образцу: формы, на которые приходится хотя бы 2 % тегов (не больше 30 форм) */
export function maskFromTags(tags: string[]): string[] {
  const n = new Map<string, number>();
  for (const t of tags) { if (!t) continue; const s = shapeOf(t); n.set(s, (n.get(s) || 0) + 1); }
  const total = [...n.values()].reduce((a, b) => a + b, 0);
  return [...n.entries()].filter(([, c]) => c >= Math.max(1, total * 0.02)).sort((a, b) => b[1] - a[1]).slice(0, 30).map(([s]) => s);
}
export function maskShare(tags: string[], shapes: string[]): number {
  const list = tags.filter(Boolean);
  if (!list.length || !shapes.length) return list.length ? 0 : 1;
  const set = new Set(shapes);
  return list.filter((t) => set.has(shapeOf(t))).length / list.length;
}

// ── Снятие ────────────────────────────────────────────────────────────

export function withdrawPolicy(input: { scope: 'full' | 'partial' | ''; withdrawn: number; owned: number }): { share: number; defaultDecision: 'withdraw' | 'keep'; stop: boolean } {
  const share = input.owned ? input.withdrawn / input.owned : 0;
  const careful = input.scope !== 'full' || share > WITHDRAW_SOFT;
  return { share, defaultDecision: careful ? 'keep' : 'withdraw', stop: input.scope === 'full' && share > WITHDRAW_STOP };
}

/** Входит ли позиция в объявленный объём частичной присылки */
export function inScope(pos: { unitNo: number; level: string }, scope: 'full' | 'partial' | '', scopeDef: { units?: number[]; levels?: string[] }): boolean {
  if (scope !== 'partial') return true;
  if (scopeDef.units?.length && !scopeDef.units.includes(pos.unitNo)) return false;
  if (scopeDef.levels?.length && !scopeDef.levels.includes(pos.level)) return false;
  return !!(scopeDef.units?.length || scopeDef.levels?.length);
}

// ── Что поменялось в строке ───────────────────────────────────────────

export interface Holder { positionId: string; registryId: string | null }

/**
 * Строка новой ревизии против того, что уже стоит: `holder` — позиция, у которой этот проектный
 * тег действует сейчас (и реестр-владелец), `currentTag` — действующий тег предложенной позиции.
 */
export function classifyRow(input: {
  skip?: string; rule: string; positionId: string | null; registryId: string | null; holder?: Holder | null;
  currentTag?: string; tag: string; foreign?: boolean; maskChanged?: boolean;
}): { change: RowChange; color?: 'green' | 'yellow' | 'red' | 'gray'; decision?: string; why?: string } {
  if (input.skip === 'dup' || input.skip === 'multi') return { change: 'disputed', color: 'red' };
  if (input.skip) return { change: 'skipped', color: 'gray' };
  if (input.rule === 'is-internal') return { change: 'disputed', color: 'red' };
  if (input.foreign) return { change: 'foreign', color: 'gray', decision: 'foreign', why: 'Вне нашей поставки: так решили по прошлой ревизии' };
  const h = input.holder;
  if (h && input.positionId && h.positionId === input.positionId) {
    if (h.registryId && input.registryId && h.registryId !== input.registryId) return { change: 'second-source', color: 'gray', decision: 'accepted', why: 'Тот же тег у той же позиции из другого реестра: второй источник' };
    return { change: 'same', color: 'gray', decision: 'same', why: 'Без изменений: этот тег уже стоит на позиции' };
  }
  if (h && h.registryId && input.registryId && h.registryId !== input.registryId) return { change: 'disputed', color: 'red', why: 'Спорный: два источника — тег уже стоит на другой позиции из другого реестра' };
  if (!input.positionId) return { change: 'nopair', color: 'red' };
  if (h) return { change: 'moved', color: 'yellow', why: 'Тег сейчас у другой позиции: перенос или обмен — только решение человека' };
  if (input.currentTag && compareKey(input.currentTag) !== compareKey(input.tag)) return { change: 'renamed', color: 'yellow', why: `У позиции был тег ${input.currentTag}: новый станет основным, прежний — псевдонимом` };
  return { change: 'new', color: input.maskChanged ? 'yellow' : undefined };
}

/** Строка ещё ждёт решения человека («Осталось решить») */
export function needsDecision(r: { decision: string; color: string; change?: string }): boolean {
  return r.decision === 'proposed' && r.color !== 'gray';
}
