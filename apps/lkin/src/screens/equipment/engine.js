/**
 * Экран «Оборудования»: дерево, карточка, таблицы, загрузка файлов, подбор из каталога.
 *
 * Перенесён с принятого холста и живёт одной функцией: у каждого открытого окна
 * своё состояние. Рисует сам в своём корне (ShadowRoot), React даёт только окно и
 * связь с базой: ENV (src/screens/Equipment.tsx). Правила состава, разбор файлов и
 * запись — в equipment/units, они общие с сервером.
 *
 * S — состав проекта, V — что на экране, IX — все позиции по ключу, A — действия
 * кнопок (data-a), render() перерисовывает всё, change() — единственный путь правки.
 */
import { AUTO, buildIndex, groupsWith, KD as KINDS, ONE, TYP, typeOf } from '../../../equipment/units/model.js';
import { Clash, diffState, emptyState, invert, joinState, patchState, replaceOwners, shot, stamp, toWire } from '../../../equipment/units/docs';
import { posId } from '../../../equipment/units/ids';
import { blocksOf, clsOf, cmpEl, EG, layM, pairs, SG, spFile, spPar, spRead, spSoloRec, spUnit, topC, xlsxRows } from '../../../equipment/units/specification.js';
import { latin, nf, plural, R1, show1, toN } from '../../../equipment/units/text.js';
import { parseXml } from '../../../equipment/units/verosa.js';

export function mountEquipment(ENV) {
const ROOT = ENV.root, FRAME = ENV.frame, PRE = ENV.project.code ? ENV.project.code + '-' : '';
const $ = (q) => ROOT.querySelector(q), byId = (id) => ROOT.getElementById(id);
const on = (t, ev, fn) => t.addEventListener(ev, fn, { signal: ENV.signal });
const rect0 = () => { const r = ENV.host.getBoundingClientRect(); return { l: r.left, t: r.top, k: r.width / ENV.host.offsetWidth || 1 }; };
const esc = (s) => String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Ключевые характеристики считаются по составу проекта, поэтому у окна свой список видов
const KD = Object.fromEntries(Object.entries(KINDS).map(([k, v]) => [k, [...v]]));
const CAN = (l) => !!(KD[l] || KD[''])[0], CANE = (e) => CAN(e.l); // тег вообще бывает
const CH = { К: 'клапан', Ф: 'фильтр', ТО: 'нагреватель', ЭК: 'электронагреватель', ФО: 'охладитель', В: 'вентилятор', Кр: 'рециркуляция' };

let S = emptyState(), IX = new Map(), UL = [], undo = [];
const V = { cat: '', card: false, gshut: new Set(), ps: '', shutB: new Set(), page: 'sum', km: 'cards', prev: '', kind: 'V', unit: '', open: new Set(), openB: new Set(), openG: new Set(), more: new Set(), gu: '', openK: new Set(), shutQ: new Set(), shutK: new Set(), tv: 'comp', shut: new Set(), q: '', by: { sum: 'type', kind: '' }, f: {}, s: {}, cols: {}, sel: new Set(), cur: null, load: null, modal: null, edit: '', ce: null, fresh: new Set() };

/* ---------- данные ---------- */
const blank = () => ({ ...emptyState(), tags: {}, nc: S.nc });
function index() {
  UPS = null; CHK = null; const X = buildIndex(S); IX = X.all; UL = X.units; EQK = X.onSolo;
  for (const k in KD) KD[k][2] = X.keys[k];
  UW = UL.length + S.eq.length > 999 ? 4 : 3;
}
let EQK = new Map(), CHK = null, UW = 3;
const all = () => [...IX.values()].filter((e) => e.l !== 'U' && e.l !== '#');
const tagOf = (id) => (S.tags[id] || {}).c || '';
// S.nc: в проекте нет тега компании, тогда тег один, проектный, и части берутся из него самого
const full = (id) => { const e = IX.get(id); if (!e) return ''; const t = tagOf(id); if (!t) return ''; if (S.nc) return projT(id); if (S.tags[id].f) return S.tags[id].f; if (e.l === 'U') return PRE + t; const p = e.unit && !e.own ? tagOf(e.unit.id) : ''; return PRE + (p ? p + '-' : '') + t; };
const shortT = (id) => { const t = full(id); if (S.nc) return t; return t ? t.slice(PRE.length) : ''; };
// Тег проекта главный: он первым, тег компании под ним мелко. Пока его нет, показываем тег компании
const projT = (id) => { const p = (S.tags[id] || {}).p || ''; return S.nc ? p.replace(PRE, '') : p; }, topT = (id) => projT(id).replace(PRE, '') || shortT(id), fullT = (id) => projT(id) || full(id);
const tagM = (id) => `<b class="m${projT(id) ? ' pt' : ''}"><bdi>${esc(topT(id))}</bdi></b>`, tag2 = (id) => (projT(id) && !S.nc ? `<span class="t2">${tagM(id)}<small class="m">${esc(full(id))}</small></span>` : tagM(id));
const groupsOf = (e) => groupsWith(e, S.edits);
// Одна марка из базы проекта может отличаться от общей, поэтому считается отдельно
const mk = (e) => (e.brand || e.name) + (e.base === 'project' ? ' (база проекта)' : '');
const par = (e, g, k) => { for (const [t, ps] of groupsOf(e)) if (t === g) for (const p of ps) if (p[0] === k) return p; return null; };
const keyVal = (e, i) => { const k = KD[e.l] && KD[e.l][2][i]; return k ? par(e, k[1], k[2]) : null; };
const sizeOf = (e) => { const m = e.l === 'K' && /-(\d{3,4})-(\d{3,4})-/.exec(e.brand); return m ? `${+m[1]}×${+m[2]} мм` : ''; };

/* ---------- правки, отмена и запись в базу ---------- */
const uid = () => { const b = crypto.getRandomValues(new Uint8Array(9)); return [...b].map((x) => (x % 36).toString(36)).join(''); };
const freeKey = (k, M) => (M.has(k) ? k + uid() : k), nextOrd = () => 1 + Math.max(0, ...[...S.units, ...S.eq].map((x) => x.ord || 0));
const pid = (id) => posId(ENV.project.id, S.same[id] || id);
// Тег снят или не поставлен: «Теги» сами его не дадут. Тем, кому тег обычно не нужен, наоборот, отмечаем, что он есть
const setHold = (id, l, held) => { const plain = l === 'U' || AUTO(l); if (held === plain) S.hold[id] = held ? 1 : 0; else delete S.hold[id]; };
function change(text, fn, quiet) {
  if (!ENV.canEdit) { toast('Нет права менять оборудование'); return false; }
  const before = shot(S), t0 = { ...S.tags }, had = IX, same0 = { ...S.same }; fn(); index();
  const p0 = new Set(Object.keys(t0).map((k) => same0[k] || k)), p1 = new Set(Object.keys(S.tags).map((k) => S.same[k] || k)), gave = Object.keys(S.tags).filter((k) => !p0.has(S.same[k] || k)), took = Object.keys(t0).filter((k) => !p1.has(same0[k] || k));
  for (const [id, e] of IX) if (e.l !== '#' && !had.has(id) && !S.tags[id]) setHold(id, e.l, true);
  gave.forEach((id) => IX.has(id) && setHold(id, IX.get(id).l, false)); took.forEach((id) => IX.has(id) && setHold(id, IX.get(id).l, true));
  const P = diffState(before, S), gone = new Set(P.filter((c) => c.op === 'drop').map((c) => c.key)); if (gone.size) { S = { ...replaceOwners(S, gone, []), tags: S.tags, nc: S.nc }; index(); }
  if (!P.length && !gave.length && !took.length) { render(); return false; }
  undo.push([text, P, { gave, took: took.map((k) => [k, t0[k]]) }]); if (undo.length > 40) undo.shift();
  send(P, gave, took); if (!quiet) toast(text, true); render(); return true;
}
function back() {
  const u = undo.pop(); if (!u || !ENV.canEdit) return; const P = invert(u[1]), { tags, nc } = S;
  try { S = { ...patchState(S, P), tags, nc }; } catch (e) { if (!(e instanceof Clash)) throw e; head(); return toast('Не отменить: это место с тех пор изменил другой сотрудник'); }
  u[2].gave.forEach((k) => delete S.tags[k]); u[2].took.forEach(([k, t]) => { S.tags[k] = t; }); index();
  V.sel = new Set([...V.sel].filter((x) => IX.has(x))); send(P, u[2].took.map((x) => x[0]), u[2].gave);
  if (V.page === 'all' && V.unit && !IX.has(V.unit)) home(); render(); toast('Отменено: ' + u[0].toLowerCase());
}
// Правки уходят в базу по очереди, экран их не ждёт. Нет связи — очередь стоит и повторяет сама; отказ — показываем то, что в базе
let QUE = [], busy = false, off = false, DIRTY = new Set(), MINE = new Set(), dT;
function send(P, give, drop) { const op = uid(); MINE.add(op); QUE.push({ op, changes: toWire(P), give, drop }); pump(); }
async function pump() {
  if (busy || !QUE.length) return; busy = true; let wait = 0;
  try { await ENV.save(QUE[0]); QUE.shift(); off = false; } catch (e) {
    if (e.status >= 400 && e.status < 500 && e.status !== 408) { QUE = []; undo = []; off = false; DIRTY.add('*'); $('#toast').hidden = true; ENV.fail(e.message); } else { off = true; wait = 4000; }
  }
  busy = false; saveMark(); if (QUE.length) { if (wait) setTimeout(pump, wait); else pump(); } else refresh();
}
const saveMark = () => { const n = $('#off'); if (n) n.hidden = !off; };
// Изменил коллега: берём только его установки. Пока человек пишет значение или сам ещё не записан, ждём
async function refresh() {
  clearTimeout(dT); if (!DIRTY.size || ENV.signal.aborted) return; if (busy || QUE.length) return; if (V.edit || V.ce || V.modal) { dT = setTimeout(refresh, 800); return; }
  const keys = DIRTY; DIRTY = new Set(); let rows; try { rows = await ENV.read(keys.has('*') ? null : [...keys]); } catch (e) { keys.forEach((k) => DIRTY.add(k)); dT = setTimeout(refresh, 4000); return; }
  if (busy || QUE.length) { keys.forEach((k) => DIRTY.add(k)); return; }
  const { tags, nc } = S, all0 = keys.has('*'); S = { ...(all0 ? joinState(rows) : replaceOwners(S, keys, rows)), tags, nc }; index(); pull(); V.sel = new Set([...V.sel].filter((x) => IX.has(x)));
  if (V.load) V.load.files = V.load.files.map((f) => (f.m && !f.spec && (all0 || keys.has(f.U) || f.st === 'new') ? { ...review(f.m, f.file), on: f.on } : f.st === 'spec' ? { ...f, nw: f.nw.filter((o) => !IX.has(o.t)) } : f)).filter((f) => !f.spec || IX.has(f.U));
  if (V.page === 'all' && V.unit && !IX.has(V.unit)) home(); else render();
}
// Теги ведёт программа «Теги»: номера и состояния берём у неё
function pull() {
  const T1 = ENV.tags(); if (!T1) return false; S.nc = T1.own === false; const old = S.tags; S.tags = {};
  const live = (id) => { const t = T1.of(pid(id)); return t && t.st !== 'void' ? t : null; };
  for (const [id, e] of IX) {
    if (e.l === '#') continue; const t = live(id); if (!t) { if (QUE.length && old[id]) S.tags[id] = old[id]; continue; }
    const u = e.unit && !e.own ? live(e.unit.id) : null; S.tags[id] = { c: S.nc || !t.code ? t.proj || e.kks || id : u && t.code.startsWith(u.code + '-') ? t.code.slice(u.code.length + 1) : t.code, s: t.st, f: t.full, p: t.proj || '' };
  }
  return true;
}

/* ---------- теги ---------- */
const freeU = () => { const s = new Set(Object.values(S.tags).map((t) => t.c)), f = () => 'U' + String(n).padStart(UW, '0'); let n = 1; while (s.has(f())) n++; return f(); };
function nextTag(e) {
  const L = e.own || KD[e.l][0]; if (e.l === 'U' || L === 'U') return freeU();
  if (e.solo) { const w = 4, s = new Set(S.eq.map((q) => tagOf(q.id))); let n = 1; if (e.upEq) { const p = (tagOf(e.up) || tagOf(e.upEq)) + '-' + L; while (s.has(p + String(n).padStart(2, '0'))) n++; return p + String(n).padStart(2, '0'); } while (s.has(L + String(n).padStart(w, '0'))) n++; return L + String(n).padStart(w, '0'); }
  const p = e.up && tagOf(e.up) ? tagOf(e.up) + '-' : '', have = new Set(e.unit.els.map((x) => tagOf(x.id))); let n = 1; while (have.has(p + L + String(n).padStart(2, '0'))) n++; return p + L + String(n).padStart(2, '0');
}
// Кому поставить: сам элемент, а если у владельца тега нет, то сначала владельцу
function plan(ids) {
  const list = [], seen = new Set(), put = (e) => { if (!e || seen.has(e.id) || tagOf(e.id)) return; if (e.unit) put(e.unit); if (e.up) put(IX.get(e.up)); if (e.l !== 'U' && !CANE(e)) return; seen.add(e.id); list.push(e); };
  ids.forEach((id) => { const e = IX.get(id); if (!e) return; if (e.l === 'U') { put(e); e.els.filter((x) => AUTO(x.l)).forEach(put); } else if (e.l === '#') e.els.filter((x) => AUTO(x.l)).forEach(put); else put(e); });
  return list;
}
// Тег компании выключен: у позиции без кода KKS тег строится по схеме проекта, элемент 10AAA10AH001_KA40, деталь внутри него 10AAA10AH001_KN01-M01
const KKL = { K: ['KA', 10], F: ['KT', 10], X: ['KC', 10], V: ['KN', 1], N: ['-E', 10] };
function schemeTag(e) {
  if (e.kks) return e.kks; if (e.l === 'U') return e.m.name; const o = e.up || (e.unit ? e.unit.id : e.upEq), base = topT(o) || (IX.get(o) || {}).kks || ''; if (!base) return '';
  const top = !e.up && e.unit, [L, st] = (top && KKL[e.l]) || [KD[e.l][0], 1], pre = base + (top ? '_' : '-') + L, used = new Set((e.unit ? e.unit.els : all()).map((x) => topT(x.id))); let max = 0;
  used.forEach((t) => { if (t.startsWith(pre) && /^\d+$/.test(t.slice(pre.length))) max = Math.max(max, +t.slice(pre.length)); }); return pre + String((Math.floor(max / st) + 1) * st).padStart(2, '0');
}
const give = (list) => list.map((e) => { if (S.nc) { const t = schemeTag(e); if (t) S.tags[e.id] = { c: t, s: 'draft', p: PRE + t }; return e; } S.tags[e.id] = { c: nextTag(e), s: 'draft', ...(e.kks ? { p: PRE + e.kks } : null) }; return e; });
const deep = (id) => [id, ...kids(id).flatMap((k) => deep(k.id))];
let UPS = null; // кто на ком стоит, пересчитывается вместе с составом
const kids = (id) => { const e = IX.get(id); return e.l === 'U' ? e.els : e.l === '#' ? e.els : (UPS || (UPS = (() => { const M = new Map(); all().forEach((x) => { if (x.up) M.has(x.up) ? M.get(x.up).push(x) : M.set(x.up, [x]); }); return M; })())).get(id) || []; };
function strip(ids) { const out = new Set(); const put = (id) => { if (out.has(id)) return; if (tagOf(id) && S.tags[id].s === 'draft') out.add(id); kids(id).forEach((k) => put(k.id)); }; ids.forEach(put); return [...out]; }

/* ---------- загрузка ---------- */
function addUnit(m, auto) { const id = freeKey('x' + stamp(latin(m.name)), IX), u = { id, ord: nextOrd(), m }; S.units.push(u); index(); if (auto) give(plan([id])); return id; }
// Все позиции спецификации сразу: номера идут подряд в том же порядке, что и строки
function giveSpec(ids) {
  const n = {}, all1 = new Set(ids), used = new Set(Object.values(S.tags).map((t) => t.c)), top = (L) => { const w = L === 'U' ? UW : 4; do n[L] = (n[L] || 0) + 1; while (used.has(L + String(n[L]).padStart(w, '0'))); return L + String(n[L]).padStart(w, '0'); };
  const set = (e, c) => { S.tags[e.id] = { c: S.nc ? e.kks : c, s: 'draft', p: PRE + e.kks }; };
  for (const id of all1) { const o = IX.get(id); set(o, top(o.own || 'U')); if (o.l !== 'U') continue; const m = {}; o.els.filter((e) => e.kks).forEach((e) => { if (e.own) return set(e, top(e.own)); const L = KD[e.l][0]; m[L] = (m[L] || 0) + 1; set(e, L + String(m[L]).padStart(2, '0')); }); }
}
function addSpec(list) {
  let ord = nextOrd(); const ids = [];
  for (const o of list) { (o.els.length ? S.units : S.eq).push({ id: o.t, ord: ord++, o }); ids.push(o.t); }
  index(); return ids;
}
const flat = (e) => { const o = {}; (e.g0 || e.g || []).forEach(([g, ps]) => ps.forEach((p) => { o[g + '|' + p[0]] = p; })); return o; };
// Чем новый расчёт отличается: сначала одинаковые марки, потом по порядку
function diff(U, m) {
  const old = U.els.filter((e) => !e.added), nw = blocksOf(m).flatMap((b) => b.els.map((e) => ({ e, b }))), pair = new Map(), used = new Set(), rows = [];
  const byKey = new Map(old.map((o) => [o.id.split('/')[1], o]));
  const top = nw.filter((x) => !x.e.up), sub = nw.filter((x) => x.e.up), take = (x, o) => { pair.set(x, o); used.add(o.id); };
  for (const x of top) { const o = byKey.get(x.e.k); if (o && o.l === x.e.l && o.brand === x.e.brand) { pair.set(x, o); used.add(o.id); } }
  for (const x of top) if (!pair.has(x)) { const o = old.find((o2) => !used.has(o2.id) && o2.l === x.e.l && o2.brand === x.e.brand) || old.find((o2) => !used.has(o2.id) && o2.l === x.e.l); if (o) { pair.set(x, o); used.add(o.id); } }
  // Детали ищем только у своего владельца: привод клапана не станет приводом другого клапана
  const own = (x) => { const p = nw.find((y) => y.e.k === x.e.up); return p && pair.get(p); }, last = (o) => o.id.split('/')[1];
  for (let deep = 0; deep < 2; deep++) for (const f of [(o, e) => o.brand === e.brand && last(o) === e.k, (o, e) => o.brand === e.brand, (o, e) => last(o) === e.k, () => true]) for (const x of sub) { if (pair.has(x)) continue; const p = own(x); if (!p) continue; const o = old.find((q) => !used.has(q.id) && q.l === x.e.l && q.up === p.id && f(q, x.e)); if (o) take(x, o); }
  for (const x of nw) {
    const o = pair.get(x); if (!o) { const hx = x.e.up && nw.find((y) => y.e.k === x.e.up), ho = hx && pair.get(hx), dup = U.els.find((a) => a.added && a.l === x.e.l && !rows.some((r) => r.dup === a.id) && (x.e.up ? ho && a.up === ho.id : !a.up && a.bpos === x.b.pos)); rows.push({ t: 'add', x, dup: dup && dup.id, dupB: dup ? dup.brand : '', name: x.e.name, was: 'не было', now: x.e.brand || x.e.name, on: true }); continue; }
    const a = flat(o), b = flat(x.e), ch = []; if (o.brand !== x.e.brand) ch.push(['Марка', o.brand, x.e.brand]);
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) { const p = a[k] ? a[k][1] : '', q = b[k] ? b[k][1] : ''; if (p !== q && k.split('|')[1] !== 'Модель') ch.push([k.split('|')[1], p + (a[k] && a[k][2] ? ' ' + a[k][2] : ''), q + (b[k] && b[k][2] ? ' ' + b[k][2] : '')]); }
    if (ch.length) rows.push({ t: 'chg', x, o, ch, name: x.e.name, on: true });
  }
  old.filter((o) => !used.has(o.id)).forEach((o) => rows.push({ t: 'del', o, kids: U.els.filter((a) => a.added && a.up === o.id), name: o.name, was: o.brand || o.name, now: 'нет в новом расчёте', on: true }));
  return { rows, pair };
}
// Новая спецификация против того, что уже в проекте: позиция узнаётся по коду KKS
function specDiff(e, o) {
  const rows = [], cmp = (a, b) => { const x = {}, y = {}, ch = []; if (a.name !== b.name) ch.push(['Наименование', a.name, b.name]); if ((a.brand || '') !== (b.brand || '')) ch.push(['Марка', a.brand, b.brand]); const f = (g, z) => g.forEach(([t, ps]) => ps.forEach((p) => { z[t + '|' + p[0]] = (p[1] + ' ' + (p[2] || '')).trim(); })); f(a.g, x); f(b.g, y); new Set([...Object.keys(x), ...Object.keys(y)]).forEach((k) => { if (x[k] !== y[k]) ch.push([k.split('|')[1], x[k] || '', y[k] || '']); }); return ch; };
  const was = e.l === 'U' ? S.units.find((u) => u.id === e.id).o : { ...e, els: [] }, c0 = cmp(was, o); if (c0.length) rows.push({ t: 'chg', o: e, k: '', ch: c0, name: o.name, on: true });
  const M = new Map((was.els || []).map((x) => [x.t, x])), id = (t) => e.id + '/' + t;
  for (const x of o.els) { const a = M.get(x.t); M.delete(x.t); if (!a) { rows.push({ t: 'add', k: x.t, x: { e: x }, name: x.name, now: x.name, on: true }); continue; } const ch = cmp(a, x); if (ch.length) rows.push({ t: 'chg', k: x.t, o: IX.get(id(x.t)) || { id: id(x.t) }, ch, name: x.name, on: true }); }
  M.forEach((x) => rows.push({ t: 'del', k: x.t, o: IX.get(id(x.t)) || { id: id(x.t) }, kids: [], name: x.name, was: x.name, on: true })); return rows;
}
function specReview(list, file) {
  const nw = [], out = []; let same = 0;
  for (const o of list) { const e = IX.get(o.t); if (!e || !e.kks) { nw.push(o); continue; } const rows = specDiff(e, o); if (rows.length) out.push({ file, st: 'chg', spec: o, U: e.id, m: spUnit(o), n: o.els.length, rows, on: true }); else same++; }
  return [{ file, st: 'spec', nw, same, on: true, n: list.reduce((a, o) => a + (o.els.length ? o.els.length : 0), 0) }, ...out];
}
function applySpec(f) { // из новой строки берём только отмеченное
  const n = f.spec, e = IX.get(f.U), u = S.units.find((x) => x.id === f.U), was = u ? u.o : null, on1 = new Set(f.rows.filter((r) => r.on).map((r) => r.k)), off = new Set(f.rows.filter((r) => !r.on).map((r) => r.k)), gone = f.rows.filter((r) => r.t === 'del' && r.on).map((r) => r.o.id);
  if (!u) { const i = S.eq.findIndex((q) => q.id === f.U); S.eq[i] = { id: f.U, ord: S.eq[i].ord, o: n }; return []; }
  const M = new Map(was.els.map((x) => [x.t, x])), els = n.els.filter((x) => !(off.has(x.t) && !M.has(x.t))).map((x) => (off.has(x.t) ? M.get(x.t) : x)); was.els.forEach((x) => { if (off.has(x.t) && !n.els.some((y) => y.t === x.t)) els.push(x); });
  u.o = { ...(off.has('') ? was : n), els }; gone.forEach((id) => delete S.tags[id]); if (u.calc) u.calc = { ...u.calc, pair: pairs(u.o, u.calc.m, u.calc.pair) };
  return f.rows.filter((r) => r.t === 'add' && r.on).map((r) => f.U + '/' + r.k);
}
function review(m, file) {
  const T0 = UL.find((u) => u.m.sp && latin(u.m.name) === latin(m.name)); if (T0) { const u = S.units.find((x) => x.id === T0.id), o = u.o; return { file, m, on: true, st: 'lay', U: T0.id, o, was: u.calc, pair: pairs(o, m, u.calc && u.calc.pair), n: blocksOf(m).reduce((a, b) => a + b.els.length, 0) }; }
  const U = UL.find((u) => latin(u.m.name) === latin(m.name)), f = { file, m, on: true, n: blocksOf(m).reduce((a, b) => a + b.els.length, 0) };
  if (!U) f.st = 'new'; else { const d = diff(U, m); f.U = U.id; f.rows = d.rows; f.pair = d.pair; f.st = d.rows.length ? 'chg' : 'same'; f.on = !!d.rows.length; f.open = true; }
  return f;
}
async function readFiles(files) {
  V.load = V.load || { files: [], auto: true }; go('load');
  for (const file of files) {
    let f; try { if (/\.xlsx$/i.test(file.name)) { const n = spFile(file.name), L = specReview(spRead(await xlsxRows(await file.arrayBuffer()), n), n); if (V.load.files.some((x) => x.st === 'spec' && x.file === n)) throw new Error(n + ' уже есть в этом списке'); V.load.files.push(...L); render(); continue; } if (!/\.xml$/i.test(file.name)) throw new Error('Нужна спецификация .xlsx или расчёт XML из ВЕРОСЫ'); if (file.size > 3e7) throw new Error('Файл больше 30 МБ, это не похоже на расчёт установки'); f = review(parseXml(await file.text(), file.name), file.name); if (V.load.files.some((x) => x.m && x.m.name === f.m.name)) throw new Error('Установка ' + f.m.name + ' уже есть в этом списке'); } catch (e) { f = { file: file.name, st: 'err', err: e.message }; }
    V.load.files.push(f); V.load.files.sort((a, b) => (a.st === 'spec' && b.st === 'spec' ? (a.file < b.file ? -1 : 1) : 0)); render(); await new Promise((r) => setTimeout(r, 30));
  }
}
function accept() {
  const L = V.load, fresh = [], big = [], fs = L.files.filter((f) => f.on && (/^(new|chg|lay)$/.test(f.st) || (f.st === 'spec' && f.nw.length))); if (!fs.length) return;
  fs.sort((a, b) => (a.st === 'spec' || b.st === 'spec' ? (b.st === 'spec') - (a.st === 'spec') : latin(a.m.name) < latin(b.m.name) ? -1 : 1)); const nN = fs.filter((f) => f.st === 'new').length, nS = fs.reduce((a, f) => a + (f.st === 'spec' ? f.nw.length : 0), 0), nL = fs.filter((f) => f.st === 'lay').length, nC = fs.filter((f) => f.st === 'chg').length;
  change([nS ? 'Из спецификаций добавлено: ' + nf(nS) : '', nL ? 'Расчёт положен на: ' + plural(nL, 'установку', 'установки', 'установок') : '', nN ? 'Добавлено: ' + plural(nN, 'установка', 'установки', 'установок') : '', nC ? 'Обновлено: ' + plural(nC, 'установка', 'установки', 'установок') : ''].filter(Boolean).join('. '), () => {
    const sp = fs.filter((f) => f.st === 'spec').sort((a, b) => (a.file < b.file ? -1 : 1)).flatMap((f) => f.nw); if (sp.length) { big.push(...addSpec(sp)); if (L.auto) giveSpec(big); } // все файлы разом: номера одной длины и подряд
    for (const f of fs) {
      if (f.st === 'spec') continue;
      if (f.st === 'lay') { const u = S.units.find((x) => x.id === f.U); u.calc = { file: f.m.file || f.file, m: f.m, pair: f.pair }; index(); if (L.auto) give(plan([u.id])); fresh.push(u.id); continue; }
      if (f.spec) { const nw = applySpec(f); index(); if (L.auto) give(plan(nw)); fresh.push(f.U); continue; }
      if (f.st === 'new') { fresh.push(addUnit(f.m, L.auto)); continue; }
      const u = S.units.find((x) => x.id === f.U), map = {}, m = JSON.parse(JSON.stringify(f.m)), nb = blocksOf(m), ob = blocksOf(f.m), news = [], same = [];
      for (const [x, o] of f.pair) map[x.e.k] = o.id.split('/')[1];
      const off = (r) => !r.on;
      ob.forEach((b, i) => { nb[i].els = b.els.map((e) => { const c = JSON.parse(JSON.stringify(e)); c.i = map[e.k] || 'n' + uid(); map[e.k] = c.i; if (!Object.values(f.pair).length && !f.rows.length) return c; return c; }); });
      ob.forEach((b, i) => nb[i].els.forEach((c) => { if (c.up) c.ui = map[c.up]; }));
      f.rows.forEach((r) => {
        if (r.t === 'add') { const id = u.id + '/' + map[r.x.e.k]; if (off(r)) S.del[id] = 1; else { news.push(id); if (r.dup) same.push([r.dup, id]); } }
        if (r.t === 'chg' && !off(r)) delete S.rep[r.o.id];
        if (r.t === 'chg' && off(r)) nb.forEach((b) => b.els.forEach((c) => { if (c.i === map[r.x.e.k]) { c.brand = r.o.brand; c.g = r.o.g0 || r.o.g; } }));
        if (r.t === 'del') { if (off(r)) (S.add[u.id] = S.add[u.id] || []).push({ id: r.o.id, l: r.o.l, name: r.o.name, brand: r.o.brand, g: r.o.g0 || r.o.g, up: r.o.up, bpos: r.o.bpos, xml: true }); else { [r.o.id, ...r.kids.map((k) => k.id)].forEach((x) => delete S.tags[x]); r.kids.forEach((k) => { S.del[k.id] = 1; }); } }
      });
      u.m = m; same.forEach(([a, b]) => { if (S.tags[a]) { S.tags[b] = S.tags[a]; delete S.tags[a]; } if (S.cat[a]) { S.cat[b] = S.cat[a]; delete S.cat[a]; } S.add[u.id] = S.add[u.id].map((x) => (x.up === a ? { ...x, up: b } : x)).filter((x) => x.id !== a); S.same[b] = S.same[a] || a; delete S.same[a]; }); index(); if (L.auto) give(plan(news)); fresh.push(u.id);
    }
  });
  V.load = null; V.fresh = new Set(fresh); if (!fresh.length && big.length) return home(big[0]); if (fresh.length === 1) go('unit', fresh[0]); else home((ordered().find((o) => fresh.includes(o.id)) || {}).id);
}

