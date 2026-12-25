/**
 * Как состав проекта лежит в базе и как меняется.
 *
 * Одна запись на установку с составом или на отдельное изделие. В записи — то,
 * что пришло из файлов (src), и отдельно всё, что сделали люди: правки значений,
 * замены, добавленное и убранное. Новый расчёт меняет src, а сделанное людьми
 * остаётся на месте.
 *
 * Правка — список маленьких изменений «было → стало». Двое правят одну установку
 * одновременно: разные строки сходятся сами, а на одной и той же второй узнаёт,
 * что её уже изменили. Отмена — тот же список задом наперёд.
 */

/** Части записи, которые меняются построчно: ключ позиции → значение */
export const SECTIONS = ['ok', 'edits', 'del', 'rep', 'cat', 'hold', 'same'] as const;
export type Section = typeof SECTIONS[number];
export type OwnerKind = 'unit' | 'solo';
type Dict = Record<string, any>;

export interface OwnerDoc extends Record<Section, Dict> {
  kind: OwnerKind;
  /** Из файлов: строка спецификации, расчёт, марка каталога */
  src: Dict;
  /** Добавлено на установку людьми */
  add: Dict[];
}
export interface OwnerRow { key: string; ord: number; rev: string; doc: OwnerDoc }

export interface ProjectState extends Record<Section, Dict> { units: any[]; eq: any[]; add: Record<string, any[]> }

export type Change =
  | { op: 'new'; key: string; ord: number; doc: OwnerDoc }
  /** Убрать; mark — отпечаток того, что убирают. Сама запись нужна только для отмены, по сети не идёт */
  | { op: 'drop'; key: string; ord: number; mark: string; doc?: OwnerDoc }
  /** Из файла пришло другое; was — отпечаток прежнего */
  | { op: 'src'; key: string; was: string; now: string; src: Dict; old?: Dict }
  | { op: 'set'; key: string; sec: Section | 'add'; at: string; was?: any; now?: any };

/** Чья позиция: ключ до «/» или «#» */
export const ownerKey = (id: string): string => id.split(/[/#]/, 1)[0];
export const emptyDoc = (kind: OwnerKind, src: Dict): OwnerDoc => ({ kind, src, add: [], ok: {}, edits: {}, del: {}, rep: {}, cat: {}, hold: {}, same: {} });
export const emptyState = (): ProjectState => ({ units: [], eq: [], add: {}, ok: {}, edits: {}, del: {}, rep: {}, cat: {}, hold: {}, same: {} });

/** Отпечаток: одинаковое содержимое даёт одинаковую строку, порядок полей не важен */
export function stamp(value: unknown): string {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  const put = (s: string) => { for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); } };
  const walk = (v: any): void => {
    if (v === undefined || v === null) return put('~');
    if (Array.isArray(v)) { put('['); v.forEach(walk); return put(']'); }
    if (typeof v === 'object') { put('{'); for (const k of Object.keys(v).sort()) if (v[k] !== undefined) { put(k); put(':'); walk(v[k]); } return put('}'); }
    put(typeof v === 'string' ? `"${v}"` : String(v));
  };
  walk(value);
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (b >>> 0).toString(16).padStart(8, '0') + (a >>> 0).toString(16).padStart(8, '0');
}
const same = (a: unknown, b: unknown): boolean => a === b || stamp(a) === stamp(b);
/** Те же самые части по ссылке: разбирать их содержимое незачем */
const sameRefs = (a: Dict, b: Dict): boolean => { const k = Object.keys(a); return k.length === Object.keys(b).length && k.every((x) => a[x] === b[x]); };
const byOrd = (a: OwnerRow, b: OwnerRow) => a.ord - b.ord || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);

export function joinState(rows: OwnerRow[]): ProjectState {
  const S = emptyState();
  for (const { key, ord, doc } of [...rows].sort(byOrd)) {
    (doc.kind === 'unit' ? S.units : S.eq).push({ ...doc.src, id: key, ord });
    if (doc.add?.length) S.add[key] = doc.add;
    for (const sec of SECTIONS) if (doc[sec]) Object.assign(S[sec], doc[sec]);
  }
  return S;
}

