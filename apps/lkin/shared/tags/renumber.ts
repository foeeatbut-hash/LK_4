/** Перетегировать установку: номера заново по ходу воздуха. Другие установки сюда не попадают. */
import { className, count, domainOf, letterOf, pad, within } from './classes.js';
import type { ChangeRules } from './settings.js';
import type { TagRow } from './types.js';

export interface RenumberLine { name: string; was: string; now: string }
export interface RenumberPlan { rows: TagRow[]; lines: RenumberLine[]; changed: number }

interface Node { row: TagRow; letter: string; n: number; kids: Node[] }

export function renumberUnit(unitRows: readonly TagRow[], unit: string, rules: ChangeRules): RenumberPlan {
  const none = { rows: unitRows.slice(), lines: [], changed: 0 };
  const root = unitRows.find((r) => r.code === unit && r.state !== 'void');
  // Выданную установку знают по её номерам: порядок в ней уже не меняется
  if (unit[0] !== 'U' || root?.state === 'out') return none;
  // Снятый номер занят, пока так велит правило, а выдававшийся занят навсегда
  const dead = unitRows.filter((r) => r.state === 'void' && (rules.gone === 'lock' || r.issued)), live = unitRows.filter((r) => r.state !== 'void' && r !== root);
  const node = (row: TagRow): Node => ({ row, letter: letterOf(row.code), n: Number(/\d+$/.exec(row.code)?.[0] ?? 0), kids: [] });
  const heads = live.filter((r) => r.code.split('-').length === 2).map(node), placed = new Set(heads.map((h) => h.row));
  for (const h of heads) for (const r of live) if (r !== h.row && within(r.code, h.row.code)) { h.kids.push(node(r)); placed.add(r); }

  const number = (list: Node[], prefix: string) => {
    for (const letter of new Set(list.map((x) => x.letter))) {
      const mine = list.filter((x) => x.letter === letter).sort((a, b) => a.row.order - b.row.order || (a.row.code < b.row.code ? -1 : 1));
      const start = `${prefix}-${letter}`, lock = new Set<number>();
      for (const r of dead) { const t = r.code.startsWith(start) ? r.code.slice(start.length) : ''; if (/^\d+$/.test(t)) lock.add(+t); }
      const still = (x: Node) => x.row.state === 'out' || x.kids.some((k) => k.row.state === 'out') || domainOf(letter) === 'kip' && rules.kip === 'keep';
      for (const x of mine) if (still(x)) lock.add(x.n);
      for (const x of mine) { if (still(x)) continue; let n = 1; while (lock.has(n)) n++; x.n = n; lock.add(n); }
    }
  };
  number(heads, unit);
  const to = new Map<TagRow, string>(), lines: RenumberLine[] = [];
  for (const h of heads) {
    // Детали идут за своим агрегатом: их занятые номера ищем под его прежним кодом
    number(h.kids, h.row.code);
    const code = `${unit}-${h.letter}${pad(h.n, 2)}`;
    if (code !== h.row.code) {
      to.set(h.row, code);
      lines.push({ name: h.row.name || className(h.letter), was: h.row.code.slice(unit.length + 1), now: code.slice(unit.length + 1) + (h.kids.length ? ` и ${count(h.kids.length, 'деталь', 'детали', 'деталей')}` : '') });
    }
    for (const k of h.kids) {
      const c = `${code}-${k.letter}${pad(k.n, 2)}`;
      if (c === k.row.code) continue;
      to.set(k.row, c);
      if (code === h.row.code) lines.push({ name: k.row.name || className(k.letter), was: k.row.code.slice(unit.length + 1), now: c.slice(unit.length + 1) });
    }
  }
  if (!to.size) return none;
  return {
    changed: to.size, lines,
    rows: unitRows.map((r) => (to.has(r) ? { ...r, code: to.get(r)!, old: r.code, state: 'draft' as const } : r)),
  };
}
