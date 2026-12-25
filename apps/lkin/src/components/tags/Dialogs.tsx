/** Окна «Ещё»: выгрузка, сопоставление, проверка, перетегирование, журнал. */
import React from 'react';
import { alike, count, tagsWord } from '../../../shared/tags/classes';
import { canApprove, checkTags } from '../../../shared/tags/checks';
import { withProject } from '../../../shared/tags/projectTags';
import { renumberUnit } from '../../../shared/tags/renumber';
import type { TagRow } from '../../../shared/tags/types';
import type { TagLogLine } from '../../../shared/tags/wire';
import { copyAsTable } from '../../lib/copyTable';
import { saveNewFile } from '../../lib/officeFiles';
import { tagCall, tagUrl } from '../../store/projectTags';
import { useWindowStore } from '../../store/windowStore';
import { Btn, Dialog } from '../ui';
import { columnsOf } from './look';
import { useTags } from './state';

const Table = ({ heads, children }: { heads: string[]; children: React.ReactNode }) => <div className="box"><table className="tb"><thead><tr>{heads.map((h, i) => <th key={i} scope="col">{h}</th>)}</tr></thead><tbody>{children}</tbody></table></div>;
const useClose = () => { const { set } = useTags(); return () => set({ panel: '', retag: [] }); };
const byCode = (a: TagRow, b: TagRow) => (a.code < b.code ? -1 : 1);

