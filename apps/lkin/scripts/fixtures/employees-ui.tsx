import React from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import UsersManagement from '../../src/screens/UsersManagement';
import ModalProvider from '../../src/components/ModalProvider';
import { useStore } from '../../src/store/store';
import '../../src/index.css';
// Обычный администратор без единой личной записи прав: сотрудников он ведёт по умолчанию
useStore.setState({ user: { id: 'admin', name: 'Админ', role: 'ADMIN', isActive: true, permissions: null } as any });
createRoot(document.getElementById('mount')!).render(<MemoryRouter><UsersManagement /><ModalProvider /></MemoryRouter>);
