/**
 * Загрузка тегов проекта из Excel: чья это строка файла и что она изменит. Чистый расчёт без базы и файла.
 *
 * Файл обычно выгружен отсюда же: у строки есть номер позиции, а рядом лежат значения на момент выгрузки.
 * Поэтому порядок строк не важен, а устаревший файл не затирает то, что с тех пор изменил коллега.
 * Чего не узнали точно, о том спрашиваем: угаданный тег хуже отсутствующего.
 */
import { alike, className, COMMON, hasCyrillic, latin, letterOf, parentCode, unitOf } from './classes.js';
import { fullTag, NO_TAG, TagModel } from './model.js';
import { letterByName, withProject } from './projectTags.js';
import type { TagSettings } from './settings.js';
import { wanted } from './sync.js';
import type { Position, TagRow, TagState } from './types.js';

export const CLEAR_WORD = 'СНЯТЬ', UNIT_NAME = 'Установка', COMMON_NAME = 'Общее для проекта';
export const MAX_LOAD_ROWS = 20_000;

/** Позиция проекта так, как она стоит в файле */
export interface SheetItem {
  pos: string;
  unit: string;
  name: string;
  /** Номер среди одинаковых в этой установке; пусто, если такая одна */
  no: string;
  /** Тег проекта сейчас */
  tag: string;
  /** Тег компании; пусто, если в проекте его нет */
  own: string;
  spec: string;
  /** У чего стоит деталь: «Вентилятор 2» */
  at: string;
  /** Установка или отдельное изделие целиком */
  top: boolean;
  /** `wait` — тег обещали дать позже, строки тега ещё нет */
  state: TagState | 'wait';
  code: string;
}
/** Строка файла; `n` — номер строки в Excel */
export interface SheetRow { n: number; unit: string; name: string; no: string; tag: string; id: string }
/** Что стояло в файле при выгрузке, по номеру позиции */
export type SheetBase = Record<string, { unit: string; name: string; no: string; tag: string }>;

/** Ответы человека в окне проверки */
export interface LoadChoice {
  /** Номер строки → `file` взять из файла, `base` оставить как в программе, `skip` пропустить или номер позиции */
  rows: Record<string, string>;
  /** Название нового элемента (nameKey) → буква типа */
  kinds: Record<string, string>;
  /** Менять и утверждённые теги: они станут черновиками */
  approved: boolean;
  /** Сменился тег установки: поменять начало тегов у её состава */
  follow: boolean;
  /** Одинаковые элементы без № разложить по порядку строк */
  order: boolean;
}
export const NO_CHOICE: LoadChoice = { rows: {}, kinds: {}, approved: false, follow: true, order: false };

export type LoadKind = 'change' | 'clear' | 'new' | 'same' | 'ask' | 'error';
/** О чём спрашиваем: значение изменили двое, одинаковых несколько, тип не узнан, тег утверждён */
export type LoadAsk = '' | 'clash' | 'which' | 'kind' | 'approved';
export interface LoadRow {
  n: number;
  kind: LoadKind;
  ask: LoadAsk;
  unit: string; name: string; no: string;
  /** Номер позиции; у новой и неузнанной пусто */
  pos: string;
  was: string;
  now: string;
  why: string;
  /** Из чего выбрать, если одинаковых несколько */
  pick?: Array<{ pos: string; text: string }>;
  /** Буква типа нового элемента */
  letter?: string;
  /** Номер позиции установки, в которую он встанет */
  unitPos?: string;
  /** Строки в файле нет: тег меняется вслед за установкой */
  follows?: boolean;
}
export interface LoadPlan { rows: LoadRow[]; counts: Record<LoadKind, number>; approved: number; follows: number }

