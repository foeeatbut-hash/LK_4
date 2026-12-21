import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { fetchPortalCounts, signOut } from './api';
import type { AuthScreenMode } from './components/auth/AuthFlow';
import type { PortalSyncCounts } from './components/cabinet/VezaCabinetApp';
import { ErrorBoundary } from './components/ErrorBoundary';
import { VortexLoader } from './components/VortexLoader';
import type {
  AppView,
  CabinetNavigationIntent,
  ThemeMode,
  UserProfile,
} from './types/hvac';
import { applyThemeToDocument, getInitialTheme } from './utils/theme';
import { applyPwaUpdate, dismissPwaUpdate, usePwaState } from './utils/pwa';

// Три крупных экрана грузятся по мере надобности: вход не тянет код кабинета, кабинет — код обзорного портала.
const AuthFlow = lazy(() => import('./components/auth/AuthFlow').then((m) => ({ default: m.AuthFlow })));
const VezaCabinetApp = lazy(() =>
  import('./components/cabinet/VezaCabinetApp').then((m) => ({ default: m.VezaCabinetApp })),
);
const CabinetPortalLanding = lazy(() =>
  import('./components/CabinetPortalLanding').then((m) => ({ default: m.CabinetPortalLanding })),
);

function parseInitialRoute(): {
  view: AppView;
  authMode: AuthScreenMode;
  inviteToken: string | null;
} {
  const params = new URLSearchParams(window.location.search);
  const invite = params.get('invite');
  if (invite) {
    return { view: 'auth', authMode: 'invite', inviteToken: invite };
  }
  if (params.get('login') === '1' || params.get('auth') === '1') {
    return { view: 'auth', authMode: 'login', inviteToken: null };
  }
  if (params.get('autostart') === '1' || params.has('project')) {
    return { view: 'account', authMode: 'login', inviteToken: null };
  }
  return { view: 'portal', authMode: 'login', inviteToken: null };
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

export default function App() {
  const [theme, setTheme] = useState<ThemeMode>(() => getInitialTheme());

  useEffect(() => {
    applyThemeToDocument(theme);
  }, [theme]);

  const [initialRoute] = useState(() => parseInitialRoute());
  const [appView, setAppView] = useState<AppView>(initialRoute.view);
  const [authMode, setAuthMode] = useState<AuthScreenMode>(initialRoute.authMode);
  const [inviteToken, setInviteToken] = useState<string | null>(initialRoute.inviteToken);
  const [authKey, setAuthKey] = useState(0);

  // Lazily mount the cabinet on first entry, then preserve workspace state across portal round-trips
  const [cabinetMounted, setCabinetMounted] = useState<boolean>(
    initialRoute.view === 'account',
  );
  const [cabinetSessionKey, setCabinetSessionKey] = useState(0);

  const [cabinetIntent, setCabinetIntent] = useState<CabinetNavigationIntent>(() => {
    const sec = new URLSearchParams(window.location.search).get('section');
    const allowed = ['summary', 'calculations', 'selection', 'requests', 'communication', 'profile', 'invites'];
    return { section: (sec && allowed.includes(sec) ? sec : 'summary') as CabinetNavigationIntent['section'] };
  });
  const pwa = usePwaState();
  const [navigationTick, setNavigationTick] = useState(0);

  // Loaded asynchronously from src/api — zero hardcoded fallback counts or names
  const [authenticated, setAuthenticated] = useState<boolean>(false);
  const [sessionChecking, setSessionChecking] = useState<boolean>(
    initialRoute.view === 'account',
  );
  const [enteringCabinet, setEnteringCabinet] = useState<boolean>(false);
  const transitionTimerRef = useRef<number | null>(null);
  const [counts, setCounts] = useState<PortalSyncCounts>({
    drafts: 0,
    unread: 0,
    userLabel: '',
  });

  const triggerCabinetTransition = useCallback(() => {
    if (prefersReducedMotion()) {
      setEnteringCabinet(false);
      return;
    }
    if (transitionTimerRef.current !== null) {
      window.clearTimeout(transitionTimerRef.current);
    }
    setEnteringCabinet(true);
    transitionTimerRef.current = window.setTimeout(() => {
      setEnteringCabinet(false);
      transitionTimerRef.current = null;
    }, 420);
  }, []);

  useEffect(() => {
    return () => {
      if (transitionTimerRef.current !== null) {
        window.clearTimeout(transitionTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    let active = true;
    void fetchPortalCounts()
      .then((res) => {
        if (!active) return;
        setAuthenticated(res.authenticated);
        setCounts({
          drafts: res.drafts,
          unread: res.unread,
          userLabel: res.userLabel,
        });
      })
      .catch(() => {
        // Keep safe empty counts if initial portal summary fetch fails
      })
      .finally(() => {
        if (!active) return;
        setSessionChecking(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const handleOpenAuth = useCallback((mode: AuthScreenMode = 'login', token: string | null = null) => {
    setAuthMode(mode);
    setInviteToken(token);
    setAuthKey((k) => k + 1);
    setAppView('auth');
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, []);

  const handleEnterAccount = useCallback(
    (intent?: CabinetNavigationIntent) => {
      if (!authenticated) {
        handleOpenAuth('login', null);
        return;
      }
      const nextIntent: CabinetNavigationIntent = intent ?? {
        section: 'summary',
        preserveIfLoaded: true,
      };
      triggerCabinetTransition();
      setCabinetIntent(nextIntent);
      setNavigationTick((t) => t + 1);
      setCabinetMounted(true);
      setAppView('account');
      window.scrollTo({ top: 0, behavior: 'instant' });
    },
    [authenticated, handleOpenAuth, triggerCabinetTransition],
  );

  const handleAuthenticated = useCallback(
    (user: UserProfile) => {
      setAuthenticated(true);
      setCounts((prev) => ({
        ...prev,
        userLabel: `${user.name} · ${user.orgName}`,
      }));
      // Clear ?invite= / ?login= / ?auth= from the URL so reload opens cleanly without re-triggering entry flags
      if (
        window.location.search.includes('invite=') ||
        window.location.search.includes('login=') ||
        window.location.search.includes('auth=')
      ) {
        window.history.replaceState({}, '', window.location.pathname);
      }
      triggerCabinetTransition();
      setCabinetIntent({ section: 'summary' });
      setCabinetSessionKey((k) => k + 1);
      setCabinetMounted(true);
      setAppView('account');
      window.scrollTo({ top: 0, behavior: 'instant' });
    },
    [triggerCabinetTransition],
  );

  const handleSignedOut = useCallback(() => {
    setCabinetMounted(false);
    setAuthenticated(false);
    setCounts({ drafts: 0, unread: 0, userLabel: '' });
    handleOpenAuth('login', null);
  }, [handleOpenAuth]);

  const handleOpenInvitePreview = useCallback(
    (token: string) => {
      void signOut().finally(() => {
        setCabinetMounted(false);
        setAuthenticated(false);
        setCounts({ drafts: 0, unread: 0, userLabel: '' });
        handleOpenAuth('invite', token);
      });
    },
    [handleOpenAuth],
  );

  const handleBackToPortal = useCallback(() => {
    setAppView('portal');
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, []);

  const handleSyncCounts = useCallback((next: PortalSyncCounts) => {
    setAuthenticated(true);
    setCounts((prev) =>
      prev.drafts === next.drafts &&
      prev.unread === next.unread &&
      prev.userLabel === next.userLabel
        ? prev
        : next,
    );
  }, []);

  return (
    <ErrorBoundary>
      <Suspense
        fallback={
          <VortexLoader
            fullScreen
            title="Вход в кабинет…"
            subtitle={counts.userLabel || undefined}
          />
        }
      >
        {appView === 'portal' && (
          <CabinetPortalLanding
            draftCount={counts.drafts}
            unreadMessages={counts.unread}
            userLabel={counts.userLabel}
            authenticated={authenticated}
            theme={theme}
            onChangeTheme={setTheme}
            onEnterAccount={handleEnterAccount}
            onOpenAuth={() => handleOpenAuth('login', null)}
          />
        )}

        {appView === 'auth' && (
          <AuthFlow
            key={`${authKey}-${authMode}-${inviteToken ?? ''}`}
            initialMode={authMode}
            initialInviteToken={inviteToken}
            theme={theme}
            onChangeTheme={setTheme}
            onAuthenticated={handleAuthenticated}
            onBackToPortal={handleBackToPortal}
          />
        )}

        {cabinetMounted && (
          <VezaCabinetApp
            key={cabinetSessionKey}
            visible={appView === 'account'}
            initialIntent={cabinetIntent}
            navigationTick={navigationTick}
            theme={theme}
            onChangeTheme={setTheme}
            onBackToPortal={handleBackToPortal}
            onSignedOut={handleSignedOut}
            onOpenInvitePreview={handleOpenInvitePreview}
            onSyncCounts={handleSyncCounts}
          />
        )}
      </Suspense>

      {(sessionChecking || enteringCabinet) && appView === 'account' && (
        <div className="fixed inset-0 z-[85]">
          <VortexLoader
            fullScreen
            title="Вход в кабинет…"
            subtitle={counts.userLabel || undefined}
          />
        </div>
      )}

      {pwa.updateAvailable && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-4 right-4 z-[90] flex items-center gap-3 rounded-xl border border-[var(--line)] bg-[var(--surface)] px-4 py-2.5 text-xs text-[var(--text)] shadow-md"
        >
          <span>Доступна новая версия</span>
          <button
            type="button"
            onClick={applyPwaUpdate}
            className="rounded-lg bg-[var(--accent)] px-2.5 py-1 font-semibold text-[var(--accent-on)] hover:opacity-90 cursor-pointer"
          >
            Обновить
          </button>
          <button
            type="button"
            onClick={dismissPwaUpdate}
            aria-label="Скрыть"
            className="text-[var(--text-2)] hover:text-[var(--text)] cursor-pointer"
          >
            ×
          </button>
        </div>
      )}
    </ErrorBoundary>
  );
}