export function splitState(S: ProjectState): Map<string, { ord: number; doc: OwnerDoc }> {
  const out = new Map<string, { ord: number; doc: OwnerDoc }>();
  const put = (kind: OwnerKind) => ({ id, ord, ...src }: any) => { out.set(id, { ord: Number(ord) || 0, doc: emptyDoc(kind, src) }); };
  S.units.forEach(put('unit')); S.eq.forEach(put('solo'));
  for (const [key, list] of Object.entries(S.add)) { const o = out.get(key); if (o) o.doc.add = list; }
  for (const sec of SECTIONS) for (const [id, v] of Object.entries(S[sec])) { const o = out.get(ownerKey(id)); if (o && v !== undefined) o.doc[sec][id] = v; }
  return out;
}

/** Правки значений сходятся по одной характеристике, поэтому их адрес — позиция и имя характеристики */
const flat = (doc: OwnerDoc, sec: Section | 'add'): Map<string, any> => {
  if (sec === 'add') return new Map(doc.add.map((x) => [String(x.id), x]));
  if (sec !== 'edits') return new Map(Object.entries(doc[sec] || {}));
  return new Map(Object.entries(doc.edits || {}).flatMap(([id, v]) => Object.entries(v || {}).map(([k, x]) => [`${id}|${k}`, x] as [string, any])));
};
function put(doc: OwnerDoc, sec: Section | 'add', at: string, now: any): void {
  if (sec === 'add') {
    const i = doc.add.findIndex((x) => x.id === at);
    if (now === undefined) doc.add = doc.add.filter((x) => x.id !== at);
    else if (i < 0) doc.add = [...doc.add, now]; else doc.add = doc.add.map((x, j) => (j === i ? now : x));
    return;
  }
  if (sec !== 'edits') { const d = { ...doc[sec] }; if (now === undefined) delete d[at]; else d[at] = now; doc[sec] = d; return; }
  const i = at.indexOf('|'), id = at.slice(0, i), k = at.slice(i + 1), e = { ...doc.edits[id] };
  if (now === undefined) delete e[k]; else e[k] = now;
  doc.edits = { ...doc.edits, [id]: e };
  if (!Object.keys(e).length) delete doc.edits[id];
}

export function diffState(before: ProjectState, after: ProjectState): Change[] {
  const a = splitState(before), b = splitState(after), out: Change[] = [];
  for (const [key, x] of a) if (!b.has(key)) out.push({ op: 'drop', key, mark: stamp(x.doc), ...x });
  for (const [key, y] of b) {
    const x = a.get(key);
    if (!x) { out.push({ op: 'new', key, ...y }); continue; }
    const [was, now] = sameRefs(x.doc.src, y.doc.src) ? ['', ''] : [stamp(x.doc.src), stamp(y.doc.src)];
    if (was !== now) out.push({ op: 'src', key, was, now, src: y.doc.src, old: x.doc.src });
    for (const sec of ['add', ...SECTIONS] as const) {
      const p = flat(x.doc, sec), q = flat(y.doc, sec);
      for (const at of new Set([...p.keys(), ...q.keys()])) if (!same(p.get(at), q.get(at))) out.push({ op: 'set', key, sec, at, was: p.get(at), now: q.get(at) });
    }
  }
  return out;
}

export const invert = (list: Change[]): Change[] => [...list].reverse().map((c): Change => (
  c.op === 'new' ? { op: 'drop', key: c.key, ord: c.ord, mark: stamp(c.doc), doc: c.doc } : c.op === 'drop' ? { op: 'new', key: c.key, ord: c.ord, doc: c.doc! }
    : c.op === 'src' ? { op: 'src', key: c.key, was: c.now, now: c.was, src: c.old!, old: c.src } : { ...c, was: c.now, now: c.was }));

