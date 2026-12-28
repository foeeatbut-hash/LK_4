/**
 * Теги проекта: ставятся по правилу, по списку или приходят вместе с позицией.
 * Утверждённое, выданное и сопоставленное человеком правило не трогает.
 */
import { alike, CLASSES, COMMON, depthOf, hasCyrillic, latin, letterOf, pad, parentCode } from './classes.js';
import { TOP_PARTS, UNIT_KINDS, type ListLine, type PartRule, type ProjectTagRules, type TagSettings } from './settings.js';
import { unitKind } from './names.js';
import type { TagRow } from './types.js';

/** Код, как он виден в теге компании: у отдельных единиц буква своя в каждом проекте */
export const shownCode = (code: string, letters: TagSettings['letters']): string =>
  (/^[VKZ]\d{4}/.test(code) ? letters[code[0] as 'V'] + code.slice(1) : code);

/** Каким правилом тегируется позиция; пусто, если тега проекта ей не положено */
export function partKey(r: Pick<TagRow, 'code' | 'state' | 'kind' | 'name'>): string {
  if (r.state === 'void' || r.code === COMMON) return '';
  if (r.code.includes('-')) return letterOf(r.code);
  return r.code[0] === 'U' ? unitKind(`${r.kind} ${r.name}`) : `S${r.code[0]}`;
}
export function partRule(p: ProjectTagRules, key: string): PartRule {
  return { on: !p.company, letters: CLASSES[key] ? key : '', from: 1, step: 1, digits: 2, whole: false, ...TOP_PARTS[key]?.rule, ...p.parts[key] };
}
/** Тег из списка с кодом проекта впереди, если проект этого просит */
export const withProject = (p: ProjectTagRules, tag: string, prefix: string): string => {
  const t = tag.trim();
  return !t || !p.code || t.startsWith(prefix) ? t : prefix + t;
};

export interface ListMatch { row?: TagRow; byOrder?: boolean; waits?: boolean; problem?: string }
/**
 * Чья это строка списка. Установка находится по обозначению из расчёта, по нашему коду или по самому тегу;
 * элемент по своей установке, типу и порядку. Если число одинаковых не сошлось, решает человек.
 */
export function matchList(rows: readonly TagRow[], s: TagSettings, prefix: string): Map<ListLine, ListMatch> {
  const at = new Map<string, TagRow>(), byNick = new Map<string, string>(), kids = new Map<string, string[]>();
  const tops = new Map<string, ListLine>(), sib = new Map<string, ListLine[]>(), out = new Map<ListLine, ListMatch>();
  const into = <T,>(m: Map<string, T[]>, k: string, v: T) => { const a = m.get(k); if (a) a.push(v); else m.set(k, [v]); };
  for (const r of rows) {
    if (r.state === 'void') continue;
    const c = shownCode(r.code, s.letters), part = c.split('-');
    at.set(c, r);
    if (part.length === 1) { if (r.nick) byNick.set(alike(r.nick), c); } else if (part.length === 2) into(kids, `${part[0]}|${letterOf(r.code)}`, c);
  }
  kids.forEach((v) => v.sort());
  for (const a of s.project.list) {
    if (!a.parent) { if (!tops.has(a.tag)) tops.set(a.tag, a); } else if (!a.part && a.letter) into(sib, `${a.parent}|${a.letter}`, a);
  }
  sib.forEach((v) => v.sort((x, y) => (x.tag < y.tag ? -1 : 1)));
  const unit = (a: ListLine): string => {
    const u = (a.unit || a.tag).trim();
    if (!u) return '';
    const known = byNick.get(alike(u));
    if (known) return known;
    const q = u.toUpperCase(), z = prefix && q.startsWith(prefix) ? q.slice(prefix.length) : q;
    return at.has(z) ? z : '';
  };
  for (const a of s.project.list) {
    const part = a.part.trim().toUpperCase(), top = a.parent ? tops.get(a.parent) : a, u = top ? unit(top) : '';
    if (!u) { out.set(a, { waits: true }); continue; }
    if (!a.parent || part) {
      const row = at.get(part ? `${u}-${part}` : u);
      out.set(a, row ? { row } : { problem: `В установке нет ${part}` });
      continue;
    }
    if (!a.letter) { out.set(a, { problem: 'Тип не узнан, впишите элемент' }); continue; }
    const have = kids.get(`${u}|${a.letter}`) ?? [], need = sib.get(`${a.parent}|${a.letter}`) ?? [];
    out.set(a, !have.length ? { problem: 'В расчёте нет такого элемента' }
      : have.length !== need.length ? { problem: `В расчёте ${have.length}, в списке ${need.length}, впишите элемент` }
        : { row: at.get(have[need.indexOf(a)]), byOrder: have.length > 1 });
  }
  return out;
}

