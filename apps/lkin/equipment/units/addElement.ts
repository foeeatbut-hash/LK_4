/**
 * Завести элемент в установке по строке таблицы: известны только название, вид и тег.
 *
 * Установке из спецификации элемент дописывается в её состав, как будто он был в файле: тогда расчёт,
 * загруженный позже, ляжет на него и тег останется. К установке из расчёта он добавляется, как добавляют люди.
 */
import { stamp, type Change, type OwnerDoc, type OwnerRow } from './docs.js';

export interface NewElement { /** Ключ установки */ owner: string; /** Буква типа */ letter: string; name: string; tag: string; /** Из какого файла пришёл */ file: string }
export interface MadeElement { owner: string; key: string; /** Отпечаток записанного: по нему отмена видит, что элемент с тех пор не меняли */ mark: string; /** Место в присланном списке */ at: number;
  /** Прежний вид отдельного изделия, ставшего установкой. Хранится один раз на всю группу. */
  solo?: { letter?: string; mark: string; count: number; added: number; parts: number };
}

const KIND = (letter: string, name: string): string => (letter === 'M' && /привод/i.test(name) ? 'Mk' : letter);

/** Составить изменения. `newId` даёт короткий неповторимый ключ */
export function addElements(rows: ReadonlyMap<string, OwnerRow>, list: readonly NewElement[], newId: () => string): { changes: Change[]; made: MadeElement[] } {
  const changes: Change[] = [], made: MadeElement[] = [], groups = new Map<string, NewElement[]>(), at = new Map(list.map((e, i) => [e, i]));
  for (const e of list) { const a = groups.get(e.owner); if (a) a.push(e); else groups.set(e.owner, [e]); }
  let ord = Math.max(0, ...[...rows.values()].map((r) => r.ord));
  for (const [owner, els] of groups) {
    const row = rows.get(owner);
    if (!row) continue;
    const { doc } = row, o = doc.src.o;
    // Отдельное изделие становится установкой с составом, как в спецификации. Замену и каталог на нём установка хранить не умеет
    const grows = doc.kind === 'solo' && o && (o.own || 'U') === 'U' && !doc.src.up && !doc.rep[owner] && !doc.cat[owner] && ![...rows.values()].some((r) => r.doc.src.upEq === owner);
    if (o && (doc.kind === 'unit' || grows)) {
      const has = new Set((o.els ?? []).map((x: any) => x.t)), put: any[] = [], extra: NewElement[] = [];
      for (const e of els) {
        if (has.has(e.tag) || !/^[^\s/#|]+$/.test(e.tag) || doc.del[`${owner}/${e.tag}`]) { extra.push(e); continue; }
        has.add(e.tag);
        const x = { t: e.tag, row: '', file: e.file, name: e.name, brand: '', g: [], l: KIND(e.letter, e.name), up: o.t };
        put.push(x); made.push({ owner, key: `${owner}/${e.tag}`, mark: stamp(x), at: at.get(e)! });
      }
      const src = { ...doc.src, o: { ...o, ...(grows ? { l: 'U' } : {}), els: [...(o.els ?? []), ...put] } };
      const add = extra.map((e) => hand(owner, e, newId, made, at.get(e)!));
      if (grows) {
        const grown: OwnerDoc = { ...doc, kind: 'unit', src, add: [...doc.add, ...add] };
        made[made.length - 1].solo = { letter: o.l, mark: stamp(grown), count: els.length, added: doc.add.length, parts: o.els?.length ?? 0 };
        changes.push({ op: 'drop', key: owner, ord: row.ord, mark: stamp(doc), doc }, { op: 'new', key: owner, ord: row.ord, doc: grown });
      } else {
        if (put.length) changes.push({ op: 'src', key: owner, was: stamp(doc.src), now: stamp(src), src, old: doc.src });
        for (const x of add) changes.push({ op: 'set', key: owner, sec: 'add', at: x.id, now: x });
      }
    } else if (doc.kind === 'unit') {
      for (const e of els) { const x = hand(owner, e, newId, made, at.get(e)!); changes.push({ op: 'set', key: owner, sec: 'add', at: x.id, now: x }); }
    } else for (const e of els) {
      const key = `c${newId()}`, src = { l: KIND(e.letter, e.name), name: e.name, brand: '', g: [], up: owner, upEq: doc.src.upEq || owner };
      const fresh: OwnerDoc = { kind: 'solo', src, add: [], ok: {}, edits: {}, del: {}, rep: {}, cat: {}, hold: {}, same: {} };
      changes.push({ op: 'new', key, ord: ++ord, doc: fresh });
      made.push({ owner: key, key, mark: stamp(src), at: at.get(e)! });
    }
  }
  return { changes, made };
}
function hand(owner: string, e: NewElement, newId: () => string, made: MadeElement[], at: number): any {
  const x = { id: `${owner}/c${newId()}`, l: KIND(e.letter, e.name), name: e.name, brand: '', g: [], bpos: '', up: '' };
  made.push({ owner, key: x.id, mark: stamp(x), at });
  return x;
}

/** Убрать заведённое загрузкой. То, с чем с тех пор работали, остаётся: его ключи в `kept` */
export function removeElements(rows: ReadonlyMap<string, OwnerRow>, list: readonly MadeElement[]): { changes: Change[]; kept: string[] } {
  const changes: Change[] = [], kept: string[] = [], groups = new Map<string, MadeElement[]>();
  for (const m of list) { const a = groups.get(m.owner); if (a) a.push(m); else groups.set(m.owner, [m]); }
  for (const [owner, els] of groups) {
    const row = rows.get(owner);
    if (!row) { kept.push(...els.map((m) => m.key)); continue; }
    const { doc } = row, o = doc.src.o, touched = (key: string) => (['ok', 'edits', 'del', 'rep', 'cat', 'hold', 'same'] as const).some((s) => key in doc[s]) || doc.add.some((x) => x.up === key) || [...rows.values()].some((r) => r.key !== key && (r.doc.src.up === key || r.doc.src.upEq === key));
    // При частичной отмене или любом последующем изменении оставляем установку и снимаем только доступные элементы.
    const solo = els.find((m) => m.solo)?.solo;
    if (solo && els.length === solo.count && stamp(doc) === solo.mark && !els.some((m) => touched(m.key))) {
      const src = { ...doc.src, o: { ...o, l: solo.letter, els: o.els.slice(0, solo.parts) } };
      const original: OwnerDoc = { ...doc, kind: 'solo', src, add: doc.add.slice(0, solo.added) };
      changes.push({ op: 'drop', key: owner, ord: row.ord, mark: solo.mark, doc }, { op: 'new', key: owner, ord: row.ord, doc: original });
      continue;
    }
    const gone = new Set<string>();
    for (const m of els) {
      if (m.key === owner) { if (stamp(doc.src) === m.mark && !doc.add.length && !touched(m.key)) changes.push({ op: 'drop', key: owner, ord: row.ord, mark: stamp(doc), doc }); else kept.push(m.key); continue; }
      const x = doc.add.find((a) => a.id === m.key), t = m.key.slice(owner.length + 1), e = x ?? o?.els?.find((a: any) => a.t === t);
      if (!e) { kept.push(m.key); continue; }
      if (stamp(e) !== m.mark || touched(m.key) || doc.src.calc?.pair?.[t]) { kept.push(m.key); continue; }
      if (x) changes.push({ op: 'set', key: owner, sec: 'add', at: x.id, was: x }); else gone.add(t);
    }
    if (gone.size) { const src = { ...doc.src, o: { ...o, els: o.els.filter((e: any) => !gone.has(e.t)) } }; changes.push({ op: 'src', key: owner, was: stamp(doc.src), now: stamp(src), src, old: doc.src }); }
  }
  return { changes, kept };
}
