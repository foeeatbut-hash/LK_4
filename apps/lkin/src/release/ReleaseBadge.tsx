/** Кнопка «Обновить» рядом с номером версии: появляется, только когда новая версия уже скачана и проверена. */
import React from 'react';
import { ArrowUpCircle, KeyRound } from 'lucide-react';
import { Dialog, Btn } from '../components/ui';
import { getState, label, restartInto, when, type ReleaseState } from './api';
import { TrustForm } from './TrustForm';

const LATER = 'lk-release-later';
const readLater = () => { try { return JSON.parse(localStorage.getItem(LATER) || 'null') as { id: string; at: number } | null; } catch { return null; } };
/** «Позже» молчит до завтра, кнопка на панели при этом остаётся */
const DAY = 20 * 3600000;

export default function ReleaseBadge() {
  const [state, setState] = React.useState<ReleaseState | null>(null);
  const [open, setOpen] = React.useState(false);
  const refresh = React.useCallback(() => getState().then(setState, () => { /* связь вернётся — спросим снова */ }), []);
  React.useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), 15000);
    return () => clearInterval(timer);
  }, [refresh]);

  const next = state?.next;
  const ready = !!state?.enabled && state.local && state.phase === 'ready' && !!next;
  React.useEffect(() => {
    if (!ready || !next) return;
    const later = readLater();
    if (next.mandatory || later?.id !== next.id || Date.now() - later.at > DAY) setOpen(true);
  }, [ready, next?.id, next?.mandatory]);

  if (!state?.enabled || !state.local) return null;
  if (state.phase === 'untrusted') return <>
    <Btn size="sm" onClick={() => setOpen(true)} title="Программе нужен код обновлений от администратора"><KeyRound />Код обновлений</Btn>
    {open && <Dialog title="Код обновлений" onClose={() => setOpen(false)}><TrustForm onDone={() => { setOpen(false); void refresh(); }} /></Dialog>}
  </>;
  if (!ready || !next) return null;
  return <>
    <Btn size="sm" tone="primary" onClick={() => setOpen(true)} title={`Готова версия ${label(next)}`} data-tour="app-update"><ArrowUpCircle />{next.rollback ? 'Вернуть версию' : 'Обновить'}</Btn>
    {open && <ReleaseDialog state={state} onClose={() => setOpen(false)} />}
  </>;
}

export function ReleaseDialog({ state, onClose }: { state: ReleaseState; onClose: () => void }) {
  const next = state.next!;
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const go = async () => {
    setBusy(true); setError('');
    try { await restartInto('apply', next.id); } catch (e) { setError((e as Error).message); setBusy(false); }
  };
  const later = () => { try { localStorage.setItem(LATER, JSON.stringify({ id: next.id, at: Date.now() })); } catch { /* напомним раньше */ } onClose(); };
  return (
    <Dialog title={next.rollback ? 'Возврат к прежней версии' : 'Готова новая версия'} width="max-w-lg" busy={busy} onClose={next.mandatory ? onClose : later}
      footer={<>
        {!next.mandatory && <Btn disabled={busy} onClick={later}>Позже</Btn>}
        <Btn tone="primary" disabled={busy} onClick={() => void go()}>{busy ? 'Перезапуск…' : 'Сохранить всё и обновить'}</Btn>
      </>}>
      <p className="fx-hint">{label(state.current)} → {label(next)} · {next.author}, {when(next.createdAt)}</p>
      <div className="fx-label mt-3">{next.rollback ? 'Описание этой версии' : 'Что изменилось'}</div>
      <div className="mt-1 max-h-[45vh] overflow-y-auto whitespace-pre-line break-words">{next.changelog}</div>
      <p className="fx-hint mt-3">Программа сама сохранит открытые документы и перезапустится, обычно за полминуты.{next.mandatory ? ' Администратор отметил эту версию обязательной.' : ''}</p>
      {error && <p className="fx-error mt-2" role="alert">{error}</p>}
    </Dialog>
  );
}
