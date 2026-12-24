/**
 * Выбранный проект не отстаёт от базы.
 *
 * Имя и код активного проекта лежат копией у сотрудника. Коллега переименовал проект, закрыл
 * к нему доступ или удалил его — копия об этом не знала, и программы открывались с проектом,
 * которого уже нет. Сверяемся при выборе, при входе и по событию «проект изменился».
 */
import { dataService } from '../services/dataService';
import { useStore } from '../store/store';
import { useToastStore } from '../store/toastStore';

async function verify(): Promise<void> {
  const { user, activeProject } = useStore.getState();
  if (!user || !activeProject) return;
  const list = await dataService.getProjects().catch(() => null);
  // Нет связи — это не «проекта нет»; пока спрашивали, могли выбрать другой
  const now = useStore.getState();
  if (!list || now.user?.id !== user.id || now.activeProject?.id !== activeProject.id) return;
  const fresh = list.find((p) => p.id === activeProject.id);
  if (!fresh) {
    now.setActiveProject(null);
    useToastStore.getState().addToast(`Проект «${activeProject.name}» удалён или закрыт для вас. Выберите другой справа внизу.`, 'info');
  } else if (fresh.name !== activeProject.name || (fresh.code || '') !== ((activeProject as any).code || '')) now.setActiveProject(fresh);
}

let last = '';
useStore.subscribe((s) => {
  const key = `${s.user?.id || ''}:${s.activeProject?.id || ''}`;
  if (key === last) return;
  last = key;
  if (s.user && s.activeProject) void verify();
});

if (typeof window !== 'undefined' && window.addEventListener) {
  window.addEventListener('socket:project:changed', (e) => {
    const id = (e as CustomEvent).detail?.projectId;
    if (id && id === useStore.getState().activeProject?.id) void verify();
  });
}