export const nameKey = (s: string): string => alike(s.replace(/\s+/g, ' ').trim()).replace(/ё/g, 'е');
const unitKey = (s: string): string => latin(s).replace(/\s+/g, '');
const KIND_NAMES: Array<[RegExp, string]> = [
  [/^(датчик|реле).*перепад/i, 'P'], [/^(датчик|термопреобраз).*темпер/i, 'TT'], [/^датчик.*давлен/i, 'PT'], [/^термостат/i, 'TS'],
  [/^(электро)?двигатель/i, 'M'], [/^(электро)?привод/i, 'M'], [/^(сервисный|ремонтный) выключатель/i, 'SA'], [/^кнопка/i, 'SB'], [/^(клеммная коробка|коробка клеммная)/i, 'XT'],
];
/** Типы, которые «Оборудование» умеет завести внутри установки */
export const NEW_LETTERS = ['V', 'F', 'K', 'N', 'X', 'R', 'G', 'Y', 'S', 'A', 'M', 'UZ', 'SA', 'SB', 'PDS', 'PDT', 'TT', 'TS', 'PT', 'XT'] as const;
export function newLetter(name: string, tag: string): string {
  const own = KIND_NAMES.find(([re]) => re.test(name.trim()))?.[1], l = own === 'P' ? (/^реле/i.test(name.trim()) ? 'PDS' : 'PDT') : own ?? letterByName({ tag, name });
  return (NEW_LETTERS as readonly string[]).includes(l) ? l : '';
}

/** Позиции проекта в том порядке, в каком они идут в файле: установка, за ней её состав */
export function sheetItems(rows: readonly TagRow[], positions: readonly Position[], s: TagSettings, prefix: string): SheetItem[] {
  const live = rows.filter((r) => r.state !== 'void'), m = new TagModel(live, s, prefix), byPos = new Map(live.map((r) => [r.pos, r])), place = new Map(positions.map((p) => [p.id, p]));
  interface Raw extends Omit<SheetItem, 'no' | 'at'> { order: number; group: string; up: string }
  const out: Raw[] = [], label = (r: TagRow): string => { const t = m.main(r); return t === NO_TAG ? r.nick || r.name : t; };
  for (const r of live) {
    const top = !r.code.includes('-'), root = m.byCode.get(unitOf(r.code));
    out.push({
      pos: r.pos, group: unitOf(r.code), unit: root ? label(root) : COMMON_NAME, name: top && letterOf(r.code) === 'U' ? UNIT_NAME : r.name || m.name(r), tag: r.proj, own: m.solo ? '' : m.own(r.code), spec: r.spec, top,
      state: r.state, code: r.code, order: r.order, up: top ? '' : m.byCode.get(parentCode(r.code))?.pos ?? '',
    });
  }
  for (const p of positions) {
    if (byPos.has(p.id) || !p.hold || !wanted(p, s)) continue;
    const root = byPos.get(p.unitId), home = place.get(p.unitId), up = p.parentId && p.parentId !== p.unitId ? p.parentId : '';
    out.push({
      pos: p.id, group: root ? unitOf(root.code) : `~${p.unitId}`, unit: root ? label(root) : String(home?.kks || home?.nick || home?.name || ''), name: !p.parentId && p.letter === 'U' ? UNIT_NAME : String(p.name || className(p.letter)),
      tag: '', own: '', spec: String(p.spec || ''), top: !p.parentId, state: 'wait', code: '', order: Number(p.order) || 0, up,
    });
  }
  const at = new Map<string, number>();
  out.sort((a, b) => (a.group < b.group ? -1 : a.group > b.group ? 1 : Number(b.top) - Number(a.top) || a.order - b.order || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0)));
  const many = new Map<string, number>(), key = (r: Raw) => `${r.group}|${nameKey(r.name)}`;
  for (const r of out) many.set(key(r), (many.get(key(r)) ?? 0) + 1);
  const items = out.map((r): SheetItem & { up: string } => {
    const k = key(r), n = (at.get(k) ?? 0) + 1;
    at.set(k, n);
    const { group: _, order: __, ...rest } = r;
    return { ...rest, no: many.get(k)! > 1 ? String(n) : '', at: '' };
  });
  const byId = new Map(items.map((i) => [i.pos, i]));
  return items.map(({ up, ...i }) => { const p = byId.get(up); return { ...i, at: p && !p.top ? `${p.name}${p.no ? ` ${p.no}` : ''}` : '' }; });
}

