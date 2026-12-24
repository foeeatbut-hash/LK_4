/**
 * Кто сидит за рабочим столом.
 *
 * Вошёл человек — поднимаем его стол, вышел — убираем. Окна, значки и настройки
 * объявляются сами (shell.register), здесь только вход, выход и поводы
 * свериться с базой.
 */
import { create } from 'zustand';
import { SHELL_CLIENT, shell } from '../lib/shell';
import { forgetPrefs, onPref } from '../lib/userPrefs';
import { beforeSessionClose } from '../lib/closeGuard';
import { applyDensity, useStore, type Density } from './store';

/**
 * Стол готов к показу. На своём компьютере — сразу, из копии. На новом ждём
 * базу: начальные значки, которые через мгновение сменятся своими, выглядят
 * как потерянный стол. Дольше полутора секунд не ждём — работать важнее.
 */
export const useShellReady = create<{ ready: boolean }>(() => ({ ready: false }));
const WAIT = 1_500;

let bound: string | null = null;
function bind(userId: string | null): void {
  if (userId === bound) return;
  bound = userId;
  if (!userId) { shell.unbind(); forgetPrefs(); useShellReady.setState({ ready: false }); return; }
  forgetPrefs();
  const loading = shell.bind(userId);
  const ready = () => { if (bound === userId) useShellReady.setState({ ready: true }); };
  useShellReady.setState({ ready: shell.hasCopy('desk') || shell.hasCopy('windows') });
  const timer = setTimeout(ready, WAIT);
  (timer as any)?.unref?.();
  void loading.then(ready);
}

// Вид программы и проект, с которым работали, приходят вместе с человеком. Копия в
// браузере остаётся: по ней экран входа красится до того, как ответит база
onPref('shell.theme', (theme) => {
  if ((theme !== 'light' && theme !== 'dark') || theme === useStore.getState().theme) return;
  document.documentElement.classList.toggle('dark', theme === 'dark');
  try { localStorage.setItem('theme', theme); } catch { /* приватный режим */ }
  useStore.setState({ theme });
});
onPref('shell.density', (density: Density) => {
  if (!['compact', 'standard', 'comfortable'].includes(density) || density === useStore.getState().density) return;
  applyDensity(density);
  useStore.setState({ density });
});
// Проект — только если здесь он ещё не выбран: сменить его посреди работы, потому
// что на другом компьютере открыли другой, значило бы подменить всё на экране
onPref('shell.project', (project) => {
  const { user, activeProject } = useStore.getState();
  if (user && !activeProject && typeof project?.id === 'string') useStore.setState({ activeProject: project });
});

bind(useStore.getState().user?.id || null);
useStore.subscribe((state) => bind(state.user?.id || null));

// Выход и обновление программы: последняя перестановка окон должна успеть в базу
beforeSessionClose(() => shell.flush());

if (typeof window !== 'undefined' && window.addEventListener) {
  window.addEventListener('pagehide', () => shell.leave());
  document.addEventListener?.('visibilitychange', () => { if (document.visibilityState === 'hidden') shell.leave(); });
  let asked = 0;
  // Событие с другого компьютера может не дойти: вернулись к окну — сверяемся сами
  window.addEventListener('focus', () => {
    if (Date.now() - asked < 20_000) return;
    asked = Date.now();
    void shell.refresh();
  });
  window.addEventListener('socket:shell:changed', (e) => {
    const { part, version, by } = (e as CustomEvent).detail || {};
    if (by !== SHELL_CLIENT) shell.changed(String(part), Number(version) || 0);
  });
}
