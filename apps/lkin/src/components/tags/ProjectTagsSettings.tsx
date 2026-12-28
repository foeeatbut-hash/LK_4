/** Теги проекта: ставить позже, сразу по правилу или сразу по списку из Excel. */
import React from 'react';
import { alike, CLASSES, count, DEEP, hasCyrillic, num, pad } from '../../../shared/tags/classes';
import type { TagModel } from '../../../shared/tags/model';
import { cellsOf, matchList, mergeList, partKey, partRule, readListTable, withProject } from '../../../shared/tags/projectTags';
import { KKS_PARTS, MAX_LIST, PROJECT_ONLY, TOP_PARTS, UNIT_KINDS, type ListLine, type PartRule, type ProjectTagRules } from '../../../shared/tags/settings';
import type { TagRow } from '../../../shared/tags/types';
import type { Draft } from './Settings';
import { useTags } from './state';

const Row = ({ name, children }: { name: string; children: React.ReactNode }) => <div className="row"><span className="cap">{name}</span>{children}</div>;
const Chip = ({ on, go, children, title }: { on: boolean; go: () => void; children: React.ReactNode; title?: string }) => <button type="button" className="c" aria-pressed={on} title={title} onClick={go}>{children}</button>;

export function ProjectTags({ d, after }: { d: Draft; after: TagModel }) {
  const { m } = useTags(), p = d.s.project, solo = !p.company, [rule, setRule] = React.useState(false);
  const up = (o: Partial<ProjectTagRules>) => d.set((s) => ({ ...s, project: { ...s.project, ...o } }));
  const brought = React.useMemo(() => after.rows.filter((r) => r.origin === 'src').length, [after]), code = m.prefix.slice(0, -1);
  const text = solo ? 'Тега компании в проекте нет. Кого нет в спецификации или списке, получает тег по правилу.'
    : { late: 'Главным остаётся тег компании, пока его не сопоставят с тегом проекта.', rule: 'Позиция получает тег проекта сразу, тег компании стоит под ним.', list: 'Тег из списка встаёт сразу, как только появится позиция, тег компании стоит под ним.' }[p.mode];
  const head = code ? <Row name="Начало тега"><Chip on={p.code} go={() => up({ code: true })}>С кодом {code}</Chip><Chip on={!p.code} go={() => up({ code: false })}>Без кода проекта</Chip></Row> : null;
  const showRule = p.mode === 'rule' || p.mode === 'list' && rule;
  return <><span className="mut">{text}</span><div className="tg-form">
    <Row name="Теги в проекте"><Chip on={!solo} go={() => up({ company: true })}>Тег компании и тег проекта</Chip><Chip on={solo} go={() => { if (!solo) up(p.mode === 'late' ? PROJECT_ONLY : { company: false }); }}>Только тег проекта</Chip></Row>
    <Row name="Когда ставить">{!solo && <Chip on={p.mode === 'late'} go={() => up({ mode: 'late' })}>Сопоставить позже</Chip>}<Chip on={p.mode === 'rule'} go={() => up({ mode: 'rule' })}>Сразу, по правилу</Chip><Chip on={p.mode === 'list'} go={() => up({ mode: 'list' })}>Сразу, по списку</Chip></Row>
    {(p.mode !== 'late' || brought > 0) && head}
    {brought > 0 && <Row name="Уже с тегом"><span>Пришли вместе с позицией: {num(brought)}{p.mode === 'late' ? '' : '. Правило работает для остальных'}</span></Row>}
    {p.mode === 'list' && (rule ? <div><button type="button" className="b" onClick={() => setRule(false)}>Вернуться к списку</button></div>
      : <Row name="Кого нет в списке">{!solo && <Chip on={!p.rest} go={() => up({ rest: false })}>Только тег компании</Chip>}<Chip on={solo || p.rest} go={() => up({ rest: true })}>Тег проекта по правилу</Chip><button type="button" className="b" disabled={!solo && !p.rest} onClick={() => setRule(true)}>Настроить правило</button></Row>)}
    {showRule ? <Rules p={p} up={up} after={after} /> : p.mode === 'list' ? <List p={p} d={d} after={after} /> : null}
  </div></>;
}