const watch = (fn, el) => { const r = new ResizeObserver(fn); r.observe(el); ENV.signal.addEventListener('abort', () => r.disconnect()); };

/* ---------- переходы ---------- */
// Экран: sum сводная, all состав (весь или одной установки), kind один тип, load загрузка
function go(page, id) {
  if (page !== 'pick') PK.ask = null; page = { overview: 'sum', unit: 'all', eq: 'all', elements: 'kind' }[page] || page; if (page === 'all' && !IX.has(id)) page = 'sum'; if (page === 'all' && !inCat(IX.get(id))) V.cat = ''; V.page = page; FRAME.classList.add('mm'); V.unit = page === 'all' ? id || '' : ''; if (page === 'kind' && id) V.kind = id;
  V.sel.clear(); V.card = false; V.prev = ''; V.cur = null; V.edit = ''; V.ce = null; if (V.unit) ENV.pref('last', V.unit);
  render(true);
}
// Открываем сразу последнюю установку, а не пустой экран
function home(id) { const last = ENV.pref('last') || '';const o = [id, last].find((x) => x && IX.has(x)) || (ordered()[0] || {}).id; go(o ? 'all' : 'sum', o); if (!id && o) FRAME.classList.remove('mm'); treeShow(); }
const ownerOf = (e) => (e.l === 'U' ? e : e.unit || (e.upEq ? IX.get(e.upEq) : e));
function openEl(id) { const e = IX.get(id); if (!e) return; const o = ownerOf(e); if (V.q && !TR.some((r) => r.e && r.e.id === id)) V.q = $('#q').value = ''; go('all', o.id); V.sel = new Set([id]); V.card = true; render(); show(id); }
let tT; function toast(t, canUndo) { const b = $('#toast'); b.innerHTML = `<span>${esc(t)}</span>${canUndo ? '<button data-a="undo">Отменить</button>' : ''}`; b.hidden = false; clearTimeout(tT); tT = setTimeout(() => { b.hidden = true; }, 7000); }


