/**
 * Поиск сверху в «Тегировании» (part2, «Раздел «Тегирование»: экраны»: «Сверху всегда поиск по тегу,
 * тегу проекта, GUID и модели»; «Поиск находит позицию по любому тегу»). Модуль чистый.
 *
 * Где ищется: внутренний тег (короткий U001-V01 и полный 25017-U001-V01), тег проекта, любые прежние
 * обозначения позиции (внутренние псевдонимы, заменённые проектные), GUID позиции и привязанного узла
 * «Оборудования», модель и название из XML. Регистр и пробелы не важны; кириллица-двойники в теге
 * (С, А, Е, Н, К, М, Р, Т, О, Х, В) находятся как латиница — для поиска, данные не меняются.
 */
import { fullTagOf } from './format';

export interface SearchPosition {
  id: string;
  level: string;
  unitNo: number;
  code: string;
  status: string;
  name?: string;
  projectTag?: string | null;
  elementId?: string | null;
  /** Снимок параметров XML («Группа / Ключ» → значение) */
  params?: Record<string, string>;
}
export interface SearchDesignation { positionId: string; scheme: string; value: string; status: string }

export type SearchWhy = 'tag' | 'project' | 'alias' | 'guid' | 'model' | 'name';
export interface SearchHit { positionId: string; why: SearchWhy; value: string; score: number }

export const SEARCH_WHY_TITLE: Record<SearchWhy, string> = {
  tag: 'тег', project: 'тег проекта', alias: 'прежнее обозначение', guid: 'GUID', model: 'модель', name: 'название',
};

const TWINS: Record<string, string> = { С: 'C', А: 'A', Е: 'E', Н: 'H', К: 'K', М: 'M', Р: 'P', Т: 'T', О: 'O', Х: 'X', В: 'B' };
/** Ключ тега для поиска: верхний регистр, без пробелов, двойники кириллицы — латиницей */
export const tagSearchKey = (s: unknown): string => String(s ?? '').toUpperCase().replace(/\s+/g, '').replace(/[САЕНКМРТОХВ]/g, (ch) => TWINS[ch] || ch);
const textKey = (s: unknown): string => String(s ?? '').toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ').trim();

/** Параметры, где лежит модель: «… / Модель», «Марка», «Типоразмер», «Обозначение» */
const MODEL_KEY = /модел|марк|типоразмер|обозначен|исполнен/i;

export function searchPositions(query: string, positions: SearchPosition[], designations: SearchDesignation[], projectCode: string, limit = 50): SearchHit[] {
  const q = String(query ?? '').trim();
  if (q.length < 2) return [];
  const qt = tagSearchKey(q);
  const qx = textKey(q);
  const best = new Map<string, SearchHit>();
  const offer = (positionId: string, why: SearchWhy, value: string, score: number) => {
    const cur = best.get(positionId);
    if (!cur || score > cur.score) best.set(positionId, { positionId, why, value, score });
  };
  // Совпадение тега: целиком — 1, с начала — 0.8, внутри — 0.6
  const tagScore = (value: string): number => {
    const v = tagSearchKey(value);
    if (!v || !qt) return 0;
    return v === qt ? 1 : v.startsWith(qt) ? 0.8 : v.includes(qt) ? 0.6 : 0;
  };
  for (const p of positions) {
    const full = fullTagOf(projectCode, p.code);
    const st = Math.max(tagScore(p.code), tagScore(full));
    if (st) offer(p.id, 'tag', full, st + 0.05);
    if (p.projectTag) { const s = tagScore(p.projectTag); if (s) offer(p.id, 'project', p.projectTag, s + 0.04); }
    const ql = q.toLowerCase();
    if (ql.length >= 4) {
      if (p.id.toLowerCase() === ql || (ql.length >= 6 && p.id.toLowerCase().startsWith(ql))) offer(p.id, 'guid', p.id, 0.95);
      if (p.elementId && (p.elementId.toLowerCase() === ql || (ql.length >= 6 && p.elementId.toLowerCase().startsWith(ql)))) offer(p.id, 'guid', p.elementId, 0.9);
    }
    if (qx.length >= 2) {
      for (const [k, v] of Object.entries(p.params || {})) {
        if (!MODEL_KEY.test(k) || !v) continue;
        if (textKey(v).includes(qx)) offer(p.id, 'model', v, textKey(v) === qx ? 0.7 : 0.5);
      }
      if (p.name && textKey(p.name).includes(qx)) offer(p.id, 'name', p.name, 0.3);
    }
  }
  for (const d of designations) {
    if (!d.value || d.status === 'disputed') continue;
    const s = tagScore(d.value);
    if (!s) continue;
    const current = d.scheme === 'PROJECT' && d.status === 'confirmed';
    offer(d.positionId, current ? 'project' : 'alias', d.value, s + (current ? 0.04 : 0));
  }
  const live = new Map(positions.map((p) => [p.id, p]));
  return [...best.values()]
    .filter((h) => live.has(h.positionId))
    // Снятые позиции — ниже действующих
    .map((h) => (live.get(h.positionId)!.status === 'void' ? { ...h, score: h.score - 0.2 } : h))
    .sort((a, b) => b.score - a.score || (live.get(a.positionId)!.code).localeCompare(live.get(b.positionId)!.code))
    .slice(0, limit);
}
