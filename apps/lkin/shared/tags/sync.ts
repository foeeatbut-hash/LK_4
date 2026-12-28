/**
 * Позиции «Оборудования» превращаются в теги.
 *
 * Новая позиция сразу получает черновой тег. Исчезнувший черновик уходит сам,
 * утверждённый и выданный остаётся с вопросом: снять его может только человек.
 */
import { COMMON, DEEP, isLetter, letterOf, pad, parentCode, unitOf, within } from './classes.js';
import { fillProjectTags } from './projectTags.js';
import { renumberUnit } from './renumber.js';
import type { TagSettings } from './settings.js';
import type { Position, TagRow } from './types.js';

export interface SyncResult { rows: TagRow[]; made: number; removed: number; asked: number; dropped: Record<string, DroppedTag> }
export interface SyncOptions {
  settings: TagSettings;
  prefix: string;
  newId: () => string;
  /** Позиции, которым тег просят дать сейчас, хотя раньше сказали «позже» */
  give?: Iterable<string>;
  /** Позиции, с которых тег сняли в «Оборудовании» */
  drop?: Iterable<string>;
  /** Убранные черновики по номеру позиции: вернули позицию, вернётся и её тег */
  dropped?: Record<string, DroppedTag>;
}
export interface DroppedTag { code: string; proj: string; origin: TagRow['origin']; ruleKind: string; rulePrefix: string; ruleNumber: number; /** Строка тега, которую сохранили: к ней были приложены файлы или закупка */ id?: string }

const said = (v: string | null | undefined): string => String(v ?? '').trim();

/** Чтобы в проекте не было тегов на коробки и свет, пока администратор их не включил */
export const wanted = (p: Position, s: TagSettings): boolean => isLetter(p.letter) && !(p.letter === 'XT' && !s.also.box) && !(p.letter === 'EL' && !s.also.light);

