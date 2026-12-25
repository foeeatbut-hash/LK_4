/** Где на поле стоит каждый тег. Чистый расчёт: рисует Field.tsx, и только то, что попало на экран. */
import { className, COMMON, count, isStandalone, letterOf, manyOf, STANDALONE, tagsWord, unitOf } from '../../../shared/tags/classes';
import { STATE_NAMES, type TagModel } from '../../../shared/tags/model';
import type { TagRow } from '../../../shared/tags/types';
import type { How, Look, Size } from './look';
import { SECTIONS, type Sections } from './sections';

export interface Box { x: number; y: number; w: number; h: number; /** Свёрнутая установка: код и её показанные теги */ unit?: string; members?: TagRow[]; open?: boolean }
export interface Title { x: number; y: number; w: number; h?: number; name: string; sub: string; ids: string[]; big?: boolean; /** Сколько черновиков можно утвердить */ approve?: number; /** Раскрытая установка: её можно свернуть и открыть свойства */ unit?: string; root?: string }
export interface Band { x: number; y: number; w: number; h: number; kind: 'flow' | 'plain' | 'panel' | 'notch' | 'wall' }
export interface More { x: number; y: number; w: number; h: number; group: string; hidden: number; open: boolean }
export interface Layout { box: Map<string, Box>; bands: Band[]; titles: Title[]; more: More[]; headY: number; width: number; height: number }
export interface LayoutInput {
  model: TagModel; sections: Sections; rows: TagRow[]; how: How; size: Size; look: Look; width: number;
  /** Раскрытые установки; `undefined` — решает поиск */
  open: Record<string, boolean>;
  /** Группы отдельных единиц, показанные целиком */
  wide: Record<string, boolean>;
  query: string;
  /** Отбор по номеру: малое найденное раскрывается само */
  narrow: boolean;
  inSight: (r: TagRow) => boolean;
}

const LEFT = 24, CHAR = 7.3;
const byOrder = (a: TagRow, b: TagRow): number => a.order - b.order || (a.code < b.code ? -1 : 1);
const fit = (labels: string[], min: number): number => { const n = labels.reduce((a, t) => Math.max(a, t.length), 0); return n ? Math.max(min, Math.min(300, Math.ceil(n * CHAR + 24))) : min; };

