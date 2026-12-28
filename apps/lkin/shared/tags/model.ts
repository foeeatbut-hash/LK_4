/** Теги проекта целиком: как тег выглядит, что внутри чего стоит, какие свойства показывать. */
import {
  alike, className, COMMON, count, depthOf, groupOf, isStandalone, letterOf, parentCode, STANDALONE, unitOf, within,
} from './classes.js';
import { nameOf } from './names.js';
import { shownCode } from './projectTags.js';
import type { TagSettings } from './settings.js';
import type { Actuality, TagRow, TagState } from './types.js';

export const NO_TAG = 'Без тега';
export const STATE_NAMES: Record<TagState | 'ask', string> = { ask: 'Есть вопрос', draft: 'Черновик', ok: 'Утверждён', out: 'Выдан', void: 'Снят' };
export const ACT_NAMES: Record<Actuality, string> = { none: 'Без отметки', actual: 'Актуально', info: 'В работе', warning: 'Проверить', critical: 'Критично', draft: 'Устарело' };

/** Тег так, как его читает человек. Одно место для сервера и окна. */
export const fullTag = (r: Pick<TagRow, 'code' | 'proj'>, s: TagSettings, prefix: string): string =>
  r.proj || (s.project.company ? prefix + shownCode(r.code, s.letters) : '');

export type Field = 'main' | 'code' | 'name' | 'nick' | 'brand' | 'spec' | 'type' | 'parent' | 'stw' | 'actw' | 'file' | 'old' | 'inn' | 'no';
export interface TagPart { text: string; title: string; code?: string; /** начало тега проекта для отбора */ start?: string }

export class TagModel {
  readonly units = new Map<string, TagRow[]>();
  readonly byCode = new Map<string, TagRow>();
  readonly byId = new Map<string, TagRow>();
  readonly byPos = new Map<string, TagRow>();
  readonly solo: boolean;
  private readonly names = new Map<string, string>();

  constructor(readonly rows: readonly TagRow[], readonly settings: TagSettings, /** «25017-» */ readonly prefix: string) {
    this.solo = !settings.project.company;
    for (const r of rows) {
      const u = unitOf(r.code), a = this.units.get(u);
      if (a) a.push(r); else this.units.set(u, [r]);
      this.byId.set(r.id, r);
      if (r.state !== 'void' || !this.byCode.has(r.code)) this.byCode.set(r.code, r);
      if (r.state !== 'void' || !this.byPos.has(r.pos)) this.byPos.set(r.pos, r);
    }
  }
  show(code: string): string { return shownCode(code, this.settings.letters); }
  /** Тег компании; в проекте без него стоит тег проекта */
  own(code: string): string { return this.solo ? this.byCode.get(code)?.proj || NO_TAG : this.prefix + this.show(code); }
  main(r: TagRow): string { return r.proj || this.own(r.code); }
  name(r: TagRow): string {
    let n = this.names.get(r.id);
    if (n === undefined) { n = nameOf(r, this.settings.names, (c) => this.byCode.has(c)); this.names.set(r.id, n); }
    return n;
  }
  root(r: TagRow): TagRow | undefined { return this.byCode.get(unitOf(r.code)); }
  nick(code: string): string { return this.byCode.get(code)?.nick ?? ''; }
  /** Живые строки: позиция и всё, что в ней стоит */
  family(r: TagRow): TagRow[] { return (this.units.get(unitOf(r.code)) ?? []).filter((k) => k.state !== 'void' && within(k.code, r.code)); }
  inside(r: TagRow): TagRow[] { return this.family(r).filter((k) => k !== r); }