function Rules({ p, up, after }: { p: ProjectTagRules; up: (o: Partial<ProjectTagRules>) => void; after: TagModel }) {
  const solo = !p.company, kks = p.partSep === '_' && p.unit === 'file', [all, setAll] = React.useState(false);
  const stat = React.useMemo(() => { const at = new Map<string, { n: number; first?: TagRow }>(); for (const r of after.rows) { const k = partKey(r); if (!k) continue; const x = at.get(k) ?? { n: 0 }; at.set(k, x); if (r.origin === 'rule') { x.n++; if (!x.first || r.code < x.first.code) x.first = r; } } return at; }, [after]);
  const keys = [...Object.keys(TOP_PARTS), ...Object.keys(CLASSES).filter((l) => l !== 'U' && l !== 'Z')].filter((k) => TOP_PARTS[k] || all || stat.has(k) || p.parts[k]);
  const set = (k: string, o: Partial<PartRule>) => up({ parts: { ...p.parts, [k]: { ...p.parts[k], ...o } } }), filter = partRule(p, 'F');
  return <>
    <Row name="Готовая схема"><Chip on={!kks} go={() => up({ unit: 'num', partSep: '-', parts: {} })}>AS-001-V01</Chip><Chip on={kks} go={() => up({ unit: 'file', partSep: '_', parts: KKS_PARTS })}>KKS: 20SAD60AH001_KT10</Chip></Row>
    <Row name="Тег установки"><Chip on={p.unit === 'num'} go={() => up({ unit: 'num' })}>Свой номер</Chip><Chip on={p.unit === 'file'} go={() => up({ unit: 'file' })}>Обозначение из расчёта</Chip></Row>
    <Row name="Вид номера">{['-', '.', ''].map((x) => <Chip key={x} on={p.sep === x} go={() => up({ sep: x })}>AS{x}001</Chip>)}<span style={{ width: 12 }} />{['-', '_', '.'].map((x) => <Chip key={x} on={p.partSep === x} go={() => up({ partSep: x })}>установка{x}{filter.letters}{pad(filter.from, filter.digits)}</Chip>)}</Row>
    <div className="box" style={{ overflowX: 'auto' }}><table className="tb"><thead><tr>{['Элемент', 'Буквы', 'Начать с', 'Шаг', 'Цифр', 'Нумерация', 'Тег проекта', ...(solo ? [] : ['Тег компании']), 'Получат'].map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead><tbody>
      {keys.map((k) => { const r = partRule(p, k), top = !!TOP_PARTS[k], file = !!UNIT_KINDS[k] && p.unit === 'file', name = TOP_PARTS[k]?.name ?? CLASSES[k][0], off = !r.on, x = stat.get(k), first = `${r.letters}${pad(r.from, r.digits)}`;
        const pickNumber = (key: 'step' | 'digits', label: string, list: number[]) => <select className="f" style={{ width: 62 }} disabled={off} aria-label={`${name}, ${label}`} value={r[key]} onChange={(e) => set(k, { [key]: Number(e.target.value) })}>{list.map((n) => <option key={n}>{n}</option>)}</select>;
        return <tr key={k}><td><label className="row" style={{ flexWrap: 'nowrap' }}><input type="checkbox" style={{ accentColor: 'var(--flux-accent)' }} checked={r.on} onChange={() => set(k, { on: !r.on })} />{name}</label></td>
          {file ? <td colSpan={5} className="mut">Обозначение из расчёта</td> : <>
            <td><input className="f mono" style={{ width: 66 }} disabled={off} aria-label={`${name}, буквы`} value={r.letters} onChange={(e) => { const v = e.target.value.toUpperCase(); if (/^-?[A-Z]{0,4}$/.test(v)) set(k, { letters: v }); }} /></td>
            <td><input className="f mono" style={{ width: 66 }} disabled={off} inputMode="numeric" aria-label={`${name}, первый номер`} value={r.from || ''} onChange={(e) => set(k, { from: Number(e.target.value.replace(/\D/g, '').slice(0, 4)) })} /></td>
            <td>{pickNumber('step', 'шаг', [1, 5, 10])}</td><td>{pickNumber('digits', 'цифр', [1, 2, 3, 4])}</td>
            <td>{top ? 'По всему проекту' : <select className="f" style={{ width: 184 }} disabled={off} aria-label={`${name}, нумерация`} value={r.whole ? 'all' : 'in'} onChange={(e) => set(k, { whole: e.target.value === 'all' })}><option value="in">Внутри своего агрегата</option><option value="all">По всему проекту</option></select>}</td></>}
          <td className="mono" style={{ whiteSpace: 'nowrap' }}>{off ? '' : x?.first?.proj ?? (file || !r.letters ? '' : top || r.whole ? `${p.code ? after.prefix : ''}${r.letters}${p.sep}${pad(r.from, r.digits)}` : `…${p.partSep === '_' && DEEP.has(k) ? '-' : p.partSep}${first}`)}</td>
          {!solo && <td className="mono mut" style={{ whiteSpace: 'nowrap' }}>{off || !x?.first ? '' : after.own(x.first.code)}</td>}<td>{off ? '' : x?.n ?? 0}</td></tr>; })}
    </tbody></table></div>
    {!all && <div><button type="button" className="b" onClick={() => setAll(true)}>Показать все типы</button></div>}
  </>;
}

type Fate = 'ok' | 'order' | 'wait' | 'bad';
function List({ p, d, after }: { p: ProjectTagRules; d: Draft; after: TagModel }) {
  const solo = !p.company, L = p.list, [msg, setMsg] = React.useState(''), [flt, setFlt] = React.useState<Fate | ''>(''), [find, setFind] = React.useState(''), [open, setOpen] = React.useState<ReadonlySet<string>>(new Set()), [lim, setLim] = React.useState(50), [busy, setBusy] = React.useState(false);
  const list = (f: (l: ListLine[]) => ListLine[]) => d.set((s) => ({ ...s, project: { ...s.project, list: f(s.project.list).slice(0, MAX_LIST) } }));
  const { fate, kids, sum } = React.useMemo(() => {
    const found = matchList(after.rows, after.settings, after.prefix), seen = new Map<string, number>(), tag = (a: ListLine) => withProject(p, a.tag, after.prefix);
    const fate = new Map<ListLine, [Fate, string]>(), kids = new Map<string, number[]>(), sum: Record<Fate, number> = { ok: 0, order: 0, wait: 0, bad: 0 };
    for (const a of L) { const t = tag(a); if (t) seen.set(t, (seen.get(t) ?? 0) + 1); }
    L.forEach((a, i) => {
      // Строку только что изменили, расчёт для неё догоняет ввод
      const t = tag(a), v = found.get(a) ?? { waits: true }, r = v.row, on = r && !solo ? ` на ${after.own(r.code)}` : '';
      const x: [Fate, string] = !t ? ['bad', 'Впишите тег'] : hasCyrillic(t) ? ['bad', 'В теге русские буквы'] : seen.get(t)! > 1 ? ['bad', 'Тег повторяется'] : v.waits ? ['wait', 'Ждёт загрузки'] : !r ? ['bad', v.problem ?? 'Не нашлось']
        : r.proj === t ? v.byOrder ? ['order', solo ? 'Встанет по порядку' : `По порядку${on}`] : ['ok', `Встанет${on}`] : r.state === 'out' ? ['bad', 'Не встанет, тег уже выдан'] : r.proj ? ['bad', `Не встанет, там ${r.proj}`] : ['bad', 'Не встанет, такой тег уже есть'];
      fate.set(a, x); sum[x[0]]++;
      if (a.parent) { const k = kids.get(a.parent); if (k) k.push(i); else kids.set(a.parent, [i]); }
    });
    return { fate, kids, sum };
  }, [L, after, p, solo]);
  const q = alike(find.trim()), pass = (a: ListLine) => (!flt || fate.get(a)![0] === flt) && (!q || alike(`${a.tag} ${a.name} ${a.unit}`).includes(q)), tops = new Set(L.filter((a) => !a.parent).map((a) => a.tag)), groups: Array<[number, number[]]> = [];
  L.forEach((a, i) => { if (a.parent && tops.has(a.parent)) return; const k = (kids.get(a.tag) ?? []).filter((j) => pass(L[j])); if (pass(a) || k.length) groups.push([i, k]); });

  const add = (rows: ListLine[], from: string) => { setMsg(rows.length ? `${from}: ${count(rows.length, 'строка', 'строки', 'строк')}` : 'Тегов в таблице не нашлось'); if (rows.length) list((l) => mergeList(l, rows)); };
  const load = async (files: File[]) => {
    setBusy(true);
    for (const f of files) try {
      if (/\.xlsx?$/i.test(f.name)) { const X = await import('xlsx'), wb = X.read(await f.arrayBuffer()); add(wb.SheetNames.flatMap((s) => readListTable(X.utils.sheet_to_json(wb.Sheets[s], { header: 1, raw: false, defval: '' }))), f.name); } else add(readListTable(cellsOf(await f.text())), f.name);
    } catch { setMsg(`${f.name}: не прочитан. Сохраните его как .xlsx и повторите`); }
    setBusy(false);
  };
  const edit = (i: number, o: Partial<ListLine>) => list((l) => l.map((a, j) => (j === i ? { ...a, ...o } : o.tag !== undefined && a.parent && a.parent === l[i].tag ? { ...a, parent: o.tag } : a)));
  const drop = (i: number) => list((l) => { const t = !l[i].parent && l[i].tag; return l.filter((a, j) => j !== i && !(t && a.parent === t)); });
  const input = (i: number, k: 'tag' | 'unit' | 'part', w: number, label: string) => <input className="f mono" style={{ width: w }} aria-label={`${label}, строка ${i + 1}`} value={L[i][k]} onChange={(e) => edit(i, { [k]: k === 'unit' ? e.target.value : e.target.value.toUpperCase() })} />;
  const flip = (t: string) => setOpen((o) => { const n = new Set(o); if (!n.delete(t)) n.add(t); return n; });
  const line = (i: number, sub: boolean) => {
    const a = L[i], [st, text] = fate.get(a)!, mine = sub ? [] : kids.get(a.tag) ?? [], bad = mine.filter((j) => fate.get(L[j])![0] === 'bad').length, on = open.has(a.tag);
    return <tr key={i} title={st === 'order' ? 'Таких в установке несколько, тег встаёт по порядку номеров. Другую позицию можно вписать в «Внутри», например F02' : undefined}>
      <td><div className="row" style={{ flexWrap: 'nowrap', gap: 4, paddingLeft: sub ? 26 : 0 }}>{sub ? null : mine.length ? <button type="button" className="ib s" aria-expanded={on} aria-label={`Состав ${a.tag}`} onClick={() => flip(a.tag)}>{on ? '▾' : '▸'}</button> : <span style={{ width: 22, flex: 'none' }} />}{input(i, 'tag', sub ? 178 : 200, 'Тег проекта')}</div></td>
      <td>{a.name}</td><td>{!sub && input(i, 'unit', 190, 'Установка в расчёте')}</td><td className={!sub && bad ? 'bad' : ''} style={{ whiteSpace: 'nowrap' }}>{mine.length ? `${mine.length}${bad ? `, не сошлось ${bad}` : ''}` : input(i, 'part', 78, 'Элемент')}</td>
      <td className={st === 'bad' ? 'bad' : ''} style={{ whiteSpace: 'nowrap' }}>{text}</td><td style={{ width: 1 }}><button type="button" className="ib s" aria-label={`Убрать строку ${i + 1}`} onClick={() => drop(i)}>×</button></td></tr>;
  };
  const body = groups.slice(0, lim).flatMap(([i, k]) => [line(i, false), ...(open.has(L[i].tag) || (flt || q) && k.length && !pass(L[i]) ? k.map((j) => line(j, true)) : [])]);
  return <>
    <Row name="Добавить">
      <label className="b" style={{ position: 'relative', overflow: 'hidden' }}>Файл Excel<input type="file" accept=".xlsx,.xls,.csv,.txt" multiple disabled={busy} aria-label="Файл Excel со списком тегов" style={{ position: 'absolute', inset: 0, opacity: 0, cursor: 'pointer' }} onChange={(e) => { const f = [...(e.target.files ?? [])]; e.target.value = ''; void load(f); }} /></label>
      <textarea className="f" rows={1} style={{ width: 214, paddingTop: 3, resize: 'none' }} aria-label="Вставить строки из Excel" placeholder="или вставьте строки из Excel" value="" onChange={(e) => add(readListTable(cellsOf(e.target.value)), 'Вставлено')} />
      <button type="button" className="b" onClick={() => { setFlt(''); setFind(''); list((l) => [{ tag: '', unit: '', part: '', name: '' }, ...l]); }}>Строка</button>
      <button type="button" className="b" disabled={!L.length} onClick={() => { setMsg(''); list(() => []); }}>Очистить</button><span className="mut" role="status">{busy ? 'Читаю…' : msg}</span></Row>
    {!!L.length && <Row name="Показать">{([['', 'Все', L.length], ['ok', 'Встанут', sum.ok], ['order', 'Сверить порядок', sum.order], ['wait', 'Ждут загрузки', sum.wait], ['bad', 'Нужно решить', sum.bad]] as const).map((f) => <Chip key={f[0]} on={flt === f[0]} go={() => { setFlt(f[0]); setLim(50); }}>{f[1]} {num(f[2])}</Chip>)}<input type="search" className="f" style={{ width: 170 }} aria-label="Найти в списке" placeholder="Найти" value={find} onChange={(e) => { setFind(e.target.value); setLim(50); }} /></Row>}
    {!!L.length && <div className="box" style={{ overflowX: 'auto' }}><table className="tb"><thead><tr>{['Тег проекта', 'Наименование', 'Установка в расчёте', 'Внутри', 'Что будет', ''].map((h, i) => <th key={i} scope="col">{h}</th>)}</tr></thead><tbody>{body}</tbody></table></div>}
    {groups.length > lim && <div><button type="button" className="b" onClick={() => setLim(lim + 100)}>Показать ещё, осталось {num(groups.length - lim)}</button></div>}
  </>;
}
