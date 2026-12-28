import React from 'react';
import { useNavigate } from 'react-router-dom';
import { useStore } from '../store/store';
import ToastProvider from './ToastProvider';
import ModalProvider from './ModalProvider';
import FluxSaveHost from './explorer/FluxSaveDialog';
import { dataService } from '../services/dataService';
import { useLogStore } from '../store/logStore';
import RightDock from './RightDock';
import PageMenu from './PageMenu';
import CommandBar from './CommandBar';
import { useReminderStore, onReminder } from '../store/reminderStore';
import { useShellNotifyStore, toastOf } from '../store/shellNotifyStore';
import { isQuiet } from '../lib/notifCenter';
import { onFreshNotifications } from '../store/notificationStore';
import { shouldPopup, shouldSound, playNotifSound } from '../lib/notifPrefs';
import NotifyToasts from './shell/NotifyToasts';
import { useNotificationStore } from '../store/notificationStore';
import { useFeedbackStore } from '../store/feedbackStore';
import { resumeQueue, submissionQueue } from '../feedback/submissionQueue';
import { getMeta } from '../feedback/feedbackApi';
import Taskbar from './Taskbar';
import WindowsLayer from './WindowsLayer';
import { BAR_H } from '../lib/metrics';
import { useTranslateStore } from '../store/translateStore';
import QuickTranslate from './translate/QuickTranslate';
import { useModalStore } from '../store/modalStore';

import { useShallow } from 'zustand/react/shallow';
import { isSecondScreen } from '../lib/shell';
// Диалоги программы вместо системных окон Windows
const { openAlert } = useModalStore.getState();

/**
 * Состояние окна: свёрнуто ли и в фокусе ли оно. Вкладка браузера сама
 * решает за себя — считаем, что человек смотрит сюда, и наружу ничего не шлём.
 */
async function windowState(): Promise<{ minimized: boolean; focused: boolean }> {
  return { minimized: false, focused: true };
}

/**
 * Уведомление на рабочий стол: у вкладки браузера системных уведомлений нет,
 * поэтому ничего не делаем — новое видно в центре уведомлений программы.
 */
async function notifySystem(
  _n: { title?: string; body?: string; targetRoute?: string; category?: string },
  _win: { minimized: boolean; focused: boolean },
): Promise<void> { /* системных уведомлений нет */ }

