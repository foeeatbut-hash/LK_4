/**
 * Стенд экрана E3 целиком («Выгрузка», «Настройки», «Нет данных»): сервер подменён
 * запросами в самом тесте. Проект и сотрудник выбраны здесь же, до отрисовки; `?right=no` — без права выгрузки.
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import E3Screen from '../../src/screens/E3Screen';
import ToastProvider from '../../src/components/ToastProvider';
import ModalProvider from '../../src/components/ModalProvider';
import { PaneContext } from '../../src/lib/paneTitle';
import { useStore } from '../../src/store/store';
import '../../src/index.css';

const params = new URLSearchParams(location.search);
if (params.get('theme') === 'dark') document.documentElement.classList.add('dark');
useStore.setState({ activeProject: { id: 'p1', name: 'Тестовый проект' } as any, user: { id: 'u1', name: 'Инженер', role: params.get('right') === 'no' ? 'ENGINEER_VENT' : 'ADMIN', isActive: true, perms: [] } as any });

createRoot(document.getElementById('mount')!).render(
  <PaneContext.Provider value="win:e3-gaps-ui">
    <MemoryRouter initialEntries={[`/e3${params.get('position') ? `?position=${params.get('position')}` : ''}`]}><div className="h-full"><E3Screen /></div></MemoryRouter>
    <ModalProvider />
    <ToastProvider />
  </PaneContext.Provider>,
);