/** Коллега успел изменить то же самое */
export class Clash extends Error {
  constructor(public key: string, public at: string) { super('Это же место уже изменил другой сотрудник'); this.name = 'Clash'; }
}

/** Что уходит на сервер: без того, что нужно только для отмены */
export const toWire = (list: Change[]): Change[] => list.map((c) => (c.op === 'drop' ? { ...c, doc: undefined } : c.op === 'src' ? { ...c, old: undefined } : c));

/** Снимок перед правкой: сами характеристики не копируем, их никто не меняет на месте */
export function shot(S: ProjectState): ProjectState {
  const out = { units: S.units.map((u) => ({ ...u })), eq: S.eq.map((q) => ({ ...q })), add: Object.fromEntries(Object.entries(S.add).map(([k, L]) => [k, L.map((x) => ({ ...x }))])) } as ProjectState;
  for (const sec of SECTIONS) out[sec] = { ...S[sec] };
  return out;
}

/** Применить изменения к записям. Записи не портятся: меняются копии. Не сошлось с «было» — Clash */
export function applyChanges(rows: Map<string, OwnerRow>, list: Change[]): Map<string, OwnerRow | null> {
  const out = new Map<string, OwnerRow | null>();
  const at = (key: string) => (out.has(key) ? out.get(key)! : rows.get(key) || null);
  for (const c of list) {
    const r = at(c.key);
    if (c.op === 'new') {
      if (r) throw new Clash(c.key, '');
      out.set(c.key, { key: c.key, ord: c.ord, rev: '', doc: { ...emptyDoc(c.doc.kind, {}), ...c.doc } });
      continue;
    }
    if (!r) { if (c.op === 'drop') continue; throw new Clash(c.key, ''); }
    if (c.op === 'drop') { if (stamp(r.doc) !== c.mark) throw new Clash(c.key, ''); out.set(c.key, null); continue; }
    const next: OwnerRow = out.has(c.key) ? r : { ...r, doc: { ...r.doc } };
    out.set(c.key, next);
    if (c.op === 'src') { const cur = stamp(next.doc.src); if (cur === c.now) continue; if (cur !== c.was) throw new Clash(c.key, ''); next.doc.src = c.src; continue; }
    const cur = flat(next.doc, c.sec).get(c.at);
    if (same(cur, c.now)) continue;
    if (!same(cur, c.was)) throw new Clash(c.key, c.at);
    put(next.doc, c.sec, c.at, c.now);
  }
  return out;
}

/** Заменить в составе записи с этими ключами на присланные; остальных ключей не касается */
export function replaceOwners(S: ProjectState, keys: Set<string>, rows: OwnerRow[]): ProjectState {
  const put = joinState(rows), keep = (x: any) => !keys.has(x.id), byOrder = (a: any, b: any) => a.ord - b.ord || (a.id < b.id ? -1 : 1);
  const out = { ...S, units: [...S.units.filter(keep), ...put.units].sort(byOrder), eq: [...S.eq.filter(keep), ...put.eq].sort(byOrder), add: { ...S.add } };
  for (const k of keys) delete out.add[k];
  Object.assign(out.add, put.add);
  for (const sec of SECTIONS) {
    const d: Dict = {};
    for (const id of Object.keys(S[sec])) if (!keys.has(ownerKey(id))) d[id] = S[sec][id];
    out[sec] = Object.assign(d, put[sec]);
  }
  return out;
}

/** Применить изменения к составу в окне. Clash — это место с тех пор изменили */
export function patchState(S: ProjectState, list: Change[]): ProjectState {
  const keys = new Set(list.map((c) => c.key)), rows = new Map<string, OwnerRow>();
  for (const [key, x] of splitState(S)) if (keys.has(key)) rows.set(key, { key, rev: '', ...x });
  return replaceOwners(S, keys, [...applyChanges(rows, list).values()].filter((r): r is OwnerRow => !!r));
}
