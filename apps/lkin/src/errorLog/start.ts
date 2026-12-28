/** Запуск записи в окне: где работает человек, что нажал, что открыл, отправка на сервер */
import { SLOW_OPEN_MS } from '../../shared/errorLog/model';
import { listenWindowLog } from '../store/logStore';
import { useStore } from '../store/store';
import { useToastStore } from '../store/toastStore';
import { useWindowStore } from '../store/windowStore';
import { sectionForPath } from '../workspace/sections';
import { topWindow } from '../lib/windows';
import { fromWindowLog, happened, outbox } from './record';
import { acted, forgetTrail, leftPlace, setActivePlace, step, type Place } from './trail';
import { watchFrames, watchHang } from './watch';

const SEND_MS = 4000;
/** В этих программах на кнопках и строках бывает чужая переписка: пишем только вид элемента */
const PERSONAL = /^\/(chat|mail|notes)/;

function placeOf(id: string | null): Place | null {
  const win = id ? useWindowStore.getState().windows.find((w) => w.id === id) : null;
  return win ? { section: win.path, window: sectionForPath(win.path).title, action: '' } : null;
}
function front(): Place {
  if (!useStore.getState().user) return { section: '/login', window: 'Вход', action: '' };
  const { windows, desk } = useWindowStore.getState() as any;
  const top = topWindow(windows.filter((w: any) => !w.minimized && (w.desk ?? desk) === desk));
  return placeOf(top?.id || null) || { section: '/interface', window: 'Рабочий стол', action: '' };
}

const words = (text: string | null | undefined) => String(text || '').replace(/\s+/g, ' ').trim().slice(0, 60);
function labelOf(target: Element, personal: boolean): string {
  const el = target.closest('button,a,[role="button"],[role="tab"],[role="menuitem"],[role="option"],[role="switch"],[role="treeitem"],input,select,textarea,label,tr,li,[aria-label]') || target;
  const kind = el.matches('input,select,textarea') ? 'поле' : el.matches('tr,li,[role="option"],[role="treeitem"]') ? 'строка' : '';
  // Введённое в поле не читается никогда
  const name = words(el.getAttribute('aria-label') || el.getAttribute('title') || (kind === 'поле' ? el.getAttribute('placeholder') || el.closest('label')?.querySelector('.fx-label')?.textContent : personal && !el.matches('button') ? '' : el.textContent));
  return [kind, name ? `«${name}»` : kind ? '' : el.tagName.toLowerCase()].filter(Boolean).join(' ');
}

function noteAction(verb: string, target: EventTarget | null): void {
  if (!(target instanceof Element)) return;
  const place = placeOf(target.closest('[data-win]')?.getAttribute('data-win') || null)
    || (useStore.getState().user ? { section: '/interface', window: 'Рабочий стол', action: '' } : front());
  acted({ ...place, action: `${verb} ${labelOf(target, PERSONAL.test(place.section))}` });
}

let started = false;
export function startErrorLog(): void {
  if (started) return;
  started = true;
  listenWindowLog(fromWindowLog);
  setActivePlace(front);
  const on = (type: string, verb: string) => document.addEventListener(type, (e) => noteAction(verb, e.target), true);
  on('click', 'Нажал'); on('dblclick', 'Дважды нажал'); on('contextmenu', 'Правой кнопкой'); on('drop', 'Перетащил на');
  document.addEventListener('keydown', (e) => {
    if (e.repeat || !(e.key === 'Enter' || e.key === 'Delete' || /^F\d/.test(e.key) || ((e.ctrlKey || e.metaKey) && e.key.length === 1))) return;
    noteAction(`Клавиши ${e.ctrlKey || e.metaKey ? 'Ctrl+' : ''}${e.shiftKey ? 'Shift+' : ''}${e.key.length === 1 ? e.code.replace(/^Key|^Digit/, '') : e.key} в`, e.target);
  }, true);

  // Редакторы Офиса живут в своей рамке: их ошибки до окна программы сами не доходят
  document.addEventListener('load', (e) => {
    if (!(e.target instanceof HTMLIFrameElement)) return;
    try {
      const inner = e.target.contentWindow as any;
      if (!inner || inner.__lkErrors) return;
      inner.__lkErrors = true;
      const name = words(e.target.title) || 'Редактор';
      const report = (error: any, message: string) => { if (!/ResizeObserver loop/.test(message)) happened({ kind: 'bug', title: `${name}: ${message}`, code: error?.name || '', details: { message, stack: error?.stack || '' } }); };
      inner.addEventListener('error', (x: ErrorEvent) => { if (x.message) report(x.error, x.message); });
      inner.addEventListener('unhandledrejection', (x: PromiseRejectionEvent) => { if (x.reason?.name !== 'AbortError') report(x.reason, String(x.reason?.message || x.reason)); });
    } catch { /* чужая страница: заглядывать в неё нельзя */ }
  }, true);

  useWindowStore.subscribe((now, before) => {
    if (now.windows === before.windows) return;
    const had = new Set(before.windows.map((w) => w.id));
    for (const w of now.windows) {
      if (had.has(w.id)) continue;
      const title = sectionForPath(w.path).title;
      step('open', `Открыто окно «${title}»`);
      happened({ kind: 'action', level: 'info', title: `Открыта программа «${title}»`, place: { section: w.path, window: title, action: '' } });
    }
  });
  const shown = new Set<string>();
  useToastStore.subscribe(({ toasts }) => {
    for (const t of toasts) if (!shown.has(t.id)) { shown.add(t.id); if (t.type === 'error') step('message', `Человеку показано: ${t.message}`, { failed: true }); }
    if (shown.size > 500) shown.clear();
  });
  // Следы прежнего человека следующему не принадлежат
  useStore.subscribe((now, before) => { if (now.user?.id !== before.user?.id) (before.user ? forgetTrail : leftPlace)(); });

  outbox.adopt();
  setInterval(() => { outbox.keep(); void outbox.flush(); }, SEND_MS);
  setInterval(() => outbox.adopt(), 60_000);
  watchFrames(); watchHang();
}

/** Программа открывалась дольше обычного: зовёт заглушка окна, пока грузится экран */
export function openedAfter(path: string, ms: number): void {
  if (ms < SLOW_OPEN_MS || document.visibilityState !== 'visible') return;
  const title = sectionForPath(path).title;
  happened({ kind: 'lag', title: `Программа «${title}» долго открывалась`, durationMs: ms, place: { section: path, window: title, action: 'открытие' }, details: { note: 'Время от открытия окна до готового экрана: загрузка файлов программы.' } });
}
