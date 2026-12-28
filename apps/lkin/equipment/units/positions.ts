/** Позиции проекта одним списком: их читают «Теги», «Бланки», Офис и E3. */
import { posId } from './ids.js';
import type { ProjectState } from './docs.js';
import { AUTO, buildIndex, groupsWith, KD, letterOf } from './model.js';
import { nf, show1 } from './text.js';

export type PositionSource = 'xml' | 'spec' | 'hand' | 'cat';
export interface EquipmentPosition {
  id: string;
  /** Ключ внутри программы «Оборудование» */
  key: string;
  parentId: string | null;
  /** Установка или изделие со своим кодом, внутри которых считаются номера тегов */
  unitId: string;
  /** Буква типа; '?' — тип не узнан */
  letter: string;
  /** Вид: 'U' установка, 'V' вентилятор, 'Mk' привод… */
  kind: string;
  name: string;
  brand: string;
  spec: string;
  order: number;
  from: PositionSource;
  file: string;
  /** Обозначение установки из файла */
  nick: string;
  /** Код из файла, если он там есть */
  kks: string;
  /** Тег пока не нужен: человек ответил «Позже» или снял его */
  hold: boolean;
  /** Где стоит на самом деле: у изделия со своим кодом это установка, хотя номера у него отдельные */
  insideId: string | null;
  systemId: string;
  /** Блок установки: «1.2 Фильтр карманный»; пусто — не в блоке */
  block: string;
  /** Линия воздуха из расчёта ВЕРОСА; пусто — расчёта нет или место в нём не названо */
  line: '' | 'supply' | 'exhaust';
  groups: Array<[string, Array<[string, string, string, string?]>]>;
  productId: string;
}

/** Место блока → линия. Направление написано в самом расчёте, порядок линий в файле ничего не значит */
const linesOf = (m: any): Map<string, 'supply' | 'exhaust'> => new Map((m.lines || []).filter((l: any) => l.dir)
  .flatMap((l: any) => l.mono.flatMap((o: any) => o.blocks.filter((b: any) => b.pos).map((b: any) => [b.pos, /вытяж/i.test(l.dir) ? 'exhaust' : 'supply'] as const))));

export function positionsOf(projectId: string, S: ProjectState): EquipmentPosition[] {
  const X = buildIndex(S), ids = new Map<string, string>(), out: EquipmentPosition[] = [];
  const id = (key: string): string => { let v = ids.get(key); if (!v) ids.set(key, (v = posId(projectId, S.same[key] || key))); return v; };
  const spec = (e: any): string => {
    if (e.l === 'U') return e.m.lines.map((l: any) => [l.air ? nf(l.air) + ' м³/ч' : '', l.net ? nf(l.net) + ' Па' : ''].filter(Boolean).join(', ')).filter(Boolean).join(' / ');
    const G = groupsWith(e, S.edits) as any[];
    return (X.keys[e.l] || []).map((k: any) => { const p = (G.find((g) => g[0] === k[1]) || [0, []])[1].find((q: any) => q[0] === k[2]); return p && p[1] ? `${show1(p)} ${p[2] || ''}`.trim() : ''; }).filter(Boolean).slice(0, 2).join(', ');
  };
  const put = (e: any, more: Pick<EquipmentPosition, 'line' | 'parentId' | 'unitId' | 'insideId' | 'systemId' | 'from' | 'file' | 'nick'>) => {
    out.push({
      id: id(e.id), key: e.id, letter: (e.l === 'U' ? e.own || 'U' : letterOf(e)) || '?', kind: e.l, name: e.name, brand: e.brand || '', spec: spec(e), order: out.length,
      kks: e.kks || '', hold: !!S.hold[e.id] || (e.l !== 'U' && !AUTO(e.l) && S.hold[e.id] !== 0), groups: groupsWith(e, S.edits) as any, productId: String(e.productId || e.cat?.id || ''),
      block: e.unit && e.bpos ? `${e.bpos} ${X.all.get(`${e.unit.id}#${e.bpos}`)?.name || ''}`.trim() : '', ...more,
    });
  };
  const unit = (U: any) => {
    const me = id(U.id), nick = U.m.name, file = U.m.file || '', lines = linesOf(U.m);
    put(U, { line: '', parentId: null, unitId: me, insideId: null, systemId: me, from: U.m.sp && !U.m.calc ? 'spec' : 'xml', file, nick });
    for (const e of U.els) {
      const up = e.up && X.all.has(e.up) ? id(e.up) : me;
      put(e, { line: lines.get(e.bpos) || '', parentId: e.own ? null : up, unitId: e.own ? id(e.id) : me, insideId: up, systemId: me, from: e.added ? 'cat' : e.cg || e.calc || !U.m.sp ? 'xml' : 'spec', file: e.added ? '' : e.cg || e.calc ? U.m.calc : file, nick });
    }
  };
  const solo = (q: any) => {
    const e = X.all.get(q.id), top = q.upEq ? id(q.upEq) : null, up = q.up ? id(q.up) : null;
    put(e, { line: '', parentId: up || top, unitId: top || id(q.id), insideId: up || top, systemId: top || id(q.id), from: q.o ? 'spec' : 'cat', file: e.file || '', nick: e.kks || '' });
  };
  // Номера тегов идут в порядке строк файла: установки и отдельные изделия вперемешку, как в спецификации
  [...X.units.map((U: any) => [U.u.ord, () => unit(U)] as const), ...S.eq.map((q) => [q.ord, () => solo(q)] as const)].sort((a, b) => a[0] - b[0]).forEach((x) => x[1]());
  return out;
}

export const kindTitle = (kind: string): string => (kind === 'U' ? 'Установки' : (KD[kind as keyof typeof KD] || KD[''])[1] as string);