export default function Layout() {
  const { user, setUser, activeProject } = useStore(useShallow((s: ReturnType<typeof useStore.getState>) => ({ user: s.user, setUser: s.setUser, activeProject: s.activeProject })));
  const navigate = useNavigate();
  /**
   * Словарь и память переводов тянем один раз на проект, а не в каждом окне.
   * Перевод нужен и в «Переводчике», и над выделенным текстом в любой
   * программе — если бы каждый грузил своё, заказчик получил бы два разных
   * названия одного узла.
   */
  React.useEffect(() => {
    if (activeProject?.id) useTranslateStore.getState().load(activeProject.id);
  }, [activeProject?.id]);

  /**
   * Ширина правого рельса — на корне документа, а не на этом узле.
   * Ею пользуются и то, что внутри оболочки (боковые панели, когда на узком
   * окне ложатся поверх содержимого и должны оставить рельс открытым), и то,
   * что вне её (плавающий значок журнала живёт в App, рядом с Layout).
   * Раньше отступ был вписан числом 72 и после первой же смены ширины рельса
   * оказался бы неверным.
   */

  /**
   * Напоминания, поставленные строкой «Спросить» («/напомни завтра в 9 …»).
   * Часы заводятся здесь, потому что Layout открыт всегда.
   */
  React.useEffect(() => {
    // Напоминает и звенит главный экран: второй повторил бы то же самое рядом
    if (isSecondScreen) return;
    const st = useReminderStore.getState();
    const show = (r: { id: string; text: string; href?: string }) => {
      useShellNotifyStore.getState().push({
        id: r.id, title: 'Напоминание', body: r.text, route: r.href, source: 'reminder',
      });
    };
    onReminder(show);
    // Просроченные показываем сразу при запуске: программа могла быть закрыта
    for (const r of st.takeDue()) show(r);
    st.start();
    return () => useReminderStore.getState().stop();
  }, []);

  /**
   * Новое уведомление всплывает карточкой над панелью задач — с «Открыть» и
   * «Отложить». Показываем только то, что пришло впервые (см. notifCenter), и
   * только если человек не приглушил поток и не выключил эту категорию в
   * настройках: тихий режим обязан молчать, иначе он ничего не значит.
   */
  React.useEffect(() => {
    if (isSecondScreen) return;
    onFreshNotifications(async (list) => {
      const push = useShellNotifyStore.getState().push;
      // Состояние окна спрашиваем один раз на пачку: между двумя уведомлениями
      // одной пачки человек к окну не вернётся
      const win = await windowState();
      for (const n of list) {
        // Звук и всплывашка — два независимых решения. Раньше звук стоял
        // после «если всплывашка разрешена», и при выключенных «Всплывающих»
        // он пропадал, хотя «Звук» включён: человек хотел слышать сигнал и не
        // видеть карточек. Тихий режим глушит и звук: он «обязан молчать»
        if (shouldSound(n.category) && !isQuiet(useShellNotifyStore.getState().quiet)) {
          try { playNotifSound(n.category); } catch (_) { /* без звука */ }
        }
        if (!shouldPopup(n.category)) continue;
        push(toastOf(n));
        // …и на рабочий стол Windows, если человек смотрит не сюда
        void notifySystem(n, win);
      }
    });
  }, []);



  /**
   * Отложенное возвращается само. Раз в минуту: отложить можно на четверть
   * часа и дольше, и чаще проверять нечего
   */
  React.useEffect(() => {
    if (isSecondScreen) return;
    const t = setInterval(() => {
      const due = useShellNotifyStore.getState().releaseDue();
      if (!due.length) return;
      const personal = new Map(useNotificationStore.getState().personal.map((n) => [n.id, n]));
      for (const item of due) {
        if (item.toast) useShellNotifyStore.getState().push(item.toast);
        else {
          // Старые версии сохраняли только срок откладывания. Уведомление ещё
          // можно восстановить из ленты; напоминание без сохранённого payload
          // восстановить невозможно.
          const n = personal.get(item.id);
          if (n) useShellNotifyStore.getState().push(toastOf(n));
        }
      }
    }, 60000);
    return () => clearInterval(t);
  }, []);

  /**
   * Уведомления опрашиваются, пока программа открыта. Опрос жил в правом
   * рельсе — вместе с ним он бы и пропал, а уведомления просто перестали бы
   * приходить, ничем этого не показав. Место опроса — здесь: Layout открыт
   * всегда, в любой оболочке.
   */
  React.useEffect(() => {
    const st = useNotificationStore.getState();
    if (user?.id) st.startPolling(user.id);
    const onFocus = () => { if (user?.id) useNotificationStore.getState().fetch(user.id); };
    window.addEventListener('focus', onFocus);
    return () => { useNotificationStore.getState().stopPolling(); window.removeEventListener('focus', onFocus); };
  }, [user?.id]);

  /**
   * Счётчик обращений — здесь же и по той же причине.
   *
   * Число живёт в общей базе: у каждого сотрудника свой встроенный сервер, и
   * «сколько ждёт ответа» — вопрос к базе, а не к своему процессу. При выходе
   * очередь отправки распускается: начатое одним сотрудником не должно уехать
   * под именем следующего за тем же компьютером.
   */
  React.useEffect(() => {
    const feedback = useFeedbackStore.getState();
    if (!user?.id) {
      feedback.reset();
      // Очередь распускается вместе с уходом человека: начатое одним
      // сотрудником не должно уехать под именем следующего за тем же
      // компьютером. Черновики при этом остаются — это его несданный текст, и
      // стирать его при выходе значит терять работу тех, кто выходит по
      // окончании смены
      submissionQueue.clear();
      return;
    }
    feedback.startPolling();

    /**
     * Продолжить отправку, начатую до перезапуска программы.
     *
     * Пакет лежит в черновике вместе с ключом запроса, поэтому продолжение
     * безопасно: если карточка успела создаться, повтор вернёт её же. Контур
     * спрашивается у сервера — под чужим `deploymentId` очередь не поедет.
     */
    let alive = true;
    getMeta()
      .then((meta) => { if (alive && meta?.deploymentId) void resumeQueue(meta.deploymentId, user.id); })
      .catch(() => { /* сервер не ответил — очередь подождёт следующего входа */ });

    return () => {
      alive = false;
      useFeedbackStore.getState().stopPolling();
    };
  }, [user?.id]);

  /**
   * Высота нижней панели — переменной, а не числом в каждом месте: всё, что
   * висит у нижнего края (журнал действий, всплывающие сообщения), должно
   * подниматься над панелью, иначе она их накрывает.
   */
  React.useEffect(() => {
    document.documentElement.style.setProperty('--flux-taskbar-h', `${BAR_H}px`);
  }, []);
  const addLog = useLogStore((state) => state.addLog);

  // Глобальный перехват событий для детального логирования действий пользователя.
  // Пишем КАЖДЫЙ клик (кнопка, поле, строка, пустое место) — чтобы при ошибке
  // по журналу было видно, что именно нажали и что произошло дальше.
  const describeElement = React.useCallback((el: HTMLElement, target?: HTMLElement): string => {
    const getAttr = (node: HTMLElement | undefined, attr: string): string | null => {
      if (!node) return null;
      const val = node.getAttribute(attr);
      return val && val.trim() ? val.trim() : null;
    };
    const labelOrTitle = getAttr(el, 'aria-label') || getAttr(el, 'title') || getAttr(el, 'placeholder')
      || getAttr(target, 'aria-label') || getAttr(target, 'title') || getAttr(target, 'placeholder');
    let text = '';
    if (el.textContent) {
      text = el.textContent.replace(/\s+/g, ' ').trim();
      if (text.length > 40) text = text.substring(0, 37) + '...';
    }
    const idOrName = getAttr(el, 'id') || getAttr(el, 'name') || getAttr(target, 'id') || getAttr(target, 'name');
    const shareLabel = getAttr(el, 'data-share-label');
    return labelOrTitle || shareLabel || text || idOrName || `<${el.tagName.toLowerCase()}>`;
  }, []);

  const handleGlobalClick = React.useCallback((e: MouseEvent) => {
    const target = e.target as HTMLElement | null;
    if (!target || typeof target.tagName !== 'string') return;

    const tagName = target.tagName.toUpperCase();

    // 1. Клик в поле ввода — отдельная запись (видно, если поле «не печатает»)
    if (tagName === 'INPUT' || tagName === 'TEXTAREA' || tagName === 'SELECT' || (target as any).isContentEditable) {
      const inputEl = target as HTMLInputElement;
      if (inputEl.type === 'password') {
        addLog('INFO', 'UI_CLICK', 'Клик в поле пароля');
        return;
      }
      const state = inputEl.disabled ? ' [ПОЛЕ ОТКЛЮЧЕНО]' : (inputEl.readOnly ? ' [ТОЛЬКО ЧТЕНИЕ]' : '');
      addLog('INFO', 'UI_CLICK', `Клик в поле: "${describeElement(target)}"${state}`);
      return;
    }

    // 2. Ближайший интерактивный элемент (кнопка/ссылка/пункт списка)
    let interactive: HTMLElement | null = null;
    let current: HTMLElement | null = target;
    while (current && current !== document.body && current !== document.documentElement) {
      const tn = current.tagName.toUpperCase();
      const role = current.getAttribute('role');
      const classes = current.className || '';
      const hasCursorPointer = typeof classes === 'string' && (classes.includes('cursor-pointer') || current.classList.contains('cursor-pointer'));
      if (
        tn === 'BUTTON' ||
        tn === 'A' ||
        role === 'button' ||
        role === 'option' ||
        hasCursorPointer ||
        current.closest('[role="listbox"]') ||
        current.getAttribute('aria-haspopup') === 'listbox'
      ) {
        interactive = current;
        break;
      }
      current = current.parentElement;
    }

    if (interactive) {
      const disabledNote = (interactive as HTMLButtonElement).disabled ? ' [КНОПКА ОТКЛЮЧЕНА]' : '';
      addLog('INFO', 'UI_CLICK', `Нажата кнопка/элемент: "${describeElement(interactive, target)}"${disabledNote}`);
      return;
    }

    // 3. Прочие клики (строка, карточка, пустое место) — тоже фиксируем
    const desc = describeElement(target);
    addLog('INFO', 'UI_CLICK', `Клик: ${desc}`);
  }, [addLog, describeElement]);

  // Фокус в поле ввода: фиксируем сам факт входа в поле —
  // если дальше нет записи о вводе, значит поле не принимало текст
  const handleGlobalFocus = React.useCallback((e: FocusEvent) => {
    const target = e.target as HTMLElement | null;
    if (!target || typeof target.tagName !== 'string') return;
    const tagName = target.tagName.toUpperCase();
    if (tagName !== 'INPUT' && tagName !== 'TEXTAREA' && tagName !== 'SELECT' && !(target as any).isContentEditable) return;
    if (tagName === 'INPUT' && (target as HTMLInputElement).type === 'password') return;
    addLog('INFO', 'UI_FOCUS', `Фокус в поле: "${describeElement(target)}"`);
  }, [addLog, describeElement]);

  const handleGlobalBlur = React.useCallback((e: FocusEvent) => {
    const target = e.target as HTMLElement | null;
    if (!target || typeof target.tagName !== 'string') return;

    const tagName = target.tagName.toUpperCase();
    if (tagName === 'INPUT' || tagName === 'TEXTAREA' || tagName === 'SELECT') {
      const element = target as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;

      // Исключаем пароли из соображений безопасности
      if (tagName === 'INPUT' && (element as HTMLInputElement).type === 'password') {
        return;
      }

      // Название поля по приоритетам: placeholder, связанный label, name, id
      let fieldName = '';

      if ('placeholder' in element && element.placeholder) {
        fieldName = element.placeholder;
      }

      if (!fieldName && element.id) {
        const associatedLabel = document.querySelector(`label[for="${element.id}"]`);
        if (associatedLabel && associatedLabel.textContent) {
          fieldName = associatedLabel.textContent.trim();
        }
      }

      if (!fieldName) {
        const surroundingLabel = element.closest('label');
        if (surroundingLabel && surroundingLabel.textContent) {
          fieldName = surroundingLabel.textContent.trim();
        }
      }

      if (!fieldName && element.name) {
        fieldName = element.name;
      }

      if (!fieldName && element.id) {
        fieldName = element.id;
      }

      if (!fieldName) {
        fieldName = `Поле ${tagName.toLowerCase()}`;
      }

      fieldName = fieldName.replace(/\s+/g, ' ').trim();
      if (fieldName.length > 40) {
        fieldName = fieldName.substring(0, 37) + '...';
      }

      // R2C-7: само значение в журнал не пишем — ни пароль, ни что-либо ещё, что
      // человек ввёл: журнал кликов читают при разборе обращений. Достаточно знать,
      // что поле заполнено
      const value = element.value;
      if (value && value.trim()) {
        addLog('INFO', 'UI_INPUT', `Заполнено поле "${fieldName}"`);
      }
    }
  }, [addLog]);

  React.useEffect(() => {
    window.addEventListener('click', handleGlobalClick, true);
    window.addEventListener('blur', handleGlobalBlur, true);
    window.addEventListener('focus', handleGlobalFocus, true);

    // Ошибки JS и промисов — сразу в журнал, рядом с последним кликом
    const onError = (e: ErrorEvent) => {
      addLog('ERROR', 'JS_ERROR', `${e.message} (${e.filename?.split('/').pop() || ''}:${e.lineno})`, e.error?.stack);
    };
    const onRejection = (e: PromiseRejectionEvent) => {
      const reason: any = e.reason;
      addLog('ERROR', 'PROMISE', String(reason?.message || reason), reason?.stack);
    };
    window.addEventListener('error', onError);
    window.addEventListener('unhandledrejection', onRejection);

    return () => {
      window.removeEventListener('click', handleGlobalClick, true);
      window.removeEventListener('blur', handleGlobalBlur, true);
      window.removeEventListener('focus', handleGlobalFocus, true);
      window.removeEventListener('error', onError);
      window.removeEventListener('unhandledrejection', onRejection);
    };
  }, [handleGlobalClick, handleGlobalBlur, handleGlobalFocus, addLog]);

  const handleLogout = () => {
    setUser(null);
    navigate('/');
  };

  // Контроль доступа: периодически проверяем, что профиль не отключен и не просрочен.
  // Выбрасываем из сессии только при явном valid === false (а не при недоступности сервера).
  React.useEffect(() => {
    if (!user?.id) return;
    let cancelled = false;
    const verify = async () => {
      try {
        const res = await dataService.checkAuth(user.id);
        if (!cancelled && res && res.valid === false) {
          addLog('WARN', 'Безопасность', `Сессия завершена: ${res.reason || 'доступ отозван администратором'}`);
          void openAlert('Доступ к программе закрыт', res.reason || 'Администратор отозвал доступ к системе. Обратитесь к нему, если это ошибка.');
          handleLogout();
        }
      } catch (e) {}
    };
    verify();
    const interval = setInterval(verify, 5 * 60 * 1000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [user?.id]);

  return (
    <div className="flux-app-window flex h-full w-full overflow-hidden bg-slate-50 dark:bg-dark-bg text-slate-800 dark:text-dark-text-main font-sans relative">

      <main className="flex-1 flex flex-col min-w-0 overflow-hidden bg-slate-100 dark:bg-dark-bg relative transition-colors duration-200">
        <div className="flex-1 min-h-0">
          <WindowsLayer />
        </div>
        <Taskbar />
      </main>

      {/* Раздвижные панели справа сдвигают содержимое */}
      <RightDock />


      {/* Общий поиск — поверх всего: его зовут из любого места */}
      <CommandBar />

      {!isSecondScreen && <NotifyToasts onOpen={(route) => navigate(route)} />}

      {/* Alt+T над выделенным текстом — перевод рядом с ним, без ухода в
          программу-переводчик. Живёт в оболочке, потому что выделить текст
          можно где угодно */}
      <QuickTranslate />
      <ToastProvider />
      <ModalProvider />
      <FluxSaveHost />
      <PageMenu />
    </div>
  );
}