type Kind = 'xlsx' | 'copy' | 'kit' | 'json';
const KINDS: Record<Kind, [string, string]> = { xlsx: ['Файл Excel', 'Сохранить'], copy: ['Скопировать таблицей', 'Скопировать'], kit: ['Выдать проектировщику', 'Выдать и сохранить'], json: ['JSON для Екуба', 'Сохранить'] };
export function ExportDialog() {
  const t = useTags(), { m, s, set, prefs, setPrefs, board, partial } = t, close = useClose(), [kind, setKind] = React.useState<Kind>('xlsx'), [busy, setBusy] = React.useState(false), [bad, setBad] = React.useState('');
  const all = columnsOf(m), cols = all.filter((c) => prefs.exportCols.includes(c[0])), use = cols.length ? cols : all.slice(0, 1);
  const rows = (s.hand.length ? s.hand.flatMap((id) => m.byId.get(id) ?? []) : t.rows).filter((r) => r.state !== 'void').sort(byCode);
  const drafts = rows.filter((r) => r.state === 'draft'), ready = drafts.filter((r) => canApprove(r, m.solo)), asks = rows.filter((r) => r.question).length, kit = kind === 'kit', stop = !rows.length || kit && asks > 0 || busy || t.busy;
  const flip = (f: (typeof all)[number][0]) => { const now = use.map((c) => c[0]), n = now.includes(f) ? now.filter((x) => x !== f) : [...now, f]; if (n.length) setPrefs({ exportCols: n }); };

  const go = async (approve: boolean) => {
    setBusy(true); setBad('');
    try {
      const ids = rows.map((r) => r.id);
      let out = rows;
      if (approve && !kit && !await t.run({ kind: 'approve', ids: ready.map((r) => r.id) })) return;
      if (approve) { const up = new Set(ready.map((r) => r.id)); out = rows.map((r) => (up.has(r.id) ? { ...r, state: 'ok' as const } : r)); }
      if (kit) out = out.filter((r) => r.state !== 'draft').map((r) => ({ ...r, state: 'out' as const }));
      const table = out.map((r) => Object.fromEntries(use.map((c) => [c[1], m.value(r, c[0])]))), heads = use.map((c) => c[1]);
      let note = '', href = '';
      if (kind === 'copy') { if (!await copyAsTable(table, heads)) throw new Error('Не удалось скопировать. Нажмите ещё раз.'); note = `Скопировано: ${tagsWord(out.length)}`; } else {
        // Файл пишется до выдачи: если место недоступно, номера не закрепятся зря
        const name = `Теги${m.prefix ? ` ${m.prefix.slice(0, -1)}` : ''}${kit ? ' выдача' : ''}`;
        const bytes = kind === 'json' ? new TextEncoder().encode(JSON.stringify(out.map((r) => ({ tag: m.main(r), companyTag: m.solo ? null : m.own(r.code), parent: m.value(r, 'parent') || null, name: m.name(r), type: m.value(r, 'type'), brand: r.brand, spec: r.spec, draft: r.state === 'draft' })), null, 2)) : await sheet(table, heads);
        const file = await saveNewFile(bytes, `${name}.${kind === 'json' ? 'json' : 'xlsx'}`);
        note = `${file.said}. Внутри ${tagsWord(out.length)}`; if (kind !== 'json') href = file.href ?? '';
      }
      if (kit && !await t.run({ kind: 'issue', ids, drafts: approve })) return;
      set({ panel: '', hand: [], note: kit ? `Выдано проектировщику. ${note}` : note });
      if (href) useWindowStore.getState().open(href);
    } catch (e) { setBad((e as Error).message); } finally { setBusy(false); }
  };
  const warn = drafts.length > 0 && kind !== 'json' && !(kit && asks);
  return <Dialog title={`${s.hand.length ? 'Выгрузить взятые теги' : partial ? 'Выгрузить только то, что показано' : 'Выгрузить все теги'}: ${rows.length}`} width="max-w-4xl" busy={busy} onClose={close}
    footer={<>{warn && board.canEdit && ready.length > 0 && <Btn disabled={stop} onClick={() => void go(true)}>{kit ? 'Утвердить черновики и выдать' : 'Утвердить и продолжить'}</Btn>}<Btn tone="primary" disabled={stop || kit && !rows.some((r) => r.state === 'ok')} onClick={() => void go(false)}>{kit && drafts.length ? 'Выдать только утверждённые' : KINDS[kind][1]}</Btn></>}>
    <div className="tg tg-dlg">
      <div className="row">{(Object.keys(KINDS) as Kind[]).filter((k) => k !== 'kit' || board.canEdit).map((k) => <button key={k} type="button" className="c" aria-pressed={kind === k} onClick={() => setKind(k)}>{KINDS[k][0]}</button>)}</div>
      {kind !== 'json' && <div className="row"><span className="cap">Столбцы</span>{all.map((c) => <button key={c[0]} type="button" className="c" aria-pressed={use.includes(c)} onClick={() => flip(c[0])}>{c[1]}</button>)}</div>}
      <div className={warn || bad || kit && asks ? 'ask' : 'mut'} role="status" style={{ minHeight: 20 }}>{bad || (kit && asks ? `Сначала ответьте на вопросы: ${asks}. Они перечислены в «Проверке».` : warn ? `Среди них ${count(drafts.length, 'черновик', 'черновика', 'черновиков')}, номера ещё могут измениться.${kit ? ' Выданные номера закрепятся навсегда.' : ''}` : kit ? 'Выданные номера закрепятся навсегда.' : kind === 'json' && drafts.length ? `Черновиков ${drafts.length}, в файле они помечены.` : rows.length > 9 ? 'Показаны первые 9 строк.' : '')}</div>
      <Table heads={use.map((c) => c[1])}>{rows.slice(0, 9).map((r) => <tr key={r.id}>{use.map((c) => <td key={c[0]} className={['main', 'code', 'old', 'parent'].includes(c[0]) ? 'mono' : ''}>{m.value(r, c[0])}</td>)}</tr>)}</Table>
    </div>
  </Dialog>;
}
async function sheet(rows: Array<Record<string, string>>, heads: string[]): Promise<Uint8Array> {
  const X = await import('xlsx'), ws = X.utils.json_to_sheet(rows, { header: heads }), wb = X.utils.book_new();
  ws['!cols'] = heads.map((h) => ({ wch: Math.min(60, Math.max(h.length, ...rows.slice(0, 500).map((r) => (r[h] ?? '').length)) + 2) }));
  ws['!autofilter'] = { ref: X.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: rows.length, c: heads.length - 1 } }) };
  X.utils.book_append_sheet(wb, ws, 'Теги');
  return new Uint8Array(X.write(wb, { type: 'array', bookType: 'xlsx' }));
}

