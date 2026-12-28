/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import LinkLockSync from './components/explorer/LinkLockSync';
import React, { Suspense, lazy } from 'react';
import { HashRouter as Router, Routes, Route, useLocation, useNavigate } from 'react-router-dom';
import { useStore } from './store/store';
import Layout from './components/Layout';
import Login from './screens/Login';

// Стикер открывается отдельным окном Electron — вне рабочего стола
const StickerWindow = lazy(() => import('./screens/StickerWindow'));

import { SocketProvider } from './components/SocketProvider';
import { ServerGate } from './components/BootSplash';
import ReportDialog, { openReport } from './components/errors/ReportDialog';
import DeveloperContact from './components/DeveloperContact';
import FloatingFrame from './components/window/FloatingFrame';
import TagNavigationPanel from './components/TagNavigationPanel';
import GuideSpotlight from './components/guide/GuideSpotlight';
import { useGuideStore } from './guide/store';
import { setSessionNotice } from './lib/sessionNotice';
import { Bug } from 'lucide-react';
import OwnedFileShareSync from './components/explorer/OwnedFileShareSync';
import { ENV_CONFIG } from './config/env';
import { syncEntityIdMigrationHistory } from './lib/entityIdLocalMigration';

/** Перечитывает журнал сервера, чтобы локальные ссылки на проекты обновлялись на всех компьютерах. */
function EntityIdMigrationSync() {
  const userId = useStore((state) => state.user?.id);
  React.useEffect(() => {
    if (!userId) return;
    return syncEntityIdMigrationHistory(ENV_CONFIG.apiUrl);
  }, [userId]);
  return null;
}

function ScreenLoader() {
  return (
    <div className="w-full h-full flex items-center justify-center py-24">
      <div className="w-8 h-8 rounded-full border-2 border-emerald-500 border-t-transparent animate-spin" />
    </div>
  );
}

/** Верхняя панелька окна (components/window/FloatingFrame): кнопка сообщения о проблеме и связь с разработчиком. */
function AppTitleBar() {
  const getLane = () => ({ x: 0, y: 0, w: window.innerWidth, h: window.innerHeight });
  const location = useLocation();
  return (
    <FloatingFrame
      label="Flux" ariaLabel="Управление окном Flux" closeTitle="Закрыть Flux" getLane={getLane}
      hidden={location.pathname === '/sticker'}
      extra={({ btn, btnBox, noDrag }) => (
        <>
          {/* Единственная дверь к сообщению о сбое: слова человека уходят администратору в «Ошибки» */}
          <button
            type="button"
            onClick={() => openReport()}
            title="Сообщить о проблеме"
            aria-label="Сообщить о проблеме"
            data-problem-toggle
            style={{ ...noDrag, ...btnBox }}
            className={`${btn} relative rounded-lg hover:bg-slate-800`}
          >
            <Bug className="w-3.5 h-3.5" />
          </button>
          <DeveloperContact buttonClassName={btn} buttonStyle={{ ...noDrag, ...btnBox }} />
        </>
      )}
    />
  );
}


function AnimatedRoutes() {
  const user = useStore((state) => state.user);
  const location = useLocation();
  const navigate = useNavigate();

  // Flux Guide получает навигатор, профиль и активный проект от оболочки.
  React.useLayoutEffect(() => {
    const g = useGuideStore.getState();
    g.setNavigator((path: string) => navigate(path));
    g.setUserGetter(() => useStore.getState().user ? { id: useStore.getState().user!.id, name: useStore.getState().user!.name } : null);
    g.setActiveProjectGetter(() => {
      const p = useStore.getState().activeProject;
      return p ? { id: p.id, name: p.name } : null;
    });
  }, [navigate, user?.id]);

  // Сессия API истекла или профиль отключён (401 от сервера) → на экран входа
  React.useEffect(() => {
    const onExpired = (event: Event) => {
      if (useStore.getState().user) {
        setSessionNotice((event as CustomEvent).detail?.reason || 'Сеанс закончился. Войдите заново.');
        useStore.getState().setUser(null);
      }
    };
    window.addEventListener('flux:auth-expired', onExpired);
    return () => window.removeEventListener('flux:auth-expired', onExpired);
  }, []);

  // Save the user's active route path when they interact
  React.useEffect(() => {
    if (user && location.pathname !== '/sticker') {
      localStorage.setItem(`pdm_last_path_${user.id}`, location.pathname + location.search);
    }
  }, [location, user]);

  // The saved window layout is authoritative: a stale last route could reopen
  // a closed editor or restore a deliberately minimized window after login.
  React.useEffect(() => {
    if (!user && location.pathname !== '/') navigate('/', { replace: true });
  }, [user?.id]);

  // Окно-стикер открывается отдельным окном Electron: не требуем повторного входа
  if (location.pathname === '/sticker') {
    return (
      <Suspense fallback={<ScreenLoader />}>
        <StickerWindow />
      </Suspense>
    );
  }

  // Пульт захвата — тоже отдельное окно. Данных проекта он не трогает,
  // только следит за буфером, поэтому входа не требует
  if (!user) {
    return <Login />;
  }

  // Разделы держит «живыми» рабочий стол внутри Layout (keep-alive + панели),
  // поэтому здесь один маршрут: Layout сам решает, какой раздел показать по URL.
  return (
    <div className="w-full h-full flex flex-col overflow-hidden">
      <Suspense fallback={<ScreenLoader />}>
        <Routes location={location}>
          {/* Standing standalone route outside the layout to prevent Sidebar/Header replication */}
          <Route path="/sticker" element={<StickerWindow />} />
          <Route path="*" element={<Layout />} />
        </Routes>
      </Suspense>
    </div>
  );
}

export default function App() {
  return (
    <Router>
      <SocketProvider>
        <div className="w-full h-screen flex flex-col overflow-hidden">
          <AppTitleBar />
          <div className="flex-1 min-h-0 overflow-hidden relative">
            {/* Пока встроенный сервер поднимается — анимированная заставка вместо пустого экрана */}
            <ServerGate>
              <EntityIdMigrationSync />
              <LinkLockSync />
              <AnimatedRoutes />
              <TagNavigationPanel />
              <OwnedFileShareSync />
            </ServerGate>
          </div>
        </div>
        <ReportDialog />
        <GuideSpotlight />
      </SocketProvider>
    </Router>
  );
}