/**
 * Ставит теги проекта там, где их нет, и возвращает прежний массив, если менять нечего.
 * `again`: правило поменяли, черновики пересчитываются заново.
 */
export function fillProjectTags(rows: readonly TagRow[], s: TagSettings, prefix: string, again = false): TagRow[] {
  const p = s.project, solo = !p.company, out = rows.slice() as TagRow[];
  let changed = 0;
  const put = (i: number, o: Partial<TagRow>) => { out[i] = { ...out[i], ...o }; changed++; };
  const clear = { proj: '', origin: '' as const, ruleKind: '', rulePrefix: '', ruleNumber: 0 };
  rows.forEach((r, i) => {
    if (r.origin && r.origin !== 'hand' && r.state === 'draft' && (again || r.origin === 'rule' && r.ruleKind !== partKey(r))) put(i, clear);
  });
  const taken = new Set<string>(), last = new Map<string, number>(), at = new Map<string, number>();
  out.forEach((r, i) => {
    if (r.proj) taken.add(r.proj);
    if (r.state !== 'void') { at.set(r.code, i); if (!solo) taken.add(prefix + shownCode(r.code, s.letters)); }
    if (r.ruleNumber) last.set(r.rulePrefix, Math.max(last.get(r.rulePrefix) ?? 0, r.ruleNumber));
  });
  // Тег сняли вручную: правило его не возвращает
  const free = (r: TagRow) => !r.proj && r.origin !== 'hand' && r.state !== 'out' && r.state !== 'void';
  const give = (i: number, tag: string, o: Partial<TagRow>) => { taken.add(tag); put(i, { ...clear, proj: tag, ...o }); };

  out.forEach((r, i) => {
    if (!r.brought || !free(r)) return;
    const t = withProject(p, latin(r.brought), prefix);
    if (!taken.has(t) && !hasCyrillic(t)) give(i, t, { origin: 'src' });
  });
  if (p.mode === 'list') {
    const found = matchList(out, s, prefix);
    for (const a of p.list) {
      const t = withProject(p, a.tag, prefix), row = found.get(a)?.row, i = row ? at.get(row.code) : undefined;
      if (t && i !== undefined && !taken.has(t) && !hasCyrillic(t) && free(out[i])) give(i, t, { origin: 'list' });
    }
  }
  if (p.mode === 'rule' || p.mode === 'list' && p.rest || solo) {
    const order = out.map((r, i) => [r.code, i] as const).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    for (const [code, i] of order) {
      const r = out[i], key = free(r) ? partKey(r) : '';
      if (!key) continue;
      const d = partRule(p, key), head = p.code ? prefix : '', byFile = !!UNIT_KINDS[key] && p.unit === 'file';
      if (!d.on || !d.letters && !byFile) continue;
      if (byFile) {
        const n = latin(r.nick).trim(), t = head + n;
        if (n && !taken.has(t) && !hasCyrillic(t)) give(i, t, { origin: 'rule', ruleKind: key, rulePrefix: 'file' });
        continue;
      }
      let start = head + d.letters + p.sep;
      if (!d.whole && code.includes('-')) {
        const up = out[at.get(parentCode(code)) ?? -1];
        const base = up?.proj || (solo ? '' : prefix + shownCode(parentCode(code), s.letters));
        if (!base) continue; // без тега установки у детали нет начала
        // Деталь агрегата в схеме KKS отделяется дефисом: …_KN01-M01
        start = base + (p.partSep === '_' && depthOf(code) > 2 ? '-' : p.partSep) + d.letters;
      }
      let n = Math.max(last.get(start) ?? 0, d.from - d.step), t: string;
      do { n += d.step; t = start + pad(n, d.digits); } while (taken.has(t));
      last.set(start, n);
      give(i, t, { origin: 'rule', ruleKind: key, rulePrefix: start, ruleNumber: n });
    }
  }
  return changed ? out : rows as TagRow[];
}