/** Установки, у которых есть обозначение из расчёта, но ещё нет тега проекта */
export function MatchDialog() {
  const t = useTags(), { m, board } = t, close = useClose(), [text, setText] = React.useState<Record<string, string>>({}), [find, setFind] = React.useState('');
  const tag = (r: TagRow) => withProject(m.settings.project, r.nick, m.prefix), used = new Map(m.rows.filter((r) => r.proj).map((r) => [r.proj, r]));
  const list = m.rows.filter((r) => r.state !== 'void' && r.state !== 'out' && !r.proj && !r.code.includes('-')).sort(byCode), q = alike(find.trim()), seen = list.filter((r) => !q || alike(`${r.nick} ${m.own(r.code)} ${m.name(r)}`).includes(q));
  const want = (r: TagRow) => (text[r.id] ?? (r.nick ? tag(r) : '')).trim(), twice = new Map<string, number>();
  for (const r of list) { const w = want(r); if (w) twice.set(w, (twice.get(w) ?? 0) + 1); }
  const problem = (r: TagRow) => { const w = want(r); return !w ? 'Впишите тег' : /[А-ЯЁ]/i.test(w) ? 'В теге русские буквы' : used.has(w) ? `Уже стоит на ${m.own(used.get(w)!.code)}` : twice.get(w)! > 1 ? 'Повторяется в списке' : ''; };
  const ready = list.filter((r) => !problem(r)), give = (rows: TagRow[]) => t.run({ kind: 'match', pairs: rows.map((r) => ({ id: r.id, tag: want(r) })) });
  return <Dialog title="Сопоставить с тегами проекта" width="max-w-4xl" busy={t.busy} onClose={close} footer={<Btn tone="primary" disabled={!ready.length || t.busy || !board.canEdit} onClick={() => void give(ready)}>Подтвердить готовые: {ready.length}</Btn>}>
    <div className="tg tg-dlg">
      <div className="row" style={{ justifyContent: 'space-between' }}><span className="mut">Обозначение установки берётся из расчёта. Осталось сопоставить: {list.length}</span><input type="search" className="f" style={{ width: 220 }} aria-label="Найти установку" placeholder="Найти" value={find} onChange={(e) => setFind(e.target.value)} /></div>
      <Table heads={['Тег компании', 'Обозначение', 'Что это', 'Тег проекта', '', '']}>{seen.slice(0, 200).map((r) => { const p = problem(r); return <tr key={r.id}><td className="mono">{m.own(r.code)}</td><td>{r.nick}</td><td>{m.name(r)}</td><td><input className="f mono" style={{ width: 210 }} aria-label={`Тег проекта для ${m.own(r.code)}`} value={text[r.id] ?? (r.nick ? tag(r) : '')} onChange={(e) => setText({ ...text, [r.id]: e.target.value.toUpperCase() })} /></td><td className="bad">{p}</td><td><button type="button" className="b s" disabled={!!p || t.busy || !board.canEdit} onClick={() => void give([r])}>Подтвердить</button></td></tr>; })}
        {!seen.length && <tr><td colSpan={6}>{list.length ? 'Ничего не найдено' : 'Все установки сопоставлены'}</td></tr>}</Table>
      {seen.length > 200 && <span className="mut">Показаны первые 200, остальные найдутся поиском.</span>}
    </div>
  </Dialog>;
}

