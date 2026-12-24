/**
 * Уведомления в оболочке: всплывашки, отложенное и тихий режим.
 *
 * Раздельно с notificationStore нарочно. Тот отвечает на вопрос «что мне
 * пришло» и разговаривает с сервером; этот — на вопрос «что показать сейчас и
 * чем это можно отодвинуть». Второе — личная настройка (src/lib/userPrefs.ts):
 * «не беспокоить» действует и за вторым компьютером того же человека.
 *
 * Счёт — в src/lib/notifCenter.ts, там же он и проверяется.
 */
import { create } from 'zustand';
import { getPref, legacyPref, onPref, setPref } from '../lib/userPrefs';
import {
  isQuiet, quietUntil, snoozeUntil, dueSnoozed,
  type NotifLike, type QuietId, type SnoozeId, type ClearedMap,
} from '../lib/notifCenter';

/** Всплывашка живёт своей жизнью: уведомление могло прийти и от напоминания */
export interface ShellToast {
  id: string;
  title: string;
  body?: string;
  /** Куда ведёт «Открыть» */
  route?: string;
  /** Откуда: уведомление программы или личное напоминание */
  source: 'notif' | 'reminder';
  /**
   * Своя кнопка карточки. Заведена ради встречи: напоминание за пять минут
   * бесполезно, если после него надо идти искать ссылку в переписке.
   */
  action?: { label: string; url: string };
  category?: string;
  at: number;
}

/** Отложенная карточка хранится целиком: среди напоминаний бывают не только уведомления сервера. */
export interface SnoozedToast { until: number; toast?: Omit<ShellToast, 'at'> }

const QUIET_KEY = 'notify.quietUntil';
const SNOOZE_KEY = 'notify.snoozed';
const CLEARED_KEY = 'notify.cleared';
legacyPref(QUIET_KEY, 'flux_quiet_until');
legacyPref(SNOOZE_KEY, 'flux_snoozed');
legacyPref(CLEARED_KEY, 'flux_notif_cleared');

interface ShellNotifyState {
  toasts: ShellToast[];
  /** До какого времени молчим; null — слышно всё */
  quiet: number | null;
  /** Отложенные: номер уведомления → до какого времени спрятано */
  snoozed: Record<string, SnoozedToast>;

  /** До какого момента скрыта лента: ключ `*` — вся, прочие — группы программ */
  cleared: ClearedMap;
  /** «Удалить все» (`*`) или «Очистить» у одной программы */
  clearFeed: (key: string, until: number) => void;

  /** Показать всплывашку. В тихом режиме — молча пропустить */
  push: (t: Omit<ShellToast, 'at'>) => void;
  dismiss: (id: string) => void;
  /** Отложить: убрать с глаз и вернуть в назначенный час */
  snooze: (id: string, choice: SnoozeId) => void;
  /** Вернуть отложенное, которому пора */
  releaseDue: () => { id: string; toast?: Omit<ShellToast, 'at'> }[];
  setQuiet: (choice: QuietId | null) => void;
}

const loadQuiet = (): number | null => {
  const v = Number(getPref(QUIET_KEY, 0));
  return v > Date.now() ? v : null;
};

const loadSnoozed = (): Record<string, SnoozedToast> => {
  const out: Record<string, SnoozedToast> = {};
  for (const [id, value] of Object.entries(getPref<Record<string, unknown>>(SNOOZE_KEY, {}))) {
    // Старые настройки хранили только срок. Сохраняем его до истечения;
    // новую карточку целиком записываем при следующем откладывании.
    const entry = typeof value === 'number' ? { until: value } : value as SnoozedToast;
    // Срок, прошедший, пока программа была закрыта, не выбрасываем: карточку
    // просили показать, releaseDue вернёт её при первой же проверке
    if (typeof entry?.until === 'number' && (entry.until > Date.now() || entry.toast)) {
      out[id] = { until: entry.until, ...(entry.toast ? { toast: entry.toast } : {}) };
    }
  }
  return out;
};

const loadCleared = (): ClearedMap =>
  Object.fromEntries(Object.entries(getPref<Record<string, unknown>>(CLEARED_KEY, {})).filter(([, v]) => typeof v === 'number')) as ClearedMap;

export const useShellNotifyStore = create<ShellNotifyState>((set, get) => ({
  toasts: [],
  quiet: loadQuiet(),
  snoozed: loadSnoozed(),
  cleared: loadCleared(),

  clearFeed: (key, until) => {
    const cleared = { ...get().cleared, [key]: until };
    // Общая очистка поглощает частные: хранить их дальше незачем
    if (key === '*') for (const k of Object.keys(cleared)) if (k !== '*' && cleared[k] <= until) delete cleared[k];
    set({ cleared });
    setPref(CLEARED_KEY, cleared);
  },

  push: (t) => {
    const { quiet, snoozed, toasts } = get();
    if (isQuiet(quiet)) return;
    if (snoozed[t.id]?.until > Date.now()) return;
    if (toasts.some((x) => x.id === t.id)) return;
    // Больше трёх на экране — это уже не уведомление, а стена: держим последние
    const next = [...toasts, { ...t, at: Date.now() }].slice(-3);
    set({ toasts: next });
  },

  dismiss: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),

  snooze: (id, choice) => {
    const toast = get().toasts.find((t) => t.id === id);
    const snoozed = { ...get().snoozed, [id]: {
      until: snoozeUntil(choice),
      ...(toast ? { toast: (({ at: _at, ...payload }) => payload)(toast) } : {}),
    } };
    setPref(SNOOZE_KEY, snoozed);
    set((s) => ({ snoozed, toasts: s.toasts.filter((t) => t.id !== id) }));
  },

  releaseDue: () => {
    const entries = get().snoozed;
    const due = dueSnoozed(Object.fromEntries(Object.entries(entries).map(([id, value]) => [id, value.until])));
    if (!due.length) return [];
    const snoozed = { ...get().snoozed };
    const released = due.map((id) => ({ id, toast: snoozed[id]?.toast }));
    for (const id of due) delete snoozed[id];
    setPref(SNOOZE_KEY, snoozed);
    set({ snoozed });
    return released;
  },

  setQuiet: (choice) => {
    if (!choice) {
      set({ quiet: null });
      setPref(QUIET_KEY, null);
      return;
    }
    const until = quietUntil(choice);
    // Всплывашки, висящие сейчас, убираем сразу: «не беспокоить» должно
    // замолчать немедленно, а не после того, как догорят прежние
    set({ quiet: until, toasts: [] });
    setPref(QUIET_KEY, until);
  },
}));

onPref(QUIET_KEY, () => {
  const quiet = loadQuiet();
  useShellNotifyStore.setState(quiet ? { quiet, toasts: [] } : { quiet });
});
onPref(SNOOZE_KEY, () => useShellNotifyStore.setState({ snoozed: loadSnoozed() }));
onPref(CLEARED_KEY, () => useShellNotifyStore.setState({ cleared: loadCleared() }));

/** Уведомление в всплывашку: одно место сборки на все источники */
export const toastOf = (n: NotifLike): Omit<ShellToast, 'at'> => ({
  id: n.id,
  title: n.title,
  body: n.body,
  route: n.targetRoute && n.targetRoute !== '#' ? n.targetRoute : undefined,
  source: 'notif',
  category: n.category,
});
