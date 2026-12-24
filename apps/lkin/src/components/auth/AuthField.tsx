import React, { useState } from 'react';
import { AlertCircle, Eye, EyeOff, Info, Loader2, Lock, User } from 'lucide-react';

/** Поля, сообщение и кнопка окна входа: одни на вход, первый запуск и смену временного пароля. */
const INPUT = 'w-full h-10 pl-9 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 aria-[invalid=true]:border-rose-500 rounded-lg text-sm text-slate-800 dark:text-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 disabled:opacity-60 transition-ui font-sans';
const LABEL = 'block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5';
const ICON = 'absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400 z-10';

type FieldProps = Omit<React.InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'value' | 'type'> & {
  id: string; label: string; value: string; onChange: (value: string) => void; ref?: React.Ref<HTMLInputElement>;
};

export function TextField({ id, label, value, onChange, ref, icon = <User className="w-4 h-4" />, ...rest }: FieldProps & { icon?: React.ReactNode }) {
  return (
    <div>
      <label htmlFor={id} className={LABEL}>{label}</label>
      <div className="relative">
        <span className={ICON} aria-hidden="true">{icon}</span>
        <input id={id} ref={ref} type="text" spellCheck={false} autoCapitalize="none" {...rest} value={value} onChange={(e) => onChange(e.target.value)} className={`${INPUT} pr-3`} />
      </div>
    </div>
  );
}

/**
 * Пароль: показать и скрыть, подсказки про Caps Lock и русскую раскладку. Самые
 * частые «неверные пароли» — верные, набранные не в той раскладке. Подсказка
 * стоит в строке подписи: она появляется, ничего не сдвигая.
 */
export function PasswordField({ id, label, value, onChange, ref, hint, ...rest }: FieldProps & { hint?: string }) {
  const [shown, setShown] = useState(false);
  const [caps, setCaps] = useState(false);
  const watchCaps = (event: React.KeyboardEvent) => setCaps(event.getModifierState?.('CapsLock') ?? false);
  const warning = [caps && 'Включён Caps Lock', /[а-яё]/i.test(value) && 'Русская раскладка'].filter(Boolean).join(' · ');
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3">
        <label htmlFor={id} className={LABEL}>{label}</label>
        <span id={`${id}-hint`} className={`text-xs ${warning ? 'text-amber-700 dark:text-amber-400' : 'text-slate-400 dark:text-slate-500'}`}>{warning || hint}</span>
      </div>
      <div className="relative">
        <span className={ICON} aria-hidden="true"><Lock className="w-4 h-4" /></span>
        <input id={id} ref={ref} {...rest} type={shown ? 'text' : 'password'} spellCheck={false} aria-describedby={`${id}-hint`} value={value}
          onChange={(e) => onChange(e.target.value)} onKeyDown={watchCaps} onKeyUp={watchCaps} onBlur={() => setCaps(false)} className={`${INPUT} pr-10`} />
        <button type="button" onClick={() => setShown(!shown)} aria-label={shown ? 'Скрыть пароль' : 'Показать пароль'} title={shown ? 'Скрыть пароль' : 'Показать пароль'}
          className="absolute inset-y-0 right-0 w-10 flex items-center justify-center text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition-colors cursor-pointer">
          {shown ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
        </button>
      </div>
    </div>
  );
}

export interface AuthMessage { tone: 'error' | 'info'; text: string }

/** Место под сообщение есть всегда, поэтому отказ не сдвигает кнопку из-под курсора. */
export function MessageSlot({ message }: { message: AuthMessage | null }) {
  const error = message?.tone === 'error';
  return (
    <div role={error ? 'alert' : 'status'} data-testid="auth-message"
      className={`min-h-10 flex items-center gap-2 text-xs leading-5 ${error ? 'text-rose-700 dark:text-rose-400' : 'text-slate-600 dark:text-slate-300'}`}>
      {message && <>{error ? <AlertCircle className="w-4 h-4 shrink-0" /> : <Info className="w-4 h-4 shrink-0" />}<span className="min-w-0 break-words">{message.text}</span></>}
    </div>
  );
}

export function SubmitButton({ id, busy, disabled, children }: { id?: string; busy: boolean; disabled?: boolean; children: React.ReactNode }) {
  return (
    <button id={id} type="submit" disabled={busy || disabled}
      className="w-full h-10 bg-emerald-700 hover:bg-emerald-600 active:bg-emerald-800 disabled:opacity-60 disabled:cursor-not-allowed text-white text-sm font-semibold rounded-lg transition-ui flex items-center justify-center gap-2 cursor-pointer">
      {busy && <Loader2 className="w-4 h-4 animate-spin" />}{children}
    </button>
  );
}
