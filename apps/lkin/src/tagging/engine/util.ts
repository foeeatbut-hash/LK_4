/** Мелочи ядра: отпечаток, регистр, двойники букв, чтение условий. Без зависимостей. */
import type { CaseMode, Cond, Segment, SchemeDef } from './types';

/** Канонический JSON: ключи по алфавиту, чтобы отпечаток не зависел от порядка записи */
export function canonicalJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(',')}]`;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`).join(',')}}`;
  }
  return JSON.stringify(v) ?? 'null';
}

/** Отпечаток для сравнения и целостности (не криптографический): cyrb53, 14 знаков */
export function checksum(v: unknown): string {
  const s = typeof v === 'string' ? v : canonicalJson(v);
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, '0');
}

export const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));

export function applyCase(s: string, c: CaseMode): string {
  return c === 'upper' ? s.toUpperCase() : c === 'lower' ? s.toLowerCase() : s;
}

export const segCase = (scheme: SchemeDef, seg: Segment): CaseMode => seg.case ?? scheme.case;

/** Кириллица, похожая на латиницу: частая причина «одинаковых» тегов, которые не совпадают */
const HOMOGLYPHS: Record<string, string> = {
  А: 'A', В: 'B', Е: 'E', К: 'K', М: 'M', Н: 'H', О: 'O', Р: 'P', С: 'C', Т: 'T', Х: 'X', У: 'Y',
  а: 'a', е: 'e', о: 'o', р: 'p', с: 'c', х: 'x', у: 'y',
};
export const hasHomoglyph = (s: string): boolean => /[A-Za-z0-9]/.test(s) && [...s].some((ch) => ch in HOMOGLYPHS);
export const latinize = (s: string): string => [...s].map((ch) => HOMOGLYPHS[ch] ?? ch).join('');

/** Ключ уникальности: без регистра (если не различается), без крайних пробелов, NFC */
export function tagKeyOf(tag: string, opts: { caseSensitive?: boolean; ignoreSeparators?: boolean } = {}): string {
  let s = String(tag ?? '').normalize('NFC').trim();
  if (!opts.caseSensitive) s = s.toUpperCase();
  if (opts.ignoreSeparators) s = s.replace(/[\s.\-/_]/g, '');
  return s;
}

export function evalCond(c: Cond | undefined, values: Record<string, string>): boolean {
  if (!c) return true;
  const v = values[c.key] ?? '';
  if (c.equals !== undefined && v !== c.equals) return false;
  if (c.in && !c.in.includes(v)) return false;
  if (c.notIn && c.notIn.includes(v)) return false;
  if (c.filled && !v) return false;
  if (c.empty && v) return false;
  return true;
}

export const sepOf = (scheme: SchemeDef, seg: Segment): string => seg.sep ?? scheme.separator;

/** Безопасная проверка регулярного выражения из схемы: плохое выражение — «не совпало» */
export function testRegex(src: string | undefined, value: string, flags = ''): boolean {
  if (!src) return true;
  try { return new RegExp(`^(?:${src})$`, flags).test(value); } catch { return false; }
}

export function validRegex(src: string): boolean {
  try { new RegExp(src); return true; } catch { return false; }
}

export const isoDay = (d: Date): string => d.toISOString().slice(0, 10);

export function levenshtein(a: string, b: string): number {
  const m = a.length, n = b.length;
  if (!m) return n;
  if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, i) => i);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}