/** Тег из ячейки: без пробелов, похожие русские буквы латинские, `_KT10` дополнен тегом установки */
export function cellTag(raw: string, unitTag: string, s: TagSettings, prefix: string): { tag: string; note: string; bad: string } {
  const flat = raw.replace(/\s+/g, '').toUpperCase(), t = latin(flat), note = t === flat ? '' : 'Русские буквы заменены латинскими';
  const full = t.startsWith('_') ? unitTag + t : withProject(s.project, t, prefix);
  const bad = hasCyrillic(full) ? 'В теге русские буквы' : t.startsWith('_') && !unitTag ? 'У установки нет тега, впишите тег элемента целиком' : !/^[A-Z0-9][\x21-\x7e]*$/.test(full) || /[/#|"'<>]/.test(full) ? 'В теге недопустимый знак' : full.length > 100 ? 'Тег длиннее 100 знаков' : '';
  return { tag: full, note, bad };
}

/** Что сделает файл. Ничего не пишет: сервер считает это под замком ещё раз и пишет ровно посчитанное */
export function planLoad(file: readonly SheetRow[], base: SheetBase, rows: readonly TagRow[], positions: readonly Position[], s: TagSettings, prefix: string, choice: LoadChoice = NO_CHOICE, mayCreate = true): LoadPlan {
  const items = sheetItems(rows, positions, s, prefix), byPos = new Map(items.map((i) => [i.pos, i])), tops = new Map<string, SheetItem>();
  const place = new Map(positions.map((p) => [p.id, p])), inside = new Set(positions.flatMap((p) => (p.insideId ? [p.id] : [])));
  // ── как могли назвать установку ──
  const names = new Map<string, Set<string>>(), aliases = new Map<string, Set<string>>(), kids = new Map<string, SheetItem[]>();
  const call = (index: Map<string, Set<string>>, what: string, unit: string) => { const k = unitKey(what); if (!k) return; const a = index.get(k); if (a) a.add(unit); else index.set(k, new Set([unit])); };
  const live = new Map(rows.filter((r) => r.state !== 'void').map((r) => [r.pos, r]));
  /** Установка узнаётся по своей группе: у двух установок без тега надпись бывает одинаковой */
  const groupOf = (i: SheetItem): string => {
    if (i.code) return unitOf(i.code);
    const root = place.get(i.pos)?.unitId ?? i.pos;
    const parent = byPos.get(root);
    return parent?.code ? unitOf(parent.code) : `~${root}`;
  };
  for (const i of items) {
    const g = groupOf(i), k = `${g}|${nameKey(i.name)}`, a = kids.get(k);
    if (a) a.push(i); else kids.set(k, [i]);
    if (i.top) tops.set(g, i);
    call(names, i.unit, g);
    if (!i.top || !i.code) continue;
    const r = live.get(i.pos)!;
    // Точное имя сильнее прежнего и запасного: их смотрим, только если точного нет
    for (const x of [i.own, i.own.startsWith(prefix) ? i.own.slice(prefix.length) : '', i.tag.startsWith(prefix) ? i.tag.slice(prefix.length) : '', r.nick, r.old]) call(aliases, x, g);
  }

  const out: LoadRow[] = [], used = new Map<string, number>(), ids = new Map<string, number>();
  for (const r of file) if (r.id) ids.set(r.id, (ids.get(r.id) ?? 0) + 1);
  const same = (a: string, b: string) => nameKey(a) === nameKey(b);
  interface Found { r: SheetRow; item?: SheetItem; group: string; stop?: string; many?: SheetItem[] }
  const find = (r: SheetRow): Found => {
    const b = base[r.id], mine = b ? byPos.get(r.id) : undefined;
    if (b && unitKey(b.unit) === unitKey(r.unit) && same(b.name, r.name) && b.no === r.no) {
      if (!mine) return { r, group: '', stop: 'После выгрузки эту позицию убрали. Скачайте свежий шаблон' };
      return { r, item: mine, group: groupOf(mine) };
    }
    const key = unitKey(r.unit), hits = [...(names.get(key) ?? aliases.get(key) ?? [])];
    if (hits.length !== 1) return { r, group: '', stop: !r.unit ? 'Не указан тег установки' : hits.length ? 'Таких установок в проекте несколько' : 'Такой установки в проекте нет' };
    const g = hits[0], top = tops.get(g);
    if (top && (same(r.name, top.name) || same(r.name, UNIT_NAME) || (!r.name && !b))) return { r, item: top, group: g };
    if (!r.name) return { r, group: g, stop: 'Не указан элемент' };
    const list = kids.get(`${g}|${nameKey(r.name)}`) ?? [], hit = r.no ? list.find((i) => (i.no || '1') === r.no) : list.length === 1 ? list[0] : undefined;
    if (hit) return { r, item: hit, group: g };
    // Уточнение вроде «Вентилятор приточный» допустимо только для единственной
    // позиции этого имени. Другое имя не даёт права писать по старому скрытому коду.
    if (mine && mine.code && !mine.top && !list.length && ids.get(r.id) === 1 && groupOf(mine) === g &&
        !r.no && !b.no && !mine.no && same(mine.name, b.name) && nameKey(r.name).startsWith(nameKey(b.name) + ' ') &&
        newLetter(r.name, '') === letterOf(mine.code) && newLetter(b.name, '') === letterOf(mine.code)) {
      return { r, item: mine, group: g };
    }
    if (list.length) return r.no ? { r, group: g, stop: `Под № ${r.no} такого элемента нет, их ${list.length}` } : { r, group: g, many: list };
    return { r, group: g };
  };
  const found = file.filter((r) => r.unit || r.name || r.tag).map(find);

  // ── одинаковые без №: выбрал человек или разложены по порядку строк ──
  const claimed = new Set(found.flatMap((f) => f.item?.pos ?? [])), asks = new Map<string, Found[]>();
  for (const f of found) if (f.many && choice.rows[f.r.n] !== 'skip') {
    const pick = choice.rows[f.r.n], item = f.many.find((i) => i.pos === pick);
    if (item && !claimed.has(item.pos)) { f.item = item; claimed.add(item.pos); continue; }
    const k = `${f.group}|${nameKey(f.r.name)}`, a = asks.get(k);
    if (a) a.push(f); else asks.set(k, [f]);
  }
  if (choice.order) for (const list of asks.values()) {
    const free = list[0].many!.filter((i) => !claimed.has(i.pos));
    if (free.length === list.length) list.forEach((f, i) => { f.item = free[i]; claimed.add(free[i].pos); });
  }

  // ── теги установок считаются первыми: от них зависят короткие теги состава ──
  const unitNow = new Map<string, string>(), solo = !s.project.company;
  for (const [g, t] of tops) unitNow.set(g, t.tag || (solo ? '' : t.own));
  const judge = (f: Found): void => {
    const { r, item, group } = f, line: LoadRow = { n: r.n, kind: 'same', ask: '', unit: r.unit, name: r.name, no: r.no, unitPos: tops.get(group)?.pos, pos: item?.pos ?? '', was: item?.tag ?? '', now: '', why: '' };
    const put = (kind: LoadKind, why = '', o: Partial<LoadRow> = {}) => { out.push({ ...line, kind, why, ...o }); };
    if (f.stop) return put('error', f.stop, { now: r.tag });
    if (choice.rows[r.n] === 'skip') return put('same', 'Пропущено по вашему ответу', { now: r.tag });
    if (!item && f.many) return put('ask', 'Одинаковых элементов несколько, а № не указан', { ask: 'which', now: r.tag, pick: f.many.map((i) => ({ pos: i.pos, text: `№ ${i.no}${i.at ? `, ${i.at}` : ''}${i.tag || i.own ? `, ${i.tag || i.own}` : ''}` })) });
    if (item) {
      const before = used.get(item.pos);
      if (before) return put('error', `Эта позиция уже есть в строке ${before}`, { now: r.tag });
      used.set(item.pos, r.n);
    }
    if (!r.tag) return item ? put('same', item.tag ? 'Ячейка пустая' : '') : put('error', 'Такого элемента в установке нет, а тег не вписан');
    // После сортировки без скрытой колонки сравниваем со снимком найденной позиции.
    // Нестандартный старый тег не нормализуем, пока саму ячейку не изменили.
    const b = item ? base[item.pos] : undefined;
    if (item && (r.tag === b?.tag || r.tag === item.tag)) {
      return put('same', r.tag !== item.tag ? 'После выгрузки файла тег изменил другой человек, он остаётся' : '', { now: item.tag });
    }
    const clear = r.tag.replace(/\s+/g, '').toUpperCase() === CLEAR_WORD, c = clear ? { tag: '', note: '', bad: '' } : cellTag(r.tag, unitNow.get(group) ?? '', s, prefix);
    line.now = c.tag;
    if (c.bad) return put('error', c.bad);
    if (!item) {
      if (clear) return put('error', 'Такого элемента в установке нет, снимать нечего');
      if (group === COMMON || !tops.has(group)) return put('error', 'Общее для проекта заводится в «Оборудовании»');
      // Изделие со своим кодом стоит внутри чужой установки: состав у него ведёт «Оборудование»
      const home = place.get(tops.get(group)!.pos);
      if (!home || home.parentId || inside.has(home.id)) return put('error', 'Этому изделию элементы добавляют в «Оборудовании»');
      if (!mayCreate) return put('error', 'Такого элемента в установке нет, а добавлять элементы у вас нет права');
      const chosen = choice.kinds[nameKey(r.name)] ?? '', letter = (NEW_LETTERS as readonly string[]).includes(chosen) ? chosen : newLetter(r.name, c.tag);
      if (letter === 'XT' && !s.also.box) return put('error', 'Теги клеммных коробок выключены в настройках', { letter });
      return letter ? put('new', c.note, { letter, unitPos: home.id }) : put('ask', 'Не узнан тип элемента', { ask: 'kind' });
    }
    if (c.tag === item.tag) return put('same');
    if (b && c.tag === b.tag) return put('same', 'После выгрузки файла тег изменил другой человек, он остаётся');
    if (item.state === 'out') return put('error', 'Тег выдан, его номер закреплён');
    if (b && b.tag !== item.tag) {
      if (choice.rows[r.n] === 'base') return put('same', 'Оставлено как в программе');
      if (choice.rows[r.n] !== 'file') return put('ask', `Пока файл был у вас, в программе стало ${item.tag || 'пусто'}`, { ask: 'clash' });
    }
    if (item.state === 'ok' && item.tag && !choice.approved) return put('ask', 'Тег уже утверждён', { ask: 'approved' });
    put(clear ? 'clear' : 'change', c.note);
  };
  for (const f of found) if (f.item?.top) judge(f);
  const parents = new Map<string, LoadRow>();
  for (const l of out) if (l.kind === 'change' || l.kind === 'clear') {
    parents.set(l.pos, l);
    unitNow.set(groupOf(byPos.get(l.pos)!), l.now);
  }
  for (const f of found) if (!f.item?.top) judge(f);

  // У явной правки, пропуска и правки коллеги приоритет над сменой начала тега.
  const busy = new Set(out.filter((l) => l.pos && (l.kind !== 'same' || choice.rows[l.n] === 'skip' || choice.rows[l.n] === 'base')).map((l) => l.pos));
  const candidates: LoadRow[] = [];
  for (const i of items) {
    if (i.top || !i.code || i.state === 'out' || busy.has(i.pos)) continue;
    const root = tops.get(groupOf(i)), l = root && parents.get(root.pos);
    if (!l || !l.was || !l.now || !i.tag.startsWith(l.was) || !/^[-_.]/.test(i.tag.slice(l.was.length))) continue;
    if (base[i.pos] && base[i.pos].tag !== i.tag) continue;
    const now = l.now + i.tag.slice(l.was.length);
    const bad = cellTag(now, '', s, prefix).bad;
    candidates.push({ n: l.n, kind: bad ? 'error' : 'change', ask: '', unit: l.now, unitPos: l.pos, name: i.name, no: i.no, pos: i.pos, was: i.tag, now, why: bad || 'Вслед за установкой', follows: true });
  }
  const locked = (l: LoadRow) => !choice.approved && byPos.get(l.pos)?.state === 'ok';
  const extra = choice.follow ? candidates.filter((l) => !locked(l)) : [];
  const short = new Set(file.filter((r) => r.tag.trim().startsWith('_')).map((r) => r.n));
  rejectDuplicates([...out, ...extra], items, rows, s, prefix, short);

  // Возвращаем исходную строку вместо автоматической, если установка не прошла.
  const accepted = (l: LoadRow) => parents.get(l.unitPos!)?.kind === 'change';
  const active = candidates.filter(accepted), following = extra.filter(accepted);
  const follows = active.length, approved = out.filter((l) => l.ask === 'approved').length + (choice.follow ? active.filter(locked).length : 0);
  const replaced = new Set(following.map((l) => l.pos));
  const result = out.filter((l) => !replaced.has(l.pos) || l.kind !== 'same').concat(following);
  result.sort((a, b) => a.n - b.n || Number(!!a.follows) - Number(!!b.follows));
  const counts: LoadPlan['counts'] = { change: 0, clear: 0, new: 0, same: 0, ask: 0, error: 0 };
  for (const l of result) counts[l.kind]++;
  return { rows: result, counts, approved, follows };
}

/** Сначала считаем все перемещения сразу: обмен тегами, даже по кругу, допустим.
 * Если строка отклонена, её прежний тег снова занят. Смотрим только те строки,
 * которые его запросили, и зависимые от отклонённого тега установки.
 */
function rejectDuplicates(lines: LoadRow[], items: SheetItem[], rows: readonly TagRow[], s: TagSettings, prefix: string, short: Set<number>): void {
  const reserved = new Map<string, string>(), company = new Map<string, string>();
  for (const r of rows) {
    if (r.state === 'void') {
      if (r.proj) reserved.set(r.proj, `Тег был у снятой позиции ${r.old || r.code}`);
    } else if (s.project.company) company.set(fullTag({ code: r.code, proj: '' }, s, prefix), r.pos);
  }
  const moving = new Set<string>(), targets = new Map<string, LoadRow[]>(), dependent = new Map<string, LoadRow[]>();
  const add = (map: Map<string, LoadRow[]>, key: string, l: LoadRow) => {
    const list = map.get(key);
    if (list) list.push(l); else map.set(key, [l]);
  };
  for (const l of lines) {
    if (l.kind !== 'change' && l.kind !== 'clear' && l.kind !== 'new') continue;
    if (l.pos) moving.add(l.pos);
    if (l.now) add(targets, l.now, l);
    if (l.unitPos && l.unitPos !== l.pos && (l.follows || short.has(l.n))) add(dependent, l.unitPos, l);
  }
  for (const i of items) if (i.tag && !moving.has(i.pos)) {
    reserved.set(i.tag, `Тег уже стоит: ${i.unit}, ${i.name}${i.no ? ` № ${i.no}` : ''}`);
  }
  const rejected: LoadRow[] = [];
  const reject = (l: LoadRow, why: string) => {
    if (l.kind === 'error') return;
    l.kind = 'error';
    l.why = why;
    rejected.push(l);
  };
  for (const [tag, list] of targets) {
    const owner = company.get(tag);
    for (const l of list) {
      if (reserved.has(tag)) reject(l, reserved.get(tag)!);
      else if (owner && owner !== l.pos) reject(l, 'Такой тег компании уже есть');
      else if (list.length > 1) reject(l, `Тег повторяется, строка ${list[l === list[0] ? 1 : 0].n}`);
    }
  }
  for (const l of rejected) {
    if (l.was) for (const other of targets.get(l.was) ?? []) reject(other, `Тег остаётся у позиции: ${l.unit}, ${l.name}`);
    if (l.pos) for (const child of dependent.get(l.pos) ?? []) reject(child, 'Новый тег установки не принят, проверьте его или впишите тег элемента целиком');
  }
}

/** Поставить посчитанное строкам тегов. Утверждённый тег с новым кодом снова черновик */
export function setTags(rows: readonly TagRow[], lines: readonly Pick<LoadRow, 'kind' | 'pos' | 'now'>[]): TagRow[] {
  const want = new Map(lines.filter((l) => l.kind === 'change' || l.kind === 'clear').map((l) => [l.pos, l.now]));
  return rows.map((r) => {
    const t = r.state === 'void' ? undefined : want.get(r.pos);
    if (t === undefined || t === r.proj) return r;
    return { ...r, proj: t, origin: 'hand', ruleKind: '', rulePrefix: '', ruleNumber: 0, old: r.proj || r.old, state: r.state === 'ok' && r.proj ? 'draft' : r.state };
  });
}

// ── чем обмениваются окно и сервер ──
/** Строка, которую не загрузили: уходит в файл «Осталось исправить» */
export interface RestRow extends SheetRow { why: string }
export type SheetField = 'unit' | 'name' | 'no' | 'tag';
/** Номер столбца, начиная с нуля; -1 — такого столбца нет */
export type SheetColumns = Record<SheetField, number>;
export interface LoadInput { /** Имя файла */ name: string; /** Содержимое, base64 */ file: string; columns?: SheetColumns; choice: LoadChoice }
export interface LoadReply {
  plan: LoadPlan;
  /** Отпечаток посчитанного: с ним же просят записать */
  mark: string;
  /** Файл выгружен из этой программы: столбцы известны */
  ours: boolean;
  heads: string[];
  columns: SheetColumns;
  /** Первые строки файла: по ним человек узнаёт столбцы */
  sample: string[][];
}
export interface LoadNote { id: string; name: string; at: string; who: string; changed: number; made: number; cleared: number; undone: boolean }
/** `kept` — что останется как есть: с тех пор меняли или тег выдан */
export interface UndoCount { back: number; kept: number; mark: string }