// Дерево слева и карточка установки: блоки по ходу воздуха, внутри каждого его элементы.
let TR = [], TY = [0]; // строки дерева и их верхние края: высота строки зависит от вида
const noTag = (o) => partsOf(o).filter((e) => AUTO(e.l) && !tagOf(e.id));
const inTag = (e) => { const t = shortT(e.id); if (S.nc) { const u0 = e.unit ? topT(e.unit.id) || e.unit.kks : ''; return u0 && /^[_-]/.test(t.slice(u0.length)) && t.startsWith(u0) ? t.slice(u0.length + 1) : t; } const u = e.unit && tagOf(e.unit.id); return u && t.startsWith(u + '-') ? t.slice(u.length + 1) : t; };
// Порядок установок один и тот же в дереве и у стрелок
const GO = ['up', 'ub', 'uv', 'cc', 'ak', 'ss', 'va', 'FC', 'K', 'Z', 'pg', 'SP', 'N', 'X', 'ZZ', 'xx', 'zz'], SOLO = { V: 'va', SS: 'ss', BI: 'ss', BO: 'ss', AK: 'ak', PG: 'pg' };
const grpOf = (o) => { if (o.l === 'U') { const t = typeOf(o.m); return [t[0], t[2]]; } if (!o.kks) return ['zz', 'Отдельное оборудование']; const k = SOLO[o.l] || o.l; return TYP[k] ? [k, TYP[k][2]] : [k, (KD[k] || KD[''])[1]]; };
const sysOf = (o) => (o.kks || '').slice(0, 5); // 10SAC: блок и система из кода KKS
const ordered = () => { const L = owners().map((o, i) => [GO.indexOf(grpOf(o)[0]), i, o, sysOf(o)]), n = {}; L.forEach((x) => { n[x[0]] = (n[x[0]] || 0) + 1; }); return L.sort((a, b) => a[0] - b[0] || (n[a[0]] > 40 && a[3] !== b[3] ? (a[3] < b[3] ? -1 : 1) : 0) || a[1] - b[1]).map((x) => x[2]); };
// Категории слева те же, что в LK_4: по тому, что стоит в проекте отдельным изделием
const svg = (p, s = 16) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`;
const IC = { boxes: '<path d="M2.970 12.920A2 2 0 0 0 2 14.630v3.240a2 2 0 0 0 .970 1.710l3 1.800a2 2 0 0 0 2.060 0L12 19v-5.500l-5-3zM7 16.500l-4.740-2.850M7 16.500l5-3M7 16.500v5.170M12 13.500V19l3.970 2.380a2 2 0 0 0 2.060 0l3-1.800a2 2 0 0 0 .970-1.710v-3.240a2 2 0 0 0-.970-1.710L17 10.500zM17 16.500l-5-3M17 16.500l4.740-2.850M17 16.500v5.170M7.970 4.420A2 2 0 0 0 7 6.130v4.370l5 3 5-3V6.130a2 2 0 0 0-.970-1.710l-3-1.800a2 2 0 0 0-2.060 0zM12 8 7.260 5.150M12 8l4.740-2.850M12 13.500V8"/>', layers: '<path d="m12.830 2.180 8.580 3.910a1 1 0 0 1 0 1.830l-8.570 3.910a2 2 0 0 1-1.660 0L2.600 7.920a1 1 0 0 1 0-1.830l8.580-3.900a2 2 0 0 1 1.650 0zM2 12l9.170 4.170a2 2 0 0 0 1.660 0L22 12M2 17l9.170 4.170a2 2 0 0 0 1.660 0L22 17"/>', fan: '<path d="M10.830 16.380a6.080 6.080 0 0 1-8.620-6.930l5.400 1.460a6.080 6.080 0 0 1 6.930-8.620l-1.460 5.400a6.080 6.080 0 0 1 8.620 6.930l-5.400-1.460a6.080 6.080 0 0 1-6.930 8.620zM12 12v.01"/>', valve: '<path d="M3 6v12l18-12v12zM12 12V5M9 5h6"/>', wind: '<path d="M17.700 7.700a2.500 2.500 0 1 1 1.800 4.300H2M9.600 4.600A2 2 0 1 1 11 8H2M12.600 19.400A2 2 0 1 0 14 16H2"/>', all: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>', snow: '<path d="M2 12h20M12 2v20M20 16l-4-4 4-4M4 8l4 4-4 4M16 4l-4 4-4-4M8 20l4-4 4 4"/>', drop: '<path d="M12 22a7 7 0 0 0 7-7c0-2-1-3.900-3-5.500S12.500 5 12 2.500C11.500 5 10 7.400 8 9s-3 3.500-3 5.500a7 7 0 0 0 7 7.500z"/>', coil: '<rect x="3" y="6" width="18" height="12" rx="2"/><path d="M7 10v4M12 10v4M17 10v4"/>', sieve: '<path d="M22 3H2l8 9.460V19l4 2v-8.540z"/>', plus: '<path d="M5 12h14M12 5v14"/>', trash: '<path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M10 11v6M14 11v6"/>' };
const CATS = [['', 'Всё оборудование', 'all'], ['AHU', 'Центральные кондиционеры', 'boxes'], ['FAN', 'Вентиляторы', 'fan'], ['VALVE', 'Клапаны', 'valve'], ['CURTAIN', 'Воздушные завесы', 'wind'], ['SPLIT', 'Сплит-системы и автономные', 'snow', 1], ['FCU', 'Фанкойлы', 'coil', 1], ['HUM', 'Увлажнение паром', 'drop', 1], ['SAND', 'Сепараторы песка', 'sieve', 1], ['ETC', 'Прочее', 'layers']];
const catOf = (o) => ({ up: 'AHU', ub: 'AHU', uv: 'AHU', cc: 'AHU', xx: 'AHU', va: 'FAN', K: 'VALVE', Z: 'CURTAIN', ss: 'SPLIT', ak: 'SPLIT', FC: 'FCU', pg: 'HUM', SP: 'SAND', zz: { V: 'FAN', K: 'VALVE', Z: 'CURTAIN' }[o.l] }[grpOf(o)[0]] || 'ETC'), inCat = (o) => !V.cat || catOf(o) === V.cat;
function cats() {
  const C = {}; owners().forEach((o) => { C[catOf(o)] = (C[catOf(o)] || 0) + 1; C[''] = (C[''] || 0) + 1; });
  $('#cats').innerHTML = `<div class="gh0">Категории</div>${CATS.filter(([k, , , x]) => (k !== 'ETC' && !x) || C[k]).map(([k, n, i]) => `<button class="li" data-a="cat" data-v="${k}" title="${n}" ${V.cat === k ? 'aria-current="true"' : ''}>${svg(IC[i])}<span>${n}</span><i>${C[k] || ''}</i></button>`).join('')}`;
  const n = CATS.find((c) => c[0] === V.cat); $('#ct').textContent = n[1]; $('#cnt').textContent = `${n[1]} · ${C[V.cat] || 0}`; $('#sumb').setAttribute('aria-pressed', String(V.page === 'sum'));
}
const depthOf = (e, es) => (e.up && es.some((x) => x.id === e.up) ? 1 : 0);
function treeRows() {
  const q = norm(V.q), L = [], byKind = V.tv === 'kind';
  if (q) { ASK = ask(V.q); ASK.forEach((a, i) => L.push({ t: 'Q', i, n: a.t, c: a.cnt })); if (ASK.length) return L; }
  if (byKind) {
    const M = new Map(); all().forEach((e) => { if (!q && !inCat(ownerOf(e))) return; if (!M.has(e.l)) M.set(e.l, []); M.get(e.l).push(e); });
    for (const k of Object.keys(KD)) { let es = M.get(k); if (!es) continue; if (q && !norm(KD[k][1]).includes(q)) es = es.filter((e) => hay(e).includes(q)); if (!es.length) continue; const o = q ? !V.shutK.has(k) : V.openK.has(k); L.push({ t: 'K', k, n: KD[k][1], c: es.length, o }); if (o) es.forEach((e) => L.push({ t: 'E', e, d: 1, full: true })); }
    return L;
  }
  const G = new Map(); let total = 0; ordered().forEach((o) => { if (!q && !inCat(o)) return; const t = grpOf(o); if (!G.has(t[0])) G.set(t[0], { n: t[1], L: [] }); G.get(t[0]).L.push(o); total++; });
  const fold = !q && total > 100; // много установок: виды и системы сворачиваются
  for (const k of GO) {
    const g = G.get(k), R = []; if (!g) continue; let c = 0, sy = '', so = true; const Go = !fold || G.size === 1 || V.openG.has(k), big = fold && g.L.length > 40, N = {}; if (big) g.L.forEach((o) => { N[sysOf(o)] = (N[sysOf(o)] || 0) + 1; });
    if (!Go) { L.push({ t: 'G', k, n: g.n, c: g.L.length, o: false }); continue; }
    for (const o of g.L) {
      if (big && sysOf(o) !== sy) { sy = sysOf(o); so = V.openG.has(k + '|' + sy); R.push({ t: 'Y', k: k + '|' + sy, n: sy || 'Без системы', c: N[sy], o: so }); } if (!so) { c++; continue; }
      const self = !q || hay(o).includes(q), hit = self ? null : new Set(partsOf(o).filter((e) => hay(e).includes(q)).map((e) => e.id)); if (hit && !hit.size) continue; c++;
      const open = hit ? !V.shutQ.has(o.id) : V.open.has(o.id), kid = o.l === 'U' ? true : partsOf(o).length > 1; R.push({ t: 'U', e: o, o: open, kid, miss: noTag(o).length }); if (!open || !kid) continue;
      if (o.l !== 'U') { partsOf(o).slice(1).forEach((e) => R.push({ t: 'E', e, d: 1 })); continue; }
      o.free.filter((e) => !hit || hit.has(e.id)).forEach((e) => R.push({ t: 'E', e, d: 1 }));
      for (const w of o.m.lines.flatMap((l) => l.mono)) {
        if (w.pos === '') { w.blocks.forEach((b) => (o.bl.get(b) || []).filter((e) => !hit || hit.has(e.id)).forEach((e) => R.push({ t: 'E', e, d: 1 + depthOf(e, o.els) }))); continue; }
        const mid = o.id + '@' + w.pos, B = [], mo = !!hit || !V.shutB.has(mid);
        for (const b of w.blocks) { const id = o.id + '#' + b.pos, es = (o.bl.get(b) || []).filter((e) => !hit || hit.has(e.id)); if (hit && !es.length) continue; const bo = !!hit || V.openB.has(id); B.push({ t: 'S', e: IX.get(id), o: bo, kid: es.length > 0 }); if (bo) es.forEach((e) => B.push({ t: 'E', e, d: 2 + depthOf(e, es) })); }
        if (B.length) { R.push({ t: 'B', k: mid, n: 'Моноблок ' + w.pos, o: mo }); if (mo) R.push(...B); }
      }
    }
    if (c) { L.push({ t: 'G', k: fold && G.size > 1 ? k : '', n: g.n, c, o: true }); L.push(...R); }
  }
  return L;
}
const chev = (a, v, o, n) => `<button class="cv" tabindex="-1" data-a="${a}" data-v="${esc(v)}" aria-label="${o ? 'Свернуть' : 'Развернуть'} ${esc(n)}"><svg width="8" height="8" viewBox="0 0 8 8" aria-hidden="true"><path d="${o ? 'M1 2.500l3 3 3-3' : 'M2.500 1l3 3-3 3'}" fill="none" stroke="currentColor" stroke-width="1.500"/></svg></button>`;
const rh = (r) => (r.t === 'U' || (r.t === 'E' && CANE(r.e)) ? 40 : r.t === 'E' || r.t === 'S' ? 28 : 32);
const lay = () => { TY = [0]; TR.forEach((r, i) => TY.push(TY[i] + rh(r))); };
const rowAt = (y) => { let a = 0, z = TR.length; while (a < z) { const m = (a + z) >> 1; if (TY[m + 1] <= y) a = m + 1; else z = m; } return a; };
const acts = (add, del, n) => `<span class="ra2">${add ? `<button class="ib" tabindex="-1" data-a="pickhere" data-v="${esc(add)}" title="Добавить из каталога" aria-label="Добавить из каталога: ${esc(n)}">${svg(IC.plus, 13)}</button>` : ''}${del ? `<button class="ib del" tabindex="-1" data-a="${del[0]}" data-v="${esc(del[1])}" title="Убрать" aria-label="Убрать: ${esc(n)}">${svg(IC.trash, 13)}</button>` : ''}</span>`;
function treeRow(r, i) {
  const st = `style="top:${TY[i]}px;height:${rh(r)}px"`, e = r.e, on = e && V.sel.has(e.id), here = r.t === 'U' ? V.unit === e.id && !(V.card && V.sel.size && r.o) : r.t === 'S' ? !on && !r.o && r.e.els.some((x) => V.sel.has(x.id)) : r.t === 'K' ? V.page === 'kind' && V.kind === r.k : false, cl = `tr ${r.t}${on ? ' on' : ''}${here ? ' here' : ''}`;
  const x = `${st} data-t="${i}" role="treeitem" aria-selected="${!!(on || here)}"`, no = '<em>без тега</em>';
  if (r.t === 'G' && !r.k) return `<div class="tr G" ${st}>${esc(r.n)}<i>${r.c}</i></div>`;
  if (r.t === 'G' || r.t === 'Y') return `<div class="${cl}${r.k && r.t === 'G' ? ' gg' : ''}" ${x} aria-expanded="${r.o}">${chev('tg', r.k, r.o, r.n)}<span${r.t === 'Y' ? ' class="m" title="Блок и система из кода KKS"' : ''}>${esc(r.n)}</span><i>${r.c}</i></div>`;
  if (r.t === 'Q') return `<div class="${cl}" ${x}><span>${esc(r.n)}</span><i>${r.c}</i></div>`;
  if (r.t === 'K') return `<div class="${cl}" ${x} aria-expanded="${r.o}">${chev('tk', r.k, r.o, r.n)}<span>${esc(r.n)}</span><i>${r.c}</i></div>`;
  if (r.t === 'B') return `<div class="${cl}" ${x} aria-expanded="${r.o}">${chev('openm', r.k, r.o, r.n)}${svg(IC.layers, 13)}<span>${esc(r.n)}</span></div>`;
  if (r.t === 'U') return `<div class="${cl}${V.fresh.has(e.id) ? ' fresh' : ''}" ${x} aria-expanded="${r.o}" title="${esc(e.brand)}">${r.kid ? chev('open', e.id, r.o, nameOf(e)) : '<s></s>'}${svg(IC[(CATS.find((c) => c[0] === catOf(e)) || [])[2]], 14)}<span>${esc(nameOf(e))}<small>${e.kks ? `${esc(e.name)}${shortT(e.id) && !S.nc ? `<i> · ${esc(shortT(e.id))}</i>` : ''}${e.m && e.m.calc ? '<i> · есть расчёт</i>' : ''}${topT(e.id) ? '' : ' · ' + no}` : ''}${e.kks ? '' : topT(e.id) ? tagM(e.id) + (projT(e.id) ? `<i> · ${esc(shortT(e.id))}</i>` : '') : no}${r.miss ? `<em title="Элементы без тега: ${r.miss}"> · без тега ${r.miss}</em>` : ''}</small></span>${acts(e.id, e.l === 'U' ? ['delunit', e.id] : ['del', e.id], nameOf(e))}</div>`;
  if (r.t === 'S') return `<div class="${cl}" ${x} aria-expanded="${r.o}" title="${esc(e.name)}">${r.kid ? chev('openb', e.id, r.o, e.name) : '<s></s>'}<i class="no">${esc(e.b.pos)}</i><span>${esc(e.name)}</span>${acts(e.id, null, e.name)}</div>`;
  const t = S.nc && !r.full ? inTag(e) : topT(e.id), s = [projT(e.id) && !S.nc ? (r.full ? shortT(e.id) : inTag(e)) : '', r.full ? nameOf(ownerOf(e)) : e.brand !== e.name ? e.brand : ''].filter(Boolean).join(' · ');
  return `<div class="${cl} d${r.d}${V.fresh.has(e.id) ? ' fresh' : ''}" ${x} title="${esc(e.name + ', ' + e.brand)}"><u class="dot${e.cat && !catFor(e) ? ' w' : ''}"></u><span>${esc(r.full && e.brand ? mk(e) : e.name)}${CANE(e) ? `<small>${t ? (S.nc ? `<b class="m pt" title="${esc(topT(e.id))}"><bdi>${esc(t)}</bdi></b>` : tagM(e.id)) : AUTO(e.l) ? (e.kks ? `<b class="m kk">${esc(e.unit && e.kks.startsWith(e.unit.kks + '_') ? e.kks.slice(e.unit.kks.length + 1) : e.kks)}</b> · ` : '') + no : ''}${s ? `<i>${t || AUTO(e.l) ? ' · ' : ''}${esc(s)}</i>` : ''}</small>` : ''}</span>${acts(FIT[e.l] ? e.id : '', ['del', e.id], e.name)}</div>`;
}
// Строки сверху могли появиться или исчезнуть: верхняя видимая остаётся на своём месте
const rowId = (r) => r.t + '|' + (r.e ? r.e.id : r.k || r.n || r.i);
function rowKeep(G, rows, h) { const y = G.scrollTop, i = Math.floor(y / h), k = y && rows[i] ? rowId(rows[i]) : ''; return (now) => { const j = k ? now.findIndex((r) => rowId(r) === k) : -1; if (j >= 0 && j !== i) G.scrollTop = y + (j - i) * h; }; }
function paintTree() {
  const G = $('#tl'), B = $('#tb'); if (!B || !G.clientHeight) return; const a = Math.max(0, rowAt(G.scrollTop) - 6), z = Math.min(TR.length, rowAt(G.scrollTop + G.clientHeight) + 7); let h = ''; for (let i = a; i < z; i++) h += treeRow(TR[i], i); B.innerHTML = h;
}
function tree() {
  const off = V.page === 'load' || V.page === 'pick' || (!UL.length && !S.eq.length), st = stale().length, dq = chks().length; $('#dq').hidden = !dq || off; $('#dq').innerHTML = `<span>Сверить строки · </span>${dq}`; if (V.unit && V.unit !== V.gu && IX.has(V.unit)) { V.gu = V.unit; const o = IX.get(V.unit), k = grpOf(o)[0]; V.openG.add(k); V.openG.add(k + '|' + sysOf(o)); } $('#side').hidden = $('#cats').hidden = off; $('#st').hidden = !st; $('#st').innerHTML = `Перепроверить · ${st}`; $('#cnt').hidden = off; if (off) return;
  cats(); $('#side').querySelectorAll('[data-a=tv]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === (V.tv || 'comp'))));
  const G = $('#tl'), y = G.scrollTop, i = rowAt(y), k = y && TR[i] ? rowId(TR[i]) : '', was = TY[i]; TR = treeRows(); lay(); $('#tb').style.height = TY[TR.length] + 'px';
  const j = k ? TR.findIndex((r) => rowId(r) === k) : -1; if (j >= 0 && TY[j] !== was) G.scrollTop = y + TY[j] - was; $('#tn').hidden = TR.length > 0; $('#tn').textContent = V.q ? 'Ничего не нашлось' : 'Категория пуста'; paintTree();
}
function treeShow() { const i = TR.findIndex((r) => (r.t === 'E' || r.t === 'S') && V.sel.has(r.e.id)), j = i >= 0 ? i : TR.findIndex((r) => (r.t === 'U' && r.e.id === V.unit) || (r.t === 'K' && V.page === 'kind' && r.k === V.kind)), G = $('#tl'); if (j < 0) return; V.ti = j;
  if (!G.clientHeight) { if (!V.ro) { V.ro = new ResizeObserver(() => { if ($('#tl').clientHeight) { V.ro.disconnect(); V.ro = null; treeShow(); } }); V.ro.observe(G); } return; } // окно ещё не раскрыто: покажем строку, когда появится высота
  const y = TY[j]; if (y < G.scrollTop || y > G.scrollTop + G.clientHeight - 60) G.scrollTop = Math.max(0, y - G.clientHeight / 3); paintTree(); }
// Листаем установки: выбранный элемент остаётся тем же, меняется только установка
function flip(id) {
  const was = V.sel.size === 1 ? IX.get([...V.sel][0]) : null, U = IX.get(id), card = V.card; let to = was && was.l === 'U' && U.l === 'U' ? U : null;
  if (!to && was && was.unit && was.l !== '#' && U.l === 'U') { const k = was.id.split('/')[1]; to = U.els.find((e) => e.l === was.l && e.id.split('/')[1] === k) || U.els.find((e) => e.l === was.l); }
  const y = card ? $('#cb').scrollTop : 0; go('all', id); if (to) { V.prev = was.id; V.sel = new Set([to.id]); V.card = card; V.pk = to.id; panel(); if (card) $('#cb').scrollTop = y; paintUnit(); show(to.id); } else treeShow();
}
function treeGo(i, ev) {
  const r = TR[i]; if (!r || (r.t === 'G' && !r.k)) return; V.ti = i; if (r.t === 'G' || r.t === 'Y') { if (!ev || ev.type === 'click') A.tg(r.k); return; }
  if (r.t === 'Q') return goAsk(r.i);
  if (r.t === 'K') return go('kind', r.k); if (r.t === 'B') return A.openm(r.k);
  if (r.t === 'U') { if (V.unit === r.e.id) return V.sel.size ? A.desel() : ev && ev.type === 'click' ? A.open(r.e.id) : undefined; if (ev && ev.type === 'click') V.open.add(r.e.id); return flip(r.e.id); }
  if (ev && (ev.ctrlKey || ev.metaKey)) return toggle([r.e.id]);
  const o = ownerOf(r.e); V.last = r.e.id; if (r.full && V.page === 'kind' && V.kind === r.e.l) { V.sel = new Set([r.e.id]); V.card = true; FRAME.classList.add('mm'); selChanged(); return show(r.e.id); }
  if (V.page === 'all' && V.unit === o.id) { V.sel = new Set([r.e.id]); V.card = true; V.edit = ''; FRAME.classList.add('mm'); render(); show(r.e.id); } else { go('all', o.id); V.sel = new Set([r.e.id]); V.card = true; render(); show(r.e.id); }
}

/* ---------- карточка установки ---------- */
const KV = (e) => ((KD[e.l] || KD[''])[2]).map((k, i) => [k, keyVal(e, i)]).filter(([k, p]) => k[0] !== 'Приводов' && p && p[1]).slice(0, 3).map(([k, p]) => `<button class="kv" data-a="kv" data-v="${esc(e.id)}" data-k="${esc(k[1] + '|' + k[2])}" title="${esc(k[0])}">${esc(show1(p) + (p[2] ? ' ' + p[2] : ''))}</button>`).join('');
function elRow(e, d) {
  const t = shortT(e.id), on = V.sel.has(e.id);
  return `<div class="er${d ? ' sub' : ''}${on ? ' on' : ''}${V.fresh.has(e.id) ? ' fresh' : ''}" data-e="${esc(e.id)}"><input type="checkbox" data-a="ck" data-v="${esc(e.id)}" ${on ? 'checked' : ''} aria-label="Выбрать ${esc(e.name)}"><div class="en" data-a="el" data-v="${esc(e.id)}"><button data-a="el" data-v="${esc(e.id)}">${esc(e.name)}</button><span>${esc(e.brand && e.brand !== e.name ? mk(e) : '')}</span><i>${KV(e)}</i></div><div class="rt2">${t ? `<span class="m tg st-${S.tags[e.id].s}" title="${esc(fullT(e.id) + ', ' + stOf(e.id))}">${projT(e.id) ? tag2(e.id) : esc(t)}</span>` : CANE(e) ? `${e.kks ? `<span class="m ks">${esc(e.kks)}</span>` : ''}<button class="add${AUTO(e.l) ? '' : ' no'}" data-a="tag" data-v="${esc(e.id)}">+ тег</button>` : ''}${e.cat && !catFor(e) ? `<button class="add" data-a="recheck" data-v="${esc(e.id)}" title="Марка сменилась, характеристики взяты для прежней">Перепроверить</button>` : ''}</div></div>`;
}
const allTags = (n, a, t) => (n ? btn(a, t + ': ' + n, 'p gt') : '<span class="gt mut">Теги есть у всех</span>'); // место кнопки не пустеет, соседние не съезжают
function unitView(o) {
  const G = $('#uv'), y = G && V.keep !== false ? G.scrollTop : 0, O = ordered(), i = O.indexOf(o), m = o.m, t = S.tags[o.id], miss = plan([o.id]).length;
  const nav = `<span class="nx">${btn('step', '←', 'sq', `data-v="-1" aria-label="Предыдущая установка" ${i <= 0 ? 'disabled' : ''}`)}${btn('step', '→', 'sq', `data-v="1" aria-label="Следующая установка" ${i >= O.length - 1 ? 'disabled' : ''}`)}</span>`;
  const tag = t ? `<span class="m tg big st-${t.s}">${S.nc && topT(o.id) === nameOf(o) ? '' : projT(o.id) ? tag2(o.id) : esc(full(o.id))}<small>${stOf(o.id)}</small></span>` : '';
  let h = `<div class="ut"><div><small class="cap">${svg(IC[m ? 'boxes' : 'fan'], 14)}${m ? 'Установка' : 'Отдельное оборудование'}</small><h1>${esc(nameOf(o))}</h1>${tag}</div>${nav}</div><header class="uh"><p>${esc(m ? o.name + (o.brand !== o.name ? ', ' + o.brand : '') : (o.kks ? o.name + ', ' : '') + mk(o))}${m ? '. ' : ''}`;
  T.cols = ALLC; T.rows = rowsOf();
  if (m) {
    const L = m.lines, sum = (k) => R1(L.reduce((a, l) => a + (l[k] || 0), 0)), f = [L.some((l) => l.air) ? L.map((l) => nf(l.air)).join(' + ') + ' м³/ч' : '', L.some((l) => l.net) ? L.map((l) => nf(l.net)).join(' / ') + ' Па' : '', sum('kw') ? nf(sum('kw')) + ' кВ·А' : '', sum('mass') ? nf(sum('mass')) + ' кг' : ''].filter(Boolean);
    h += `<b>${esc(f.join(', '))}</b></p><div class="ua">${btn('pick1', 'Параметры установки', '', `data-v="${o.id}"`)}${m.sp ? btn('pickhere', 'Добавить из каталога', '', `data-v="${o.id}"`) : ''}${btn('selun', 'Выбрать все элементы')}${btn('copy', 'Копировать в Excel')}${allTags(miss, 'giveu', 'Присвоить недостающие теги')}</div></header>`;
    if (o.free.length) h += `<section class="mb"><div class="mh"><h3>На установку целиком</h3></div><div class="bs solo"><article class="bk">${o.free.map((x) => elRow(x, depthOf(x, o.free))).join('')}</article></div></section>`;
    for (const [li, l] of L.entries()) {
      if (L.length > 1) h += `<h2 class="ln">${li ? 'Вытяжка' : 'Приток'}</h2>`;
      for (const w of l.mono) {
        if (w.pos === '') { const es = w.blocks.flatMap((b) => o.bl.get(b) || []), ks = [...new Set(es.map((e) => (e.own ? '+' : e.l)))]; h += `<section class="mb"><div class="mh"><h3>${m.calc ? 'Есть только в спецификации' : 'Состав'}</h3><span>${es.length}</span></div><div class="bs">${ks.map((k) => { const X = es.filter((e) => (e.own ? '+' : e.l) === k); return `<article class="bk"><div class="bh kh"><b>${esc(k === '+' ? 'Блоки со своим кодом' : many(k))}</b><span>${X.length}</span></div>${X.map((x) => elRow(x, 0)).join('')}</article>`; }).join('')}</div></section>`; continue; }
        const bs = w.blocks.map((b) => [b, IX.get(o.id + '#' + b.pos), o.bl.get(b) || []]), full1 = bs.filter((x) => x[2].length), none = bs.filter((x) => !x[2].length), dpa = w.blocks.reduce((a, b) => a + (b.dpa || 0), 0);
        h += `<section class="mb"><div class="mh"><h3>Моноблок ${esc(w.pos)}</h3><span>${esc([w.L && w.W && (w.h || w.H) ? [w.L, w.W, w.h || w.H].map((x) => nf(x)).join(' × ') + ' мм' : '', w.mass ? nf(w.mass) + ' кг' : '', dpa ? 'потери ' + nf(R1(dpa)) + ' Па' : ''].filter(Boolean).join(', '))}</span></div><div class="bs">${full1.map(([b, e, es]) => `<article class="bk${V.sel.has(e.id) ? ' on' : ''}" data-e="${esc(e.id)}"><div class="bh"><button class="bn" data-a="el" data-v="${esc(e.id)}"><i><u class="m">Блок ${esc(b.pos)}</u>${esc(mainOf(e))}</i><b>${esc(b.name)}</b></button><button class="pb" data-a="pickhere" data-v="${esc(e.id)}" title="Добавить в блок из каталога" aria-label="Добавить в блок ${esc(b.pos)}">${svg(IC.plus, 14)}</button></div>${es.map((x) => elRow(x, depthOf(x, es))).join('')}</article>`).join('')}</div>${none.length ? `<p class="nb">Без оборудования: ${none.map(([b, e]) => `<button class="lnk" data-a="el" data-v="${esc(e.id)}">${esc(b.pos + ' ' + b.name.toLowerCase())}</button>`).join(', ')}</p>` : ''}</section>`;
      }
    }
  } else h += `</p><div class="ua">${btn('pick1', 'Все характеристики', '', `data-v="${o.id}"`)}${miss ? btn('giveu', 'Присвоить тег', 'p') : ''}</div></header><div class="bs solo"><article class="bk">${partsOf(o).map((x) => elRow(x, x.up ? 1 : 0)).join('')}</article></div>`;
  $('#main').innerHTML = `<div id="uv" tabindex="-1">${h}</div>`; $('#uv').scrollTop = y;
}
const paintUnit = () => { const G = $('#uv'); if (G) G.querySelectorAll('[data-e]').forEach((n) => { const s = V.sel.has(n.dataset.e); n.classList.toggle('on', s); const c = n.classList.contains('er') && n.querySelector('input'); if (c) c.checked = s; }); if (G) G.querySelectorAll('[data-all]').forEach((c) => { const L = c.dataset.v.split(','), n = L.filter((x) => V.sel.has(x)).length; c.checked = n === L.length; c.indeterminate = n > 0 && n < L.length; }); };

/* ---------- один вид оборудования: карточки марок ---------- */
function kindView() {
  const G = $('#uv'), y = G && V.keep !== false ? G.scrollTop : 0, by = V.by.kind; V.by.kind = ''; T.cols = kindCols(V.kind); T.rows = rowsOf(); V.by.kind = by;
  const M = new Map(); T.rows.forEach((r) => { const k = mk(r.e); if (!M.has(k)) M.set(k, []); M.get(k).push(r.e); });
  const L = [...M].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0], 'ru', { numeric: true })), K = (KD[V.kind] || KD[''])[2];
  const val = (es, c) => { const P = es.map((e) => par(e, c[1], c[2])).filter((p) => p && p[1]); if (!P.length) return ''; const vs = [...new Set(P.map((p) => p[1]))], n = vs.map(toN); return (vs.length === 1 ? show1(P[0]) : vs.every(isN) ? nf(Math.min(...n)) + '–' + nf(Math.max(...n)) : vs.slice(0, 3).join(', ')) + (P[0][2] ? ' ' + P[0][2] : ''); };
  const es0 = T.rows.map((r) => r.e), st = es0.length ? numStat(es0) : null;
  $('#main').innerHTML = `<div id="uv" tabindex="-1">${st ? `<dl class="stat">${st.map(([a, b]) => `<div><dt>${esc(a)}</dt><dd>${esc(b)}</dd></div>`).join('')}</dl>` : ''}<div class="bs ks0">${L.map(([m, es]) => `<article class="bk"><div class="bh"><label><input type="checkbox" data-a="selids" data-v="${esc(es.map((e) => e.id).join(','))}" data-all><b>${esc(m)}</b></label><span>${es.length} шт.</span></div><dl class="kf">${K.map((c) => [c[0], val(es, c)]).filter((x) => x[1]).map(([a, b]) => `<div><dt>${esc(a)}</dt><dd>${esc(b)}</dd></div>`).join('')}</dl><div class="tc">${(V.more.has(m) ? es : es.slice(0, 24)).map((e) => `<button class="m" data-e="${esc(e.id)}" data-a="el" data-v="${esc(e.id)}" title="${esc([nameOf(ownerOf(e)), projT(e.id) && !S.nc && full(e.id)].filter(Boolean).join(', '))}">${esc(topT(e.id) || 'без тега')}</button>`).join('')}${es.length > 24 && !V.more.has(m) ? `<button class="lnk" data-a="more" data-v="${esc(m)}">ещё ${es.length - 24}</button>` : ''}</div></article>`).join('')}</div>${L.length ? '' : `<p class="none">Ничего не нашлось ${btn('clearall', 'Сбросить отбор')}</p>`}</div>`;
  $('#uv').scrollTop = y; paintUnit();
}
/* ---------- меню правой кнопкой: действия рядом с курсором ---------- */
function ctx(x, y) {
  const ids = [...V.sel], L = selE(), one = L.length === 1 ? L[0] : null, p = plan(ids).length, t = strip(ids).length, l = L[0].l, same = L.every((e) => e.l === l), it = [];
  const add = (a, n, v = '', c = '') => it.push(`<button data-a="${a}" data-v="${esc(v)}" class="${c}">${esc(n)}</button>`);
  if (!V.card) add('card', L.length === 1 ? 'Открыть карточку' : 'Общие характеристики');
  if (one && one.l !== '#' && V.unit !== ownerOf(one).id) add(one.l === 'U' ? 'unit' : 'openel', one.l === 'U' ? 'Открыть' : 'Открыть в установке', one.l === 'U' ? one.id : one.id);
  if (p) add('tagsel', p === 1 ? 'Присвоить тег' : 'Присвоить ' + tq(p)); if (t) add('untagsel', t === 1 ? 'Снять тег' : 'Снять ' + tq(t));
  if (one && tagOf(one.id)) { add('cptag', 'Скопировать тег', one.id); add('totags', 'Открыть в «Тегах»', one.id); }
  if (same && l !== '#' && l !== 'U') { const k = new Set(L.map(mk)), m = all().filter((e) => e.l === l && k.has(mk(e)) && !V.sel.has(e.id)).length; if (m) add('same', 'Выбрать такие же: ещё ' + m); }
  if (same && (FIT[l] || l === '#')) add('pickadd', 'Добавить к выбранному'); if (same && l !== '#' && l !== 'U') { add('pickdata', 'Характеристики из каталога'); add('swap', 'Заменить из каталога'); }
  if (one && one.l !== '#') add(one.l === 'U' ? 'delunit' : 'del', one.l === 'U' ? 'Убрать установку' : one.solo ? 'Убрать из проекта' : 'Убрать из установки', one.id, 'dng');
  if (!it.length) return; pop(`<div class="so cm">${it.join('')}</div>`, { getBoundingClientRect: () => ({ left: x, bottom: y - 4 }) });
}

const kindBy = (path, mark, title) => { const p = path.join(' / ') + ' ' + title; if (/^ВЕРОСА|AIRMATE|АКВАРИС|БОКС|ТОРС/.test(mark)) return ''; if (/^(\S+ ){0,3}клапан(\s|$)/i.test(title)) return 'K'; if (/Дополнительное оборудование|Монтажные|стакан|Люк|фонар/i.test(p)) return ''; if (/Шумоглуш/i.test(p)) return 'G'; if (/Шкаф/i.test(p)) return 'A'; if (/Завес/i.test(path.join(' '))) return 'Z'; if (/утилиз/i.test(p)) return 'R'; if (/Узел регулир/i.test(p)) return 'S'; if (/^(ВНВ|ВНП|ВЕНЭ)/.test(mark) || /нагреват/i.test(title)) return 'N'; if (/^(ВОВ|ВОФ|ВНФ)/.test(mark) || /охладит/i.test(title)) return 'X'; if (/Клапан/i.test(title) || /клапаны$/i.test(path[path.length - 1] || '')) return 'K'; if (/Фильтр/i.test(title)) return 'F'; if (/Вентилятор/i.test(title)) return 'V'; return ''; };
// «Каталог» внутри «Оборудования»: слева дерево, где отмечают одинаковые позиции, справа изделия, которые к ним подходят.
let KAT = [], KATI = new Map();
const CG = 'По каталогу', PRT = 32;
// Что на что ставят. Правило по виду изделия: точных данных о совместимости в каталоге нет
const FIT = { F: ['PDS', 'PDT'], V: ['PDS', 'PDT', 'M', 'SA', 'G'], M: ['UZ', 'SA', 'TT'], K: ['Mk', 'XT'], Mk: ['XT'], N: ['TS', 'TT', 'S'], X: ['TT', 'S'], S: ['TT', 'PT', 'Mk'], R: ['PDS', 'PDT', 'TT'], G: ['PDS', 'PDT'], Z: ['A', 'TS', 'TT'], A: ['XT'], U: ['A', 'TT', 'PT', 'PDT', 'PDS'] };
const KIPL = ['PDS', 'PDT', 'TS', 'TT', 'PT', 'SA', 'Mk', 'XT', 'UZ', 'EL']; // у этих видов запись каталога это готовое изделие, у остальных серия
const NW = { V: ['вентилятор', 'вентилятора', 'вентиляторов'], M: ['электродвигатель', 'электродвигателя', 'электродвигателей'], F: ['фильтр', 'фильтра', 'фильтров'], N: ['нагреватель', 'нагревателя', 'нагревателей'], X: ['охладитель', 'охладителя', 'охладителей'], S: ['узел регулирующий', 'узла регулирующих', 'узлов регулирующих'], K: ['клапан', 'клапана', 'клапанов'], Mk: ['электропривод', 'электропривода', 'электроприводов'], G: ['шумоглушитель', 'шумоглушителя', 'шумоглушителей'], PDS: ['реле перепада', 'реле перепада', 'реле перепада'], PDT: ['датчик перепада', 'датчика перепада', 'датчиков перепада'], TT: ['датчик температуры', 'датчика температуры', 'датчиков температуры'], TS: ['термостат', 'термостата', 'термостатов'], UZ: ['частотный преобразователь', 'частотных преобразователя', 'частотных преобразователей'], U: ['установка', 'установки', 'установок'], '#': ['блок', 'блока', 'блоков'] };
const cntOf = (l, n) => (NW[l] ? plural(n, ...NW[l]) : pq(n));
const kindL = (kind, sect, brand, name) => {
  const k = String(kind || '').toUpperCase(), n = String(name || '').toLowerCase();
  if (/выключатель светильника/.test(n)) return 'EL'; if (/сервисный выключатель|ремонтный выключатель/.test(n)) return 'SA'; if (/термошумоизолир|дефлектор|прямой участок/.test(n)) return ''; if (/термостат/.test(n)) return 'TS'; if (/реле.*(перепад|давлен)/.test(n)) return 'PDS'; if (/датчик|преобразовател/.test(n) || k === 'ДАТЧИК') { if (/частот/.test(n)) return 'UZ'; if (/перепад|дифференц/.test(n)) return 'PDT'; if (/температ/.test(n)) return 'TT'; if (/давлен/.test(n)) return 'PT'; return ''; }
  const m = { ВЕНТИЛЯТОР: 'V', НАГРЕВАТЕЛЬ: 'N', ОХЛАДИТЕЛЬ: 'X', ФИЛЬТР: 'F', КЛАПАН: 'K', ШУМОГЛУШИТЕЛЬ: 'G', ЗАВЕСА: 'Z', ЭЛЕКТРОДВИГАТЕЛЬ: 'M', ДВИГАТЕЛЬ: 'M', РЕКУПЕРАТОР: 'R', ШКАФ: 'A', ЩИТ: 'A', ПРИВОД: 'Mk', ОБВЯЗКА: 'S', УСТАНОВКА: 'U', РЕЛЕ: 'PDS', КОРОБКА: 'XT' }[k];
  if (m) return m; if (/^(\S+ ){0,3}клапан(\s|$)/.test(n)) return 'K'; if (kind !== undefined) return ''; return kindBy([].concat(sect || []), brand || '', name || '');
};
const recLk = (r) => { const l = kindL(r.kind, r.sect, r.brand, r.name), v = Array.isArray(r.values) ? r.values : r.v || Object.entries(r.values || {}); return { id: r.id, b: r.brand || r.name, n: r.name || '', l, p: [].concat(r.sect || []), maker: r.maker || '', base: r.base === 'project' ? 'project' : 'common', from: r.from || '', g: v.filter(([, x]) => x !== null && x !== '' && typeof x !== 'object').map(([k, x, u]) => [k, String(x).replace(/^(-?\d+)\.(\d+)$/, '$1,$2'), u || '']), full: KIPL.includes(l), url: r.url || (/^https:/.test(r.source || '') ? r.source : '') }; };
function katalog() { // записи ведёт «Каталог»
  const L = (ENV.lib() ? ENV.lib().all() : []).map(recLk).sort((a, b) => (a.base === 'project' ? 0 : 1) - (b.base === 'project' ? 0 : 1));
  KAT = L; KATI = new Map(L.map((r) => [r.id, r])); L.forEach((r) => { r.h = norm([r.b, r.n, r.maker, r.p.join(' '), many(r.l), r.g.map((x) => x.join(' ')).join(' ')].join(' ')); });
}
// Изделие для марки из XML: точная марка, похожая (совпало начало) или только серия
function match(brand, l) {
  const B = norm(brand); if (!B) return null; let best = null, len = 0;
  for (const r of KAT) { if (r.l !== l) continue; for (const k0 of r.b.split(' / ')) { const k = norm(k0); if (k === B) return { r, exact: true }; if (k.length > len && B.startsWith(k) && /[-\d]/.test(B[k.length])) { best = { r: /^x-/.test(r.id) ? { ...r, g: [] } : r, exact: false, rest: brand.replace(/\s+/g, '').slice(k.length) }; len = k.length; } } }
  if (ENV.lib() && (!best || !best.r.full)) { const m = ENV.lib().match({ brand }); if (m && m.exact && kindL(m.kind, m.sect, m.brand, m.name) === l) { const r = recLk({ ...m, brand }); r.full = true; return { r, exact: true }; } }
  return best;
}
const catFor = (e) => e.cat && norm(e.cat.for) === norm(e.brand), stale = () => all().filter((e) => e.cat && !catFor(e));
const catNew = (e) => { const r = e.cat && KATI.get(e.cat.id), t = (g) => g.map((x) => x.join(' ').trim()).join('|'); return r && t(r.g) !== t(e.cat.g) ? r : null; };
const bare = (e) => !e.cat && (e.g || []).reduce((n, [, p]) => n + p.filter((x) => x[0] !== 'Модель').length, 0) < 2;
// Где XML и каталог говорят разное: сравниваем одинаковые названия и напряжение
function clash(e, rows) {
  const X = (e.g0 || e.g || []).flatMap(([, p]) => p), out = [], one = (v) => (/^[~≈]?\s*\d+([.,]\d+)?\s*(\D{0,8})$/.test(String(v)) ? toN(String(v).replace(/^[~≈]\s*/, '')) : null);
  rows.forEach(([k, v, u]) => { const x = X.find((p) => p[0].toLowerCase() === k.toLowerCase() || (/напряжение/i.test(k) && /^напряжение/i.test(p[0]))); if (!x) return; const a = one(x[1]), b = one(v); if (a !== null && b !== null && a !== b) out.push(`${x[0].toLowerCase()}: в XML ${x[1]} ${x[2] || ''}, в каталоге ${v} ${u || ''}`.replace(/\s+/g, ' ').trim()); });
  return out;
}

/* ---------- состояние подбора ---------- */
const PK = { sel: new Set(), last: '', kind: '', sub: '', bare: false, q: '', cq: '', mode: 'add', auto: true, open: new Set(), shut: new Set(), n: 1, x: '', ask: null, lim: 40, ck: '', brand: '', back: '', sig: '', own: [], rows: [], flat: [] };
let FORCE = ENV.pref('force') === true;
const ptype = (id) => (id === '+' ? '+' : (IX.get(id) || {}).l);
const lock = () => { if (!PK.sel.size) return ''; return ptype([...PK.sel][0]); };
const can = (id) => FORCE ? id !== '+' && !PK.sel.has('+') || !PK.sel.size || PK.sel.has(id) : !PK.sel.size || ptype(id) === lock();
const pickE = () => [...PK.sel].map((id) => IX.get(id)).filter(Boolean);
const fitL = (l, r) => (l === '+' ? r.l !== 'U' : l === '#' ? r.l !== 'U' && !/агрегаты|Люки/i.test(r.p[0] || '') : (FIT[l] || []).includes(r.l));
const tl = () => (PK.sel.has('+') ? ['+'] : [...new Set(pickE().map((e) => e.l))]);
const fits = (r) => { const T = tl(); return T.length > 0 && T.every((l) => (PK.mode === 'add' ? fitL(l, r) : r.l === l)); };
const kidsOf = (id, l) => (id === '+' ? [] : kids(id).filter((k) => k.l === l));
function openPick(ids, mode, kind) {
  PK.back = V.page === 'pick' ? PK.back : V.page === 'all' ? V.unit : PK.back; ids = (ids || []).filter((x) => x === '+' || IX.has(x)); if (!FORCE && ids.length) ids = ids.filter((x) => ptype(x) === ptype(ids[0]));
  Object.assign(PK, { sig: '', sel: new Set(ids), last: ids[ids.length - 1] || '', ask: null, x: '', cq: '', ck: '', brand: '', lim: 40, q: '', sub: '', bare: false, kind: kind || '', mode: mode || 'add', auto: !mode }); if (V.unit) PK.open.add(V.unit); ids.forEach((id) => { const e = IX.get(id); if (e) PK.open.add(ownerOf(e).id); }); if (ids.length && !mode) autoMode();
  go('pick'); pkShow(ids[0] || PK.back); if (ids.length && $('.pk')) $('.pk').classList.add('r');
}
const autoMode = () => { if (!PK.auto) return; const L = pickE(); PK.mode = L.length && L.every((e) => bare(e) && e.l !== '#' && e.l !== 'U') && L.some((e) => match(e.brand, e.l)) ? 'data' : 'add'; };

/* ---------- дерево подбора ---------- */
function pkRows() {
  const q = norm(PK.q), flt = PK.kind || q || PK.bare, R = [], F = [], ok = (e) => (!PK.kind || e.l === PK.kind) && (!PK.sub || e.name === PK.sub) && (!PK.bare || bare(e)) && (!q || hay(e).includes(q)); let solo = false;
  for (const o of ordered()) {
    if (o.l !== 'U' && !solo && (!flt || partsOf(o).some(ok))) { solo = true; R.push({ t: 'G', n: 'Отдельное оборудование' }); }
    const self = !PK.kind && !PK.bare && q && hay(o).includes(q), hit = flt && !self ? partsOf(o).filter(ok) : null; if (hit && !hit.length) continue;
    const open = hit ? !PK.shut.has(o.id) : PK.open.has(o.id), H = hit && new Set(hit.map((e) => e.id)), row = (e, d) => R.push({ t: 'E', e, d });
    if (o.l !== 'U') { partsOf(o).forEach((e) => { if (!H || H.has(e.id)) { F.push(e.id); row(e, e.up && !H ? 1 : 0); } }); continue; }
    R.push({ t: 'U', e: o, o: open }); if (!flt || self) F.push(o.id);
    if (H) { hit.forEach((e) => { F.push(e.id); if (open) row(e, 1); }); continue; }
    const walk = (es) => { const dep = (e) => { const p = e.up && es.find((x) => x.id === e.up); return p ? dep(p) + 1 : 0; }, put = (e) => { F.push(e.id); if (open) row(e, 2 + dep(e)); es.filter((x) => x.up === e.id).forEach(put); }; es.filter((e) => !es.some((x) => x.id === e.up)).forEach(put); };
    walk(o.free || []);
    for (const b of blocksOf(o.m)) { const id = o.id + '#' + b.pos; if (b.pos !== '') F.push(id); if (b.pos === '') { walk(o.bl.get(b) || []); continue; } if (open) R.push({ t: 'S', e: IX.get(id) }); walk(o.bl.get(b) || []); }
  }
  if (!solo && !flt) R.push({ t: 'G', n: 'Отдельное оборудование' }); PK.rows = R; PK.flat = F;
}
const plusB = (id, n) => `<button class="pb" data-a="pplus" data-v="${esc(id)}" aria-label="Добавить к: ${esc(n)}" title="Добавить из каталога">+</button>`;
function pkRow(r, i) {
  const st = `style="top:${i * PRT}px"`, L = lock(), id = r.t === 'G' ? '+' : r.e.id, on = PK.sel.has(id), dim = !can(id), e = r.e;
  if (r.t === 'G') return `<div class="tr G pg${on ? ' on' : ''}${dim ? ' dim' : ''}" ${st}><span>${r.n}</span>${plusB('+', 'проект, отдельной позицией')}</div>`;
  const box = `<span class="bx" aria-hidden="true">${on ? '✓' : ''}</span>`, a = `data-a="prow" data-v="${esc(id)}" role="treeitem" aria-selected="${on}" aria-disabled="${dim}"`;
  if (r.t === 'U') {
    const same = L && L !== 'U' && L !== '+' && !FORCE ? PK.flat.filter((x) => x !== e.id && ptype(x) === L && ownerOf(IX.get(x)).id === e.id) : [], n = same.filter((x) => PK.sel.has(x)).length;
    return `<div class="tr U${on ? ' on' : ''}${dim && !same.length ? ' dim' : ''}" ${st} data-a="popen" data-v="${e.id}" role="treeitem" aria-expanded="${r.o}">${chev('popen', e.id, r.o, nameOf(e))}<b class="m">${esc(topT(e.id) || e.kks || '—')}</b><span>${esc(e.kks ? e.name : nameOf(e))}</span>${same.length ? `<button class="pa${n === same.length ? ' on' : ''}" data-a="punit" data-v="${e.id}">${n ? `${n} из ${same.length}` : `все ${same.length}`}</button>` : dim ? '' : plusB(e.id, nameOf(e))}</div>`;
  }
  const t = r.t === 'S' ? '' : (projT(e.id) && topT(e.id)) || e.kks || (PK.kind || PK.bare || PK.q ? shortT(e.id) : inTag(e));
  return `<div class="tr ${r.t} p${r.t === 'S' ? 'S' : r.d}${on ? ' on' : ''}${dim ? ' dim' : ''}${V.fresh.has(id) ? ' fresh' : ''}" ${st} ${a} title="${esc([e.name, e.brand].filter(Boolean).join(', '))}">${box}${r.t === 'S' ? `<i class="no">${esc(e.b.pos)}</i><span>${esc(e.name)}</span>` : `${t ? `<b class="m">${esc(t)}</b>` : ''}<span>${esc(e.name)}<small>${esc(e.brand && e.brand !== e.name ? mk(e) : '')}</small></span>${e.cat && !catFor(e) ? '<em>проверить</em>' : e.cat ? '<i title="Характеристики взяты из каталога">есть данные</i>' : ''}`}${dim ? '' : plusB(id, e.name)}</div>`;
}
function pkPaint() { const G = $('#pt'); if (!G || !G.clientHeight) return; const a = Math.max(0, Math.floor(G.scrollTop / PRT) - 8), z = Math.min(PK.rows.length, a + Math.ceil(G.clientHeight / PRT) + 18); let h = ''; for (let i = a; i < z; i++) h += pkRow(PK.rows[i], i); $('#pb').innerHTML = h; }
// Длинный ряд отборов не отъедает место у списка: видны самые частые, остальные под кнопкой
const FEW = new Map();
function few(name, items) { // items: [включён, разметка]
  if (items.length < 10) return items.map((x) => x[1]).join('');
  const top = items.slice(0, 7), on = items.slice(7).filter((x) => x[0]), rest = items.slice(7).filter((x) => !x[0]); FEW.set(name, rest);
  return [...top, ...on].map((x) => x[1]).join('') + `<button data-a="fmore" data-v="${name}" aria-haspopup="true">ещё ${rest.length}</button>`;
}
function pkTree() {
  const stay = rowKeep($('#pt'), PK.rows, PRT); pkRows(); $('#pb').style.height = PK.rows.length * PRT + 'px'; stay(PK.rows); $("#pne").hidden = PK.rows.some((r) => r.t !== 'G'); pkPaint();
  const C = new Map(); all().forEach((e) => C.set(e.l, (C.get(e.l) || 0) + 1)); const chip = (a, v, n, c, on) => `<button data-a="${a}" data-v="${esc(v)}" aria-pressed="${on}">${esc(n)}${c === '' ? '' : `<i>${c}</i>`}</button>`;
  const pool = all().filter((e) => !PK.kind || e.l === PK.kind), subs = PK.kind ? [...new Set(pool.map((e) => e.name))] : [], nb = pool.filter(bare).length;
  $('#pf').innerHTML = `<div>${chip('pkind', '', 'Все', '', !PK.kind)}${few('kind', Object.keys(KD).filter((k) => k && C.has(k)).sort((a, b) => C.get(b) - C.get(a)).map((k) => [PK.kind === k, chip('pkind', k, KD[k][1], C.get(k), PK.kind === k)]))}</div><div class="s2">${PK.kind && subs.length > 1 ? few('sub', subs.map((s) => [PK.sub === s, chip('psub', s, s, pool.filter((e) => e.name === s).length, PK.sub === s)])) : ''}${nb || PK.bare ? chip('pbare', '1', 'Без характеристик', nb, PK.bare) : ''}</div>`;
  const n = PK.sel.size, l = lock(), E = pickE(), one = tl().length === 1; if (!n) $('#ps').innerHTML = '<b>Ничего не выбрано</b>';
  if (n) { const allL = one && l !== '+' ? PK.flat.filter((x) => ptype(x) === l) : [], bs = new Set(E.map(mk)), same = l !== '#' && l !== 'U' && l !== '+' && one ? all().filter((e) => e.l === l && bs.has(mk(e)) && !PK.sel.has(e.id)).length : 0;
    $('#ps').innerHTML = `<b>Выбрано: ${esc(l === '+' ? 'новая отдельная позиция' : one ? cntOf(l, n) : pq(n))}</b><span class="sp"></span>${allL.length > n ? btn('pall', 'Выбрать все: ' + allL.length, 'sm') : ''}${same && same + n < allL.length ? btn('psame', 'Такие же: ещё ' + same, 'sm') : ''}${one && !PK.kind && KD[l] && l ? btn('ponly', 'Только их', 'sm') : ''}${btn('pclear', 'Снять', 'sm')}<button class="b p sm pgo" data-a="pgo">К каталогу</button>`; }
}
function pkShow(id) { const i = PK.rows.findIndex((r) => (id === '+' ? r.t === 'G' : r.e && r.e.id === id)), G = $('#pt'); if (i < 0 || !G) return; const y = i * PRT; if (y < G.scrollTop || y > G.scrollTop + G.clientHeight - PRT * 2) G.scrollTop = Math.max(0, y - G.clientHeight / 3); pkPaint(); }

/* ---------- каталог справа ---------- */
const MODES = [['add', 'Добавить'], ['data', 'Характеристики'], ['rep', 'Заменить']];
function inProject() { // марки, которые уже стоят в проекте на таких же местах
  const T = tl(), M = new Map(); if (!T.length || PK.mode !== 'add') return [];
  all().forEach((e) => { const ls = T.every((l) => l !== '+' && l !== '#' && l !== 'U' && (FIT[l] || []).includes(e.l)); if (!ls || !e.brand || e.src !== 'xml' && !e.added) return; const k = e.l + '|' + norm(e.brand); if (M.has(k)) M.get(k).c++; else { const m = match(e.brand, e.l), r = m && m.exact ? m.r : { id: 'p:' + k, b: e.brand, n: e.name, l: e.l, p: ['Из расчётов проекта'], maker: '', base: 'common', g: e.cat ? e.cat.g : e.added ? (e.g0 || e.g || []).flatMap((x) => x[1]) : [], full: true, own: true }; M.set(k, { r, c: 1 }); } });
  return [...M.values()].filter((x) => KIPL.includes(x.r.l)).sort((a, b) => b.c - a.c);
}
const found = (r) => { const q = PK.cq.trim(); if (!q) return true; const h = r.h || (r.h = norm([r.b, r.n, many(r.l)].join(' '))); return q.split(/\s+/).every((w) => { const x = norm(w); return h.includes(x.length > 6 && /^\p{L}+$/u.test(w) ? x.slice(0, -2) : x); }); };
let RECS = new Map();
function recCard(r, c, off) {
  RECS.set(r.id, r); const x = PK.x === r.id, ids = [...PK.sel], n = ids.length, m = PK.mode, have = m === 'add' ? ids.filter((id) => kidsOf(id, r.l).length).length : 0, solo = PK.sel.has('+'); let act = '';
  if (n && !off) {
    if (m === 'add') act = solo ? btn('padd', 'Добавить', 'p sm', `data-v="${esc(r.id)}" data-w="all"`) : have && have < n ? `${btn('padd', 'Где ещё нет: ' + (n - have), 'p sm', `data-v="${esc(r.id)}" data-w="miss"`)}${btn('padd', 'Ко всем: ' + n, 'sm', `data-v="${esc(r.id)}" data-w="all"`)}` : have ? `${btn('padd', n === 1 ? 'Стоит ' + kidsOf(ids[0], r.l).length + ', ещё' : 'Есть у всех, ещё', 'sm', `data-v="${esc(r.id)}" data-w="all"`)}` : btn('padd', n > 1 ? 'Добавить ко всем: ' + n : 'Добавить', 'p sm', `data-v="${esc(r.id)}" data-w="all"`);
    else if (m === 'data') act = r.g.length ? btn('pdata', 'Взять данные', 'p sm', `data-v="${esc(r.id)}"`) : '<span class="mut">характеристик нет</span>';
    else act = btn('prep', n > 1 ? 'Заменить: ' + n : 'Заменить', 'p sm', `data-v="${esc(r.id)}"`);
  }
  return `<article class="rc${x ? ' op' : ''}"><div class="rt"><button class="rn" data-a="prec" data-v="${esc(r.id)}" aria-expanded="${x}"><b>${esc(r.b)}</b>${r.base === 'project' ? '<em class="bp">база проекта</em>' : ''}${FORCE && n && !fits(r) ? '<em class="nf">не по правилу</em>' : ''}<span title="${esc(r.n)}">${esc(r.n)}${c ? `. Стоит в проекте: ${c}` : ''}</span>${!r.g.length ? '' : `<i>${r.g.slice(0, 3).map((p) => `<u>${esc(p[0])}: <strong>${esc(p[1] + (p[2] ? ' ' + p[2] : ''))}</strong></u>`).join('')}</i>`}</button><div class="ra">${act}</div></div>${x ? `<div class="rx">${r.g.length ? specs(r.g) : '<p class="mut">Характеристик в каталоге нет, только марка.</p>'}<p class="mut">${esc([r.maker && 'Производитель: ' + r.maker, r.p.join(' / ')].filter(Boolean).join('. '))}${r.url ? ` <a href="${esc(r.url)}" target="_blank" rel="noopener">Источник</a>` : ''}</p></div>` : ''}</article>`;
}
const specs = (g) => `<dl class="sp2">${g.map((p) => `<div><dt>${esc(p[0])}</dt><dd>${esc(p[1] + (p[2] ? ' ' + p[2] : ''))}</dd></div>`).join('')}</dl>`;
function dataView() { // характеристики к маркам из XML, по одной строке на марку
  const G = new Map(); pickE().forEach((e) => { const k = e.l + '|' + norm(e.brand); if (!G.has(k)) G.set(k, []); G.get(k).push(e); }); let exact = [], hit = 0;
  const fq = norm(PK.cq.trim()), rows = [...G].filter(([k]) => (PK.brand ? k === PK.brand : !fq || k.includes(fq))).map(([k, es]) => {
    const e = es[0], m = match(e.brand, e.l), have = es.filter(catFor).length, old = es.find((x) => x.cat && !catFor(x)), cl = m ? clash(e, m.r.g) : [], cur = PK.brand === k; if (m) RECS.set(m.r.id, m.r); if (m && m.exact) hit++; if (m && m.exact && have < es.length && !cl.length) exact.push(...es.filter((x) => !catFor(x)));
    const st = have === es.length && m && !m.exact && m.r.full && e.cat.b === m.r.b ? `<p class="okl">Взято от похожей марки: <b>${esc(m.r.b)}</b>. В XML дополнительно «${esc(m.rest)}», сверено.</p>` : have === es.length ? `<p class="okl">Характеристики есть, ${esc(e.cat.b === e.brand ? 'марка совпала' : 'взяты от ' + e.cat.b)}.</p>` : m && m.exact ? '<p class="okl">Марка есть в каталоге.</p>' : m && m.r.full ? `<p class="wr">Точной марки нет, похожая: <b>${esc(m.r.b)}</b>. В XML дополнительно «${esc(m.rest)}», сверьте.</p>` : m ? `<p class="wr">Найдена только серия <b>${esc(m.r.b)}</b>, данные общие для всей серии.</p>` : `<p class="wr">Марки в каталоге нет.</p>`;
    const show = have === es.length ? e.cat.g : m ? m.r.g : [];
    return `<article class="rc dg${cur ? ' cur' : ''}"><div class="rt"><div class="rn"><b>${esc(e.brand || e.name)}</b><span>${esc(e.name)}, ${es.length} шт.${old ? ` Была марка ${esc(old.cat.for)}, характеристики взяты для неё.` : ''}</span></div><div class="ra">${have === es.length ? btn('pdrop', 'Убрать данные', 'sm', `data-v="${esc(k)}"`) : m && m.r.g.length ? btn('ptake', (m.exact ? 'Взять' : 'Подходит, взять') + (es.length > 1 ? ': ' + (es.length - have) : ''), m.exact ? 'p sm' : 'sm', `data-v="${esc(k)}"`) : ''}${old ? btn('pkeep', 'Оставить прежние', 'sm', `data-v="${esc(k)}"`) : ''}${have === es.length ? '' : btn('pother', cur ? '← Ко всем маркам' : 'Выбрать вручную', 'sm', `data-v="${esc(k)}"`)}</div></div>${st}${cl.length ? `<p class="wr">Не сходится ${esc(cl.join('; '))}.</p>` : ''}${show.length ? (G.size === 1 ? specs(show) : `<details class="ds"><summary>Характеристики: ${show.length}</summary>${specs(show)}</details>`) : ''}</article>`;
  });
  return `${G.size > 1 && hit && !PK.brand ? `<div class="allx"><span>${exact.length ? 'Точно совпали марки у ' + pq(exact.length) : 'У совпавших марок данные взяты или требуют сверки'}</span>${exact.length ? btn('pexact', 'Взять для всех совпавших: ' + exact.length, 'p') : ''}</div>` : ''}${G.size > 1 && !PK.brand ? '<p class="mut dn">Марки разные, поэтому данные берутся отдельно для каждой.</p>' : ''}${rows.join('') || '<p class="hint">Среди выбранных такой марки нет.</p>'}`;
}
function pkList() {
  RECS = new Map(); const n = PK.sel.size; let h = '';
  if (n && PK.mode === 'data' && !PK.sel.has('+')) { h = dataView(); if (!PK.brand) { $('#pl').innerHTML = h; return; } }
  if (PK.brand) h += '<h3>Выберите похожее изделие</h3>';
  const l0 = PK.mode === 'data' ? PK.brand.split('|')[0] : '', test = (r) => (PK.mode === 'data' ? r.l === l0 && r.g.length : fits(r)), w1 = norm(PK.cq.trim().split(/\s+/)[0]), hit0 = KAT.filter(found), hit = w1 ? [...hit0.filter((r) => norm(r.b + r.n).includes(w1)), ...hit0.filter((r) => !norm(r.b + r.n).includes(w1))] : hit0;
  if (!n) { // ничего не выбрано: просто обзор
    const S1 = new Map(); hit.forEach((r) => { const k = r.p[0] || 'Прочее'; S1.set(k, (S1.get(k) || 0) + 1); }); const L = PK.cq || PK.ck ? hit.filter((r) => !PK.ck || (r.p[0] || 'Прочее') === PK.ck) : [];
    h = `<p class="hint">Отметьте слева, к чему добавить. Останется только то, что подходит.</p><div class="pc">${few('cat', [...S1].map(([k, c]) => [PK.ck === k, `<button data-a="pck" data-v="${esc(k)}" aria-pressed="${PK.ck === k}">${esc(k)}<i>${c}</i></button>`]))}</div>${L.slice(0, PK.lim).map((r) => recCard(r)).join('')}${more(L.length)}`;
  } else {
    const W = inProject(), sig = PK.mode + [...PK.sel].join(), cnt = new Map(W.map((x) => [x.r.id, x])); if (PK.sig !== sig) { PK.sig = sig; PK.own = W.map((x) => x.r.id); }
    const own = PK.own.map((id) => cnt.get(id)).filter((x) => x && found(x.r)), oi = new Set(own.map((x) => x.r.id)), ok = hit.filter((r) => test(r) && !oi.has(r.id) && !(r.g.length === 0 && own.some((x) => norm(x.r.b).startsWith(norm(r.b))))), rest = hit.length - hit.filter(test).length, ks = [...new Set([...own.map((x) => x.r.l || '-'), ...ok.map((r) => r.l || '-')])]; if (PK.ck && !ks.includes(PK.ck)) PK.ck = '';
    const L = ok.filter((r) => !PK.ck || (r.l || '-') === PK.ck), O = own.filter((x) => !PK.ck || (x.r.l || '-') === PK.ck);
    h += `${ks.length > 1 ? `<div class="pc"><button data-a="pck" data-v="" aria-pressed="${!PK.ck}">Всё подходящее</button>${few('cat', ks.map((k) => [PK.ck === k, `<button data-a="pck" data-v="${esc(k)}" aria-pressed="${PK.ck === k}">${esc(k === '-' ? 'Прочее' : many(k))}</button>`]))}</div>` : ''}${O.length ? `<h3>Уже есть в проекте</h3>${O.slice(0, 6).map((x) => recCard(x.r, x.c)).join('')}` : ''}${L.length ? `${O.length ? '<h3>Каталог</h3>' : ''}${L.slice(0, PK.lim).map((r) => recCard(r, (cnt.get(r.id) || {}).c)).join('')}${more(L.length)}` : ''}`;
    if (!L.length && !O.length) h += `<p class="hint">${PK.cq ? 'По этому запросу подходящего нет.' : 'Для таких позиций в каталоге пока ничего нет.'}</p>`;
    if (FORCE && PK.mode !== 'data') { const Z = hit.filter((r) => !test(r) && !oi.has(r.id)); if (Z.length) h += `<h3>Остальной каталог: ${Z.length}</h3>${Z.slice(0, PK.lim).map((r) => recCard(r)).join('')}${more(Z.length)}`; }
    else if (PK.cq && rest) h += `<p class="hint">Нашлось ещё ${rest}, но сюда по правилу не подходит. ${btn('pforce', 'Отключить правило', 'sm')}</p>`;
  }
  $('#pl').innerHTML = h;
  const X = $('#pl .rx'); if (X) { const P = $('#pl').getBoundingClientRect(), a = X.parentNode.getBoundingClientRect(), z = X.getBoundingClientRect(); X.classList.toggle('up', z.bottom > P.bottom && a.top - P.top > P.bottom - a.bottom); } // подробности ложатся поверх соседних карточек
}
const more = (n) => (n > PK.lim ? `<p class="hint">${btn('pmore', 'Показать ещё: ' + (n - PK.lim))}</p>` : '');
function pkHead() {
  const n = PK.sel.size, solo = PK.sel.has('+'), block = pickE().some((e) => e.l === '#' || e.l === 'U'); if ((solo || block) && PK.mode !== 'add') PK.mode = 'add'; const E = pickE(), us = new Set(E.map((e) => ownerOf(e).id)).size;
  $('#ph').innerHTML = `${n ? `<h2>${esc(solo ? 'Новая отдельная позиция' : E.length === 1 ? [topT(E[0].id), E[0].l === '#' ? 'Блок ' + E[0].b.pos + ', ' + E[0].name.toLowerCase() : E[0].l === 'U' ? nameOf(E[0]) : E[0].name].filter(Boolean).join(' ') : (tl().length === 1 ? cntOf(tl()[0], n) : pq(n)) + ', ' + plural(us, 'установка', 'установки', 'установок'))}</h2>` : '<h2>Каталог</h2>'}${n && !solo && !block ? `<div class="sg">${MODES.map(([k, t]) => `<button data-a="pmode" data-v="${k}" aria-pressed="${PK.mode === k}">${t}</button>`).join('')}</div>` : ''}`;
  $('#pqn').hidden = !(n && PK.mode === 'add'); $('#pqn b').textContent = PK.n; $('#cq').placeholder = n && PK.mode === 'data' && !PK.brand ? 'Марка из выбранных' : 'Марка, название или характеристика'; $('#frc').hidden = !FORCE; if ($('#ph h2')) $('#ph h2').title = $('#ph h2').textContent;
  const a = PK.ask; $('#pa').hidden = !a; if (a) $('#pa').innerHTML = `<div><b>${esc(a.t)}</b><span>${a.c ? 'Присвоить теги добавленным позициям?' : 'Тег для них не нужен.'}</span></div><span class="sp"></span>${btn('pdel', 'Отменить')}${a.c ? btn('plater', 'Позже') + btn('pyes', 'Да, присвоить: ' + a.c, 'p') : btn('plater', 'Понятно')}`;
}
function pickView(top) {
  if (!$('.pk')) {
    $('#main').innerHTML = `<div class="pk"><section class="pL"><div class="ph1">${btn('pback', '← К установке')}<input id="pq" class="inp" type="search" placeholder="Найти в дереве" aria-label="Найти в дереве" autocomplete="off" value="${esc(PK.q)}"></div><div id="pf"></div><div id="pt" tabindex="0" role="tree" aria-multiselectable="true" aria-label="Куда добавить"><div id="pb"></div><p id="pne" class="none" hidden>Ничего не нашлось</p></div><div id="ps"></div></section><section class="pR"><button class="b ptb" data-a="ptree">← К дереву</button><div id="ph"></div><div id="cqw"><input id="cq" class="inp" type="search" placeholder="Марка, название или характеристика" aria-label="Поиск по каталогу" autocomplete="off" value="${esc(PK.cq)}"><span id="frc" title="Правило отключено: можно присвоить любое изделие" hidden><i>Без правила</i>${btn('pforce', 'Включить', 'sm')}</span><span id="pqn">на каждую ${btn('pn', '−', 'sq sm', 'data-v="-1" aria-label="Меньше"')}<b>1</b>${btn('pn', '+', 'sq sm', 'data-v="1" aria-label="Больше"')}</span></div><div id="pl"></div><div id="pa" role="status" hidden></div></section></div>`;
    $('#pt').addEventListener('scroll', pkPaint, { passive: true }); watch(pkPaint, $('#pt'));
  }
  PK.sel = new Set([...PK.sel].filter((x) => x === '+' || IX.has(x))); if ($('#cq').value !== PK.cq) $('#cq').value = PK.cq; if ($('#pq').value !== PK.q) $('#pq').value = PK.q; pkTree(); pkHead(); const y = $('#pl').scrollTop; pkList(); $('#pl').scrollTop = top ? 0 : y;
}
const pkSel = () => { PK.ask = null; PK.x = ''; PK.brand = ''; PK.ck = ''; PK.lim = 40; autoMode(); pickView(true); };

/* ---------- что делаем с выбранным ---------- */
const src = (r) => (r.own ? 'марка из расчётов проекта' : r.base === 'project' ? 'каталог, база проекта' : 'каталог, общая база');
function addTo(id, r) {
  const e = IX.get(id), nm = ONE[r.l] && r.l ? ONE[r.l] : r.n.replace(new RegExp('\\s*' + r.b.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '.*$'), '').trim() || r.n, rec = { l: r.l === 'U' ? '' : r.l, name: nm, brand: r.b, title: r.n, g: r.g.length ? [[CG, r.g]] : [], path: r.p.join(' / '), from: src(r), part: !r.full, maker: r.maker, base: r.base, productId: r.id, force: !fits(r) };
  if (id === '+') { rec.id = 'c' + uid(); S.eq.push({ ...rec, ord: nextOrd() }); return rec.id; }
  if (e.solo) { rec.id = 'c' + uid(); S.eq.push({ ...rec, ord: nextOrd(), up: e.id, upEq: e.upEq || e.id }); return rec.id; }
  const u = e.l === 'U' ? e : e.unit; rec.id = u.id + '/c' + uid(); (S.add[u.id] = S.add[u.id] || []).push({ ...rec, bpos: e.l === 'U' ? '' : e.bpos, up: e.l === '#' || e.l === 'U' ? '' : e.id }); return rec.id;
}
const bindCat = (e, r) => { S.cat[e.id] = { for: e.brand, id: r.id, b: r.b, base: r.base, g: r.g, force: r.l !== e.l }; };
const grp = (k) => pickE().filter((e) => e.l + '|' + norm(e.brand) === k);
const PA = {
  pickgo: () => { unpop(); if (V.page === 'pick') return; const L = V.page === 'all' || V.page === 'kind' ? [...V.sel] : []; openPick(L); },
  pback: () => { const s = [...PK.sel].map((x) => IX.get(x)).filter((e) => e && e.l !== 'U'), last = [...V.fresh][0], o = last && IX.has(last) ? ownerOf(IX.get(last)).id : s.length ? ownerOf(s[0]).id : PK.back; PK.ask = null; go(IX.has(o) ? 'all' : 'sum', o); if (last && IX.has(last)) show(last); },
  popen: (v) => { const X = PK.kind || PK.q || PK.bare ? PK.shut : PK.open; X.has(v) ? X.delete(v) : X.add(v); pkTree(); },
  prow: (v, b, ev) => {
    if (!can(v)) return toast(PK.sel.has('+') ? 'Сначала снимите выбор отдельной позиции' : `Сейчас выбираются только ${(l => l === 'U' ? 'установки' : l === '#' ? 'блоки' : KD[l][1].toLowerCase())(lock())}`);
    if (ev && ev.shiftKey && PK.last && IX.has(PK.last)) { const l = ptype(v), L = PK.flat.filter((x) => FORCE || ptype(x) === l), i = L.indexOf(PK.last), j = L.indexOf(v); if (i >= 0 && j >= 0) { L.slice(Math.min(i, j), Math.max(i, j) + 1).forEach((x) => PK.sel.add(x)); return pkSel(); } }
    PK.sel.has(v) ? PK.sel.delete(v) : PK.sel.add(v); PK.last = v; pkSel();
  },
  pplus: (v) => { if (!PK.sel.has(v)) { if (!can(v)) return; PK.sel = new Set([v]); PK.last = v; } PK.auto = false; PK.mode = 'add'; pkSel(); $('.pk').classList.add('r'); if (matchMedia('(pointer:fine)').matches) $('#cq').focus(); },
  punit: (v) => { const l = lock(), L = PK.flat.filter((x) => x !== v && ptype(x) === l && ownerOf(IX.get(x)).id === v), on = L.every((x) => PK.sel.has(x)); L.forEach((x) => (on ? PK.sel.delete(x) : PK.sel.add(x))); pkSel(); },
  pall: () => { const l = lock(); PK.flat.forEach((x) => { if (ptype(x) === l) PK.sel.add(x); }); pkSel(); }, psame: () => { const l = lock(), B = new Set(pickE().map(mk)); all().forEach((e) => { if (e.l === l && B.has(mk(e))) PK.sel.add(e.id); }); pkSel(); },
  ponly: () => { PK.kind = lock(); PK.sub = ''; PK.shut.clear(); pkTree(); pkShow([...PK.sel][0]); }, pclear: () => { PK.sel.clear(); PK.last = ''; PK.auto = true; pkSel(); }, pgo: () => $('.pk').classList.add('r'), ptree: () => $('.pk').classList.remove('r'),
  fmore: (v, t) => pop(`<div class="pc pcv">${(FEW.get(v) || []).map((x) => x[1]).join('')}</div>`, t),
  pkind: (v) => { unpop(); PK.kind = PK.kind === v ? '' : v; PK.sub = ''; PK.bare = false; PK.shut.clear(); if (PK.kind && !FORCE && PK.sel.size && lock() !== PK.kind) { PK.sel.clear(); PK.auto = true; pkSel(); } $('#pt').scrollTop = 0; pkTree(); }, psub: (v) => { unpop(); PK.sub = PK.sub === v ? '' : v; $('#pt').scrollTop = 0; pkTree(); }, pbare: () => { PK.bare = !PK.bare; $('#pt').scrollTop = 0; pkTree(); },
  pmode: (v) => { PK.mode = v; PK.cq = ''; PK.auto = false; PK.x = ''; PK.brand = ''; PK.ck = ''; PK.lim = 40; PK.ask = null; pickView(true); }, pck: (v) => { unpop(); PK.ck = PK.ck === v ? '' : v; PK.lim = 40; pkList(); $('#pl').scrollTop = 0; }, prec: (v) => { PK.x = PK.x === v ? '' : v; pkList(); }, pmore: () => { PK.lim += 80; pkList(); }, pn: (v) => { PK.n = Math.max(1, Math.min(20, PK.n + +v)); pkHead(); },
  pforce: () => { setForce(!FORCE); }, settings: () => { V.modal = { t: 'set' }; modal(); },
  padd: (v, b) => {
    const r = RECS.get(v), T = [...PK.sel].filter((id) => b.dataset.w === 'all' || !kidsOf(id, r.l).length), ids = []; if (!r || !T.length) return; $('#toast').hidden = true;
    T.forEach((id) => { const e = IX.get(id); if (e) { const o = ownerOf(e).id; if (T.length === 1) PK.open.add(o); } });
    const n = T.length * PK.n, t = 'Добавлено: ' + (NW[r.l] ? cntOf(r.l, n) : r.b + ', ' + n + ' шт.'); change(t, () => { T.forEach((id) => { for (let i = 0; i < PK.n; i++) ids.push(addTo(id, r)); }); V.fresh = new Set(ids); PK.ask = { t, ids, c: CAN(r.l) ? ids.length : 0, u: undo.length }; }, true); if (!PK.ask) return; PK.ask.u = undo.length; pkShow(ids[0]);
  },
  pyes: () => { const a = PK.ask; PK.ask = null; const L = plan(a.ids); change('Присвоено: ' + tq(L.length), () => give(L), true); if (undo.length === a.u + 1) { const [, , d] = undo.pop(), p = undo[undo.length - 1]; p[2].gave.push(...d.gave); } head(); toast('Присвоено: ' + tq(L.length), true); },
  plater: () => { PK.ask = null; pkHead(); }, pdel: () => { PK.ask = null; back(); },
  pdata: (v) => { const r = RECS.get(v), L = grp(PK.brand); PK.brand = ''; change('Характеристики взяты: ' + pq(L.length), () => L.forEach((e) => bindCat(e, r))); },
  ptake: (v) => { const L = grp(v).filter((e) => !catFor(e)), m = match(L[0].brand, L[0].l); change('Характеристики взяты: ' + pq(L.length), () => L.forEach((e) => bindCat(e, m.r))); },
  pexact: () => { const L = pickE().filter((e) => !catFor(e)).map((e) => [e, match(e.brand, e.l)]).filter(([e, m]) => m && m.exact && !clash(e, m.r.g).length); change('Характеристики взяты: ' + pq(L.length), () => L.forEach(([e, m]) => bindCat(e, m.r))); },
  pdrop: (v) => { const L = grp(v); change('Данные каталога убраны: ' + pq(L.length), () => L.forEach((e) => delete S.cat[e.id])); }, pkeep: (v) => { const L = grp(v).filter((e) => e.cat); change('Проверено: ' + pq(L.length), () => L.forEach((e) => { S.cat[e.id] = { ...S.cat[e.id], for: e.brand }; })); },
  pother: (v) => { PK.brand = PK.brand === v ? '' : v; PK.cq = ''; PK.lim = 40; pickView(); if (PK.brand) $('#cq').focus({ preventScroll: true }); },
  prep: (v) => { const r = RECS.get(v), L = pickE(); change(`Заменено на ${r.b}: ${pq(L.length)}`, () => L.forEach((e) => { S.rep[e.id] = { brand: r.b, title: r.n, g: r.g.length ? [[CG, r.g]] : [], part: !r.full, from: src(r), maker: r.maker, base: r.base, productId: r.id, force: r.l !== e.l }; delete S.edits[e.id]; delete S.cat[e.id]; })); },
  recheck: (v) => openPick(v ? [v] : (() => { const L = stale(), l = L[0] && L[0].l; return L.filter((e) => e.l === l).map((e) => e.id); })(), 'data'), takenew: (v) => { const e = IX.get(v), r = catNew(e); change('Характеристики обновлены по каталогу', () => bindCat(e, r)); },
  pickhere: (v) => openPick(v.split(','), 'add'), pickdata: () => openPick([...V.sel], 'data'), pickadd: () => openPick([...V.sel], 'add'), swap: () => openPick([...V.sel], 'rep'),
};
function setForce(v) { FORCE = v; if (!v && PK.sel.size) { const l = ptype([...PK.sel][0]); PK.sel = new Set([...PK.sel].filter((x) => ptype(x) === l)); } ENV.pref('force', v || null); if (V.page === 'pick') pickView(); if (V.modal && V.modal.t === 'set') modal(); }
function pkInput(t) { if (t.id === 'pq') { PK.q = t.value; clearTimeout(qT); qT = setTimeout(() => { PK.shut.clear(); $('#pt').scrollTop = 0; pkTree(); }, 90); } else { PK.cq = t.value; PK.lim = 40; clearTimeout(qT); qT = setTimeout(() => { pkList(); $('#pl').scrollTop = 0; }, 90); } }

// Экран «Оборудования»: таблицы, панель свойств сразу для многих позиций, загрузка, окна, действия.
const btn = (a, t, c = '', x = '') => `<button class="b ${c}" data-a="${a}" ${x}>${t}</button>`;
const RH = 34, LETTER = (l) => (KD[l] || KD[''])[0], many = (l) => (l === 'U' ? 'Установки' : (KD[l] || KD[''])[1]), pq = (n) => plural(n, 'позиция', 'позиции', 'позиций'), tq = (n) => plural(n, 'тег', 'тега', 'тегов');
const norm = (s) => latin(s).replace(/\s+/g, ''), HAY = new WeakMap();
const hay = (e) => { const t = projT(e.id) + ' ' + full(e.id), k = HAY.get(e); if (k && k[0] === t) return k[1]; const h = norm([t, e.name, e.brand, e.m ? e.m.name + e.m.type : '', e.title || '', e.kks || ''].join(' ')); HAY.set(e, [t, h]); return h; };
const partsOf = (o) => (o.l === 'U' ? o.els : [o, ...(EQK.get(o.id) || []).map((id) => IX.get(id))]);
const owners = () => [...UL, ...S.eq.filter((q) => !q.upEq).map((q) => IX.get(q.id))];
const of = (o, l) => partsOf(o).filter((e) => e.l === l);
const nameOf = (o) => (o.l === 'U' ? o.m.name : o.kks || o.name);
const joinV = (L) => { L = L.filter((x) => x !== ''); const u = [...new Set(L)]; return !L.length ? '' : u.length === 1 ? (L.length > 1 ? L.length + ' × ' : '') + u[0] : u.length <= 3 ? L.length === u.length ? L.join(' + ') : u.map((x) => { const n = L.filter((y) => y === x).length; return (n > 1 ? n + ' × ' : '') + x; }).join(' + ') : 'разные'; };
const TS = { draft: 'черновик', ok: 'утверждён', out: 'выдан' };
const stOf = (id) => (S.tags[id] ? TS[S.tags[id].s] || S.tags[id].s : 'нет тега');

/* ---------- столбцы ---------- */
const pcol = (l, lab, g, k) => ({ k: g + '|' + k, t: lab, p: [g, k], num: true, w: Math.max(116, 84 + lab.length * 7), els: (r) => [r.e], raw: (r) => { const p = par(r.e, g, k); return p ? [p[1]] : []; }, v: (r) => show1(par(r.e, g, k)), unit: () => { for (const e of all()) if (e.l === l) { const p = par(e, g, k); if (p && p[2]) return p[2]; } return ''; } });
const cTag = { k: 'tag', t: 'Тег', w: 172, pin: true, els: (r) => [r.e], raw: (r) => [fullT(r.e.id) || 'нет тега'], v: (r) => topT(r.e.id), html: (r) => (shortT(r.e.id) ? tag2(r.e.id) : CANE(r.e) ? `<button class="add${AUTO(r.e.l) ? '' : ' no'}" data-a="tag" data-v="${esc(r.e.id)}">Присвоить тег</button>` : '<span class="mut">без тега</span>') };
const cState = { k: 'st', t: 'Состояние', w: 112, els: (r) => [r.e], raw: (r) => (CANE(r.e) ? [stOf(r.e.id)] : []), v: (r) => (CANE(r.e) && S.tags[r.e.id] ? stOf(r.e.id) : ''), cls: (r) => 'st-' + ((S.tags[r.e.id] || {}).s || 'no') };
const cBrand = { k: 'brand', t: 'Марка', w: 290, els: (r) => [r.e], raw: (r) => [mk(r.e)], v: (r) => mk(r.e) };
const cOwner = { k: 'own', t: 'Установка', w: 170, els: (r) => [r.e], raw: (r) => [r.e.unit ? r.e.unit.m.name : 'отдельно'], v: (r) => (r.e.unit ? r.e.unit.m.name : 'отдельно'), html: (r) => (r.e.unit ? `<button class="lnk" data-a="unit" data-v="${r.e.unit.id}">${esc(r.e.unit.m.name)}</button>` : '<span class="mut">отдельно</span>') };
const cSect = { k: 'sec', t: 'Блок', w: 84, els: (r) => [r.e], raw: (r) => [r.e.bpos || ''], v: (r) => r.e.bpos || '' };
// Сводная: установка в строке, её состав по столбцам. Ячейка помнит, какие позиции в ней лежат
const scol = (g, l, k, t, u, w, get, x) => ({ g, l, k: l + '.' + k, t, u, w, num: true, els: (r) => (l === 'U' ? [r.e] : of(r.e, l)), raw: (r) => (l === 'U' ? [].concat(get(r.e)) : of(r.e, l).map(get)).filter((v) => v !== '' && v !== null && v !== undefined).map(String), v: (r) => (l === 'U' ? [].concat(get(r.e)).filter((v) => v !== null && v !== '').map((v) => nf(v)).join(' / ') : joinV(of(r.e, l).map(get).map((v) => (/^\d{4,}$/.test(v) ? nf(v) : v)))), ...x });
const kv = (g, k) => (e) => { const p = par(e, g, k); return p ? p[1] : ''; };
const air = (e) => { const a = kv('Воздух', 'Температура на входе')(e), b = kv('Воздух', 'Температура на выходе')(e); return a && b ? a + ' → ' + b : ''; };
const count = (l) => ({ raw: (r) => [String(of(r.e, l).length)], v: (r) => String(of(r.e, l).length || '') });
const SUM = [
  { g: 'Установка', l: 'U', ...cTag, w: 92 }, { g: 'Установка', l: 'U', k: 'name', t: 'Обозначение', w: 176, els: (r) => [r.e], raw: (r) => [nameOf(r.e)], v: (r) => nameOf(r.e), html: (r) => `<button class="lnk" data-a="unit" data-v="${r.e.id}">${esc(nameOf(r.e))}</button>` },
  scol('Воздух', 'U', 'air', 'Расход', 'м³/ч', 112, (e) => (e.m ? e.m.lines.map((l) => l.air) : [])), scol('Воздух', 'U', 'net', 'Сеть', 'Па', 78, (e) => (e.m ? e.m.lines.map((l) => l.net) : [])),
  scol('Фильтры', 'F', 'cls', 'Класс', '', 82, kv('Фильтр', 'Класс фильтрации')), scol('Фильтры', 'F', 'dp', 'Потери', 'Па', 98, kv('Фильтр', 'Сопротивление среднее')),
  scol('Нагреватели', 'N', 'kw', 'Мощность', 'кВт', 118, kv('Расчёт', 'Теплопроизводительность')), scol('Нагреватели', 'N', 't', 'Воздух', '°C', 106, air),
  scol('Охладители', 'X', 'kw', 'Холод', 'кВт', 90, kv('Расчёт', 'Холодопроизводительность')), scol('Охладители', 'X', 't', 'Воздух', '°C', 104, air),
  scol('Вентиляторы', 'V', 'pa', 'Давление', 'Па', 112, kv('Рабочая точка', 'Полное давление')), scol('Вентиляторы', 'V', 'rpm', 'Обороты', 'об/мин', 142, kv('Рабочая точка', 'Частота вращения колеса')),
  scol('Электродвигатели', 'M', 'kw', 'Мощность', 'кВт', 118, kv('Электродвигатель', 'Номинальная мощность')), scol('Электродвигатели', 'M', 'a', 'Ток', 'А', 112, kv('Электродвигатель', 'Номинальный ток')),
  scol('Клапаны', 'K', 'n', 'Клапаны', 'шт.', 82, () => 1, count('K')), scol('Клапаны', 'Mk', 'n', 'Приводы', 'шт.', 82, () => 1, count('Mk')),
  scol('Обвязка', 'S', 'n', 'Узлы', 'шт.', 82, () => 1, count('S')),
  { g: 'Теги внутри', l: 'T', k: 'tags', t: 'Есть / нужно', w: 116, num: true, els: (r) => partsOf(r.e).filter((e) => AUTO(e.l)), raw: (r) => { const n = noTag(r.e).length; return [n ? 'не хватает' : 'все есть']; }, v: (r) => { const L = partsOf(r.e).filter((e) => AUTO(e.l)); return L.filter((e) => tagOf(e.id)).length + ' / ' + L.length; }, cls: (r) => (noTag(r.e).length ? 'st-no' : '') },
  { g: ' ', l: 'U', k: 'brand', t: 'Марка', w: 226, els: (r) => [r.e], raw: (r) => [r.e.brand], v: (r) => r.e.brand },
];
// Сводная для спецификации: в строке есть код и состав, а блоков, узлов и двигателей нет
const uv0 = (g, n) => (e) => (par(e, g, n) || [])[1] || '';
const SUMS = [
  { g: 'Оборудование', l: 'U', ...cTag, w: 200 }, { g: 'Оборудование', l: 'U', k: 'name', t: 'Наименование', w: 250, els: (r) => [r.e], raw: (r) => [r.e.name], v: (r) => r.e.name, html: (r) => `<button class="lnk" data-a="unit" data-v="${r.e.id}">${esc(r.e.name)}</button>` }, { g: 'Оборудование', l: 'U', k: 'brand', t: 'Марка', w: 250, els: (r) => [r.e], raw: (r) => [r.e.brand], v: (r) => r.e.brand },
  scol('Воздух', 'U', 'air', 'Расход', 'м³/ч', 112, (e) => (e.m && e.m.calc ? e.m.lines.map((l) => l.air) : uv0(SG, 'Расход воздуха')(e))), scol('Воздух', 'U', 'net', 'Напор', 'Па', 90, (e) => (e.m && e.m.calc ? e.m.lines.map((l) => l.net) : uv0(SG, 'Свободный напор')(e))),
  scol('Мощность', 'U', 'cool', 'Холод', 'кВт', 90, uv0(SG, 'Холодопроизводительность')), scol('Мощность', 'U', 'heat', 'Тепло', 'кВт', 90, uv0(SG, 'Теплопроизводительность')),
  scol('Состав', 'F', 'cls', 'Классы фильтров', '', 150, (e) => uv0(SG, 'Класс очистки')(e) || clsOf(e.name)), scol('Состав', 'F', 'n', 'Фильтры', 'шт.', 88, () => 1, count('F')), scol('Состав', 'K', 'n', 'Клапаны', 'шт.', 88, () => 1, count('K')), scol('Состав', 'V', 'n', 'Вентиляторы', 'шт.', 112, () => 1, count('V')), scol('Состав', 'A', 'n', 'Шкафы', 'шт.', 82, () => 1, count('A')),
  { g: 'Файл', l: 'U', k: 'file', t: 'Спецификация', w: 150, els: (r) => [r.e], raw: (r) => [r.e.m ? r.e.m.file : r.e.file || ''], v: (r) => (r.e.m ? r.e.m.file : r.e.file || '') }, { g: 'Файл', l: 'U', k: 'calc', t: 'Расчёт', w: 90, els: (r) => [r.e], raw: (r) => [r.e.m && r.e.m.calc ? 'есть' : 'нет'], v: (r) => (r.e.m && r.e.m.calc ? 'есть' : '') },
];
const isSp = () => UL.some((U) => U.m.sp) || S.eq.some((q) => q.o);
const ALLC = [
  { ...cTag, w: 172, html: (r) => (r.t === 'S' ? `<span class="mut">Блок ${esc(r.e.b.pos)}</span>` : cTag.html(r)) },
  { k: 'name', t: 'Наименование', w: 320, els: (r) => [r.e], raw: (r) => [r.e.name], v: (r) => (r.t === 'U' ? nameOf(r.e) : r.e.name), html: (r) => { const n = esc(r.t === 'U' ? nameOf(r.e) : r.e.name); return `<span class="ind i${r.d}">${r.t === 'U' && !V.unit ? `<button class="tw" data-a="open" data-v="${r.e.id}" aria-expanded="${r.o}" aria-label="${r.o ? 'Свернуть' : 'Развернуть'} ${n}">${r.o ? '−' : '+'}</button>` : ''}${r.t === 'E' ? `<span title="${n}">${n}</span>` : `<b title="${n}">${n}</b>`}</span>`; } },
  { ...cBrand, raw: (r) => (r.t === 'S' ? [] : [mk(r.e)]), v: (r) => (r.t === 'S' ? '' : mk(r.e)) },
  { k: 'main', t: 'Главные характеристики', w: 400, els: (r) => [r.e], raw: () => [], v: (r) => mainOf(r.e) },
  { ...cState, raw: (r) => (r.t === 'S' ? [] : cState.raw(r)), v: (r) => (r.t === 'S' ? '' : cState.v(r)) },
  { k: 'src', t: 'Источник', w: 220, els: (r) => [r.e], raw: (r) => [srcOf(r.e)], v: (r) => srcOf(r.e) },
];
const srcOf = (e) => (e.l === '#' ? '' : e.from || (e.l === 'U' ? e.m.file + (e.m.row ? ', строка ' + e.m.row : '') + (e.m.calc ? '; расчёт: ' + e.m.calc : '') : e.kks && e.unit ? e.unit.m.file + ', строка ' + e.row + (e.cg ? '; расчёт: ' + e.unit.m.calc : '') : e.calc ? 'расчёт: ' + e.unit.m.calc : e.unit ? 'расчёт' : ''));
const mainOf = (e) => (e.l === 'U' ? e.m.lines.map((l) => [l.air ? nf(l.air) + ' м³/ч' : '', l.net ? nf(l.net) + ' Па' : ''].filter(Boolean).join(', ')).filter(Boolean).join(' / ') : e.l === '#' ? [e.b.L ? nf(e.b.L) + ' мм' : '', e.b.mass ? nf(e.b.mass) + ' кг' : '', e.b.dpa ? nf(e.b.dpa) + ' Па' : ''].filter(Boolean).join(', ') : (e.l === 'N' || e.l === 'X') && !e.kks ? [show1(keyVal(e, 0)) && show1(keyVal(e, 0)) + ' кВт', air(e) && air(e) + ' °C'].filter(Boolean).join(', ') : (KD[e.l] || KD[''])[2].slice(0, 3).map((k, i) => { const p = k[0] === 'Приводов' ? null : keyVal(e, i); return p && p[1] ? show1(p) + (p[2] ? ' ' + p[2] : '') : ''; }).filter(Boolean).join(', '));
const kindCols = (l) => [cTag, cOwner, cSect, cBrand, ...(V.cols[l] || (KD[l] || KD[''])[2]).map((c) => pcol(l, ...c)), cState];
const viewKey = () => (V.page === 'kind' ? 'k' + V.kind : V.page), colsOf = () => (V.page === 'sum' ? (isSp() ? SUMS : SUM) : V.page === 'kind' ? kindCols(V.kind) : ALLC);

/* ---------- строки ---------- */
const inF = (n, f) => (f.lo === null || (f.strict ? n > f.lo : n >= f.lo)) && (f.hi === null || (f.strict ? n < f.hi : n <= f.hi));
const passes = (r, cols, F) => cols.every((c) => { const f = F[c.k]; if (!f) return true; const R = c.raw(r); if (f.set) return R.some((v) => f.set.includes(v)); return R.some((v) => { const n = toN(v); return n !== null && inF(n, f); }); });
const GROUPS = {
  sum: [['', 'без групп'], ['type', 'по виду'], ['sys', 'по системе KKS'], ['chain', 'по составу блоков'], ['size', 'по типоразмеру'], ['air', 'по расходу воздуха']],
  kind: [['', 'без групп'], ['brand', 'по марке'], ['own', 'по установке'], ['unitkind', 'по виду установки']],
};
function groupKey(by, r) {
  const e = r.e, o = ownerOf(e);
  if (by === 'brand') return [mk(e), mk(e)]; if (by === 'own') return [nameOf(o), e.unit ? o.m.name : 'я' + o.name];
  if (by === 'type' || by === 'unitkind') { const t = grpOf(o); return [t[1], GO.indexOf(t[0])]; } if (by === 'sys') return [sysOf(o) || 'Без системы', sysOf(o)];
  if (o.l !== 'U') return ['Отдельное оборудование', 1e9];
  if (by === 'chain') { const c = o.m.lines[0].chain.split('-'); return [c.map((x) => CH[x] || x).join(', ').replace(/^./, (x) => x.toUpperCase()) || 'Состав не указан', c.length]; }
  if (by === 'size') { const s = (/^\D+-?\d+-\d+/.exec(o.brand) || [o.brand])[0]; return [s, s]; }
  const a = o.m.lines[0].air || 0; return a < 5000 ? ['До 5 000 м³/ч', 0] : a < 15000 ? ['От 5 000 до 15 000 м³/ч', 1] : a < 40000 ? ['От 15 000 до 40 000 м³/ч', 2] : ['Больше 40 000 м³/ч', 3];
}
function rowsOf() {
  const q = '', vk = viewKey(), F = V.f[vk] || {}, cols = colsOf(), hasF = Object.keys(F).length > 0; let L = [];
  if (V.page === 'all') {
    const only = V.unit && IX.get(V.unit), O = only ? [only] : owners();
    for (const o of O) {
      const head = { t: 'U', e: o, d: 0, o: true }, self = !q || hay(o).includes(q), kidsR = [];
      const okE = (e) => (self || hay(e).includes(q)) && (!hasF || passes({ t: 'E', e }, cols, F));
      if (o.l === 'U') { const byB = new Map(); for (const b of blocksOf(o.m)) { const es = (o.bl.get(b) || []).filter(okE); if (es.length || (!hasF && self)) { kidsR.push({ t: 'S', e: IX.get(o.id + '#' + b.pos), d: 1 }); es.forEach((e) => kidsR.push({ t: 'E', e, d: e.up && es.some((x) => x.id === e.up) ? 3 : 2 })); } byB.set(b, 1); } }
      else partsOf(o).slice(1).filter(okE).forEach((e) => kidsR.push({ t: 'E', e, d: 1 }));
      const me = self && (!hasF || passes(head, cols, F)); if (!me && !kidsR.length) continue;
      head.o = !!only || V.open.has(o.id) || (!!q && !self) || (hasF && kidsR.some((r) => r.t === 'E')); L.push(head); if (head.o) L.push(...kidsR);
    }
    return L;
  }
  if (V.page === 'sum') L = owners().filter((o) => inCat(o)).filter((o) => !q || hay(o).includes(q) || partsOf(o).some((e) => hay(e).includes(q))).map((e) => ({ t: 'U', e }));
  else L = all().filter((e) => e.l === V.kind && inCat(ownerOf(e)) && (!q || hay(e).includes(q) || hay(ownerOf(e)).includes(q))).map((e) => ({ t: 'E', e }));
  if (hasF) L = L.filter((r) => passes(r, cols, F));
  const so = V.s[vk], c = so && cols.find((x) => x.k === so[0]);
  if (c) { const key = (r) => { const v = c.raw(r)[0]; const n = c.num ? toN(v) : null; return n === null ? v || '' : n; }; const M = new Map(L.map((r) => [r, key(r)])); L.sort((a, b) => { const x = M.get(a), y = M.get(b); if (x === '' || y === '') return x === y ? 0 : x === '' ? 1 : -1; return (typeof x === typeof y ? (typeof x === 'number' ? x - y : x.localeCompare(y, 'ru', { numeric: true })) : typeof x === 'number' ? -1 : 1) * so[1]; }); }
  const by = V.by[V.page]; if (!by) return L;
  const G = new Map(); L.forEach((r) => { const [t, o] = groupKey(by, r); if (!G.has(t)) G.set(t, { t, o, L: [] }); G.get(t).L.push(r); });
  return [...G.values()].sort((a, b) => (typeof a.o === 'number' && typeof b.o === 'number' ? a.o - b.o : String(a.o).localeCompare(String(b.o), 'ru', { numeric: true }))).flatMap((g) => { const k = V.page + '|' + g.t; return [{ t: 'G', n: g.t, c: g.L.length, k, ids: g.L.map((r) => r.e.id) }, ...(V.shut.has(k) ? [] : g.L)]; });
}

/* ---------- таблица ---------- */
let T = { cols: [], rows: [] };
const colOn = (c, r) => { const L = c.els(r); return L.length > 0 && L.every((e) => V.sel.has(e.id)); };
function rowHtml(r, i) {
  const y = `style="top:${i * RH}px"`;
  if (r.t === 'G') return `<div class="r g" ${y} data-r="${i}"><div class="gx"><button class="tw" data-a="shut" data-v="${esc(r.k)}" aria-expanded="${!V.shut.has(r.k)}" aria-label="Свернуть или развернуть">${V.shut.has(r.k) ? '+' : '−'}</button><b>${esc(r.n)}</b><span class="mut">${r.c}</span><button class="lnk" data-a="selids" data-v="${esc(r.ids.join(','))}">Выбрать все</button></div></div>`;
  const on = V.sel.has(r.e.id);
  return `<div class="r t${r.t}${on ? ' on' : ''}${V.fresh.has(r.e.id) ? ' fresh' : ''}" ${y} data-r="${i}" role="row">${T.cols.map((c, j) => { const v = c.v(r), s = V.page === 'sum' ? c.els(r).length > 0 && colOn(c, r) : on, cur = V.cur && V.cur[0] === i && V.cur[1] === j, ed = V.ce && V.ce.id === r.e.id && V.ce.k === c.k; return `<div role="gridcell" class="c${c.num ? ' n' : ''}${c.pin ? ' pin' : ''}${s ? ' s' : ''}${cur ? ' cur' : ''}${c.first ? ' gl' : ''}${c.cls ? ' ' + c.cls(r) : ''}" data-c="${j}"${v ? ` title="${esc(v)}"` : ''}>${c.pin ? `<input type="checkbox" data-a="ck" data-v="${esc(r.e.id)}" ${on ? 'checked' : ''} aria-label="Выбрать ${esc(v || r.e.name)}">` : ''}${ed ? `<input id="ce" value="${esc((par(r.e, ...c.p) || [])[1] || '')}" aria-label="${esc(c.t)}">` : c.html ? c.html(r) : esc(v)}</div>`; }).join('')}</div>`;
}
function paintRows() {
  const G = $('#grid'), B = $('#gb'); if (!B || !G.clientHeight) return; const a = Math.max(0, Math.floor(G.scrollTop / RH) - 6), z = Math.min(T.rows.length, a + Math.ceil(G.clientHeight / RH) + 14);
  let h = ''; for (let i = a; i < z; i++) h += rowHtml(T.rows[i], i); B.innerHTML = h; const i = $('#ce'); if (i) i.focus();
}
function table() {
  const long = Object.values(S.tags).reduce((n, t) => Math.max(n, (t.p || '').length), 0); T.cols = colsOf().map((c, i, L) => ({ ...c, w: c.k === 'tag' ? Math.max(c.w, long && long * 7.4 + 50) : c.w, first: i > 0 && c.g !== L[i - 1].g })); T.rows = rowsOf(); const W = T.cols.reduce((a, c) => a + c.w, 0), vk = viewKey(), F = V.f[vk] || {}, so = V.s[vk];
  const gt = T.cols.map((c, i) => (i && !c.num && (c.k === 'brand' || c.k === 'main') ? `minmax(${c.w}px,2fr)` : c.pin ? c.w + 'px' : `minmax(${c.w}px,1fr)`)).join(' ');
  const grp = V.page === 'sum' ? `<div class="r hg">${colsOf().reduce((a, c) => { const l = a[a.length - 1]; if (l && l[0] === c.g) l[1]++; else a.push([c.g, 1, c.l]); return a; }, []).map(([g, n, l], i) => `<div class="${i ? 'gl' : 'pin0'}" style="grid-column:span ${n}">${KD[l] ? `<button class="lnk" data-a="kind" data-v="${l}" title="Открыть все: ${esc(g.toLowerCase())}">${esc(g)}</button>` : `<b>${esc(g)}</b>`}</div>`).join('')}</div>` : '';
  const pt = $('#grid') && V.keep !== false ? [$('#grid').scrollTop, $('#grid').scrollLeft] : [0, 0];
  $('#main').innerHTML = `<div id="grid" tabindex="0" role="grid" aria-rowcount="${T.rows.length}" aria-label="Оборудование" style="--gt:${gt};--w:${W}px"><div class="gh">${grp}<div class="r hh">${T.cols.map((c, j) => { const u = c.u || (c.unit ? c.unit() : ''); return `<button class="h${c.pin ? ' pin' : ''}${c.num ? ' n' : ''}${c.first ? ' gl' : ''}${F[c.k] ? ' flt' : ''}" data-a="col" data-v="${j}" aria-haspopup="dialog" title="Сортировать или отобрать"><span>${esc(c.t)}${u ? `<i>, ${esc(u)}</i>` : ''}</span>${so && so[0] === c.k ? `<em>${so[1] > 0 ? '↑' : '↓'}</em>` : ''}<svg width="9" height="6" viewBox="0 0 9 6" aria-hidden="true"><path d="M1 1l3.500 3.500L8 1" fill="none" stroke="currentColor" stroke-width="1.500"/></svg></button>`; }).join('')}</div></div><div id="gb" style="height:${T.rows.length * RH}px"></div>${T.rows.length ? '' : `<p class="none">Ничего не нашлось. ${btn('clearall', 'Сбросить отбор')}</p>`}</div>`;
  const G = $('#grid'); G.scrollTop = pt[0]; G.scrollLeft = pt[1]; G.addEventListener('scroll', () => { if (!V.ce) paintRows(); }, { passive: true }); paintRows();
}
function show(id) { treeShow(); const n = $('#uv') && [...$('#uv').querySelectorAll('[data-e]')].find((x) => x.dataset.e === id); if (n) { n.scrollIntoView({ block: 'nearest' }); return; } const i = T.rows.findIndex((r) => r.e && r.e.id === id), G = $('#grid'); if (i < 0 || !G) return; const y = i * RH; if (y < G.scrollTop || y > G.scrollTop + G.clientHeight - 110) G.scrollTop = Math.max(0, y - G.clientHeight / 3); paintRows(); }

/* ---------- верх ---------- */
function head() {
  $('#undo').disabled = !undo.length; $('#undo').title = undo.length ? 'Отменить: ' + undo[undo.length - 1][0] : 'Отменять нечего';
}
const fText = (f) => (f.set ? f.set.slice(0, 2).map((x) => x || 'пусто').join(', ') + (f.set.length > 2 ? ' и ещё ' + (f.set.length - 2) : '') : [f.lo !== null ? (f.strict ? 'больше ' : 'от ') + nf(f.lo) : '', f.hi !== null ? (f.strict ? 'меньше ' : 'до ') + nf(f.hi) : ''].filter(Boolean).join(' '));
function bar() {
  const vk = viewKey(), F = V.f[vk] || {}, cols = colsOf(), n = T.rows.filter((r) => r.t !== 'G' && r.t !== 'S').length, miss = [...UL.filter((U) => !tagOf(U.id)), ...all().filter((e) => AUTO(e.l) && !tagOf(e.id))].length, G = V.page === 'kind' && V.km !== 'table' ? null : GROUPS[V.page];
  $('#bar').innerHTML = `<b class="vt">${esc(V.page === 'sum' ? 'Сводная таблица' : many(V.kind))} <i>· ${n}</i></b>${V.page === 'kind' ? `<span class="sg"><button data-a="km" data-v="cards" aria-pressed="${V.km !== 'table'}">По маркам</button><button data-a="km" data-v="table" aria-pressed="${V.km === 'table'}">Таблица</button></span>` : ''}${G ? `<label><select data-c="by" aria-label="Группы">${G.map(([v, t]) => `<option value="${v}" ${V.by[V.page] === v ? 'selected' : ''}>${t}</option>`).join('')}</select></label>` : ''}${V.page === 'kind' && V.km === 'table' ? btn('cols', 'Столбцы') : ''}<span class="chs">${Object.keys(F).map((k) => { const c = cols.find((x) => x.k === k); return c ? `<span class="chip">${esc((c.g ? c.g + ', ' : '') + c.t.toLowerCase())}: <b>${esc(fText(F[k]))}</b><button data-a="nof" data-v="${esc(k)}" aria-label="Убрать отбор">×</button></span>` : ''; }).join('')}</span><span class="sp"></span>${allTags(miss, 'giveall', 'Присвоить теги')}${btn('copy', 'В Excel', '', 'title="Скопировать строки для Excel"')}`;
}

/* ---------- карточка позиции ---------- */
const selE = () => [...V.sel].map((id) => IX.get(id)).filter(Boolean);
function merged(L) { // общие характеристики: одинаковые значения показываем, разные помечаем
  const G = new Map(); L.forEach((e) => groupsOf(e).forEach(([g, ps]) => { if (g === 'Состав') return; if (!G.has(g)) G.set(g, new Map()); const M = G.get(g); ps.forEach((p) => { if (!M.has(p[0])) M.set(p[0], []); M.get(p[0]).push([e, p]); }); })); return G;
}
// Полоса выбранного ложится поверх низа списка, под ней всегда оставлено место
function selBar() {
  const B = $('#sb'), L = selE(), n = L.length; B.hidden = !n || V.card || !['all', 'kind', 'sum'].includes(V.page); if (B.hidden) { B.innerHTML = ''; return; }
  const l = L[0].l, same = L.every((e) => e.l === l), ids = [...V.sel], p = plan(ids).length, t = strip(ids).length, k = new Set(L.map(mk)), m = same && l !== '#' && l !== 'U' ? all().filter((e) => e.l === l && k.has(mk(e)) && !V.sel.has(e.id)).length : 0;
  B.innerHTML = `<b>${n === 1 ? esc((topT(L[0].id) ? topT(L[0].id) + ' ' : '') + (l === 'U' && !L[0].kks ? nameOf(L[0]) : L[0].name)) : `${same ? esc(l === '#' ? 'Блоки' : many(l)) + ': ' : 'Выбрано: '}${n}`}</b><span class="sp"></span>${btn('card', n === 1 ? 'Открыть карточку' : 'Общие характеристики', 'sm')}${m ? btn('same', 'Такие же: ещё ' + m, 'sm') : ''}${same && (FIT[l] || l === '#') ? btn('pickadd', 'Добавить из каталога', 'sm') : ''}${same && l !== '#' && l !== 'U' ? btn('swap', 'Заменить', 'sm') : ''}${t ? btn('untagsel', t === 1 ? 'Снять тег' : 'Снять ' + tq(t), 'sm') : ''}${p ? btn('tagsel', p === 1 ? 'Присвоить тег' : 'Присвоить ' + tq(p), 'p sm') : ''}<button class="x" data-a="desel" aria-label="Снять выбор">×</button>`;
}
const cur0 = (o) => o.m.lines.some((l) => l.mono.some((w) => w.pos !== ''));
// Строка перехода: установка, моноблоки с блоками, под ней состав выбранного блока
function cardNav(L) {
  const one = L.length === 1 ? L[0] : null, o = one && ownerOf(one), m = o && o.m, cur = one && (one.l === '#' ? one : one.unit && IX.get(one.unit.id + '#' + one.bpos)), nb = (id, t, on, c = '', g = '') => `<button class="nb1 ${c}" data-a="pick1" data-v="${esc(id)}" ${on ? 'aria-current="true"' : ''}><span>${esc(t)}</span>${g ? ' · ' + esc(g) : ''}</button>`;
  const O = ordered(), i = V.page === 'all' ? O.indexOf(IX.get(V.unit)) : -1, sp = m && !cur0(o), back = V.page === 'all' ? svg(IC.boxes, 14) + esc(nameOf(IX.get(V.unit))) : '← ' + esc(V.page === 'sum' ? 'Сводная таблица' : many(V.kind));
  const flat1 = sp && one && one.l !== 'U' ? o.els.filter((e) => e.l === one.l) : null, list = !one ? [] : sp ? flat1 || o.els : cur ? cur.els : m ? o.free : partsOf(o);
  return `<div class="cn1"><button class="b sm bk1" data-a="desel">${back}</button><div class="cnr" id="cn1">${sp ? nb(o.id, 'Параметры установки', one.id === o.id, 'br') + [...new Set(o.els.map((e) => e.l))].map((k) => { const X = o.els.filter((e) => e.l === k); return nb(X[0].id, many(k) + ' · ' + X.length, one.l === k); }).join('') : m ? nb(o.id, 'Параметры установки', one.id === o.id, 'br') + m.lines.flatMap((l) => l.mono).map((w) => `<span class="cng"><i>${w.pos ? 'МБ ' + esc(w.pos) : ''}</i>${w.blocks.map((b) => { const id = o.id + '#' + b.pos; return nb(id, (b.pos ? b.pos + ' · ' : '') + b.name, cur && cur.id === id); }).join('')}</span>`).join('') : ''}</div>${i >= 0 ? `<span class="nx">${btn('step', '←', 'sq sm', `data-v="-1" title="Предыдущая установка" aria-label="Предыдущая установка" ${i <= 0 ? 'disabled' : ''}`)}${btn('step', '→', 'sq sm', `data-v="1" title="Следующая установка" aria-label="Следующая установка" ${i >= O.length - 1 ? 'disabled' : ''}`)}</span>` : ''}</div>
  <div class="cn2"><div class="cnr" id="cn2">${!one ? (() => { const K = {}; L.forEach((e) => { K[e.l] = (K[e.l] || 0) + 1; }); const ks = Object.keys(K); return ks.length > 1 ? '<i>Оставить только:</i>' + ks.map((k) => `<button class="nb1" data-a="only" data-v="${k}">${esc(k === '#' ? 'Блоки' : many(k))} · ${K[k]}</button>`).join('') : `<i>${plural(new Set(L.map(ownerOf)).size, 'установка', 'установки', 'установок')}</i>`; })() : `<i>${sp ? (flat1 ? esc(many(one.l)) : 'Состав') : cur ? 'Состав ' + esc(cur.b.pos) : m ? 'На установку целиком' : 'Состав'}:</i>${list.length ? list.map((e) => nb(e.id, e.name, e.id === one.id, '', tagOf(e.id) ? (!S.nc && projT(e.id) && topT(e.id)) || inTag(e) : '')).join('') : '<i>ничего нет</i>'}`}</div></div>`;
}
const cols2 = (C) => { const A2 = [[], []], n = [0, 0]; C.forEach(([w, h]) => { const i = n[1] < n[0] ? 1 : 0; A2[i].push(h); n[i] += w + 2; }); return A2.map((x) => `<div>${x.join('')}</div>`).join(''); };
function pfilter() { const q = V.ps.trim().toLowerCase().replace(/ё/g, 'е'), B = $('#cb'); if (!B) return; B.classList.toggle('fq', !!q); B.querySelectorAll('.gc').forEach((s) => { let n = 0; const all1 = s.querySelector('h3').textContent.toLowerCase().includes(q); s.querySelectorAll('dl>div').forEach((d) => { const k = !q || all1 || d.textContent.toLowerCase().replace(/ё/g, 'е').includes(q); d.hidden = !k; if (k) n++; }); s.hidden = !n; }); $('#pn0').hidden = !q || [...B.querySelectorAll('.gc')].some((s) => !s.hidden); }
let panT;
function panel() {
  const P = $('#panel'), L = selE(); clearTimeout(panT); if (!L.length) V.card = false; selBar(); const open = V.card && !['load', 'pick'].includes(V.page); $('#main').inert = $('#bar').inert = open; if (!open) { P.hidden = true; P.innerHTML = ''; return; }
  const B0 = $('#cb'), y = B0 ? B0.scrollTop : 0, sl = ['#cn1', '#cn2'].map((s) => ($(s) ? $(s).scrollLeft : 0)), one = L.length === 1 ? L[0] : null, l = L[0].l, same = L.every((e) => e.l === l), ids = [...V.sel], p = plan(ids).length, t = strip(ids).length, was = one && V.prev && IX.get(V.prev) && one.unit && IX.get(V.prev).l === one.l && V.prev !== one.id ? IX.get(V.prev) : null, item = same && l !== '#' && l !== 'U';
  const k0 = new Set(L.map(mk)), more1 = item ? all().filter((e) => e.l === l && k0.has(mk(e)) && !V.sel.has(e.id)).length : 0, up = one && one.up && IX.get(one.up);
  let h = `<div class="cnav">${cardNav(L)}</div><div id="cb"><header class="ch"><div class="cht"><div class="chm"><span class="ty">${esc(one ? (l === 'U' ? 'Установка' : l === '#' ? 'Блок' : ONE[l] || 'Тип не определён') : same ? (l === '#' ? 'Блоки' : many(l)) : 'Разные виды')}</span>${one && one.unit ? `<span class="m">${esc(nameOf(one.unit))}${one.bpos ? ' · блок ' + esc(one.bpos) : ''}</span>` : one && one.l === 'U' && one.m ? `<span class="m">${esc(one.m.file)}</span>` : ''}${up ? `<span>стоит на: ${lk(up)}</span>` : ''}</div>
  <h2>${one ? esc(one.l === 'U' ? one.m.name : one.name) : same ? `${esc(l === '#' ? 'Блоки' : many(l))}: ${L.length}` : 'Выбрано ' + pq(L.length)}</h2>${one && one.brand && one.brand !== one.name ? `<p>${esc(mk(one))}</p>` : ''}</div>
  <div class="acts">${item ? btn('swap', 'Заменить из каталога', 'sm') : ''}${item && L.some((e) => !e.cat) && L.some(bare) ? btn('pickdata', 'Характеристики из каталога', 'sm') : ''}${more1 ? btn('same', `Такие же: ещё ${more1}`, 'sm') : ''}${one && (CAN(l) || l === 'U') ? tagOf(one.id) ? toTags(one.id).replace('class="b ', 'class="b sm ').replace('class="b"', 'class="b sm"') : btn('totags', 'Открыть в «Тегах»', 'sm', 'disabled') : ''}${one && l !== '#' ? `<button class="ib del" data-a="${l === 'U' ? 'delunit' : 'del'}" data-v="${esc(one.id)}" title="${l === 'U' ? 'Убрать установку' : one.solo ? 'Убрать из проекта' : 'Убрать из установки'}" aria-label="Убрать">${svg(IC.trash, 15)}</button>` : ''}</div></header>
  <div class="tagl">${!one ? `<span>С тегом ${L.filter((e) => tagOf(e.id)).length} из ${L.filter((e) => CANE(e)).length}</span>` : S.tags[one.id] ? `<span class="pill">${projT(one.id) ? tag2(one.id) : `<b class="m">${esc(full(one.id))}</b>`}<i>${stOf(one.id)}</i></span>` : CANE(one) || l === 'U' ? `<span class="pill no">${one.kks && S.nc ? `<b class="m">${esc(one.kks)}</b><i>тега нет</i>` : one.kks ? `<span class="t2"><b class="m">${esc(one.kks)}</b><small>тега нет</small></span>` : 'Тега нет'}</span>` : ''}${p ? `<button class="dash" data-a="tagsel">+ ${p === 1 && one && !tagOf(one.id) ? 'тег' : `присвоить ${tq(p)}`}</button>` : ''}${t ? `<button class="dash off" data-a="untagsel">${t === 1 ? 'снять тег' : `снять ${tq(t)}`}</button>` : ''}${same && (FIT[l] || l === '#') ? `<button class="dash" data-a="pickadd">+ позиция внутрь</button>` : ''}</div>`;
  if (one && !one.l && (one.added || one.solo)) h += `<label class="fld">Тип не определился<select class="inp" data-c="ltype" data-v="${esc(one.id)}"><option value="">Указать тип</option>${Object.keys(ONE).filter((k) => k && k !== 'Mk' && CAN(k)).map((k) => `<option value="${k}">${esc(ONE[k])}</option>`).join('')}</select></label>`;
  if (one && one.cat && !catFor(one)) h += `<p class="inf">Марка сменилась: была ${esc(one.cat.for)}, стала ${esc(one.brand)}. Характеристики по каталогу взяты для прежней. ${btn('recheck', 'Перепроверить', 'sm', `data-v="${esc(one.id)}"`)}</p>`;
  else if (one && one.cat) { const cl = clash(one, one.cat.g), nw = catNew(one); if (cl.length) h += `<p class="inf">Не сходится ${esc(cl.join('; '))}.</p>`; if (nw) h += `<p class="inf">В каталоге эти данные изменились. ${btn('takenew', 'Взять новые', 'sm', `data-v="${esc(one.id)}"`)}</p>`; }
  if (one && (one.force || (one.cat && one.cat.force))) h += '<p class="inf">Присвоено принудительно, правило подбора не проверялось.</p>';
  if (one && one.dis && !S.ok[one.id]) h += `<p class="inf">Сверьте: по коду это ${esc(nameOf(one.unit))}, а в тексте строки ${esc(one.row)} указана ${esc(one.dis)}. ${btn('chkok', 'Верно по коду', 'sm', `data-v="${esc(one.id)}"`)}</p>`;
  if (one && one.part) h += '<p class="inf">Марка неполная: выбрана только серия.</p>';
  if (same) {
    if (!one && l !== '#') { const st = numStat(L); if (st) h += `<dl class="stat">${st.map(([a, b]) => `<div><dt>${esc(a)}</dt><dd>${esc(b)}</dd></div>`).join('')}</dl>`; }
    const M0 = [...merged(L)], n = M0.reduce((a, [, M]) => a + M.size, 0), shut = M0.every(([g]) => V.gshut.has(g));
    h += `<div class="cs"><h3>Характеристики <i>· ${n}</i></h3><input id="ps0" class="inp" type="search" placeholder="Найти характеристику" aria-label="Найти характеристику" autocomplete="off" value="${esc(V.ps)}">${M0.length > 1 ? btn('grpall', shut ? 'Раскрыть группы' : 'Свернуть группы', 'q sm') : ''}${one && l !== '#' ? btn('addpar', '+ характеристика', 'q sm', `data-v="${esc(one.id)}"`) : ''}</div><div class="gcs">`;
    h += cols2(M0.map(([g, M]) => [V.gshut.has(g) ? 1 : M.size, `<section class="gc${V.gshut.has(g) ? ' shut' : ''}"><h3><button data-a="grp" data-v="${esc(g)}" aria-expanded="${!V.gshut.has(g)}"><svg width="8" height="8" viewBox="0 0 8 8" aria-hidden="true"><path d="M1 2.500l3 3 3-3" fill="none" stroke="currentColor" stroke-width="1.500"/></svg>${esc(g)}<i>${M.size}</i></button>${one && one.cat && g === CG ? `<small>${esc(one.cat.b)}, ${one.cat.base === 'project' ? 'база проекта' : 'общая база'}</small>` : ''}</h3><dl${g === CG ? ' class="sky"' : ''}>${[...M].map(([k, X]) => { const vs = [...new Set(X.map((x) => x[1][1]))], part = X.length < L.length, key = g + '|' + k, p0 = X[0][1], ed = X.some((x) => x[1][3] !== undefined), dif = vs.length > 1 || part; const txt = `${dif ? `разные: ${esc(range(vs))}` : esc(show1(p0) || 'пусто')}${p0[2] ? ' ' + esc(p0[2]) : ''}`, w = was ? par(was, g, k) : null, pv = w && w[1] !== p0[1]; return `<div class="${ed ? 'edt' : ''}${dif ? ' dif' : ''}"><dt>${esc(k)}</dt><dd>${V.edit === key ? `<span class="val">${txt}</span><input id="ed" class="inp" value="${esc(dif ? '' : p0[1])}" ${dif ? 'placeholder="одно значение для всех"' : ''} data-k="${esc(key)}" aria-label="${esc(k)}">` : `<button class="val" data-a="edit" data-v="${esc(key)}" title="${esc(dif ? vs.slice(0, 12).join('; ') + (part ? '; у части позиций нет' : '') : 'Изменить')}">${txt}</button>${ed ? `<button class="lnk" data-a="unedit" data-v="${esc(key)}" title="${one ? 'В файле: ' + esc(p0[3] || 'пусто') : 'Изменено вручную'}">вернуть</button>` : pv ? `<small title="${esc(nameOf(was.unit) + ': ' + show1(w) + (w[2] ? ' ' + w[2] : ''))}">${esc((topT(was.unit.id) || 'было') + ': ' + show1(w))}</small>` : ''}`}</dd></div>`; }).join('')}</dl></section>`])) + `</div><p id="pn0" class="none" hidden>Такой характеристики нет</p>`;
    const ch = one && l !== 'U' && l !== '#' ? kids(one.id) : one && l === '#' ? one.els : []; if (ch.length) h += `<div class="cs"><h3>Состав <i>· ${ch.length}</i></h3></div><div class="cst">${ch.map((e) => `<button data-a="pick1" data-v="${esc(e.id)}"><span>${esc(e.name)}<small>${esc(e.brand && e.brand !== e.name ? mk(e) : '')}</small></span>${shortT(e.id) ? tag2(e.id) : ''}</button>`).join('')}</div>`;
    if (one && l !== '#' && srcOf(one)) h += `<p class="src">Источник: ${esc(srcOf(one))}${one.maker ? '. Производитель: ' + esc(one.maker) : ''}</p>`;
  }
  P.hidden = false; P.innerHTML = h + '</div>'; const key = [...V.sel].join(); $('#cb').scrollTop = V.pk === key ? y : 0; V.pk = key; if (V.ps) pfilter();
  ['#cn1', '#cn2'].forEach((s, i) => { const N = $(s), c = N && N.querySelector('[aria-current]'); if (!N) return; N.scrollLeft = sl[i]; if (c) { const a = c.offsetLeft - N.offsetLeft; if (a < N.scrollLeft || a + c.offsetWidth > N.scrollLeft + N.clientWidth) N.scrollLeft = Math.max(0, a - 60); } });
}
const lk = (e) => `<button class="lnk" data-a="pick1" data-v="${esc(e.id)}">${esc(topT(e.id) || e.name)}</button>`;
const toTags = (id) => (tagOf(id) ? btn('totags', 'Открыть в «Тегах»', '', `data-v="${esc(id)}"`) : '');
const isN = (v) => /^\s*-?\d[\d\s]*([.,]\d+)?\s*$/.test(v);
const range = (vs) => { const n = vs.map(toN); return vs.length > 1 && vs.every(isN) ? nf(Math.min(...n)) + '–' + nf(Math.max(...n)) : vs.length + ' ' + (vs.length === 1 ? 'значение' : vs.length < 5 ? 'значения' : 'значений'); };
function numStat(L) {
  const l = L[0].l, out = []; if (l === 'U') { const a = L.reduce((s, U) => s + (U.m.lines[0].air || 0), 0), w = L.reduce((s, U) => s + U.m.lines.reduce((x, y) => x + (y.mass || 0), 0), 0); return [a && ['Расход воздуха, приток, всего', nf(R1(a)) + ' м³/ч'], w && ['Масса, всего', nf(R1(w)) + ' кг']].filter(Boolean); }
  (KD[l] || KD[''])[2].forEach((k, i) => { const v = L.map((e) => keyVal(e, i)).filter(Boolean), n = v.map((p) => toN(p[1])).filter((x) => x !== null); if (n.length === L.length && /^(кВт|м³\/ч|А)$/.test(v[0][2])) out.push([k[0] + ', всего', nf(R1(n.reduce((a, b) => a + b, 0))) + ' ' + v[0][2]]); }); return out.length ? out : null;
}

/* ---------- загрузка ---------- */
const vEmpty = () => `<section class="empty"><h1>Загрузите спецификации или расчёты</h1><p>Перетащите сюда спецификации Excel или файлы XML из ВЕРОСЫ. Состав, характеристики и теги появятся сами.</p><div>${btn('pick', 'Выбрать файлы', 'p')}${btn('pickgo', 'Каталог')}</div></section>`;
// Расчёт на установку из спецификации: пары можно поправить до принятия, оба значения остаются
function layRow(f, i) {
  const C = topC(f.m), M = new Map(C.map((c) => [c.k, c])), used = new Set(Object.values(f.pair)), more = blocksOf(f.m).flatMap((b) => b.els).filter((e) => e.up || !used.has(e.k)), cnt = {}; more.forEach((e) => { cnt[e.l] = (cnt[e.l] || 0) + 1; });
  const rows = f.o.els.map((s) => { const c = M.get(f.pair[s.t]), O = C.filter((x) => x.l === s.l), X = c ? cmpEl(s, c) : [], pw = f.was && f.was.pair[s.t], old = pw && topC(f.was.m).find((x) => x.k === pw); return `<tr><td><b class="m">${esc(s.t)}</b> ${esc(s.name)}</td><td>${O.length ? `<select class="inp" data-c="cp" data-v="${i}|${esc(s.t)}" aria-label="Пара для ${esc(s.t)}"><option value="">нет в расчёте</option>${O.map((x) => `<option value="${esc(x.k)}" ${c && x.k === c.k ? 'selected' : ''}>${esc(x.pos + ' · ' + (x.brand || x.name))}</option>`).join('')}</select>` : '<span class="mut">нет в расчёте, останется из спецификации</span>'}${old && c && old.brand !== c.brand ? `<div class="was">в прошлом расчёте ${esc(old.brand)}</div>` : ''}</td><td>${X.map((x) => `<div>${esc(x[0] + ': ' + x[1])}</div>`).join('')}</td><td>${X.map((x) => `<div>${esc(x[2])}</div>`).join('')}</td></tr>`; }).join('');
  return `<tr class="s-lay"><td><input type="checkbox" data-a="lf" data-v="${i}" ${f.on ? 'checked' : ''} aria-label="Взять ${esc(f.m.name)}"></td><td><b class="m">${esc(f.m.name)}</b></td><td><span class="ls chg">ложится на спецификацию</span></td><td>${esc(f.m.brand)}</td><td class="n">${blocksOf(f.m).length}</td><td class="n">${f.n}</td><td class="mut">${esc(f.file)}</td></tr><tr class="dr"><td></td><td colspan="6"><table class="df"><thead><tr><th>Позиция спецификации</th><th>Чем стала в расчёте</th><th>Было, из спецификации</th><th>Станет, из расчёта</th></tr></thead><tbody>${rows}</tbody></table><p class="ln2">Коды и теги не меняются, характеристики берутся из расчёта. ${more.length ? 'Из расчёта добавятся: ' + esc(Object.keys(cnt).map((k) => many(k).toLowerCase() + ' ' + cnt[k]).join(', ')) + '.' : ''}</p></td></tr>`;
}
function vLoad() {
  const L = V.load, F = L.files, sp = F.filter((f) => f.st === 'spec' && f.on && f.nw.length), sn = sp.reduce((a, f) => a + f.nw.length, 0), ly = F.filter((f) => f.st === 'lay' && f.on), nw = F.filter((f) => f.st === 'new' && f.on), ch = F.filter((f) => f.st === 'chg' && f.on), go1 = nw.length + ch.length + sn + ly.length, tg = sp.reduce((a, f) => a + f.nw.reduce((q, o) => q + 1 + o.els.length, 0), 0) + ly.reduce((a, f) => a + blocksOf(layM(f.o, { m: f.m, pair: f.pair })).flatMap((b) => b.els).filter((e) => e.calc && AUTO(e.l) && !tagOf(f.U + '/' + e.k)).length, 0) + nw.reduce((a, f) => a + 1 + blocksOf(f.m).reduce((q, b) => q + b.els.filter((e) => AUTO(e.l)).length, 0), 0);
  const ST = { new: ['новая', 'ok'], same: ['без изменений', ''], chg: ['изменилась', 'chg'], err: ['не прочитан', 'bad'], spec: ['спецификация', 'ok'], lay: ['ложится на спецификацию', 'chg'] }, c = (k) => F.filter((f) => f.st === k).length;
  return `<div class="load"><div class="lh"><h1>${F.length ? 'Файлов: ' + F.length : 'Загрузка файлов'}</h1>${F.length ? `<span>${[['new', 'новых'], ['chg', 'изменились'], ['same', 'без изменений'], ['err', 'с ошибкой']].filter((x) => c(x[0])).map((x) => `${x[1]} <b>${c(x[0])}</b>`).join(', ')}</span>` : ''}<span class="sp"></span>${btn('pick', F.length ? 'Добавить файлы' : 'Выбрать файлы', F.length ? '' : 'p')}</div>
  ${F.length ? `<table class="lt"><thead><tr><th></th><th>Файл или установка</th><th>Состояние</th><th>Марка</th><th class="n">Блоков</th><th class="n">Элементов</th><th>Файл</th></tr></thead><tbody>${F.map((f, i) => f.st === 'spec' ? `<tr class="s-spec"><td><input type="checkbox" data-a="lf" data-v="${i}" ${f.on && f.nw.length ? 'checked' : ''} ${f.nw.length ? '' : 'disabled'} aria-label="Взять ${esc(f.file)}"></td><td><b>${esc(f.file)}</b></td><td><span class="ls ${f.nw.length ? 'ok' : ''}">${f.nw.length ? 'новых: ' + nf(f.nw.length) : 'нового нет'}</span></td><td>${esc([[f.nw.filter((o) => o.els.length).length, 'с составом'], [f.nw.filter((o) => !o.els.length).length, 'отдельных изделий'], [f.same, 'без изменений']].filter((x) => x[0]).map((x) => x[1] + ' ' + nf(x[0])).join(', '))}</td><td class="n"></td><td class="n">${nf(f.n)}</td><td class="mut">Excel</td></tr>` : f.st === 'lay' ? layRow(f, i) : `<tr class="s-${f.st}"><td>${f.st === 'new' || f.st === 'chg' ? `<input type="checkbox" data-a="lf" data-v="${i}" ${f.on ? 'checked' : ''} aria-label="Взять ${esc(f.m.name)}">` : ''}</td><td><b class="m">${esc(f.m ? f.m.name : '')}</b></td><td><span class="ls ${ST[f.st][1]}">${ST[f.st][0]}${f.st === 'chg' ? ': ' + f.rows.length : ''}</span></td>${f.m ? `<td>${esc(f.m.brand)}</td><td class="n">${blocksOf(f.m).length}</td><td class="n">${f.n}${f.m.unknown.length ? `<div class="st-no">не узнано: ${esc(f.m.unknown.join(', '))}</div>` : ''}</td>` : `<td colspan="3">${esc(f.err)}</td>`}<td class="mut">${esc(f.file)}</td></tr>${f.st === 'chg' ? `<tr class="dr"><td></td><td colspan="6"><table class="df"><thead><tr><th></th><th>Позиция</th><th>Что изменилось</th><th>Было</th><th>Стало</th></tr></thead><tbody>${f.rows.map((r, j) => { const X = r.t === 'chg' ? (r.o.cat && r.ch.some((q) => q[0] === 'Марка') ? r.ch.concat([['Характеристики из каталога', 'взяты для ' + r.o.cat.for, 'перепроверить']]) : r.ch) : r.t === 'add' ? [[r.dup ? 'Уже добавлена вами из каталога' : 'Новая позиция', r.dup ? r.dupB : '', r.dup ? r.now + ', тег останется прежним' : r.now]] : [[f.spec ? 'Исчезла из спецификации' : 'Исчезла из расчёта', r.was, ''], ...r.kids.map((k) => ['Уйдёт вместе с ней, добавлена из каталога', [topT(k.id), k.brand].filter(Boolean).join(' '), ''])]; return X.map((q, n) => `<tr>${n ? '' : `<td rowspan="${X.length}"><input type="checkbox" data-a="lr" data-v="${i}.${j}" ${r.on ? 'checked' : ''} aria-label="Принять"></td><td rowspan="${X.length}"><b class="m">${esc(r.o ? topT(r.o.id) || 'без тега' : r.dup ? topT(r.dup) || 'без тега' : 'новый тег')}</b> ${esc(r.name)}</td>`}<td>${esc(q[0])}</td><td class="was">${esc(q[1])}</td><td><b>${esc(q[2])}</b></td></tr>`).join(''); }).join('')}</tbody></table></td></tr>` : ''}`).join('')}</tbody></table>` : '<div class="dz">Перетащите сюда спецификации Excel или расчёты XML</div>'}
  </div><div class="foot">${F.some((f) => /new|lay/.test(f.st) || (f.st === 'spec' && f.nw.length)) ? `<label><input type="checkbox" data-c="auto" ${L.auto ? 'checked' : ''} ${nw.length || sn || ly.length ? '' : 'disabled'}> Сразу поставить черновики тегов: ${nf(tg)}</label>` : ''}<span class="sp"></span>${btn('cancelload', 'Отмена')}${F.length ? btn('accept', !go1 ? 'Ничего не отмечено' : [sn ? 'Добавить из спецификаций ' + nf(sn) : '', ly.length ? 'Положить расчёт' : '', nw.length ? 'Добавить ' + plural(nw.length, 'установку', 'установки', 'установок') : '', ch.length ? 'Принять отмеченное' : ''].filter(Boolean).join(' и ').replace(' и Принять', ' и принять'), 'p', go1 ? '' : 'disabled') : ''}</div>`;
}

/* ---------- строки, которые должен сверить человек ---------- */
function chks() {
  if (CHK) return CHK; CHK = []; const bad = (e) => (e.sg || e.g || []).flatMap(([, ps]) => ps).filter((p) => (/напор/i.test(p[0]) && p[2] === 'МПа' && toN(p[1]) > 5) || (/^Расход/.test(p[0]) && p[2] === 'м³/с' && toN(p[1]) > 200)).map((p) => p[0].toLowerCase() + ' ' + nf(p[1]) + ' ' + p[2]);
  for (const e of IX.values()) { if (!e.kks || S.ok[e.id]) continue; if (e.dis) CHK.push({ k: 'd', e }); const b = bad(e); if (b.length) CHK.push({ k: 'u', e, s: b.join(', ') }); }
  return CHK;
}
/* ---------- окна ---------- */
function modal() {
  const box = $('#modal'), M = V.modal; if (!M) { if (box.open) box.close(); return; }
  let h = ''; const list = (L) => `<div class="tl">${L.map(([a, b, c]) => `<div><span>${esc(a)}<small>${esc(b)}</small></span><b class="m">${esc(c)}</b></div>`).join('')}</div>`;
  if (M.t === 'tag') { const was = JSON.stringify(S.tags), L = give(M.list).map((e) => [e.name, e.brand, full(e.id)]); S.tags = JSON.parse(was); h = `<h2>Присвоить ${tq(L.length)}</h2><p>Встанут черновиками.</p>${list(L.slice(0, 300))}${L.length > 300 ? `<p>и ещё ${L.length - 300}</p>` : ''}<footer>${btn('close', 'Отмена')}${btn('dotag', 'Присвоить', 'p')}</footer>`; }
  if (M.t === 'untag') h = `<h2>Снять ${tq(M.list.length)}?</h2><p>Оборудование останется.</p>${list(M.list.slice(0, 300).map((id) => [IX.get(id).name, IX.get(id).brand, fullT(id)]))}<footer>${btn('close', 'Отмена')}${btn('dountag', 'Снять теги', 'p')}</footer>`;
  if (M.t === 'par') h = `<h2>Новая характеристика</h2><label class="fld">Название<input id="pn" class="inp" placeholder="Мощность"></label><label class="fld">Значение с единицей<input id="pv" class="inp" placeholder="7,5 кВт"></label><footer>${btn('close', 'Отмена')}${btn('dopar', 'Добавить', 'p')}</footer>`;
  if (M.t === 'set') h = `<h2>Настройки</h2><label class="set"><input id="fc" type="checkbox" data-c="force" ${FORCE ? 'checked' : ''}><span><b>Присваивать данные и позиции из каталога принудительно</b>Правило «подходит или нет» не проверяется, вместе можно выбрать разные виды. Такие позиции получают пометку.</span></label><footer>${btn('close', 'Готово', 'p')}</footer>`;
  if (M.t === 'reset') h = `<h2>Очистить проект?</h2><p>Установки, теги и ручные правки исчезнут. Это можно отменить.</p><footer>${btn('close', 'Отмена')}${btn('doreset', 'Очистить', 'p')}</footer>`;
  if (M.t === 'chk') { const L = chks(), T1 = L.filter((x) => x.k === 'd'), U1 = L.filter((x) => x.k === 'u'); h = `<h2>Сверить строки спецификации</h2>${T1.length ? `<p>Код и текст строки называют разные установки: ${T1.length}. Сейчас позиция стоит там, где говорит код.</p><table class="ck"><thead><tr><th>Код</th><th>Стоит в</th><th>В тексте</th><th>Строка</th><th></th></tr></thead><tbody>${T1.map(({ e }) => `<tr><td><button class="lnk m" data-a="chkgo" data-v="${esc(e.id)}">${esc(e.kks)}</button><small>${esc(e.name)}</small></td><td class="m">${esc(nameOf(e.unit))}</td><td class="m">${esc(e.dis)}</td><td>${esc(e.unit.m.file.replace('Спецификация ', '') + ', ' + e.row)}</td><td>${btn('chkok', 'Верно', 'sm', `data-v="${esc(e.id)}"`)}</td></tr>`).join('')}</tbody></table>` : ''}${U1.length ? `<p>Единица измерения похожа на ошибку: ${U1.length}. Значения не исправлены.</p><table class="ck"><tbody>${U1.map(({ e, s }) => `<tr><td><button class="lnk m" data-a="chkgo" data-v="${esc(e.id)}">${esc(e.kks)}</button><small>${esc(e.name)}</small></td><td colspan="3">${esc(s)}</td><td>${btn('chkok', 'Верно', 'sm', `data-v="${esc(e.id)}"`)}</td></tr>`).join('')}</tbody></table>` : ''}${L.length ? '' : '<p>Всё сверено.</p>'}<footer>${T1.length ? btn('chkall', 'Все верны по коду') : ''}${btn('close', 'Закрыть', 'p')}</footer>`; }
  const f = ROOT.activeElement && box.contains(ROOT.activeElement) ? ROOT.activeElement.id : ''; box.innerHTML = h; if (!box.open) { $('#toast').hidden = true; box.show(); $('#veil').hidden = false; } box.scrollTop = 0;
  if (f && byId(f)) { const i = byId(f); i.focus(); if (i.setSelectionRange && i.type !== 'checkbox') i.setSelectionRange(i.value.length, i.value.length); } else if ($('#pn')) $('#pn').focus();
}
// меню столбца: порядок, границы или значения
function pop(html, at) { const P = $('#pop'); P.innerHTML = html; P.hidden = false; const z = rect0(), r = at.getBoundingClientRect(), W = ENV.host.offsetWidth, H = ENV.host.offsetHeight, y = (r.bottom - z.t) / z.k + 4; P.style.left = Math.max(8, Math.min((r.left - z.l) / z.k, W - P.offsetWidth - 8)) + 'px'; P.style.maxHeight = ''; P.style.top = (at.nodeType ? y : Math.max(8, Math.min(y, H - P.offsetHeight - 8))) + 'px'; if (at.nodeType) P.style.maxHeight = Math.max(160, H - y - 12) + 'px'; const i = P.querySelector('input'); if (i && matchMedia('(pointer:fine)').matches) i.focus(); }
const unpop = () => { $('#pop').hidden = true; $('#pop').innerHTML = ''; V.pc = null; };
function colMenu(j, at) {
  const c = T.cols[j], vk = viewKey(), f = (V.f[vk] || {})[c.k] || {}, keep = V.f[vk]; V.f[vk] = { ...keep }; delete V.f[vk][c.k]; const s0 = V.shut; V.shut = new Set(); const R = rowsOf().filter((r) => r.e && r.t !== 'S'); V.shut = s0; V.f[vk] = keep;
  const cn = new Map(); (V.page === 'all' && !V.unit ? all().map((e) => ({ t: 'E', e })) : R).forEach((r) => new Set(c.raw(r)).forEach((v) => cn.set(v, (cn.get(v) || 0) + 1))); const vs = [...cn.keys()], nums = vs.map(toN).filter((x) => x !== null), num = c.num && vs.length > 1 && vs.every(isN); V.pc = { j, k: c.k, num };
  const so = V.page === 'all' ? '' : `<div class="so"><button data-a="sort" data-v="1">По возрастанию</button><button data-a="sort" data-v="-1">По убыванию</button></div>`;
  pop(`${so}${num ? `<div class="rg"><label>От<input id="lo" class="inp" inputmode="decimal" value="${f.lo !== undefined && f.lo !== null ? esc(nf(f.lo)) : ''}" placeholder="${nf(Math.min(...nums))}"></label><label>До<input id="hi" class="inp" inputmode="decimal" value="${f.hi !== undefined && f.hi !== null ? esc(nf(f.hi)) : ''}" placeholder="${nf(Math.max(...nums))}"></label></div>` : vs.length ? `<input id="vq" class="inp" placeholder="Найти значение" aria-label="Найти значение"><div class="vs">${vs.sort((a, b) => String(a).localeCompare(String(b), 'ru', { numeric: true })).slice(0, 400).map((v) => `<label><input type="checkbox" value="${esc(v)}" ${f.set && f.set.includes(v) ? 'checked' : ''}><span>${esc(v || 'пусто')}</span><i>${cn.get(v)}</i></label>`).join('')}</div>` : ''}${vs.length ? `<footer>${btn('nof', 'Сбросить', 'sm', `data-v="${esc(c.k)}"`)}${btn('dof', 'Показать', 'p sm')}</footer>` : ''}`, at);
}
function applyF() {
  const { k, num } = V.pc, vk = viewKey(), F = { ...(V.f[vk] || {}) }; if (num) { const lo = toN($('#lo').value), hi = toN($('#hi').value); if (lo === null && hi === null) delete F[k]; else F[k] = { lo, hi }; } else { const set = [...$('#pop').querySelectorAll('.vs input:checked')].map((i) => i.value); if (set.length) F[k] = { set }; else delete F[k]; } V.f[vk] = F; unpop(); render(true);
}
function colPick(at) {
  const l = V.kind, have = new Set((V.cols[l] || (KD[l] || KD[''])[2]).map((c) => c[1] + '|' + c[2])), G = new Map(); all().filter((e) => e.l === l).forEach((e) => groupsOf(e).forEach(([g, ps]) => { if (!G.has(g)) G.set(g, new Set()); ps.forEach((p) => G.get(g).add(p[0])); }));
  pop(`<input id="vq" class="inp" placeholder="Найти характеристику" aria-label="Найти характеристику"><div class="vs">${[...G].map(([g, P]) => `<h3>${esc(g)}</h3>${[...P].map((p) => `<label><input type="checkbox" data-c="colon" value="${esc(g + '|' + p)}" ${have.has(g + '|' + p) ? 'checked' : ''}><span>${esc(p)}</span></label>`).join('')}`).join('')}</div>`, at);
}

/* ---------- отрисовка ---------- */
function render(top) {
  if (V.page === 'all' && !IX.has(V.unit)) { V.unit = (owners()[0] || {}).id || ''; if (!V.unit) V.page = 'sum'; }
  head(); const f = ROOT.activeElement, fid = f && f.id && $('#main').contains(f) ? f.id : '', empty = !UL.length && !S.eq.length; V.keep = !top; 
  FRAME.classList.toggle('pick', V.page === 'pick'); FRAME.classList.toggle('tbl', V.page === 'sum' || (V.page === 'kind' && V.km === 'table')); $('#bar').hidden = ['load', 'all', 'pick'].includes(V.page) || empty; tree(); if (V.page === 'pick' && !empty) { pickView(top); panel(); modal(); return; }
  if (V.page === 'load' && V.load) { const m = $('#main .load'), y = m ? m.scrollTop : 0; $('#main').innerHTML = vLoad(); if (!top && $('#main .load')) $('#main .load').scrollTop = y; } else if (empty) { V.page = V.page === 'load' ? 'sum' : V.page; $('#main').innerHTML = vEmpty(); } else if (V.page === 'all') { unitView(IX.get(V.unit)); } else if (V.page === 'kind' && V.km !== 'table') { kindView(); bar(); } else { table(); bar(); }
  panel(); modal(); if (V.edit && $('#ed')) { $('#ed').focus(); $('#ed').select(); } else if (fid && byId(fid) && fid !== 'ce') byId(fid).focus({ preventScroll: true });
}
const selChanged = () => { paintRows(); paintUnit(); paintTree(); panel(); };
const setEdit = (k, v) => { const i = k.indexOf('|'), id = k.slice(0, i), key = k.slice(i + 1), e = S.edits[id] = { ...(S.edits[id] || {}) }; if (v === null) delete e[key]; else e[key] = v; if (!Object.keys(e).length) delete S.edits[id]; };
const withKey = (key) => { const i = key.indexOf('|'), g = key.slice(0, i), k = key.slice(i + 1); return selE().filter((e) => par(e, g, k)); };
const toggle = (ids) => { const on = ids.every((x) => V.sel.has(x)); ids.forEach((x) => (on ? V.sel.delete(x) : V.sel.add(x))); selChanged(); };
const A = {
  cat: (v) => { V.cat = v; unpop(); $('#tl').scrollTop = 0; if (V.page === 'sum' || V.page === 'kind') { V.sel.clear(); return render(true); } const o = V.unit && IX.get(V.unit), f = ordered().find(inCat); if (f && !(o && inCat(o))) return go('all', f.id); tree(); treeShow(); },
  openm: (v) => { V.shutB.has(v) ? V.shutB.delete(v) : V.shutB.add(v); tree(); }, card: () => { V.card = true; panel(); paintTree(); }, grp: (v) => { V.gshut.has(v) ? V.gshut.delete(v) : V.gshut.add(v); const b = [...$('#cb').querySelectorAll('[data-a=grp]')].find((x) => x.dataset.v === v), o = !V.gshut.has(v); b.setAttribute('aria-expanded', String(o)); b.closest('.gc').classList.toggle('shut', !o); },
  grpall: () => { const G = [...$('#cb').querySelectorAll('[data-a=grp]')].map((b) => b.dataset.v), s = G.every((g) => V.gshut.has(g)); G.forEach((g) => (s ? V.gshut.delete(g) : V.gshut.add(g))); panel(); },
  go: (v) => { unpop(); go(v); }, kind: (v) => { unpop(); V.kind = v; go('kind', v); }, unit: (v) => go('all', v), step: (v) => { const O = ordered(), o = O[O.indexOf(IX.get(V.unit)) + +v]; if (o) flip(o.id); }, km: (v) => { V.km = v; V.sel.clear(); render(true); }, openel: (v) => openEl(v), cptag: (v) => { const t = fullT(v); try { navigator.clipboard.writeText(t).then(() => toast('Скопировано: ' + t), () => toast('Браузер не дал скопировать')); } catch (e) { toast('Браузер не дал скопировать'); } },
  kv: (v, b, ev) => { if (ev.ctrlKey || ev.metaKey || ev.shiftKey) return A.el(v, b, ev); const [g, ...k] = b.dataset.k.split('|'), p = par(IX.get(v), g, k.join('|')); V.ce = { id: v, k: b.dataset.k }; b.outerHTML = `<span class="ced"><span class="kv">${b.innerHTML}</span><input id="ce" class="inp" value="${esc(p[1])}" aria-label="${esc(b.title)}"></span>`; $('#ce').focus(); $('#ce').select(); },
  open: (v) => { const X = V.q && !hay(IX.get(v)).includes(norm(V.q)) ? V.shutQ : V.open; X.has(v) ? X.delete(v) : X.add(v); tree(); }, openb: (v) => { V.openB.has(v) ? V.openB.delete(v) : V.openB.add(v); tree(); }, tk: (v) => { const X = V.q ? V.shutK : V.openK; X.has(v) ? X.delete(v) : X.add(v); tree(); }, tv: (v) => { V.tv = v; $('#tl').scrollTop = 0; tree(); treeShow(); }, tlist: () => FRAME.classList.remove('mm'),
  el: (v, b, ev) => { if (ev.ctrlKey || ev.metaKey) return toggle([v]); if (ev.shiftKey && V.last) { const L = T.rows.filter((r) => r.t === 'E').map((r) => r.e.id), i = L.indexOf(V.last), j = L.indexOf(v); if (i >= 0 && j >= 0) { V.sel = new Set(L.slice(Math.min(i, j), Math.max(i, j) + 1)); return selChanged(); } } V.last = v; V.edit = ''; V.prev = ''; V.sel = new Set([v]); V.card = true; selChanged(); show(v); },
  selun: () => { V.card = false; const L = partsOf(IX.get(V.unit)).map((e) => e.id); V.sel = L.every((x) => V.sel.has(x)) ? new Set() : new Set(L); selChanged(); }, giveu: () => { V.modal = { t: 'tag', list: plan([V.unit]) }; modal(); }, shut: (v) => { V.shut.has(v) ? V.shut.delete(v) : V.shut.add(v); render(); },
  ck: (v) => toggle([v]), selids: (v) => toggle(v.split(',')), only: (v) => { V.sel = new Set(selE().filter((e) => e.l === v).map((e) => e.id)); selChanged(); }, desel: () => { if (V.card && V.sel.size > 1) { V.card = false; return selChanged(); } V.sel.clear(); V.card = false; V.cur = null; V.edit = ''; selChanged(); },
  same: () => { const L = selE(), l = L[0].l, k = new Set(L.map(mk)); all().forEach((e) => { if (e.l === l && k.has(mk(e))) V.sel.add(e.id); }); selChanged(); },
  pick1: (v) => { V.prev = ''; V.edit = ''; if (!T.rows.some((x) => x.e && x.e.id === v)) return openEl(v); V.sel = new Set([v]); V.card = true; selChanged(); show(v); },
  col: (v, b) => { if (!$('#pop').hidden && V.pc && V.pc.j === +v) return unpop(); colMenu(+v, b); }, cols: (v, b) => colPick(b), sort: (v) => { V.s[viewKey()] = [V.pc.k, +v]; unpop(); render(true); }, dof: applyF, nof: (v) => { const F = { ...(V.f[viewKey()] || {}) }; delete F[v]; V.f[viewKey()] = F; unpop(); render(true); },
  clearall: () => { V.f[viewKey()] = {}; render(true); },
  tag: (v) => { const p = plan([v]); if (p.length <= 3) change('Присвоено: ' + tq(p.length), () => give(p)); else { V.modal = { t: 'tag', list: p }; modal(); } },
  tagsel: () => { const p = plan([...V.sel]); if (p.length <= 1) change('Присвоен тег', () => give(p)); else { V.modal = { t: 'tag', list: p }; modal(); } }, giveall: () => { V.modal = { t: 'tag', list: plan([...UL.map((U) => U.id), ...all().filter((e) => AUTO(e.l)).map((e) => e.id)]) }; modal(); },
  dotag: () => { const l = V.modal.list; V.modal = null; change('Присвоено: ' + tq(l.length), () => give(l)); },
  untagsel: () => { const l = strip([...V.sel]); if (l.length === 1) change('Тег снят', () => delete S.tags[l[0]]); else { V.modal = { t: 'untag', list: l }; modal(); } }, dountag: () => { const l = V.modal.list; V.modal = null; change('Снято: ' + tq(l.length), () => l.forEach((x) => delete S.tags[x])); },
  close: () => { V.modal = null; modal(); }, undo: back,
  edit: (v) => { V.edit = v; panel(); $('#ed').focus(); $('#ed').select(); }, unedit: (v) => { const L = withKey(v); change('Возвращено значение из файла', () => L.forEach((e) => setEdit(e.id + '|' + v, null))); },
  addpar: (v) => { V.modal = { t: 'par', id: v }; modal(); }, dopar: () => { const n = $('#pn').value.trim().replace(/\|/g, '/'), v = $('#pv').value.trim(), id = V.modal.id; if (!n || !v) { (n ? $('#pv') : $('#pn')).focus(); return; } V.modal = null; change('Характеристика добавлена', () => setEdit(id + '|Добавлено вручную|' + n, v)); },
  del: (v) => { const e = IX.get(v), l = deep(v); V.sel.clear(); if (V.unit === v) V.unit = ''; change('Убрано: ' + e.name.toLowerCase() + (l.length > 1 ? ' и его детали' : ''), () => l.forEach((x) => { delete S.tags[x]; if (e.solo) S.eq = S.eq.filter((q) => q.id !== x); else S.del[x] = 1; })); },
  delunit: (v) => { const n = IX.get(v).m.name; V.sel.clear(); if (V.unit === v) { V.unit = (owners().find((o) => o.id !== v) || {}).id || ''; if (!V.unit) V.page = 'sum'; } change('Убрана установка ' + n, () => { S.units = S.units.filter((u) => u.id !== v); Object.keys(S.tags).forEach((k) => { if (k === v || k.startsWith(v + '/')) delete S.tags[k]; }); delete S.add[v]; }); },
  copy: () => copyTable(), pick: () => $('#file').click(), load: () => { V.load = { files: [], auto: true }; go('load'); }, cancelload: () => { V.load = null; home(); }, accept,
  lf: (v) => { const f = V.load.files[+v]; f.on = !f.on; render(); }, lr: (v) => { const [i, j] = v.split('.'), r = V.load.files[+i].rows[+j]; r.on = !r.on; },
  reset: () => { V.modal = { t: 'reset' }; modal(); }, doreset: () => { V.modal = null; V.sel.clear(); change('Проект очищен', () => { S = blank(); }); go('sum'); },
  tg: (v) => { V.openG.has(v) ? V.openG.delete(v) : V.openG.add(v); tree(); }, more: (v) => { V.more.add(v); render(); }, chk: () => { V.modal = { t: 'chk' }; modal(); }, chkgo: (v) => { V.modal = null; modal(); const e = IX.get(v); e.l === 'U' || e.solo ? go('all', v) : openEl(v); },
  chkok: (v) => { const y = $('#modal').scrollTop; change('Строка сверена', () => { S.ok[v] = 1; }); if (V.modal) $('#modal').scrollTop = y; }, chkall: () => { V.modal = null; const L = chks().filter((x) => x.k === 'd'); change('Сверено строк: ' + L.length, () => L.forEach((x) => { S.ok[x.e.id] = 1; })); },
  totags: (v) => ENV.openTag(pid(v)), ...PA,
};
function copyTable() {
  const L = T.rows.filter((r) => r.t !== 'G'), has = V.sel.size && L.some((r) => V.sel.has(r.e.id)), R = has ? L.filter((r) => V.sel.has(r.e.id)) : L, cl = (s) => String(s).replace(/[\t\n]/g, ' ');
  const t = [T.cols.map((c) => { const u = c.u || (c.unit ? c.unit() : ''); return (c.g ? c.g + ': ' : '') + c.t + (u ? ', ' + u : ''); }), ...R.map((r) => T.cols.map((c) => (c.k === 'tag' && r.t !== 'S' ? fullT(r.e.id) : c.v(r))))].map((x) => x.map(cl).join('\t')).join('\n'), bad = () => toast('Браузер не дал скопировать');
  try { navigator.clipboard.writeText(t).then(() => toast('Скопировано строк: ' + R.length), bad); } catch (e) { bad(); }
}

/* ---------- мышь и клавиши ---------- */
on(ROOT, 'click', (ev) => {
  const t = ev.target, a = t.closest('[data-a]'); if (!$('#pop').hidden && !t.closest('#pop') && !(a && a.dataset.a === 'col')) unpop();
  if (a && !a.disabled) { if (a.closest('details')) a.closest('details').open = false; if (a.closest('.cm')) unpop(); return A[a.dataset.a](a.dataset.v, a, ev); }
  const tr = t.closest('[data-t]'); if (tr) { treeGo(+tr.dataset.t, ev); $('#tl').focus({ preventScroll: true }); return; }
  ROOT.querySelectorAll('details[open]').forEach((x) => { if (!x.contains(t)) x.open = false; });
});
on(ROOT, 'mousedown', (ev) => { if (ev.shiftKey && ev.target.closest('.en,.tr')) ev.preventDefault(); }); // Shift выбирает строки, а не выделяет текст
const cellAt = (t) => { const c = t && t.closest && t.closest('.c'); return c && c.closest('#gb') ? [+c.parentNode.dataset.r, +c.dataset.c] : null; };
const area = (a, b) => { const out = [], [r0, r1] = [a[0], b[0]].sort((x, y) => x - y), [c0, c1] = [a[1], b[1]].sort((x, y) => x - y); for (let i = r0; i <= r1; i++) { const r = T.rows[i]; if (!r || r.t === 'G') continue; if (V.page === 'sum') { for (let j = c0; j <= c1; j++) T.cols[j].els(r).forEach((e) => out.push(e.id)); } else if (r.t === 'E' || r0 === r1) out.push(r.e.id); } return out; };
on(ROOT, 'contextmenu', (ev) => {
  if (V.page === 'load' || V.page === 'pick' || $('#modal').open || ev.target.closest('input:not([type=checkbox])')) return; const n = ev.target.closest('[data-e]'), t = ev.target.closest('[data-t]'), c = cellAt(ev.target), r = t ? TR[+t.dataset.t] : null; let L = n ? [n.dataset.e] : r && r.e ? [r.e.id] : c ? area(c, c) : ev.target.closest('.uh') && V.unit ? [V.unit] : [];
  if (!L.length) return; ev.preventDefault(); V.prev = ''; if (!L.every((x) => V.sel.has(x))) { V.sel = new Set(L); selChanged(); } ctx(ev.clientX, ev.clientY);
});
let dr = null, d1 = null; // d1: первая ячейка двойного щелчка, пока сверху не легла панель
on(ROOT, 'pointerdown', (ev) => {
  if (ev.button || ev.target.closest('button,input,a')) return; const c = cellAt(ev.target); if (!c || ev.pointerType !== 'mouse') return;
  const near = d1 && ev.timeStamp - d1.t < 500 && Math.hypot(ev.clientX - d1.x, ev.clientY - d1.y) < 6; if (near) { ev.preventDefault(); clearTimeout(panT); const at = d1.c; d1 = null; return setTimeout(() => editCell(at), 0); } d1 = { c, x: ev.clientX, y: ev.clientY, t: ev.timeStamp };
  const add = ev.ctrlKey || ev.metaKey, from = ev.shiftKey && V.cur ? V.cur : c, ids = area(from, c), base = new Set(add ? V.sel : []);
  if (add && from === c && ids.length && ids.every((x) => base.has(x))) { ids.forEach((x) => base.delete(x)); V.sel = base; V.cur = c; return selChanged(); }
  ids.forEach((x) => base.add(x)); dr = { from, last: c, base: new Set(add ? V.sel : []) }; V.cur = from; V.sel = base; V.edit = ''; paintRows();
  if (ev.shiftKey) ev.preventDefault();
});
on(window, 'pointermove', (ev) => { if (!dr) return; const c = cellAt(ROOT.elementFromPoint(ev.clientX, ev.clientY)); if (!c || (c[0] === dr.last[0] && c[1] === dr.last[1])) return; dr.last = c; V.sel = new Set(dr.base); area(dr.from, c).forEach((x) => V.sel.add(x)); paintRows(); });
const endDrag = () => { if (!dr) return; dr = null; if ($('#sb').hidden) { clearTimeout(panT); panT = setTimeout(panel, 320); } else panel(); const G = $('#grid'); if (G) G.focus({ preventScroll: true }); };
on(window, 'pointerup', endDrag); on(window, 'pointercancel', endDrag);
on(ROOT, 'click', (ev) => { if (ev.pointerType === 'mouse' || !ev.pointerType || ev.target.closest('button,input,a')) return; const c = cellAt(ev.target); if (!c) return; V.cur = c; V.sel = new Set(area(c, c)); selChanged(); });
function editCell(c) { const r = T.rows[c[0]], k = T.cols[c[1]]; if (!r || !r.e) return; if (V.page === 'kind' && k.p && par(r.e, ...k.p)) { V.ce = { id: r.e.id, k: k.k }; $('#sb').hidden = true; paintRows(); if ($('#ce')) $('#ce').select(); } else if (V.page === 'sum') { if (KD[k.l]) { const ids = k.els(r).map((e) => e.id); if (!ids.length) return; go('kind', k.l); V.sel = new Set(ids); render(); show(ids[0]); } else go('all', r.e.id); } }
const commitCell = (no) => { const i = $('#ce'), x = V.ce; if (!i || !x) return; const v = i.value.trim(), was = i.defaultValue; V.ce = null; if (no || v === was) return render(); change('Значение изменено', () => setEdit(x.id + '|' + x.k, v)); };
const commit = () => { const i = $('#ed'); if (!i || !V.edit) return; const k = i.dataset.k, v = i.value.trim(), was = i.defaultValue, L = withKey(k); V.edit = ''; if (v === was) return panel(); change(L.length > 1 ? 'Изменено у ' + plural(L.length, 'позиции', 'позиций', 'позиций') : 'Значение изменено', () => L.forEach((e) => setEdit(e.id + '|' + k, v))); };
// «двигатели мощность > 15»: отбор прямо из строки поиска
function ask(q) {
  const m = /^(.*?)\s*(>=|<=|>|<|=|\bот|до|от)\s*(\d[\d\s]*(?:[.,]\d+)?)\s*\S*$/i.exec(q.trim()); if (!m || !m[1]) return []; const n = toN(m[3]), op = m[2].toLowerCase(), w = m[1].toLowerCase().replace(/ё/g, 'е').split(/\s+/).map((x) => x.slice(0, 5)), out = [];
  for (const k of Object.keys(KD)) (KD[k][2] || []).forEach((c, i) => { const text = (KD[k][1] + ' ' + c[0] + ' ' + c[2]).toLowerCase().replace(/ё/g, 'е'); if (!w.every((x) => text.includes(x))) return; const L = all().filter((e) => e.l === k), strict = op === '>' || op === '<', f = op === '=' ? { lo: n, hi: n } : /^(>|>=|от)$/.test(op) ? { lo: n, hi: null, strict } : { lo: null, hi: n, strict }, cnt = L.filter((e) => { const p = keyVal(e, i), x = p ? toN(p[1]) : null; return x !== null && inF(x, f); }).length, u = (L.map((e) => keyVal(e, i)).find(Boolean) || [])[2] || ''; if (L.length && cnt) out.push({ k, c, f, cnt, t: `${KD[k][1]}: ${c[0].toLowerCase()} ${op} ${nf(n)} ${u}` }); });
  return out.slice(0, 6);
}
let ASK = [];
const goAsk = (i) => { const a = ASK[i], key = a.c[1] + '|' + a.c[2]; if (V.cols[a.k] && !V.cols[a.k].some((c) => c[1] + '|' + c[2] === key)) V.cols[a.k].push(a.c); V.f['k' + a.k] = { [key]: a.f }; go('kind', a.k); };
let qT; on(ROOT, 'input', (ev) => { const t = ev.target; if (t.id === 'ps0') { V.ps = t.value; pfilter(); } else if (t.id === 'q') { V.q = t.value; clearTimeout(qT); qT = setTimeout(() => { V.shutQ.clear(); V.shutK.clear(); $('#tl').scrollTop = 0; tree(); }, 90); } else if (t.id === 'pq' || t.id === 'cq') pkInput(t); else if (t.id === 'vq') { const q = t.value.toLowerCase(); $('#pop').querySelectorAll('.vs label').forEach((l) => { l.hidden = !l.textContent.toLowerCase().includes(q); }); } });
on(ROOT, 'change', (ev) => {
  const t = ev.target, c = t.dataset.c; if (t.id === 'file') { const f = [...t.files]; t.value = ''; if (f.length) readFiles(f); } else if (c === 'by') { V.by[V.page] = t.value; render(true); } else if (c === 'auto') { V.load.auto = t.checked; } else if (c === 'force') setForce(t.checked);
  else if (c === 'colon') { const l = V.kind, [g, ...r] = t.value.split('|'), p = r.join('|'), cur = (V.cols[l] || (KD[l] || KD[''])[2]).slice(); V.cols[l] = t.checked ? cur.concat([[p, g, p]]) : cur.filter((x) => x[1] + '|' + x[2] !== t.value); const P = $('#pop'), y = P.scrollTop; render(); P.scrollTop = y; }
  else if (c === 'cp') { const [i, s] = t.dataset.v.split('|'), P = V.load.files[+i].pair, was = P[s], o = Object.keys(P).find((k) => k !== s && P[k] === t.value); if (o && t.value) { if (was) P[o] = was; else delete P[o]; } if (t.value) P[s] = t.value; else delete P[s]; render(); }
  else if (c === 'ltype' && t.value) { const id = t.dataset.v, l = t.value; change('Тип указан: ' + ONE[l].toLowerCase(), () => { [...S.eq, ...Object.values(S.add).flat()].forEach((r) => { if (r.id === id) r.l = l; }); index(); give(plan([id])); }); }
});
on(ROOT, 'focusout', (ev) => { if (ev.target.id === 'ed') setTimeout(commit, 0); if (ev.target.id === 'ce') setTimeout(() => commitCell(), 0); });
on(window, 'keydown', (ev0) => {
  const path = ev0.composedPath(), t = path[0], k = ev0.key; if (!(ENV.active() && (path.includes(ENV.host) || t === document.body))) return;
  const inp = /INPUT|SELECT|TEXTAREA/.test(t.tagName) && t.type !== 'checkbox', mod = ev0.ctrlKey || ev0.metaKey;
  if (k === 'Enter') { if (t.id === 'ed') return commit(); if (t.id === 'ce') return commitCell(); if (t.id === 'pn' || t.id === 'pv') return A.dopar(); if (t.id === 'lo' || t.id === 'hi') return applyF(); if (t.id === 'q') { clearTimeout(qT); tree(); const q = norm(V.q), i = TR.findIndex((r) => r.t === 'Q' || r.t === 'K' || (r.e && hay(r.e).includes(q))); if (q && i >= 0) { treeGo(i); treeShow(); $('#q').focus(); } return; } }
  if (V.page === 'pick' && !$('#modal').open && $('.pk')) {
    if (!inp && !mod && !ev0.altKey && k.length === 1 && /[\p{L}\p{N}]/u.test(k)) { const i = $(PK.sel.size && !$('#cqw').hidden ? '#cq' : '#pq'); i.focus(); i.select(); return; }
    if (t.id === 'pt' && mod && ev0.code === 'KeyA' && PK.sel.size) { ev0.preventDefault(); return A.pall(); }
    if (t.id === 'pt' && (k === 'ArrowDown' || k === 'ArrowUp')) { ev0.preventDefault(); let i = PK.rows.findIndex((r) => r.e && r.e.id === PK.last); do i += k === 'ArrowDown' ? 1 : -1; while (PK.rows[i] && (PK.rows[i].t === 'G' || PK.rows[i].t === 'U' || !(PK.kind || !PK.sel.size || PK.rows[i].e.l === ptype(PK.last)))); const r = PK.rows[i]; if (r) { if (ev0.shiftKey) PK.sel.add(r.e.id); else PK.sel = new Set([r.e.id]); PK.last = r.e.id; pkSel(); pkShow(r.e.id); $('#pt').focus({ preventScroll: true }); } return; }
  }
  if (mod && ev0.code === 'KeyK' && !$('#side').hidden) { ev0.preventDefault(); FRAME.classList.remove('mm'); $('#q').focus(); return $('#q').select(); }
  if (!inp && !mod && !ev0.altKey && k.length === 1 && /[\p{L}\p{N}]/u.test(k) && !$('#side').hidden && !$('#modal').open && $('#pop').hidden) { FRAME.classList.remove('mm'); $('#q').focus(); $('#q').select(); return; }
  if (k === 'Escape') { if (V.ce) commitCell(true); else if (V.edit) { V.edit = ''; panel(); } else if (!$('#pop').hidden) unpop(); else if ($('#modal').open) A.close(); else if (t.id === 'ps0' && t.value) { V.ps = t.value = ''; pfilter(); } else if (t.id === 'q' && t.value) { V.q = t.value = ''; tree(); treeShow(); } else if (V.page === 'pick') { if (PK.x) { PK.x = ''; pkList(); } else if ((t.id === 'cq' || t.id === 'pq') && t.value) { t.value = ''; pkInput(t); } else if (PK.sel.size) A.pclear(); else A.pback(); } else if (V.sel.size) A.desel(); return; }
  if (mod && ev0.code === 'KeyZ' && !inp && undo.length) { ev0.preventDefault(); return back(); }
  if (t.id === 'tl') {
    const r = TR[V.ti], step = { ArrowDown: 1, ArrowUp: -1 }[k];
    if (step) { ev0.preventDefault(); let i = V.ti === undefined || !r ? -1 : V.ti; do i += step; while (TR[i] && TR[i].t === 'G' && !TR[i].k); if (TR[i]) { if (TR[i].t === 'G' || TR[i].t === 'Y') { V.ti = i; const y = TY[i], g0 = $('#tl'); if (y < g0.scrollTop || y > g0.scrollTop + g0.clientHeight - 40) g0.scrollTop = Math.max(0, y - g0.clientHeight / 3); paintTree(); return; } treeGo(i); treeShow(); $('#tl').focus({ preventScroll: true }); } return; }
    if (r && (k === 'ArrowRight' || k === 'ArrowLeft') && r.o !== undefined && r.o !== (k === 'ArrowRight')) { ev0.preventDefault(); return r.t === 'U' ? A.open(r.e.id) : r.t === 'S' ? A.openb(r.e.id) : r.t === 'B' ? A.openm(r.k) : r.t === 'Y' || r.t === 'G' ? A.tg(r.k) : A.tk(r.k); }
  }
  if (V.page === 'all' && !inp && mod && (ev0.code === 'KeyA' || (ev0.code === 'KeyC' && !String(getSelection())))) { ev0.preventDefault(); return ev0.code === 'KeyA' ? A.selun() : copyTable(); }
  if (t.id !== 'grid') return;
  if (mod && ev0.code === 'KeyA') { ev0.preventDefault(); V.sel = new Set(T.rows.filter((r) => r.e && r.t !== 'S').map((r) => r.e.id)); return selChanged(); }
  if (mod && ev0.code === 'KeyC') { ev0.preventDefault(); return copyTable(); }
  const d = { ArrowDown: [1, 0], ArrowUp: [-1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[k];
  if (d) { ev0.preventDefault(); let c = V.end && ev0.shiftKey ? V.end : V.cur || [-1, 0], i = c[0] + d[0]; while (T.rows[i] && T.rows[i].t === 'G') i += d[0] || 1; if (!T.rows[i]) i = c[0]; if (i < 0) return; c = [i, Math.max(0, Math.min(T.cols.length - 1, c[1] + d[1]))]; if (ev0.shiftKey && V.cur) { V.end = c; V.sel = new Set(area(V.cur, c)); } else { V.cur = c; V.end = null; V.sel = new Set(area(c, c)); } const G = $('#grid'), y = c[0] * RH, hd = $('.gh').offsetHeight, gw = G.clientWidth; if (y < G.scrollTop) G.scrollTop = y; else if (y + RH + hd > G.scrollTop + G.clientHeight - 56) G.scrollTop = y + RH + hd - G.clientHeight + 70; const x = T.cols.slice(0, c[1]).reduce((a, q) => a + q.w, 0); if (x < G.scrollLeft + T.cols[0].w) G.scrollLeft = x - T.cols[0].w; else if (x + T.cols[c[1]].w > G.scrollLeft + gw) G.scrollLeft = x + T.cols[c[1]].w - gw; selChanged(); }
  if ((k === 'Enter' || k === 'F2') && V.cur) { ev0.preventDefault(); editCell(V.cur); }
});
$('#modal').addEventListener('close', () => { $('#veil').hidden = true; if (V.modal) V.modal = null; });
$('#modal').addEventListener('click', (ev) => { if (ev.target.id === 'modal') A.close(); });
let dn = 0; const hasF = (ev) => ev.dataTransfer && [...ev.dataTransfer.types].includes('Files');
on(ROOT, 'dragenter', (ev) => { if (hasF(ev)) { dn++; FRAME.classList.add('drag'); } });
on(ROOT, 'dragleave', (ev) => { if (hasF(ev) && --dn <= 0) { dn = 0; FRAME.classList.remove('drag'); } });
on(ROOT, 'dragover', (ev) => { if (hasF(ev)) ev.preventDefault(); });
on(ROOT, 'drop', (ev) => { if (!hasF(ev)) return; ev.preventDefault(); dn = 0; FRAME.classList.remove('drag'); const f = [...ev.dataTransfer.files]; if (f.length) readFiles(f); });
// Ширина дерева: тянут за правый край, двойной щелчок возвращает обычную
const treeW = (w) => { if (w) $('#side').style.width = w + 'px'; else $('#side').style.removeProperty('width'); ENV.pref('width', w || null); };
$('#rz').addEventListener('pointerdown', (ev) => { ev.preventDefault(); const R = $('#rz'), x = ev.clientX, w = $('#side').offsetWidth, k = rect0().k; R.setPointerCapture(ev.pointerId); const mv = (q) => treeW(Math.round(Math.max(200, Math.min(720, FRAME.offsetWidth - 380, w + (q.clientX - x) / k)))); R.onpointermove = mv; R.onpointerup = R.onpointercancel = () => { R.onpointermove = null; }; });
$('#rz').addEventListener('dblclick', () => treeW(0)); { const w = +ENV.pref('width'); if (w >= 200) treeW(w); }
$('#tl').addEventListener('scroll', paintTree, { passive: true }); watch(paintTree, $('#tl'));
let rT; watch(() => { clearTimeout(rT); rT = setTimeout(() => { if (!V.ce) paintRows(); }, 40); }, $('#main'));

/* ---------- связь с окном ---------- */
// Менять состав может не каждый: такие кнопки отвечают, почему не сработали
const WRITE = ['accept', 'addpar', 'chkall', 'chkok', 'del', 'delunit', 'doreset', 'dotag', 'dountag', 'edit', 'giveall', 'giveu', 'kv', 'padd', 'pdata', 'pdrop', 'pexact', 'pkeep', 'prep', 'ptake', 'reset', 'tag', 'tagsel', 'takenew', 'unedit', 'untagsel'];
if (!ENV.canEdit) { FRAME.classList.add('ro'); WRITE.forEach((k) => { A[k] = () => toast('Нет права менять оборудование'); }); }
if (!ENV.canImport) ['load', 'pick'].forEach((k) => { A[k] = () => toast('Нет права загружать файлы'); });
let soonT; const soon = () => { clearTimeout(soonT); soonT = setTimeout(() => { if (V.edit || V.ce || V.modal) return soon(); render(); }, 60); };
S = { ...joinState(ENV.rows), tags: {}, nc: false }; index(); pull(); katalog(); home();
return {
  /** Состав изменили: своё уже на экране, чужое дочитываем */
  changed: (d) => { if (d.op && MINE.delete(d.op)) return; (d.keys && d.keys.length ? d.keys : ['*']).forEach((k) => DIRTY.add(k)); refresh(); },
  resync: () => { DIRTY.add('*'); refresh(); },
  tags: () => { if (pull()) soon(); },
  catalog: () => { katalog(); if (V.page === 'pick') pickView(); else if (!V.edit && !V.ce) panel(); },
  /** Открыть позицию по постоянному номеру или ключу. false — такой позиции нет */
  open: (id) => { let k = IX.has(id) ? id : ''; if (!k) for (const x of IX.keys()) if (pid(x) === id) { k = x; break; } if (!k) return false; V.modal = null; const e = IX.get(k); if (e.l === 'U') home(k); else openEl(k); return true; },
  unsaved: () => QUE.length > 0,
};
}