export function CheckDialog() {
  const { m, goTo, board, partial } = useTags(), close = useClose(), list = React.useMemo(() => checkTags(m), [m]), errors = list.filter((i) => i.error).length, [kind, setKind] = React.useState<'' | 'e' | 'w'>('');
  const shown = list.filter((i) => !kind || (kind === 'e') === i.error);
  return <Dialog title="Проверка" width="max-w-4xl" onClose={close}><div className="tg tg-dlg">
    <span className="mut">{[partial ? 'Проверен весь проект.' : '', board.waiting ? `Тег обещали дать позже: ${count(board.waiting, 'позиция', 'позиции', 'позиций')}, это делают в «Оборудовании».` : '', errors ? 'С ошибкой позицию выдать нельзя.' : list.length ? 'Ошибок нет, предупреждения выдаче не мешают.' : board.waiting ? 'К остальным замечаний нет.' : 'Замечаний нет, всё можно выдавать.'].filter(Boolean).join(' ')}</span>
    {!!list.length && <div className="row">{([['', 'Все', list.length], ['e', 'Ошибки', errors], ['w', 'Предупреждения', list.length - errors]] as const).map((k) => <button key={k[0]} type="button" className="c" aria-pressed={kind === k[0]} onClick={() => setKind(k[0])}>{k[1]} {k[2]}</button>)}</div>}
    {!!list.length && <Table heads={['', 'Тег', 'Что это', 'Что не так', '']}>{shown.slice(0, 300).map((i, n) => <tr key={n}><td className={i.error ? 'bad' : ''}>{i.error ? 'Ошибка' : 'Предупреждение'}</td><td className="mono">{m.main(i.row)}</td><td>{m.name(i.row)}</td><td>{i.text}</td><td><button type="button" className="b s" onClick={() => goTo(i.row)}>Показать</button></td></tr>)}</Table>}
    {shown.length > 300 && <span className="mut">Показаны первые 300 из {shown.length}.</span>}
  </div></Dialog>;
}

export function RetagDialog() {
  const t = useTags(), { m, s, board } = t, close = useClose();
  const plans = React.useMemo(() => s.retag.map((u) => ({ u, plan: renumberUnit(m.units.get(u) ?? [], u, m.settings.changes) })), [m, s.retag]), some = plans.filter((p) => p.plan.changed), lines = some.flatMap(({ u, plan }) => plan.lines.map((l, i) => ({ ...l, u, first: !i })));
  return <Dialog title="Перетегировать по ходу воздуха" width="max-w-4xl" busy={t.busy} onClose={close}
    footer={<>{board.undo > 0 && <Btn disabled={t.busy} onClick={() => void t.run({ kind: 'undo' })}>Отменить последнее</Btn>}<Btn tone="primary" disabled={!some.length || t.busy} onClick={() => void t.run({ kind: 'renumber', units: some.map((p) => p.u) }).then((ok) => { if (ok) close(); })}>Перетегировать установок: {some.length}</Btn></>}>
    <div className="tg tg-dlg"><span className="mut">{some.length ? `Взято установок ${plans.length}, порядок меняется у ${some.length}. Остальные установки проекта не меняются, прежние коды находит поиск.` : 'Номера уже стоят по порядку или закреплены выдачей, менять нечего.'}</span>
      {!!lines.length && <Table heads={['Установка', 'Что меняется', 'Было', 'Станет']}>{lines.slice(0, 300).map((l, i) => <tr key={i}><td className="mono">{l.first ? m.own(l.u) : ''}</td><td>{l.name}</td><td className="mono">{l.was}</td><td className="mono">{l.now}</td></tr>)}</Table>}</div>
  </Dialog>;
}

export function LogDialog() {
  const { projectId, m, goTo, board } = useTags(), close = useClose(), [lines, setLines] = React.useState<TagLogLine[] | null>(null), [bad, setBad] = React.useState('');
  React.useEffect(() => { let on = true; tagCall<{ lines: TagLogLine[] }>(tagUrl(projectId, '/log')).then((d) => { if (on) { setLines(d.lines); setBad(''); } }, (e) => { if (on) setBad(e.message); }); return () => { on = false; }; }, [projectId, board]);
  return <Dialog title="Журнал" width="max-w-4xl" onClose={close}><div className="tg tg-dlg">
    {bad ? <span role="alert">{bad}</span> : !lines ? <span className="mut">Загружаю…</span> : !lines.length ? <span className="mut">Записей пока нет</span>
      : <Table heads={['Когда', 'Кто', 'Тег', 'Что сделано']}>{lines.map((l) => { const r = m.byId.get(l.tagId); return <tr key={l.id}><td style={{ whiteSpace: 'nowrap' }}>{new Date(l.at).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' })}</td><td>{l.who}</td><td className="mono">{r ? <button type="button" className="b s" onClick={() => goTo(r)}>{l.tag}</button> : l.tag}</td><td>{l.what}</td></tr>; })}</Table>}
  </div></Dialog>;
}