export function syncTags(was: readonly TagRow[], positions: readonly Position[], o: SyncOptions): SyncResult {
  const { settings } = o, pos = new Map(positions.map((p) => [p.id, p])), give = new Set(o.give ?? []), off = new Set(o.drop ?? []);
  const dropped: Record<string, DroppedTag> = { ...o.dropped };
  const kids = new Map<string, Position[]>();
  for (const p of positions) if (p.parentId) { const a = kids.get(p.parentId); if (a) a.push(p); else kids.set(p.parentId, [p]); }
  // Вместе с отложенной позицией теги получают её детали, которые ждали только её
  for (const id of give) if (pos.get(id)?.hold) for (const p of positions) if (!p.hold && (p.parentId === id || p.unitId === id)) give.add(p.id);

  let rows = was.slice() as TagRow[], made = 0, removed = 0, asked = 0;
  const at = new Map<string, number>(), codes = new Map<string, number>(), touched = new Set<string>(), born = new Set<string>();
  const index = () => { at.clear(); codes.clear(); rows.forEach((r, i) => { if (r.state !== 'void') { at.set(r.pos, i); codes.set(r.code, i); } }); };
  index();
  const live = (id: string | null): TagRow | null => { const i = id ? at.get(id) : undefined; return i === undefined ? null : rows[i]; };
  const family = (code: string): number[] => rows.flatMap((r, i) => (r.state !== 'void' && within(r.code, code) ? [i] : []));

  // ── счёт номеров: занятое однажды, в том числе снятое, второй раз не выдаётся ──
  const top = new Map<string, number>();
  const see = (code: string, issued: boolean) => {
    if (!code || !issued) return;
    const m = /^(.*?)(\d+)$/.exec(code);
    if (m) top.set(m[1], Math.max(top.get(m[1]) ?? 0, +m[2]));
  };
  for (const r of rows) {
    const counts = r.state !== 'void' || settings.changes.gone === 'lock' || r.issued;
    see(r.code, counts); see(r.old, counts);
  }
  const units = positions.reduce((n, p) => n + (!p.parentId && p.letter === 'U' ? 1 : 0), 0);
  const unitWidth = units > 999 || rows.some((r) => /^U\d{4}/.test(r.code)) ? 4 : 3;
  const next = (own: string, letter: string): string => {
    const prefix = own ? `${own}-${letter}` : letter, width = own ? 2 : letter === 'U' ? unitWidth : 4;
    let n = (top.get(prefix) ?? 0) + 1;
    while (codes.has(prefix + pad(n, width))) n++;
    top.set(prefix, n);
    return prefix + pad(n, width);
  };

  const facts = (p: Position, unit: boolean) => ({
    name: said(p.name), brand: said(p.brand), spec: said(p.spec), file: said(p.file), kind: said(p.kind), brought: said(p.kks),
    nick: unit ? said(p.nick) || said(p.name) : '', order: Number(p.order) || 0,
  });
  const push = (p: Position, code: string): TagRow => {
    const row: TagRow = {
      id: o.newId(), version: 1, pos: p.id, code, state: 'draft', proj: '', origin: '', ruleKind: '', rulePrefix: '', ruleNumber: 0,
      question: '', questionTo: '', kept: '', issued: false, old: '', act: 'none', comments: 0, ...facts(p, !p.parentId),
    };
    delete dropped[p.id];
    rows.push(row); at.set(p.id, rows.length - 1); codes.set(code, rows.length - 1); made++;
    if (code.includes('-')) touched.add(unitOf(code)); else born.add(code);
    return row;
  };
  /** Прежний тег вернувшейся позиции, если его место и номер ещё свободны */
  const again = (p: Position, back: DroppedTag | undefined, own: string): TagRow | null => {
    if (!back || letterOf(back.code) !== p.letter || rows.some((r) => r.code === back.code)) return null;
    const up = parentCode(back.code);
    if (own ? !within(back.code, own) || !codes.has(up) : up && up !== COMMON) return null;
    const row = push(p, back.code);
    const free = back.proj && !rows.some((r) => r.proj === back.proj);
    return free ? rows[at.get(p.id)!] = { ...row, proj: back.proj, origin: back.origin, ruleKind: back.ruleKind, rulePrefix: back.rulePrefix, ruleNumber: back.ruleNumber } : row;
  };
  const make = (p: Position | undefined, depth = 0): TagRow | null => {
    if (!p || depth > 12) return null;
    const had = live(p.id);
    if (had) return had;
    if (off.has(p.id) || !wanted(p, settings) || p.hold && !give.has(p.id)) return null;
    const back = dropped[p.id];
    if (!p.parentId) return again(p, back, '') ?? push(p, 'UVKZ'.includes(p.letter) ? next('', p.letter) : next(COMMON, p.letter));
    let own: TagRow | null = null;
    for (let q = pos.get(p.parentId), i = 0; q && q.id !== p.unitId && i < 12; q = pos.get(q.parentId ?? ''), i++) {
      if (!isLetter(q.letter)) continue; // секция без тега: смотрим выше
      const r = make(q, depth + 1);
      if (!r) { if (q.hold) return null; continue; } // ждёт своего агрегата
      if (r.code.split('-').length < 3) { own = r; break; }
    }
    const head = own ?? make(pos.get(p.unitId), depth + 1);
    if (!head) return null;
    const same = again(p, back, head.code);
    if (same) return same;
    const detail = DEEP.has(p.letter) || p.letter === 'TS';
    if (own || !detail || head.code[0] !== 'U') return push(p, next(head.code, p.letter));
    // Термостат ставится к своему нагревателю, двигатель и реле к соседу по секции
    if (p.parentId !== p.unitId) for (const k of kids.get(p.parentId) ?? []) {
      const r = k.id === p.id ? null : live(k.id);
      if (r && r.code.split('-').length === 2 && (p.letter === 'TS' ? letterOf(r.code) === 'N' : !DEEP.has(letterOf(r.code)))) return push(p, next(r.code, p.letter));
    }
    return push(p, next(head.code, p.letter));
  };
  const drop = (r: TagRow) => {
    const f = family(r.code);
    if (f.every((i) => rows[i].state === 'draft')) {
      if (r.code.includes('-')) touched.add(unitOf(r.code));
      const gone = new Set(f);
      for (const i of f) { const { code, proj, origin, ruleKind, rulePrefix, ruleNumber } = rows[i]; dropped[rows[i].pos] = { code, proj, origin, ruleKind, rulePrefix, ruleNumber }; }
      rows = rows.filter((_, i) => !gone.has(i)); removed += f.length; index();
    } else if (r.question !== 'gone' && r.kept !== 'gone') {
      // Вопрос один на весь агрегат, а не на каждую его деталь
      for (let up = parentCode(r.code); up; up = parentCode(up)) {
        const i = codes.get(up);
        if (i !== undefined && (rows[i].question === 'gone' || rows[i].kept === 'gone')) return;
      }
      rows[at.get(r.pos)!] = { ...r, question: 'gone', questionTo: '' }; asked++;
    }
  };

  // ── прежние теги: что стало с их позициями ──
  for (const r of was.filter((x) => x.state !== 'void').sort((a, b) => a.code.length - b.code.length)) {
    const now = live(r.pos);
    if (!now) continue;
    const p = pos.get(r.pos);
    if (!p || off.has(p.id) || !wanted(p, settings)) { drop(now); continue; }
    const f = facts(p, !p.parentId), fresh: TagRow = { ...now, ...f, order: f.order };
    if (now.question === 'gone') fresh.question = '';
    if (now.kept === 'gone') fresh.kept = '';
    if (now.brought !== f.brought && now.origin === 'src' && now.state === 'draft') Object.assign(fresh, { proj: '', origin: '' });
    if (now.state !== 'draft' && now.question !== 'type' && settings.changes.brand === 'ask' && now.brand && f.brand && now.brand !== f.brand) {
      // Прежняя марка остаётся в теге, пока человек не ответит
      Object.assign(fresh, { brand: now.brand, question: 'brand', questionTo: f.brand });
      if (now.question !== 'brand') asked++;
    } else if (now.question === 'brand' && now.brand === f.brand) Object.assign(fresh, { question: '', questionTo: '' });
    const i = at.get(r.pos)!;
    if (now.code.includes('-') && p.letter !== letterOf(now.code)) {
      // Тип уточнили в «Оборудовании»: у черновика меняются буквы, утверждённому задаётся вопрос
      const fam = family(now.code);
      if (fam.every((k) => rows[k].state === 'draft')) {
        const to = next(parentCode(now.code), p.letter);
        for (const k of fam) rows[k] = { ...rows[k], code: to + rows[k].code.slice(now.code.length), old: rows[k].code };
        rows[i] = { ...fresh, code: to, old: now.code };
        touched.add(unitOf(to)); index();
        continue;
      }
      if (!fresh.question && now.kept !== p.letter) { fresh.question = 'type'; fresh.questionTo = p.letter; asked++; }
    } else if (now.question === 'type') Object.assign(fresh, { question: '', questionTo: '' });
    if ((Object.keys(fresh) as Array<keyof TagRow>).some((k) => fresh[k] !== now[k])) rows[i] = fresh;
  }

  // ── новые позиции: сначала агрегаты, потом их детали ──
  const order = positions.slice().sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0));
  for (const p of order) if (!p.parentId) make(p);
  for (const p of order) if (p.parentId && !DEEP.has(p.letter) && p.letter !== 'TS') make(p);
  for (const p of order) if (p.parentId) make(p);

  // ── порядок в прежней установке, где появился или исчез элемент ──
  if (settings.project.company) for (const u of touched) {
    if (born.has(u)) continue;
    const root = rows.find((r) => r.code === u && r.state !== 'void');
    if (!root || root.state === 'out' || settings.changes[root.state === 'ok' ? 'ok' : 'draft'] !== 'flow') continue;
    const plan = renumberUnit(rows.filter((r) => unitOf(r.code) === u), u, settings.changes);
    if (!plan.changed) continue;
    const byId = new Map(plan.rows.map((r) => [r.id, r]));
    rows = rows.map((r) => byId.get(r.id) ?? r);
  }
  return { rows: fillProjectTags(rows, settings, o.prefix), made, removed, asked, dropped };
}
