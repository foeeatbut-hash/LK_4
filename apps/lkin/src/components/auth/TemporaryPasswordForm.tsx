import React, { useState } from 'react';
import { AuthError, changeOwnPassword } from '../../services/authApi';
import type { User } from '../../services/dataService';
import { checkPasswordForm, minPasswordLength } from '../../lib/passwordRules';
import { MessageSlot, PasswordField, SubmitButton, type AuthMessage } from './AuthField';

/**
 * Первый вход: временный пароль известен администратору, поэтому сначала человек
 * задаёт свой. Временный он только что набрал — второй раз его не спрашиваем.
 */
export default function TemporaryPasswordForm({ user, temporary, onDone, onCancel }: { user: User; temporary: string; onDone: (user: User) => void; onCancel: () => void }) {
  const [next, setNext] = useState('');
  const [repeat, setRepeat] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<AuthMessage | null>(null);
  const min = minPasswordLength(user.role);
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const problem = checkPasswordForm(temporary, next, repeat, min);
    if (problem) { setMessage({ tone: 'error', text: problem.text }); return; }
    setMessage(null);
    setBusy(true);
    try { onDone(await changeOwnPassword(temporary, next)); }
    catch (error) {
      setMessage({ tone: 'error', text: (error as Error).message });
      setBusy(false);
      // Сеанс закрыт (пароль тем временем сбросили ещё раз): дальше только новый вход
      if (error instanceof AuthError && error.status === 401) onCancel();
    }
  };
  return (
    <form onSubmit={submit} className="space-y-4" data-testid="temporary-password">
      <div>
        <h1 className="text-sm font-semibold">Придумайте свой пароль</h1>
        <p className="mt-1 text-xs leading-5 text-slate-600 dark:text-slate-400">{user.name || user.symbol}, вы вошли с временным паролем. Дальше вход будет с новым.</p>
      </div>
      {/* Менеджеру паролей нужен логин, чтобы сохранить новый пароль к нему */}
      <input type="text" name="username" autoComplete="username" value={user.symbol} readOnly hidden />
      <PasswordField id="new-password" label="Новый пароль" hint={`Не короче ${min} символов`} autoComplete="new-password" autoFocus value={next} onChange={setNext} disabled={busy} required />
      <PasswordField id="repeat-password" label="Повторите пароль" autoComplete="new-password" value={repeat} onChange={setRepeat} disabled={busy} required />
      <div className="space-y-1">
        <MessageSlot message={message} />
        <SubmitButton busy={busy}>{busy ? 'Сохраняем…' : 'Сохранить и войти'}</SubmitButton>
      </div>
      <button type="button" onClick={onCancel} disabled={busy} className="text-xs text-slate-600 dark:text-slate-400 hover:underline cursor-pointer">Войти под другим логином</button>
    </form>
  );
}
