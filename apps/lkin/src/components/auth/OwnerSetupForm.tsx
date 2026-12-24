import React, { useState } from 'react';
import { KeyRound } from 'lucide-react';
import { AuthError, createOwner } from '../../services/authApi';
import type { User } from '../../services/dataService';
import { checkPasswordForm, minPasswordLength } from '../../lib/passwordRules';
import { MessageSlot, PasswordField, SubmitButton, TextField, type AuthMessage } from './AuthField';

/**
 * Первый запуск: в базе ещё нет владельца — первого администратора, который заведёт
 * остальных. На сервере компании нужен код запуска из его журнала: иначе владельцем
 * стал бы первый, кто открыл адрес. На своём компьютере код не спрашивается.
 */
export default function OwnerSetupForm({ codeRequired, onDone, onExists }: { codeRequired: boolean; onDone: (user: User) => void; onExists: (text: string) => void }) {
  const [code, setCode] = useState('');
  const [login, setLogin] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<AuthMessage | null>(null);
  const min = minPasswordLength('OWNER');
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const problem = checkPasswordForm(null, password, repeat, min);
    if (problem) { setMessage({ tone: 'error', text: problem.text }); return; }
    setMessage(null);
    setBusy(true);
    try { onDone(await createOwner({ ...(codeRequired ? { code: code.trim() } : {}), symbol: login.trim(), name: name.trim(), password })); }
    catch (error) {
      setBusy(false);
      if (error instanceof AuthError && error.code === 'OWNER_EXISTS') { onExists(error.message); return; }
      setMessage({ tone: 'error', text: (error as Error).message });
    }
  };
  return (
    <form onSubmit={submit} className="space-y-3" data-testid="owner-setup">
      <div>
        <h1 className="text-sm font-semibold">Первый запуск: создайте владельца</h1>
        <p className="mt-1 text-xs leading-5 text-slate-600 dark:text-slate-400">
          Владелец — главный администратор: он заводит остальных сотрудников.
          {codeRequired && ' Код запуска записан в журнале сервера и в файле owner-setup-code.txt папки данных.'}
        </p>
      </div>
      {codeRequired && <TextField id="owner-setup-code" label="Код запуска" icon={<KeyRound className="w-4 h-4" />} autoComplete="off" autoFocus value={code} onChange={setCode} disabled={busy} required />}
      <TextField id="owner-setup-name" label="Имя и фамилия" autoComplete="name" autoCapitalize="words" autoFocus={!codeRequired} value={name} onChange={setName} disabled={busy} maxLength={120} />
      <TextField id="owner-setup-login" label="Логин" autoComplete="username" value={login} onChange={setLogin} disabled={busy} required minLength={3} maxLength={64} />
      <PasswordField id="owner-setup-password" label="Пароль" hint={`Не короче ${min} символов`} autoComplete="new-password" value={password} onChange={setPassword} disabled={busy} required />
      <PasswordField id="owner-setup-repeat" label="Повторите пароль" autoComplete="new-password" value={repeat} onChange={setRepeat} disabled={busy} required />
      <div className="space-y-1">
        <MessageSlot message={message} />
        <SubmitButton busy={busy}>{busy ? 'Создаём…' : 'Создать владельца и войти'}</SubmitButton>
      </div>
    </form>
  );
}
