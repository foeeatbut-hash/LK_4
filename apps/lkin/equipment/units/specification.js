// Спецификация оборудования (.xlsx): строка 1 это установка или отдельное изделие, 1.1, 1.2 и дальше её состав.
// Код KKS становится тегом проекта. Идентификаторы, заказы, ИТТ, здания, изготовитель и сроки не читаются.
import { latin, show1, toN } from './text.js';

export const SG = 'По спецификации', EG = 'Электропитание', IG = 'Исполнение', RG = 'Размеры';
export const SPK = [
  [/^L$/, SG, 'Расход воздуха'], [/^(Q|Q nom\.?|G)$/, SG, 'Расход воздуха'], [/^Приток\s+H своб/, SG, 'Свободный напор, приток'], [/^Вытяжка\s+H своб/, SG, 'Свободный напор, вытяжка'], [/^(H )?своб/, SG, 'Свободный напор'], [/^H полн/, SG, 'Полный напор'], [/^H$/, SG, 'Напор'],
  [/^Q\s?хол/, SG, 'Холодопроизводительность'], [/^Q\s?тепл/, SG, 'Теплопроизводительность'], [/^Класс очистки/, SG, 'Класс очистки'], [/^Эффективность/, SG, 'Эффективность'], [/^(Раб\.среда|medium)/, SG, 'Рабочая среда'], [/^Охлаждаемая/, SG, 'Охлаждаемая или греющая среда'], [/^Охлаждающая/, SG, 'Охлаждающая или нагреваемая среда'],
  [/^P ном/, SG, 'Давление номинальное'], [/^P раб/, SG, 'Давление рабочее'], [/^P min/, SG, 'Давление наименьшее'], [/^P max/, SG, 'Давление наибольшее'], [/^P$/, SG, 'Давление'], [/^T ном/, SG, 'Температура номинальная'], [/^t max/, SG, 'Температура наибольшая'], [/^n$/, SG, 'Частота вращения'], [/^V полн/, SG, 'Полный объём'], [/^t сраб/, SG, 'Время срабатывания'], [/^Предел огне/, SG, 'Предел огнестойкости'], [/^C?С?пособ\s?управ/, SG, 'Управление'], [/^Привод/, SG, 'Привод'],
  [/^U nom/, EG, 'Напряжение'], [/^N nom/, EG, 'Мощность номинальная'], [/^N уст/, EG, 'Мощность установленная'], [/^Потребляемая/, EG, 'Мощность потребляемая'], [/^I nom/, EG, 'Ток номинальный'], [/^Род тока/, EG, 'Род тока'], [/^f$/, EG, 'Частота'], [/^cos/, EG, 'cos φ'], [/^Число вводов/, EG, 'Число вводов'], [/^Канал элект/, EG, 'Канал электроснабжения'], [/^Группа надеж/, EG, 'Группа надёжности'],
  [/^Функциональный канал/, IG, 'Функциональный канал'], [/^Функциональная кат/, IG, 'Категория по IEC 61226'], [/^Материал корпуса/, IG, 'Материал корпуса'], [/^Материал внутри/, IG, 'Материал внутренних устройств'], [/^Марка материала/, IG, 'Марка материала'], [/^Способ установки/, IG, 'Способ установки'], [/^Группа по НП 068/, IG, 'Группа по НП 068-05'], [/^В комплекте с вибро/, IG, 'Виброизоляторы'],
  [/^H-/, RG, 'Высота'], [/^W-/, RG, 'Ширина'], [/^L-/, RG, 'Длина'],
];
export const SU = { 'm^3/h': 'м³/ч', 'm^3/s': 'м³/с', 'm^3': 'м³', kW: 'кВт', kw: 'кВт', W: 'Вт', MPa: 'МПа', Pa: 'Па', Па: 'Па', mm: 'мм', A: 'А', V: 'В', Hz: 'Гц', kV: 'кВ', 'kg/h': 'кг/ч', 'kJ/h': 'кДж/ч', s: 'с', C: '°C', '%': '%', kg: 'кг' };
export const CYR = { A: 'А', B: 'В', C: 'С', E: 'Е', K: 'К', T: 'Т', X: 'Х', a: 'а', c: 'с', e: 'е', o: 'о', p: 'р', x: 'х' };
// Левая половина пары «рус / eng»; имена бывают набраны с латинской первой буквой
export const ruOf = (s) => { let t = String(s || '').replace(/_x000D_/g, '').replace(/[\s\u00a0]+/g, ' ').trim(); for (let i = t.indexOf('/'); i > 0; i = t.indexOf('/', i + 1)) { const a = t.slice(0, i).trim(), b = t.slice(i + 1).trim(); if (/[A-Za-z]{2}/.test(b) && !/[А-Яа-я]{3}/.test(b) && (/[А-Яа-я]/.test(a) || a.length > 1 && !/^\d/.test(b))) { t = a; break; } } return t.replace(/(^|\s)([ABCEKTX])(?=[а-я])/g, (m, p, c) => p + CYR[c]).replace(/ c (?=[а-я])/g, ' с ').trim(); };
export const half = (s) => String(s || '').split(/\s*\/\s*/)[0].trim();
export function spParams(raw) {
  const out = [], add = (g, k, v, u) => { if (v !== '' && v !== '-' && !out.some((p) => p[0] === g && p[1] === k && p[2] === v && p[3] === u)) out.push([g, k, v, u || '']); };
  const s = String(raw || '').replace(/\u00a0/g, ' ').replace(/BELIMON nom/g, 'BELIMO; N nom').replace(/([^;\s])\s*(N nom\.=|Число вводов|U nom\.=|N уст\.)/g, '$1; $2').replace(/Блок (увлажнения|электрического нагревателя)\s*\n/g, '').replace(/nstalled(?=\d)/, 'nstalled=');
  for (let p of s.replace(/ Pa, L=/g, ' Pa; L=').split(/;|\n/)) {
    p = p.trim(); if (!p || /^В составе/i.test(p)) continue; const m = /^([^:=]{1,90}?)\s*[:=]\s*(.*)$/.exec(p);
    if (/^(Трехфазный|Однофазный)/.test(p)) { add(EG, 'Фазы', /^Трех/.test(p) ? 'трёхфазный' : 'однофазный'); continue; }
    if (/^\d{3,4}\s*[xх×*]\s*\d{3,4}/.test(p)) { add(RG, 'Размер', p.replace(/\s*[xх*]\s*/, '×').replace(/\s*мм$/, ''), 'мм'); continue; }
    const d = m && SPK.find((x) => x[0].test(m[1])); if (!d) { if (!/^m\^3\/h$/.test(p)) add(SG, 'Дополнительно', ruOf(p)); continue; }
    if (!m[2]) continue; const sr = /^(Охлаж|Охлаждающая)/.test(m[1]) && /^(T inlet|T outlet|G)\s*=\s*(-?[\d.,]+)/.exec(m[2]); if (sr) { add(SG, d[2] + ': ' + { 'T inlet': 'вход', 'T outlet': 'выход', G: 'расход' }[sr[1]], sr[2].replace('.', ','), sr[1] === 'G' ? 'м³/ч' : '°C'); continue; } const n = /^(-?\d+(?:[.,]\d+)?)\s*(kV|кВ|кг\/ч|kg\/h|kJ\/h|m\^3\/h|m\^3\/s|m\^3|kW|kw|W|MPa|Pa|Па|mm|A|V|Hz|s|C|%)?(?:\s|$|\/|,)/.exec(m[2].replace(/^([\d.]+)\s*(В|Гц|кВ) \/ (V|Hz|kV).*/, '$1 $3')); let v = m[2], u = '';
    if (n) { v = n[1].replace('.', ','); u = SU[n[2]] || n[2] || ''; } else v = d[2] === 'Способ установки' ? (/вертик/i.test(v) ? 'на вертикальную поверхность' : /горизон/i.test(v) ? 'на горизонтальную поверхность' : ruOf(v)) : ruOf(v); if (d[2] === 'Род тока') v = { AC: 'переменный', DC: 'постоянный' }[v] || v; if (/^Материал/.test(d[2])) v = v.toLowerCase();
    let k = d[2]; if (k === 'Расход воздуха' && out.some((x) => x[1] === k && x[2] !== v)) k = 'Расход, ' + m[1]; if (k === 'Частота вращения' && !u) u = 'об/мин'; add(d[1], k, v, u);
  }
  return out;
}
export const spKind = (t, name) => { // вид позиции внутри установки
  const n = name.toLowerCase(), l = (/(?:_-?|\d)([A-Z]+)\d+[A-Z]?$/.exec(t) || [])[1];
  return /утилизатор|рекуперат|ротор/.test(n) ? 'R' : /шкаф|щит/.test(n) ? 'A' : /частот/.test(n) ? 'UZ' : /фильтр/.test(n) ? 'F' : /клапан|заслон/.test(n) ? 'K' : /охладит|охлаждит|испарит/.test(n) ? 'X' : /нагреват|калорифер/.test(n) ? 'N' : /шумоглуш/.test(n) ? 'G' : /увлажн/.test(n) ? 'Y' : /вентил|вентагр/.test(n) ? 'V' : { KT: 'F', KN: 'V', KA: 'K', KC: 'X', E: 'N', KD: 'G', KM: 'Y', GH: 'A', GX: 'UZ' }[l] || '';
};
export const spSolo = (name) => { // вид изделия, которое стоит со своим кодом
  const n = name.toLowerCase();
  return /фанкойл/.test(n) ? 'FC' : /сепаратор/.test(n) ? 'SP' : /парогенер|парораспр|увлажнит/.test(n) ? 'PG' : /внутренн/.test(n) ? 'BI' : /наружн|внешн|компрессор|холодильн/.test(n) ? 'BO' : /сплит/.test(n) ? 'SS' : /кондиционер/.test(n) ? 'AK' : /нагреват/.test(n) && !/охла/.test(n) ? 'N' : /охла/.test(n) ? 'X' : /завес/.test(n) ? 'Z' : /клапан/.test(n) ? 'K' : /вент/.test(n) ? 'V' : 'ZZ';
};
export const spShort = (s) => { const t = s.replace(/\s*\((?!(наружн|внутренн))[^)]*\)?/g, '').split(/,(?!\d)| в комплект| с комплект| с опорами| на опорной| в составе| по типу| с воздушным охл| холодопроизв| с каплеулов| \d{3,4}\s?[хx]\s?\d{3,4}|\. /)[0].replace(/\s+/g, ' ').trim().replace(/^Компрессорно-конденсаторный$/, 'Компрессорно-конденсаторный блок'); return t.length > 3 ? t.replace(/^./, (c) => c.toUpperCase()) : s; };
export const INS = ['K', 'F', 'R', 'X', 'N', 'Y', 'V', 'G', 'A', 'UZ'];
// Таблица листа -> владельцы по порядку: { t, l, own, name, brand, g, row, file, dis, u, els }
export function spRead(tb, file) {
  const cell = (r, i) => (i < 0 ? '' : String(r[i] === undefined || r[i] === null ? '' : r[i]).replace(/_x000D_/g, '').replace(/\u00a0/g, ' ').trim());
  const h = tb.slice(0, 40).findIndex((r) => r && r.some((c) => /kks/i.test(String(c || '')))); if (h < 0) throw new Error('В файле нет столбца с кодом KKS, это не спецификация оборудования');
  const H = Array.from(tb[h], (c) => String(c || '').replace(/\s+/g, ' ').trim()), col = (re) => H.findIndex((c) => re.test(c)), C = { no: col(/п\/п/i), t: col(/kks/i), n: col(/^наименован/i), b: col(/^марка/i), c: col(/^тех/i), tu: col(/^гост/i), kb: col(/^класс безоп/i), go: col(/^группа обор/i), ks: col(/^категория сейс/i), m: col(/^материал корпуса/i), q: col(/^категория обесп/i), kl: col(/^климат/i), x: col(/^условия хран/i), nt: col(/^примечан/i) };
  const title = tb.slice(0, h).flatMap((r) => r || []).join(' '), R = [], has = new Set();
  for (const r of tb.slice(h + 1)) { if (!r) continue; const t = latin(cell(r, C.t)).replace(/\s/g, ''); if (!/^\d{2}[A-Z]{3}\d{2}/.test(t) || has.has(t)) continue; has.add(t); R.push([t, cell(r, C.no), r]); }
  if (!R.length) throw new Error('В спецификации нет ни одной строки с кодом KKS');
  const byNo = new Map(R.map((x) => [x[1], x[0]])), top = new Set(R.filter((x) => !x[1].includes('.')).map((x) => x[0])), G = new Map(), O = new Map(), list = [], subs = [];
  const share = (P) => { const k = JSON.stringify(P); if (!G.has(k)) { const M = new Map(); P.forEach(([g, n, v, u]) => { if (!M.has(g)) M.set(g, []); M.get(g).push([n, v, u]); }); G.set(k, [...M]); } return G.get(k); };
  for (const [t, no, r] of R) {
    const n0 = ruOf(cell(r, C.n)).replace(/,? в составе:?$/i, '').trim(), name = spShort(n0), raw = cell(r, C.c), P = spParams(raw), put = (g, k, v) => { v = ruOf(v); if (v && v !== '-' && v !== '-; -') P.push([g, k, v, '']); };
    if (!P.some((p) => p[1] === 'Материал корпуса')) put(IG, 'Материал корпуса', cell(r, C.m).toLowerCase()); put(IG, 'Технические условия', cell(r, C.tu)); put(IG, 'Класс безопасности', half(cell(r, C.kb)).replace(/-$/, '')); put(IG, 'Группа оборудования', cell(r, C.go)); put(IG, 'Категория сейсмостойкости', cell(r, C.ks)); put(IG, 'Обеспечение качества', cell(r, C.q)); put(IG, 'Климатическое исполнение', half(cell(r, C.kl).split(';')[0])); put(IG, 'Категория размещения', (cell(r, C.kl).split(';')[1] || '').trim()); put(IG, 'Условия хранения', cell(r, C.x));
    const nt = cell(r, C.nt).split(';').map((x) => ruOf(x)).filter((x) => x && !/^\d{2}U[A-Z]{2}/.test(x) && x !== '-' && !/договор|^Included|^по типу$/i.test(x)).map((x) => x.replace(/ kW/g, ' кВт').replace(/ W$/, ' Вт').replace(/ V$/, ' В').replace('Nnom', 'N').replace('N nom.', 'N').replace('Unom', 'U').replace('Qheat', 'Q нагрева ').replace('Qcold', 'Q холода ')); if (nt.length) P.push([IG, 'Примечание', nt.join('; '), '']); if (n0 !== name && n0.length > name.length + 2) P.push([IG, 'Наименование полностью', n0, '']);
    const sub = no.includes('.'), up0 = sub ? byNo.get(no.replace(/\.\d+$/, '')) : '', pre = t.includes('_') ? t.slice(0, t.lastIndexOf('_')) : '', up = sub ? (top.has(pre) ? pre : up0) : '', says = (/^В составе[^:]*?:\s*([0-9A-ZА-Я]+)/i.exec(raw) || [])[1] || '';
    const e = { t, row: no, file, name, brand: ruOf(cell(r, C.b)), g: share(P) }; if (sub) { const kd = spKind(t, name), own = !t.includes('_') && (!kd || /^\d*[A-Z]+\d+A[HCP]\d/.test(t)); e.up = up; e.l = own ? spSolo(name) : kd; if (own) e.own = 'U'; if (says && latin(says) !== up) e.dis = latin(says); } else { const a = (/^\d*[A-Z]+\d+([A-Z]+)/.exec(t) || [])[1]; e.l = spSolo(name); e.own = /завес/i.test(name) ? 'Z' : a === 'AN' ? 'V' : a === 'AA' ? 'K' : 'U'; }
    e.els = []; if (sub) subs.push(e); else { O.set(t, e); list.push(e); }
  }
  subs.forEach((e) => { const o = O.get(e.up); if (o) o.els.push(e); else { delete e.up; e.own = e.own || 'U'; list.push(e); } }); subs.forEach((e) => { if (e.up) delete e.els; });
  const w = (e) => (e.own ? 50 : INS.indexOf(e.l) < 0 ? 40 : INS.indexOf(e.l)); list.forEach((o) => { o.els = o.els.map((e, i) => [w(e), e.own ? '' : e.t, i, e]).sort((a, b) => a[0] - b[0] || (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0)).map((x) => x[3]); if (o.els.length) o.l = 'U'; });
  return list;
}
export const spEl = (e) => ({ k: e.t, kks: e.t, l: e.l, name: e.name, brand: e.brand, up: '', g: e.g, own: e.own, dis: e.dis, row: e.row });
export const spPar = (g, n) => { for (const [t, ps] of g) if (t === SG) for (const p of ps) if (p[0] === n) return p; return null; };
// Владелец с составом -> такая же модель, как у расчёта, но без моноблоков и блоков
export function spUnit(o) {
  const f = spPar(o.g, 'Расход воздуха'), h = spPar(o.g, 'Свободный напор') || spPar(o.g, 'Свободный напор, приток');
  return { sp: true, sg: o.g, file: o.file, row: o.row, name: o.t, title: o.name, brand: o.brand || o.name, type: o.name, own: o.own, unknown: [], lines: [{ dir: '', air: f && f[2] === 'м³/ч' ? toN(f[1]) : null, net: h && h[2] === 'Па' ? toN(h[1]) : null, side: '', mass: null, kw: null, chain: '', groups: [], mono: [{ pos: '', L: 0, W: 0, H: 0, h: 0, mass: null, blocks: [{ pos: '', bt: '', name: 'Состав', els: o.els.map(spEl), g: [] }] }] }] };
}
export const spSoloRec = (o) => ({ l: o.l, own: o.own, kks: o.t, name: o.name, brand: o.brand, g: o.g, row: o.row, file: o.file, from: o.file + ', строка ' + o.row });
export const blocksOf = (m) => m.lines.flatMap((l) => l.mono.flatMap((o) => o.blocks));
/* ---------- расчёт ложится на установку из спецификации ---------- */
// Две группы с одним названием не смешиваем: расчётная получает свою подпись
export const joinG = (a, b) => [...a, ...b.map(([t, p]) => [a.some((x) => x[0] === t) ? t + ' по расчёту' : t, p])];
// Точные данные приходят из расчёта: они заменяют характеристики спецификации, код и состав остаются
export function layM(o, calc) {
  const inv = new Map(o.els.filter((e) => calc.pair[e.t]).map((e) => [calc.pair[e.t], e])), base = spUnit(o), rest = o.els.filter((e) => !calc.pair[e.t]);
  const el = (c) => { const s = inv.get(c.k), up = c.up ? (inv.get(c.up) || {}).t || c.up : ''; return s ? { ...spEl(s), brand: c.brand, up, g: c.g || [], cg: true } : { ...c, up, calc: true }; };
  const lines = calc.m.lines.map((l) => ({ ...l, mono: l.mono.map((w) => ({ ...w, blocks: w.blocks.map((b) => ({ ...b, els: b.els.map(el) })) })) }));
  if (rest.length) lines[lines.length - 1].mono.push({ pos: '', L: 0, W: 0, H: 0, h: 0, mass: null, blocks: [{ pos: '', bt: '', name: 'Вне блоков, есть только в спецификации', els: rest.map(spEl), g: [] }] });
  return { ...base, brand: calc.m.brand || base.brand, sg: [], calc: calc.file, lines };
}
export const gv = (g, t, n) => { for (const [a, ps] of g || []) if (a === t) for (const p of ps) if (p[0] === n) return p; return null; };
// Что сравниваем: подпись, где лежит в спецификации, где в расчёте
export const CMP = {
  X: [['Холодопроизводительность', [SG, 'Холодопроизводительность'], ['Расчёт', 'Холодопроизводительность']]], N: [['Теплопроизводительность', [SG, 'Теплопроизводительность'], ['Расчёт', 'Теплопроизводительность']]],
  V: [['Расход воздуха', [SG, 'Расход воздуха'], ['Рабочая точка', 'Расход воздуха']], ['Напор в сеть', [SG, 'Свободный напор'], ['Параметры установки', 'Давление сети на выходе']], ['Потребляемая мощность', [EG, 'Мощность потребляемая'], ['Рабочая точка', 'Потребляемая мощность']]],
};
export const clsOf = (t) => (/(?:^|[^A-ZА-Я])([GMFEHU]\d{1,2})(?!\d)/.exec(t || '') || [])[1] || '';
export function cmpEl(s, c) { // [подпись, спецификация, расчёт, расходится]
  const f = (p) => (p && p[1] ? show1(p) + (p[2] ? ' ' + p[2] : '') : ''), out = [];
  if (s.l === 'F') { const a = (spPar(s.g, 'Класс очистки') || [])[1] || '', n = clsOf(s.name), b = (gv(c.g, 'Фильтр', 'Класс фильтрации') || [])[1] || '', v = a && n && a !== n ? a + ', а в названии ' + n : a || n; if (v || b) out.push(['Класс', v || 'не указан', b, !!(v && v !== b)]); }
  for (const [t, x, y] of CMP[s.l] || []) { const a = gv(s.g, ...x), b = gv(c.g, ...y); if (!a && !b) continue; out.push([t, f(a) || 'не указан', f(b) || 'не указан', !!(a && b && (toN(a[1]) !== toN(b[1]) || a[2] !== b[2]))]); }
  return out;
}
export const topC = (m) => blocksOf(m).flatMap((b) => b.els.filter((e) => !e.up).map((e) => ({ ...e, pos: b.pos })));
// Пары подбираются по виду: фильтры по классу, вентиляторы по расходу, остальное по порядку номеров
export function pairs(o, m, was) {
  const P = {}, C = topC(m), used = new Set(), put = (s, c) => { P[s.t] = c.k; used.add(c.k); }, S1 = o.els.filter((e) => !e.own);
  for (const s of S1) { const c = was && was[s.t] && C.find((x) => x.k === was[s.t] && x.l === s.l); if (c && !used.has(c.k)) put(s, c); }
  for (const s of S1) { if (P[s.t]) continue; const c = C.find((x) => !used.has(x.k) && x.l === s.l && (s.l === 'F' ? clsOf(gv(x.g, 'Фильтр', 'Класс фильтрации') ? gv(x.g, 'Фильтр', 'Класс фильтрации')[1] : '') === ((spPar(s.g, 'Класс очистки') || [])[1] || clsOf(s.name)) : s.l === 'V' ? toN((gv(x.g, 'Рабочая точка', 'Расход воздуха') || [])[1]) === toN((spPar(s.g, 'Расход воздуха') || [])[1]) : false)); if (c) put(s, c); }
  for (const s of S1) { if (P[s.t]) continue; const c = C.find((x) => !used.has(x.k) && x.l === s.l); if (c) put(s, c); }
  return P;
}
// Файл .xlsx читается прямо в окне программы
export async function xlsxRows(buf) {
  const D = new DataView(buf), B = new Uint8Array(buf), td = new TextDecoder(); let e = buf.byteLength - 22; while (e >= 0 && D.getUint32(e, true) !== 0x06054b50) e--; if (e < 0) throw new Error('Файл не читается: это не .xlsx или он повреждён');
  const F = {}; let p = D.getUint32(e + 16, true); for (let i = D.getUint16(e + 10, true); i > 0; i--) { const n = D.getUint16(p + 28, true); F[td.decode(B.subarray(p + 46, p + 46 + n))] = [D.getUint16(p + 10, true), D.getUint32(p + 20, true), D.getUint32(p + 42, true)]; p += 46 + n + D.getUint16(p + 30, true) + D.getUint16(p + 32, true); }
  const get = async (n) => { const f = F[n]; if (!f) return ''; const o = f[2] + 30 + D.getUint16(f[2] + 26, true) + D.getUint16(f[2] + 28, true), z = B.subarray(o, o + f[1]); return f[0] ? new Response(new Blob([z]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text() : td.decode(z); };
  const un = (t) => t.replace(/&(lt|gt|quot|apos|amp|#x?[\da-f]+);/gi, (m, k) => ({ lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' }[k] || String.fromCodePoint(k[1] === 'x' ? parseInt(k.slice(2), 16) : +k.slice(1)))), tx = (x) => un([...x.replace(/<rPh[\s\S]*?<\/rPh>/g, '').matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => m[1]).join(''));
  const SS = [...(await get('xl/sharedStrings.xml')).matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => tx(m[1])), out = [];
  for (const n of Object.keys(F).filter((x) => /^xl\/worksheets\/sheet\d+\.xml$/.test(x)).sort()) { const tb = []; for (const r of (await get(n)).matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) { const row = []; for (const c of r[1].matchAll(/<c\s([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) { const ref = /r="([A-Z]+)/.exec(c[1]), i = ref ? [...ref[1]].reduce((a, x) => a * 26 + x.charCodeAt(0) - 64, 0) - 1 : row.length, v = /<v>([\s\S]*?)<\/v>/.exec(c[2] || ''); row[i] = /t="s"/.test(c[1]) ? SS[+(v || [0, -1])[1]] || '' : /t="inlineStr"/.test(c[1]) ? tx(c[2] || '') : v ? un(v[1]) : ''; } tb.push(Array.from(row, (x) => x || '')); } out.push(tb); }
  return out.find((tb) => tb.slice(0, 40).some((r) => r.some((c) => /kks/i.test(c)))) || out[0] || [];
}
export const spFile = (n) => { const m = /(\d+\.\d+)/.exec(n); return 'Спецификация ' + (m ? m[1] : n.replace(/\.xlsx$/i, '')); };