export function layoutTags(o: LayoutInput): Layout {
  const { model: m, rows, size: z, look } = o, W = Math.max(700, o.width) - 68;
  const out: Layout = { box: new Map(), bands: [], titles: [], more: [], headY: 0, width: W + 48, height: 0 };
  const { box, bands, titles } = out, sizes = [{ w: 30, a: 26, c: 13, g: 6 }, { w: look.tag === 'full' ? 164 : 120, a: 48, c: 25, g: 8 }, { w: 172, a: 60, c: 60, g: 12 }];
  let y = 8;

  if (o.how === 'unit') {
    const groups = new Map<string, TagRow[]>();
    for (const r of rows) { const g = isStandalone(r.code) ? `${r.code[0]}*` : unitOf(r.code), a = groups.get(g); if (a) a.push(r); else groups.set(g, [r]); }
    const small = (g: string) => g[1] === '*' || g === COMMON;
    const keys = [...groups.keys()].sort((a, b) => (a < b ? -1 : 1)), big = keys.filter((g) => !small(g));
    const auto = big.length <= 3 && (!!o.query.trim() || o.narrow), isOpen = (g: string) => o.open[g] ?? auto;
    const F = [{ w: 30, h: 26, g: 5 }, { w: 148, h: 60, g: 8 }, { w: 204, h: 60, g: 10 }][z];
    if (z) F.w = fit(rows.filter((r) => !r.code.includes('-')).map((r) => (r.proj ? m.solo ? m.label(r, look.tag) : r.proj : '')), m.solo ? 176 : F.w);
    /** Единица без состава не раскрывается: щелчок сразу открывает её карточку */
    const hasInside = (u: string): boolean => (m.units.get(u) ?? []).some((r) => r.code !== u);
    const perUnits = Math.max(1, Math.floor((W + F.g) / (F.w + F.g)));
    // Ряд заполняет всю ширину, справа не остаётся пустой полосы
    if (z) F.w = Math.floor((W + F.g) / perUnits) - F.g;
    let x = LEFT, rowH = 0;
    const place = (w: number, h: number): [number, number] => { if (x > LEFT && x + w > LEFT + W) { x = LEFT; y += rowH + 30; rowH = 0; } const p: [number, number] = [x, y]; x += w + 34; rowH = Math.max(rowH, h + 10); return p; };
    const line = (gap: number) => { if (rowH) y += rowH + gap; x = LEFT; rowH = 0; };
    const cell = (list: TagRow[], i: 0 | 1 | 2) => ({ ...sizes[i], w: sizes[i].w > 60 ? fit(list.map((r) => (r.proj ? m.solo ? m.label(r, look.tag) : r.proj : '')), m.solo ? 188 : sizes[i].w) : sizes[i].w });
    const about = (list: TagRow[]) => { const asks = list.filter((r) => r.question && r.state !== 'void').length; return { ids: list.map((r) => r.id), approve: list.filter((r) => r.state === 'draft' && !r.question && !(m.solo && !r.proj)).length, tail: tagsWord(list.length) + (asks ? `, ${count(asks, 'вопрос', 'вопроса', 'вопросов')}` : '') }; };

    /** Отдельные единицы: сам агрегат сверху, его детали столбиком под ним */
    const standalone = (g: string) => {
      const list = groups.get(g)!.slice().sort((a, b) => (a.code < b.code ? -1 : 1)), S = cell(list, z), dev = new Map<string, { head?: TagRow; kids: TagRow[] }>();
      for (const r of list) { const k = unitOf(r.code); let d = dev.get(k); if (!d) dev.set(k, d = { kids: [] }); if (r.code === k) d.head = r; else d.kids.push(r); }
      const all = [...dev.values()], per = Math.max(2, Math.floor((W - 16) / (S.w + S.g))), wide = !!o.wide[g], fold = all.length > per, shown = wide || !fold ? all : all.slice(0, per - 1);
      const n = shown.length + (fold ? 1 : 0), rh = S.a + 20 + Math.max(...shown.map((d) => d.kids.length)) * (S.c + 4), lines = Math.ceil(n / per), [bx, by] = place(W, 28 + lines * rh), { tail, ...rest } = about(list);
      titles.push({ x: bx, y: by, w: W, name: STANDALONE[g[0]][0], sub: `${count(all.length, 'единица', 'единицы', 'единиц')}, ${tail}`, ...rest });
      for (let l = 0; l < lines; l++) bands.push({ x: bx, y: by + 28 + l * rh, w: Math.min(per, n - l * per) * (S.w + S.g) + 8, h: S.a + 8, kind: 'plain' });
      const at = (i: number) => ({ x: bx + 8 + (i % per) * (S.w + S.g), y: by + 32 + Math.floor(i / per) * rh });
      shown.forEach((d, i) => { const p = at(i); if (d.head) box.set(d.head.id, { ...p, w: S.w, h: S.a }); d.kids.sort(byOrder).forEach((k, j) => box.set(k.id, { x: p.x, y: p.y + S.a + 8 + j * (S.c + 4), w: S.w, h: S.c })); });
      if (fold) out.more.push({ ...at(n - 1), w: S.w, h: S.a, group: g, hidden: all.length - shown.length, open: wide });
    };
    /** Раскрытая установка: агрегаты по ходу воздуха, детали под своим агрегатом */
    const unit = (u: string) => {
      const some = groups.get(u)!, common = u === COMMON, list = (common || some.some((r) => r.code !== u) ? some : (m.units.get(u) ?? []).filter((r) => r.state !== 'void' && o.inSight(r))).slice().sort(byOrder);
      const S = cell(list, common ? z : Math.max(1, z) as Size), root = m.byCode.get(u), cols: Array<{ key: string; head?: TagRow; kids: TagRow[] }> = [], at = new Map<string, (typeof cols)[number]>();
      for (const r of list) {
        if (r.code === u) continue;
        const key = r.code.split('-').slice(0, 2).join('-');
        let c = at.get(key);
        if (!c) { at.set(key, c = { key, kids: [] }); cols.push(c); }
        if (r.code === key) c.head = r; else c.kids.push(r);
      }
      const place0 = (c: (typeof cols)[number]) => c.head ?? m.byCode.get(c.key) ?? c.kids[0];
      cols.sort((a, b) => byOrder(place0(a), place0(b)));
      const per = Math.max(1, Math.floor((W - 12) / (S.w + S.g))), lines = Math.max(1, Math.ceil(cols.length / per)), lineY: number[] = [];
      let h = 0;
      for (let l = 0; l < lines; l++) { lineY.push(h); h += S.a + 26 + Math.max(0, ...cols.slice(l * per, l * per + per).map((c) => c.kids.length)) * (S.c + 4); }
      const tw = common ? Math.min(W, Math.max(cols.length * (S.w + S.g) + 12, 400)) : W, [bx, by] = place(tw, 28 + h), { tail, ...rest } = about(list);
      const named = !!root?.nick && root.nick === m.main(root), kind = root ? m.name(root) : '';
      const tags = !root ? '' : named ? `${kind}, ` : m.solo ? `${m.main(root)}, ` : `${root.proj ? `${root.proj} (${m.own(u)})` : m.own(u)}, `;
      titles.push({
        x: bx, y: by, w: tw, name: common ? 'Общее для проекта' : root?.nick || (root ? m.name(root) : u), sub: tags + tail + (tw > 600 ? [root?.brand === kind ? '' : root?.brand, root?.file].filter(Boolean).map((t) => ` · ${t}`).join('') : ''), ...rest,
        ...(common ? {} : { unit: u, root: root?.id }),
      });
      for (let l = 0; l < lines; l++) { const n = Math.min(per, cols.length - l * per); if (n > 0) bands.push({ x: bx, y: by + 28 + lineY[l], w: n * (S.w + S.g) + (common ? 8 : 26), h: S.a + 16, kind: common ? 'plain' : 'flow' }); }
      // Стена вентиляторов обведена вместе со своими вентиляторами
      const wall = cols.findIndex((c) => c.head && letterOf(c.head.code) === 'W');
      if (wall >= 0) {
        let end = wall;
        while (cols[end + 1]?.head && letterOf(cols[end + 1].head!.code) === 'V') end++;
        for (let a = wall; a <= end;) { const l = Math.floor(a / per), b = Math.min(end, (l + 1) * per - 1); bands.push({ kind: 'wall', x: bx + 4 + (a % per) * (S.w + S.g), y: by + 31 + lineY[l], w: (b - a + 1) * (S.w + S.g), h: S.a + 10 }); a = b + 1; }
      }
      cols.forEach((c, i) => {
        const cx = bx + 8 + (i % per) * (S.w + S.g), cy = by + 28 + lineY[Math.floor(i / per)];
        if (c.head) box.set(c.head.id, { x: cx, y: cy + 8, w: S.w, h: S.a });
        c.kids.forEach((k, j) => box.set(k.id, { x: cx, y: cy + S.a + 20 + j * (S.c + 4), w: S.w, h: S.c }));
      });
    };

    const bySection = new Map<number, string[]>();
    for (const g of keys) { if (g === COMMON) continue; const s = o.sections.of(groups.get(g)![0].code), a = bySection.get(s); if (a) a.push(g); else bySection.set(s, [g]); }
    for (const s of [...bySection.keys()].sort((a, b) => (a < 0 ? 99 : a) - (b < 0 ? 99 : b))) {
      line(30);
      const list = bySection.get(s)!, units = list.filter((g) => !small(g)), alone = list.filter(small);
      const n = units.length + alone.reduce((a, g) => a + new Set(groups.get(g)!.map((r) => unitOf(r.code))).size, 0);
      const ids = [...new Set(list.flatMap((g) => [...(small(g) ? [] : [m.byCode.get(g)?.id ?? '']), ...groups.get(g)!.map((r) => r.id)]).filter(Boolean))], asks = units.filter((u) => m.units.get(u)!.some((r) => r.question && r.state !== 'void')).length;
      titles.push({ x: LEFT, y, w: W, name: SECTIONS[s] ?? 'Остальное', sub: `${n}, внутри ${tagsWord(Math.max(0, ids.length - n))}${asks ? `, с вопросом ${asks}` : ''}`, ids, big: true });
      y += 32;
      for (let i = 0; i < units.length; i += perUnits) {
        const row = units.slice(i, i + perUnits);
        row.forEach((u, j) => {
          const root = m.byCode.get(u);
          if (root) box.set(root.id, { x: LEFT + j * (F.w + F.g), y, w: F.w, h: F.h, ...(hasInside(u) ? { unit: u, members: groups.get(u)!, open: isOpen(u) } : {}) });
        });
        y += F.h + F.g;
        row.forEach((u, j) => {
          if (!isOpen(u) || !m.byCode.get(u) || !hasInside(u)) return;
          const p: Band = { kind: 'panel', x: LEFT - 8, y: y + 2, w: W + 16, h: 0 };
          bands.push(p, { kind: 'notch', x: LEFT + j * (F.w + F.g) + F.w / 2 - 6, y: y - 4, w: 12, h: 12 });
          y += 14; x = LEFT; rowH = 0;
          unit(u);
          y += rowH; p.h = y - p.y; x = LEFT; rowH = 0; y += F.g + 6;
        });
      }
      if (units.length) y += 14;
      alone.forEach(standalone);
    }
    if (groups.has(COMMON)) { line(30); unit(COMMON); }
    y += rowH;
  } else if (o.how === 'sheet') {
    if (rows.length) {
      out.headY = y; y += 30;
      for (const r of rows.slice().sort((a, b) => (a.code < b.code ? -1 : 1))) { box.set(r.id, { x: LEFT, y, w: W, h: 28 }); y += 32; }
    }
  } else {
    const key = (r: TagRow) => (o.how === 'type' ? letterOf(r.code) : o.how === 'state' ? m.stateOf(r) : r.brand || 'Без марки'), groups = new Map<string, TagRow[]>();
    if (o.how === 'state') for (const k of Object.keys(STATE_NAMES)) groups.set(k, []);
    for (const r of rows) { const k = key(r), a = groups.get(k); if (a) a.push(r); else groups.set(k, [r]); }
    const list = [...groups].filter((g) => g[1].length);
    if (o.how !== 'state') list.sort((a, b) => b[1].length - a[1].length);
    const S = { ...sizes[z], w: z ? fit(rows.map((r) => r.proj ? m.solo ? m.label(r, look.tag) : r.proj : ''), sizes[z].w) : sizes[z].w }, h = z === 2 ? 60 : z ? 30 : 26, gap = z ? 6 : 4, fixed = o.how === 'state' ? Math.max(1, Math.floor((W / Math.max(1, list.length) - 24) / (S.w + gap))) : 0;
    let x = LEFT, rowH = 0;
    for (const [k, a] of list) {
      const cols = fixed || Math.max(1, Math.min(Math.floor(W / (S.w + gap)), Math.ceil(Math.sqrt(a.length * (z ? 0.8 : 2.4))))), w = Math.max(cols * (S.w + gap), 190), hh = 30 + Math.ceil(a.length / cols) * (h + gap);
      if (x > LEFT && x + w > LEFT + W) { x = LEFT; y += rowH + 24; rowH = 0; }
      titles.push({ x, y, w, h: hh, name: o.how === 'type' ? manyOf(k) || className(k) : o.how === 'state' ? STATE_NAMES[k as 'ask'] : k, sub: String(a.length), ids: a.map((r) => r.id) });
      a.forEach((r, i) => box.set(r.id, { x: x + (i % cols) * (S.w + gap), y: y + 30 + Math.floor(i / cols) * (h + gap), w: S.w, h }));
      x += w + 28; rowH = Math.max(rowH, hh);
    }
    y += rowH;
  }
  out.height = y + 30;
  return out;
}
/** Щелчок по свёрнутой установке берёт её целиком */
export const wholeOf = (box: Box | undefined, id: string): string[] => (box?.members ? [...new Set([id, ...box.members.filter((r) => r.state !== 'void').map((r) => r.id)])] : [id]);
