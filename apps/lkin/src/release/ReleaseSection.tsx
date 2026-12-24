/** Настройки → Обновление: что стоит на этом компьютере; администратору ещё и выкладка версий. */
import React from 'react';
import SectionShell from '../components/settings/SectionShell';
import { Btn, SectionTitle, Status, type Tone } from '../components/ui';
import { getState, label, megabytes, restartInto, send, when, type ReleaseState } from './api';
import { ReleaseDialog } from './ReleaseBadge';
import { TrustForm } from './TrustForm';
import PublishPanel from './PublishPanel';

/** Одна строка о состоянии: её же видит администратор в списке компьютеров */
export function phaseText(phase: ReleaseState['phase'], progress = 0): { text: string; tone: Tone } {
  switch (phase) {
    case 'current': return { text: 'Стоит действующая версия', tone: 'emerald' };
    case 'downloading': return { text: progress ? `Скачивается, ${progress} %` : 'Скачивается', tone: 'sky' };
    case 'unpacking': return { text: 'Готовится к установке', tone: 'sky' };
    case 'ready': return { text: 'Готова новая версия', tone: 'sky' };
    case 'switching': return { text: 'Перезапуск', tone: 'sky' };
    case 'untrusted': return { text: 'Нужен код обновлений', tone: 'amber' };
    case 'blocked': return { text: 'Ждёт обновления базы', tone: 'amber' };
    case 'held': return { text: 'Новая версия отложена', tone: 'amber' };
    case 'error': return { text: 'Не удалось обновить', tone: 'rose' };
    default: return { text: 'Обновления появятся после подключения к общей базе', tone: 'slate' };
  }
}

export default function ReleaseSection() {
  const [state, setState] = React.useState<ReleaseState | null>(null);
  const [failed, setFailed] = React.useState('');
  const [busy, setBusy] = React.useState('');
  const [offer, setOffer] = React.useState(false);
  const refresh = React.useCallback(() => getState().then((s) => { setState(s); setFailed(''); }, (e) => setFailed(e.message)), []);
  const moving = ['downloading', 'unpacking', 'switching'].includes(state?.phase || '');
  React.useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), moving ? 1000 : 5000);
    return () => clearInterval(timer);
  }, [refresh, moving]);
  const act = async (name: string, work: () => Promise<unknown>) => {
    setBusy(name); setFailed('');
    try { await work(); await refresh(); } catch (e) { setFailed((e as Error).message); } finally { setBusy(''); }
  };

  if (!state) return <SectionShell title="Обновление">{failed && <p className="fx-error" role="alert">{failed}</p>}</SectionShell>;
  const here = phaseText(state.phase, state.progress);
  return (
    <SectionShell title="Обновление" desc="Новая версия скачивается сама и ставится, когда вы нажмёте «Обновить».">
      <div className="flex flex-col gap-2">
        <p>Версия {label(state.current)}</p>
        {state.enabled ? <>
          <p role="status"><Status tone={here.tone}>{here.text}{state.next && state.phase !== 'current' ? `: ${label(state.next)}` : ''}{state.next && moving ? `, ${megabytes(state.next.size)}` : ''}</Status></p>
          {state.error && <p className={state.phase === 'error' ? 'fx-error' : 'fx-hint'}>{state.error}</p>}
          {state.last && !state.last.ok && !state.last.back && <p className="fx-hint">{when(state.last.at)}: {label(state.last)} не запустилась ({state.last.reason}). Программа вернула прежнюю версию.</p>}
          {state.local && <div className="flex flex-wrap gap-2 mt-1">
            {state.phase === 'ready' && <Btn tone="primary" onClick={() => setOffer(true)}>Обновить</Btn>}
            {state.phase === 'held' && <Btn disabled={!!busy} onClick={() => void act('retry', () => send('retry'))}>Попробовать ещё раз</Btn>}
            {!moving && state.phase !== 'ready' && state.phase !== 'held' && <Btn disabled={!!busy} onClick={() => void act('check', () => send('check'))}>{busy === 'check' ? 'Проверка…' : 'Проверить сейчас'}</Btn>}
            {state.previous && !moving && <Btn disabled={!!busy} title="Документы сохранятся, программа перезапустится" onClick={() => void act('back', () => restartInto('back'))}>{busy === 'back' ? 'Перезапуск…' : `Вернуть ${label(state.previous)}`}</Btn>}
          </div>}
          {state.needsCode && state.local && <div className="mt-2 max-w-md"><TrustForm onDone={() => void refresh()} /></div>}
        </> : <p className="fx-hint">Эта копия работает из папки с исходниками и сама не обновляется. Сама обновляется папка LK-in, которую получают сотрудники.</p>}
        {failed && <p className="fx-error" role="alert">{failed}</p>}
      </div>
      {state.canPublish && state.local && <><SectionTitle>Версии для всех</SectionTitle><PublishPanel /></>}
      {offer && state.next && <ReleaseDialog state={state} onClose={() => setOffer(false)} />}
    </SectionShell>
  );
}
