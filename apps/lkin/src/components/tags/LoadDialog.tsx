/** «Загрузить из Excel»: шаблон и файл, столбцы, проверка, итог. Считает и пишет сервер. */
import React from 'react';
import { NO_CHOICE, type LoadChoice, type LoadReply, type SheetColumns } from '../../../shared/tags/excel';
import type { TagReply } from '../../../shared/tags/wire';
import { bytesToBase64 } from '../../lib/windowsFiles';
import { tagCall, tagUrl, writeTagLoad } from '../../store/projectTags';
import { Btn, Dialog } from '../ui';
import { LoadCheck, LoadColumns } from './LoadCheck';
import { LoadStart, saveReceived } from './LoadStart';
import { useTags } from './state';

interface Source { name: string; file: string }

export function LoadDialog() {
  const { projectId, set } = useTags(), close = () => set({ panel: '' });
  const [src, setSrc] = React.useState<Source | null>(null), [choice, setChoice] = React.useState<LoadChoice>(NO_CHOICE), [columns, setColumns] = React.useState<SheetColumns>(), [again, setAgain] = React.useState(0);
  /** Человек подтвердил столбцы чужого файла */
  const [agreed, setAgreed] = React.useState(false), [done, setDone] = React.useState<TagReply | null>(null), [busy, setBusy] = React.useState(false), [warn, setWarn] = React.useState(''), [bad, setBad] = React.useState(''), [said, setSaid] = React.useState('');
  const req = React.useMemo(() => src && { ...src, columns, choice, again }, [src, columns, choice, again]);
  const [got, setGot] = React.useState<{ req: object; reply: LoadReply | null; error: string } | null>(null);
  React.useEffect(() => {
    if (!req) return;
    let on = true;
    const timer = setTimeout(() => {
      const { again: _, ...input } = req;
      tagCall<LoadReply>(tagUrl(projectId, '/load/plan'), 'POST', input).then(
        (reply) => { if (on) setGot({ req, reply, error: '' }); },
        (e: Error) => { if (on) setGot((x) => ({ req, reply: x?.reply ?? null, error: e.message })); });
    }, 250);
    return () => { on = false; clearTimeout(timer); };
  }, [projectId, req]);

  const reply = src ? got?.reply ?? null : null, planning = !!src && got?.req !== req, error = planning ? '' : got?.error ?? '';
  const reset = () => { setSrc(null); setGot(null); setChoice(NO_CHOICE); setColumns(undefined); setAgreed(false); setWarn(''); setBad(''); };
  const take = async (f: File) => {
    reset();
    if (!/\.xlsx$/i.test(f.name)) return setBad('Нужен файл Excel в формате .xlsx');
    if (f.size > 20_000_000) return setBad('Файл больше 20 МБ');
    try { setSrc({ name: f.name, file: bytesToBase64(new Uint8Array(await f.arrayBuffer())) }); } catch { setBad('Не удалось прочитать файл'); }
  };
  const answer = (c: LoadChoice) => { setWarn(''); setChoice(c); };
  const cols = columns ?? reply?.columns, foreign = !!reply && (!reply.ours || reply.columns.unit < 0 || reply.columns.tag < 0), picking = foreign && !agreed;
  const ready = reply ? reply.plan.counts.change + reply.plan.counts.new + reply.plan.counts.clear : 0;

  const apply = async () => {
    if (!req || !reply) return;
    setBusy(true); setWarn('');
    try {
      const { again: _, ...input } = req, r = await writeTagLoad(projectId, '/load/apply', { ...input, mark: reply.mark });
      setDone(r); set({ note: r.note });
    } catch (e) {
      setWarn((e as Error).message);
      if ((e as { status?: number }).status === 409) setAgain((n) => n + 1);
    } finally { setBusy(false); }
  };
  const saveRest = async () => {
    setBusy(true); setSaid('');
    try { setSaid(await saveReceived(done!.restFile!, `Осталось исправить ${src!.name}`)); } catch (e) { setSaid((e as Error).message); } finally { setBusy(false); }
  };

  const other = <Btn tone="ghost" className="mr-auto" disabled={busy} onClick={reset}>Другой файл</Btn>;
  const footer = done ? <Btn tone="primary" disabled={busy} onClick={close}>Готово</Btn>
    : !reply ? <Btn onClick={close}>Закрыть</Btn>
    : picking ? <>{other}<Btn tone="primary" disabled={planning || !!error || cols!.unit < 0 || cols!.name < 0 || cols!.tag < 0} onClick={() => setAgreed(true)}>Дальше</Btn></>
    : <>{other}{foreign && <Btn disabled={busy} onClick={() => setAgreed(false)}>Столбцы</Btn>}<Btn tone="primary" disabled={!ready || planning || !!error || busy} onClick={() => void apply()}>Загрузить: {ready}</Btn></>;

  return <Dialog title={src ? `Загрузка из Excel: ${src.name}` : 'Загрузка из Excel'} label="Загрузка из Excel" width="max-w-5xl" busy={busy} onClose={close} footer={footer}>
    <div className="tg tg-dlg tg-load">
      {done ? <>
        <div role="status">{done.note}</div>
        {!!done.restCount && <><div>Не загружено строк: {done.restCount}</div><div className="row"><button type="button" className="b" disabled={busy} onClick={() => void saveRest()}>Сохранить файл «Осталось исправить»</button></div><div className="mut" role="status">{said}</div></>}
      </> : !reply ? <LoadStart reading={!!src && !error} bad={bad || error} take={(f) => void take(f)} />
        : picking ? <LoadColumns reply={reply} columns={cols!} error={error} onChange={(c) => { setWarn(''); setColumns(c); }} />
        : <LoadCheck plan={reply.plan} choice={choice} onChoice={answer} planning={planning} error={error || warn} />}
    </div>
  </Dialog>;
}
