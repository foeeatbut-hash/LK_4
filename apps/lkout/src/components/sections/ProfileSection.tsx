import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  BadgeCheck,
  Building2,
  CheckCircle2,
  Contrast,
  FolderOpen,
  KeyRound,
  Laptop,
  LogOut,
  Mail,
  MonitorSmartphone,
  ShieldCheck,
  Smartphone,
  User,
} from 'lucide-react';
import {
  ApiError,
  ROLE_TITLES,
  changePassword,
  revokeOtherSessions,
  updateMyProfile,
} from '../../api';
import type {
  EngineeringSection,
  HvacProject,
  ProjectFileFolder,
  ProjectFileRecord,
  UserProfile,
  UserSession,
} from '../../types/hvac';
import { formatDateTimeRu, formatRelativeTimeRu } from '../../utils/timeFormat';
import type { CloudLinkDraft } from '../CloudLinkModal';
import { FilesSection } from './FilesSection';

export type ThemeMode = 'light' | 'dark';

export interface ProfileSectionProps {
  currentUser: UserProfile;
  sessions: UserSession[];
  onRefresh: () => Promise<void>;
  onSignOut: () => void;
  theme?: ThemeMode;
  onChangeTheme?: (next: ThemeMode) => void;
  allProjects?: HvacProject[];
  activeProject?: HvacProject | null;
  files?: ProjectFileRecord[];
  initialTab?: 'profile' | 'files';
  onUploadFile?: (file: File, folder: ProjectFileFolder, projectId: string | null) => void;
  onAddExternalLink?: (
    draft: CloudLinkDraft,
    folder: ProjectFileFolder,
    projectId: string | null,
  ) => ProjectFileRecord;
  onUpdateExternalLink?: (fileId: string, draft: CloudLinkDraft) => void;
  onToggleExternalLinkStatus?: (fileId: string) => void;
  onDownloadRevision?: (file: ProjectFileRecord, revision: number) => void;
  onAttachToNewRequest?: (file: ProjectFileRecord) => void;
  onSendToChat?: (file: ProjectFileRecord) => void;
}

const SECTIONS: EngineeringSection[] = ['ОВиК', 'ДУ', 'Холод', 'КИПиА', 'Менеджер'];
const THEME_STORAGE_KEY = 'veza_theme_v1';
const INPUT_CLASS =
  'w-full h-8 px-2.5 text-[13px] leading-5 bg-[var(--surface)] border border-[var(--line-2)] rounded text-[var(--text)] placeholder:text-[var(--text-3)] focus:outline-none focus:border-[var(--accent)] transition-colors';
const CARD_CLASS =
  'rounded-md border border-[var(--line)] bg-[var(--surface)] shadow-[inset_0_1px_0_rgba(255,255,255,0.65),0_1px_2px_rgba(14,28,21,0.04)] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_2px_8px_rgba(0,0,0,0.24)] transition-colors';

function readFallbackTheme(): ThemeMode {
  if (typeof document !== 'undefined') {
    const dataTheme = document.documentElement.dataset.theme;
    if (dataTheme === 'dark' || dataTheme === 'light') {
      return dataTheme;
    }
    if (document.documentElement.classList.contains('dark')) {
      return 'dark';
    }
  }
  if (typeof window !== 'undefined') {
    try {
      const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
      if (stored === 'dark' || stored === 'light') {
        return stored;
      }
    } catch {
      // Игнорируем ограничения доступа к localStorage.
    }
  }
  return 'light';
}

function applyFallbackTheme(next: ThemeMode): void {
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.theme = next;
    document.documentElement.classList.toggle('dark', next === 'dark');
  }
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // Игнорируем ограничения доступа к localStorage.
    }
  }
}

