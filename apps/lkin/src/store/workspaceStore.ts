/**
 * Память рабочего стола: чем пользуются, что открывали и по какому адресу.
 *
 * Раньше здесь жила ещё и раскладка по панелям — 1/2/4 панели, стеки вкладок,
 * активная панель. Панельной оболочки больше нет: разделы открываются окнами,
 * и делить окно на панели незачем — окна и есть панели, только двигаются.
 *
 * Осталось то, что нужно любой оболочке: счёт использований (по нему Главная
 * сортирует разделы), список недавних и «замороженный адрес» — полный
 * path+search каждого открытого раздела, чтобы возврат к нему открывал то же
 * место, а не голый раздел. Ключ адреса — `${frameId}::${path}`, где frameId у
 * окна выглядит как `win:<id>`.
 */
import { create } from 'zustand';
import { useToastStore } from './toastStore';
import { resolveSectionPath } from '../lib/sectionAliases';
import { getPref, legacyPref, setPref } from '../lib/userPrefs';

interface WorkspaceState {
  /** Полный адрес (path+search) каждой открытой рамы: возврат открывает её там же */
  frozenHrefs: Record<string, string>;
  setFrozenHref: (frameId: string, path: string, href: string) => void;
  /** Рама закрылась — её адрес больше не нужен */
  dropFrozen: (frameId: string, path: string) => void;
}

// Чем пользователь пользуется чаще и что открывал последним — этим
// главный экран сортирует разделы и предлагает продолжить работу.
// Личная настройка: едет за человеком на любой компьютер.
const USE_KEY = 'shell.sectionUses';
const RECENT_KEY = 'shell.recentSections';
legacyPref(USE_KEY, 'flux_section_uses');
legacyPref(RECENT_KEY, 'flux_recent_sections');

export function rememberSectionUse(path: string) {
  if (!path) return;
  const uses = sectionUses();
  setPref(USE_KEY, { ...uses, [path]: (Number(uses[path]) || 0) + 1 });
  setPref(RECENT_KEY, [path, ...recentSections().filter((p) => p !== path)].slice(0, 8));
}

export function sectionUses(): Record<string, number> { return getPref<Record<string, number>>(USE_KEY, {}); }

export function recentSections(): string[] {
  // Переименованная программа не должна выпадать из недавних: путь переводим
  const list = getPref<string[]>(RECENT_KEY, []);
  return Array.isArray(list) ? [...new Set(list.map(resolveSectionPath))] : [];
}

// Адреса живут, пока открыта программа: после перезапуска их даёт само окно (windowStore)
export const useWorkspaceStore = create<WorkspaceState>((set, get) => ({
  frozenHrefs: {},

  setFrozenHref: (frameId, path, href) => {
    const key = `${frameId}::${path}`;
    if (get().frozenHrefs[key] === href) return;
    const frozenHrefs = { ...get().frozenHrefs, [key]: href };
    set({ frozenHrefs });
  },

  dropFrozen: (frameId, path) => {
    const key = `${frameId}::${path}`;
    if (!(key in get().frozenHrefs)) return;
    const frozenHrefs = { ...get().frozenHrefs };
    delete frozenHrefs[key];
    set({ frozenHrefs });
  },
}));

/**
 * Второй экран: та же программа отдельным окном браузера, у которого свои окна
 * и своя раскладка. Окно одно — повторный вызов открывает раздел в нём же, а не
 * заводит третье.
 */
export function openSecondScreen(path: string): void {
  const { origin, pathname } = window.location;
  const popup = window.open(`${origin}${pathname}?screen=2#${path}`, 'lk-screen-2', 'popup,width=1280,height=800');
  if (!popup) { useToastStore.getState().addToast('Браузер не дал открыть второе окно. Разрешите всплывающие окна для этого адреса.', 'error'); return; }
  popup.focus();
  // Ставим сразу на другой монитор, если браузер это умеет и человек разрешил;
  // иначе окно перетаскивают сами
  const details = (window as any).getScreenDetails;
  if (typeof details !== 'function' || !(window.screen as any).isExtended) return;
  void details.call(window).then((d: any) => {
    const other = d.screens?.find((s: any) => s !== d.currentScreen);
    if (!other) return;
    popup.moveTo(other.availLeft, other.availTop);
    popup.resizeTo(other.availWidth, other.availHeight);
  }).catch(() => { /* не разрешил — окно уже открыто рядом */ });
}
