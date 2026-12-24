import React, { useEffect, useRef, useState } from 'react';
import { MessageSlot, PasswordField, SubmitButton, TextField, type AuthMessage } from './AuthField';

/** Форма входа. Ни о сервере, ни о сеансе не знает: рисует поля и отдаёт введённое. */
export interface LoginFormValues { login: string; password: string; remember: boolean }

interface LoginFormProps {
  initialLogin: string;
  initialRemember: boolean;
  busy: boolean;
  message: AuthMessage | null;
  /** Секунд до следующей попытки после череды промахов; 0 — можно пробовать */
  pause: number;
  /** Растёт при каждом отказе: пароль выделяется, чтобы сразу набрать другой */
  refusals: number;
  onSubmit: (values: LoginFormValues) => void;
}

export default function LoginForm({ initialLogin, initialRemember, busy, message, pause, refusals, onSubmit }: LoginFormProps) {
  const [login, setLogin] = useState(initialLogin);
  const [password, setPassword] = useState('');
  // Пароль нигде не сохраняется: «запомнить» — только логин, в этом браузере
  const [remember, setRemember] = useState(initialRemember);
  const passwordRef = useRef<HTMLInputElement>(null);
  useEffect(() => { if (refusals && !busy) { passwordRef.current?.focus(); passwordRef.current?.select(); } }, [refusals, busy]);
  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!busy && !pause) onSubmit({ login: login.trim(), password, remember });
  };
  return (
    <form onSubmit={submit} className="space-y-4" data-testid="login-form">
      <TextField id="login-input" label="Логин" name="username" autoComplete="username" autoFocus={!initialLogin} value={login} onChange={setLogin} required disabled={busy} />
      <PasswordField id="password-input" label="Пароль" name="password" autoComplete="current-password" autoFocus={!!initialLogin} ref={passwordRef} value={password} onChange={setPassword} required disabled={busy} />
      <label className="flex w-fit items-center gap-2 cursor-pointer text-xs font-medium text-slate-600 dark:text-slate-400 select-none">
        <input id="remember-me-checkbox" type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} className="w-4 h-4 accent-emerald-600 cursor-pointer" />
        Запомнить логин
      </label>
      <div className="space-y-1">
        <MessageSlot message={message} />
        <SubmitButton id="submit-button" busy={busy} disabled={pause > 0}>{busy ? 'Входим…' : pause ? `Повторить через ${pause} с` : 'Войти'}</SubmitButton>
      </div>
    </form>
  );
}