  /** Части тега: 25017 | U012 | V01 | M01 или 10 | SAD60 | AH001 | KN01 | M01 */
  parts(r: TagRow): TagPart[] {
    const p = r.code.split('-'), out: TagPart[] = [], project = { text: this.prefix.slice(0, -1), title: 'Проект' };
    if (!this.solo) {
      if (project.text) out.push(project);
      p.forEach((t, i) => {
        const code = p.slice(0, i + 1).join('-');
        out.push({ code, text: i ? t : this.show(t), title: i ? className(letterOf(t)) : isStandalone(t) ? STANDALONE[t[0]][1] : t === COMMON ? 'Общее' : (this.nick(t) || 'Установка') });
      });
      return out;
    }
    let was = '';
    p.forEach((_, i) => {
      const code = p.slice(0, i + 1).join('-'), t = this.byCode.get(code)?.proj ?? '';
      if (!t) return;
      if (i) { out.push({ code, text: was && t.startsWith(was) ? t.slice(was.length).replace(/^[-_.]+/, '') : t, title: className(letterOf(code)) }); was = t; return; }
      was = t;
      const b = this.prefix && t.startsWith(this.prefix) ? t.slice(this.prefix.length) : t, kks = /^(\d{2})([A-Z]{3}\d{2})([A-Z]{2}\d{3}[A-Z]?)$/.exec(b);
      if (b !== t) out.push(project);
      if (kks) out.push({ text: kks[1], title: 'Блок', start: kks[1] }, { text: kks[2], title: 'Система', start: kks[1] + kks[2] });
      out.push({ code, text: kks ? kks[3] : b, title: 'Установка', start: b });
    });
    return out;
  }
  /** Последняя часть тега */
  tail(r: TagRow): string {
    if (this.solo) { const p = this.parts(r); return r.code.includes('-') && p.length ? p[p.length - 1].text : this.bare(r); }
    if (r.proj) return this.bare(r);
    const c = this.show(r.code).split('-');
    return isStandalone(r.code) ? c.slice(c.length > 1 ? 1 : 0).join('-') : c[c.length - 1];
  }
  /** Без кода проекта впереди */
  bare(r: TagRow): string { const t = this.main(r); return this.prefix && t.startsWith(this.prefix) ? t.slice(this.prefix.length) : t; }
  label(r: TagRow, how: 'full' | 'unit' | 'short'): string { return how === 'full' ? this.main(r) : how === 'short' ? this.tail(r) : this.bare(r); }

  stateOf(r: TagRow): TagState | 'ask' { return r.question && r.state !== 'void' ? 'ask' : r.state; }
  value(r: TagRow, f: Field): string {
    switch (f) {
      case 'main': return this.main(r);
      case 'code': return this.own(r.code);
      case 'name': return this.name(r);
      case 'nick': return r.code.includes('-') || r.nick === this.main(r) ? '' : r.nick;
      case 'type': return className(letterOf(r.code));
      case 'parent': { const up = r.code.includes('-') ? this.byCode.get(parentCode(r.code)) : undefined; return up ? this.main(up) : r.code.startsWith(`${COMMON}-`) ? 'Общее для проекта' : ''; }
      case 'stw': return STATE_NAMES[this.stateOf(r)];
      case 'actw': return ACT_NAMES[r.act];
      case 'file': return r.file || this.root(r)?.file || '';
      case 'inn': return `Внутри: ${this.inside(r).length}`;
      case 'brand': return r.brand;
      case 'spec': return r.spec;
      case 'old': return r.old;
      default: return '';
    }
  }
  matches(r: TagRow, query: string): boolean {
    const q = alike(query.trim());
    if (!q) return true;
    const root = this.root(r);
    return alike([this.main(r), this.own(r.code), this.name(r), r.brand, r.old, r.proj, root?.nick ?? '', root?.kind ?? ''].join(' ')).includes(q);
  }
  group(r: TagRow): string { return groupOf(r.code); }

  /** Взятое: установка целиком, если взята она сама, иначе отдельные элементы */
  objects(ids: Iterable<string>): TagRow[] {
    const rs = [...ids].flatMap((id) => this.byId.get(id) ?? []), tops = new Set(rs.filter((r) => depthOf(r.code) === 1).map((r) => r.code));
    return rs.filter((r) => depthOf(r.code) === 1 || !tops.has(unitOf(r.code)));
  }
  /** «2 установки и 5 элементов» */
  words(ids: Iterable<string>): string {
    const o = this.objects(ids), tops = o.filter((r) => !r.code.includes('-')), rest = o.length - tops.length, all = tops.every((r) => r.code[0] === 'U');
    return [
      tops.length ? all ? count(tops.length, 'установка', 'установки', 'установок') : `${count(tops.length, 'единица', 'единицы', 'единиц')} оборудования` : '',
      rest ? count(rest, 'элемент', 'элемента', 'элементов') : '',
    ].filter(Boolean).join(' и ');
  }
}
