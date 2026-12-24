/**
 * «Пароль» — раздел Настроек: человек сам меняет свой пароль для входа.
 *
 * Сеанс привязан к паролю, поэтому сервер закрывает все прежние сеансы этого
 * профиля, а этому окну сразу выдаёт новый: открытые окна и несохранённое целы.
 */
import React from 'react';
import { useStore } from '../../store/store';
import { AuthError, changeOwnPassword } from '../../services/authApi';
import { checkPasswordForm, minPasswordLength, type PasswordProblem } from '../../lib/passwordRules';
import { Btn, Field, Input, Status } from '../ui';

/** Отказ сервера: к какому полю он относится (тексты уже русские) */
export function serverProblem(error: unknown): PasswordProblem {
  const field = error instanceof AuthError && (error.field === 'current' || error.field === 'next') ? error.field : 'form';
  return { field, text: (error as Error)?.message || 'Не удалось сменить пароль. Повторите попытку.' };
}

export default function PasswordSection() {
  const user = useStore((s) => s.user);
  const setUser = useStore((s) => s.setUser);
  const [current, setCurrent] = React.useState('');
  const [next, setNext] = React.useState('');
  const [repeat, setRepeat] = React.useState('');
  const [problem, setProblem] = React.useState<PasswordProblem | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [done, setDone] = React.useState(false);

  if (!user) return null;
  const min = minPasswordLength(user.role);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const found = checkPasswordForm(current, next, repeat, min);
    setProblem(found);
    if (found) return;
    setBusy(true);
    try {
      const updated = await changeOwnPassword(current, next);
      void setUser(updated);
      setCurrent(''); setNext(''); setRepeat('');
      setDone(true);
    } catch (error) {
      setProblem(serverProblem(error));
    } finally {
      setBusy(false);
    }
  };

  const mark = (field: PasswordProblem['field']) => (problem?.field === field ? { 'aria-invalid': true, 'aria-describedby': `pw-error-${field}` } as const : {});
  const error = (field: PasswordProblem['field']) => problem?.field === field
    ? <span id={`pw-error-${field}`} className="fx-error" role="alert">{problem.text}</span> : null;

  return (
    <div className="max-w-xl" data-testid="password-section">
      <h2 className="text-[15px] leading-5 font-semibold text-slate-900 dark:text-white">Пароль</h2>
      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 mb-3">
        Пароль для входа в LK-in под логином «{user.symbol}».{user.role !== 'OWNER' && ' Забытый пароль сбрасывает администратор.'}
      </p>

      {done ? (
        <div className="space-y-3" role="status" data-testid="password-done">
          <Status tone="emerald">Пароль изменён</Status>
          <p className="text-xs text-slate-600 dark:text-slate-300">
            Здесь вы продолжаете работать. На других компьютерах нужно войти заново с новым паролем.
          </p>
        </div>
      ) : (
        <form className="space-y-3" onSubmit={submit} noValidate>
          <Field label="Текущий пароль">
            <Input type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} disabled={busy} {...mark('current')} />
            {error('current')}
          </Field>
          <Field label="Новый пароль" hint={`Не короче ${min} символов.`}>
            <Input type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} disabled={busy} {...mark('next')} />
            {error('next')}
          </Field>
          <Field label="Повторите новый пароль">
            <Input type="password" autoComplete="new-password" value={repeat} onChange={(e) => setRepeat(e.target.value)} disabled={busy} {...mark('repeat')} />
            {error('repeat')}
          </Field>
          {error('form')}
          <p className="text-xs text-slate-500 dark:text-slate-400">
            На других ваших компьютерах после смены пароля нужно будет войти заново.
          </p>
          <Btn type="submit" tone="primary" disabled={busy}>{busy ? 'Меняем…' : 'Сменить пароль'}</Btn>
        </form>
      )}
    </div>
  );
}
