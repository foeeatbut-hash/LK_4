import React from 'react';
import { usePlacesStore } from '../../store/placesStore';
import type { WindowsFileRef } from '../../lib/windowsFiles';
import { Btn, Dialog, Field, Input } from '../ui';

/** Адрес сетевой папки. Права на неё решает Windows: программа своих паролей не спрашивает. */
export default function NetworkFolderDialog({ onClose, onAdded }: { onClose: () => void; onAdded: (ref: WindowsFileRef) => void }) {
  const [path, setPath] = React.useState('\\\\');
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const submit = async () => {
    if (busy || !path.replace(/[\\/\s]/gu, '')) return;
    setBusy(true); setError('');
    const answer = await usePlacesStore.getState().connect(path.trim().replace(/\//gu, '\\'));
    setBusy(false);
    if ('message' in answer) setError(answer.message); else onAdded(answer.ref);
  };
  return <Dialog title="Добавить сетевую папку" onClose={onClose} busy={busy} footer={<><Btn disabled={busy} onClick={onClose}>Отмена</Btn><Btn tone="primary" disabled={busy} onClick={() => void submit()}>{busy ? 'Проверяю…' : 'Добавить'}</Btn></>}>
    <Field label="Адрес папки"><Input autoFocus value={path} placeholder={'\\\\сервер\\папка'} onChange={(event) => { setPath(event.target.value); setError(''); }} onKeyDown={(event) => { if (event.key === 'Enter') void submit(); }} /></Field>
    <p role={error ? 'alert' : undefined} className={`mt-2 min-h-8 text-xs ${error ? 'text-rose-600 dark:text-rose-400' : 'text-slate-500 dark:text-slate-400'}`}>{error || 'Папка появится в «Сети» на этом компьютере. Открыть её можно, если доступ есть у вас в Windows.'}</p>
  </Dialog>;
}
