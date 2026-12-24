import React, { useEffect, useState } from 'react';
import { useStore } from '../store/store';
import type { User } from '../services/dataService';
import { logoutSession } from '../config/env';
import { AuthError, login, ownerSetupState } from '../services/authApi';
import { takeSessionNotice } from '../lib/sessionNotice';
import LoginFrame from '../components/auth/LoginFrame';
import LoginForm from '../components/auth/LoginForm';
import LoginDatabase from '../components/auth/LoginDatabase';
import OwnerSetupForm from '../components/auth/OwnerSetupForm';
import TemporaryPasswordForm from '../components/auth/TemporaryPasswordForm';
import TestProfilesPanel from '../components/auth/TestProfilesPanel';
import type { AuthMessage } from '../components/auth/AuthField';

// «Запомнить» хранит только логин и только в браузере этого пользователя Windows
const REMEMBER_KEY = 'login_remember';
const LOGIN_KEY = 'login_saved_username';
function rememberedLogin(): string {
  try {
    localStorage.removeItem('login_saved_password'); // прежние версии хранили здесь пароль
    return localStorage.getItem(REMEMBER_KEY) === 'true' ? localStorage.getItem(LOGIN_KEY) || '' : '';
  } catch { return ''; }
}
function rememberLogin(value: string | null): void {
  try {
    if (value) { localStorage.setItem(REMEMBER_KEY, 'true'); localStorage.setItem(LOGIN_KEY, value); }
    else { localStorage.removeItem(REMEMBER_KEY); localStorage.removeItem(LOGIN_KEY); }
  } catch { /* хранилище закрыто настройками браузера */ }
}

/** Экран входа: логин и пароль, первый запуск на пустой базе, смена временного пароля. */
export default function Login() {
  const setUser = useStore((state) => state.setUser);
  const theme = useStore((state) => state.theme);
  const toggleTheme = useStore((state) => state.toggleTheme);

  const [saved] = useState(rememberedLogin);
  const [setup, setSetup] = useState({ needed: false, codeRequired: true, canLogin: true });
  const [creatingOwner, setCreatingOwner] = useState(false);
  const [temporary, setTemporary] = useState<{ user: User; password: string } | null>(null);
  // Растёт, когда связь с базой вернулась: владелец и тестовые профили читаются заново
  const [databaseRound, setDatabaseRound] = useState(0);
  const [connecting, setConnecting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<AuthMessage | null>(() => {
    const notice = takeSessionNotice();
    return notice ? { tone: 'info', text: notice } : null;
  });
  const [refusals, setRefusals] = useState(0);
  const [pausedUntil, setPausedUntil] = useState(0);
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    let alive = true;
    void ownerSetupState().then((state) => { if (alive) setSetup(state); });
    return () => { alive = false; };
  }, [databaseRound]);
  useEffect(() => {
    if (!pausedUntil) return;
    const timer = setInterval(() => {
      setNow(Date.now());
      if (Date.now() >= pausedUntil) { setPausedUntil(0); setMessage(null); }
    }, 500);
    return () => clearInterval(timer);
  }, [pausedUntil]);

  const enter = async (symbol: string, password: string, remember?: boolean) => {
    setMessage(null);
    setBusy(true);
    try {
      const user = await login(symbol, password);
      if (remember !== undefined) rememberLogin(remember ? symbol : null);
      if (user.mustChangePassword) setTemporary({ user, password });
      else setUser(user);
    } catch (error) {
      const refusal = error as AuthError;
      setMessage({ tone: 'error', text: refusal.message });
      if (refusal.retryAfter > 0) { setNow(Date.now()); setPausedUntil(Date.now() + refusal.retryAfter * 1000); }
      setRefusals((n) => n + 1);
    } finally { setBusy(false); }
  };
  const cancelTemporary = () => { setTemporary(null); void logoutSession(); };
  const locked = busy || connecting;

  return (
    <LoginFrame theme={theme} onToggleTheme={toggleTheme} title="LK-in" version={__APP_VERSION_LABEL__}>
      {temporary ? (
        <TemporaryPasswordForm user={temporary.user} temporary={temporary.password} onDone={setUser} onCancel={cancelTemporary} />
      ) : <>
        {setup.needed && (creatingOwner || !setup.canLogin) ? <>
          <OwnerSetupForm codeRequired={setup.codeRequired} onDone={setUser} onExists={(text) => { setSetup({ ...setup, needed: false }); setMessage({ tone: 'info', text }); }} />
          {setup.canLogin && <button type="button" className="mt-3 text-xs underline" onClick={() => setCreatingOwner(false)}>Войти готовым логином</button>}
        </> : <>
          <LoginForm initialLogin={saved} initialRemember={!!saved} busy={locked} message={message} refusals={refusals}
            pause={pausedUntil ? Math.max(1, Math.ceil((pausedUntil - now) / 1000)) : 0}
            onSubmit={(values) => void enter(values.login, values.password, values.remember)} />
          {setup.needed && <button type="button" className="mt-3 text-xs underline" disabled={locked} onClick={() => setCreatingOwner(true)}>Создать владельца</button>}
          <TestProfilesPanel key={databaseRound} busy={locked} onPick={(profile) => void enter(profile.symbol, profile.password)} />
        </>}
        <LoginDatabase busy={locked} setConnecting={setConnecting} onReady={() => setDatabaseRound((n) => n + 1)} />
      </>}
    </LoginFrame>
  );
}
