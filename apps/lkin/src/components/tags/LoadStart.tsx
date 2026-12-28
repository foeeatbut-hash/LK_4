/** Первый шаг загрузки: скачать шаблон, отдать файл, отменить прошлую загрузку. */
import React from 'react';
import type { LoadNote, UndoCount } from '../../../shared/tags/excel';
import { base64ToBytes } from '../../lib/windowsFiles';
import { saveNewFile } from '../../lib/officeFiles';
import { tagCall, tagUrl, writeTagLoad } from '../../store/projectTags';
import { useWindowStore } from '../../store/windowStore';
import { useTags } from './state';

/** Положить присланный сервером файл и открыть его; возвращает слова о том, куда он лёг */
export async function saveReceived(file: string, name: string): Promise<string> {
  const made = await saveNewFile(base64ToBytes(file), name);
  if (made.href) useWindowStore.getState().open(made.href);
  return made.said;
}

type Scope = 'all' | 'empty' | 'pick';
export function LoadStart({ reading, bad, take }: { reading: boolean; bad: string; take: (f: File) => void }) {
  const { projectId, rows, partial } = useTags();
  const pick = React.useMemo(() => [...new Set(rows.filter((r) => r.state !== 'void' && r.pos).map((r) => r.pos))], [rows]);
  const [scope, setScope] = React.useState<Scope>('all'), [busy, setBusy] = React.useState(false), [said, setSaid] = React.useState(''), [over, setOver] = React.useState(false), input = React.useRef<HTMLInputElement>(null);
  const use: Scope = scope === 'pick' && !partial ? 'all' : scope;
  const download = async () => {
    setBusy(true); setSaid('');
    try {
      const d = await tagCall<{ name: string; file: string }>(tagUrl(projectId, '/load/template'), 'POST', { scope: use, ...(use === 'pick' ? { pick } : {}) });
      setSaid(await saveReceived(d.file, d.name));
    } catch (e) { setSaid((e as Error).message); } finally { setBusy(false); }
  };
  const scopes: Array<[Scope, string]> = [['all', 'Весь проект'], ['empty', 'Только без тега'], ...(partial ? [['pick', `Что сейчас на экране (${pick.length})`] as [Scope, string]] : [])];

  return <>
    <div style={{ display: 'flex', gap: 16 }}>
      <fieldset style={{ display: 'grid', alignContent: 'start', gap: 4, width: 280, flex: 'none', margin: 0, padding: 0, border: 0 }}>
        <legend className="mut">Скачать шаблон</legend>
        {scopes.map(([k, text]) => <label key={k} className="row"><input type="radio" name="tg-load-scope" checked={use === k} onChange={() => setScope(k)} />{text}</label>)}
        <div className="row"><button type="button" className="b" disabled={busy} onClick={() => void download()}>Скачать</button></div>
        <span className="mut sm" role="status" style={{ minHeight: 32 }}>{said}</span>
      </fieldset>
      <button type="button" className="tg-drop" data-over={over} disabled={reading} onClick={() => input.current?.click()}
        onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); setOver(true); }} onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); e.stopPropagation(); setOver(false); const f = e.dataTransfer.files[0]; if (f && !reading) take(f); }}>
        <span>{reading ? 'Проверяю файл…' : 'Перетащите заполненный файл или выберите'}</span>
        <span className="mut sm">.xlsx до 20 МБ</span>
        <span className="bad" role="alert">{bad}</span>
      </button>
      <input ref={input} type="file" accept=".xlsx" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) take(f); }} />
    </div>
    <History />
  </>;
}

const counts = (n: LoadNote) => [n.changed ? `изменено ${n.changed}` : '', n.made ? `новых ${n.made}` : '', n.cleared ? `снято ${n.cleared}` : ''].filter(Boolean).join(', ');
/** Отмена в два шага: сначала сервер говорит, что вернётся */
function History() {
  const { projectId, set } = useTags();
  const [list, setList] = React.useState<LoadNote[] | null>(null), [bad, setBad] = React.useState(''), [version, setVersion] = React.useState(0);
  const [ask, setAsk] = React.useState<{ id: string; count?: UndoCount; error?: string } | null>(null), [busy, setBusy] = React.useState(false);
  React.useEffect(() => {
    let on = true;
    tagCall<{ list: LoadNote[] }>(tagUrl(projectId, '/load')).then((d) => { if (on) { setList(d.list); setBad(''); } }, (e: Error) => { if (on) setBad(e.message); });
    return () => { on = false; };
  }, [projectId, version]);
  const look = async (id: string, error = '') => {
    setAsk({ id, error });
    try { const count = await tagCall<UndoCount>(tagUrl(projectId, `/load/${encodeURIComponent(id)}/undo`)); setAsk((x) => (x?.id === id ? { id, count, error } : x)); }
    catch (e) { setAsk((x) => (x?.id === id ? { id, error: (e as Error).message } : x)); }
  };
  const undo = async (id: string, count: UndoCount) => {
    setBusy(true);
    try {
      const r = await writeTagLoad(projectId, `/load/${encodeURIComponent(id)}/undo`, count);
      set({ note: r.note }); setAsk(null); setVersion((v) => v + 1);
    } catch (e) { await look(id, (e as Error).message); } finally { setBusy(false); }
  };

  return <>
    <span className="mut">Прошлые загрузки</span>
    <div className="box">
      {bad ? <div role="alert" style={{ padding: 8 }}>{bad}</div> : !list?.length ? <div className="mut" style={{ padding: 8 }}>{list ? 'Загрузок ещё не было' : 'Загружаю…'}</div>
        : <table className="tb"><tbody>{list.map((n) => <tr key={n.id} className={n.undone ? 'mut' : undefined}>
          <td style={{ whiteSpace: 'nowrap' }}>{new Date(n.at).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' })}</td><td>{n.who}</td><td style={{ overflowWrap: 'anywhere' }}>{n.name}</td>
          {ask?.id === n.id && !n.undone ? <td colSpan={2}><div className="row" style={{ justifyContent: 'flex-end' }}>
            <span role="status">{[ask.error, ask.count ? (ask.count.back ? `Вернётся: ${ask.count.back}.${ask.count.kept ? ` Останется как есть: ${ask.count.kept}, их с тех пор меняли.` : ''}` : 'Возвращать нечего: всё из этой загрузки уже изменили.') : ask.error ? '' : 'Считаю…'].filter(Boolean).join(' ')}</span>
            {!!ask.count?.back && <button type="button" className="b s p" disabled={busy} onClick={() => void undo(n.id, ask.count!)}>Отменить загрузку</button>}
            <button type="button" className="b s" disabled={busy} onClick={() => setAsk(null)}>Не отменять</button>
          </div></td> : <><td>{counts(n)}</td><td style={{ textAlign: 'right' }}>{n.undone ? 'Отменена' : <button type="button" className="b s" disabled={busy} onClick={() => void look(n.id)}>Отменить</button>}</td></>}
        </tr>)}</tbody></table>}
    </div>
  </>;
}