/** Чужой список: таблица Excel в строки списка. Столбцы находим по заголовкам, состав установки по коду и по номеру строки. */
export function readListTable(table: unknown[][]): ListLine[] {
  const cell = (r: unknown[], i: number): string => (i < 0 ? '' : String(r[i] ?? '').replace(/\s+/g, ' ').trim());
  const code = (t: string): string => latin(t).replace(/\s+/g, '');
  const head = table.slice(0, 30).findIndex((r) => r.some((c) => /kks|^тег|^tag/i.test(String(c ?? '').trim())));
  const titles = head < 0 ? [] : Array.from(table[head], (c) => String(c ?? '').replace(/\s+/g, ' ').trim());
  const col = (re: RegExp) => titles.findIndex((c) => re.test(c));
  let ct = col(/kks|^тег|^tag/i), cn = col(/^наименован|^name/i), no = col(/п\/п|^№/i), cu = col(/^установк|^обозначен/i), ce = col(/^элемент|^внутри/i);
  if (head < 0) {
    const width = Math.max(0, ...table.map((r) => r.length));
    const hits = Array.from({ length: width }, (_, i) => table.filter((r) => /^\d{2}[A-Z]{3}\d{2}[A-Z]{2}\d{3}/.test(code(cell(r, i)))).length);
    const best = hits.indexOf(Math.max(0, ...hits));
    if (width > 3 && hits[best]) { ct = best; cn = best + 1; no = best ? 0 : -1; } else { ct = 0; cu = 1; ce = 2; cn = 3; }
  }
  const lines: Array<[ListLine, string]> = [], byNumber = new Map<string, string>(), has = new Set<string>();
  for (const r of table.slice(head + 1)) {
    const tag = code(cell(r, ct));
    if (!tag || !/[A-ZА-ЯЁ]/.test(tag) || has.has(tag) || /KKS|^ТЕГ/.test(tag)) continue;
    has.add(tag);
    const n = cell(r, no);
    if (n) byNumber.set(n, tag);
    lines.push([{ tag, unit: cell(r, cu), part: cell(r, ce).toUpperCase(), name: cell(r, cn).split(' / ')[0].replace(/,? в составе:?$/i, '') }, n]);
  }
  return lines.map(([a, n]) => {
    if (a.unit) return a;
    const cut = a.tag.lastIndexOf('_'), up = cut > 0 ? a.tag.slice(0, cut) : '';
    const parent = up && has.has(up) ? up : /\.\d+$/.test(n) ? byNumber.get(n.replace(/\.\d+$/, '')) ?? '' : '';
    if (!parent || parent === a.tag) return a;
    const letter = letterByName(a);
    // Наружный или внутренний блок со своим кодом стоит отдельно; частью установки остаются шкафы, частотники, клапаны
    if (cut < 0 && (!letter || /^\d*[A-Z]+\d+A[HCP]\d/.test(a.tag))) return a;
    return { ...a, parent, ...(letter ? { letter } : {}) };
  });
}
const NAME_LETTERS: Array<[RegExp, string]> = [
  [/утилизатор|рекуперат|ротор/, 'R'], [/шкаф|щит/, 'A'], [/частот/, 'UZ'], [/фильтр/, 'F'], [/клапан|заслон/, 'K'], [/охладит|испарит/, 'X'],
  [/нагреват|калорифер/, 'N'], [/шумоглуш/, 'G'], [/увлажн/, 'Y'], [/вентилятор/, 'V'], [/насос/, 'P'],
];
const KKS_LETTERS: Record<string, string> = { KT: 'F', KN: 'V', KA: 'K', KC: 'X', E: 'N', KD: 'G', KM: 'Y', GH: 'A', GX: 'UZ' };
export function letterByName(a: Pick<ListLine, 'tag' | 'name'>): string {
  const n = a.name.toLowerCase().replace(/^b/, 'в');
  return NAME_LETTERS.find(([re]) => re.test(n))?.[1] ?? KKS_LETTERS[/(?:_-?|\d)([A-Z]+)\d+[A-Z]?$/.exec(a.tag)?.[1] ?? ''] ?? '';
}
/** Строки, скопированные из Excel: ячейки с переносами приходят в кавычках */
export function cellsOf(text: string): string[][] {
  const out: string[][] = [[]];
  let c = '', quoted = false;
  const end = () => { out[out.length - 1].push(c); c = ''; };
  for (let i = 0; i < text.length; i++) {
    const x = text[i];
    if (quoted) { if (x !== '"') c += x; else if (text[i + 1] === '"') { c += x; i++; } else quoted = false; }
    else if (x === '"' && !c) quoted = true;
    else if (x === '\t' || x === ';') end();
    else if (x === '\n') { end(); out.push([]); }
    else if (x !== '\r') c += x;
  }
  end();
  return out.filter((r) => r.some((y) => y.trim()));
}
/** Новая версия списка заменяет строки с тем же тегом; указанное человеком остаётся */
export function mergeList(was: readonly ListLine[], fresh: readonly ListLine[]): ListLine[] {
  const at = new Map(was.map((a, i) => [a.tag, i])), out = was.slice();
  for (const a of fresh) {
    const i = a.tag ? at.get(a.tag) : undefined;
    if (i === undefined) out.push(a); else out[i] = { ...a, unit: a.unit || out[i].unit, part: a.part || out[i].part };
  }
  return out;
}
