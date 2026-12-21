import React, { useCallback, useEffect, useState } from 'react';
import { loadTestProfiles, type TestProfileInfo } from '../../api/testProfiles';
import { fetchServerHealth, type ServerHealthInfo } from '../../api/files';
import { AppVersionBadge } from '../AppVersionBadge';
import { LoginDatabase } from './LoginDatabase';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Building2,
  CheckCircle2,
  KeyRound,
  MailCheck,
  Moon,
  RefreshCw,
  Sun,
  UserCheck,
} from 'lucide-react';
import {
  ApiError,
  ROLE_TITLES,
  completeInviteRegistration,
  confirmPasswordReset,
  requestNewInviteLink,
  requestPasswordReset,
  sendInviteVerificationCode,
  signInWithPassword,
  validateInviteToken,
  verifyInviteEmailCode,
  type InviteValidationResult,
} from '../../api';
import type {
  EngineeringSection,
  ReferralSource,
  ThemeMode,
  UserProfile,
} from '../../types/hvac';
import { describeThisDevice } from '../../utils/device';
import { formatShortDateRu } from '../../utils/timeFormat';

export type AuthScreenMode = 'login' | 'invite' | 'reset';

interface AuthFlowProps {
  initialMode: AuthScreenMode;
  initialInviteToken?: string | null;
  theme: ThemeMode;
  onChangeTheme: (next: ThemeMode) => void;
  onAuthenticated: (user: UserProfile) => void;
  onBackToPortal: () => void;
}

const SECTIONS: EngineeringSection[] = ['ОВиК', 'ДУ', 'Холод', 'КИПиА', 'Менеджер'];
const REFERRAL_SOURCES: ReferralSource[] = [
  'Менеджер ВЕЗА',
  'Коллега в проектной организации',
  'Сайт veza.ru',
  'Семинар / вебинар ВЕЗА',
  'Другое',
];

const INPUT_CLASS =
  'w-full h-10 px-3 text-sm bg-[var(--surface)] border border-[var(--line-2)] rounded-lg text-[var(--text)] placeholder:text-[var(--text-3)] focus:outline-none focus:border-[var(--accent)] disabled:opacity-65 disabled:bg-[var(--side)]';

