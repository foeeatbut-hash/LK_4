/**
 * Ввоз позиций из таблицы: сопоставление колонок, разбор существующих тегов,
 * план ввоза. Чтение самого файла — в интерфейсе; сюда приходят строки ячеек.
 */
import type { DictMap, SchemeDef } from './types';
import { parseTag } from './compose';
import { tagKeyOf } from './util';

export type ColumnTarget =
  | { type: 'tag' }
  | { type: 'segment'; key: string }
  | { type: 'attr'; key: string }
  | { type: 'ignore' };

export interface ColumnGuess { column: number; header: string; target: ColumnTarget; confidence: number }

const norm = (s: unknown) => String(s ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
const TAG_WORDS = ['тег', 'tag', 'tagno', 'tagnumber', 'позиция', 'обозначение', 'номерпозиции', 'шифр'];
const NAME_WORDS = ['наименование', 'название', 'описание', 'name', 'description', 'title'];

export function guessColumnMapping(headers: string[], scheme: SchemeDef): ColumnGuess[] {
  const used = new Set<string>();
  return headers.map((h, column) => {
    const n = norm(h);
    let target: ColumnTarget = { type: 'ignore' };
    let confidence = 0;
    if (!n) return { column, header: h, target, confidence };
    if (TAG_WORDS.includes(n)) { target = { type: 'tag' }; confidence = 0.95; }
    else {
      const seg = scheme.segments.find((s) => !used.has(s.key) && (norm(s.key) === n || norm(s.label) === n));
      if (seg) { target = { type: 'segment', key: seg.key }; confidence = 0.9; used.add(seg.key); }
      else if (NAME_WORDS.includes(n)) { target = { type: 'attr', key: 'name' }; confidence = 0.8; }
      else {
        const part = scheme.segments.find((s) => !used.has(s.key) && s.kind !== 'fixed' && (norm(s.label).includes(n) || (n.length > 3 && n.includes(norm(s.label)))));
        if (part) { target = { type: 'segment', key: part.key }; confidence = 0.5; used.add(part.key); }
      }
    }
    return { column, header: h, target, confidence };
  });
}

export interface ParsedExisting {
  tag: string;
  ok: boolean;
  ambiguous: boolean;
  values: Record<string, string>;
  problem?: string;
}

/** Разобрать существующие теги по схеме; неразобранные — с причиной */
export function parseExistingTags(scheme: SchemeDef, dicts: DictMap, tags: string[], opts: { date?: string } = {}): { parsed: ParsedExisting[]; unparsable: ParsedExisting[] } {
  const parsed: ParsedExisting[] = tags.map((tag) => {
    const r = parseTag(scheme, tag, dicts, opts);
    const best = r.candidates[0];
    if (r.ok && best) return { tag, ok: true, ambiguous: r.ambiguous, values: best.values };
    const issue = (best?.issues || r.issues).find((i) => i.severity === 'error');
    return { tag, ok: false, ambiguous: r.ambiguous, values: best?.values || {}, problem: issue?.message || 'не разобран' };
  });
  return { parsed, unparsable: parsed.filter((p) => !p.ok) };
}

export type ImportAction = 'create' | 'update' | 'skip' | 'error';

export interface ImportRow {
  line: number;
  action: ImportAction;
  tag: string;
  values: Record<string, string>;
  attrs: Record<string, string>;
  problems: string[];
  /** тег разобран по схеме; иначе позиция заводится с исключением или не заводится */
  parsed: boolean;
  dupInFile?: number[];
}

export interface ImportPlan {
  rows: ImportRow[];
  counts: Record<ImportAction, number>;
  unparsable: number;
}

/** План ввоза: ничего не пишет. existingKeys — ключи тегов, уже заведённых на стенде */
export function planImport(
  rows: string[][],
  mapping: ColumnGuess[] | Array<{ column: number; target: ColumnTarget }>,
  scheme: SchemeDef,
  dicts: DictMap,
  existing: Map<string, string> = new Map(),
  opts: { date?: string; skipHeader?: boolean } = {},
): ImportPlan {
  const out: ImportRow[] = [];
  const seen = new Map<string, number>();
  const start = opts.skipHeader === false ? 0 : 1;
  rows.slice(start).forEach((cells, i) => {
    const line = i + start + 1;
    if (!cells.some((c) => String(c ?? '').trim())) return;
    const values: Record<string, string> = {};
    const attrs: Record<string, string> = {};
    let tag = '';
    for (const m of mapping) {
      const v = String(cells[m.column] ?? '').trim();
      if (!v) continue;
      if (m.target.type === 'tag') tag = v;
      else if (m.target.type === 'segment') values[m.target.key] = v;
      else if (m.target.type === 'attr') attrs[m.target.key] = v;
    }
    const problems: string[] = [];
    let parsed = false;
    if (tag) {
      const r = parseTag(scheme, tag, dicts, { date: opts.date });
      const best = r.candidates[0];
      if (r.ok && best) {
        parsed = true;
        for (const [k, v] of Object.entries(best.values)) {
          if (values[k] && values[k].toUpperCase() !== v.toUpperCase()) problems.push(`Колонка «${k}» (${values[k]}) расходится с тегом (${v})`);
          else values[k] = v;
        }
        if (r.ambiguous) problems.push('Разбор неоднозначен: несколько вариантов');
      } else problems.push(best?.issues.find((x) => x.severity === 'error')?.message || 'Тег не разобран по схеме');
    } else if (!Object.keys(values).length) problems.push('Нет ни тега, ни значений сегментов');
    if (/^\d+$/.test(tag) && tag.length < 3) problems.push('Возможна потеря ведущих нулей в xlsx');
    let action: ImportAction = problems.some((p) => !p.startsWith('Колонка') && !p.startsWith('Разбор') && !p.startsWith('Возможна')) ? 'error' : 'create';
    const key = tagKeyOf(tag, scheme.uniqueness);
    let dupInFile: number[] | undefined;
    if (tag) {
      if (seen.has(key)) { dupInFile = [seen.get(key)!]; problems.push(`Дубль строки ${seen.get(key)} в файле`); action = 'error'; }
      else seen.set(key, line);
      if (existing.has(key)) { action = action === 'error' ? 'error' : 'update'; }
    }
    out.push({ line, action, tag, values, attrs, problems, parsed, ...(dupInFile ? { dupInFile } : {}) });
  });
  const counts: Record<ImportAction, number> = { create: 0, update: 0, skip: 0, error: 0 };
  for (const r of out) counts[r.action]++;
  return { rows: out, counts, unparsable: out.filter((r) => r.tag && !r.parsed).length };
}

/** Разбор csv: кавычки, разделитель «;» или «,» или табуляция по первой строке */
export function parseCsv(text: string): string[][] {
  const clean = text.replace(/^﻿/, '');
  const first = clean.split(/\r?\n/, 1)[0] || '';
  const sep = [';', '\t', ','].map((s) => ({ s, n: first.split(s).length })).sort((a, b) => b.n - a.n)[0].s;
  const rows: string[][] = [];
  let row: string[] = [], cell = '', q = false;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (q) {
      if (ch === '"') { if (clean[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === sep) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && clean[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}
