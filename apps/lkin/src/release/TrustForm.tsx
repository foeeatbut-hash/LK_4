import React from 'react';
import { Btn, Field, Input } from '../components/ui';
import { send } from './api';

/** Код ключа обновлений: вводится на компьютере один раз, если папку программы дали без ключа. */
export function TrustForm({ onDone }: { onDone: () => void }) {
  const [code, setCode] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError('');
    try { await send('accept', { code }); onDone(); } catch (x) { setError((x as Error).message); } finally { setBusy(false); }
  };
  return (
    <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-3">
      <p>В базе есть новая версия, но программа не знает, кто её выложил. Спросите у администратора код обновлений и введите его один раз.</p>
      <Field label="Код обновлений"><Input autoFocus value={code} onChange={(e) => setCode(e.target.value)} placeholder="XXXX-XXXX-XXXX-XXXX" autoComplete="off" spellCheck={false} /></Field>
      {error && <p className="fx-error" role="alert">{error}</p>}
      <div><Btn type="submit" tone="primary" disabled={busy || code.replace(/[^0-9a-z]/gi, '').length < 16}>{busy ? 'Проверка…' : 'Подтвердить'}</Btn></div>
    </form>
  );
}
