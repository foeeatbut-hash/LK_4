/**
 * Изменить номер тега. Писать тег целиком нельзя: меняется только номер, состав идёт следом,
 * занятый номер меняется местами. Выданное и снятое номеров не отдаёт.
 */
import { depthOf, letterOf, pad, parentCode, within } from './classes.js';
import type { TagRow } from './types.js';

export interface RenamePlan {
  /** Что станет: внутренний код или тег проекта */
  to: string;
  /** Почему нельзя */
  stop: string;
  /** О чём предупредить */
  warn: string;
  same: boolean;
  swap: boolean;
  /** Изменённые строки */
  rows: TagRow[];
}
export interface RenameContext {
  rows: readonly TagRow[];
  /** В проекте только тег проекта: меняется номер в нём */
  solo: boolean;
  show: (code: string) => string;
}

const width = (code: string): number => (code.includes('-') ? 2 : Math.max(/\d+$/.exec(code)?.[0].length ?? 3, code[0] === 'U' ? 3 : 4));
const PROJ = /^(.*?)(\d+)([A-Z]?)$/;
/** Номер, который показывают для правки; пусто, если менять нечего */
export const numberOf = (r: TagRow, solo: boolean): string => { const m = solo ? PROJ.exec(r.proj)?.[2] : /(\d+)$/.exec(r.code)?.[1]; return m ? String(+m) : ''; };
export const canRename = (r: TagRow, solo: boolean): boolean => r.state !== 'out' && r.state !== 'void' && !!numberOf(r, solo);
export const maxDigits = (r: TagRow, solo: boolean): number => (solo ? PROJ.exec(r.proj)?.[2].length ?? 1 : width(r.code));

const notes = (live: TagRow | undefined, kids: number, wasOk: boolean, what: string): string => [
  live ? `Номер занят: ${live.name}. Они поменяются номерами.` : '', kids > 1 ? `${what}: ${kids - 1}.` : '', wasOk ? 'Утверждённые теги станут черновиками.' : '',
].filter(Boolean).join(' ');

export function planRename(r: TagRow, n: number, ctx: RenameContext): RenamePlan {
  const { rows, solo, show } = ctx, w = maxDigits(r, solo), max = 10 ** w - 1;
  const no = (to: string, stop: string): RenamePlan => ({ to, stop, warn: '', same: false, swap: false, rows: [] });
  const now = solo ? r.proj : r.code;
  if (!Number.isInteger(n) || n < 1 || n > max) return no(now, `Номер от 1 до ${max}.`);
  const live0 = (code: string) => rows.filter((x) => x.state !== 'void' && within(x.code, code));
  const back = (x: TagRow): TagRow => ({ ...x, state: x.state === 'ok' ? 'draft' : x.state });

  if (solo) {
    const m = PROJ.exec(r.proj);
    if (!m) return no(now, 'У позиции нет тега.');
    const to = m[1] + pad(n, w) + m[3];
    if (to === r.proj) return { ...no(to, ''), same: true };
    const same = rows.filter((x) => x.proj === to && x.id !== r.id), live = same.find((x) => x.state !== 'void');
    const mine = live0(r.code), theirs = live ? live0(live.code) : [];
    const ids = new Set([...mine, ...theirs].map((x) => x.id)), out = [...mine, ...theirs].find((x) => x.state === 'out');
    if (out) return no(to, `Тег ${out.proj} уже выдан, номер закреплён.`);
    const kids = mine.filter((x) => x.proj.startsWith(r.proj)), targets = new Set(kids.map((x) => to + x.proj.slice(r.proj.length)));
    const hit = same.find((x) => x.state === 'void') ?? rows.find((x) => !ids.has(x.id) && targets.has(x.proj));
    if (hit) return no(to, `Тег ${hit.proj} уже занят.`);
    if (live && (depthOf(live.code) !== depthOf(r.code) || within(live.code, r.code) || within(r.code, live.code))) return no(to, `Тег ${to} стоит на другом уровне, поменять местами нельзя.`);
    const move = (list: TagRow[], a: string, b: string) => list.filter((x) => x.proj.startsWith(a)).map((x) => ({ ...back(x), proj: b + x.proj.slice(a.length), origin: 'hand' as const, ruleKind: '', rulePrefix: '', ruleNumber: 0, old: x.proj }));
    return {
      to, stop: '', same: false, swap: !!live, warn: notes(live, kids.length, [...mine, ...theirs].some((x) => x.state === 'ok'), 'Вместе с тегом изменится его состав'),
      rows: [...move(mine, r.proj, to), ...(live ? move(theirs, live.proj, r.proj) : [])],
    };
  }

  const up = parentCode(r.code), to = `${up ? `${up}-` : ''}${letterOf(r.code) === 'U' ? r.code[0] : letterOf(r.code)}${pad(n, w)}`;
  if (to === r.code) return { ...no(to, ''), same: true };
  const at = rows.filter((x) => x.code === to && x.id !== r.id), live = at.find((x) => x.state !== 'void');
  if (!live && at.length) return no(to, 'Номер закреплён за снятым тегом, занять его нельзя.');
  const mine = live0(r.code), theirs = live ? live0(live.code) : [];
  if (theirs.some((x) => x.state === 'out')) return no(to, `Этот номер уже выдан: ${live!.name}. Занять его нельзя.`);
  const out = mine.find((x) => x.state === 'out');
  if (out) return no(to, `Деталь ${show(out.code)} уже выдана, поэтому номер закреплён.`);
  const targets = new Set([...mine.map((x) => to + x.code.slice(r.code.length)), ...theirs.map((x) => r.code + x.code.slice(to.length))]);
  const held = rows.find((x) => x.state === 'void' && targets.has(x.code));
  if (held) return no(to, `Под этим номером остался снятый тег ${show(held.code)}, он ни к кому не переходит.`);
  const move = (list: TagRow[], a: string, b: string) => list.map((x) => ({ ...back(x), code: b + x.code.slice(a.length), old: x.code }));
  return {
    to, stop: '', same: false, swap: !!live, warn: notes(live, mine.length, [...mine, ...theirs].some((x) => x.state === 'ok'), 'Вместе с тегом изменятся его детали'),
    rows: [...move(mine, r.code, to), ...move(theirs, to, r.code)],
  };
}

/** Следующий свободный номер после нынешнего */
export function nextFree(r: TagRow, ctx: RenameContext): number {
  const w = maxDigits(r, ctx.solo), now = Number(numberOf(r, ctx.solo)) || 0;
  if (ctx.solo) {
    const m = PROJ.exec(r.proj), has = new Set(ctx.rows.map((x) => x.proj));
    if (!m) return now;
    for (let n = now + 1; n < 10 ** w; n++) if (!has.has(m[1] + pad(n, w) + m[3])) return n;
    return now;
  }
  const start = r.code.replace(/\d+$/, ''), has = new Set(ctx.rows.map((x) => x.code));
  for (let n = now + 1; n < 10 ** w; n++) if (!has.has(start + pad(n, w))) return n;
  return now;
}
