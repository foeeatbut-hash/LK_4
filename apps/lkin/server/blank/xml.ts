/**
 * Дерево XML без потерь: что не тронули, запишется теми же знаками.
 *
 * Обычные библиотеки меняют порядок атрибутов, пробелы и пустые элементы, а Word
 * к этому чувствителен. Имя и строка атрибутов хранятся как были.
 */
export interface El { n: string; a: string; c: Node[] }
export interface Raw { raw: string }
export type Node = El | Raw;

export const isEl = (x: Node | undefined): x is El => !!x && 'n' in x;
export const el = (n: string, a = '', c: Node[] = []): El => ({ n, a: a ? ` ${a}` : '', c });
export const raw = (s: string): Raw => ({ raw: s });

export const esc = (s: string): string => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export const unesc = (s: string): string => s.replace(/&(?:quot|apos|lt|gt|amp|#\d+|#x[0-9a-f]+);/gi, (m) => {
  const k = m.slice(1, -1).toLowerCase();
  const known: Record<string, string> = { quot: '"', apos: "'", lt: '<', gt: '>', amp: '&' };
  if (known[k]) return known[k];
  const code = k[1] === 'x' ? parseInt(k.slice(2), 16) : Number(k.slice(1));
  return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
});

const TOKEN = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[[\s\S]*?\]\]>|<!DOCTYPE[^>]*>|<\/([^\s>]+)\s*>|<([^\s/>]+)((?:\s+[^\s=>/]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|[^<]+/g;

export function parseXml(xml: string): El {
  const root: El = { n: '', a: '', c: [] };
  const stack: El[] = [root];
  TOKEN.lastIndex = 0;
  let at = 0;
  for (let m: RegExpExecArray | null; (m = TOKEN.exec(xml));) {
    if (m.index !== at) throw new Error('XML части файла повреждён');
    at = TOKEN.lastIndex;
    const top = stack[stack.length - 1];
    if (m[2]) {
      const e: El = { n: m[2], a: m[3] || '', c: [] };
      top.c.push(e);
      if (!m[4]) stack.push(e);
    } else if (m[1]) {
      if (stack.length < 2 || top.n !== m[1]) throw new Error('XML части файла повреждён');
      stack.pop();
    } else top.c.push({ raw: m[0] });
  }
  if (at !== xml.length || stack.length !== 1) throw new Error('XML части файла повреждён');
  return root;
}

export function writeXml(x: Node): string {
  const out: string[] = [];
  const put = (n: Node): void => {
    if (!isEl(n)) { out.push(n.raw); return; }
    if (!n.n) { n.c.forEach(put); return; }
    if (!n.c.length) { out.push('<', n.n, n.a, '/>'); return; }
    out.push('<', n.n, n.a, '>');
    n.c.forEach(put);
    out.push('</', n.n, '>');
  };
  put(x);
  return out.join('');
}

export const copy = <T extends Node>(x: T): T => (isEl(x) ? { ...x, c: x.c.map(copy) } as T : { ...x });

const attrRe = (name: string) => new RegExp(`(\\s${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*=\\s*)(?:"([^"]*)"|'([^']*)')`);
export function attr(e: El, name: string): string {
  const m = attrRe(name).exec(e.a);
  return m ? unesc(m[2] ?? m[3] ?? '') : '';
}
export function setAttr(e: El, name: string, value: string | null): void {
  const re = attrRe(name);
  if (value === null) e.a = e.a.replace(re, '');
  else if (re.test(e.a)) e.a = e.a.replace(re, (_, head) => `${head}"${esc(value)}"`);
  else e.a += ` ${name}="${esc(value)}"`;
}

export const kids = (e: El, name?: string): El[] => e.c.filter((x): x is El => isEl(x) && (!name || x.n === name));
export const kid = (e: El, name: string): El | undefined => e.c.find((x): x is El => isEl(x) && x.n === name);
export function* walk(e: El): Generator<El> { for (const x of e.c) if (isEl(x)) { yield x; yield* walk(x); } }
export const find = (e: El, name: string): El[] => [...walk(e)].filter((x) => x.n === name);
export const textIn = (e: El): string => e.c.map((x) => (isEl(x) ? textIn(x) : /^<!\[CDATA\[/.test(x.raw) ? x.raw.slice(9, -3) : x.raw[0] === '<' ? '' : unesc(x.raw))).join('');