export const AuthFlow: React.FC<AuthFlowProps> = ({
  initialMode,
  initialInviteToken,
  theme,
  onChangeTheme,
  onAuthenticated,
  onBackToPortal,
}) => {
  const [mode, setMode] = useState<AuthScreenMode>(initialMode);
  const [inviteToken, setInviteToken] = useState<string>(initialInviteToken ?? '');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<boolean>(false);

  // Login state
  const [loginEmail, setLoginEmail] = useState<string>('');
  const [loginPassword, setLoginPassword] = useState<string>('');
  const [testProfiles, setTestProfiles] = useState<TestProfileInfo[]>([]);
  const [serverHealth, setServerHealth] = useState<ServerHealthInfo | null>(null);
  useEffect(() => {
    let alive = true;
    void loadTestProfiles().then((list) => alive && setTestProfiles(list)).catch(() => {});
    void fetchServerHealth().then((info) => alive && setServerHealth(info)).catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const dbStatusPill = (() => {
    if (!serverHealth) return null;
    if (!serverHealth.ok) {
      return {
        label: 'БД: Нет связи',
        dotClass: 'bg-[var(--rose)]',
        title: 'Сервер кабинета недоступен',
      };
    }
    if (serverHealth.storage === 'mysql') {
      const ok = serverHealth.dbConnected !== false;
      return {
        label: ok ? 'БД: MySQL' : 'БД: MySQL (офлайн)',
        dotClass: ok ? 'bg-[var(--green)]' : 'bg-[var(--rose)]',
        title: ok
          ? `Подключено к базе данных MySQL${serverHealth.dbSwitch?.target ? ` ${serverHealth.dbSwitch.target}` : ''}`
          : 'Нет подключения к MySQL',
      };
    }
    if (serverHealth.storage === 'postgres') {
      const ok = serverHealth.dbConnected !== false;
      return {
        label: ok ? 'БД: PostgreSQL' : 'БД: PostgreSQL (офлайн)',
        dotClass: ok ? 'bg-[var(--green)]' : 'bg-[var(--rose)]',
        title: ok ? 'Подключено к базе данных PostgreSQL' : 'Нет подключения к PostgreSQL',
      };
    }
    return {
      label: 'БД: Локально',
      dotClass: 'bg-[var(--amber)]',
      title: 'Локальное файловое хранилище (JSON)',
    };
  })();

  // Invite flow state
  const [inviteStep, setInviteStep] = useState<'check' | 'verify_email' | 'onboarding'>('check');
  const [inviteCheck, setInviteCheck] = useState<InviteValidationResult | null>(null);
  const [inviteChecking, setInviteChecking] = useState<boolean>(false);
  const [reissueRequested, setReissueRequested] = useState<string | null>(null);
  const [emailCode, setEmailCode] = useState<string>('');
  const [demoEmailCode, setDemoEmailCode] = useState<string | null>(null);

  // First-login onboarding fields
  const [fullName, setFullName] = useState<string>('');
  const [newPassword, setNewPassword] = useState<string>('');
  const [confirmPassword, setConfirmPassword] = useState<string>('');
  const [section, setSection] = useState<EngineeringSection>('ОВиК');
  const [referralSource, setReferralSource] = useState<ReferralSource>('Менеджер ВЕЗА');
  const [consentAccepted, setConsentAccepted] = useState<boolean>(false);

  // Reset password state
  const [resetEmail, setResetEmail] = useState<string>('');
  const [resetStep, setResetStep] = useState<'request' | 'confirm' | 'done'>('request');
  const [resetCode, setResetCode] = useState<string>('');
  const [demoResetCode, setDemoResetCode] = useState<string | null>(null);
  const [resetNewPass, setResetNewPass] = useState<string>('');

  const inspectToken = useCallback(async (token: string) => {
    setInviteToken(token);
    setMode('invite');
    setInviteStep('check');
    setReissueRequested(null);
    setError(null);
    setNotice(null);
    setInviteChecking(true);
    try {
      const res = await validateInviteToken(token);
      setInviteCheck(res);
      if (res.invite) {
        setFullName(res.invite.recipientName ?? '');
        setSection(res.invite.section ?? 'ОВиК');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось проверить ссылку.');
    } finally {
      setInviteChecking(false);
    }
  }, []);

  useEffect(() => {
    if (initialMode === 'invite' && initialInviteToken) {
      void inspectToken(initialInviteToken);
    } else {
      setMode(initialMode);
    }
  }, [initialMode, initialInviteToken, inspectToken]);

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const user = await signInWithPassword(loginEmail.trim(), loginPassword, describeThisDevice());
      onAuthenticated(user);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Ошибка входа. Проверьте данные.');
    } finally {
      setBusy(false);
    }
  };

  const handleTestSignIn = async (p: TestProfileInfo) => {
    setLoginEmail(p.email);
    setLoginPassword(p.password);
    setError(null);
    setBusy(true);
    try {
      const user = await signInWithPassword(p.email, p.password, describeThisDevice());
      onAuthenticated(user);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Ошибка входа. Проверьте данные.');
    } finally {
      setBusy(false);
    }
  };

  const handleStartEmailVerify = async () => {
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const resp = await sendInviteVerificationCode(inviteToken);
      setDemoEmailCode(resp.demoCode);
      setEmailCode('');
      if (inviteStep === 'verify_email') setNotice('Новый код отправлен на почту. Прежний больше не действует.');
      setInviteStep('verify_email');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось отправить код.');
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyEmailCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await verifyInviteEmailCode(inviteToken, emailCode);
      setInviteStep('onboarding');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Неверный код подтверждения.');
    } finally {
      setBusy(false);
    }
  };

  const handleCompleteOnboarding = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (newPassword !== confirmPassword) {
      setError('Пароли не совпадают.');
      return;
    }
    setBusy(true);
    try {
      const user = await completeInviteRegistration({
        token: inviteToken,
        verificationCode: emailCode,
        fullName,
        password: newPassword,
        section,
        referralSource,
        consentAccepted,
      });
      // Clean ?invite= from URL so page reload stays inside authenticated cabinet
      const url = new URL(window.location.href);
      url.searchParams.delete('invite');
      window.history.replaceState({}, '', url.toString());
      onAuthenticated(user);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Не удалось завершить регистрацию.');
    } finally {
      setBusy(false);
    }
  };

  const handleRequestNewLink = async () => {
    setError(null);
    setBusy(true);
    try {
      const res = await requestNewInviteLink(inviteToken, inviteCheck?.invite?.email);
      setReissueRequested(
        `Запрос отправлен менеджеру ВЕЗА (${res.managerName}). Новая одноразовая ссылка на 14 дней придёт на вашу почту.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось отправить запрос.');
    } finally {
      setBusy(false);
    }
  };

  const handleResetRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res = await requestPasswordReset(resetEmail.trim());
      setDemoResetCode(res.demoCode || null);
      setResetCode('');
      setResetStep('confirm');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Не удалось отправить код. Повторите позже.');
    } finally {
      setBusy(false);
    }
  };

  const handleResetConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await confirmPasswordReset(resetEmail, resetCode, resetNewPass);
      setResetStep('done');
      setLoginEmail(resetEmail.trim());
      setLoginPassword('');
      setResetNewPass('');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Не удалось сменить пароль.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-[var(--desk)] text-[var(--text)] flex flex-col">
      {/* Minimal Flux Top Bar */}
      <header className="h-[52px] bg-[var(--surface)] border-b border-[var(--line)] px-4 sm:px-6 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onBackToPortal}
            className="text-base font-extrabold tracking-tight text-[var(--text)] hover:text-[var(--accent)] cursor-pointer"
          >
            ВЕЗА
          </button>
          <span className="h-4 w-px bg-[var(--line)] shrink-0" aria-hidden="true" />
          <span className="text-xs font-medium text-[var(--text-2)] truncate">
            <span className="sm:hidden">Кабинет ОВиК</span>
            <span className="hidden sm:inline">Личный кабинет инженера ОВиК</span>
          </span>
          <AppVersionBadge />
          {dbStatusPill && (
            <span
              title={dbStatusPill.title}
              className="hidden sm:inline-flex items-center gap-1.5 h-5 px-1.5 font-mono-tech text-[11px] font-medium tabular-nums rounded bg-[var(--side)] text-[var(--text-2)] border border-[var(--line)] whitespace-nowrap shrink-0"
            >
              <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${dbStatusPill.dotClass}`} aria-hidden="true" />
              <span>{dbStatusPill.label}</span>
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => onChangeTheme(theme === 'dark' ? 'light' : 'dark')}
            aria-label={theme === 'dark' ? 'Включить светлую тему' : 'Включить тёмную тему'}
            className="inline-flex items-center gap-1.5 h-8 px-2.5 text-xs font-medium text-[var(--text-2)] hover:text-[var(--text)] bg-[var(--side)] border border-[var(--line)] rounded-md whitespace-nowrap shrink-0 cursor-pointer"
          >
            {theme === 'dark' ? (
              <Sun className="w-3.5 h-3.5" aria-hidden="true" />
            ) : (
              <Moon className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            <span className="hidden sm:inline">{theme === 'dark' ? 'Светлая' : 'Тёмная'}</span>
          </button>

          <button
            type="button"
            onClick={onBackToPortal}
            className="inline-flex items-center gap-1 h-8 px-2.5 text-xs font-medium text-[var(--text-2)] hover:text-[var(--text)] hover:bg-[var(--hover)] rounded-md whitespace-nowrap shrink-0 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>На сайт</span>
          </button>
        </div>
      </header>

      <main className="flex-1 flex items-start justify-center px-4 py-8 sm:py-12">
        <div className="w-full max-w-xl">
          {/* Primary Auth Card */}
          <section className="bg-[var(--surface)] border border-[var(--line)] rounded-xl p-6 sm:p-7 space-y-5">
            {error && (
              <div
                role="alert"
                className="p-3 bg-[var(--rose-soft)] border border-[var(--line-2)] rounded-lg flex items-start gap-2 text-xs text-[var(--rose-text)]"
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{error}</span>
              </div>
            )}

            {notice && (
              <div
                role="status"
                aria-live="polite"
                className="p-3 bg-[var(--green-soft)] border border-[var(--line-2)] rounded-lg flex items-start gap-2 text-xs text-[var(--green-text)]"
              >
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{notice}</span>
              </div>
            )}

            {/* MODE 1: LOGIN */}
            {mode === 'login' && (
              <div className="space-y-5">
                <div>
                  <h1 className="text-xl font-bold text-[var(--text)]">Вход в кабинет ВЕЗА</h1>
                  <p className="text-xs text-[var(--text-2)] mt-1 leading-relaxed">
                    Доступ выдаётся по личной одноразовой ссылке от менеджера ВЕЗА
                    или владельца проекта вашей организации.
                  </p>
                </div>

                <form onSubmit={handleLoginSubmit} className="space-y-4">
                  <div>
                    <label
                      htmlFor="auth-email"
                      className="block text-xs font-medium text-[var(--text-2)] mb-1"
                    >
                      Рабочая электронная почта
                    </label>
                    <input
                      id="auth-email"
                      type="email"
                      required
                      autoComplete="username"
                      autoFocus
                      value={loginEmail}
                      onChange={(e) => setLoginEmail(e.target.value)}
                      placeholder="name@company.ru"
                      className={INPUT_CLASS}
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label
                        htmlFor="auth-password"
                        className="block text-xs font-medium text-[var(--text-2)]"
                      >
                        Пароль
                      </label>
                      <button
                        type="button"
                        onClick={() => {
                          setError(null);
                          setResetEmail(loginEmail);
                          setResetStep('request');
                          setMode('reset');
                        }}
                        className="text-xs font-medium text-[var(--accent-text)] hover:underline cursor-pointer"
                      >
                        Восстановить пароль
                      </button>
                    </div>
                    <input
                      id="auth-password"
                      type="password"
                      required
                      autoComplete="current-password"
                      value={loginPassword}
                      onChange={(e) => setLoginPassword(e.target.value)}
                      className={INPUT_CLASS}
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={busy}
                    className="w-full h-10 inline-flex items-center justify-center gap-2 text-sm font-semibold text-[var(--accent-on)] bg-[var(--accent)] hover:bg-[var(--accent-hover)] disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
                  >
                    <span>{busy ? 'Вход...' : 'Войти в кабинет'}</span>
                    <ArrowRight className="w-4 h-4" aria-hidden="true" />
                  </button>
                </form>

                {testProfiles.length > 0 && (
                  <div className="pt-4 border-t border-[var(--line)] space-y-2.5">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <p className="text-xs font-semibold text-[var(--text)]">
                        Быстрый вход · Профили проектировщиков
                      </p>
                      <span className="text-[11px] text-[var(--text-3)]">
                        Только сторона проектной организации
                      </span>
                    </div>
                    <ul className="border border-[var(--line)] rounded-lg divide-y divide-[var(--line)] overflow-hidden bg-[var(--surface)]">
                      {testProfiles.map((p, idx) => {
                        const indexCode = String(idx + 1).padStart(2, '0');
                        const primaryPosition = p.position || p.title;
                        const personName = p.name && p.name !== primaryPosition ? p.name : null;
                        return (
                          <li key={p.id || p.email}>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleTestSignIn(p)}
                              className="w-full flex items-center justify-between gap-3 px-3 py-2.5 text-left bg-[var(--surface)] hover:bg-[var(--hover)] disabled:opacity-60 transition-colors cursor-pointer"
                            >
                              <div className="flex items-start gap-2.5 min-w-0 flex-1">
                                <span className="font-mono-tech text-[11px] tabular-nums text-[var(--text-3)] pt-0.5 w-5 shrink-0">
                                  {indexCode}
                                </span>
                                <div className="min-w-0 flex-1 space-y-0.5">
                                  <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                                    <span className="text-xs font-semibold text-[var(--text)] truncate">
                                      {primaryPosition}
                                    </span>
                                    {personName && (
                                      <span className="text-xs text-[var(--text-2)] truncate">
                                        · {personName}
                                      </span>
                                    )}
                                    {p.roleLabel && (
                                      <span className="inline-flex items-center h-4 px-1.5 rounded-[4px] border border-[var(--line)] bg-[var(--side)] text-[10px] font-medium text-[var(--text-2)] whitespace-nowrap shrink-0">
                                        {p.roleLabel}
                                      </span>
                                    )}
                                  </div>
                                  <div className="font-mono-tech text-[11px] text-[var(--text-3)] truncate">
                                    {p.email}
                                  </div>
                                </div>
                              </div>
                              <span className="inline-flex items-center gap-1 text-xs font-medium text-[var(--accent-text)] whitespace-nowrap shrink-0">
                                Войти →
                              </span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}

                {/* Manual invite token input */}
                <div className="pt-4 border-t border-[var(--line)] space-y-2">
                  <p className="text-xs font-semibold text-[var(--text-2)]">
                    Есть личная ссылка-приглашение?
                  </p>
                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                    <input
                      type="text"
                      value={inviteToken}
                      onChange={(e) => setInviteToken(e.target.value)}
                      placeholder="Токен или ссылка-приглашение..."
                      aria-label="Код личной ссылки-приглашения"
                      className="w-full sm:flex-1 min-w-0 h-9 px-3 text-xs font-mono-tech bg-[var(--side)] border border-[var(--line)] rounded-lg text-[var(--text)] focus:outline-none focus:border-[var(--accent)]"
                    />
                    <button
                      type="button"
                      disabled={!inviteToken.trim()}
                      onClick={() => {
                        const raw = inviteToken.trim();
                        const match = raw.match(/[?&]invite=([^&]+)/);
                        let token = raw;
                        if (match) {
                          try {
                            token = decodeURIComponent(match[1]);
                          } catch {
                            token = match[1];
                          }
                        }
                        void inspectToken(token);
                      }}
                      className="h-9 px-3 text-xs font-semibold text-[var(--text)] bg-[var(--side)] hover:bg-[var(--hover)] border border-[var(--line-2)] rounded-lg whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                    >
                      Открыть ссылку
                    </button>
                  </div>
                </div>

                <LoginDatabase health={serverHealth} busy={busy} />
              </div>
            )}

            {/* MODE 2: PERSONAL INVITE LINK FLOW */}
            {mode === 'invite' && (
              <div className="space-y-5">
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setError(null);
                      setMode('login');
                    }}
                    className="inline-flex items-center gap-1 text-xs font-medium text-[var(--text-2)] hover:text-[var(--text)] cursor-pointer"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Ко входу</span>
                  </button>

                  {inviteCheck?.status === 'active' && (
                    <span className="text-[11px] font-mono-tech text-[var(--text-3)]">
                      Шаг{' '}
                      {inviteStep === 'check' ? '1 / 3' : inviteStep === 'verify_email' ? '2 / 3' : '3 / 3'}
                    </span>
                  )}
                </div>

                {inviteChecking ? (
                  <div className="py-8 space-y-3">
                    <div className="h-5 w-48 bg-[var(--side)] rounded animate-pulse" />
                    <div className="h-16 w-full bg-[var(--side)] rounded-lg animate-pulse" />
                  </div>
                ) : !inviteCheck || inviteCheck.status !== 'active' ? (
                  /* Expired / Used / Revoked / Not Found state */
                  <div className="space-y-4">
                    <div className="flex items-center gap-2 text-sm font-bold text-[var(--text)]">
                      <span
                        className={`w-2 h-2 rounded-full ${
                          inviteCheck?.status === 'used'
                            ? 'bg-[var(--sky)]'
                            : 'bg-[var(--amber)]'
                        }`}
                        aria-hidden="true"
                      />
                      <h1>
                        {inviteCheck?.status === 'expired'
                          ? 'Срок действия ссылки истёк'
                          : inviteCheck?.status === 'used'
                            ? 'Личная ссылка уже использована'
                            : inviteCheck?.status === 'revoked'
                              ? 'Приглашение отозвано'
                              : 'Личная ссылка не найдена'}
                      </h1>
                    </div>

                    <p className="text-sm text-[var(--text-2)] leading-relaxed">
                      {inviteCheck?.message}
                    </p>

                    {inviteCheck?.invite && (
                      <div className="p-3.5 bg-[var(--side)] border border-[var(--line)] rounded-lg text-xs space-y-1">
                        <p className="text-[var(--text)] font-semibold">
                          {inviteCheck.invite.orgName}
                        </p>
                        <p className="text-[var(--text-2)]">
                          Почта: <span className="font-mono-tech">{inviteCheck.invite.email}</span>
                          {inviteCheck.invite.assignedManagerName
                            ? ` · Менеджер ВЕЗА: ${inviteCheck.invite.assignedManagerName}`
                            : ''}
                        </p>
                      </div>
                    )}

                    {reissueRequested ? (
                      <div
                        role="status"
                        className="p-3.5 bg-[var(--green-soft)] border border-[var(--line)] rounded-lg text-xs text-[var(--green-text)] flex items-start gap-2"
                      >
                        <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                        <span>{reissueRequested}</span>
                      </div>
                    ) : (
                      <div className="flex flex-wrap items-center gap-2.5 pt-1">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleRequestNewLink()}
                          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-[var(--accent-on)] bg-[var(--accent)] hover:bg-[var(--accent-hover)] rounded-lg cursor-pointer"
                        >
                          <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Запросить новую ссылку</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setMode('login')}
                          className="px-4 py-2 text-xs font-semibold text-[var(--text)] bg-[var(--side)] hover:bg-[var(--hover)] border border-[var(--line-2)] rounded-lg cursor-pointer"
                        >
                          Войти по почте и паролю
                        </button>
                      </div>
                    )}
                  </div>
                ) : inviteStep === 'check' && inviteCheck.invite ? (
                  /* Step 1: Valid invite welcome screen */
                  <div className="space-y-4">
                    <div>
                      <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--green-text)] mb-1">
                        <span className="w-2 h-2 rounded-full bg-[var(--green)]" aria-hidden="true" />
                        Личное приглашение активно
                      </div>
                      <h1 className="text-xl font-bold text-[var(--text)]">
                        Приглашение в кабинет ВЕЗА
                      </h1>
                      <p className="text-xs text-[var(--text-2)] mt-1">
                        Вас пригласил(а) <strong>{inviteCheck.invite.invitedByName}</strong>.
                        Организация и закреплённый менеджер уже настроены.
                      </p>
                    </div>

                    <div className="p-4 bg-[var(--side)] border border-[var(--line)] rounded-xl space-y-2.5 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[var(--text-3)]">Организация</span>
                        <span className="font-semibold text-[var(--text)]">
                          {inviteCheck.invite.orgName}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[var(--text-3)]">Роль</span>
                        <span className="font-semibold text-[var(--text)]">
                          {ROLE_TITLES[inviteCheck.invite.role]}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[var(--text-3)]">Почта</span>
                        <span className="font-mono-tech text-[var(--text)]">
                          {inviteCheck.invite.email}
                        </span>
                      </div>
                      {inviteCheck.invite.assignedManagerName && (
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[var(--text-3)]">Менеджер ВЕЗА</span>
                          <span className="text-[var(--text)]">
                            {inviteCheck.invite.assignedManagerName}
                          </span>
                        </div>
                      )}
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[var(--text-3)]">Действует до</span>
                        <span className="font-mono-tech text-[var(--text-2)]">
                          {formatShortDateRu(inviteCheck.invite.expiresAt)}
                        </span>
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleStartEmailVerify()}
                      className="w-full h-10 inline-flex items-center justify-center gap-2 text-sm font-semibold text-[var(--accent-on)] bg-[var(--accent)] hover:bg-[var(--accent-hover)] rounded-lg cursor-pointer"
                    >
                      <MailCheck className="w-4 h-4" aria-hidden="true" />
                      <span>Подтвердить почту и продолжить</span>
                    </button>
                  </div>
                ) : inviteStep === 'verify_email' && inviteCheck.invite ? (
                  /* Step 2: Email verification */
                  <form onSubmit={handleVerifyEmailCode} className="space-y-4">
                    <div>
                      <h1 className="text-xl font-bold text-[var(--text)]">Подтверждение почты</h1>
                      <p className="text-xs text-[var(--text-2)] mt-1">
                        Мы отправили 6-значный код на{' '}
                        <strong className="font-mono-tech text-[var(--text)]">
                          {inviteCheck.invite.email}
                        </strong>
                        .
                      </p>
                    </div>

                    {demoEmailCode && (
                      <div className="p-3 bg-[var(--sky-soft)] border border-[var(--line)] rounded-lg text-xs text-[var(--sky-text)] flex items-center justify-between gap-2">
                        <span>
                          Код подтверждения: <strong className="font-mono-tech">{demoEmailCode}</strong>
                        </span>
                        <button
                          type="button"
                          onClick={() => setEmailCode(demoEmailCode)}
                          className="font-semibold underline cursor-pointer whitespace-nowrap"
                        >
                          Подставить
                        </button>
                      </div>
                    )}

                    <div>
                      <label
                        htmlFor="verify-code"
                        className="block text-xs font-medium text-[var(--text-2)] mb-1"
                      >
                        Код подтверждения
                      </label>
                      <input
                        id="verify-code"
                        type="text"
                        inputMode="numeric"
                        autoComplete="one-time-code"
                        pattern="[0-9]{6}"
                        maxLength={6}
                        autoFocus
                        required
                        value={emailCode}
                        onChange={(e) => setEmailCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                        placeholder="6 цифр из письма"
                        className={`${INPUT_CLASS} font-mono-tech tracking-widest`}
                      />
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => void handleStartEmailVerify()}
                        className="text-xs font-medium text-[var(--accent-text)] hover:underline cursor-pointer"
                      >
                        Отправить код повторно
                      </button>
                      <button
                        type="submit"
                        disabled={busy || emailCode.length !== 6}
                        className="px-5 h-10 inline-flex items-center gap-2 text-sm font-semibold text-[var(--accent-on)] bg-[var(--accent)] hover:bg-[var(--accent-hover)] disabled:opacity-60 disabled:cursor-not-allowed rounded-lg cursor-pointer"
                      >
                        <span>Подтвердить</span>
                        <ArrowRight className="w-4 h-4" aria-hidden="true" />
                      </button>
                    </div>
                  </form>
                ) : (
                  /* Step 3: First login onboarding */
                  inviteCheck.invite && (
                    <form onSubmit={handleCompleteOnboarding} className="space-y-4">
                      <div>
                        <h1 className="text-xl font-bold text-[var(--text)]">
                          Первый вход · настройка профиля
                        </h1>
                        <p className="text-xs text-[var(--text-2)] mt-1">
                          Организация уже привязана к приглашению. Укажите ваш раздел и задайте
                          пароль для входа с любых устройств.
                        </p>
                      </div>

                      <div>
                        <label
                          htmlFor="onboard-org"
                          className="block text-xs font-medium text-[var(--text-2)] mb-1"
                        >
                          Организация (закреплена по приглашению)
                        </label>
                        <div
                          id="onboard-org"
                          className="h-10 px-3 flex items-center justify-between bg-[var(--side)] border border-[var(--line)] rounded-lg text-sm font-medium text-[var(--text)]"
                        >
                          <span className="inline-flex items-center gap-2 truncate">
                            <Building2 className="w-4 h-4 text-[var(--accent)] shrink-0" aria-hidden="true" />
                            <span className="truncate">{inviteCheck.invite.orgName}</span>
                          </span>
                          <span className="text-[11px] text-[var(--text-3)] whitespace-nowrap ml-2">
                            {ROLE_TITLES[inviteCheck.invite.role]}
                          </span>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label
                            htmlFor="onboard-name"
                            className="block text-xs font-medium text-[var(--text-2)] mb-1"
                          >
                            Имя и фамилия *
                          </label>
                          <input
                            id="onboard-name"
                            type="text"
                            autoComplete="name"
                            autoFocus
                            required
                            value={fullName}
                            onChange={(e) => setFullName(e.target.value)}
                            placeholder="Напр. Марина Орлова"
                            className={INPUT_CLASS}
                          />
                        </div>

                        <div>
                          <label
                            htmlFor="onboard-section"
                            className="block text-xs font-medium text-[var(--text-2)] mb-1"
                          >
                            Основной раздел
                          </label>
                          <select
                            id="onboard-section"
                            value={section}
                            onChange={(e) => setSection(e.target.value as EngineeringSection)}
                            className={INPUT_CLASS}
                          >
                            {SECTIONS.map((sec) => (
                              <option key={sec} value={sec}>
                                {sec}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label
                            htmlFor="onboard-pass"
                            className="block text-xs font-medium text-[var(--text-2)] mb-1"
                          >
                            Пароль (минимум 8 символов) *
                          </label>
                          <input
                            id="onboard-pass"
                            type="password"
                            autoComplete="new-password"
                            required
                            minLength={8}
                            maxLength={200}
                            value={newPassword}
                            onChange={(e) => setNewPassword(e.target.value)}
                            className={INPUT_CLASS}
                          />
                        </div>

                        <div>
                          <label
                            htmlFor="onboard-pass2"
                            className="block text-xs font-medium text-[var(--text-2)] mb-1"
                          >
                            Повторите пароль *
                          </label>
                          <input
                            id="onboard-pass2"
                            type="password"
                            autoComplete="new-password"
                            required
                            minLength={8}
                            maxLength={200}
                            aria-invalid={confirmPassword.length > 0 && confirmPassword !== newPassword}
                            aria-describedby="onboard-pass2-hint"
                            value={confirmPassword}
                            onChange={(e) => setConfirmPassword(e.target.value)}
                            className={INPUT_CLASS}
                          />
                          <p
                            id="onboard-pass2-hint"
                            className={`mt-1 text-[11px] min-h-[16px] ${
                              confirmPassword.length > 0 && confirmPassword !== newPassword
                                ? 'text-[var(--rose-text)]'
                                : 'text-transparent'
                            }`}
                          >
                            {confirmPassword.length > 0 && confirmPassword !== newPassword
                              ? 'Пароли пока не совпадают'
                              : '\u00a0'}
                          </p>
                        </div>
                      </div>

                      <div>
                        <label
                          htmlFor="onboard-ref"
                          className="block text-xs font-medium text-[var(--text-2)] mb-1"
                        >
                          Откуда узнали о кабинете ВЕЗА?
                        </label>
                        <select
                          id="onboard-ref"
                          value={referralSource}
                          onChange={(e) => setReferralSource(e.target.value as ReferralSource)}
                          className={INPUT_CLASS}
                        >
                          {REFERRAL_SOURCES.map((src) => (
                            <option key={src} value={src}>
                              {src}
                            </option>
                          ))}
                        </select>
                      </div>

                      <label className="flex items-start gap-2.5 text-xs text-[var(--text-2)] cursor-pointer select-none pt-1">
                        <input
                          type="checkbox"
                          required
                          checked={consentAccepted}
                          onChange={(e) => setConsentAccepted(e.target.checked)}
                          className="mt-0.5 accent-[var(--accent)]"
                        />
                        <span>
                          Соглашаюсь на обработку персональных данных и условия использования
                          кабинета ВЕЗА (152-ФЗ).
                        </span>
                      </label>

                      <button
                        type="submit"
                        disabled={busy || !consentAccepted}
                        className="w-full h-10 inline-flex items-center justify-center gap-2 text-sm font-semibold text-[var(--accent-on)] bg-[var(--accent)] hover:bg-[var(--accent-hover)] disabled:opacity-55 rounded-lg cursor-pointer"
                      >
                        <UserCheck className="w-4 h-4" aria-hidden="true" />
                        <span>Завершить и открыть сводку</span>
                      </button>
                    </form>
                  )
                )}
              </div>
            )}

            {/* MODE 3: PASSWORD RECOVERY */}
            {mode === 'reset' && (
              <div className="space-y-4">
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setMode('login');
                  }}
                  className="inline-flex items-center gap-1 text-xs font-medium text-[var(--text-2)] hover:text-[var(--text)] cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Вернуться ко входу</span>
                </button>

                <div>
                  <h1 className="text-xl font-bold text-[var(--text)]">Восстановление пароля</h1>
                  <p className="text-xs text-[var(--text-2)] mt-1">
                    Отправим одноразовый код на рабочую почту для установки нового пароля.
                  </p>
                </div>

                {resetStep === 'request' && (
                  <form onSubmit={handleResetRequest} className="space-y-4">
                    <div>
                      <label
                        htmlFor="reset-email"
                        className="block text-xs font-medium text-[var(--text-2)] mb-1"
                      >
                        Электронная почта
                      </label>
                      <input
                        id="reset-email"
                        type="email"
                        autoComplete="username"
                        autoFocus
                        required
                        value={resetEmail}
                        onChange={(e) => setResetEmail(e.target.value)}
                        className={INPUT_CLASS}
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={busy}
                      className="w-full h-10 inline-flex items-center justify-center gap-2 text-sm font-semibold text-[var(--accent-on)] bg-[var(--accent)] hover:bg-[var(--accent-hover)] rounded-lg cursor-pointer"
                    >
                      <KeyRound className="w-4 h-4" aria-hidden="true" />
                      <span>Отправить код восстановления</span>
                    </button>
                  </form>
                )}

                {resetStep === 'confirm' && (
                  <form onSubmit={handleResetConfirm} className="space-y-4">
                    <p className="text-xs text-[var(--text-2)]">
                      Если почта <span className="font-mono-tech text-[var(--text)]">{resetEmail.trim()}</span>{' '}
                      зарегистрирована в кабинете, на неё отправлен код. Он действует 10 минут.
                    </p>
                    {demoResetCode && (
                      <div className="p-3 bg-[var(--sky-soft)] border border-[var(--line)] rounded-lg text-xs text-[var(--sky-text)] flex items-center justify-between gap-2">
                        <span>
                          Код восстановления:{' '}
                          <strong className="font-mono-tech">{demoResetCode}</strong>
                        </span>
                        <button
                          type="button"
                          onClick={() => setResetCode(demoResetCode)}
                          className="font-semibold underline cursor-pointer"
                        >
                          Подставить
                        </button>
                      </div>
                    )}
                    <div>
                      <label
                        htmlFor="reset-code"
                        className="block text-xs font-medium text-[var(--text-2)] mb-1"
                      >
                        Код из письма
                      </label>
                      <input
                        id="reset-code"
                        type="text"
                        inputMode="numeric"
                        autoComplete="one-time-code"
                        pattern="[0-9]{6}"
                        maxLength={6}
                        autoFocus
                        required
                        value={resetCode}
                        onChange={(e) => setResetCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                        className={`${INPUT_CLASS} font-mono-tech`}
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="reset-new-pass"
                        className="block text-xs font-medium text-[var(--text-2)] mb-1"
                      >
                        Новый пароль (минимум 8 символов)
                      </label>
                      <input
                        id="reset-new-pass"
                        type="password"
                        autoComplete="new-password"
                        required
                        minLength={8}
                        maxLength={200}
                        value={resetNewPass}
                        onChange={(e) => setResetNewPass(e.target.value)}
                        className={INPUT_CLASS}
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={busy}
                      className="w-full h-10 text-sm font-semibold text-[var(--accent-on)] bg-[var(--accent)] hover:bg-[var(--accent-hover)] rounded-lg cursor-pointer"
                    >
                      Сохранить новый пароль
                    </button>
                  </form>
                )}

                {resetStep === 'done' && (
                  <div className="space-y-3">
                    <div className="p-3.5 bg-[var(--green-soft)] border border-[var(--line)] rounded-lg text-xs text-[var(--green-text)] flex items-center gap-2">
                      <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                      <span>Пароль обновлён. Теперь можно войти с новым паролем.</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setMode('login')}
                      className="w-full h-10 text-sm font-semibold text-[var(--accent-on)] bg-[var(--accent)] hover:bg-[var(--accent-hover)] rounded-lg cursor-pointer"
                    >
                      Перейти ко входу
                    </button>
                  </div>
                )}
              </div>
            )}
          </section>
        </div>
      </main>
    </div>
  );
};