export const ProfileSection: React.FC<ProfileSectionProps> = ({
  currentUser,
  sessions,
  onRefresh,
  onSignOut,
  theme,
  onChangeTheme,
  allProjects = [],
  activeProject = null,
  files = [],
  initialTab = 'profile',
  onUploadFile,
  onAddExternalLink,
  onUpdateExternalLink,
  onToggleExternalLinkStatus,
  onDownloadRevision,
  onAttachToNewRequest,
  onSendToChat,
}) => {
  const [activeTab, setActiveTab] = useState<'profile' | 'files'>(initialTab);
  const [internalTheme, setInternalTheme] = useState<ThemeMode>(readFallbackTheme);
  const effectiveTheme: ThemeMode = theme ?? internalTheme;

  const [name, setName] = useState(currentUser.name);
  const [section, setSection] = useState<EngineeringSection>(currentUser.section ?? 'ОВиК');
  const [profileNotice, setProfileNotice] = useState<string | null>(null);
  const [profileError, setProfileError] = useState<string | null>(null);

  const [currentPass, setCurrentPass] = useState('');
  const [newPass, setNewPass] = useState('');
  const [confirmPass, setConfirmPass] = useState('');
  const [passNotice, setPassNotice] = useState<string | null>(null);
  const [passError, setPassError] = useState<string | null>(null);

  const [sessionNotice, setSessionNotice] = useState<string | null>(null);
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [mailPrefs, setMailPrefs] = useState<{ request: boolean; position: boolean; message: boolean }>({
    request: true,
    position: true,
    message: true,
  });
  const [mailNotice, setMailNotice] = useState<string | null>(null);
  const [mailError, setMailError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetch('/api/mail/preferences', { credentials: 'same-origin' })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (active && data?.preferences) setMailPrefs(data.preferences);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const handleToggleTheme = () => {
    const next: ThemeMode = effectiveTheme === 'dark' ? 'light' : 'dark';
    setInternalTheme(next);
    if (onChangeTheme) {
      onChangeTheme(next);
    } else {
      applyFallbackTheme(next);
    }
  };

  const handleToggleMailPref = async (key: 'request' | 'position' | 'message') => {
    const prevValue = mailPrefs[key];
    const nextValue = !prevValue;
    setMailPrefs((cur) => ({ ...cur, [key]: nextValue }));
    setMailNotice(null);
    setMailError(null);
    try {
      const res = await fetch('/api/mail/preferences', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ [key]: nextValue }),
      });
      if (!res.ok) throw new Error(`Ошибка сервера (${res.status})`);
      setMailNotice('Настройки писем сохранены.');
    } catch (err) {
      setMailPrefs((cur) => ({ ...cur, [key]: prevValue }));
      setMailError(err instanceof Error && err.message ? err.message : 'Не удалось сохранить настройки писем.');
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileError(null);
    setProfileNotice(null);
    setBusy(true);
    try {
      await updateMyProfile({ name, section });
      await onRefresh();
      setProfileNotice('Профиль обновлён.');
    } catch (err) {
      setProfileError(err instanceof ApiError ? err.message : 'Не удалось сохранить профиль.');
    } finally {
      setBusy(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPassError(null);
    setPassNotice(null);
    if (newPass !== confirmPass) {
      setPassError('Новый пароль и подтверждение не совпадают.');
      return;
    }
    setBusy(true);
    try {
      await changePassword(currentPass, newPass);
      await onRefresh();
      setCurrentPass('');
      setNewPass('');
      setConfirmPass('');
      setPassNotice('Пароль изменён. На других устройствах нужно войти заново.');
    } catch (err) {
      setPassError(err instanceof ApiError ? err.message : 'Не удалось изменить пароль.');
    } finally {
      setBusy(false);
    }
  };

  const handleRevokeOthers = async () => {
    setBusy(true);
    setSessionNotice(null);
    setSessionError(null);
    try {
      await revokeOtherSessions();
      await onRefresh();
      setSessionNotice('Все остальные сессии завершены.');
    } catch (err) {
      setSessionError(err instanceof ApiError ? err.message : 'Не удалось завершить остальные сессии.');
    } finally {
      setBusy(false);
    }
  };

  const otherSessionsCount = sessions.filter((s) => !s.current).length;
  const handleUploadFile = onUploadFile ?? (() => {});
  const handleDownloadRevision = onDownloadRevision ?? (() => {});

  return (
    <div className="space-y-4">
      {/* User identity card & theme switcher (Stitch v2 _10/code.html) */}
      <section className={`${CARD_CLASS} p-4 flex flex-wrap items-center justify-between gap-4`}>
        <div className="flex items-center gap-3 min-w-0">
          <span
            aria-hidden="true"
            className="w-10 h-10 rounded border border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-text)] text-[13px] font-semibold flex items-center justify-center shrink-0 select-none"
          >
            {currentUser.initials}
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <h1 className="text-[15px] leading-5 font-semibold text-[var(--text)] truncate">
                {currentUser.name}
              </h1>
              <span className="text-[var(--text-3)] text-xs" aria-hidden="true">
                ·
              </span>
              <span className="text-[13px] leading-5 font-medium text-[var(--text-2)] truncate">
                {ROLE_TITLES[currentUser.role]}
              </span>
            </div>
            <p className="text-[12px] leading-4 text-[var(--text-2)] mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
              <span>{currentUser.orgName}</span>
              <span className="text-[var(--text-3)]" aria-hidden="true">
                ·
              </span>
              <span className="font-mono-tech tabular-nums text-[var(--text-2)]">
                {currentUser.email}
              </span>
              {currentUser.accessGrantedAt && (
                <>
                  <span className="text-[var(--text-3)]" aria-hidden="true">
                    ·
                  </span>
                  <span className="font-mono-tech tabular-nums text-[var(--text-3)]">
                    доступ с {formatDateTimeRu(currentUser.accessGrantedAt)}
                  </span>
                </>
              )}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            id="profile-theme-toggle"
            type="button"
            onClick={handleToggleTheme}
            aria-pressed={effectiveTheme === 'dark'}
            title={
              effectiveTheme === 'dark'
                ? 'Переключить на светлую тему'
                : 'Переключить на тёмную тему'
            }
            className="h-8 px-3 rounded border border-[var(--line-2)] bg-[var(--side)] hover:bg-[var(--hover)] text-[var(--text)] inline-flex items-center gap-1.5 text-[12px] leading-4 font-medium cursor-pointer whitespace-nowrap transition-colors"
          >
            <Contrast className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>Светлая / Тёмная тема</span>
          </button>
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-sm bg-[var(--green-soft)] text-[var(--green-text)] text-[12px] leading-4 font-medium">
            <BadgeCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>Организация подтверждена</span>
          </span>
          <button
            type="button"
            onClick={onSignOut}
            className="inline-flex items-center gap-1.5 h-8 px-3 text-[12px] leading-4 font-medium text-[var(--rose-text)] bg-[var(--rose-soft)] hover:opacity-90 border border-[var(--line)] rounded cursor-pointer whitespace-nowrap transition-opacity"
          >
            <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Выйти из аккаунта</span>
          </button>
        </div>
      </section>

      {/* Profile / My Files tab switcher */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          role="tablist"
          aria-label="Разделы профиля"
          className="inline-flex items-center gap-0.5 rounded-md border border-[var(--line)] bg-[var(--side)] p-0.5"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'profile'}
            onClick={() => setActiveTab('profile')}
            className={`inline-flex items-center gap-1.5 h-7 px-3 text-[12px] leading-4 rounded transition-colors cursor-pointer ${
              activeTab === 'profile'
                ? 'bg-[var(--surface)] text-[var(--accent-text)] font-semibold border border-[var(--line)] shadow-sm'
                : 'text-[var(--text-2)] hover:text-[var(--text)] hover:bg-[var(--hover)] font-medium border border-transparent'
            }`}
          >
            <User className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Профиль и устройства</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'files'}
            onClick={() => setActiveTab('files')}
            className={`inline-flex items-center gap-1.5 h-7 px-3 text-[12px] leading-4 rounded transition-colors cursor-pointer ${
              activeTab === 'files'
                ? 'bg-[var(--surface)] text-[var(--accent-text)] font-semibold border border-[var(--line)] shadow-sm'
                : 'text-[var(--text-2)] hover:text-[var(--text)] hover:bg-[var(--hover)] font-medium border border-transparent'
            }`}
          >
            <FolderOpen className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Мои файлы</span>
            {files.length > 0 && (
              <span className="font-mono-tech tabular-nums text-[11px] leading-[14px] px-1.5 py-px rounded-sm bg-[var(--accent-soft)] text-[var(--accent-text)]">
                {files.length}
              </span>
            )}
          </button>
        </div>
      </div>

      {activeTab === 'files' ? (
        <div className={`${CARD_CLASS} overflow-hidden min-h-[540px] flex flex-col`}>
          <FilesSection
            activeProject={activeProject}
            projects={allProjects}
            files={files}
            initialScope="all"
            onUploadFile={handleUploadFile}
            onAddExternalLink={onAddExternalLink}
            onUpdateExternalLink={onUpdateExternalLink}
            onToggleExternalLinkStatus={onToggleExternalLinkStatus}
            onDownloadRevision={handleDownloadRevision}
            onAttachToNewRequest={onAttachToNewRequest}
            onSendToChat={onSendToChat}
          />
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* Left column: Profile data, Organization & limits, Security & password */}
          <div className="lg:col-span-7 flex flex-col gap-4">
            {/* Edit profile */}
            <form onSubmit={handleSaveProfile} className={`${CARD_CLASS} p-4 flex flex-col gap-3.5`}>
              <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-[var(--line)]">
                <div className="flex items-center gap-2 text-[13px] leading-5 font-semibold text-[var(--text)]">
                  <User className="w-4 h-4 text-[var(--accent)]" aria-hidden="true" />
                  <h2>Данные профиля</h2>
                </div>
                <span className="px-2 py-0.5 rounded-sm bg-[var(--side)] border border-[var(--line)] text-[11px] leading-[14px] font-medium text-[var(--text-2)]">
                  Раздел: {section}
                </span>
              </div>

              {profileError && (
                <div
                  role="alert"
                  className="p-2.5 bg-[var(--rose-soft)] border border-[var(--rose)]/25 rounded text-[12px] leading-4 text-[var(--rose-text)] flex items-center gap-2"
                >
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>{profileError}</span>
                </div>
              )}
              {profileNotice && (
                <div
                  role="status"
                  className="p-2.5 bg-[var(--green-soft)] border border-[var(--green)]/25 rounded text-[12px] leading-4 text-[var(--green-text)] flex items-center gap-2"
                >
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>{profileNotice}</span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="prof-name"
                    className="block text-[12px] leading-4 font-medium text-[var(--text-2)] mb-1"
                  >
                    Имя и фамилия
                  </label>
                  <input
                    id="prof-name"
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className={INPUT_CLASS}
                  />
                </div>

                <div>
                  <label
                    htmlFor="prof-section"
                    className="block text-[12px] leading-4 font-medium text-[var(--text-2)] mb-1"
                  >
                    Основной раздел
                  </label>
                  <select
                    id="prof-section"
                    value={section}
                    onChange={(e) => setSection(e.target.value as EngineeringSection)}
                    className={INPUT_CLASS}
                  >
                    {SECTIONS.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="flex justify-end pt-1">
                <button
                  type="submit"
                  disabled={busy}
                  className="h-8 px-3.5 text-[12px] leading-4 font-semibold text-[var(--accent-on)] bg-[var(--accent)] hover:bg-[var(--accent-hover)] border border-[var(--accent)] rounded cursor-pointer disabled:opacity-60 transition-colors"
                >
                  Сохранить изменения
                </button>
              </div>
            </form>

            {/* Organization & limits */}
            <article className={`${CARD_CLASS} p-4 flex flex-col gap-3`}>
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-[var(--line)]">
                <div className="flex items-center gap-2 text-[13px] leading-5 font-semibold text-[var(--text)]">
                  <Building2 className="w-4 h-4 text-[var(--accent)]" aria-hidden="true" />
                  <h2>Организация и лимиты</h2>
                </div>
                <span className="font-mono-tech tabular-nums text-[11px] leading-[14px] px-2 py-0.5 rounded-sm bg-[var(--side)] border border-[var(--line)] text-[var(--text-2)]">
                  Проекты: {allProjects.length} · Файлы: {files.length}
                </span>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div className="rounded border border-[var(--line)] bg-[var(--side)] px-3 py-2 flex flex-col gap-0.5">
                  <span className="text-[11px] leading-[14px] font-medium text-[var(--text-3)]">
                    Проекты ОВиК
                  </span>
                  <span className="font-mono-tech tabular-nums text-[15px] leading-5 font-semibold text-[var(--text)]">
                    {allProjects.length}
                  </span>
                </div>
                <div className="rounded border border-[var(--line)] bg-[var(--side)] px-3 py-2 flex flex-col gap-0.5">
                  <span className="text-[11px] leading-[14px] font-medium text-[var(--text-3)]">
                    Файлы в диске
                  </span>
                  <span className="font-mono-tech tabular-nums text-[15px] leading-5 font-semibold text-[var(--text)]">
                    {files.length}
                  </span>
                </div>
                <div className="rounded border border-[var(--line)] bg-[var(--side)] px-3 py-2 flex flex-col gap-0.5">
                  <span className="text-[11px] leading-[14px] font-medium text-[var(--text-3)]">
                    Активные сессии
                  </span>
                  <span className="font-mono-tech tabular-nums text-[15px] leading-5 font-semibold text-[var(--text)]">
                    {sessions.length}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-[12px] leading-4 bg-[var(--side)] border border-[var(--line)] rounded p-3">
                <div>
                  <p className="text-[var(--text-3)]">Организация</p>
                  <p className="font-semibold text-[var(--text)] mt-0.5">{currentUser.orgName}</p>
                </div>
                <div>
                  <p className="text-[var(--text-3)]">Куратор / менеджер ВЕЗА</p>
                  <p className="font-semibold text-[var(--text)] mt-0.5">
                    {currentUser.assignedManagerName || 'Внутренняя команда ВЕЗА'}
                  </p>
                </div>
                {currentUser.referralSource && (
                  <div className="sm:col-span-2 pt-2 border-t border-[var(--line)]">
                    <p className="text-[var(--text-3)]">Источник подключения</p>
                    <p className="text-[var(--text)] mt-0.5">{currentUser.referralSource}</p>
                  </div>
                )}
              </div>
            </article>

            {/* Security & password change */}
            <form onSubmit={handleChangePassword} className={`${CARD_CLASS} p-4 flex flex-col gap-3.5`}>
              <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-[var(--line)]">
                <div className="flex items-center gap-2 text-[13px] leading-5 font-semibold text-[var(--text)]">
                  <KeyRound className="w-4 h-4 text-[var(--accent)]" aria-hidden="true" />
                  <h2>Безопасность и смена пароля</h2>
                </div>
                <span className="font-mono-tech tabular-nums text-[11px] leading-[14px] text-[var(--text-3)]">
                  Мин. 8 символов
                </span>
              </div>

              {passError && (
                <div
                  role="alert"
                  className="p-2.5 bg-[var(--rose-soft)] border border-[var(--rose)]/25 rounded text-[12px] leading-4 text-[var(--rose-text)] flex items-center gap-2"
                >
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>{passError}</span>
                </div>
              )}
              {passNotice && (
                <div
                  role="status"
                  className="p-2.5 bg-[var(--green-soft)] border border-[var(--green)]/25 rounded text-[12px] leading-4 text-[var(--green-text)] flex items-center gap-2"
                >
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>{passNotice}</span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label
                    htmlFor="pass-cur"
                    className="block text-[12px] leading-4 font-medium text-[var(--text-2)] mb-1"
                  >
                    Текущий пароль
                  </label>
                  <input
                    id="pass-cur"
                    type="password"
                    autoComplete="current-password"
                    required
                    value={currentPass}
                    onChange={(e) => setCurrentPass(e.target.value)}
                    className={INPUT_CLASS}
                  />
                </div>
                <div>
                  <label
                    htmlFor="pass-new"
                    className="block text-[12px] leading-4 font-medium text-[var(--text-2)] mb-1"
                  >
                    Новый пароль
                  </label>
                  <input
                    id="pass-new"
                    type="password"
                    autoComplete="new-password"
                    maxLength={200}
                    required
                    minLength={8}
                    value={newPass}
                    onChange={(e) => setNewPass(e.target.value)}
                    className={INPUT_CLASS}
                  />
                </div>
                <div>
                  <label
                    htmlFor="pass-confirm"
                    className="block text-[12px] leading-4 font-medium text-[var(--text-2)] mb-1"
                  >
                    Повтор пароля
                  </label>
                  <input
                    id="pass-confirm"
                    type="password"
                    autoComplete="new-password"
                    maxLength={200}
                    required
                    minLength={8}
                    value={confirmPass}
                    onChange={(e) => setConfirmPass(e.target.value)}
                    className={INPUT_CLASS}
                  />
                </div>
              </div>

              <div className="flex justify-end pt-1">
                <button
                  type="submit"
                  disabled={busy}
                  className="h-8 px-3.5 text-[12px] leading-4 font-semibold text-[var(--text)] bg-[var(--side)] hover:bg-[var(--hover)] border border-[var(--line-2)] rounded cursor-pointer disabled:opacity-60 transition-colors"
                >
                  Обновить пароль
                </button>
              </div>
            </form>
          </div>

          {/* Right column: Active devices/sessions & email notifications */}
          <div className="lg:col-span-5 flex flex-col gap-4">
            <article className={`${CARD_CLASS} p-4 flex flex-col gap-3`}>
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-[var(--line)]">
                <div className="flex items-center gap-2 text-[13px] leading-5 font-semibold text-[var(--text)]">
                  <MonitorSmartphone className="w-4 h-4 text-[var(--accent)]" aria-hidden="true" />
                  <h2>Активные сессии и устройства</h2>
                  <span className="font-mono-tech tabular-nums text-[11px] leading-[14px] px-1.5 py-px rounded-sm bg-[var(--side)] border border-[var(--line)] text-[var(--text-2)]">
                    {sessions.length}
                  </span>
                </div>
                {otherSessionsCount > 0 ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleRevokeOthers()}
                    className="text-[12px] leading-4 font-medium text-[var(--rose-text)] hover:underline cursor-pointer disabled:opacity-60"
                  >
                    Завершить остальные (
                    <span className="font-mono-tech tabular-nums">{otherSessionsCount}</span>)
                  </button>
                ) : (
                  <ShieldCheck className="w-4 h-4 text-[var(--green)]" aria-hidden="true" />
                )}
              </div>

              {sessionError && (
                <div
                  role="alert"
                  className="p-2.5 bg-[var(--rose-soft)] border border-[var(--rose)]/25 rounded text-[12px] leading-4 text-[var(--rose-text)] flex items-center gap-2"
                >
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>{sessionError}</span>
                </div>
              )}
              {sessionNotice && (
                <div
                  role="status"
                  className="p-2.5 bg-[var(--green-soft)] border border-[var(--green)]/25 rounded text-[12px] leading-4 text-[var(--green-text)]"
                >
                  {sessionNotice}
                </div>
              )}

              <ul className="flex flex-col gap-2">
                {sessions.map((s) => (
                  <li
                    key={s.id}
                    className={`rounded border border-[var(--line)] p-2.5 flex items-center justify-between gap-2.5 ${
                      s.current ? 'bg-[var(--side)]' : 'bg-[var(--surface)]'
                    }`}
                  >
                    <div className="flex items-start gap-2.5 min-w-0">
                      {/ipad|iphone|ios|android/i.test(s.deviceLabel) ? (
                        <Smartphone
                          className="w-4 h-4 text-[var(--text-3)] shrink-0 mt-0.5"
                          aria-hidden="true"
                        />
                      ) : (
                        <Laptop
                          className="w-4 h-4 text-[var(--text-3)] shrink-0 mt-0.5"
                          aria-hidden="true"
                        />
                      )}
                      <div className="min-w-0">
                        <p className="text-[13px] leading-5 font-semibold text-[var(--text)] truncate">
                          {s.deviceLabel}
                          {s.current ? ' (Текущее)' : ''}
                        </p>
                        <p className="font-mono-tech tabular-nums text-[11px] leading-4 text-[var(--text-2)] mt-0.5">
                          {s.location} · активность {formatRelativeTimeRu(s.lastActiveAt)}
                        </p>
                      </div>
                    </div>
                    {s.current && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-sm bg-[var(--green-soft)] text-[var(--green-text)] text-[11px] leading-[14px] font-medium whitespace-nowrap shrink-0">
                        <span
                          className="w-1.5 h-1.5 rounded-full bg-[var(--green)]"
                          aria-hidden="true"
                        />
                        Активно
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </article>

            <article className={`${CARD_CLASS} p-4 flex flex-col gap-3`}>
              <div className="flex items-center gap-2 pb-2.5 border-b border-[var(--line)] text-[13px] leading-5 font-semibold text-[var(--text)]">
                <Mail className="w-4 h-4 text-[var(--accent)]" aria-hidden="true" />
                <h2>Письма и уведомления</h2>
              </div>

              {mailError && (
                <div
                  role="alert"
                  className="p-2 bg-[var(--rose-soft)] border border-[var(--rose)]/25 rounded text-[12px] leading-4 text-[var(--rose-text)] flex items-center gap-2"
                >
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>{mailError}</span>
                </div>
              )}
              {mailNotice && (
                <div
                  role="status"
                  className="p-2 bg-[var(--green-soft)] border border-[var(--green)]/25 rounded text-[12px] leading-4 text-[var(--green-text)]"
                >
                  {mailNotice}
                </div>
              )}

              <div className="flex flex-col gap-2 text-[12px] leading-4 text-[var(--text-2)]">
                <label className="flex items-start gap-2.5 p-2 rounded border border-[var(--line)] bg-[var(--side)] hover:bg-[var(--hover)] cursor-pointer transition-colors">
                  <input
                    type="checkbox"
                    checked={mailPrefs.request}
                    onChange={() => void handleToggleMailPref('request')}
                    className="mt-0.5 accent-[var(--accent)]"
                  />
                  <span>Ход заявок (принята, нужен ответ, результат готов, закрыта)</span>
                </label>
                <label className="flex items-start gap-2.5 p-2 rounded border border-[var(--line)] bg-[var(--side)] hover:bg-[var(--hover)] cursor-pointer transition-colors">
                  <input
                    type="checkbox"
                    checked={mailPrefs.position}
                    onChange={() => void handleToggleMailPref('position')}
                    className="mt-0.5 accent-[var(--accent)]"
                  />
                  <span>Решения по позициям (проверена, исправлена, отклонена)</span>
                </label>
                <label className="flex items-start gap-2.5 p-2 rounded border border-[var(--line)] bg-[var(--side)] hover:bg-[var(--hover)] cursor-pointer transition-colors">
                  <input
                    type="checkbox"
                    checked={mailPrefs.message}
                    onChange={() => void handleToggleMailPref('message')}
                    className="mt-0.5 accent-[var(--accent)]"
                  />
                  <span>Новые сообщения ВЕЗА (сводкой раз в 10 минут)</span>
                </label>
              </div>

              <p className="text-[11px] leading-4 text-[var(--text-3)]">
                Обязательные письма (коды, приглашения, сброс пароля и статус доступа) приходят всегда.
              </p>
            </article>

            <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-md border border-[var(--line)] bg-[var(--side)] text-[11px] text-[var(--text-2)]">
              <span>ВЕЗА · Личный кабинет проектировщика (LKOUT)</span>
              <span className="font-mono-tech tabular-nums font-medium text-[var(--text)]">
                {typeof __APP_VERSION_LABEL__ !== 'undefined' ? __APP_VERSION_LABEL__ : 'beta 2.0.0'}
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
