/** Справочники: поиск кода с учётом псевдонимов, периодов и замен; проверка самого справочника. */
import type { DictItem, Dictionary, Issue } from './types';
import { levenshtein } from './util';

export interface CodeLookup {
  item: DictItem | null;
  /** Как найден: сам код, псевдоним или замена */
  via: 'code' | 'alias' | 'replaced' | 'none';
  /** Состояние найденного кода на дату */
  state: 'ok' | 'deprecated' | 'retired' | 'expired' | 'notyet' | 'unknown';
  /** Итоговый код, к которому надо привести ввод */
  code: string;
}

const norm = (s: string) => String(s ?? '').trim().toUpperCase();

export function findItem(dict: Dictionary, input: string): { item: DictItem; via: 'code' | 'alias' } | null {
  const k = norm(input);
  if (!k) return null;
  for (const it of dict.items) if (norm(it.code) === k) return { item: it, via: 'code' };
  for (const it of dict.items) if ((it.aliases || []).some((a) => norm(a) === k)) return { item: it, via: 'alias' };
  return null;
}

/** Развернуть цепочку замен A→B→C до конца; цикл — null */
export function followReplaced(dict: Dictionary, item: DictItem): DictItem | null {
  const seen = new Set<string>([norm(item.code)]);
  let cur = item;
  while (cur.replacedBy) {
    const next = findItem(dict, cur.replacedBy)?.item;
    if (!next) return cur;
    if (seen.has(norm(next.code))) return null;
    seen.add(norm(next.code));
    cur = next;
  }
  return cur;
}

export function lookupCode(dict: Dictionary | undefined, input: string, date?: string, opts: { followReplaced?: boolean } = {}): CodeLookup {
  const none: CodeLookup = { item: null, via: 'none', state: 'unknown', code: String(input ?? '').trim() };
  if (!dict) return none;
  const hit = findItem(dict, input);
  if (!hit) return none;
  let item = hit.item;
  let via: CodeLookup['via'] = hit.via;
  if (opts.followReplaced && item.replacedBy) {
    const next = followReplaced(dict, item);
    if (next && next !== item) { item = next; via = 'replaced'; }
  }
  let state: CodeLookup['state'] = 'ok';
  if (item.status === 'retired') state = 'retired';
  else if (item.status === 'deprecated') state = 'deprecated';
  if (date) {
    if (item.validTo && date > item.validTo) state = 'expired';
    else if (item.validFrom && date < item.validFrom) state = 'notyet';
  }
  return { item, via, state, code: item.code };
}

/** Ближайшие коды для подсказки «возможно, имелось в виду» */
export function nearest(dict: Dictionary | undefined, input: string, n = 3): DictItem[] {
  if (!dict) return [];
  const k = norm(input);
  return dict.items
    .map((it) => ({ it, d: levenshtein(norm(it.code), k) }))
    .filter((x) => x.d <= Math.max(1, Math.floor(k.length / 2)))
    .sort((a, b) => a.d - b.d)
    .slice(0, n)
    .map((x) => x.it);
}

/** Проверка справочника: повторы, родители, циклы, замены */
export function validateDictionary(dict: Dictionary): Issue[] {
  const out: Issue[] = [];
  const err = (code: string, message: string, value?: string) => out.push({ code, severity: 'error', message, value });
  const seen = new Map<string, string>();
  for (const it of dict.items) {
    const k = norm(it.code);
    if (!k) { err('dict-empty-code', 'У записи справочника нет кода'); continue; }
    if (seen.has(k)) err('dict-duplicate', `Код «${it.code}» повторяется (в том числе без учёта регистра)`, it.code);
    seen.set(k, it.code);
  }
  for (const it of dict.items) {
    if (it.parent && !seen.has(norm(it.parent))) err('dict-parent-missing', `Родитель «${it.parent}» кода «${it.code}» не найден`, it.code);
    if (it.replacedBy && !seen.has(norm(it.replacedBy))) err('dict-replaced-missing', `Замена «${it.replacedBy}» для «${it.code}» не найдена`, it.code);
    if (it.validFrom && it.validTo && it.validFrom > it.validTo) err('dict-period', `У кода «${it.code}» конец периода раньше начала`, it.code);
    for (const a of it.aliases || []) {
      if (dict.items.some((x) => x !== it && norm(x.code) === norm(a))) err('dict-alias-clash', `Псевдоним «${a}» кода «${it.code}» совпадает с другим кодом`, a);
    }
  }
  for (const it of dict.items) {
    const chain = new Set<string>([norm(it.code)]);
    let cur: DictItem | undefined = it;
    while (cur?.parent) {
      const parentCode: string = cur.parent;
      cur = dict.items.find((x) => norm(x.code) === norm(parentCode));
      if (!cur) break;
      if (chain.has(norm(cur.code))) { err('dict-parent-cycle', `Цикл родителей на коде «${it.code}»`, it.code); break; }
      chain.add(norm(cur.code));
    }
    if (it.replacedBy && followReplaced(dict, it) === null) err('dict-replaced-cycle', `Цикл замен на коде «${it.code}»`, it.code);
  }
  return out;
}

/** Потомки кода (для иерархического просмотра и выбора по уровню) */
export function childrenOf(dict: Dictionary, code: string): DictItem[] {
  return dict.items.filter((x) => x.parent && norm(x.parent) === norm(code));
}

/** Разбор вставленного из буфера текста: «код ⇥ название ⇥ English ⇥ родитель» */
export function parsePastedItems(text: string): { items: DictItem[]; skipped: Array<{ line: number; reason: string }> } {
  const items: DictItem[] = [];
  const skipped: Array<{ line: number; reason: string }> = [];
  const seen = new Set<string>();
  text.split(/\r?\n/).forEach((raw, i) => {
    if (!raw.trim()) return;
    const cells = raw.split('\t').map((c) => c.trim());
    const code = cells[0];
    if (!code) { skipped.push({ line: i + 1, reason: 'пустой код' }); return; }
    if (seen.has(norm(code))) { skipped.push({ line: i + 1, reason: `дубль кода «${code}»` }); return; }
    seen.add(norm(code));
    items.push({ code, name: cells[1] || '', ...(cells[2] ? { nameEn: cells[2] } : {}), ...(cells[3] ? { parent: cells[3] } : {}) });
  });
  return { items, skipped };
}
